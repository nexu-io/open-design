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
    return expanded.replace(/<\/style(?=[\s/>])/gi, '<\\/style');
  };

  const escapeAttr = (value: string): string =>
    value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const parseOpenTagAttrs = (tag: string): Map<string, string> => {
    const open = tag.match(/^<[a-z0-9-]+\b([\s\S]*?)>/i)?.[1] ?? '';
    const attrs = new Map<string, string>();
    const re = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    for (const m of open.matchAll(re)) {
      const name = m[1].toLowerCase();
      if (!attrs.has(name)) attrs.set(name, m[2] ?? m[3] ?? m[4] ?? '');
    }
    return attrs;
  };

  const insertBeforeBodyClose = (doc: string, snippet: string): string => {
    const bodyMatches = [...doc.matchAll(/<\/body\s*>/gi)];
    const lastBody = bodyMatches.at(-1);
    if (lastBody && lastBody.index !== undefined) {
      return `${doc.slice(0, lastBody.index)}${snippet}\n${doc.slice(lastBody.index)}`;
    }
    const htmlMatches = [...doc.matchAll(/<\/html\s*>/gi)];
    const lastHtml = htmlMatches.at(-1);
    if (lastHtml && lastHtml.index !== undefined) {
      return `${doc.slice(0, lastHtml.index)}${snippet}\n${doc.slice(lastHtml.index)}`;
    }
    return `${doc}\n${snippet}`;
  };

  // Match <link> stylesheets regardless of attribute order (e.g. href before rel).
  html = html.replace(/<link\b[^>]*>/gi, match => {
    const attrs = parseOpenTagAttrs(match);
    const rel = attrs.get('rel');
    if (!rel || !rel.toLowerCase().split(/\s+/).includes('stylesheet')) return match;
    const href = attrs.get('href');
    if (!href) return match;
    const target = resolveLocal(href, entry);
    if (!target) return match;
    const css = inlineCss(files.get(target)!.toString('utf8'), target, new Set([target]));
    const media = attrs.get('media');
    const mediaAttr = media ? ` media="${escapeAttr(media)}"` : '';
    const nonce = attrs.get('nonce');
    const nonceAttr = nonce ? ` nonce="${escapeAttr(nonce)}"` : '';
    return `<style data-inlined="${escapeAttr(target)}"${mediaAttr}${nonceAttr}>\n${css}\n</style>`;
  });

  // Rewrite local @import and url(...) inside existing inline <style> blocks.
  html = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (match, openTag, body, closeTag) => {
    if (/\bdata-inlined=/i.test(openTag)) return match;
    return `${openTag}${inlineCss(body, entry, new Set([entry]))}${closeTag}`;
  });

  // Inline local external scripts while preserving deferred execution order and CSP nonce.
  // Classic inline scripts ignore `defer`/`async`, so deferred/async classic scripts are
  // relocated in source order to just before </body> so body elements exist before they run.
  const deferredScripts: string[] = [];
  html = html.replace(/<script\b[^>]*>\s*<\/script\s*>/gi, match => {
    const attrs = parseOpenTagAttrs(match);
    const src = attrs.get('src');
    if (!src) return match;
    const target = resolveLocal(src, entry);
    if (!target) return match;
    const type = attrs.get('type');
    const isModule = type?.trim().toLowerCase() === 'module';
    const typeAttr = type ? ` type="${escapeAttr(type)}"` : '';
    const nonce = attrs.get('nonce');
    const nonceAttr = nonce ? ` nonce="${escapeAttr(nonce)}"` : '';
    const nomoduleAttr = attrs.has('nomodule') ? ' nomodule' : '';
    const moduleAsyncAttr = isModule && attrs.has('async') ? ' async' : '';
    const body = files.get(target)!.toString('utf8').replace(/<\/script(?=[\s/>])/gi, '<\\/script');
    const inlined = `<script data-inlined="${escapeAttr(target)}"${typeAttr}${nonceAttr}${nomoduleAttr}${moduleAsyncAttr}>\n${body}\n</script>`;
    if (!isModule && (attrs.has('defer') || attrs.has('async'))) {
      deferredScripts.push(inlined);
      return '';
    }
    return inlined;
  });

  if (deferredScripts.length > 0) {
    html = insertBeforeBodyClose(html, deferredScripts.join('\n'));
  }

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
