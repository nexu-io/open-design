import { posix } from 'node:path';
import type { ManifestFileEntry } from '../db/types.js';

const mimeTypes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg',
};

async function replaceAsync(text: string, pattern: RegExp, replace: (m: RegExpExecArray) => Promise<string>) {
  let output = '';
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    output += text.slice(start, match.index) + await replace(match);
    start = match.index + match[0].length;
  }
  return output + text.slice(start);
}

function attribute(tag: string, key: string) {
  for (const m of tag.matchAll(/\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    if (m[1]!.toLowerCase() !== key) continue;
    const value = m[2] ?? m[3] ?? m[4]!;
    const change = (replacement: string) =>
      tag.slice(0, m.index) + replacement + tag.slice(m.index + m[0].length);
    return { value, change };
  }
}

export async function inlineHtml(
  entry: string,
  files: ReadonlyMap<string, ManifestFileEntry>,
  read: (path: string) => Promise<Buffer>,
) {
  function resolve(base: string, url: string) {
    const raw = url.trim().split(/[?#]/, 1)[0];
    if (!raw || /^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(raw)) return;
    let relative: string;
    try { relative = decodeURIComponent(raw); } catch { return; }
    if (/^\/|\\/.test(relative)) return;
    const path = posix.join(posix.dirname(base), relative);
    if (!path.startsWith('../')) return files.get(path);
  }

  const assets = new Map<string, string>();
  async function dataUri(base: string, url: string) {
    const file = resolve(base, url);
    if (!file) return;
    let uri = assets.get(file.path);
    if (!uri) {
      const type = file.contentType?.split(';')[0];
      const mime = type && /^[\w.+-]+\/[\w.+-]+$/.test(type) && type !== 'application/octet-stream'
        ? type : mimeTypes[posix.extname(file.path).slice(1).toLowerCase()] ?? 'application/octet-stream';
      uri = 'data:' + mime + ';base64,' + (await read(file.path)).toString('base64');
      assets.set(file.path, uri);
    }
    const fragment = url.match(/#[\w.-]+$/)?.[0] ?? '';
    return uri + fragment;
  }

  const styles = new Map<string, string>();
  const active = new Set<string>();
  async function stylesheet(path: string): Promise<string> {
    if (active.has(path)) return ''; // Ignore cyclic @imports as browsers do.
    const cached = styles.get(path);
    if (cached !== undefined) return cached;
    active.add(path);
    const style = await css((await read(path)).toString('utf8'), path);
    active.delete(path);
    styles.set(path, style);
    return style;
  }

  async function css(text: string, base: string): Promise<string> {
    // Keep quoted CSS content and comments opaque. Imported stylesheets have
    // their own URL base, including when an import carries a media condition.
    const tokens = /\/\*[\s\S]*?\*\/|(@import\s+)(?:"([^"]*)"|'([^']*)')|(@import\s+)?\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gi;
    return replaceAsync(text, tokens, async m => {
      const url = m[2] ?? m[3] ?? m[5] ?? m[6] ?? m[7];
      if (url === undefined) return m[0];
      if (m[1] || m[4]) {
        const file = resolve(base, url);
        if (!file) return m[0];
        const nested = await stylesheet(file.path);
        return '@import url("data:text/css;base64,' + Buffer.from(nested).toString('base64') + '")';
      }
      const uri = await dataUri(base, url);
      return uri ? 'url("' + uri + '")' : m[0];
    });
  }

  // Consume raw-text elements as units so markup in a script or comment stays inert.
  const tags = /<!--[\s\S]*?-->|(<([a-z][\w:-]*)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>)/gi;
  const html = (await read(entry)).toString('utf8');
  let output = '';
  let start = 0;
  for (let match; (match = tags.exec(html)); ) {
    output += html.slice(start, match.index);
    start = tags.lastIndex;
    const tag = match[0];
    const name = match[2]?.toLowerCase();
    if (name === 'script' || name === 'style' || name === 'textarea' || name === 'title') {
      const closing = new RegExp('</' + name + '\\s*>', 'gi');
      closing.lastIndex = start;
      const end = closing.exec(html);
      if (!end) return output + html.slice(match.index);
      const body = html.slice(start, end.index);
      start = tags.lastIndex = closing.lastIndex;
      const src = name === 'script' && attribute(tag, 'src');
      const file = src && resolve(entry, src.value);
      if (src && file) {
        const js = (await read(file.path)).toString('utf8').replace(/<\/script/gi, s => '<\\/' + s.slice(2));
        output += src.change(' data-inlined="' + src.value.replaceAll('"', '&quot;') + '"') + js + end[0];
      } else {
        output += tag + (name === 'style' ? await css(body, entry) : body) + end[0];
      }
      continue;
    }

    const rel = name === 'link' ? attribute(tag, 'rel')?.value.toLowerCase().split(/\s+/) : undefined;
    if (rel?.includes('stylesheet')) {
      const href = attribute(tag, 'href');
      const file = href && resolve(entry, href.value);
      if (file && href) {
        const style = await stylesheet(file.path);
        output += '<style data-inlined="' + href.value.replaceAll('"', '&quot;') + '">' +
          style.replace(/<\/style/gi, '<\\/style') + '</style>';
        continue;
      }
    }
    const key = name === 'img' || name === 'source' ? 'src' : name === 'video' ? 'poster'
      : rel?.some(token => token === 'icon' || token.endsWith('-icon')) ? 'href' : undefined;
    const attr = key && attribute(tag, key);
    const uri = attr && await dataUri(entry, attr.value);
    output += attr && uri ? attr.change(' ' + key + '="' + uri + '"') : tag;
  }
  return output + html.slice(start);
}
