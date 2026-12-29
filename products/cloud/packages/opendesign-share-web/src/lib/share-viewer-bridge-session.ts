import {
  SHARE_BRIDGE_LIMITS,
  SHARE_VIEWER_BRIDGE_VERSION,
  type ShareBridgeGeometryPayload,
  type ShareBridgeLocatePayload,
  type ShareBridgePinsPayload,
  type ShareBridgeTargetPayload,
  type ShareBridgeViewportRect,
  type ShareViewerBridgeMessage,
  parseShareViewerBridgeMessage,
} from "@vela/shared";

import { type ShareMailto, readFrameMailto } from "./share-mailto";

const utf8Encoder = new TextEncoder();

/** Vela-only read-only shortcut signal alongside the pinned exact OD v2 wire.
 * The untrusted artifact cannot authenticate or send a comment by emitting it. */
function isFrameCommentShortcutMessage(data: unknown, nonce: string): boolean {
  if (typeof data !== "string" || data.length > 160) return false;
  try {
    const value: unknown = JSON.parse(data);
    if (!value || typeof value !== "object" || Array.isArray(value))
      return false;
    const envelope = value as Record<string, unknown>;
    const payload = envelope.payload;
    return (
      Object.keys(envelope).length === 4 &&
      ["version", "type", "nonce", "payload"].every((key) =>
        Object.prototype.hasOwnProperty.call(envelope, key),
      ) &&
      envelope.version === SHARE_VIEWER_BRIDGE_VERSION &&
      envelope.type === "vela:comment-shortcut" &&
      envelope.nonce === nonce &&
      !!payload &&
      typeof payload === "object" &&
      !Array.isArray(payload) &&
      Object.keys(payload).length === 0
    );
  } catch {
    return false;
  }
}

/** Vela-only presentation signal. It can hide known rows, never change data. */
function readHiddenCommentIds(
  data: unknown,
  nonce: string,
  knownPins: Set<string>,
  group?: { epoch: number; index: number },
): string[] | null {
  if (
    typeof data !== "string" ||
    data.length > SHARE_BRIDGE_LIMITS.messageMaxBytes ||
    new TextEncoder().encode(data).length > SHARE_BRIDGE_LIMITS.messageMaxBytes
  )
    return null;
  try {
    const value = JSON.parse(data);
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).length !== 4 ||
      value.version !== SHARE_VIEWER_BRIDGE_VERSION ||
      value.type !== "vela:page-visibility" ||
      value.nonce !== nonce ||
      !value.payload ||
      typeof value.payload !== "object" ||
      Array.isArray(value.payload) ||
      Object.keys(value.payload).length !== (group ? 3 : 1) ||
      (group &&
        (value.payload.epoch !== group.epoch ||
          value.payload.group !== group.index)) ||
      !Array.isArray(value.payload.hiddenIds) ||
      value.payload.hiddenIds.length > SHARE_BRIDGE_LIMITS.pinsMaxItems ||
      !value.payload.hiddenIds.every(
        (id: unknown) => typeof id === "string" && knownPins.has(id),
      )
    )
      return null;
    return value.payload.hiddenIds;
  } catch {
    return null;
  }
}

/** Host-side lifecycle, independent of React and of comment/auth HTTP clients.
 * No callback here is a write capability. Frame data only proposes selection.
 * WindowProxy survives navigation; load/nonce cannot observe navigation START.
 */
export function createShareViewerBridgeSession(options: {
  source: () => unknown;
  send: (data: string) => void;
  onReady: () => void;
  onCommentShortcut: () => void;
  /** Only proposes a host confirmation; no frame-triggered external navigation. */
  onMailto?: (value: ShareMailto) => void;
  onRevoke: () => void;
  /** Local ingress failure, never a wire acknowledgment. */
  onBusy?: () => void;
  onTarget: (target: ShareBridgeTargetPayload) => void;
  onPin: (id: string, found: boolean, rect: ShareBridgeViewportRect) => void;
  onLocated: (
    id: string,
    found: boolean,
    rect: ShareBridgeViewportRect,
  ) => void;
  onGeometry?: (payload: ShareBridgeGeometryPayload) => void;
  onPageVisibility?: (hiddenIds: string[]) => void;
  onCanvasTheme?: (theme: "light" | "dark") => void;
  newNonce?: () => string;
  now?: () => number;
  /** Returns cancellation for the single budget wakeup. */
  schedule?: (callback: () => void, delay: number) => () => void;
}) {
  const now = options.now ?? (() => performance.now());
  const newNonce = options.newNonce ?? (() => crypto.randomUUID());
  const schedule =
    options.schedule ??
    ((callback, delay) => {
      const timer = setTimeout(callback, delay);
      return () => clearTimeout(timer);
    });
  type Items = ShareBridgePinsPayload["items"];
  type Work = { items: Items; offset: number; epoch: number; group: number };
  let pendingPins: Work | null = null;
  let pendingPages: Work | null = null;
  let pendingMode: { enabled: boolean } | null = null;
  let pendingInit: { enabled: boolean } | null = null;
  let pinEpoch = 0;
  let cancelDrain: (() => void) | null = null;
  let draining = false;
  let preferPages = false;
  // Serialized ingress only: at most 128 envelopes / 4 MiB, INCLUDING the
  // current handler. JS UTF-16 storage can use twice the UTF-8 ASCII size.
  // Separate from the latest-work outgoing scheduler; no repost/retry wire.
  type Incoming = { data: string; bytes: number; result?: boolean };
  let ingress: Incoming[] = [];
  let ingressBytes = 0;
  let handling: Incoming | null = null;
  let receiving = false;
  let cancelIngress: (() => void) | null = null;
  function clearIngress() {
    cancelIngress?.();
    cancelIngress = null;
    ingress = [];
    ingressBytes = 0;
  }
  function failIngress() {
    try {
      revoke();
    } finally {
      options.onBusy?.();
    }
  }
  function drainIngress() {
    if (receiving) return;
    receiving = true;
    try {
      while (ingress.length && currentScope()) {
        if (!budget("incoming")) {
          const time = now();
          if (!Number.isFinite(time) || time < rates.incoming.start) {
            failIngress();
            break;
          }
          if (!cancelIngress) {
            cancelIngress = schedule(
              () => {
                cancelIngress = null;
                drainIngress();
              },
              Math.max(0, rates.incoming.start + 1000 - time),
            );
          }
          break;
        }
        const entry = ingress.shift();
        if (!entry) break;
        ingressBytes -= entry.bytes;
        handling = entry;
        try {
          entry.result = processIncoming(entry.data);
        } catch {
          entry.result = false;
          failIngress();
        } finally {
          handling = null;
        }
      }
      if (!ingress.length) {
        cancelIngress?.();
        cancelIngress = null;
      }
    } finally {
      receiving = false;
    }
  }
  let scopeSource: unknown;
  let nonce: string | null = null;
  let ready = false;
  let available = false;
  let selecting = false;
  let stopped = false;
  let pendingLocate: string | null = null;
  let knownPins = new Set<string>();
  let pageEpoch = 0;
  let explicitPageAnchors = false;
  let pageGroups: Set<string>[] | null = null;
  let hiddenGroups: Array<string[] | undefined> = [];
  let selected:
    | { kind: "target"; elementId: string; selector: string }
    | { kind: "pin"; id: string }
    | null = null;
  const rates = {
    incoming: { start: now(), count: 0 },
    outgoing: { start: now(), count: 0 },
  };
  function budget(direction: keyof typeof rates) {
    const time = now();
    const rate = rates[direction];
    if (!Number.isFinite(time) || time < rate.start) return false;
    if (time - rate.start >= 1000) {
      rate.start = time;
      rate.count = 0;
    }
    if (rate.count >= SHARE_BRIDGE_LIMITS.messagesPerSecond) return false;
    rate.count++;
    return true;
  }
  function transmit(message: ShareViewerBridgeMessage) {
    const data = JSON.stringify(message);
    if (!parseShareViewerBridgeMessage(data) || !budget("outgoing"))
      return false;
    try {
      options.send(data);
      return true;
    } catch {
      return false;
    }
  }
  function wire(type: string, payload: unknown) {
    return JSON.stringify({
      version: SHARE_VIEWER_BRIDGE_VERSION,
      type,
      nonce,
      payload,
    });
  }
  function pinPacket(work: Work, items: Items) {
    return wire("share:pins", {
      items,
      snapshot: {
        epoch: work.epoch,
        offset: work.offset,
        total: work.items.length,
      },
    });
  }
  function pagePacket(work: Work, items: Items) {
    return wire("vela:page-anchors", {
      epoch: work.epoch,
      group: work.group,
      items,
    });
  }
  function fits(data: string) {
    return (
      utf8Encoder.encode(data).length <= SHARE_BRIDGE_LIMITS.messageMaxBytes
    );
  }
  function currentScope() {
    if (stopped || !nonce) return false;
    if (options.source() !== scopeSource) {
      revoke();
      return false;
    }
    return true;
  }
  function active() {
    return currentScope() && ready && available;
  }
  function wakeDrain() {
    if (
      cancelDrain ||
      (!pendingInit && !pendingPins && !pendingPages && !pendingMode)
    )
      return;
    const time = now();
    if (!Number.isFinite(time) || time < rates.outgoing.start) {
      revoke();
      return;
    }
    cancelDrain = schedule(
      () => {
        cancelDrain = null;
        drain();
      },
      Math.max(0, rates.outgoing.start + 1000 - time),
    );
  }
  /** Only latest snapshots are retained; packets are made at the budget edge.
   * Advance state before calling out, and never advance a reentrant replacement. */
  function drain() {
    if (draining || !currentScope()) return;
    draining = true;
    try {
      while (
        currentScope() &&
        (pendingInit ||
          (active() && (pendingMode || pendingPins || pendingPages)))
      ) {
        const work =
          pendingPins?.items.length === 0
            ? pendingPins
            : pendingPins && pendingPages
              ? preferPages
                ? pendingPages
                : pendingPins
              : (pendingPins ?? pendingPages);
        const isPins = work === pendingPins;
        let data: string;
        let count = 0;
        if (pendingInit) data = wire("share:init", pendingInit);
        else if (pendingMode) data = wire("share:mode", pendingMode);
        else {
          if (!work) break;
          const packet = isPins ? pinPacket : pagePacket;
          const maxItems = Math.min(
            work.items.length - work.offset,
            SHARE_BRIDGE_LIMITS.pinsMaxItems,
          );
          const chunkFits = (size: number) => {
            const candidate = work.items.slice(work.offset, work.offset + size);
            return (
              fits(packet(work, candidate)) &&
              (isPins ||
                fits(
                  wire("vela:page-visibility", {
                    epoch: work.epoch,
                    group: work.group,
                    hiddenIds: candidate.map((anchor) => anchor.id),
                  }),
                ))
            );
          };
          let lo = 0;
          if (maxItems > 0 && chunkFits(1)) {
            lo = 1;
            let probe = 2;
            while (probe <= maxItems && chunkFits(probe)) {
              lo = probe;
              probe *= 2;
            }
            let hi = Math.min(probe - 1, maxItems);
            while (lo < hi) {
              const mid = Math.ceil((lo + hi) / 2);
              if (chunkFits(mid)) {
                lo = mid;
              } else {
                hi = mid - 1;
              }
            }
          }
          const chunk = work.items.slice(work.offset, work.offset + lo);
          count = chunk.length;
          data = packet(work, chunk);
          if ((!count && work.items.length > work.offset) || !fits(data)) {
            revoke();
            break;
          }
        }
        if (!budget("outgoing")) {
          wakeDrain();
          break;
        }
        if (pendingInit) pendingInit = null;
        else if (pendingMode) pendingMode = null;
        else if (work) {
          preferPages = isPins;
          work.offset += count;
          if (isPins) {
            if (work.offset === work.items.length) {
              pendingPins = null;
              knownPins = new Set(work.items.map((item) => item.id));
              if (selected?.kind === "pin" && !knownPins.has(selected.id))
                selected = null;
            }
          } else {
            pageGroups?.push(
              new Set(
                work.items
                  .slice(work.offset - count, work.offset)
                  .map((item) => item.id),
              ),
            );
            hiddenGroups.push(undefined);
            work.group++;
            if (work.offset === work.items.length) pendingPages = null;
          }
        }
        try {
          options.send(data);
        } catch {
          revoke();
          break;
        }
      }
      if (!pendingInit && !pendingPins && !pendingPages && !pendingMode) {
        cancelDrain?.();
        cancelDrain = null;
      }
    } finally {
      draining = false;
    }
  }
  function revoke() {
    clearIngress();
    cancelDrain?.();
    cancelDrain = null;
    pendingPins = null;
    pendingPages = null;
    pendingMode = null;
    pendingInit = null;
    preferPages = false;
    pinEpoch = 0;
    pageEpoch = 0;
    explicitPageAnchors = false;
    scopeSource = undefined;
    selected = null;
    nonce = null;
    ready = false;
    available = false;
    selecting = false;
    pendingLocate = null;
    knownPins = new Set();
    pageGroups = null;
    hiddenGroups = [];
    options.onRevoke();
  }
  function processIncoming(data: string) {
    if (!currentScope() || !nonce) return false;
    // A local, non-authoritative keyboard signal; never broaden the pinned
    // generated OD bridge schema or allow this message to submit a comment.
    if (isFrameCommentShortcutMessage(data, nonce)) {
      if (!ready || !available || selecting) return false;
      options.onCommentShortcut();
      return true;
    }
    // Read-only Vela presentation extension; keep the pinned OD wire intact.
    if (data.length <= 200) {
      try {
        const value = JSON.parse(data);
        if (
          value?.type === "vela:canvas-theme" &&
          value.version === SHARE_VIEWER_BRIDGE_VERSION &&
          value.nonce === nonce &&
          Object.keys(value).length === 4 &&
          value.payload &&
          Object.keys(value.payload).length === 1 &&
          (value.payload.theme === "light" || value.payload.theme === "dark")
        ) {
          if (!ready) return false;
          options.onCanvasTheme?.(value.payload.theme);
          return true;
        }
      } catch {
        // Other/malformed messages still pass through their exact guards.
      }
    }
    let hiddenIds: string[] | null = null;
    if (pageGroups) {
      // Route to ONE group before the unchanged exact guard. A malformed
      // envelope must not cause one JSON decode per caller-supplied group.
      let index = -1;
      try {
        const value = JSON.parse(data);
        if (Number.isSafeInteger(value?.payload?.group))
          index = value.payload.group;
      } catch {
        // Exact parsers below still reject malformed/unrelated envelopes.
      }
      const known = pageGroups[index];
      if (known) {
        const ids = readHiddenCommentIds(data, nonce, known, {
          epoch: pageEpoch,
          index,
        });
        if (ids) {
          if (!ready || !available) return false;
          hiddenGroups[index] = ids;
          if (
            !pendingPages &&
            hiddenGroups.length === pageGroups.length &&
            hiddenGroups.every((group) => group !== undefined)
          )
            hiddenIds = hiddenGroups.flatMap((group) => group ?? []);
          else return true; // Received, but not yet authoritative for the full list.
        }
      }
    } else hiddenIds = readHiddenCommentIds(data, nonce, knownPins);
    if (hiddenIds) {
      if (!ready || !available) return false;
      if (selected?.kind === "pin" && hiddenIds.includes(selected.id))
        selected = null;
      if (pendingLocate && hiddenIds.includes(pendingLocate))
        pendingLocate = null;
      options.onPageVisibility?.(hiddenIds);
      return true;
    }
    const mailto = readFrameMailto(data, nonce);
    if (mailto) {
      // Email choice is read-only and also available on mobile/anonymous
      // views. It needs current document readiness, never comment authority.
      if (!ready || selecting) return false;
      options.onMailto?.(mailto);
      return true;
    }
    const message = parseShareViewerBridgeMessage(data);
    if (!message || message.nonce !== nonce) return false;
    switch (message.type) {
      case "share:ready":
        if (ready) return false;
        ready = true;
        options.onReady();
        return true;
      case "share:target":
        if (!ready || !available || !selecting) return false;
        selected = {
          kind: "target",
          elementId: message.payload.elementId,
          selector: message.payload.selector,
        };
        options.onTarget(message.payload);
        return true;
      case "share:pin":
        if (!ready || !available || !knownPins.has(message.payload.id))
          return false;
        // A validated user pin activation supersedes the previous list locate.
        // Its late reply must not replace the new pin geometry subscription.
        pendingLocate = null;
        selected = { kind: "pin", id: message.payload.id };
        options.onPin(
          message.payload.id,
          message.payload.found,
          message.payload.rect,
        );
        return true;
      case "share:located":
        if (!ready || !available || pendingLocate !== message.payload.id)
          return false;
        pendingLocate = null;
        selected = { kind: "pin", id: message.payload.id };
        options.onLocated(
          message.payload.id,
          message.payload.found,
          message.payload.rect,
        );
        return true;
      case "share:geometry": {
        if (!ready || !available || !selected) return false;
        const p = message.payload;
        if (p.kind === "pin") {
          if (
            selected.kind !== "pin" ||
            selected.id !== p.id ||
            !knownPins.has(p.id)
          )
            return false;
        } else {
          if (
            !selecting ||
            selected.kind !== "target" ||
            selected.elementId !== p.elementId ||
            selected.selector !== p.selector
          )
            return false;
          if (!p.found) selected = null;
        }
        options.onGeometry?.(p);
        return true;
      }
      default:
        return false;
    }
  }
  return {
    /** Host-side "nothing is selected" must reach the frame too, or its
     * selected/located box outlives the selection. Re-sending the current
     * share:mode is the existing wire message that drops the frame selection;
     * it neither changes selecting nor forgets the transmitted pin set. */
    clearSelection() {
      selected = null;
      pendingLocate = null;
      if (!active()) return;
      pendingMode = { enabled: selecting };
      drain();
    },
    expireHandshake() {
      if (stopped || ready || !nonce || !available) return false;
      revoke();
      return true;
    },
    /** Call on load and every identity/viewport capability change. */
    reset(enabled: boolean) {
      if (stopped) return false;
      revoke();
      try {
        nonce = newNonce();
        scopeSource = options.source();
      } catch {
        return false;
      }
      available = enabled;
      if (!parseShareViewerBridgeMessage(wire("share:init", { enabled }))) {
        revoke();
        return false;
      }
      pendingInit = { enabled };
      drain();
      return currentScope();
    },
    mode(enabled: boolean) {
      if (!active()) return false;
      selected = null;
      selecting = enabled;
      if (!enabled) pendingLocate = null;
      pendingMode = { enabled };
      drain();
      return active();
    },
    pins(items: ShareBridgePinsPayload["items"]) {
      if (
        !active() ||
        pinEpoch === Number.MAX_SAFE_INTEGER ||
        items.length > SHARE_BRIDGE_LIMITS.pinsMaxItems
      )
        return false;
      const work: Work = {
        items: [],
        offset: 0,
        epoch: pinEpoch + 1,
        group: 0,
      };
      const copied: Array<Items[number]> = [];
      for (const item of items) {
        const parsed = parseShareViewerBridgeMessage(
          wire("share:pins", {
            items: [item],
            snapshot: {
              epoch: work.epoch,
              offset: 0,
              total: items.length,
            },
          }),
        );
        if (parsed?.type !== "share:pins") return false;
        const copy = parsed.payload.items[0];
        if (!copy) return false;
        copied.push(copy);
      }
      if (new Set(copied.map((item) => item.id)).size !== copied.length)
        return false;
      // Legacy visibility is a whole-set reply, so an aggregate pin snapshot
      // may exceed its byte budget even though every request chunk fits. Use
      // the EXISTING classification groups for this fallback, never partial
      // replacement replies. An explicit full-comment list always wins.
      const groupedFallback =
        !explicitPageAnchors &&
        (pageGroups !== null ||
          !fits(
            wire("vela:page-visibility", {
              hiddenIds: copied.map((item) => item.id),
            }),
          ));
      if (groupedFallback && pageEpoch === Number.MAX_SAFE_INTEGER)
        return false;
      if (groupedFallback) {
        pendingPages = {
          items: copied.map(({ id, elementId, selector }) => ({
            id,
            elementId,
            selector,
          })),
          offset: 0,
          epoch: ++pageEpoch,
          group: 0,
        };
        pageGroups = [];
        hiddenGroups = [];
      }
      work.items = copied;
      pinEpoch = work.epoch;
      pendingPins = work;
      drain();
      // Acceptance is bounded pending work, not a delivery acknowledgement.
      return active();
    },
    /** Complete current-version membership, independent of the rendered pins.
     * Each batch retains the OD anchor/size ceilings; only ids/selectors travel. */
    pageAnchors(items: ShareBridgePinsPayload["items"]) {
      if (!active() || pageEpoch === Number.MAX_SAFE_INTEGER) return false;
      const anchors: Array<Items[number]> = [];
      for (const { id, elementId, selector } of items) {
        const anchor = { id, elementId, selector };
        if (
          !parseShareViewerBridgeMessage(
            wire("share:pins", { items: [anchor] }),
          )
        )
          return false;
        anchors.push(anchor);
      }
      if (new Set(anchors.map((item) => item.id)).size !== anchors.length)
        return false;
      explicitPageAnchors = true;
      pendingPages = {
        items: anchors,
        epoch: ++pageEpoch,
        offset: 0,
        group: 0,
      };
      pageGroups = [];
      hiddenGroups = [];
      drain();
      return active();
    },
    locate(anchor: ShareBridgeLocatePayload) {
      selected = null;
      pendingLocate = null;
      if (!active() || !nonce) return false;
      pendingLocate = anchor.id;
      const sent = transmit({
        version: SHARE_VIEWER_BRIDGE_VERSION,
        type: "share:locate",
        nonce,
        payload: {
          id: anchor.id,
          elementId: anchor.elementId,
          selector: anchor.selector,
        },
      });
      if (!sent) pendingLocate = null;
      return sent;
    },
    /** True means handled or locally queued, not peer delivery/validity ACK. */
    receive(event: { source: unknown; data: unknown }) {
      const source = options.source();
      if (
        stopped ||
        !source ||
        event.source !== source ||
        source !== scopeSource ||
        !nonce ||
        typeof event.data !== "string" ||
        event.data.length > SHARE_BRIDGE_LIMITS.messageMaxBytes
      )
        return false;
      const bytes = new TextEncoder().encode(event.data).length;
      if (bytes > SHARE_BRIDGE_LIMITS.messageMaxBytes) return false;
      if (
        ingress.length + (handling ? 1 : 0) >= 128 ||
        ingressBytes + (handling?.bytes ?? 0) + bytes > 4 * 1024 * 1024
      ) {
        failIngress();
        return false;
      }
      const entry: Incoming = { data: event.data, bytes };
      ingress.push(entry);
      ingressBytes += bytes;
      drainIngress();
      return entry.result ?? true;
    },
    dispose() {
      if (!stopped) {
        revoke();
        stopped = true;
      }
    },
  };
}
export type ShareViewerBridgeSession = ReturnType<
  typeof createShareViewerBridgeSession
>;
