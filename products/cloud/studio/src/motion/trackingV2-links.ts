export function buildV2ShareReturnUrl(
  baseUrl: string,
  options: { shareId: string; workId: string; path?: string },
): string {
  const url = new URL(options.path ?? '/', baseUrl);
  url.searchParams.set('od_ref_share', options.shareId);
  url.searchParams.set('od_ref_work', options.workId);
  return url.toString();
}
