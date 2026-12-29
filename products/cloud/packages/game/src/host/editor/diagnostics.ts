export function getStudioSaveStatusCode(error: unknown): number | undefined {
  const seen = new Set<unknown>();
  while (error && typeof error === "object" && !seen.has(error)) {
    seen.add(error);
    const data = error as Record<string, unknown>;
    for (const key of ["statusCode", "status", "status_code"]) {
      const value = data[key];
      if (typeof value === "number" && Number.isFinite(value)) return value;
    }
    error = data.cause;
  }
  return undefined;
}

// The legacy diagnostic upload service is not available in the shell.
// Keep generic fallback warnings local and never log user-provided messages.
export function diagnosticsActive(): boolean {
  return false;
}

export function recordBrowserDiagnostic(kind: string) {
  if (kind === "toast_fallback") console.warn("Game displayed a fallback error message.");
}

export function reportEditorSaveFailed(): void {
  // Game MFE does not host the Motion or Design editors.
}
