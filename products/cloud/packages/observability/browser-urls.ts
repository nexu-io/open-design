import type { Envelope } from '@sentry/core';

// Apply the same request URL policy to raw attributes and serialized envelopes.
const queryField = /^(?:url\.(?:query|fragment)|http\.query|query_string|queryString)$/i;
const urlField = /^(?:url|url\.(?:full|original|path)|http\.(?:url|target)|location|referer|referrer|from|to|filename|abs_path)$/i;

function cleanText(text: string, field: string): string {
  if (urlField.test(field)) {
    const path = text.split(/[?#]/, 1)[0];
    return path.replace(/^https?:\/\/[^/]+/i, '') || '/';
  }
  if (!text.includes('?') && !text.includes('#')) return text;
  return text.replace(/[^\s"'<>]+/g, token => {
    const end = token.search(/[?#]/);
    if (end < 0) return token;
    const path = token.slice(0, end);
    if (!path.includes('/') && !/^[^#?]+\?[^=]+=/.test(token)) return token;
    return path.replace(/^https?:\/\/[^/]+/i, '') || '/';
  });
}

export function cleanRequestUrls<T>(value: T): T {
  function clean(input: unknown, field: string, depth: number): unknown {
    if (typeof input === 'string') return cleanText(input, field);
    if (!input || typeof input !== 'object') return input;
    if (depth > 24) return undefined;
    if (Array.isArray(input)) return input.map(item => clean(item, field, depth + 1));
    if (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) return input;
    const entries = Object.entries(input).filter(([key]) => !queryField.test(key));
    return Object.fromEntries(entries.map(([key, child]) =>
      [key, clean(child, key === 'value' && urlField.test(field) ? field : key, depth + 1)]));
  }
  return clean(value, '', 0) as T;
}

// Sentry 11 falls back to the original span on a null callback result. Preserve
// the prior filter through its object copies until the final envelope is built.
export const excludedSpan = Symbol('excludedSpan');

export function cleanBrowserEnvelope(envelope: Envelope): void {
  envelope[0] = cleanRequestUrls(envelope[0]);
  const items = envelope[1];
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    const [header, payload] = item;
    if (header.type === 'attachment') continue;
    if (header.type === 'span' && payload && typeof payload === 'object' && 'items' in payload && Array.isArray(payload.items)) {
      for (let j = payload.items.length - 1; j >= 0; j--) {
        if (excludedSpan in payload.items[j]) payload.items.splice(j, 1);
      }
      if (!payload.items.length) {
        items.splice(i, 1);
        continue;
      }
      header.item_count = payload.items.length;
    }
    item[1] = cleanRequestUrls(payload);
  }
}
