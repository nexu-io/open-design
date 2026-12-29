export function isYieldedCatalogBakeResult(value: unknown): boolean {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'status' in value &&
      (value as { status?: unknown }).status === 'yielded',
  );
}
