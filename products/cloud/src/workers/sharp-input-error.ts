// Sharp's native loader (src/common.cc) exposes only text for these two input failures.
// Keep coded I/O failures and other libvips exceptions on the normal worker failure path.
export function isSharpInputError(error: unknown): error is Error {
  return error instanceof Error && !('code' in error)
    && /^Input (?:file|buffer) (?:has corrupt header:|contains unsupported image format$)/.test(error.message);
}
