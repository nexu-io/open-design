const forwardedShareClicks = new WeakSet<HTMLButtonElement>();

/** Opens the share control from a remix action that already reported its click. */
export function openGameShareFromRemix(trigger: HTMLButtonElement | null | undefined) {
  if (!trigger) return;
  forwardedShareClicks.add(trigger);
  try {
    trigger.click();
  } finally {
    forwardedShareClicks.delete(trigger);
  }
}

export function isForwardedShareClick(target: EventTarget) {
  return target instanceof HTMLButtonElement && forwardedShareClicks.has(target);
}
