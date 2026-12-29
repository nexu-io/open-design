import path from 'node:path';

/**
 * Inline local stylesheets (any attribute order, recursive @import, CSS url(...) resolved
 * relative to each stylesheet), inline <style> blocks, local scripts, images, sources,
 * and video posters so exported standalone HTML stays visually intact offline.
 */
export function inlineDesignHtml(
  entry: string,
  files: Map<string, Buffer>,
  mimeFor: (filePath: string) => string,
): string | null {
  let html = files.get(entry)?.toString('utf8');
  if (html === undefined) return null;

  const resolveLocal = (ref: string, fromFile: string): string | null => {
    const trimmed = ref.trim();
    if (!trimmed || /^(?:https?:|data:|blob:|#|mailto:|javascript:|\/\/)/i.test(trimmed)) return null;
    const clean = trimmed.split(/[?#]/)[0];
    if (!clean) return null;
    const baseDir = clean.startsWith('/') ? '' : path.posix.dirname(fromFile);
    const rawJoined = clean.startsWith('/') ? clean.slice(1) : path.posix.join(baseDir, clean);
    const joined = path.posix.normalize(rawJoined).replace(/^\.\//, '');
    if (joined.startsWith('..')) return null;
    return files.has(joined) ? joined : null;
  };

  const toDataUri = (filePath: string) =>
    `data:${mimeFor(filePath).split(';')[0]};base64,${files.get(filePath)!.toString('base64')}`;

  const inlineCss = (cssText: string, cssFile: string, visited: Set<string>): string => {
    let expanded = cssText.replace(
      /@import\s+(?:url\(\s*["']?([^"')]+)["']?\s*\)|["']([^"']+)["'])\s*([^;]*);/gi,
      (match, urlRef, strRef, mediaQuery) => {
        const ref = (urlRef || strRef || '').trim();
        const imported = resolveLocal(ref, cssFile);
        if (!imported || visited.has(imported)) return match;
        visited.add(imported);
        const nested = inlineCss(files.get(imported)!.toString('utf8'), imported, visited);
        const mq = typeof mediaQuery === 'string' ? mediaQuery.trim() : '';
        return mq ? `@media ${mq} {\n${nested}\n}` : nested;
      },
    );
    expanded = expanded.replace(/url\(\s*["']?([^"')]+)["']?\s*\)/gi, (m, u) => {
      const asset = resolveLocal(u, cssFile);
      return asset ? `url("${toDataUri(asset)}")` : m;
    });
    return expanded.replace(/<\/style>/gi, '<\\/style>');
  };

  const readAttr = (tag: string, name: string): string | null => {
    const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i');
    const m = re.exec(tag);
    return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
  };

  // Match <link> stylesheets regardless of attribute order (e.g. href before rel).
  html = html.replace(/<link\b[^>]*>/gi, match => {
    const rel = readAttr(match, 'rel');
    if (!rel || !rel.toLowerCase().split(/\s+/).includes('stylesheet')) return match;
    const href = readAttr(match, 'href');
    if (!href) return match;
    const target = resolveLocal(href, entry);
    if (!target) return match;
    const css = inlineCss(files.get(target)!.toString('utf8'), target, new Set([target]));
    const media = readAttr(match, 'media');
    const mediaAttr = media ? ` media="${media.replace(/"/g, '&quot;')}"` : '';
    return `<style data-inlined="${target}"${mediaAttr}>\n${css}\n</style>`;
  });

  // Rewrite local @import and url(...) inside existing inline <style> blocks.
  html = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (match, openTag, body, closeTag) => {
    if (/\bdata-inlined=/i.test(openTag)) return match;
    return `${openTag}${inlineCss(body, entry, new Set([entry]))}${closeTag}`;
  });

  html = html.replace(/<script\b[^>]*>\s*<\/script>/gi, match => {
    const src = readAttr(match, 'src');
    if (!src) return match;
    const target = resolveLocal(src, entry);
    if (!target) return match;
    const type = readAttr(match, 'type');
    const typeAttr = type ? ` type="${type.replace(/"/g, '&quot;')}"` : '';
    return `<script data-inlined="${target}"${typeAttr}>\n${files.get(target)!.toString('utf8').replace(/<\/script>/gi, '<\\/script>')}\n</script>`;
  });

  html = html.replace(/(<(?:img|source)\b[^>]*\bsrc=)(["'])([^"']+)(\2)/gi, (match, pre, q, src, post) => {
    const target = resolveLocal(src, entry);
    return target ? `${pre}${q}${toDataUri(target)}${post}` : match;
  });

  html = html.replace(/(<video\b[^>]*\bposter=)(["'])([^"']+)(\2)/gi, (match, pre, q, poster, post) => {
    const target = resolveLocal(poster, entry);
    return target ? `${pre}${q}${toDataUri(target)}${post}` : match;
  });

  return html;
}
