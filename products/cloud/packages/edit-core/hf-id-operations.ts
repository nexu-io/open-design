// Adapted from @hyperframes/parsers 0.9.7 hfIds.js (Apache-2.0, see LICENSE).
// Its public stamping functions do not accept an allocator. Keep the byte contract under differential test.
import { insertSourceIds } from './hf-id-source.ts';

function fnv1a(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  }
  return hash >>> 0;
}

function contentKey(element: Element): string {
  const attributes = Array.from(element.attributes)
    .filter(attr => !attr.name.toLowerCase().startsWith('data-hf-'))
    .map(attr => `${attr.name.toLowerCase()}\0${attr.value}`).sort().join('\x01');
  let text = '';
  element.childNodes.forEach(child => {
    if (child.nodeType === 3) text += child.nodeValue ?? '';
  });
  return `${element.tagName.toLowerCase()}|${attributes}|${text.trim()}`;
}

function pinnedId(element: Element) {
  return Array.from(element.attributes).find(attr => attr.name.toLowerCase() === 'data-hf-id')?.value;
}

export function createHfIdAllocator(assigned: Set<string>) {
  const next = new Map<string, number>();
  return (element: Element) => {
    const key = contentKey(element);
    // The document's assigned set only grows, so every earlier candidate remains taken.
    let duplicate = next.get(key) ?? 0;
    while (duplicate <= 10_000) {
      const hash = fnv1a(duplicate ? `${key}#${duplicate}` : key);
      const id = 'hf-' + hash.toString(36).slice(-4).padStart(4, '0');
      duplicate++;
      if (assigned.has(id)) continue;
      assigned.add(id);
      next.set(key, duplicate);
      return id;
    }
    // Preserve the parser's exact overflow spelling and behavior even for later duplicates.
    next.set(key, 10_001);
    const fallback = `hf-${fnv1a(key).toString(36)}-10001`;
    assigned.add(fallback);
    return fallback;
  };
}

// Local preview loads both modules from the installed runtime. Studio and cloud use static imports.
export function createHfIdOperations(
  { isFullHtmlDocument, parseHTMLContent }: Pick<typeof import('@hyperframes/core/compiler/html-document'), 'isFullHtmlDocument' | 'parseHTMLContent'>,
  { EXCLUDED_TAGS, walkCompositionDescendants }: Pick<typeof import('@hyperframes/parsers/hf-ids'), 'EXCLUDED_TAGS' | 'walkCompositionDescendants'>,
) {
  function assignHfIds(body: Element) {
    const assigned = new Set<string>();
    walkCompositionDescendants(body, element => {
      const id = pinnedId(element);
      if (id) assigned.add(id);
    });
    const mint = createHfIdAllocator(assigned);
    walkCompositionDescendants(body, element => {
      if (EXCLUDED_TAGS.has(element.tagName.toLowerCase()) || pinnedId(element)) return;
      element.setAttribute('data-hf-id', mint(element));
    });
  }

  function serialize(document: Document, wrapped: boolean) {
    return wrapped ? document.body.innerHTML || '' : document.toString();
  }

  function ensureHfIds(html: string): string {
    const document = parseHTMLContent(html);
    if (!document.body) return html;
    assignHfIds(document.body);
    return serialize(document, !isFullHtmlDocument(html));
  }

  function stampHfIdsInPlace(html: string): string {
    const document = parseHTMLContent(html);
    if (!document.body) return html;
    const wrapped = !isFullHtmlDocument(html);
    const elements: Element[] = [];
    function collect(element: Element) {
      elements.push(element);
      const children = Array.from(element.children);
      if (!children.length && element.tagName.toLowerCase() === 'template') {
        Array.from((element as HTMLTemplateElement).content?.children ?? []).forEach(collect);
      }
      children.forEach(collect);
    }
    if (wrapped) Array.from(document.body.children).forEach(collect);
    else collect(document.documentElement);
    const existing = elements.map(element => element.getAttribute('data-hf-id'));
    assignHfIds(document.body);
    return insertSourceIds(html, elements, existing) ?? serialize(document, wrapped);
  }

  return { ensureHfIds, stampHfIdsInPlace };
}
