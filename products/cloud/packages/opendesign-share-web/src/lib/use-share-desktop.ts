import { useSyncExternalStore } from "react";

const desktopQuery = "(min-width: 1024px)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function getSnapshot() {
  return window.matchMedia(desktopQuery).matches;
}

// Fail closed during server rendering: desktop controls are not mounted.
export function useShareDesktop() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
