export function observeArchiveImport(emit: () => unknown): void {
  try {
    const result = emit();
    if (result instanceof Promise) {
      // fail-open: Background tracking can reject after the import has committed.
      void result.catch(() => {});
    }
  } catch {
    // fail-open: A broken telemetry sink must never prompt a duplicate import.
  }
}
