import { GenerationTrace } from '../generation-tracking.ts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { RemakeCapabilities, RemakeCastMember, RemakeLibraryItem, RemakeSample } from '../../../../packages/opentv-shared/remake-types.ts';
import type { AssetItem, ModelDescriptor } from '../../../../packages/opentv-shared/types.ts';
import { preferredAdaptImageModel } from '../../../../packages/opentv-shared/adapt-production.ts';
import { reportPortraitFailure } from './portrait-error.ts';
import { convertRemakePortrait } from '../media/ffmpeg.ts';
import { REPO_ROOT } from '../paths.ts';
import { buildAssetUrl, mimeTypeFromFilename, ProjectStore, writeJsonAtomic } from '../projects/store.ts';
import type { MediaGenerationResult, ProviderService } from '../providers/store.ts';
import type { OpenTvTracker, RequestTrackingContext } from '../tracking.ts';
import { RemakeError, videoLinkCapabilities } from './url-ingest.ts';

const samples = [
  {
    id: 'sample-neon-rain', dir: 'short-drama-neon-rain', title: '霓虹雨夜 · 赛博都市短剧',
    titleEn: 'Neon Rain', aspectRatio: '9:16',
    subtitle: '暴雨霓虹天台悬疑短剧', subtitleEn: 'A rooftop mystery in the rain',
    defaultActorHint: '黑色风衣，雨夜霓虹冷暖光影，神情警觉',
    defaultStoryPremise: '雨夜，侦探在天台接到十年前失踪的自己的电话。',
  },
  {
    id: 'sample-cyber-changan', dir: 'comic-drama-cyber-changan', title: '赛博长安 · 国风悬疑漫剧',
    titleEn: 'Cyber Chang’an', aspectRatio: '16:9',
    subtitle: '朱雀门霓虹夜雨国风漫剧', subtitleEn: 'Neon intrigue at the Vermilion Gate',
    defaultActorHint: '披着深色斗篷的长安旅人，神情坚毅，国风赛博服饰',
    defaultStoryPremise: '朱雀门前，旅人在灯笼的倒影中发现了明日的长安。',
  },
] as const;

export interface UploadedFilePayload { buffer: Buffer; filename: string }
const now = () => new Date().toISOString();
const noItem = () => new RemakeError(404, 'NOT_FOUND', 'Remake item not found.');
const invalid = () => new RemakeError(400, 'INVALID_INPUT', 'Invalid remake request.');
const invalidMedia = () => new RemakeError(422, 'INVALID_MEDIA', 'Provide a valid video or portrait in a supported media format.');
const portraitPattern = /^cast-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const assetKey = (a: AssetItem) => 'asset-' + createHash('sha256').update(JSON.stringify([a.projectId, a.relativePath])).digest('hex');
const portraitUrl = (id: string) => `/api/remake/library/${id}/image`;

async function temporary<T>(fn: (dir: string) => Promise<T>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opentv-remake-'));
  try { return await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

/** Shared catalog, casting and model defaults for Studio and MCP. */
export class RemakeService {
  private readonly store: ProjectStore;
  private readonly providers: ProviderService;
  private readonly tracker?: OpenTvTracker;
  private materials: Promise<unknown> = Promise.resolve();

  constructor(store: ProjectStore, providers: ProviderService, tracker?: OpenTvTracker) {
    this.store = store;
    this.providers = providers;
    this.tracker = tracker;
  }

  listSamples(): RemakeSample[] {
    return samples.map(({ dir, ...s }) => ({
      ...s, durationSec: 10.2, coverUrl: `/api/remake/sample-media/${s.id}/cover`,
      videoUrl: `/api/remake/sample-media/${s.id}/video`,
    }));
  }

  resolveSampleMediaPath(id: string, kind: 'cover' | 'video') {
    const sample = samples.find(s => s.id === id);
    if (!sample) throw noItem();
    const absPath = path.join(REPO_ROOT, 'examples', sample.dir, kind === 'cover' ? 'thumb-1.webp' : 'final.mp4');
    return { absPath, mimeType: mimeTypeFromFilename(absPath) };
  }

  private async models(modality: ModelDescriptor['modality']) {
    try {
      const [models, providers] = await Promise.all([
        this.providers.listModels({ modality }), this.providers.listProviders?.(),
      ]);
      // AtlasCloud also advertises its offline catalog without an API key.
      const unavailable = new Set(providers?.filter(p => !p.enabled ||
        (['atlascloud', 'wavespeed', 'fal'].includes(p.kind) && !p.hasApiKey)).map(p => p.id));
      return models.filter(m => !unavailable.has(m.providerId) && (!m.modality || m.modality === modality) &&
        (modality !== 'audio' || !/music|sfx|sound.effects|transcri|speech.to.text/i.test([m.id, ...(m.categories ?? [])].join(' '))));
    } catch { return []; }
  }

  private async modelDefaults() {
    const [images, videos, audio] = await Promise.all([this.models('image'), this.models('video'), this.models('audio')]);
    const pick = (list: ModelDescriptor[], ...preferred: string[]) =>
      preferred.find(id => list.some(m => m.id === id)) ??
      list.find(m => m.id.startsWith('opendesign:'))?.id ?? list[0]?.id ?? '';
    return {
      imageModel: preferredAdaptImageModel(images),
      videoModel: pick(videos, 'opendesign:happywan', 'opendesign:magi-2', 'opendesign:kling-4.5-preview', 'opendesign:wan-2.7', 'opendesign:doubao-seedance-2-5-flash-261115'),
      audioModel: pick(audio, 'opendesign:byteplus-tts-2', 'opendesign:elevenlabs-v3'),
    };
  }

  async capabilities(): Promise<RemakeCapabilities> {
    const [defaults, text, links] = await Promise.all([this.modelDefaults(), this.models('text'), videoLinkCapabilities()]);
    return {
      ...defaults, faceDetectionAvailable: false, urlDownloadSupported: true, ...links, maxUploadMb: 500,
      maxDurationSec: 300, maxShots: 60, defaultVideoConcurrency: 5,
      ttsAvailable: !!defaults.audioModel, textRewriteAvailable: !!text.length,
    };
  }

  private async libraryRoot() {
    const userRoot = this.store.userDataRoot;
    if (!userRoot) throw noItem();
    await mkdir(userRoot, { recursive: true });
    const root = path.join(await realpath(userRoot), '.remake-library');
    await mkdir(root, { recursive: true });
    if (await realpath(root) !== root) throw noItem();
    return root;
  }

  async libraryImage(id: string) {
    if (!portraitPattern.test(id)) throw noItem();
    const root = await this.libraryRoot();
    const file = path.join(root, id + '.png');
    if (await realpath(file).catch(() => '') !== file || !(await stat(file)).isFile()) throw noItem();
    return file;
  }

  async listLibrary(kind?: string, query = '') {
    const [root, assets, materials] = await Promise.all([
      this.store.userDataRoot ? this.libraryRoot() : undefined,
      this.store.listAssets(undefined, { kind: 'image' }), this.store.listMaterials(),
    ]);
    const items: RemakeLibraryItem[] = [];
    const linked = new Set<string>();
    for (const entry of root ? await readdir(root, { withFileTypes: true }) : []) {
      const id = path.basename(entry.name, '.json');
      if (!entry.isFile() || !entry.name.endsWith('.json') || !portraitPattern.test(id)) continue;
      try {
        await this.libraryImage(id);
        const { name, prompt, materialId } = JSON.parse(await readFile(path.join(entry.parentPath, entry.name), 'utf8'));
        if (materialId) linked.add(materialId);
        items.push({ id, name, prompt, materialId, kind: 'character', source: 'user', imageUrl: portraitUrl(id) });
      } catch { /* Skip incomplete entries. */ }
    }
    for (const a of assets) {
      const base = path.basename(a.name).toLowerCase();
      if (/^(orig-shot-|remake-image-|role-)/.test(base)) continue;
      items.push({
        id: assetKey(a), name: path.basename(a.name), projectId: a.projectId, assetId: a.id, source: 'asset',
        kind: a.category === 'item' ? 'prop' : a.category === 'scene' || a.category === 'character' ? a.category : 'image',
        imageUrl: buildAssetUrl(a.projectId, a.relativePath), prompt: a.prompt ?? '',
      });
    }
    for (const m of materials) {
      if (linked.has(m.id)) continue;
      items.push({
        id: 'material-' + m.id, materialId: m.id, source: m.source, name: m.name, prompt: m.promptSnippet,
        kind: m.category === 'character' ? 'character' : 'image', imageUrl: null,
      });
    }
    const q = query.toLowerCase().trim();
    return items.filter(i => (!kind || i.kind === kind) && (i.name + ' ' + i.prompt).toLowerCase().includes(q));
  }

  async generateCast(input: { description: string; name?: string; aspectRatio?: string; styleHint?: string; imageModel?: string }, trackingCtx?: RequestTrackingContext) {
    const root = await this.libraryRoot();
    const model = input.imageModel || preferredAdaptImageModel(await this.models('image'), input.aspectRatio ?? '9:16');
    if (!model) throw new RemakeError(422, 'PORTRAIT_MODEL', '暂无可用的生图模型，请检查登录和模型供应商设置。');
    const description = input.description.trim();
    if (!description) throw invalid();
    const name = input.name || description.slice(0, 32);
    const trace = new GenerationTrace(this.tracker, {
      nodeType: 'image',
      caller: 'ui',
      runScope: 'single_node',
      ctx: trackingCtx,
    });
    let result: MediaGenerationResult | undefined;
    try {
      result = await trace.run(() => this.providers.generateImage({
        model, mode: 'text-to-image', aspectRatio: input.aspectRatio ?? '9:16',
        prompt: ['Canonical studio portrait for a multi-shot casting reference. One subject, front-facing,',
          'head and upper body visible, clear even lighting, neutral background, sharp unobstructed face,',
          'consistent facial features, hair and wardrobe. No text, no collage, no watermark.', description, input.styleHint].join(' '),
      }));
      trace.move('save');
      const portrait = await this.savePortrait(root, result, name, description, input.styleHint);
      trace.finish({
        model: result.modelId || model, modelProvider: result.providerId,
        estimatedCostUsd: result.estimatedCostUsd, outcome: 'success',
      });
      return { ...portrait, modelUsed: result.modelId || model };
    } catch (error) {
      trace.finish({
        model: result?.modelId || model, modelProvider: result?.providerId,
        estimatedCostUsd: result?.estimatedCostUsd, outcome: 'failure', error,
      });
      if (!result) reportPortraitFailure(error);
      throw error;
    }
  }

  private async savePortrait(root: string, result: MediaGenerationResult, name: string,
    description: string, styleHint?: string) {
    const output = result.outputs[0];
    if (!output?.buffer.length) throw invalidMedia();
    const id = 'cast-' + randomUUID();
    await temporary(async dir => {
      const file = path.join(dir, 'portrait.png');
      await writeFile(file, output.buffer);
      await convertRemakePortrait(file, path.join(root, id + '.png')).catch(() => { throw invalidMedia(); });
    });
    const item: RemakeLibraryItem = {
      id, kind: 'character', source: 'user', name, prompt: description, imageUrl: portraitUrl(id),
    };
    // Only serialize the material index update. Portrait generation stays parallel.
    const saving = this.materials.then(() => this.store.createUserMaterial({
      name, nameEn: name, description, promptSnippet: description, category: 'character', tags: ['remake', id],
      characterSheet: { appearance: description, wardrobe: styleHint || '' },
    })).catch(() => null);
    this.materials = saving;
    const material = await saving;
    if (material) item.materialId = material.id;
    await writeJsonAtomic(path.join(root, id + '.json'), item);
    const member: RemakeCastMember = {
      id: randomUUID(), source: 'generated', name, description, photoUrl: item.imageUrl, libraryItemId: id, createdAt: now(),
    };
    return { member, item };
  }
}
