import { createRequire } from 'node:module';
import type { DefaultTreeAdapterTypes } from 'parse5';

// Repository publication checks import the bundle builder before npm dependencies are installed.
const load = createRequire(import.meta.url);
function parseTitle(input: string) {
  const { parseFragment } = load('parse5') as typeof import('parse5');
  return parseFragment(input).childNodes[0];
}

/** Read title RCDATA with the same entity decoding for published and submitted HTML. */
export function decodeHtmlTitle(input: string | DefaultTreeAdapterTypes.Element): string {
  const title = typeof input === 'string' ? parseTitle(input) : input;
  if (!title || !('tagName' in title) || title.tagName !== 'title') return '';
  const child = title.childNodes[0];
  return child && 'value' in child ? child.value : '';
}
