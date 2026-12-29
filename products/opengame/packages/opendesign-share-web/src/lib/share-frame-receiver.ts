/** Provisional rejection boundary, NOT a producer-compatible selection bridge.
 * Only bounded JSON strings are inspected: never serialize/traverse untrusted objects.
 * Ready is inert. No credentials, handshake, selection, network or navigation authority.
 * Nonce distinguishes documents, not malicious scripts within the same document.
 */
const SHARE_FRAME_MAX_BYTES = 4096;
const SHARE_FRAME_RATE = 20;
type Input = { source: unknown; data: unknown; origin?: unknown };
export function createShareFrameReceiver(options: {
  source: () => unknown;
  nonce: () => string | null;
  now?: () => number;
}) {
  const now = options.now ?? (() => performance.now());
  let start = now();
  let attempts = 0;
  let stopped = false;
  return {
    stop() {
      stopped = true;
    },
    receive(event: Input): boolean {
      if (stopped) return false;
      const source = options.source();
      if (source == null || event.source !== source) return false;
      const time = now();
      if (!Number.isFinite(time) || time < start) return false;
      if (time - start >= 1000) {
        start = time;
        attempts = 0;
      }
      if (attempts >= SHARE_FRAME_RATE) return false;
      attempts++;
      const data = event.data;
      if (typeof data !== "string" || data.length > SHARE_FRAME_MAX_BYTES)
        return false;
      if (new TextEncoder().encode(data).byteLength > SHARE_FRAME_MAX_BYTES)
        return false;
      try {
        const message = JSON.parse(data);
        if (!message || typeof message !== "object" || Array.isArray(message))
          return false;
        const keys = Object.keys(message);
        if (
          keys.length !== 4 ||
          !keys.every((key) =>
            ["version", "type", "nonce", "payload"].includes(key),
          )
        )
          return false;
        const nonce = options.nonce();
        if (
          !nonce ||
          message.nonce !== nonce ||
          message.version !== 1 ||
          message.type !== "share:status"
        )
          return false;
        const payload = message.payload;
        return (
          !!payload &&
          typeof payload === "object" &&
          !Array.isArray(payload) &&
          Object.keys(payload).length === 1 &&
          payload.state === "ready"
        );
      } catch {
        return false;
      }
    },
  };
}

/** Load rotates freshness; cross-origin navigation start is not observable.
 * Keep this inert until a reviewed producer/lifecycle handshake exists.
 * Nonce is intentionally never delivered to the absent producer.
 */
export function attachShareFrameReceiver(
  host: EventTarget,
  frame: EventTarget,
  source: () => unknown,
  newNonce: () => string = () => crypto.randomUUID(),
) {
  let nonce: string | null = null;
  const rotate = () => {
    nonce = null;
    try {
      nonce = newNonce();
    } catch {
      /* Fail closed without Web Crypto. */
    }
  };
  rotate();
  const receiver = createShareFrameReceiver({ source, nonce: () => nonce });
  const receive = (event: Event) => {
    receiver.receive(event as MessageEvent<unknown>);
  };
  host.addEventListener("message", receive);
  frame.addEventListener("load", rotate);
  return {
    receiver,
    dispose() {
      receiver.stop();
      nonce = null;
      host.removeEventListener("message", receive);
      frame.removeEventListener("load", rotate);
    },
  };
}
