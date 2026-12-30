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

// History is Studio-only. Keep the legacy projectId used by window ownership
// separate so unrelated resources with the same ID never share a window key.
export type RecentProject = { id: string; kind?: "agent" | "design" | "tv" };

export function recentProject(raw: string): RecentProject | undefined {
  if (!raw.startsWith(studio)) return;
  const url = URL.parse(raw);
  if (!url || !url.href.startsWith(studio)) return;
  const path = relativePath(url);
  if (!path) return;
  const agent = /^\/agent\/([A-Za-z0-9_-]{1,128})\/?$/.exec(path);
  if (agent) return { kind: "agent", id: agent[1]! };
  const design = /^\/(?:studios\/)?design\/projects\/([A-Za-z0-9_-]{1,128})\/?$/.exec(path);
  if (design) return { kind: "design", id: design[1]! };
  const tv = /^\/(?:studios\/)?tv\/projects\/([A-Za-z0-9_-]{1,128})(?:\/(?:canvas|storyboard|interactive)(?:\/[A-Za-z0-9_-]{1,128})?)?\/?$/.exec(path);
  if (tv) return { kind: "tv", id: tv[1]! };
  const id = projectId(raw);
  return id ? { id } : undefined;
}

export function recentProjectUrl({ kind, id }: RecentProject): string {
  // TV's project index selects the current canvas. Merged sites shorten /studios/tv.
  switch (kind) {
    case "agent": return studio + "agent/" + id;
    case "design": return studio + "design/projects/" + id;
    case "tv": return studio + (cloud === "local" ? "studios/" : "") + "tv/projects/" + id;
    default: return studio + "editor/" + id;
  }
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
    if (cloud !== "production" && /^\/(?:pricing|(?:[^/]+\/)pricing)(?:\/|$)/.test(path)) return;
    if (!preview.test(path) && !/^\/api\/projects\/[^/]+\/preview\//.test(path) && !/^\/auth(?:\/|$)/.test(path)) return "editor";
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
  }
  return;
}

export function isStudioSite(raw: string): boolean {
  return studioRole(raw) === "editor";
}
