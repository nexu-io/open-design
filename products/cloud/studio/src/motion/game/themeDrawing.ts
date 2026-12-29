// Draws a whole theme for a game with the account's image models: one picture per part the template declares
// (`remix.themeAi.parts`), each through the same asset-library generation the hero drawing uses, so every
// picture is charged to the player's own account by the service. One shared style sentence keeps the set
// consistent, and when the model takes references the first picture (the scene) steers the others.
import { assetMediaUrl, type AssetReference } from '../../../../shared/asset-library';
import { gameFetch } from '../../gameHostBoundary/api';
import { drawingParameters, drawPicture, recoverPicture, resumePicture, heroPictureFrom, HeroDrawError, subjectNouns, takesReference, viewLines, type HeroDrawModel } from './heroDrawing';
import { isCutOut } from '../../../../shared/game-contract';
export { isCutOut, partFit } from '../../../../shared/game-contract';
import type { ThemeAiPart } from './gameSkins';

/** Shown to the player as the usual wait for a whole theme: three pictures, the last two side by side (45–157 s measured 2026-12-03). */
export const THEME_AI_SECONDS = 120;

/** The style every picture of one theme shares, so they read as a set. */
export function themeStyle(description: string) {
  return `Theme: "${description.trim()}". Style: flat 2D cartoon game art, bold dark outlines, bright saturated colours, soft cel shading, the same palette in every picture of this set.`;
}

/** The size of the picture the game gets for a part. */
export function partSize(part: ThemeAiPart) {
  if (part.width && part.height) return { width: part.width, height: part.height };
  const fallback = part.role === 'scene' ? { width: 1136, height: 640 } : part.role === 'sky' ? { width: 1136, height: 460 } : { width: 256, height: 256 };
  if (part.width) return { width: part.width, height: Math.round((part.width * fallback.height) / fallback.width) };
  if (part.height) return { width: Math.round((part.height * fallback.width) / fallback.height), height: part.height };
  return fallback;
}

/**
 * The sentence for one part of the theme: what the picture is in this game (the card's `describe`), how it is seen,
 * and the shared style. The game's own pieces are kept out of backdrops so they stay readable on top of them.
 */
export function themePartPrompt(part: ThemeAiPart, description: string) {
  const style = themeStyle(description);
  const what = part.describe ? `${part.describe.replace(/[.\s]+$/, '')}.` : '';
  if (part.role === 'scene') {
    return [
      what || 'The background the play happens on in a 2D arcade game.',
      'Wide game backdrop. Keep the area where the game is played calm and fairly even so the pieces drawn on top stay readable.',
      'No characters, no vehicles, no game items, no text, no frame.',
      style,
    ].join(' ');
  }
  if (part.role === 'sky') {
    return [
      what || 'Wide panoramic sky and distant horizon for the top strip of a 2D side-view arcade game.',
      'Open sky with a few clouds or atmosphere details, low distant scenery along the bottom edge only.',
      'No characters, no vehicles, no text, no frame.',
      style,
    ].join(' ');
  }
  const view = viewLines[part.view ?? 'side'] ?? viewLines.side;
  const subject = part.subject ?? (part.role === 'hero' ? 'character' : 'object');
  const noun = subjectNouns[subject] ?? 'game object';
  const one = subject === 'object' ? 'object' : subject === 'vehicle' ? 'vehicle' : 'character';
  return [
    `A single ${noun} for a ${view.game} arcade game${part.role === 'hero' ? ', the hero the player controls' : ''}.`,
    what,
    `${view.pose}, ${subject === 'character' ? 'full body' : 'the whole ' + one}, centered, one ${one} only, no text, no ground, no shadow${isCutOut(part) ? ', on a transparent background' : ''}.`,
    style,
  ].filter(Boolean).join(' ');
}

/** How long a cancelled picture job must stay unchanged before it is taken as over without a picture. */
export const CANCELLED_SETTLE_MS = 60_000;

export type ThemeProgress = { done: number; total: number; drawing: string[] };
export type ThemeDrawResult = { assets: Record<string, string>; durationMs: number; model: string };
/**
 * Thrown when some pictures are missing; `assets` keeps the ones already finished and `saved` the library pictures
 * the model produced, so a retry only reads back or draws what is still missing and never pays twice for one picture.
 */
export class ThemeDrawError extends Error {
  constructor(
    readonly cause: unknown, readonly assets: Record<string, string>, readonly reference?: AssetReference,
    readonly saved: Record<string, AssetReference> = {},
    /** Pictures produced but not saved yet, by job: a retry saves them, it does not draw them again. */
    readonly unsaved: Record<string, string> = {},
    /** Pictures whose job was still running when the wait gave up: a retry waits on that job again. */
    readonly running: Record<string, string> = {},
  ) {
    super(cause instanceof Error ? cause.message : 'failed');
  }
}

/** Covers `width` × `height` with the picture (cropping the overflow) and returns a compact data URL. */
async function coverPicture(blob: Blob, width: number, height: number, clearTop = 0) {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d')!;
  const scale = Math.max(width / bitmap.width, height / bitmap.height);
  const w = bitmap.width * scale, h = bitmap.height * scale;
  // Scenes keep their top edge (the ground line); skies keep their bottom edge (the horizon).
  context.drawImage(bitmap, (width - w) / 2, clearTop > 0 ? 0 : height - h, w, h);
  bitmap.close?.();
  if (clearTop > 0) {
    // The bundled scenes are transparent above the ground so the sky strip shows through: fade the top out the same way.
    const edge = Math.round(height * clearTop);
    const fade = Math.max(4, Math.round(height * 0.025));
    context.globalCompositeOperation = 'destination-out';
    context.fillStyle = 'black';
    context.fillRect(0, 0, width, Math.max(0, edge - fade));
    const gradient = context.createLinearGradient(0, edge - fade, 0, edge + fade);
    gradient.addColorStop(0, 'black');
    gradient.addColorStop(1, 'transparent');
    context.fillStyle = gradient;
    context.fillRect(0, edge - fade, width, fade * 2);
    context.globalCompositeOperation = 'source-over';
  }
  // WebP keeps the transparency at a fraction of PNG's size; browsers without it fall back to PNG.
  const webp = canvas.toDataURL('image/webp', 0.82);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
}

async function finishPart(part: ThemeAiPart, blob: Blob) {
  const { width, height } = partSize(part);
  // Cut-outs keep their proportions (the game fits them into its own frame); backdrops fill their size.
  if (isCutOut(part)) return heroPictureFrom(blob, Math.max(width, height));
  return coverPicture(blob, width, height, part.role === 'scene' ? part.clearTop ?? 0 : 0);
}

const ratioFor = (part: ThemeAiPart) => { const { width, height } = partSize(part); return width / height; };

/**
 * Draws every part not in `have`, the scene first (it becomes the style reference), then the rest side by side.
 * Reports progress after each picture. Pictures already drawn are kept on failure (ThemeDrawError.assets).
 */
export async function drawTheme(model: HeroDrawModel, parts: ThemeAiPart[], description: string, options: {
  signal?: AbortSignal; have?: Record<string, string>; reference?: AssetReference; onProgress?: (progress: ThemeProgress) => void;
  /** Pictures the model already produced in an earlier attempt: read back, not drawn again. */
  saved?: Record<string, AssetReference>;
  /** Jobs whose picture was produced but not saved in an earlier attempt: saved, not drawn again. */
  unsaved?: Record<string, string>;
  /** Jobs still running when an earlier attempt stopped waiting: waited on, not submitted again. */
  running?: Record<string, string>;
  /** Turns a drawn picture into what the game gets; the default fits it to the part's size (test seam). */
  finish?: (part: ThemeAiPart, blob: Blob) => Promise<string>;
} = {}): Promise<ThemeDrawResult> {
  const finish = options.finish ?? finishPart;
  const startedAt = Date.now();
  const assets: Record<string, string> = { ...(options.have ?? {}) };
  let reference = options.reference;
  const saved: Record<string, AssetReference> = { ...(options.saved ?? {}) };
  const unsaved: Record<string, string> = { ...(options.unsaved ?? {}) };
  const running: Record<string, string> = { ...(options.running ?? {}) };
  // Whatever a failed request leaves behind (a produced picture, an unsaved one, a job still running) is kept,
  // so the next attempt recovers it instead of paying for another drawing.
  const keep = (asset: string, error: unknown) => {
    if (!(error instanceof HeroDrawError)) return;
    if (error.saved) saved[asset] = error.saved;
    if (error.unsavedJobId) unsaved[asset] = error.unsavedJobId;
    if (error.runningJobId) running[asset] = error.runningJobId;
  };
  const readBack = async (ref: AssetReference) => {
    try {
      const response = await gameFetch(assetMediaUrl(ref.assetId, ref.versionId));
      if (!response.ok) throw new Error(String(response.status));
      return { blob: await response.blob(), saved: ref };
    } catch (error) {
      throw new HeroDrawError('unreadable', error instanceof Error ? error.message : undefined, false, ref);
    }
  };
  const missing = parts.filter(part => !assets[part.asset]);
  const ordered = [...missing.filter(part => part.role === 'scene'), ...missing.filter(part => part.role !== 'scene')];
  const drawing = new Set<string>();
  const report = () => options.onProgress?.({ done: parts.length - parts.filter(part => !assets[part.asset]).length, total: parts.length, drawing: [...drawing] });
  const withReference = takesReference(model);
  const drawOne = async (part: ThemeAiPart) => {
    drawing.add(part.asset);
    report();
    const parameters = drawingParameters(model, { transparent: isCutOut(part), ratio: ratioFor(part) });
    const references = withReference && reference && part.role !== 'scene' ? [reference] : undefined;
    const request = (refs?: AssetReference[]) => drawPicture(model, themePartPrompt(part, description), {
      signal: options.signal, parameters, references: refs, title: `${description.trim().slice(0, 40)} · ${part.asset}`,
    });
    let picture: { blob: Blob; saved: AssetReference };
    try {
      const unsavedJob = unsaved[part.asset], runningJob = running[part.asset];
      // A job being recovered keeps its id until it is recovered: a failed check leaves it for the next retry.
      picture = saved[part.asset] ? await readBack(saved[part.asset])
        : unsavedJob ? await recoverPicture(unsavedJob, { signal: options.signal })
          : runningJob ? await resumePicture(runningJob, { signal: options.signal })
            : await request(references);
      delete unsaved[part.asset];
      delete running[part.asset];
    } catch (error) {
      const recovering = Boolean(unsaved[part.asset] || running[part.asset]);
      // The service says the earlier job ended cancelled. Its worker may still be finishing a picture (and then mark
      // it unsaved), so the job is forgotten only once it has stayed unchanged for a while; then the next retry draws
      // this picture again instead of reading the same cancelled job forever. Either way the player sees a failure
      // they can retry, not a silent stop. When the player stops now, the job is kept: the cancel request may not
      // have reached the service, and the next retry checks the job first.
      if (recovering && error instanceof HeroDrawError && error.reason === 'cancelled' && !options.signal?.aborted) {
        if (Date.now() - (error.settledAt ?? 0) > CANCELLED_SETTLE_MS) {
          delete unsaved[part.asset];
          delete running[part.asset];
        }
        throw new HeroDrawError('failed', 'The earlier drawing of this picture was cancelled.');
      }
      keep(part.asset, error);
      // A provider failure on one picture is retried once (without the reference, which some providers reject)
      // before the theme is reported as unfinished, but only when the provider confirmed nothing was produced:
      // a picture that was drawn and then not saved, a refusal, a timeout or a stop is never drawn again here.
      if (!(error instanceof HeroDrawError && error.reason === 'failed' && error.retrySafe) || options.signal?.aborted) throw error;
      try {
        picture = await request(undefined);
      } catch (second) {
        keep(part.asset, second);
        throw second;
      }
    }
    saved[part.asset] = picture.saved;
    if (options.signal?.aborted) throw new HeroDrawError('cancelled');
    assets[part.asset] = await finish(part, picture.blob);
    if (part.role === 'scene') reference = picture.saved;
    drawing.delete(part.asset);
    report();
  };
  try {
    const first = ordered[0]?.role === 'scene' ? ordered.shift() : undefined;
    if (first) await drawOne(first);
    const results = await Promise.allSettled(ordered.map(drawOne));
    const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failed) throw failed.reason;
  } catch (error) {
    throw new ThemeDrawError(error, { ...assets }, reference, { ...saved }, { ...unsaved }, { ...running });
  }
  return { assets, durationMs: Date.now() - startedAt, model: model.id };
}

/**
 * A thumbnail made from the theme's own pictures, laid out like the game's opening frame. Used when the game
 * on screen cannot hand over a frame of its own (an older copy without `og-snapshot`).
 */
export async function composeThemeThumb(parts: ThemeAiPart[], assets: Record<string, string>, width = 320, height = 180): Promise<string | null> {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    const load = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = src;
    });
    const sky = parts.find(part => part.role === 'sky');
    const scene = parts.find(part => part.role === 'scene');
    const hero = parts.find(part => part.role === 'hero');
    const withSky = Boolean(sky && assets[sky.asset]);
    // With a sky strip, the gold miner's layout: sky on the top 31%, scene from 18% down, hero on the ground line.
    // Otherwise the scene fills the card and the hero stands in its middle.
    if (withSky) context.drawImage(await load(assets[sky!.asset]), 0, 0, width, height * 0.31);
    if (scene && assets[scene.asset]) context.drawImage(await load(assets[scene.asset]), 0, withSky ? height * 0.184 : 0, width, withSky ? height * 0.816 : height);
    if (hero && assets[hero.asset]) {
      const image = await load(assets[hero.asset]);
      const k = Math.min((width * (withSky ? 0.167 : 0.3)) / image.naturalWidth, (height * (withSky ? 0.16 : 0.4)) / image.naturalHeight);
      const bottom = withSky ? height * 0.26 : height * 0.78;
      context.drawImage(image, width / 2 - (image.naturalWidth * k) / 2, bottom - image.naturalHeight * k, image.naturalWidth * k, image.naturalHeight * k);
    }
    return canvas.toDataURL('image/webp', 0.7);
  } catch {
    return null;
  }
}

/** The first few words of the description, used as the theme's name. */
export function themeName(description: string) {
  const text = description.trim().replace(/\s+/g, ' ');
  // Chinese, Japanese and Korean read per character; other languages per word.
  if (/[぀-ヿ㐀-鿿가-힯]/.test(text)) {
    const chars = [...text];
    return chars.length > 8 ? `${chars.slice(0, 8).join('')}…` : text;
  }
  const words = text.split(' ');
  const short = words.slice(0, 3).join(' ');
  return words.length > 3 || short.length > 22 ? `${short.slice(0, 22)}…` : short;
}
