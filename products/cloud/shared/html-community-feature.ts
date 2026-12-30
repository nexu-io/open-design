/** Use the same flag parser for the API and standalone Studio builds. */
export function htmlCommunityEnabled(value: unknown): boolean {
  return value === true || (typeof value === 'string' && ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase()));
}
