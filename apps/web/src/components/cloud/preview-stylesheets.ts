import { parse, type DefaultTreeAdapterMap } from 'parse5';
import { resolveRelativeAssetPath, rootRelativeProjectAssetPath } from '../file-viewer-preview-assets';

interface Sheet {
  start: number;
  end: number;
  path?: string;
  media?: string;
  disabled: boolean;
}

// Parse inertly, without initiating requests. Retain source offsets so the rest
// of the document (including its original html/body attributes) stays intact.
export function projectStylesheets(markup: string, owner: string, paths: ReadonlySet<string>): Sheet[] {
  if (!/<link\b|@import/i.test(markup)) return [];
  const sheets: Sheet[] = [];
  const nodes: DefaultTreeAdapterMap['node'][] = [parse(markup, { sourceCodeLocationInfo: true })];
  while (nodes.length) {
    const node = nodes.pop()!;
    if ('childNodes' in node) {
      for (const child of node.childNodes) nodes.push(child);
    }
    if (!('tagName' in node) || !node.sourceCodeLocation) continue;
    const { startTag, endTag } = node.sourceCodeLocation;
    if (node.tagName === 'style' && startTag && endTag) {
      // Keep all original style attributes. Only replace the raw text between the tags.
      sheets.push({ start: startTag.endOffset, end: endTag.startOffset, disabled: false });
    }
    if (node.tagName !== 'link') continue;
    const attrs = new Map(node.attrs.map(attr => [attr.name, attr.value]));
    const rel = attrs.get('rel')?.toLowerCase().split(/\s+/);
    if (!rel?.includes('stylesheet')) continue;
    const href = attrs.get('href') ?? '';
    const path = rootRelativeProjectAssetPath(href, paths) ?? resolveRelativeAssetPath(owner, href);
    if (!path || !paths.has(path) || !/\.css$/i.test(path)) continue;
    const { startOffset, endOffset } = node.sourceCodeLocation;
    sheets.push({ start: startOffset, end: endOffset, path, media: attrs.get('media'),
      disabled: attrs.has('disabled') || rel.includes('alternate') });
  }
  return sheets.sort((a, b) => a.start - b.start);
}

// Expand plain leading project imports in cascade order. The URL rewriter
// already resolved paths relative to each owner. Visit each URL once per
// sheet so cycles and diamond imports cannot grow the output exponentially.
function expandImports(text: string, cssByUrl?: ReadonlyMap<string, string>) {
  const pending = [text];
  const seen = new Set<string>();
  const leading = /^@import\s+url\(\s*(['"]?)(blob:[^'")\s#]+|about:blank)(?:[#?][^'")\s]*)?\1\s*\)\s*;/i;
  const output: string[] = [];
  while (pending.length) {
    const current = pending.pop()!.trimStart();
    const commentEnd = current.startsWith('/*') ? current.indexOf('*/', 2) : -1;
    if (commentEnd >= 0) {
      output.push(current.slice(0, commentEnd + 2));
      pending.push(current.slice(commentEnd + 2));
      continue;
    }
    const match = leading.exec(current);
    if (!match) { output.push(current); continue; }
    pending.push(current.slice(match[0].length));
    const url = match[2]!;
    const imported = cssByUrl?.get(url);
    if (imported && !seen.has(url)) {
      seen.add(url);
      pending.push(imported);
    }
  }
  return output.join('\n');
}

// srcdoc inherits the host CSP. The shell allows inline styles but blocks
// blob: stylesheets. Never place a pending about:blank link in the frame.
export function renderPreviewMarkup(markup: string, sheets: Sheet[],
  assets: { urls: Map<string, string>; cssByUrl: Map<string, string> } | undefined,
  rewrite: (html: string) => string) {
  let result = '';
  let cursor = 0;
  for (const sheet of sheets) {
    result += rewrite(markup.slice(cursor, sheet.start));
    cursor = sheet.end;
    const text = sheet.path ? assets?.cssByUrl.get(assets.urls.get(sheet.path) ?? '')
      : rewrite(markup.slice(sheet.start, sheet.end));
    if (sheet.disabled || !text) continue;
    const media = sheet.media ? ` media="${sheet.media.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"` : '';
    // A raw-text end tag in a CSS string or comment must never become markup.
    const safe = expandImports(text, assets?.cssByUrl).replace(/<(?=\/style)/gi, '\\3c ');
    result += sheet.path ? `<style${media}>${safe}</style>` : safe;
  }
  return result + rewrite(markup.slice(cursor));
}
