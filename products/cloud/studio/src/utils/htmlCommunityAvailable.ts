export function htmlCommunityAvailable(): boolean {
  return typeof document === 'undefined'
    || !document.head?.querySelector('meta[data-html-community-disabled="1"]');
}
