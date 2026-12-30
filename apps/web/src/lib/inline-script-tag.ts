// Consumes each attribute together with its value, so text inside another
// attribute's quotes is never read as an attribute name.
const HTML_ATTR = /\s([^\s=>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

const JAVASCRIPT_TYPE =
  /^(?:(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/;

/**
 * Replace `<script src="...">` with a tag that carries the script itself.
 *
 * Browsers ignore `defer` on a script without `src` and run it immediately,
 * before the elements after it are parsed. A deferred classic script therefore
 * keeps a `src`, as a data: URL. Module scripts are deferred anyway, and types
 * such as `text/babel` are read from the tag's text, so both are inlined.
 */
export function buildInlineScriptTag(tag: string, js: string, extraAttrs = ''): string {
  const open = tag.match(/^<script\b[^>]*>/i)?.[0] ?? '<script>';
  const attrs = open
    .replace(/^<script/i, '')
    .replace(/>$/i, '')
    .replace(/\ssrc\s*=\s*(['"])[\s\S]*?\1/i, '') + extraAttrs;
  if (isDeferredClassicScript(open)) {
    return `<script src="data:text/javascript;charset=utf-8;base64,${utf8ToBase64(js)}"${attrs}></script>`;
  }
  return `<script${attrs}>\n${js.replace(/<\/script/gi, '<\\/script')}\n</script>`;
}

function isDeferredClassicScript(openTag: string): boolean {
  const attrs = new Map<string, string>();
  for (const [, name = '', doubleQuoted, singleQuoted, unquoted] of openTag.matchAll(HTML_ATTR)) {
    const key = name.toLowerCase();
    if (!attrs.has(key)) attrs.set(key, doubleQuoted ?? singleQuoted ?? unquoted ?? '');
  }
  if (!attrs.has('defer') || attrs.has('async')) return false;
  const type = (attrs.get('type') ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return type === '' || JAVASCRIPT_TYPE.test(type);
}

function utf8ToBase64(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
