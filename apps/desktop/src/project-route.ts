export const studio = "https://open-design.ai/studio/";

export function projectId(raw: string): string | undefined {
  const url = URL.parse(raw);
  if (!url || url.username || url.password) return;
  const match = url.origin === new URL(studio).origin
    ? /^\/studio\/(?:editor|project)\/([A-Za-z0-9_-]{1,128})\/?$/.exec(url.pathname)
    : url.origin === "https://apps.open-design.ai" && /^\/editor\/([A-Za-z0-9_-]{1,128})\/?$/.exec(url.pathname);
  return match ? match[1] : undefined;
}

export function isStudioSite(raw: string): boolean {
  const url = URL.parse(raw);
  if (!url || url.username || url.password || /%2f|%5c/i.test(url.pathname)) return false;
  let path = url.pathname;
  if (url.origin === new URL(studio).origin && path.startsWith("/studio/")) {
    path = path.slice("/studio".length);
  } else if (url.origin !== "https://apps.open-design.ai") return false;
  try {
    return !/^\/+auth(?:\/|$)/i.test(decodeURIComponent(path));
  } catch { return false; }
}
