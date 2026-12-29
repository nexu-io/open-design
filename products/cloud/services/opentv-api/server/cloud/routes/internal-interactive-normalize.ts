import { createStoryFromTemplate, INTERACTIVE_TEMPLATES } from '../../../../../packages/opentv-shared/interactive-templates.ts';
import {
  STORY_STYLE_PRESETS, type InteractiveStoryDocument, type StoryCastMember, type StoryChoiceTrigger,
  type StoryNode, type StoryProductionSettings,
} from '../../../../../packages/opentv-shared/interactive-types.ts';

type Input = Record<string, unknown>;
const record = (value: unknown): value is Input => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const first = (...values: unknown[]) => values.find(value => value !== undefined);
const castKeys = ['cast', 'characters', 'characterList', 'castMembers'];
const productionKeys = ['style', 'visualStyle', 'stylePreset', 'stylePrompt', 'imageModel', 'videoModel', 'defaultDurationSec', 'generateAudio'];

export function extractStoryInputFromParams(params: Input): Input {
  const story = record(params.story) ? { ...params.story } : {};
  for (const key of ['title', 'aspectRatio', 'startNodeId', 'start', 'defaultBranchMode', 'default_branch_mode',
    'variables', ...castKeys, 'production', ...productionKeys, 'nodes']) {
    if (params[key] !== undefined) story[key] = params[key];
  }
  story.startNodeId = text(story.startNodeId) ?? text(story.start);
  return story;
}

// Partial updates retain untouched scenes. Clean the parsed copy before matching incoming IDs.
export function normalizeStoredStoryIds(story: InteractiveStoryDocument) {
  story.startNodeId = story.startNodeId.trim();
  for (const member of story.cast ?? []) member.id = member.id.trim();
  for (const node of story.nodes) {
    node.id = node.id.trim();
    if (node.nextNodeId) node.nextNodeId = node.nextNodeId.trim();
    if (node.characterIds) node.characterIds = node.characterIds.map(id => id.trim());
    for (const choice of node.choices) {
      choice.id = choice.id.trim();
      if (choice.targetNodeId) choice.targetNodeId = choice.targetNodeId.trim();
    }
    const timer = node.choiceTrigger;
    if (timer?.timeoutChoiceId) timer.timeoutChoiceId = timer.timeoutChoiceId.trim();
    if (timer?.timeoutTargetNodeId) timer.timeoutTargetNodeId = timer.timeoutTargetNodeId.trim();
  }
  return story;
}

function uniqueNames(cast: StoryCastMember[]) {
  const ids = new Map<string, string | undefined>();
  for (const member of cast) {
    const name = member.name.trim().toLowerCase();
    ids.set(name, ids.has(name) ? undefined : member.id);
  }
  return ids;
}

// Match the image allowlist in interactive/media. Only bundled frames may contain SVG.
let frames: Set<string | undefined> | undefined;
function allowedImage(url: string) {
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(url)) return true;
  if (!url.startsWith('data:image/svg+xml')) return false;
  frames ??= new Set(INTERACTIVE_TEMPLATES.flatMap(template =>
    createStoryFromTemplate(template.id, { projectId: 'builtin' }).nodes.map(node => node.media.url)));
  return frames.has(url);
}

function normalizeCast(value: unknown, previous: StoryCastMember[] = [], warnings: string[]) {
  if (value === null) return [];
  if (!Array.isArray(value)) return previous;
  const members = value.filter(record);
  if (members.length !== value.length || members.some(m => !text(m.name) && !text(m.id))) return previous;
  const byId = new Map(previous.map(member => [member.id, member]));
  const byName = uniqueNames(previous);
  const explicit = new Set(members.map(m => text(m.id)).filter(Boolean));
  const reserved = new Set([...byId.keys(), ...explicit]);
  const used = new Set<string>();
  let next = 1;
  return members.map(member => {
    let id = text(member.id);
    const name = text(member.name) ?? (id && byId.get(id)?.name) ?? id!;
    const duplicate = id && used.has(id) ? id : undefined;
    if (duplicate) id = undefined;
    const match = byName.get(name.toLowerCase());
    if (!id && match && !explicit.has(match) && !used.has(match)) id = match;
    if (!id) {
      while (reserved.has(`char-${next}`)) next++;
      id = `char-${next++}`;
    }
    if (duplicate) warnings.push(`Duplicate cast id "${duplicate}" for ${name}. Assigned "${id}" and kept the original references on the first character.`);
    used.add(id);
    const old = byId.get(id);
    const read = (key: keyof StoryCastMember, ...aliases: string[]) => {
      const raw = first(member[key], ...aliases.map(alias => member[alias]));
      if (raw === null) return undefined;
      const result = text(raw);
      return !result || result === '[inline-media-omitted]' ? old?.[key] : result;
    };
    const description = read('description', 'appearance', 'bio', 'prompt', 'visualPrompt', 'desc');
    let referenceAssetPath = read('referenceAssetPath', 'reference_asset_path', 'assetPath', 'portraitPath');
    let referenceUrl = read('referenceUrl', 'portrait', 'imageUrl', 'avatarUrl', 'reference_url');
    if (referenceAssetPath && (/^https?:\/\//i.test(referenceAssetPath) ||
        (/^data:/i.test(referenceAssetPath) && !allowedImage(referenceAssetPath)))) {
      warnings.push(`Removed unsupported referenceAssetPath for ${id}. Use a project asset.`);
      referenceAssetPath = undefined;
    }
    if (referenceUrl && !allowedImage(referenceUrl)) {
      if (!referenceAssetPath) warnings.push(`Removed unsupported referenceUrl for ${id}. Use a project asset.`);
      referenceUrl = undefined;
    }
    return { id, name, description, referenceAssetPath, referenceUrl };
  });
}

function normalizeProduction(input: Input, previous?: StoryProductionSettings): StoryProductionSettings | undefined {
  if (input.production === null) return undefined;
  const fields: Input = Object.create(null);
  for (const key of productionKeys) if (input[key] !== undefined) fields[key] = input[key];
  if (record(input.production)) Object.assign(fields, input.production);
  if (typeof input.production === 'string') fields.style = input.production;
  const style = first(fields.style, fields.visualStyle);
  if (record(style)) Object.assign(fields, style);
  const result = { ...previous };
  const preset = first(fields.stylePreset, fields.preset, typeof style === 'string' ? style : undefined);
  if (preset === null || style === null) delete result.stylePreset;
  if (style === null) delete result.stylePrompt;
  const label = text(preset);
  if (label) {
    if (STORY_STYLE_PRESETS.some(item => item.id === label)) result.stylePreset = label;
    else result.stylePrompt = label;
  }
  for (const key of ['stylePrompt', 'imageModel', 'videoModel'] as const) {
    const value = key === 'stylePrompt' ? first(fields.stylePrompt, fields.prompt) : fields[key];
    if (value === null) delete result[key];
    else if (text(value)) result[key] = text(value);
  }
  const { defaultDurationSec, generateAudio } = fields;
  if (defaultDurationSec === null) delete result.defaultDurationSec;
  else if (finite(defaultDurationSec) && defaultDurationSec > 0 && defaultDurationSec <= 60) result.defaultDurationSec = defaultDurationSec;
  if (generateAudio === null) delete result.generateAudio;
  else if (typeof generateAudio === 'boolean') result.generateAudio = generateAudio;
  return Object.keys(result).length ? result : undefined;
}

export function normalizeStorySettings(input: Input, previous: InteractiveStoryDocument | undefined, warnings: string[]) {
  const mode = first(input.defaultBranchMode, input.default_branch_mode);
  const defaultBranchMode = mode === null ? undefined
    : mode === 'drama_buttons' || mode === 'character_walk' || mode === 'prop_drag' || mode === 'scene_hotspots'
      ? mode : previous?.defaultBranchMode;
  const cast = first(...castKeys.map(key => input[key]));
  return {
    defaultBranchMode,
    cast: cast === undefined ? previous?.cast : normalizeCast(cast, previous?.cast, warnings),
    production: normalizeProduction(input, previous?.production),
  };
}

function normalizeTrigger(input: Input, previous?: StoryChoiceTrigger): StoryChoiceTrigger | undefined {
  const raw = first(input.choiceTrigger, input.choice_trigger);
  if (raw === null) return undefined;
  const nested = record(raw) ? raw : {};
  const values = (...keys: string[]) => [input, nested].flatMap(source => keys.map(key => source[key]));
  const ms = values('countdownMs', 'countdown_ms');
  const seconds = values('countdownSec', 'countdownSeconds', 'countdown_sec');
  const positive = (v: unknown): v is number => finite(v) && v > 0;
  const duration = ms.find(positive) ?? seconds.filter(positive).map(v => v * 1000).find(positive);
  const result: Partial<StoryChoiceTrigger> = { ...previous };
  if (duration !== undefined) result.countdownMs = duration;
  const at = first(...values('triggerAtMs', 'trigger_at_ms'));
  if (at === null) {
    delete result.triggerAtMs;
    result.mode = 'at_end';
  } else if (finite(at) && at >= 0) {
    result.triggerAtMs = at;
    result.mode = 'at_time';
  }
  if (nested.mode === 'at_end' || nested.mode === 'at_time') result.mode = nested.mode;
  const choice = first(...values('timeoutChoiceId', 'timeout_choice_id', 'timeoutChoice', 'timeout_choice'));
  if (choice === null) delete result.timeoutChoiceId;
  else if (text(choice)) result.timeoutChoiceId = text(choice);
  const target = first(...values('timeoutTargetNodeId', 'timeout_target_node_id'));
  if (target === null) result.timeoutTargetNodeId = null;
  else if (text(target)) result.timeoutTargetNodeId = text(target);
  if (duration === undefined && [...ms, ...seconds].some(v => v === null || v === 0)) {
    delete result.countdownMs;
    delete result.timeoutChoiceId;
    delete result.timeoutTargetNodeId;
  }
  const pause = first(...values('pauseOnPrompt', 'pause_on_prompt'));
  if (pause === null) delete result.pauseOnPrompt;
  else if (typeof pause === 'boolean') result.pauseOnPrompt = pause;
  return Object.keys(result).length ? { mode: 'at_end', ...result } : undefined;
}

export function normalizeNodeSettings(input: Input, cast: StoryCastMember[] = [], previous?: StoryNode) {
  const raw = first(input.characterIds, input.character_ids, input.castIds, input.cast_ids, input.characters);
  let characterIds = previous?.characterIds;
  if (raw === null) characterIds = [];
  if (Array.isArray(raw)) {
    const names = uniqueNames(cast);
    const ids = new Set(cast.map(member => member.id));
    const refs = raw.map(value => record(value) ? text(value.id) ?? text(value.name) : text(value));
    if (refs.every((ref): ref is string => !!ref)) {
      characterIds = [...new Set(refs.map(ref => ids.has(ref) ? ref : names.get(ref.toLowerCase()) ?? ref))];
    }
  }
  return { characterIds, choiceTrigger: normalizeTrigger(input, previous?.choiceTrigger) };
}
