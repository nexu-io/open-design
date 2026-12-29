import { fromPublic, readPublicBase } from "../../../../shared/public-base";
import { decodedUrlPath } from "@hyperframes/parsers";
import { buildProjectApiPath } from "../../utils/projectRouting";
import { MAX_VISIBLE_THUMBNAIL_FRAMES } from "../lib/timelineViewportBudgets";

export interface ThumbnailStripLayout {
  /** Width of a single tile, in CSS px. */
  frameW: number;
  /** Number of tiles needed to fill the container. */
  frameCount: number;
}

/** Quantize request identities so a pixel-by-pixel resize does not thrash the cache. */
export function quantizeThumbnailFrameCount(frameCount: number): number {
  const safeCount = Math.max(1, Number.isFinite(frameCount) ? Math.ceil(frameCount) : 1);
  const cap = 2 ** Math.floor(Math.log2(MAX_VISIBLE_THUMBNAIL_FRAMES));
  return Math.min(cap, 2 ** Math.ceil(Math.log2(safeCount)));
}

/**
 * The decoded frame tile `index` of `tileCount` shows, of a strip's `frameCount`: the last tile
 * shows the clip's last frame; the others the slice (videoThumbnailTimestamps) holding their centre.
 */
export function thumbnailFrameForTile(
  index: number,
  tileCount: number,
  frameCount: number,
): number {
  if (frameCount < 2) return 0;
  if (tileCount > 1 && index >= tileCount - 1) return frameCount - 1;
  const slices = frameCount - 1;
  return Math.min(slices - 1, Math.floor(((index + 0.5) * slices) / tileCount));
}

/**
 * Measure an image without mounting it in React's DOM. The scheduler owns the
 * abort signal, so an unmounted clip cannot leave Blink retaining a pending
 * image request and its former React tree.
 */
export function probeImageAspect(
  imageSrc: string,
  signal: AbortSignal,
  tolerateSvgError = false,
  onDimensions?: (width: number, height: number) => void,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const cleanup = () => {
      image.onload = null;
      image.onerror = null;
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      image.src = "";
      reject(new DOMException("Aborted", "AbortError"));
    };

    if (signal.aborted) {
      onAbort();
      return;
    }

    image.onload = () => {
      onDimensions?.(image.naturalWidth, image.naturalHeight);
      cleanup();
      resolve(
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? image.naturalWidth / image.naturalHeight
          : 16 / 9,
      );
    };
    image.onerror = () => {
      cleanup();
      if (tolerateSvgError && /\.svg($|\?)/i.test(imageSrc)) resolve(16 / 9);
      else reject(new Error("Image thumbnail failed to load"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    image.src = imageSrc;
  });
}

/**
 * Compute the film-strip tile layout for a clip thumbnail: tiles as tall as
 * the measured strip, sized by the media's aspect ratio, repeated to fill the
 * clip width. Degenerate aspects (0, negative, NaN, Infinity) fall back to 16:9.
 */
export function computeThumbnailStrip(
  containerWidth: number,
  aspect: number,
  clipHeight: number,
  minFrameWidth = 1,
): ThumbnailStripLayout {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  const frameW = Math.max(minFrameWidth, Math.round(clipHeight * safeAspect));
  const measured = containerWidth > 0 && clipHeight > 0;
  const frameCount = measured ? Math.max(1, Math.ceil(containerWidth / frameW)) : 1;
  return { frameW, frameCount };
}

export function authoredSrcPath(src: string): string {
  return /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(src) ? src : decodedUrlPath(src);
}

/**
 * Percent-encode each segment of a composition-relative media path so filenames
 * containing spaces, parentheses, a U+202F narrow no-break space (the macOS
 * screenshot artifact), or any other non-ASCII / URL-unsafe character yield a
 * valid URL instead of a 404. Slashes are preserved as separators.
 *
 * Shared by every timeline media-URL builder (filmstrip thumbnails, audio
 * waveform, sub-composition preview) so they encode identically to the assets
 * panel — a raw segment 404s on the exact filenames the assets panel loads fine.
 */
export function encodePreviewPath(relativePath: string): string {
  return relativePath.split("/").map(encodeURIComponent).join("/");
}

/**
 * Resolve a timeline element's media src to a URL loadable from the studio
 * (parent) document. Composition-relative paths (e.g. "assets/image.png") are
 * routed through the project preview endpoint with each segment encoded.
 *
 * External http(s), `data:`, and `blob:` URLs pass through untouched. A
 * same-origin absolute URL outside the project preview endpoint is the browser's
 * resolved form of a root-relative authored path, so route it back through the
 * active project instead of accidentally fetching the Studio shell.
 */
export function resolveMediaPreviewUrl(
  src: string,
  projectId: string,
  studioOrigin?: string,
): string {
  if (!src) return src;
  if (/^(?:data:|blob:)/i.test(src)) return src;

  let relativePath = src;
  let suffix = "";
  const base = readPublicBase();
  if (/^https?:/i.test(src) || (base && src.startsWith(`${base.apiPrefix}/api/`))) {
    let parsed: URL;
    try {
      parsed = new URL(src, studioOrigin);
    } catch {
      return src;
    }
    if (!studioOrigin || parsed.origin !== studioOrigin) return src;
    // Browser-resolved media URLs are public. Keep the project API path internal
    // so waveform and thumbnail builders see only the authored filename.
    if (base && parsed.pathname.startsWith(`${base.apiPrefix}/api/`)) {
      return parsed.pathname.slice(base.apiPrefix.length) + parsed.search + parsed.hash;
    }
    if (parsed.pathname.startsWith("/api/")) return src;
    try {
      const rawPath = fromPublic(parsed.pathname, base).replace(/^\/+/, "");
      const encodedProjectId = encodeURIComponent(projectId);
      const strippedEditorPath = rawPath.startsWith(`editor/${encodedProjectId}/`)
        ? rawPath.slice(`editor/${encodedProjectId}/`.length)
        : rawPath.startsWith("editor/")
          ? rawPath.slice("editor/".length)
          : rawPath;
      relativePath = strippedEditorPath
        .split("/")
        .map(decodeURIComponent)
        .join("/");
    } catch {
      return src;
    }
    suffix = `${parsed.search}${parsed.hash}`;
  }

  return buildProjectApiPath(
    projectId,
    `/preview/${encodePreviewPath(relativePath.replace(/^\/+/, ""))}${suffix}`,
  );
}

/**
 * Resolve a timeline media src when `projectId` may still be unset.
 * Bare project-relative paths (e.g. "assets/soundtrack.m4a") cannot be fetched
 * safely without a project context — on `/editor/<id>` routes the browser would
 * resolve them to `/editor/...` (404) — so return null until a project is active.
 */
export function resolveProjectMediaUrl(
  src: string | undefined,
  projectId: string | null,
  studioOrigin?: string,
): string | null {
  if (!src) return null;
  if (projectId) {
    return resolveMediaPreviewUrl(authoredSrcPath(src), projectId, studioOrigin);
  }
  return /^(?:https?:|data:|blob:|\/)/i.test(src) ? src : null;
}
