const channelName = "od-auth-session";
let localChangeVersion = 0;
export const localAuthSessionChangeVersion = () => localChangeVersion;
export function notifyAuthSessionChanged(local = true) {
  if (local) localChangeVersion++;
  if (typeof window === "undefined" || !window.BroadcastChannel) return;
  const channel = new window.BroadcastChannel(channelName);
  channel.postMessage("changed");
  channel.close();
}
export function subscribeAuthSessionChanges(refresh: () => void) {
  const visible = () => {
    if (document.visibilityState === "visible") refresh();
  };
  const channel = window.BroadcastChannel
    ? new window.BroadcastChannel(channelName)
    : null;
  if (channel) channel.onmessage = refresh;
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", visible);
  return () => {
    channel?.close();
    window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", visible);
  };
}
const draftPrefix = "auth.unsent-comment:";
export function hasUnsentComments() {
  try {
    return Object.keys(window.localStorage).some((key) =>
      key.startsWith(draftPrefix),
    );
  } catch {
    return false;
  }
}
export function trackUnsentComment(active: boolean) {
  if (!active) return () => {};
  let key: string;
  try {
    key = draftPrefix + window.crypto.randomUUID();
    window.localStorage.setItem(key, "true");
  } catch {
    return () => {};
  }
  const clear = () => {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Draft presence is optional; the Viewer submission guard is authoritative.
    }
  };
  window.addEventListener("pagehide", clear);
  return () => {
    clear();
    window.removeEventListener("pagehide", clear);
  };
}
