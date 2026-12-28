import { SHARE_BRIDGE_CONTRACT_RUNTIME } from "./share-viewer-bridge-contract-runtime.gen.js";
import {
  SHARE_BRIDGE_LIMITS,
  SHARE_VIEWER_BRIDGE_VERSION,
  type ShareBridgeGeometryPayload,
  type ShareBridgeInitPayload,
  type ShareBridgeLocatePayload,
  type ShareBridgeLocatedPayload,
  type ShareBridgeModePayload,
  type ShareBridgePinPayload,
  type ShareBridgePinsPayload,
  type ShareBridgeReadyPayload,
  type ShareBridgeTargetPayload,
  isShareBridgeFallbackRect,
  isShareBridgePinDisplay,
  isShareBridgePinsSnapshot,
  isShareBridgeViewportRect,
} from "./share-viewer-bridge-contract.gen.js";
import { COMMENT_AUTHOR_AVATAR_COLORS } from "./share-viewer-bridge-palette.gen.js";
import { SHARE_VIEWER_BRIDGE_RUNTIME_BODY } from "./share-viewer-bridge-runtime.js";
export * from "./share-viewer-bridge-contract.gen.js";
export { SHARE_VIEWER_BRIDGE_RUNTIME_REVISION } from "./share-viewer-bridge-runtime.js";

type Payloads = {
  "share:init": ShareBridgeInitPayload;
  "share:mode": ShareBridgeModePayload;
  "share:locate": ShareBridgeLocatePayload;
  "share:pins": ShareBridgePinsPayload;
  "share:ready": ShareBridgeReadyPayload;
  "share:target": ShareBridgeTargetPayload;
  "share:pin": ShareBridgePinPayload;
  "share:located": ShareBridgeLocatedPayload;
  "share:geometry": ShareBridgeGeometryPayload;
};
export type ShareViewerBridgeMessage = {
  [K in keyof Payloads]: {
    version: typeof SHARE_VIEWER_BRIDGE_VERSION;
    type: K;
    nonce: string;
    payload: Payloads[K];
  };
}[keyof Payloads];

/** Self-contained so the exact same parser can run in the injected artifact. */
function parseBridgeMessage(
  data: unknown,
  limits: typeof SHARE_BRIDGE_LIMITS,
  guards: {
    isShareBridgeViewportRect: typeof isShareBridgeViewportRect;
    isShareBridgeFallbackRect: typeof isShareBridgeFallbackRect;
    isShareBridgePinDisplay: typeof isShareBridgePinDisplay;
    isShareBridgePinsSnapshot: typeof isShareBridgePinsSnapshot;
    SHARE_VIEWER_BRIDGE_VERSION: typeof SHARE_VIEWER_BRIDGE_VERSION;
  },
): ShareViewerBridgeMessage | null {
  if (typeof data !== "string" || data.length > limits.messageMaxBytes)
    return null;
  let bytes = 0;
  for (const char of data) {
    const point = char.codePointAt(0) ?? 0;
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
    if (bytes > limits.messageMaxBytes) return null;
  }
  const record = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === "object" && !Array.isArray(value);
  const exact = (
    value: unknown,
    keys: string[],
  ): value is Record<string, unknown> =>
    record(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.keys(value).includes(key));
  const text = (
    value: unknown,
    maximum: number,
    empty = false,
  ): value is string =>
    typeof value === "string" &&
    (empty || value.length > 0) &&
    value.length <= maximum;
  const anchor = (value: unknown) =>
    exact(value, ["id", "elementId", "selector"]) &&
    text(value.id, limits.idMaxLength) &&
    text(value.elementId, limits.elementIdMaxLength) &&
    text(value.selector, limits.selectorMaxLength);
  const pin = (value: unknown, geometry = false) =>
    exact(
      value,
      geometry ? ["kind", "id", "found", "rect"] : ["id", "found", "rect"],
    ) &&
    text(value.id, limits.idMaxLength) &&
    typeof value.found === "boolean" &&
    (value.found
      ? guards.isShareBridgeViewportRect(value.rect)
      : guards.isShareBridgeFallbackRect(value.rect));
  const pinItem = (value: unknown) => {
    if (!record(value)) return false;
    const { display, forceGhost, ghostPosition, ...rest } = value;
    return (
      anchor(rest) &&
      (!Object.prototype.hasOwnProperty.call(value, "display") ||
        guards.isShareBridgePinDisplay(display)) &&
      (!Object.prototype.hasOwnProperty.call(value, "forceGhost") ||
        typeof forceGhost === "boolean") &&
      (!Object.prototype.hasOwnProperty.call(value, "ghostPosition") ||
        guards.isShareBridgeFallbackRect(ghostPosition))
    );
  };
  try {
    const value: unknown = JSON.parse(data);
    if (
      !exact(value, ["version", "type", "nonce", "payload"]) ||
      value.version !== guards.SHARE_VIEWER_BRIDGE_VERSION ||
      typeof value.nonce !== "string" ||
      value.nonce.length !== limits.nonceLength ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value.nonce,
      )
    )
      return null;
    const payload = value.payload;
    let valid = false;
    switch (value.type) {
      case "share:init":
      case "share:mode":
        valid =
          exact(payload, ["enabled"]) && typeof payload.enabled === "boolean";
        break;
      case "share:ready":
        valid = exact(payload, []);
        break;
      case "share:locate":
        valid = anchor(payload);
        break;
      case "share:pins":
        valid =
          (exact(payload, ["items"]) ||
            exact(payload, ["items", "snapshot"])) &&
          Array.isArray(payload.items) &&
          (!Object.prototype.hasOwnProperty.call(payload, "snapshot") ||
            guards.isShareBridgePinsSnapshot(
              payload.snapshot,
              payload.items.length,
            )) &&
          payload.items.length <= limits.pinsMaxItems &&
          payload.items.every(pinItem) &&
          new Set(payload.items.map((item: { id: string }) => item.id)).size ===
            payload.items.length;
        break;
      case "share:target":
        valid =
          exact(payload, ["elementId", "selector", "htmlHint", "rect"]) &&
          text(payload.elementId, limits.elementIdMaxLength) &&
          text(payload.selector, limits.selectorMaxLength) &&
          text(payload.htmlHint, limits.htmlHintMaxLength, true) &&
          guards.isShareBridgeViewportRect(payload.rect);
        break;
      case "share:pin":
      case "share:located":
        valid = pin(payload);
        break;
      case "share:geometry":
        valid =
          record(payload) &&
          (payload.kind === "pin"
            ? pin(payload, true)
            : payload.kind === "target" &&
              exact(payload, [
                "kind",
                "elementId",
                "selector",
                "found",
                "rect",
              ]) &&
              text(payload.elementId, limits.elementIdMaxLength) &&
              text(payload.selector, limits.selectorMaxLength) &&
              (payload.found === true
                ? guards.isShareBridgeViewportRect(payload.rect)
                : payload.found === false && payload.rect === null));
        break;
    }
    // Every member's payload is exhaustively checked above; never expose unknown data.
    return valid ? (value as ShareViewerBridgeMessage) : null;
  } catch {
    return null;
  }
}

export function parseShareViewerBridgeMessage(
  data: unknown,
): ShareViewerBridgeMessage | null {
  return parseBridgeMessage(data, SHARE_BRIDGE_LIMITS, {
    isShareBridgeViewportRect,
    isShareBridgeFallbackRect,
    isShareBridgePinDisplay,
    isShareBridgePinsSnapshot,
    SHARE_VIEWER_BRIDGE_VERSION,
  });
}

/** Static source only; caller data is never interpolated. API/shared builds use
 * tsc, and the built-module unit test executes the delivered bytes, not a mock.
 * The parser core has no free variables; names/default import aliases cannot
 * silently differ between the host validator and injected document validator.
 */
export function shareViewerBridgeScript(): string {
  return `(()=>{const contract=(function(exports){${SHARE_BRIDGE_CONTRACT_RUNTIME}\nreturn exports;})({});\nconst SHARE_BRIDGE_LIMITS=contract.SHARE_BRIDGE_LIMITS; const palette=${JSON.stringify(COMMENT_AUTHOR_AVATAR_COLORS)};\nconst parseCanonical=(${parseBridgeMessage.toString()});\nconst parseShareViewerBridgeMessage=(data)=>parseCanonical(data,SHARE_BRIDGE_LIMITS,contract);\n${SHARE_VIEWER_BRIDGE_RUNTIME_BODY}})();`;
}
