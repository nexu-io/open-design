export type ShareMailto = { url: string; address: string };

function hasControlCharacters(value: string): boolean {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

/** Untrusted frame data only proposes a choice; never launches an app. */
export function parseShareMailto(value: unknown): ShareMailto | null {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    hasControlCharacters(value)
  )
    return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "mailto:" || url.hash) return null;
    const address = decodeURIComponent(url.pathname);
    if (!address || hasControlCharacters(address)) return null;
    return { url: url.href, address };
  } catch {
    return null;
  }
}

export function readFrameMailto(
  data: unknown,
  nonce: string,
): ShareMailto | null {
  if (typeof data !== "string" || data.length > 2400) return null;
  try {
    const value = JSON.parse(data);
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).length !== 4 ||
      value.version !== 2 ||
      value.type !== "vela:mailto" ||
      value.nonce !== nonce ||
      !value.payload ||
      typeof value.payload !== "object" ||
      Array.isArray(value.payload) ||
      Object.keys(value.payload).length !== 1 ||
      !Object.prototype.hasOwnProperty.call(value.payload, "url")
    )
      return null;
    return parseShareMailto(value.payload.url);
  } catch {
    return null;
  }
}
