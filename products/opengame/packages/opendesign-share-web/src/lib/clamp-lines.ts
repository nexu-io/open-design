/** Display-only predicate. The caller measures rendered lines, never text length. */
export function shouldExpandText(renderedLines: number): boolean {
  return renderedLines > 3;
}
