import type { MaterialCategory, NodeType } from './types.ts';

export interface NodeStylePresets {
  styleId?: string;
  paletteId?: string;
  compositionId?: string;
  rhythmId?: string;
  cameraId?: string;
  characterIds?: string[];
  styleIds?: string[];
  paletteIds?: string[];
  compositionIds?: string[];
  rhythmIds?: string[];
  cameraIds?: string[];
}

type PluralPresetField =
  | 'characterIds'
  | 'styleIds'
  | 'paletteIds'
  | 'compositionIds'
  | 'rhythmIds'
  | 'cameraIds';

type LegacySingularPresetField =
  | 'styleId'
  | 'paletteId'
  | 'compositionId'
  | 'rhythmId'
  | 'cameraId';

const CATEGORY_ORDER: readonly MaterialCategory[] = [
  'character',
  'style',
  'palette',
  'composition',
  'rhythm',
  'camera',
];

const CATEGORY_FIELD_MAP: Record<
  MaterialCategory,
  { listKey: PluralPresetField; legacyKey?: LegacySingularPresetField }
> = {
  character: { listKey: 'characterIds' },
  style: { listKey: 'styleIds', legacyKey: 'styleId' },
  palette: { listKey: 'paletteIds', legacyKey: 'paletteId' },
  composition: { listKey: 'compositionIds', legacyKey: 'compositionId' },
  rhythm: { listKey: 'rhythmIds', legacyKey: 'rhythmId' },
  camera: { listKey: 'cameraIds', legacyKey: 'cameraId' },
};

export function supportsVisualPresets(nodeType: NodeType): boolean {
  return nodeType !== 'audio' && nodeType !== 'editor' && nodeType !== 'stage3d';
}

function dedupeIds(values: readonly (string | undefined | null)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function getCategoryPresetIds(
  presets: NodeStylePresets | undefined,
  category: MaterialCategory,
): string[] {
  if (!presets) return [];
  const { listKey, legacyKey } = CATEGORY_FIELD_MAP[category];
  if (Array.isArray(presets[listKey])) {
    return dedupeIds(presets[listKey]);
  }
  const legacy = legacyKey ? presets[legacyKey] : undefined;
  return dedupeIds([legacy]);
}

export function getCategoryPresetCount(
  presets: NodeStylePresets | undefined,
  category: MaterialCategory,
): number {
  return getCategoryPresetIds(presets, category).length;
}

export function getCategoryPresetCounts(
  presets: NodeStylePresets | undefined,
): Record<MaterialCategory, number> {
  return {
    character: getCategoryPresetCount(presets, 'character'),
    style: getCategoryPresetCount(presets, 'style'),
    palette: getCategoryPresetCount(presets, 'palette'),
    composition: getCategoryPresetCount(presets, 'composition'),
    rhythm: getCategoryPresetCount(presets, 'rhythm'),
    camera: getCategoryPresetCount(presets, 'camera'),
  };
}

export function getAllSelectedPresetIds(
  presets: NodeStylePresets | undefined,
): string[] {
  if (!presets) return [];
  const combined: string[] = [];
  for (const category of CATEGORY_ORDER) {
    combined.push(...getCategoryPresetIds(presets, category));
  }
  return dedupeIds(combined);
}

export function countSelectedPresets(
  presets: NodeStylePresets | undefined,
): number {
  if (!presets) return 0;
  let total = 0;
  for (const category of CATEGORY_ORDER) {
    total += getCategoryPresetCount(presets, category);
  }
  return total;
}

export function hasAnySelectedPreset(
  presets: NodeStylePresets | undefined,
): boolean {
  return countSelectedPresets(presets) > 0;
}

export function isPresetSelectedInNode(
  presets: NodeStylePresets | undefined,
  category: MaterialCategory,
  presetId: string,
): boolean {
  const normalized = presetId.trim();
  if (!normalized) return false;
  return getCategoryPresetIds(presets, category).includes(normalized);
}

function buildNormalizedPresets(
  byCategory: Record<MaterialCategory, string[]>,
): NodeStylePresets | undefined {
  const next: NodeStylePresets = {};
  let hasAny = false;
  for (const category of CATEGORY_ORDER) {
    const ids = dedupeIds(byCategory[category]);
    if (ids.length === 0) continue;
    hasAny = true;
    const { listKey, legacyKey } = CATEGORY_FIELD_MAP[category];
    next[listKey] = ids;
    if (legacyKey) {
      next[legacyKey] = ids[ids.length - 1];
    }
  }
  return hasAny ? next : undefined;
}

function snapshotByCategory(
  presets: NodeStylePresets | undefined,
): Record<MaterialCategory, string[]> {
  return {
    character: getCategoryPresetIds(presets, 'character'),
    style: getCategoryPresetIds(presets, 'style'),
    palette: getCategoryPresetIds(presets, 'palette'),
    composition: getCategoryPresetIds(presets, 'composition'),
    rhythm: getCategoryPresetIds(presets, 'rhythm'),
    camera: getCategoryPresetIds(presets, 'camera'),
  };
}

export function normalizeNodeStylePresets(
  presets: NodeStylePresets | undefined,
): NodeStylePresets | undefined {
  if (!presets) return undefined;
  return buildNormalizedPresets(snapshotByCategory(presets));
}

export function toggleNodeStylePreset(
  presets: NodeStylePresets | undefined,
  category: MaterialCategory,
  presetId: string,
): { presets: NodeStylePresets | undefined; selected: boolean } {
  const normalizedId = presetId.trim();
  const byCategory = snapshotByCategory(presets);
  if (!normalizedId) {
    return { presets: buildNormalizedPresets(byCategory), selected: false };
  }
  const prev = byCategory[category];
  const exists = prev.includes(normalizedId);
  byCategory[category] = exists
    ? prev.filter((id) => id !== normalizedId)
    : [...prev, normalizedId];
  return {
    presets: buildNormalizedPresets(byCategory),
    selected: !exists,
  };
}

export function addNodeStylePreset(
  presets: NodeStylePresets | undefined,
  category: MaterialCategory,
  presetId: string,
): { presets: NodeStylePresets | undefined; added: boolean } {
  const normalizedId = presetId.trim();
  const byCategory = snapshotByCategory(presets);
  if (!normalizedId) {
    return { presets: buildNormalizedPresets(byCategory), added: false };
  }
  const prev = byCategory[category];
  if (prev.includes(normalizedId)) {
    return { presets: buildNormalizedPresets(byCategory), added: false };
  }
  byCategory[category] = [...prev, normalizedId];
  return {
    presets: buildNormalizedPresets(byCategory),
    added: true,
  };
}

export function clearNodeStylePresets(
  presets: NodeStylePresets | undefined,
  category?: MaterialCategory,
): NodeStylePresets | undefined {
  if (!presets || !category) return undefined;
  const byCategory = snapshotByCategory(presets);
  byCategory[category] = [];
  return buildNormalizedPresets(byCategory);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function maskProtectedPresetSnippets(
  text: string,
  snippet: string,
  protectedSnippets?: readonly string[],
): { masked: string; restore: (value: string) => string } {
  if (!protectedSnippets || protectedSnippets.length === 0) {
    return { masked: text, restore: (value) => value };
  }
  const targetLength = snippet.trim().length;
  const uniqueProtected = Array.from(
    new Set(
      protectedSnippets
        .map((candidate) => (typeof candidate === 'string' ? candidate.trim() : ''))
        .filter((candidate) => candidate.length > targetLength),
    ),
  ).sort((a, b) => b.length - a.length || a.localeCompare(b));

  const replacements: Array<{ token: string; value: string }> = [];
  let masked = text;
  for (const value of uniqueProtected) {
    if (!masked.includes(value)) continue;
    // Private-use placeholder: never contains commas, newlines, or ASCII preset text.
    const token = `\uE000${String.fromCharCode(0xE100 + replacements.length)}\uE001`;
    masked = masked.split(value).join(token);
    replacements.push({ token, value });
  }
  return {
    masked,
    restore: (value) =>
      replacements.reduce(
        (restored, { token, value: protectedValue }) => restored.split(token).join(protectedValue),
        value,
      ),
  };
}

export function hasDelimitedPresetSnippet(
  prompt: string | undefined,
  snippet: string,
  protectedSnippets?: readonly string[],
): boolean {
  const raw = prompt ?? '';
  const trimmedSnippet = snippet.trim();
  if (!trimmedSnippet || !raw) return false;
  const { masked } = maskProtectedPresetSnippets(raw, trimmedSnippet, protectedSnippets);
  const escaped = escapeRegExp(trimmedSnippet);
  return new RegExp(`(?:^|[,，\\n])[ \\t]*${escaped}[ \\t]*(?=$|[,，\\n])`).test(masked);
}

export function appendPresetPromptSnippet(
  prompt: string | undefined,
  snippet: string,
  protectedSnippets?: readonly string[],
): string {
  const trimmedPrompt = (prompt ?? '').trim();
  const trimmedSnippet = snippet.trim();
  if (!trimmedSnippet) return trimmedPrompt;
  if (hasDelimitedPresetSnippet(trimmedPrompt, trimmedSnippet, protectedSnippets)) return trimmedPrompt;
  if (!trimmedPrompt) return trimmedSnippet;
  const base = trimmedPrompt.replace(/[ \t]*[,，][ \t]*$/, '');
  return base ? `${base}, ${trimmedSnippet}` : trimmedSnippet;
}

export function removePresetPromptSnippet(
  prompt: string | undefined,
  snippet: string,
  protectedSnippets?: readonly string[],
): string {
  const raw = prompt ?? '';
  const trimmedSnippet = snippet.trim();
  if (!trimmedSnippet || !hasDelimitedPresetSnippet(raw, trimmedSnippet, protectedSnippets)) return raw;
  const { masked, restore } = maskProtectedPresetSnippets(raw, trimmedSnippet, protectedSnippets);
  const escaped = escapeRegExp(trimmedSnippet);
  let next = masked.replace(
    new RegExp(`[ \\t]*[,，][ \\t]*${escaped}(?=[ \\t]*(?:[,，\\n]|$))`, 'g'),
    '',
  );
  next = next.replace(
    new RegExp(`(?:^|(?<=\\n))[ \\t]*${escaped}[ \\t]*[,，][ \\t]*`, 'g'),
    '',
  );
  next = next.replace(
    new RegExp(`\\n[ \\t]*${escaped}[ \\t]*(?=\\n|$)`, 'g'),
    '',
  );
  next = next.replace(
    new RegExp(`^[ \\t]*${escaped}[ \\t]*\\n`, 'g'),
    '',
  );
  next = next.replace(
    new RegExp(`^[ \\t]*${escaped}[ \\t]*$`),
    '',
  );
  return restore(next).trim();
}
