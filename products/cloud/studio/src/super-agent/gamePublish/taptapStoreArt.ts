/**
 * TapTap store art, built in the browser from the game's own cover and metadata.
 * Sizes follow https://developer.taptap.cn/docs/store/release/publish/material/ (checked 2026-12-02):
 *  - icon: at least 512 × 512, square corners, no white, black or transparent background;
 *  - 16:9 image: at least 1920 × 1080, at most 4 MB, showing the game name clearly and no other slogans;
 *  - screenshots: at least 3 different ones, landscape ≥ 1280 × 720 or portrait ≥ 720 × 1280, at most 4 MB each.
 * The Mini Game material page is stricter (images under 2 MB), so every image is kept under 2 MB.
 *
 * When the game already has valid gameplay screenshots (e.g. from opendesign_verify(studio="game", verifier="playtest")
 * under assets/playtests/ or explicit assets/screenshots/ files returned by GET /motion-api/games/:id/files),
 * they are packed into the store-art zip as screenshot-1..3. Otherwise, missing slots are reported explicitly
 * in `checks`, `gaps`, `screenshots`, and store-text.txt so the conversation Agent captures them.
 */
import { prioritizeGameScreenshotPaths } from '../../../../shared/playtest-screenshots';
import { getGameFetch } from '../../gameHostBoundary/api';
import { gameReader, formatBytes, zipStore, type GamePackageCheck, type GamePackageResult } from './gamePackage';

export const TAPTAP_ICON_SIZE = 512;
export const TAPTAP_PROMO = { width: 1920, height: 1080 } as const;
/** Mini Game material limit; the store page itself allows 4 MB. */
export const TAPTAP_IMAGE_LIMIT_BYTES = 2 * 1024 * 1024;
export const TAPTAP_SCREENSHOT_COUNT = 3;

export interface TaptapGameMeta {
  title: string;
  description: string;
  orientation?: 'portrait' | 'landscape';
}

export interface RasterizeOptions {
  /** When set, renders the game name cleanly over the 16:9 promo image with no extra slogans. */
  promoTitle?: string;
}

/** Draws `source` into a width × height image (centre crop, like CSS object-fit: cover) on an opaque background. */
export type Rasterize = (
  source: ImageBitmap,
  width: number,
  height: number,
  type: 'image/png' | 'image/jpeg',
  quality?: number,
  options?: RasterizeOptions,
) => Promise<Blob>;

export interface TaptapStoreArtGap {
  item: 'icon' | 'promo' | 'gameName' | 'description' | 'screenshots';
  missingCount?: number;
  reason: string;
}

export interface TaptapStoreArtScreenshotSummary {
  required: number;
  included: number;
  missing: number;
  files: string[];
}

export interface TaptapStoreArtResult extends GamePackageResult {
  screenshots: TaptapStoreArtScreenshotSummary;
  gaps: TaptapStoreArtGap[];
}

export interface TaptapStoreArtInput {
  revision?: string;
  coverPath?: string;
  fromInventory?: boolean;
  gameId: string;
  /** Title shown in the Studio; the game's own metadata wins when it has one. */
  gameTitle: string;
  orientation?: 'portrait' | 'landscape';
  locale?: string;
  slug: string;
  fetchImpl?: typeof fetch;
  decode?: (blob: Blob) => Promise<ImageBitmap>;
  rasterize?: Rasterize;
  /** Classifies the icon's border pixels; defaults to a canvas read of the built icon. */
  iconEdges?: (icon: Blob) => Promise<IconEdge>;
}

/** What the icon's outer border mostly is. TapTap rejects white, black and transparent backgrounds. */
export type IconEdge = 'white' | 'black' | 'transparent' | 'art';

/** Classifies RGBA border pixels: a background counts when over 60% of them are near-white, near-black or transparent. */
const ICON_EDGE_PROBLEM: Record<Exclude<IconEdge, 'art'>, string> = {
  white: 'The icon edges are mostly white; TapTap rejects white backgrounds, so use a cover with art to the edges',
  black: 'The icon edges are mostly black; TapTap rejects black backgrounds, so use a cover with art to the edges',
  transparent: 'The icon edges are mostly transparent; TapTap rejects transparent backgrounds, so use a cover with art to the edges',
};

export function classifyEdge(pixels: Uint8ClampedArray): IconEdge {
  let white = 0, black = 0, clear = 0;
  const total = pixels.length / 4;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]];
    if (a < 32) clear += 1;
    else if (r > 235 && g > 235 && b > 235) white += 1;
    else if (r < 20 && g < 20 && b < 20) black += 1;
  }
  if (clear / total > 0.6) return 'transparent';
  if (white / total > 0.6) return 'white';
  if (black / total > 0.6) return 'black';
  return 'art';
}

const canvasIconEdges = async (icon: Blob): Promise<IconEdge> => {
  const bitmap = await createImageBitmap(icon);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d');
  if (!context) return 'art';
  context.drawImage(bitmap, 0, 0);
  const band = Math.max(4, Math.round(bitmap.width / 32));
  const { width, height } = bitmap;
  const parts = [context.getImageData(0, 0, width, band), context.getImageData(0, height - band, width, band), context.getImageData(0, 0, band, height), context.getImageData(width - band, 0, band, height)];
  const pixels = new Uint8ClampedArray(parts.reduce((sum, part) => sum + part.data.length, 0));
  let at = 0;
  for (const part of parts) { pixels.set(part.data, at); at += part.data.length; }
  return classifyEdge(pixels);
};

/** Symbols TapTap allows in a game name: ：，？！~ - · (plus letters, digits and spaces). */
export function taptapTitleProblem(title: string): string[] {
  const bad = new Set<string>();
  for (const char of title) if (!/[\p{L}\p{N}\s：，？！~\-·]/u.test(char)) bad.add(char);
  return [...bad];
}

/** Source rectangle for a centre crop of a sw × sh image into a dw × dh frame. */
export function coverCrop(sw: number, sh: number, dw: number, dh: number) {
  const scale = Math.max(dw / sw, dh / sh);
  const w = dw / scale;
  const h = dh / scale;
  return { sx: (sw - w) / 2, sy: (sh - h) / 2, sw: w, sh: h };
}

export function screenshotSize(orientation?: 'portrait' | 'landscape') {
  return orientation === 'portrait' ? { width: 720, height: 1280 } : { width: 1280, height: 720 };
}

/** Prefers the user's language, then Chinese (TapTap China), then the default text. */
export function pickGameText(card: { title?: string; description?: string; i18n?: Record<string, { title?: string; description?: string }> }, locale: string | undefined, fallbackTitle: string): { title: string; description: string } {
  const localized = (locale && card.i18n?.[locale]) || card.i18n?.['zh-CN'];
  return {
    title: (localized?.title || card.title || fallbackTitle).trim(),
    description: (localized?.description || card.description || '').trim(),
  };
}

function stripUrlQuery(value: string): string {
  return value.split(/[?#]/, 1)[0] ?? value;
}

/**
 * Built-in templates and template-derived remixes ship pre-designed box-art covers
 * (`cover.webp` or inherited template covers) that already display stylized title artwork.
 * Fresh gameplay covers written by `capture_cover` live at `assets/cover.png`.
 */
export function isKnownBoxArtCover(card: {
  cover?: string | null;
  source?: string;
  remixOf?: string | null;
  pristineTemplateCopy?: boolean;
}): boolean {
  const rawCover = card.cover?.trim();
  if (!rawCover) return false;
  const normalized = stripUrlQuery(rawCover).replace(/\\/g, '/').toLowerCase();
  if (normalized === 'cover.webp' || normalized.endsWith('/cover.webp')) return true;
  const isCapturedGameplayCover = normalized === 'assets/cover.png'
    || normalized === './assets/cover.png'
    || normalized.endsWith('/play/assets/cover.png');
  if (card.source === 'template' || card.pristineTemplateCopy || card.remixOf) {
    return !isCapturedGameplayCover;
  }
  return false;
}

function drawPromoTitle(context: CanvasRenderingContext2D, width: number, height: number, title: string): void {
  const cleanTitle = title.trim();
  if (!cleanTitle) return;
  context.save();
  try {
    const scrimTop = Math.round(height * 0.54);
    if (typeof context.createLinearGradient === 'function') {
      const scrim = context.createLinearGradient(0, scrimTop, 0, height);
      scrim.addColorStop(0, 'transparent');
      scrim.addColorStop(1, 'black');
      context.globalAlpha = 0.85;
      context.fillStyle = scrim;
    } else {
      context.globalAlpha = 0.62;
      context.fillStyle = 'black';
    }
    context.fillRect(0, scrimTop, width, height - scrimTop);

    const padX = Math.round(width * 0.05);
    const padY = Math.round(height * 0.065);
    const maxTextWidth = width - padX * 2;
    const fontFamily = '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", "Hiragino Sans GB", "Helvetica Neue", Arial, sans-serif';
    let fontSize = Math.round(height * 0.092);
    const minFontSize = Math.round(height * 0.044);
    context.font = `700 ${fontSize}px ${fontFamily}`;
    if (typeof context.measureText === 'function') {
      while (fontSize > minFontSize && context.measureText(cleanTitle).width > maxTextWidth) {
        fontSize = Math.max(minFontSize, fontSize - 4);
        context.font = `700 ${fontSize}px ${fontFamily}`;
      }
    }
    const measuredWidth = typeof context.measureText === 'function'
      ? Math.min(maxTextWidth, context.measureText(cleanTitle).width)
      : Math.min(maxTextWidth, Math.round(cleanTitle.length * fontSize * 0.72));

    // Corner backing pill behind the game name (never adds extra slogans).
    const pillPadX = Math.round(fontSize * 0.34);
    const pillPadY = Math.round(fontSize * 0.22);
    const textBottom = height - padY;
    const pillTop = Math.max(0, textBottom - fontSize - pillPadY);
    const pillLeft = Math.max(0, padX - pillPadX);
    const pillWidth = Math.min(width - pillLeft, Math.max(fontSize, Math.round(measuredWidth + pillPadX * 2)));
    const pillHeight = Math.min(height - pillTop, Math.round(fontSize + pillPadY * 2));
    context.globalAlpha = 0.56;
    context.fillStyle = 'black';
    context.fillRect(pillLeft, pillTop, pillWidth, pillHeight);

    context.textAlign = 'left';
    context.textBaseline = 'bottom';
    context.lineJoin = 'round';
    context.globalAlpha = 0.94;
    context.strokeStyle = 'black';
    context.lineWidth = Math.max(6, Math.round(fontSize * 0.12));
    context.shadowColor = 'black';
    context.shadowBlur = Math.round(fontSize * 0.24);
    context.shadowOffsetX = 0;
    context.shadowOffsetY = Math.round(fontSize * 0.06);
    context.strokeText(cleanTitle, padX, textBottom, maxTextWidth);
    context.globalAlpha = 1;
    context.fillStyle = 'white';
    context.fillText(cleanTitle, padX, textBottom, maxTextWidth);
  } finally {
    context.restore();
  }
}

const canvasRasterize: Rasterize = async (source, width, height, type, quality, options) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available');
  // The cover stretched to the full frame underneath, so the image is never transparent behind the cropped art.
  context.drawImage(source, 0, 0, width, height);
  const crop = coverCrop(source.width, source.height, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, width, height);
  if (options?.promoTitle?.trim()) {
    drawPromoTitle(context, width, height, options.promoTitle.trim());
  }
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not encode the image'))), type, quality));
};

async function underLimit(make: (quality: number) => Promise<Blob>): Promise<Blob> {
  let blob = await make(0.9);
  for (const quality of [0.8, 0.7, 0.6]) {
    if (blob.size <= TAPTAP_IMAGE_LIMIT_BYTES) break;
    blob = await make(quality);
  }
  return blob;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function detectImageFormat(contentType: string | null, blobType: string, url: string): 'png' | 'jpeg' | 'other' {
  const mime = (contentType?.split(';')[0] || blobType || '').trim().toLowerCase();
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpeg';
  if (/\.png(?:$|\?)/i.test(url)) return 'png';
  if (/\.jpe?g(?:$|\?)/i.test(url)) return 'jpeg';
  return 'other';
}

type CollectedScreenshots = {
  packed: Array<{ name: string; data: Uint8Array }>;
  orientation?: 'portrait' | 'landscape';
};

async function collectTapTapScreenshots(options: {
  reader: ReturnType<typeof gameReader>;
  paths: readonly string[];
  orientation?: 'portrait' | 'landscape';
  decode: (blob: Blob) => Promise<ImageBitmap>;
  rasterize: Rasterize;
}): Promise<CollectedScreenshots> {
  const { reader, decode, rasterize } = options;
  const candidates = prioritizeGameScreenshotPaths(options.paths, TAPTAP_SCREENSHOT_COUNT);
  let expectedOrientation = options.orientation;
  const seenRawBuffers: Uint8Array[] = [];
  const seenPackedBuffers: Uint8Array[] = [];
  const packed: Array<{ name: string; data: Uint8Array }> = [];

  for (const path of candidates.slice(0, 15)) {
    if (packed.length >= TAPTAP_SCREENSHOT_COUNT) break;
    let bitmap: ImageBitmap | undefined;
    try {
      const res = await reader.readFile(path);
      const blob = await res.blob();
      const rawBytes = new Uint8Array(await blob.arrayBuffer());
      if (rawBytes.length === 0 || seenRawBuffers.some(prev => bytesEqual(prev, rawBytes))) continue;

      bitmap = await decode(blob);
      if (!bitmap || bitmap.width <= 0 || bitmap.height <= 0) continue;

      const landscapeValid = bitmap.width >= 1280 && bitmap.height >= 720 && bitmap.width > bitmap.height;
      const portraitValid = bitmap.height >= 1280 && bitmap.width >= 720 && bitmap.height > bitmap.width;
      if (expectedOrientation === 'portrait' && !portraitValid) continue;
      if (expectedOrientation === 'landscape' && !landscapeValid) continue;
      if (!expectedOrientation) {
        if (portraitValid) expectedOrientation = 'portrait';
        else if (landscapeValid) expectedOrientation = 'landscape';
        else continue;
      }

      const fmt = detectImageFormat(res.headers.get('content-type'), blob.type, path);
      let finalBytes: Uint8Array;
      let ext: 'png' | 'jpg';
      if ((fmt === 'png' || fmt === 'jpeg') && rawBytes.length <= TAPTAP_IMAGE_LIMIT_BYTES) {
        finalBytes = rawBytes;
        ext = fmt === 'jpeg' ? 'jpg' : 'png';
      } else {
        const encoded = await underLimit(quality => rasterize(bitmap!, bitmap!.width, bitmap!.height, 'image/jpeg', quality));
        if (encoded.size > TAPTAP_IMAGE_LIMIT_BYTES) continue;
        finalBytes = new Uint8Array(await encoded.arrayBuffer());
        ext = 'jpg';
      }

      if (finalBytes.length === 0 || seenPackedBuffers.some(prev => bytesEqual(prev, finalBytes))) continue;
      seenRawBuffers.push(rawBytes);
      seenPackedBuffers.push(finalBytes);
      packed.push({ name: `screenshot-${packed.length + 1}.${ext}`, data: finalBytes });
    } catch {
      /* skip unreadable or invalid screenshot candidates */
    } finally {
      bitmap?.close?.();
    }
  }
  return { packed, orientation: expectedOrientation };
}

type PromoTitleMode = 'rendered' | 'kept-box-art' | 'missing';

function storeText(
  meta: TaptapGameMeta,
  screenshots: TaptapStoreArtScreenshotSummary,
  orientation: 'portrait' | 'landscape' | undefined,
  promoTitleMode: PromoTitleMode,
) {
  const shot = screenshotSize(orientation);
  const promoNote = promoTitleMode === 'kept-box-art'
    ? `- 16:9 宣传图 promo-1920x1080.jpg → 商店资料 · 16:9 宣传图 (≥ 1920×1080，沿用原封面未重复叠加标题，请确认仅清晰展示游戏名且无额外标语)`
    : `- 16:9 宣传图 promo-1920x1080.jpg → 商店资料 · 16:9 宣传图 (≥ 1920×1080，已叠加纯游戏名、无额外标语)`;
  const screenshotNote = screenshots.missing === 0
    ? `- 游戏截图：本压缩包已包含 ${screenshots.included} 张实机截图（${screenshots.files.join('、')}），请一并上传至商店资料 · 游戏截图`
    : screenshots.included > 0
      ? `- 游戏截图：本压缩包已包含 ${screenshots.included} 张实机截图（${screenshots.files.join('、')}），仍缺 ${screenshots.missing} 张（${orientation === 'portrait' ? '竖版' : '横版'} ≥ ${shot.width}×${shot.height}，每张 < 2 MB）；对话里的 Agent 会补拍并上传`
      : `- 游戏截图：仍缺 ${screenshots.required} 张实机截图（${orientation === 'portrait' ? '竖版' : '横版'} ≥ ${shot.width}×${shot.height}，每张 < 2 MB）；对话里的 Agent 会自动抓拍并上传，不用 Agent 发布时请自己截`;
  return [
    `游戏名称 / Game name:\n${meta.title}`,
    `简介 / Description:\n${meta.description || '（请补写简介 / Write a description）'}`,
    [
      '上传清单 / Checklist:',
      `- 图标 icon-512.png → 商店资料 · 图标 (≥ 512×512)`,
      promoNote,
      screenshotNote,
      '- 简介重点放在前 50 字；不要与「开发者的话」雷同',
      `- 上传 H5 包时屏幕方向选：${orientation === 'portrait' ? '竖屏 (1)' : '横屏 (0)'}`,
      '规则原文 / Rules: https://developer.taptap.cn/docs/store/release/publish/material/',
    ].join('\n'),
  ].join('\n\n') + '\n';
}

async function revisionCover(
  gameId: string,
  reader: ReturnType<typeof gameReader>,
  files: Array<{ path: string }>,
  coverPath?: string,
) {
  // Metadata may name a relative asset or use the game's same-origin play route.
  const play = new URL('/motion-api/games/' + encodeURIComponent(gameId) + '/play/', location.origin);
  const ref = (coverPath || '').replace(/^\/(?:cloud-)?api\//, '/motion-api/');
  const candidate = URL.canParse(ref, play) ? new URL(ref, play) : undefined;
  const cover = files.find(({ path }) => path === coverPath)
    ?? files.find(({ path }) => {
      const encoded = path.split('/').map(encodeURIComponent).join('/');
      return candidate?.origin === play.origin && candidate.pathname === play.pathname + encoded;
    })
    ?? files.find(file => file.path === 'assets/cover.png')
    ?? files.find(file => /^(?:assets\/)?cover\.(?:png|jpe?g|webp)$/i.test(file.path));
  if (!cover) throw new Error('No game cover in this revision. Add assets/cover.png and select the updated revision.');
  return { blob: await (await reader.readFile(cover.path)).blob(), path: cover.path };
}

/** Builds the TapTap store art zip: icon, 16:9 image with game name, available screenshots, and store text. */
export async function buildTaptapStoreArt(input: TaptapStoreArtInput): Promise<TaptapStoreArtResult> {
  const fetchImpl = input.fetchImpl ?? getGameFetch()!;
  const decode = input.decode ?? (blob => createImageBitmap(blob));
  const rasterize = input.rasterize ?? canvasRasterize;
  const base = `/motion-api/games/${encodeURIComponent(input.gameId)}`;

  let card: {
    title?: string;
    description?: string;
    cover?: string | null;
    orientation?: 'portrait' | 'landscape';
    source?: string;
    remixOf?: string | null;
    pristineTemplateCopy?: boolean;
    i18n?: Record<string, { title?: string; description?: string }>;
  } = {};
  try {
    const res = !input.fromInventory && await fetchImpl(base, { cache: 'no-store' });
    if (res && res.ok) card = await res.json();
  } catch { /* fall back to the Studio title and the default cover path */ }
  const text = pickGameText(card, input.locale, input.gameTitle);
  const declaredOrientation = input.orientation ?? card.orientation;

  const usesCardCover = Boolean(card.cover && !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(card.cover));
  const coverUrl = usesCardCover
    ? (card.cover!.startsWith('/') ? card.cover!.replace(/^\/api\//, '/motion-api/') : `${base}/play/${card.cover}`)
    : `${base}/play/assets/cover.png`;
  let coverIsBoxArt = usesCardCover && isKnownBoxArtCover(card);
  const reader = gameReader(input.gameId, input.revision, fetchImpl);
  const pinned = Boolean(input.fromInventory || input.revision);
  const inventory = pinned ? await reader.inventory() : await reader.inventory().catch(() => []);
  let coverBlob: Blob;
  if (pinned) {
    const selectedCover = await revisionCover(input.gameId, reader, inventory, input.coverPath ?? card.cover ?? undefined);
    coverBlob = selectedCover.blob;
    coverIsBoxArt = isKnownBoxArtCover({ ...card, cover: selectedCover.path });
  } else {
    const response = await fetchImpl(coverUrl, { cache: 'no-store' });
    if (!response.ok) throw new Error('The game has no cover yet; capture one first');
    coverBlob = await response.blob();
  }
  const cover = await decode(coverBlob);

  const promoTitle = text.title.trim();
  const promoSourceWidth = cover.width;
  const promoSourceHeight = cover.height;
  let icon: Blob;
  let edge: IconEdge;
  let promo: Blob;
  let promoTitleMode: PromoTitleMode;
  let collected: CollectedScreenshots;
  try {
    icon = await rasterize(cover, TAPTAP_ICON_SIZE, TAPTAP_ICON_SIZE, 'image/png');
    edge = await (input.iconEdges ?? canvasIconEdges)(icon).catch((): IconEdge => 'art');
    collected = await collectTapTapScreenshots({
      reader,
      paths: inventory.map(file => file.path),
      orientation: declaredOrientation,
      decode,
      rasterize,
    });
    if (coverIsBoxArt) {
      // Keep the original box-art cover without drawing a second title overlay, and never substitute a
      // gameplay screenshot (TapTap 16:9 key-art rules forbid raw screenshots or screenshot collages).
      promo = await underLimit(quality => rasterize(
        cover,
        TAPTAP_PROMO.width,
        TAPTAP_PROMO.height,
        'image/jpeg',
        quality,
      ));
      promoTitleMode = promoTitle ? 'kept-box-art' : 'missing';
    } else {
      promo = await underLimit(quality => rasterize(
        cover,
        TAPTAP_PROMO.width,
        TAPTAP_PROMO.height,
        'image/jpeg',
        quality,
        promoTitle ? { promoTitle } : undefined,
      ));
      promoTitleMode = promoTitle ? 'rendered' : 'missing';
    }
  } finally {
    cover.close?.();
  }

  const effectiveOrientation = collected.orientation ?? declaredOrientation;
  const meta: TaptapGameMeta = { ...text, orientation: effectiveOrientation };
  const packedScreenshots = collected.packed;
  const screenshotsSummary: TaptapStoreArtScreenshotSummary = {
    required: TAPTAP_SCREENSHOT_COUNT,
    included: packedScreenshots.length,
    missing: Math.max(0, TAPTAP_SCREENSHOT_COUNT - packedScreenshots.length),
    files: packedScreenshots.map(item => item.name),
  };

  const files = [
    { name: 'icon-512.png', data: new Uint8Array(await icon.arrayBuffer()) },
    { name: 'promo-1920x1080.jpg', data: new Uint8Array(await promo.arrayBuffer()) },
    ...packedScreenshots,
    { name: 'store-text.txt', data: storeText(meta, screenshotsSummary, effectiveOrientation, promoTitleMode) },
  ];
  const data = zipStore(files);

  const badSymbols = taptapTitleProblem(meta.title);
  const upscaled = promoSourceWidth < TAPTAP_PROMO.width || promoSourceHeight < TAPTAP_PROMO.height;
  const shot = screenshotSize(effectiveOrientation);
  const gaps: TaptapStoreArtGap[] = [];
  if (icon.size > TAPTAP_IMAGE_LIMIT_BYTES) {
    gaps.push({ item: 'icon', reason: `Icon exceeds 2 MB (${formatBytes(icon.size)})` });
  } else if (edge !== 'art') {
    gaps.push({ item: 'icon', reason: ICON_EDGE_PROBLEM[edge] });
  }
  if (promo.size > TAPTAP_IMAGE_LIMIT_BYTES) {
    gaps.push({ item: 'promo', reason: `16:9 image exceeds 2 MB (${formatBytes(promo.size)})` });
  } else if (promoTitleMode === 'kept-box-art') {
    gaps.push({
      item: 'promo',
      reason: `Cover appears to be box art; skipped drawing a second title (“${promoTitle}”) — verify the 16:9 key art shows only the current game name cleanly with no extra slogans, or replace it with dedicated 16:9 key art`,
    });
  }
  if (!promoTitle) {
    gaps.push({ item: 'gameName', reason: 'Missing game name for the 16:9 promo image' });
  } else if (badSymbols.length > 0) {
    gaps.push({ item: 'gameName', reason: `Disallowed symbols in game name: ${badSymbols.join(' ')}` });
  }
  if (!meta.description) {
    gaps.push({ item: 'description', reason: 'Missing game description' });
  }
  if (screenshotsSummary.missing > 0) {
    gaps.push({
      item: 'screenshots',
      missingCount: screenshotsSummary.missing,
      reason: `Missing ${screenshotsSummary.missing} of ${TAPTAP_SCREENSHOT_COUNT} gameplay screenshots (${shot.width}×${shot.height} minimum, < 2 MB each)`,
    });
  }

  const checks: GamePackageCheck[] = [
    icon.size > TAPTAP_IMAGE_LIMIT_BYTES
      ? { label: 'Icon', value: '{size} · over 2 MB', vars: { size: formatBytes(icon.size) }, tone: 'fail' }
      : edge !== 'art'
        ? { label: 'Icon', value: ICON_EDGE_PROBLEM[edge], tone: 'warn', notice: true }
        : { label: 'Icon', value: '{size} · 512 × 512 PNG, square corners, cover colour behind the art', vars: { size: formatBytes(icon.size) }, tone: 'ok' },
    { label: '16:9 image', value: '{size} · 1920 × 1080 JPEG', vars: { size: formatBytes(promo.size) }, tone: promo.size <= TAPTAP_IMAGE_LIMIT_BYTES ? 'ok' : 'fail' },
    promoTitleMode === 'rendered'
      ? { label: 'Name on the 16:9 image', value: 'Rendered “{title}” on the 1920 × 1080 image with no extra slogans', vars: { title: promoTitle }, tone: 'ok' }
      : promoTitleMode === 'kept-box-art'
        ? { label: 'Name on the 16:9 image', value: 'Kept the box-art cover without adding a second title; check that it shows “{title}” cleanly with no extra slogans', vars: { title: promoTitle }, tone: 'warn', notice: true }
        : { label: 'Name on the 16:9 image', value: 'The game has no title to draw on the 16:9 image; add a game name first', tone: 'warn', notice: true },
    upscaled
      ? { label: 'Cover', value: 'The cover is {width} × {height}; scaled up, so check it is sharp enough', vars: { width: promoSourceWidth, height: promoSourceHeight }, tone: 'warn', notice: true }
      : { label: 'Cover', value: '{width} × {height}', vars: { width: promoSourceWidth, height: promoSourceHeight }, tone: 'ok' },
    badSymbols.length
      ? { label: 'Game name', value: 'TapTap does not allow {symbols} in the name', vars: { symbols: badSymbols.join(' ') }, tone: 'warn', notice: true }
      : { label: 'Game name', value: '{title}', vars: { title: meta.title }, tone: 'ok' },
    meta.description
      ? { label: 'Description', value: 'Copied into store-text.txt; keep the key point in the first 50 characters', tone: 'ok' }
      : { label: 'Description', value: 'The game has no description; write one in store-text.txt', tone: 'warn', notice: true },
    screenshotsSummary.missing === 0
      ? { label: 'Screenshots', value: '{included} of {count} gameplay screenshots ({width} × {height} minimum) packed in this zip', vars: { included: screenshotsSummary.included, count: TAPTAP_SCREENSHOT_COUNT, width: shot.width, height: shot.height }, tone: 'ok' }
      : screenshotsSummary.included === 0
        ? { label: 'Screenshots', value: 'Missing {missing} of {count} gameplay screenshots ({width} × {height} minimum); the Agent captures them in the conversation', vars: { missing: screenshotsSummary.missing, count: TAPTAP_SCREENSHOT_COUNT, width: shot.width, height: shot.height }, tone: 'warn', notice: true }
        : { label: 'Screenshots', value: 'Packed {included} of {count} gameplay screenshots ({width} × {height} minimum); missing {missing} (the Agent captures them in the conversation)', vars: { included: screenshotsSummary.included, count: TAPTAP_SCREENSHOT_COUNT, width: shot.width, height: shot.height, missing: screenshotsSummary.missing }, tone: 'warn', notice: true },
  ];
  return {
    fileName: `${input.slug}-taptap-store-art.zip`,
    bytes: data.length,
    checks,
    blob: new Blob([data], { type: 'application/zip' }),
    screenshots: screenshotsSummary,
    gaps,
  };
}
