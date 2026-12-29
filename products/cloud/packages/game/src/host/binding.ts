import type { BoundGameHost, Off } from "./types.ts";

let active: BoundGameHost | undefined;

// Non-React adapters capture this once when starting work. Never look up a
// replacement mount from a completion callback.
export function getGameHost(): BoundGameHost {
  if (!active || active.signal.aborted) throw new Error("Game host is not mounted");
  return active;
}

export function isCurrentGameHost(host: BoundGameHost): boolean {
  return active === host && !host.signal.aborted;
}

export function bindGameHost(host: BoundGameHost): Off {
  host.signal.throwIfAborted();
  if (active && !active.signal.aborted) throw new Error("Game host is already mounted");
  active = host;
  let released = false;
  function release() {
    if (released) return;
    released = true;
    host.signal.removeEventListener("abort", release);
    if (active === host) active = undefined;
  }
  host.signal.addEventListener("abort", release, { once: true });
  return release;
}
