// bootLoading is inlined separately from the app bundle. Keep the latch on the
// document so a hidden → visible transition during module download survives.
type StartupDocument = Document & { studioWasHidden?: boolean };

export function observeStartupVisibility(doc: StartupDocument): void {
  const recordHidden = () => {
    if (doc.visibilityState !== 'hidden') return;
    doc.studioWasHidden = true;
    doc.removeEventListener('visibilitychange', recordHidden);
  };
  doc.addEventListener('visibilitychange', recordHidden);
  recordHidden();
}

export function wasStartupHidden(): boolean {
  if (typeof document === 'undefined') return false;
  if ((document as StartupDocument).studioWasHidden || document.visibilityState === 'hidden') return true;
  // Browsers with visibility timing also cover the period before inline JS ran.
  return globalThis.performance?.getEntriesByType?.('visibility-state').some(entry => entry.name === 'hidden') ?? false;
}
