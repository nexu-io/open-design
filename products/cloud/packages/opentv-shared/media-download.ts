import { standaloneApiPrefix } from './api-prefix.ts';

// Hosted project URLs may have a different API prefix. Native saves are
// restricted to the standalone project file endpoint.
export function projectMediaFile(source: string) {
  const match = /^((?:\/[^/?#]+)*)\/projects\/[^/?#]+\/assets\/file\?([^#]*)/.exec(source);
  if (!match) return;
  const file = new URLSearchParams(match[2]).get('path');
  const extension = file?.match(/\.(png|jpe?g|gif|webp|bmp|avif|svg|mp4|mov|webm|m4v|mkv|avi)$/i)?.[1].toLowerCase();
  if (extension) return { extension, standalone: match[1] === standaloneApiPrefix };
}

export function mediaFilename(title: string, extension: string) {
  const suffix = '.' + extension;
  return title.toLowerCase().endsWith(suffix) ? title : title + suffix;
}
