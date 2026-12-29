import { createHash, randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import interactiveCopy from '../../../../packages/opentv-shared/interactive-copy.json' with { type: 'json' };
import {
  applyEffects, buildInitialVariables, clamp, createPlaySession, evaluateCondition,
  compactPlaySession, PLAY_HISTORY_LIMIT, recentPlayKeys,
  getSpoilerSafeTree, getStoryEdges, getVisibleChoices, resolveBranchInteraction, restoreSave, serializeSave, stepPlaySession, unlock,
} from '../../../../packages/opentv-shared/interactive-engine.ts';
import {
  INTERACTIVE_SCHEMA_VERSION, type InteractiveExportOptions, type InteractiveExportSummary,
  type InteractiveStoryDocument, type ValidationReport,
} from '../../../../packages/opentv-shared/interactive-types.ts';
import { validateInteractiveStory } from '../../../../packages/opentv-shared/interactive-validator.ts';
import type { ProjectStore } from '../projects/store.ts';
import { exportMediaExtensions, portableJson, readExportMedia, sanitizeStoryForPublicExport } from './exporter-assets.ts';
import copy from './exporter-copy.json' with { type: 'json' };
import { renderInteractivePlayerScript } from './exporter-player-script.ts';
import { EXPORTER_PLAYER_STYLES } from './exporter-player-styles.ts';
import { projectIdSchema, storySchema } from './service.ts';

function blocked(validation: ValidationReport): never {
  throw Object.assign(new Error(copy.exportBlocked), {
    status: 422, code: 'EXPORT_BLOCKED', validation,
  });
}

export type ExportAssetOptimizer = (input: {
  mime: string; bytes: Buffer; source: string;
}) => Promise<{ mime: string; bytes: Buffer }>;

export interface PreparedInteractiveExport {
  manifest: InteractiveStoryDocument;
  json: string;
  validation: ValidationReport;
  files: Map<string, Buffer>;
  inline: Record<string, string>;
  external: Set<string>;
  referencedAssetCount: number;
  dedupedAssetCount: number;
}

export async function prepareInteractiveExport(
  store: ProjectStore,
  story: InteractiveStoryDocument,
  opts: { allowPlaceholders?: boolean; inlineAssets?: boolean; optimizeAsset?: ExportAssetOptimizer },
): Promise<PreparedInteractiveExport> {
  const validation = validateInteractiveStory(story, { strictMedia: !opts.allowPlaceholders });
  if (validation.budgetExceeded || validation.issues.some(issue => issue.severity === 'error')) blocked(validation);
  const manifest = storySchema.parse(story);
  const projectId = projectIdSchema.parse(manifest.projectId);
  await store.resolveProjectRoot(projectId);
  const files = new Map<string, Buffer>();
  const inline: Record<string, string> = {};
  const paths = new Map<string, string>();
  const hashes = new Map<string, string>();
  const external = new Set<string>();
  let referencedAssetCount = 0;

  async function media(file?: string, url?: string, nodeId?: string) {
    const source = file || url;
    if (!source) return;
    try {
      referencedAssetCount++;
      if (!file && /^https:\/\//i.test(source)) {
        const remote = new URL(source);
        if (remote.username || remote.password) throw new Error('Invalid media URL.');
        external.add(source);
        return source;
      }
      const cached = paths.get(source);
      if (cached) return cached;
      const loaded = await readExportMedia(store, projectId, source);
      const { mime, bytes } = opts.optimizeAsset ? await opts.optimizeAsset({ ...loaded, source }) : loaded;
      if (!bytes.length) throw new Error('Empty file.');
      const ext = exportMediaExtensions.get(mime);
      if (!ext) throw new Error('Unsupported media.');
      const hash = createHash('sha256').update(bytes).digest('hex');
      let asset = hashes.get(hash);
      if (!asset) {
        asset = `./assets/${hash}.${ext}`;
        if (opts.inlineAssets) inline[asset] = `data:${mime};base64,${bytes.toString('base64')}`;
        else files.set(asset.slice(2), bytes);
        hashes.set(hash, asset);
      }
      paths.set(source, asset);
      return asset;
    } catch {
      validation.valid = validation.publishable = false;
      validation.issues.push({
        id: `missing-media-${nodeId ?? 'cover'}`, nodeId, severity: 'error', code: 'missing_media',
        message: copy.mediaReadError, fixHint: copy.mediaFixHint,
      });
      blocked(validation);
    }
  }

  for (const node of manifest.nodes) {
    const binding = node.media;
    delete binding.previousMedia;
    binding.url = await media(binding.assetPath, binding.url, node.id);
    binding.posterUrl = await media(binding.posterPath, binding.posterUrl, node.id);
    binding.audioUrl = await media(binding.audioPath, binding.audioUrl, node.id);
    binding.assetPath = binding.url?.startsWith('./assets/') ? binding.url : undefined;
    binding.posterPath = binding.posterUrl?.startsWith('./assets/') ? binding.posterUrl : undefined;
    binding.audioPath = binding.audioUrl?.startsWith('./assets/') ? binding.audioUrl : undefined;
  }
  manifest.coverUrl = await media(manifest.coverAssetPath, manifest.coverUrl);
  manifest.coverAssetPath = manifest.coverUrl?.startsWith('./assets/') ? manifest.coverUrl : undefined;
  for (const usage of validation.stats.sharedMediaAssets) usage.assetPath = paths.get(usage.assetPath) ?? '';
  return {
    manifest, json: portableJson(sanitizeStoryForPublicExport(manifest), external), validation, files, inline, external,
    referencedAssetCount, dedupedAssetCount: hashes.size,
  };
}

export async function exportInteractiveStory(store: ProjectStore, story: InteractiveStoryDocument, opts: InteractiveExportOptions):
Promise<{ buffer: Buffer; contentType: string; summary: InteractiveExportSummary }> {
  const prepared = await prepareInteractiveExport(store, story, {
    allowPlaceholders: opts.allowPlaceholders, inlineAssets: opts.format === 'html',
  });
  const html = renderInteractivePlayerHtml(prepared.json, prepared.inline, prepared.external.size > 0);
  let buffer: Buffer;
  if (opts.format === 'zip') {
    const zip = new JSZip();
    for (const [relativePath, bytes] of prepared.files) zip.file(relativePath, bytes, { createFolders: false });
    zip.file('index.html', html);
    zip.file('story.json', prepared.json);
    zip.file('README.txt', copy.readme
      + (prepared.external.size ? copy.online : copy.offline) + copy.saves);
    buffer = await zip.generateAsync({ type: 'nodebuffer' });
  } else buffer = Buffer.from(html);
  return {
    buffer, contentType: opts.format === 'zip' ? 'application/zip' : 'text/html; charset=utf-8',
    summary: {
      format: opts.format, filename: `${prepared.manifest.id}-${randomUUID().slice(0, 8)}.${opts.format}`,
      sizeBytes: buffer.length, referencedAssetCount: prepared.referencedAssetCount,
      dedupedAssetCount: prepared.dedupedAssetCount, nodeCount: prepared.manifest.nodes.length,
      endingCount: prepared.validation.stats.endingCount, validation: JSON.parse(portableJson(prepared.validation)),
    },
  };
}

function engineSource() {
  const functions = [
    clamp, unlock, evaluateCondition, applyEffects, buildInitialVariables, getVisibleChoices, getStoryEdges,
    createPlaySession, stepPlaySession, getSpoilerSafeTree, resolveBranchInteraction,
    recentPlayKeys, compactPlaySession, serializeSave, restoreSave,
  ];
  // Serialized engine functions lose their module scope in the offline player.
  return `const engineCopy = ${portableJson(interactiveCopy.engine)};
    const INTERACTIVE_SCHEMA_VERSION = ${INTERACTIVE_SCHEMA_VERSION};
    const PLAY_HISTORY_LIMIT = ${PLAY_HISTORY_LIMIT};
    const structuredClone = value => JSON.parse(JSON.stringify(value));
    if (!Array.prototype.findLast) Object.defineProperty(Array.prototype, 'findLast', {
      value(predicate) {
        for (let index = this.length - 1; index >= 0; index--) if (predicate(this[index])) return this[index];
      }
    });
    ${functions.map(fn => fn.toString()).join('\n')}
    return {
      create: ${createPlaySession.name}, step: ${stepPlaySession.name}, tree: ${getSpoilerSafeTree.name},
      choices: ${getVisibleChoices.name}, branch: ${resolveBranchInteraction.name},
      save: ${serializeSave.name}, restore: ${restoreSave.name}
    };`;
}

export interface SharePlayerTemplateHooks {
  titleHtml?: string;
  headMetaHtml?: string;
  runtimeScript?: string;
  footerHtml?: string;
}

export function renderInteractivePlayerHtml(
  json: string,
  inline: Record<string, string>,
  hasExternal: boolean,
  share?: SharePlayerTemplateHooks,
) {
  const sources = `'self' data: blob: file:${hasExternal ? ' https:' : ''}`;
  const connect = share ? "connect-src 'self'; " : '';
  const script = renderInteractivePlayerScript({
    engineSource: engineSource(),
    labels: copy.player,
    inline,
    runtimeScript: share?.runtimeScript,
  });
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${connect}img-src ${sources}; media-src ${sources}; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
${share?.headMetaHtml ?? ''}<title>${share?.titleHtml ?? copy.player.title}</title><style>${EXPORTER_PLAYER_STYLES}</style></head><body><main${share ? ' data-shared="true"' : ''}>
<header><div class="head-bar"><strong id="title"></strong><button id="unmute" hidden>${copy.player.unmute}</button><button id="openTree">${copy.player.tree}</button></div><span id="hud"></span></header>
<section id="stage"><img id="image" alt=""><video id="video" playsinline webkit-playsinline x5-playsinline="true" x5-video-player-type="h5" preload="auto"></video><audio id="audio" preload="auto"></audio>
<div id="loading" hidden aria-hidden="true">${copy.player.loading}</div>
<button id="unmuteFab" hidden>${copy.player.tapUnmute}</button>
<div id="feedback"></div><div id="subtitle"></div><div id="spots"></div><div id="countdown" hidden><div class="cd-track"><div id="cdFill"></div></div><span id="cdText"></span></div><div id="prompt"></div>
<button id="play" hidden>${copy.player.play}</button>
<progress id="progress" max="1" value="0"></progress></section>
<section id="deck"></section>
<div id="tree" hidden></div>
<footer><div id="quick"></div><button id="back">${copy.player.back}</button><button id="pause">${copy.player.pause}</button><button id="restart">${copy.player.restart}</button><span id="time"></span>${share?.footerHtml ?? ''}</footer>
</main><script type="application/json" id="story">${json}</script>
<script>
${script}
</script></body></html>`;
}
