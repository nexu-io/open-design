import { getGameHost } from "../binding.ts";

export function isolatedPreviewOrigin(): string | undefined {
  const { root, config } = getGameHost();
  const doc = root.ownerDocument;
  if (!doc.location) return undefined;
  const value = config.previewOrigin;
  if (!value || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  if (url.origin === doc.location.origin || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return undefined;
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) return undefined;
  return url.origin;
}

export function externalPage(raw: string): string | undefined {
  if (!URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return undefined;
  return url.href;
}
