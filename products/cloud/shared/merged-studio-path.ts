// Keep this module independent of the catalog: the browser installs URL translation before loading Studio.
export const specialtyStudios = ['game', 'tv', 'shorts', 'marketing', 'ads', 'explainer', '3d'] as const;
/**
 * Studios whose home route lives canonically at `/studios/<id>` while preserving
 * non-home subpaths (such as `/design/projects/:projectId`) unchanged.
 */
const canonicalStudioHomes = new Set<string>(['motion', 'design']);
const studios = new Set<string>([...specialtyStudios, ...canonicalStudioHomes, 'cinema', 'sound', 'audio']);

export function isStudioHome(path: string): boolean {
  return /^\/[^/]+\/?$/.test(path) && studios.has(path.split('/')[1]);
}

/** Page-prefix-relative URLs only. Leave protocol /mcp and unrelated site pages alone. */
export function mergedStudioPath(input: string): string {
  const [path] = input.split(/[?#]/, 1);
  const rest = input.slice(path.length);
  if (/^\/mcp-setup\/?$/.test(path)) return '/mcp/' + rest;
  const match = /^\/(?:studios\/)?([^/]+)(\/.*)?$/.exec(path);
  if (!match || !studios.has(match[1])) return input;
  return '/' + match[1] + (match[2] || '/') + rest;
}

/** Translate a merged document back to the existing workspace and server route vocabulary. */
export function internalStudioPath(input: string): string {
  if (/^\/mcp\/(?=[?#]|$)/.test(input)) return '/mcp-setup' + input.slice(5);
  const segment = input.split(/[/?#]/, 2)[1];
  if (specialtyStudios.some(id => id === segment)) {
    return '/studios' + input.replace(/^\/([^/?#]+)\/(?=[?#]|$)/, '/$1');
  }
  if (canonicalStudioHomes.has(segment) && /^\/[^/?#]+\/?(?=[?#]|$)/.test(input)) {
    return '/studios' + input.replace(/^\/([^/?#]+)\/(?=[?#]|$)/, '/$1');
  }
  return input;
}
