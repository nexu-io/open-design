// Draws a game hero with the account's image models, through the same asset-library generation the
// Assets page uses (no film project needed). The picture comes back as a small transparent PNG data URL
// that fits a postMessage to the game and browser storage.
import { assetMediaUrl } from '../../../../shared/asset-library';
import { gameFetch } from '../../gameHostBoundary/api';
import type { AssetReference } from '../../../../shared/asset-library';
import { modelReferenceLimit, type GenerationJob, type Model, type ProviderState } from '../../../../shared/gateway';
import type { HeroAiSubject, HeroAiView } from '../../../../shared/game-contract';
import { generationSubmission, type ChatSubmission } from '../../../../shared/chat-submission';
import { assetRequest } from '../assetClient';
import { loadGateway } from '../gatewayClient';
import { generationAccountPrompt } from '../imageMenuModels';

/** Models tried first: the first draws on a transparent background, the others are fast fallbacks. */
const PREFERRED = ['account:gpt-image-2.6-flare', 'account:seedream-5.0-flash', 'account:nano-banana-2-lite'];
const POLL_MS = 1500;
/** Past this the drawing is reported as timed out; the job itself may still finish in the asset library. */
export const HERO_DRAW_TIMEOUT_MS = 180_000;

export type HeroDrawAccount = 'sign-in' | 'upgrade' | undefined;
export type HeroDrawModel = Pick<Model, 'id' | 'provider' | 'modelId' | 'mode' | 'generationOptions'> & Partial<Pick<Model, 'modality' | 'supportsImageReference' | 'maxInputImages' | 'nativeOptions'>>;
export type HeroDrawResult = { hero: string; model: string; jobId: string; durationMs: number };
export class HeroDrawError extends Error {
  constructor(
    readonly reason: 'no_model' | 'failed' | 'timeout' | 'cancelled' | 'unreadable', message?: string,
    /** True only when the provider confirmed the task failed without producing a picture, so drawing again cannot charge twice. */
    readonly retrySafe = false,
    /** The picture the model did produce, when only reading it back failed: read it again instead of drawing again. */
    readonly saved?: AssetReference,
    /** A job whose picture was produced but not saved yet (`savePending`): save it with `recoverPicture`, never draw again. */
    readonly unsavedJobId?: string,
    /** A job still running when the wait gave up: wait on it again with `resumePicture`, never submit another. */
    readonly runningJobId?: string,
    /** The service's error code for a failed job (e.g. `insufficient_balance`), so callers can show the right card. */
    readonly code?: string,
    /** For a job the service reports cancelled: when it last changed (its worker may still be finishing a picture). */
    readonly settledAt?: number,
  ) {
    super(message ?? reason);
  }
}

const providerReady = (providers: ProviderState[], id: string) => providers.some(provider => provider.id === id && provider.available);

/** What stands between the player and a drawing, and the image model to use when nothing does. */
export async function heroDrawSetup(): Promise<{ account: HeroDrawAccount; model?: HeroDrawModel }> {
  const gateway = await loadGateway();
  const providers = gateway.status.providers;
  const account = generationAccountPrompt(providers);
  const images = gateway.models.filter(model => model.modality === 'image' && model.mode === 'text-to-image' && providerReady(providers, model.provider));
  const routed = gateway.status.routes.image;
  const model = PREFERRED.map(id => images.find(item => item.id === id)).find(Boolean)
    ?? images.find(item => item.id === routed)
    ?? images.find(item => item.provider === 'account')
    ?? images[0];
  return { account, model };
}

/** The sentence sent to the model: the player's words plus what makes it fit the game. */
export const viewLines: Record<HeroAiView, { game: string; pose: string }> = {
  side: { game: '2D side-view', pose: 'Side view facing right' },
  'top-down': { game: '2D top-down', pose: 'Top-down view from directly above, facing up' },
  rear: { game: '2D behind-the-player', pose: 'Seen from behind, facing away into the screen' },
  front: { game: '2D front-facing', pose: 'Front view facing the viewer' },
};
export const subjectNouns: Record<HeroAiSubject, string> = { character: 'game character', vehicle: 'game vehicle', object: 'game object' };

/**
 * The drawing request for a hero. The game's `heroAi` card says how it shows its hero (`view`) and what the hero
 * is (`subject`); without them it is a side-view character, as in the gold miner.
 */
export function heroPrompt(description: string, lookName: string, options: { view?: HeroAiView; subject?: HeroAiSubject } = {}) {
  const view = viewLines[options.view ?? 'side'] ?? viewLines.side;
  const subject = options.subject && subjectNouns[options.subject] ? options.subject : 'character';
  const noun = subjectNouns[subject];
  return [
    `A single ${noun} for a ${view.game} arcade game: ${description.trim()}.`,
    `${view.pose}, ${subject === 'object' ? 'the whole object' : 'full body'}, centered, flat cartoon style with bold dark outlines and bright colors,`,
    `matching a "${lookName}" theme. One ${subject === 'object' ? 'object' : subject === 'vehicle' ? 'vehicle' : 'character'} only, no text, no ground, no shadow, on a transparent background.`,
  ].join(' ');
}

/** Reads "16:9" or "1536x1024" as width / height. */
const ratioOf = (value: unknown) => {
  const match = typeof value === 'string' ? /^(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)$/.exec(value) : null;
  return match && Number(match[2]) > 0 ? Number(match[1]) / Number(match[2]) : null;
};

/**
 * The model's own options closest to what a game picture needs: a transparent background when asked for,
 * low quality (fast and cheap) and the offered aspect ratio or size nearest `ratio` (width / height).
 */
export function drawingParameters(model: HeroDrawModel, options: { transparent?: boolean; ratio?: number } = {}): Record<string, unknown> {
  const fields = model.generationOptions?.fields ?? [];
  const ratio = options.ratio ?? 1;
  const params: Record<string, unknown> = {};
  for (const field of fields) {
    const choices = field.choices ?? [];
    if (field.key === 'background' && options.transparent !== false && choices.some(choice => choice.value === 'transparent')) params.background = 'transparent';
    else if (field.key === 'quality' && choices.some(choice => choice.value === 'low')) params.quality = 'low';
    else if (field.key === 'aspect_ratio' || field.key === 'size') {
      const best = choices
        .map(choice => ({ value: choice.value, ratio: ratioOf(choice.value) }))
        .filter((choice): choice is { value: string; ratio: number } => typeof choice.value === 'string' && choice.ratio !== null)
        .sort((a, b) => Math.abs(Math.log(a.ratio / ratio)) - Math.abs(Math.log(b.ratio / ratio)))[0];
      if (best) params[field.key] = best.value;
    }
  }
  return params;
}

/** True when the model can take a picture already in the library as a style reference. */
export const takesReference = (model: HeroDrawModel) => model.modality === 'image' && modelReferenceLimit(model as Model) >= 1;

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = window.setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { window.clearTimeout(timer); reject(new HeroDrawError('cancelled')); }, { once: true });
});

/**
 * Turns the generated picture into a small PNG. When the model could not draw on a transparent
 * background, the plain background touching the edges is cleared so only the character remains.
 */
export async function heroPictureFrom(blob: Blob, maxSide = 256): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  clearEdgeBackground(image);
  context.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}

/** Flood-fills from the edges through pixels close to the corner colour and makes them transparent. */
export function clearEdgeBackground(image: ImageData, tolerance = 40) {
  const { width, height, data } = image;
  const at = (x: number, y: number) => (y * width + x) * 4;
  // Already transparent at the corners: the model honoured the transparent background.
  if (data[3] < 16 && data[at(width - 1, height - 1) + 3] < 16) return;
  const [r0, g0, b0] = [data[0], data[1], data[2]];
  const near = (index: number) => Math.abs(data[index] - r0) + Math.abs(data[index + 1] - g0) + Math.abs(data[index + 2] - b0) <= tolerance * 3;
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  for (let x = 0; x < width; x++) stack.push(x, 0, x, height - 1);
  for (let y = 0; y < height; y++) stack.push(0, y, width - 1, y);
  while (stack.length) {
    const y = stack.pop()!, x = stack.pop()!;
    if (x < 0 || y < 0 || x >= width || y >= height || seen[y * width + x]) continue;
    seen[y * width + x] = 1;
    const index = at(x, y);
    if (!near(index)) continue;
    data[index + 3] = 0;
    stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
  }
}

export type DrawnPicture = { blob: Blob; saved: AssetReference; jobId: string; durationMs: number };

/**
 * Submits one picture to the account's image model, which charges the account like any media generation, and
 * waits for it. Rejects with a HeroDrawError on failure, timeout or cancellation; a refusal from the service
 * (sign-in, plan, balance) is rethrown as it came.
 */
export async function drawPicture(model: HeroDrawModel, prompt: string, options: {
  signal?: AbortSignal; title?: string; parameters?: Record<string, unknown>; references?: AssetReference[];
  /** The account of the click. Without it the request belongs to whoever is signed in when it is sent. */
  submission?: ChatSubmission;
} = {}): Promise<DrawnPicture> {
  const startedAt = Date.now();
  if (options.signal?.aborted) throw new HeroDrawError('cancelled');
  const submitted = await assetRequest<{ job: GenerationJob }>({
    action: 'generate', requestId: crypto.randomUUID(), modality: 'image', prompt, model: model.id, mode: model.mode,
    parameters: options.parameters ?? drawingParameters(model), ...(options.title ? { name: options.title } : {}),
    ...(options.references?.length ? { references: options.references } : {}),
    ...(options.submission ? { [generationSubmission]: options.submission } : {}),
  }, 'game');
  return finishJob(submitted.job, startedAt, options.signal, options.submission);
}

/**
 * Saves a picture the model already produced but the service could not save (`savePending`), through the
 * service's own `retry_save`: no model request, nothing charged again.
 */
export async function recoverPicture(jobId: string, options: { signal?: AbortSignal } = {}): Promise<DrawnPicture> {
  const startedAt = Date.now();
  if (options.signal?.aborted) throw new HeroDrawError('cancelled');
  const saved = await assetRequest<{ job: GenerationJob }>({ action: 'retry_save', jobId, requestId: crypto.randomUUID() });
  return finishJob(saved.job, startedAt, options.signal);
}

/** Waits again on a job that was still running when an earlier wait timed out: no new model request. */
export async function resumePicture(jobId: string, options: { signal?: AbortSignal } = {}): Promise<DrawnPicture> {
  const startedAt = Date.now();
  if (options.signal?.aborted) throw new HeroDrawError('cancelled');
  const current = await assetRequest<{ job: GenerationJob }>({ action: 'status', jobId });
  return finishJob(current.job, startedAt, options.signal);
}

async function finishJob(first: GenerationJob, startedAt: number, signal?: AbortSignal, submission?: ChatSubmission): Promise<DrawnPicture> {
  let job = first;
  // Stop can race either response. Keep the accepted job or picture for the next theme attempt.
  while (job.state === 'queued' || job.state === 'running') {
    if (signal?.aborted) throw new HeroDrawError('cancelled', undefined, false, undefined, undefined, job.id);
    if (Date.now() - startedAt > HERO_DRAW_TIMEOUT_MS) throw new HeroDrawError('timeout', undefined, false, undefined, undefined, job.id);
    try {
      await sleep(POLL_MS, signal);
    } catch {
      void assetRequest({ action: 'cancel', jobId: job.id }).catch(() => undefined);
      throw new HeroDrawError('cancelled', undefined, false, undefined, undefined, job.id);
    }
    try {
      job = (await assetRequest<{ job: GenerationJob }>({
        action: 'status', jobId: job.id, ...(submission ? { [generationSubmission]: submission } : {}),
      })).job;
    } catch (error) {
      // The job was accepted and may still finish and be charged: keep it, so a retry waits on it instead of
      // submitting another one.
      throw new HeroDrawError('failed', error instanceof Error ? error.message : undefined, false, undefined, undefined, job.id);
    }
  }
  // A job cancelled after its picture was made but before it was saved still holds the picture: save it, do not redraw.
  if (job.state === 'cancelled' && job.savePending) throw new HeroDrawError('failed', job.error, false, undefined, job.id);
  if (job.state === 'cancelled') throw new HeroDrawError('cancelled', undefined, false, undefined, undefined, undefined, undefined, job.updatedAt);
  if (job.state !== 'completed') {
    throw new HeroDrawError('failed', job.error, Boolean(job.remoteTerminal && job.retryable !== false && !job.savePending), undefined, job.savePending ? job.id : undefined, undefined, job.errorCode);
  }
  const saved = job.libraryAssets?.[0];
  if (!saved) throw new HeroDrawError('unreadable');
  const ref = { assetId: saved.assetId, versionId: saved.versionId };
  if (signal?.aborted) throw new HeroDrawError('cancelled', undefined, false, ref);
  // The picture exists (and was charged): any failure reading it back keeps its reference, so a retry reads it again.
  try {
    const response = await gameFetch(assetMediaUrl(saved.assetId, saved.versionId));
    if (!response.ok) throw new Error(String(response.status));
    return { blob: await response.blob(), saved: ref, jobId: job.id, durationMs: Date.now() - startedAt };
  } catch (error) {
    throw new HeroDrawError('unreadable', error instanceof Error ? error.message : undefined, false, ref);
  }
}

/** Submits one hero drawing and waits for it. Rejects with a HeroDrawError on failure, timeout or cancellation. */
export async function drawHero(model: HeroDrawModel, prompt: string, options: { signal?: AbortSignal; title?: string; submission?: ChatSubmission } = {}): Promise<HeroDrawResult> {
  const startedAt = Date.now();
  const picture = await drawPicture(model, prompt, { ...options, parameters: drawingParameters(model) });
  const hero = await heroPictureFrom(picture.blob);
  return { hero, model: model.id, jobId: picture.jobId, durationMs: Date.now() - startedAt };
}
