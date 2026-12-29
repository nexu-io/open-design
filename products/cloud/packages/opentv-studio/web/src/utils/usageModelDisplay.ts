import { CURATED_MODELS, MODEL_ALIASES } from '../../../../../packages/opentv-shared/model-presets.ts';
import type { ModelDescriptor, UsageAnalyticsSummary, UsageCostSources } from '../../../../../packages/opentv-shared/types.ts';

export interface UsageModelCatalogEntry {
  canonicalId: string;
  catalogModelId: string;
  curatedModelId?: string;
  displayName: string;
  modality?: string;
}

export interface UsageModelLookup {
  byExact: Map<string, UsageModelCatalogEntry>;
  byToken: Map<string, UsageModelCatalogEntry>;
}

export interface AggregatedUsageModelRow extends UsageCostSources {
  key: string;
  modelId: string;
  modelIds: string[];
  friendlyName: string;
  modality: string;
  categoryHint: string;
  costUsd: number;
  count: number;
}

type CanonicalTaskKey =
  | 'video-extend'
  | 'reference-to-video'
  | 'image-to-video'
  | 'text-to-video'
  | 'text-to-image'
  | 'image-edit'
  | 'text-to-speech'
  | 'music'
  | 'sfx'
  | '';

const KNOWN_PROVIDER_PREFIXES = new Set([
  'opendesign',
  'opendesign-account',
  'atlascloud',
  'fal',
  'wavespeed',
  'local-video',
  'openai-compatible',
  'openrouter',
  'openai',
  'gemini',
  'deepseek',
  'comfyui',
]);

const TASK_SUFFIX_SEGMENTS = new Set([
  'image-to-video',
  'text-to-video',
  'reference-to-video',
  'video-extend',
  'text-to-image',
  'image-to-image',
  'image-edit',
  'edit',
  'text-to-speech',
  'speech',
  'tts',
  'i2v',
  't2v',
  'ref2v',
  't2i',
  'i2i',
]);

const GENERIC_TASK_TOKENS = new Set(
  [...TASK_SUFFIX_SEGMENTS].map((segment) => segment.replace(/[^a-z0-9]+/g, '')),
);

const ACRONYM_MAP: Record<string, string> = {
  ai: 'AI',
  gpt: 'GPT',
  tts: 'TTS',
  sfx: 'SFX',
  llm: 'LLM',
  hd: 'HD',
  pro: 'Pro',
  xl: 'XL',
  sdxl: 'SDXL',
  v1: 'V1',
  v2: 'V2',
  v3: 'V3',
  v4: 'V4',
  h3: 'H3',
  '2d': '2D',
  '3d': '3D',
  i2v: 'I2V',
  t2v: 'T2V',
  ref2v: 'Ref2V',
  t2i: 'T2I',
  i2i: 'I2I',
  deepseek: 'DeepSeek',
  elevenlabs: 'ElevenLabs',
  byteplus: 'BytePlus',
  happywan: 'HappyWan',
  minimax: 'MiniMax',
  openrouter: 'OpenRouter',
  seedance: 'Seedance',
  seedream: 'Seedream',
  magi: 'MAGI',
};

export function stripProviderPrefix(rawModelId: string): string {
  const trimmed = rawModelId.trim();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const prefix = trimmed.slice(0, colonIdx).toLowerCase();
    // Only strip known provider namespaces; preserve colon-tagged local models like `qwen3:latest`.
    if (KNOWN_PROVIDER_PREFIXES.has(prefix)) {
      const rest = trimmed.slice(colonIdx + 1).trim();
      if (rest) return rest;
    }
  }
  return trimmed;
}

export function normalizeModelToken(raw: string): string {
  return stripProviderPrefix(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function resolveAliasedEndpoint(rawId: string): string | undefined {
  const strippedLower = stripProviderPrefix(rawId).toLowerCase();
  if (Object.hasOwn(MODEL_ALIASES, strippedLower)) {
    return MODEL_ALIASES[strippedLower];
  }
  return undefined;
}

function cleanCatalogDisplayName(raw: string): string {
  const trimmed = raw.trim();
  const sep = trimmed.indexOf('·');
  return (sep > 0 ? trimmed.slice(0, sep) : trimmed).trim();
}

function isRawSlugLabel(label: string): boolean {
  return !label.includes(' ') && label === label.toLowerCase() && /[a-z]/.test(label);
}

function isGenericTaskKey(key: string): boolean {
  const lower = key.trim().toLowerCase();
  if (!lower) return true;
  if (TASK_SUFFIX_SEGMENTS.has(lower)) return true;
  return GENERIC_TASK_TOKENS.has(normalizeModelToken(lower));
}

function prettifySlugSegment(segment: string): string {
  return segment
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (Object.hasOwn(ACRONYM_MAP, lower)) return ACRONYM_MAP[lower];
      if (/^v\d+(\.\d+)*$/i.test(part)) return part.toUpperCase();
      return part[0].toUpperCase() + part.slice(1);
    })
    .join(' ');
}

function extractModelCoreSegments(stripped: string): string[] {
  const parts = stripped.split('/').filter(Boolean);
  if (parts.length <= 1) return parts;
  // Drop leading vendor namespace only when there is a non-task model segment after it.
  // E.g. `imagen-4/text-to-image` keeps `['imagen-4']` instead of dropping `imagen-4`.
  const lastIsTask = TASK_SUFFIX_SEGMENTS.has(parts[parts.length - 1].toLowerCase());
  if (parts.length === 2 && lastIsTask) {
    return [parts[0]];
  }
  const withoutVendor = parts.slice(1);
  if (withoutVendor.length > 1 && lastIsTask) {
    return withoutVendor.slice(0, -1);
  }
  return withoutVendor;
}

function canonicalTaskFromId(rawId: string): CanonicalTaskKey {
  const lower = stripProviderPrefix(rawId).toLowerCase();
  if (lower.includes('video-extend') || /(^|[-_/ ])extend($|[-_/ ])/.test(lower)) {
    return 'video-extend';
  }
  if (lower.includes('reference-to-video') || /(^|[-_/ ])ref2v($|[-_/ ])/.test(lower)) {
    return 'reference-to-video';
  }
  if (lower.includes('image-to-video') || /(^|[-_/ ])i2v($|[-_/ ])/.test(lower)) {
    return 'image-to-video';
  }
  if (lower.includes('text-to-video') || /(^|[-_/ ])t2v($|[-_/ ])/.test(lower)) {
    return 'text-to-video';
  }
  if (lower.includes('text-to-image') || /(^|[-_/ ])t2i($|[-_/ ])/.test(lower)) {
    return 'text-to-image';
  }
  if (lower.includes('image-edit') || /[-_/]edit($|[-_/])/.test(lower)) {
    return 'image-edit';
  }
  if (lower.includes('text-to-speech') || lower.includes('tts') || lower.includes('speech')) {
    return 'text-to-speech';
  }
  if (lower.includes('music') || lower.includes('suno') || /(^|[-_/ ])udio($|[-_/ ])/.test(lower)) {
    return 'music';
  }
  if (lower.includes('sfx') || lower.includes('sound-') || lower.includes('sound_')) {
    return 'sfx';
  }
  return '';
}

function mergeEntry(
  existing: UsageModelCatalogEntry | undefined,
  incoming: UsageModelCatalogEntry,
  overwrite: boolean,
): UsageModelCatalogEntry {
  if (!existing) return incoming;
  if (!overwrite) return existing;
  const keepExistingName = isRawSlugLabel(incoming.displayName) && !isRawSlugLabel(existing.displayName);
  const incomingTask = canonicalTaskFromId(incoming.catalogModelId);
  const curatedModelId =
    incoming.curatedModelId ??
    (!incomingTask || incomingTask === canonicalTaskFromId(existing.curatedModelId ?? '')
      ? existing.curatedModelId
      : undefined);
  return {
    canonicalId: keepExistingName ? existing.canonicalId : incoming.canonicalId,
    catalogModelId: incoming.catalogModelId,
    ...(curatedModelId ? { curatedModelId } : {}),
    displayName: keepExistingName ? existing.displayName : incoming.displayName,
    modality: incoming.modality ?? existing.modality,
  };
}

function registerEntry(
  byExact: Map<string, UsageModelCatalogEntry>,
  byToken: Map<string, UsageModelCatalogEntry>,
  model: Pick<ModelDescriptor, 'id' | 'displayName' | 'name' | 'modality' | 'aliases'>,
  overwrite: boolean,
) {
  const rawLabel = cleanCatalogDisplayName(model.displayName || model.name || '');
  if (!rawLabel) return;

  const stripped = stripProviderPrefix(model.id);
  const aliased = resolveAliasedEndpoint(model.id);
  const slashParts = stripped.split('/').filter(Boolean);
  const rawLeaf = slashParts.length >= 2 ? slashParts.slice(1).join('/') : stripped;
  const leaf = isGenericTaskKey(rawLeaf) ? stripped : rawLeaf;
  const coreSegments = extractModelCoreSegments(stripped);
  const coreLeaf = coreSegments.join('/') || leaf;

  // Locate any matching curated entry (by stripped ID, alias, display name, or normalized token)
  // so runtime models inherit curated capitalization and canonical endpoint task info.
  const existingCurated =
    (aliased ? byExact.get(aliased.toLowerCase()) : undefined) ??
    byExact.get(stripped.toLowerCase()) ??
    (!isGenericTaskKey(leaf) ? byExact.get(leaf.toLowerCase()) : undefined) ??
    (!isGenericTaskKey(coreLeaf) ? byExact.get(coreLeaf.toLowerCase()) : undefined) ??
    byExact.get(rawLabel.toLowerCase()) ??
    byToken.get(normalizeModelToken(stripped)) ??
    (!isGenericTaskKey(coreLeaf) ? byToken.get(normalizeModelToken(coreLeaf)) : undefined) ??
    byToken.get(normalizeModelToken(rawLabel));

  const displayName =
    isRawSlugLabel(rawLabel) && existingCurated && !isRawSlugLabel(existingCurated.displayName)
      ? existingCurated.displayName
      : isRawSlugLabel(rawLabel)
        ? coreSegments.map(prettifySlugSegment).join(' ') || prettifySlugSegment(rawLabel)
        : rawLabel;

  const canonicalId =
    existingCurated && (isRawSlugLabel(rawLabel) || existingCurated.modality === model.modality)
      ? existingCurated.canonicalId
      : normalizeModelToken(displayName) || normalizeModelToken(coreLeaf) || stripped.toLowerCase();

  const ownTask = canonicalTaskFromId(model.id);
  const inheritedCuratedId =
    !overwrite
      ? model.id
      : existingCurated?.curatedModelId &&
          existingCurated.modality === model.modality &&
          (!ownTask || ownTask === canonicalTaskFromId(existingCurated.curatedModelId))
        ? existingCurated.curatedModelId
        : undefined;

  const entry: UsageModelCatalogEntry = {
    canonicalId,
    catalogModelId: model.id,
    ...(inheritedCuratedId ? { curatedModelId: inheritedCuratedId } : {}),
    displayName,
    modality: model.modality,
  };

  const setExact = (key: string) => {
    const k = key.trim().toLowerCase();
    if (!k || isGenericTaskKey(k)) return;
    byExact.set(k, mergeEntry(byExact.get(k), entry, overwrite));
  };
  const setToken = (key: string) => {
    if (isGenericTaskKey(key)) return;
    const token = normalizeModelToken(key);
    if (!token || GENERIC_TASK_TOKENS.has(token)) return;
    byToken.set(token, mergeEntry(byToken.get(token), entry, overwrite));
  };

  setExact(model.id);
  setExact(stripped);
  setExact(leaf);
  setExact(displayName);
  setToken(model.id);
  setToken(stripped);
  setToken(leaf);
  setToken(displayName);

  for (const alias of model.aliases ?? []) {
    setExact(alias);
    setToken(alias);
  }
}

export function buildUsageModelLookup(models: readonly ModelDescriptor[] = []): UsageModelLookup {
  const byExact = new Map<string, UsageModelCatalogEntry>();
  const byToken = new Map<string, UsageModelCatalogEntry>();

  for (const m of CURATED_MODELS) {
    registerEntry(byExact, byToken, m, false);
  }
  for (const m of models) {
    registerEntry(byExact, byToken, m, true);
  }

  return { byExact, byToken };
}

function findCatalogEntry(
  rawModelId: string,
  lookup?: UsageModelLookup,
): UsageModelCatalogEntry | undefined {
  if (!lookup) return undefined;
  const trimmed = rawModelId.trim();
  if (!trimmed) return undefined;
  const stripped = stripProviderPrefix(trimmed);
  const aliased = resolveAliasedEndpoint(trimmed);
  const slashParts = stripped.split('/').filter(Boolean);
  const rawLeaf = slashParts.length >= 2 ? slashParts.slice(1).join('/') : stripped;
  const leaf = isGenericTaskKey(rawLeaf) ? undefined : rawLeaf;

  const exactHit =
    lookup.byExact.get(trimmed.toLowerCase()) ??
    lookup.byExact.get(stripped.toLowerCase()) ??
    (aliased ? lookup.byExact.get(aliased.toLowerCase()) : undefined) ??
    (leaf ? lookup.byExact.get(leaf.toLowerCase()) : undefined);
  if (exactHit) return exactHit;

  const strippedToken = normalizeModelToken(stripped);
  if (strippedToken && !GENERIC_TASK_TOKENS.has(strippedToken)) {
    const hit = lookup.byToken.get(strippedToken);
    if (hit) return hit;
  }
  if (leaf) {
    const leafToken = normalizeModelToken(leaf);
    if (leafToken && !GENERIC_TASK_TOKENS.has(leafToken)) {
      return lookup.byToken.get(leafToken);
    }
  }
  return undefined;
}

export function formatFriendlyModelName(
  modelId: string,
  lookup?: UsageModelLookup,
  isZh = false,
): string {
  const trimmed = modelId.trim();
  if (!trimmed || trimmed.toLowerCase() === 'custom') {
    return isZh ? '自定义模型' : 'Custom';
  }
  const known = findCatalogEntry(trimmed, lookup);
  if (known) return known.displayName;

  const stripped = stripProviderPrefix(trimmed);
  // Preserve already human-formatted names (e.g. "Seedance 2.5", "GPT Image 2.5 Flare").
  if (stripped.includes(' ') && !stripped.includes('/')) {
    return stripped;
  }
  // Preserve colon-tagged local model names like `qwen3:latest` or `llama3:8b`.
  if (stripped.includes(':') && !stripped.includes('/')) {
    return stripped;
  }
  const coreSegments = extractModelCoreSegments(stripped);
  return coreSegments.map(prettifySlugSegment).join(' ') || prettifySlugSegment(stripped);
}

function inferModalityFromId(modelId: string): string | undefined {
  const lower = stripProviderPrefix(modelId).toLowerCase();
  if (!lower || lower === 'custom') return 'custom';

  // Explicit task suffixes take priority over vendor/model keywords.
  if (
    lower.includes('image-to-video') ||
    lower.includes('text-to-video') ||
    lower.includes('reference-to-video') ||
    lower.includes('video-extend') ||
    /(^|[-_/ ])(i2v|t2v|ref2v)($|[-_/ ])/.test(lower)
  ) {
    return 'video';
  }
  if (
    lower.includes('text-to-image') ||
    lower.includes('image-to-image') ||
    lower.includes('image-edit') ||
    /(^|[-_/ ])(t2i|i2i)($|[-_/ ])/.test(lower)
  ) {
    return 'image';
  }
  if (
    lower.includes('text-to-speech') ||
    lower.includes('tts') ||
    lower.includes('speech') ||
    lower.includes('voice') ||
    lower.includes('elevenlabs') ||
    lower.includes('sound') ||
    lower.includes('sfx') ||
    lower.includes('music') ||
    lower.includes('suno') ||
    /(^|[-_/ ])udio($|[-_/ ])/.test(lower) ||
    lower.includes('audio')
  ) {
    return 'audio';
  }
  if (
    lower.includes('seedance') ||
    lower.includes('happywan') ||
    /(^|[-_/ ])wan([-_.\d]|$)/.test(lower) ||
    lower.includes('magi') ||
    lower.includes('kling') ||
    /(^|[-_/ ])veo([-_.\d]|$)/.test(lower) ||
    /(^|[-_/ ])sora([-_.\d]|$)/.test(lower) ||
    lower.includes('hailuo') ||
    lower.includes('minimax-h3') ||
    lower.includes('h3-developer') ||
    /(^|[-_/ ])h3($|[-_/ ])/.test(lower) ||
    lower.includes('runway') ||
    lower.includes('luma') ||
    lower.includes('pika') ||
    lower.includes('vidu') ||
    lower.includes('pixverse') ||
    lower.includes('video')
  ) {
    return 'video';
  }
  if (
    lower.includes('nano-banana') ||
    lower.includes('nano banana') ||
    lower.includes('gpt-image') ||
    lower.includes('gpt image') ||
    lower.includes('seedream') ||
    lower.includes('flux') ||
    lower.includes('imagen') ||
    lower.includes('ideogram') ||
    lower.includes('recraft') ||
    lower.includes('midjourney') ||
    lower.includes('sdxl') ||
    lower.includes('kontext') ||
    lower.includes('image') ||
    lower.includes('edit')
  ) {
    return 'image';
  }
  if (
    lower.includes('meshy') ||
    lower.includes('tripo') ||
    lower.includes('hunyuan3d') ||
    /(^|[-_/ ])3d($|[-_/ ])/.test(lower)
  ) {
    return '3d';
  }
  return undefined;
}

export function resolveUsageModelModality(
  modelId: string,
  lookup?: UsageModelLookup,
  observedModality?: string,
): string {
  if (modelId.trim().toLowerCase() === 'custom') {
    return observedModality && observedModality !== 'stitch' ? observedModality : 'custom';
  }
  const catalogModality = findCatalogEntry(modelId, lookup)?.modality;
  if (catalogModality) return catalogModality;
  if (observedModality && observedModality !== 'stitch') return observedModality;
  return inferModalityFromId(modelId) ?? 'text';
}

function resolveCanonicalTaskKey(
  modelId: string,
  lookup?: UsageModelLookup,
): CanonicalTaskKey {
  const direct = canonicalTaskFromId(modelId);
  if (direct) return direct;

  const aliased = resolveAliasedEndpoint(modelId);
  if (aliased) {
    const aliasedTask = canonicalTaskFromId(aliased);
    if (aliasedTask) return aliasedTask;
  }

  const catalogEntry = findCatalogEntry(modelId, lookup);
  if (catalogEntry) {
    const catalogTask = canonicalTaskFromId(catalogEntry.catalogModelId);
    if (catalogTask) return catalogTask;
    if (catalogEntry.curatedModelId) {
      const curatedTask = canonicalTaskFromId(catalogEntry.curatedModelId);
      if (curatedTask) return curatedTask;
    }
  }

  return '';
}

function labelForTaskKey(taskKey: CanonicalTaskKey, isZh: boolean): string | undefined {
  switch (taskKey) {
    case 'video-extend':
      return isZh ? '视频续写' : 'Video Extend';
    case 'reference-to-video':
      return isZh ? '参考生视频' : 'Reference to Video';
    case 'image-to-video':
      return isZh ? '图生视频' : 'Image to Video';
    case 'text-to-video':
      return isZh ? '文生视频' : 'Text to Video';
    case 'text-to-image':
      return isZh ? '文生图' : 'Text to Image';
    case 'image-edit':
      return isZh ? '图像编辑' : 'Image Edit';
    case 'text-to-speech':
      return isZh ? '语音配音' : 'Voice';
    case 'music':
      return isZh ? '音乐生成' : 'Music';
    case 'sfx':
      return isZh ? '音效生成' : 'Sound FX';
    default:
      return undefined;
  }
}

export function formatModelCategoryHint(
  modelId: string,
  isZh: boolean,
  lookup?: UsageModelLookup,
  observedModality?: string,
): string {
  const taskHint = labelForTaskKey(resolveCanonicalTaskKey(modelId, lookup), isZh);
  if (taskHint) return taskHint;

  const modality = resolveUsageModelModality(modelId, lookup, observedModality);
  switch (modality) {
    case 'video':
      return isZh ? '视频生成' : 'Video';
    case 'image':
      return isZh ? '图片生成' : 'Image';
    case 'audio':
      return isZh ? '音频与配音' : 'Audio';
    case '3d':
      return isZh ? '3D 生成' : '3D';
    case 'custom':
      return isZh ? '自定义模型' : 'Custom';
    case 'text':
    default:
      return isZh ? '文本与编排' : 'Text & Script';
  }
}

export function aggregateUsageModels(
  byModel: UsageAnalyticsSummary['byModel'],
  byModelModality: Record<string, string> | undefined,
  lookup: UsageModelLookup,
  isZh: boolean,
): AggregatedUsageModelRow[] {
  const grouped = new Map<string, AggregatedUsageModelRow>();

  for (const row of byModel) {
    const observed =
      byModelModality && Object.hasOwn(byModelModality, row.modelId)
        ? byModelModality[row.modelId]
        : undefined;
    const modality = resolveUsageModelModality(row.modelId, lookup, observed);
    const friendlyName = formatFriendlyModelName(row.modelId, lookup, isZh);
    const taskKey = resolveCanonicalTaskKey(row.modelId, lookup);
    const categoryHint = formatModelCategoryHint(row.modelId, isZh, lookup, observed);
    const catalogEntry = findCatalogEntry(row.modelId, lookup);
    const identity =
      catalogEntry?.canonicalId ||
      normalizeModelToken(friendlyName) ||
      normalizeModelToken(row.modelId) ||
      row.modelId.toLowerCase();
    // Key by canonical model identity + modality + non-localized task key so equivalent
    // provider-prefixed/curated/display IDs merge consistently while distinct task endpoints stay separate.
    const key = `${identity}::${modality}::${taskKey}`;

    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {
        key,
        modelId: row.modelId,
        modelIds: [row.modelId],
        friendlyName,
        modality,
        categoryHint,
        costUsd: Number(row.costUsd.toFixed(6)),
        count: row.count,
        ...(row.settledCostUsd !== undefined ? { settledCostUsd: row.settledCostUsd } : {}),
        ...(row.unknownCostCount !== undefined ? { unknownCostCount: row.unknownCostCount } : {}),
      });
      continue;
    }

    existing.costUsd = Number((existing.costUsd + row.costUsd).toFixed(6));
    existing.count += row.count;
    if (!existing.modelIds.includes(row.modelId)) {
      existing.modelIds.push(row.modelId);
    }
    if (row.settledCostUsd !== undefined) {
      existing.settledCostUsd = Number(((existing.settledCostUsd ?? 0) + row.settledCostUsd).toFixed(6));
    }
    if (row.unknownCostCount !== undefined) {
      existing.unknownCostCount = (existing.unknownCostCount ?? 0) + row.unknownCostCount;
    }
  }

  return [...grouped.values()].sort((a, b) => b.costUsd - a.costUsd || b.count - a.count);
}
