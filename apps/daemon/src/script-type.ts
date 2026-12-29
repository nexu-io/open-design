// `type` is the trimmed, lowercased value of a script's `type` attribute, or ''
// when the attribute is missing.
export function classifyScriptType(type: string): 'classic' | 'data' | 'module' {
  if (type === 'module') return 'module';
  if (!type || isJavaScriptMimeType(type)) return 'classic';
  return 'data';
}

function isJavaScriptMimeType(type: string): boolean {
  const essence = type.split(';', 1)[0]?.trim() ?? '';
  return /^(?:(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/u
    .test(essence);
}
