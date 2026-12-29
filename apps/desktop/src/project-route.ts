import { cloud, studio, studioBases } from "./cloud.js";
export { studio };

function relativePath(url: URL): string | undefined {
  if (url.href.startsWith(studio)) return url.pathname.slice(new URL(studio).pathname.length - 1);
  if (cloud === "production" && url.origin === "https://apps.open-design.ai") return url.pathname;
  return;
}

export function projectId(raw: string): string | undefined {
  if (cloud !== "production" && !raw.startsWith(studio)) return;
  const url = URL.parse(raw);
  if (!url || url.username || url.password) return;
  const path = relativePath(url);
  if (!path) return;
  const match = url.href.startsWith(studio)
    ? /^\/(?:editor|project)\/([A-Za-z0-9_-]{1,128})\/?$/.exec(path)
    : /^\/editor\/([A-Za-z0-9_-]{1,128})\/?$/.exec(path);
  return match ? match[1] : undefined;
}

// These endpoints serve the project's own bytes, including arbitrary HTML.
export const previewPatterns = (): string[] => studioBases().flatMap(base =>
  ["raw", "powered", "preview/"].map(route => base + "api/projects/*/" + route + "*"));

export function studioRole(raw: string): "editor" | "preview" | undefined {
  if (cloud !== "production" && !raw.startsWith(studio)) return;
  const url = URL.parse(raw);
  if (!url || url.username || url.password || /%2f|%5c/i.test(url.pathname)) return;
  let path = relativePath(url);
  if (!path) return;
  // Only canonical preview routes match the partition preload exclusions.
  const preview = /^\/api\/projects\/[^/]+\/(?:raw|powered)(?:\/|$)/;
  if (preview.test(path)) return "preview";
  try {
    path = decodeURIComponent(path).replace(/^\/+/, "/").toLowerCase();
    if (cloud !== "production" && /^\/(?:pricing|cdn-cgi|(?:[^/]+\/)pricing)(?:\/|$)/.test(path)) return;
    if (!preview.test(path) && !/^\/api\/projects\/[^/]+\/preview\//.test(path) && !/^\/auth(?:\/|$)/.test(path)) return "editor";
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
  }
  return;
}

export function isStudioSite(raw: string): boolean {
  return studioRole(raw) === "editor";
}
