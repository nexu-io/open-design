// Source alignment adapted from @hyperframes/parsers 0.9.7 hfIds.js (Apache-2.0, see LICENSE).
// Preserve authored whitespace and quotes. Fall back to DOM serialization on ambiguous alignment.
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'noembed', 'noframes']);
const IMPLIED = new Set(['html', 'head', 'body', 'tbody']);

interface StartTag {
  name: string;
  nameEnd: number;
  bracket: number;
}

function closingBracket(html: string, from: number) {
  let quote = '';
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i;
  }
  return -1;
}

function startTags(html: string) {
  const tags: StartTag[] = [];
  let i = html.indexOf('<');
  while (i >= 0) {
    const name = /^<([a-zA-Z][^\s/>]*)/.exec(html.slice(i, i + 128));
    if (!name) {
      const comment = html.startsWith('<!--', i);
      const end = comment ? html.indexOf('-->', i + 4) : html.indexOf('>', i);
      i = end < 0 ? -1 : html.indexOf('<', end + (comment ? 3 : 1));
      continue;
    }
    const nameEnd = i + name[0].length;
    const bracket = closingBracket(html, nameEnd);
    if (bracket < 0) return null;
    const tag = name[1].toLowerCase();
    tags.push({ name: tag, nameEnd, bracket });
    let after = bracket;
    if (RAW_TEXT.has(tag)) {
      const close = new RegExp(`</${tag}(?=[\\s/>]|$)`, 'gi');
      close.lastIndex = bracket;
      after = close.exec(html)?.index ?? -1;
    }
    i = after < 0 ? -1 : html.indexOf('<', after + 1);
  }
  return tags;
}

function emptyValue(html: string, tag: StartTag) {
  let quote = '';
  let open = '';
  for (const c of html.slice(tag.nameEnd, tag.bracket)) {
    open += quote && c !== quote ? ' '.repeat(c.length) : c;
    if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
  }
  const match = /\sdata-hf-id\s*=\s*(["'])\1/i.exec(open);
  return match ? tag.nameEnd + match.index + match[0].length - 1 : null;
}

export function insertSourceIds(html: string, elements: Element[], existing: (string | null)[]) {
  const tags = startTags(html);
  if (!tags) return null;
  let next = 0;
  let from = 0;
  let out = '';
  for (const [n, element] of elements.entries()) {
    const id = existing[n] ? null : element.getAttribute('data-hf-id');
    const name = element.tagName.toLowerCase();
    const tag = tags[next];
    if (tag?.name !== name) {
      if (!id && IMPLIED.has(name)) continue;
      return null;
    }
    next++;
    if (!id) continue;
    const fill = existing[n] === '';
    const at = fill ? emptyValue(html, tag) : tag.nameEnd;
    if (at === null) return null;
    out += html.slice(from, at) + (fill ? id : ` data-hf-id="${id}"`);
    from = at;
  }
  return next === tags.length ? out + html.slice(from) : null;
}
