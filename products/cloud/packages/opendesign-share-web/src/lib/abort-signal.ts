/**
 * OPEND-7272: `AbortSignal.any` (Chrome/Edge 116, Safari 17.4) and
 * `AbortSignal.timeout` (Chrome 103, Safari 16) throw "is not a function" on
 * older browsers, which stopped the pricing catalog request before it was
 * sent. Use these helpers instead of the static methods in browser code; they
 * use the native method when it exists.
 *
 * Fallback limits: browsers before Chrome 98 / Safari 15.4 ignore an abort
 * reason, so a fallback timeout rejects fetch with AbortError, not
 * TimeoutError (check `signal.aborted` to tell a timeout apart). The fallback
 * `anySignal` detaches from its inputs only when it aborts, so abort a
 * per-round input once the round ends when combining with a long-lived signal.
 */

function timeoutReason() {
  try {
    return new DOMException("signal timed out", "TimeoutError");
  } catch {
    const error = new Error("signal timed out");
    error.name = "TimeoutError";
    return error;
  }
}

/** A signal that aborts after `ms` milliseconds (like `AbortSignal.timeout`). */
export function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(timeoutReason()), ms);
  return controller.signal;
}

/** A signal that aborts as soon as any input aborts (like `AbortSignal.any`). */
export function anySignal(signals: Iterable<AbortSignal>): AbortSignal {
  const inputs = Array.from(signals);
  if (typeof AbortSignal.any === "function") return AbortSignal.any(inputs);
  const controller = new AbortController();
  const aborted = inputs.find((signal) => signal.aborted);
  if (aborted) {
    controller.abort(aborted.reason);
    return controller.signal;
  }
  const listeners = inputs.map((signal) => {
    const onAbort = () => {
      for (const [input, listener] of listeners)
        input.removeEventListener("abort", listener);
      controller.abort(signal.reason);
    };
    signal.addEventListener("abort", onAbort);
    return [signal, onAbort] as const;
  });
  return controller.signal;
}
