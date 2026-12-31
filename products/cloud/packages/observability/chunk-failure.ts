/** Vite's preload helper exposes no type or code for stylesheet failures. */
function isViteCssPreload(message: unknown): boolean {
  return typeof message === 'string' && message.startsWith('Unable to preload CSS for ');
}

/** Classify failures for reporting without changing the native reload matcher. */
export function chunkFailureCategory(message: unknown): 'css_load' | 'chunk_load' | undefined {
  if (typeof message !== 'string') return;
  if (isViteCssPreload(message) || /loading css chunk/i.test(message)) return 'css_load';
  if (/dynamically imported module|loading chunk|importing a module script|chunkloaderror/i.test(message)) return 'chunk_load';
}
