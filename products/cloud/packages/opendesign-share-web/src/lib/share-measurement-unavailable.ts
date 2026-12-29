export function unresolvedShareMeasurementSlug(pathname: string): string | null {
  const m = /^\/s\/([^/?#]+)/.exec(pathname);
  return m?.[1] ?? null;
}
