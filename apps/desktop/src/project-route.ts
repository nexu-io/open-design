export const studio = "https://open-design.ai/studio/";

export function projectId(raw: string): string | undefined {
  const url = URL.parse(raw);
  if (!url || url.username || url.password) return;
  const match = url.origin === new URL(studio).origin
    ? /^\/studio\/(?:editor|project)\/([A-Za-z0-9_-]{1,128})\/?$/.exec(url.pathname)
    : url.origin === "https://apps.open-design.ai" && /^\/editor\/([A-Za-z0-9_-]{1,128})\/?$/.exec(url.pathname);
  return match ? match[1] : undefined;
}

// These endpoints serve the project's own bytes, including arbitrary HTML.
export const previewPatterns: string[] = [studio, "https://apps.open-design.ai/"].flatMap(base =>
  ["raw", "powered", "preview/"].map(route => base + "api/projects/*/" + route + "*"));

export function studioRole(raw: string): "editor" | "preview" | undefined {
  const url = URL.parse(raw);
  if (!url || url.username || url.password || /%2f|%5c/i.test(url.pathname)) return;
  let path = url.pathname;
  if (url.href.startsWith(studio)) path = path.slice("/studio".length);
  else if (url.origin !== "https://apps.open-design.ai") return;
  // Only canonical preview routes match the partition preload exclusions.
  const preview = /^\/api\/projects\/[^/]+\/(?:raw|powered)(?:\/|$)/;
  if (preview.test(path)) return "preview";
  try {
    path = decodeURIComponent(path).replace(/^\/+/, "/").toLowerCase();
    if (!preview.test(path) && !/^\/api\/projects\/[^/]+\/preview\//.test(path) && !/^\/auth(?:\/|$)/.test(path)) return "editor";
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
  }
  return;
}

export function isStudioSite(raw: string): boolean {
  return studioRole(raw) === "editor";
}
