/**
 * Shared Live Tuning schema, validation, clamping, diffing, and serialization utilities.
 * Consumed by Gateway tuning endpoints, MCP tools, and Studio UI (inline chat cards + drawer).
 */

export const GAME_TUNING_SCHEMA_VERSION = 1 as const;
export const GAME_TUNING_MAX_BYTES = 256 * 1024;
export const GAME_TUNING_MAX_PARAMS = 100;
export const GAME_TUNING_MAX_PRESETS = 8;
export const GAME_TUNING_PRIMARY_PATH = 'tuning.json';
export const GAME_TUNING_CANDIDATE_PATHS = ['tuning.json', 'public/tuning.json'] as const;

const PARAM_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const PRESET_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty']);

function isSafeTuningKey(id: string, pattern: RegExp): boolean {
  return pattern.test(id) && !FORBIDDEN_KEYS.has(id);
}

export type GameTuningScalar = number | boolean;

export interface GameTuningNumberParam {
  id: string;
  label: string;
  group?: string;
  type: 'number';
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  description?: string;
}

export interface GameTuningBooleanParam {
  id: string;
  label: string;
  group?: string;
  type: 'boolean';
  value: boolean;
  description?: string;
}

export type GameTuningParam = GameTuningNumberParam | GameTuningBooleanParam;

export interface GameTuningPreset {
  id: string;
  label: string;
  description?: string;
  values: Record<string, GameTuningScalar>;
}

export interface GameTuningDocument {
  schemaVersion: 1;
  values: GameTuningParam[];
  presets?: Record<string, {
    label: string;
    description?: string;
    values: Record<string, GameTuningScalar>;
  }>;
}

export type GameTuningPatch = Record<string, GameTuningScalar>;
export type GameTuningSource = 'saved' | 'user' | 'agent' | 'preset';

export interface GameTuningDiffEntry {
  id: string;
  label: string;
  from: GameTuningScalar;
  to: GameTuningScalar;
  unit?: string;
}

export interface GameTuningState {
  shelfRevision?: string;
  gameId: string;
  available: boolean;
  readOnly: boolean;
  filePath: string | null;
  schemaVersion: 1;
  values: GameTuningParam[];
  presets: GameTuningPreset[];
  savedValues: Record<string, GameTuningScalar>;
  liveValues: Record<string, GameTuningScalar>;
  activePreset: string | null;
  dirtyCount: number;
  revision: number;
  lastSource: GameTuningSource;
  focusIds: string[];
  note?: string;
  updatedAt: number;
  error?: string;
}

export interface SuperAgentTuningCard {
  shelfRevision?: string;
  id: string;
  gameId: string;
  artifactId: string;
  action: 'apply_draft' | 'propose_presets' | 'commit' | 'reset' | 'get';
  focusIds: string[];
  previousValues?: Record<string, GameTuningScalar>;
  targetValues?: Record<string, GameTuningScalar>;
  presets?: GameTuningPreset[];
  activePreset?: string | null;
  revision?: number;
  note?: string;
  appliedAt: number;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function cleanText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, maxLen);
  return trimmed || undefined;
}

function decimalPlaces(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const text = String(step);
  const exp = text.indexOf('e-');
  if (exp >= 0) return Math.min(6, Number(text.slice(exp + 2)) || 0);
  const dot = text.indexOf('.');
  return dot >= 0 ? Math.min(6, text.length - dot - 1) : 0;
}

export function roundToStep(value: number, min: number, max: number, step?: number): number {
  const clamped = Math.max(min, Math.min(max, value));
  if (!step || !Number.isFinite(step) || step <= 0) {
    return Number(clamped.toFixed(4));
  }
  const snapped = min + Math.round((clamped - min) / step) * step;
  const bounded = Math.max(min, Math.min(max, snapped));
  const places = Math.max(decimalPlaces(step), decimalPlaces(min));
  return Number(bounded.toFixed(Math.min(6, places)));
}

export function deriveTuningStep(param: GameTuningNumberParam): number {
  if (typeof param.step === 'number' && Number.isFinite(param.step) && param.step > 0) {
    return param.step;
  }
  const span = Math.abs(param.max - param.min);
  if (span <= 2) return 0.05;
  if (span <= 20) return 0.5;
  if (span <= 200) return 1;
  return 10;
}

export function clampTuningValue(param: GameTuningParam, raw: unknown): GameTuningScalar | undefined {
  if (param.type === 'boolean') {
    if (typeof raw === 'boolean') return raw;
    return undefined;
  }
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return undefined;
  return roundToStep(n, param.min, param.max, param.step);
}

export function valuesEqual(a: GameTuningScalar | undefined, b: GameTuningScalar | undefined): boolean {
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-4;
  return a === b;
}

export function formatTuningValue(param: GameTuningParam, value: GameTuningScalar): string {
  if (param.type === 'boolean' || typeof value === 'boolean') {
    return value ? 'ON' : 'OFF';
  }
  const step = deriveTuningStep(param);
  const places = decimalPlaces(step);
  const formatted = places > 0
    ? Number(value).toFixed(places).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '')
    : String(Math.round(value));
  return param.unit ? `${formatted}${param.unit}` : formatted;
}

export function parseTuningDocument(raw: unknown): { ok: true; doc: GameTuningDocument; presets: GameTuningPreset[] } | { ok: false; error: string } {
  let data: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length > GAME_TUNING_MAX_BYTES) {
      return { ok: false, error: `tuning.json exceeds ${GAME_TUNING_MAX_BYTES} byte limit` };
    }
    try {
      data = JSON.parse(raw);
    } catch (error) {
      return { ok: false, error: `Invalid JSON in tuning.json: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  if (!isPlainRecord(data)) {
    return { ok: false, error: 'tuning.json must be a JSON object' };
  }
  if (data.schemaVersion !== undefined && data.schemaVersion !== 1) {
    return { ok: false, error: `Unsupported tuning.json schemaVersion: ${String(data.schemaVersion)}` };
  }
  if (!Array.isArray(data.values) || data.values.length === 0) {
    return {
      ok: false,
      error: 'tuning.json must contain a non-empty "values" array (expected shape: { "schemaVersion": 1, "values": [{ "id": "speed", "label": "Speed", "type": "number", "value": 300, "min": 100, "max": 600, "step": 10 }] })',
    };
  }
  if (data.values.length > GAME_TUNING_MAX_PARAMS) {
    return { ok: false, error: `tuning.json cannot define more than ${GAME_TUNING_MAX_PARAMS} parameters` };
  }

  const seen = new Set<string>();
  const values: GameTuningParam[] = [];
  for (const entry of data.values) {
    if (!isPlainRecord(entry)) {
      return { ok: false, error: 'Each tuning parameter entry must be an object' };
    }
    const id = cleanText(entry.id, 64);
    if (!id || !isSafeTuningKey(id, PARAM_ID_RE)) {
      return { ok: false, error: `Invalid tuning parameter id: ${String(entry.id ?? '')}` };
    }
    if (seen.has(id)) {
      return { ok: false, error: `Duplicate tuning parameter id: ${id}` };
    }
    seen.add(id);

    const label = cleanText(entry.label, 80) ?? id;
    const group = cleanText(entry.group, 60);
    const description = cleanText(entry.description, 200);
    const explicitType = entry.type;
    const inferredType = explicitType === 'boolean' || (explicitType === undefined && typeof entry.value === 'boolean')
      ? 'boolean'
      : 'number';

    if (inferredType === 'boolean') {
      if (typeof entry.value !== 'boolean') {
        return { ok: false, error: `Boolean parameter "${id}" must have a boolean value` };
      }
      values.push({
        id,
        label,
        ...(group ? { group } : {}),
        type: 'boolean',
        value: entry.value,
        ...(description ? { description } : {}),
      });
      continue;
    }

    const min = typeof entry.min === 'number' ? entry.min : NaN;
    const max = typeof entry.max === 'number' ? entry.max : NaN;
    const rawVal = typeof entry.value === 'number' ? entry.value : NaN;
    if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(rawVal) || max <= min) {
      return { ok: false, error: `Numeric parameter "${id}" requires finite value, min, and max with max > min` };
    }
    const rawStep = entry.step !== undefined ? (typeof entry.step === 'number' ? entry.step : NaN) : undefined;
    const step = rawStep !== undefined && Number.isFinite(rawStep) && rawStep > 0 ? rawStep : undefined;
    const unit = cleanText(entry.unit, 16);
    values.push({
      id,
      label,
      ...(group ? { group } : {}),
      type: 'number',
      value: roundToStep(rawVal, min, max, step),
      min,
      max,
      ...(step !== undefined ? { step } : {}),
      ...(unit ? { unit } : {}),
      ...(description ? { description } : {}),
    });
  }

  const byId = new Map(values.map(item => [item.id, item]));
  const presets: GameTuningPreset[] = [];
  const presetRecord: NonNullable<GameTuningDocument['presets']> = {};
  if (isPlainRecord(data.presets)) {
    for (const [rawPresetId, rawPreset] of Object.entries(data.presets)) {
      if (presets.length >= GAME_TUNING_MAX_PRESETS) break;
      const presetId = rawPresetId.trim();
      if (!isSafeTuningKey(presetId, PRESET_ID_RE) || !isPlainRecord(rawPreset) || !isPlainRecord(rawPreset.values)) continue;
      const normalizedValues: Record<string, GameTuningScalar> = {};
      for (const [k, v] of Object.entries(rawPreset.values)) {
        const param = byId.get(k);
        if (!param) continue;
        const clamped = clampTuningValue(param, v);
        if (clamped !== undefined) normalizedValues[k] = clamped;
      }
      if (Object.keys(normalizedValues).length === 0) continue;
      const presetLabel = cleanText(rawPreset.label, 48) ?? presetId;
      const presetDesc = cleanText(rawPreset.description, 160);
      presets.push({
        id: presetId,
        label: presetLabel,
        ...(presetDesc ? { description: presetDesc } : {}),
        values: normalizedValues,
      });
      presetRecord[presetId] = {
        label: presetLabel,
        ...(presetDesc ? { description: presetDesc } : {}),
        values: normalizedValues,
      };
    }
  }

  return {
    ok: true,
    doc: {
      schemaVersion: GAME_TUNING_SCHEMA_VERSION,
      values,
      ...(Object.keys(presetRecord).length > 0 ? { presets: presetRecord } : {}),
    },
    presets,
  };
}

export function extractSavedValues(values: readonly GameTuningParam[]): Record<string, GameTuningScalar> {
  const out: Record<string, GameTuningScalar> = {};
  for (const param of values) out[param.id] = param.value;
  return out;
}

export function normalizeTuningPatch(
  params: readonly GameTuningParam[],
  rawPatch: unknown,
): { applied: GameTuningPatch; rejected: string[] } {
  const byId = new Map(params.map(item => [item.id, item]));
  const applied: GameTuningPatch = {};
  const rejected: string[] = [];
  if (!isPlainRecord(rawPatch)) return { applied, rejected };
  for (const [key, rawValue] of Object.entries(rawPatch)) {
    const param = byId.get(key);
    if (!param) {
      rejected.push(key);
      continue;
    }
    const clamped = clampTuningValue(param, rawValue);
    if (clamped === undefined) {
      rejected.push(key);
      continue;
    }
    applied[key] = clamped;
  }
  return { applied, rejected };
}

export function normalizeTuningPresets(
  params: readonly GameTuningParam[],
  rawPresets: unknown,
): GameTuningPreset[] {
  const byId = new Map(params.map(item => [item.id, item]));
  const out: GameTuningPreset[] = [];
  const entries: Array<[string, unknown]> = Array.isArray(rawPresets)
    ? rawPresets
      .map((item, idx): [string, unknown] => [
        isPlainRecord(item) && typeof item.id === 'string' ? item.id : `preset_${idx + 1}`,
        item,
      ])
    : isPlainRecord(rawPresets)
      ? Object.entries(rawPresets)
      : [];

  for (const [rawId, rawPreset] of entries) {
    if (out.length >= GAME_TUNING_MAX_PRESETS) break;
    const presetId = rawId.trim();
    if (!isSafeTuningKey(presetId, PRESET_ID_RE) || !isPlainRecord(rawPreset) || !isPlainRecord(rawPreset.values)) continue;
    const normalizedValues: Record<string, GameTuningScalar> = {};
    for (const [k, v] of Object.entries(rawPreset.values)) {
      const param = byId.get(k);
      if (!param) continue;
      const clamped = clampTuningValue(param, v);
      if (clamped !== undefined) normalizedValues[k] = clamped;
    }
    if (Object.keys(normalizedValues).length === 0) continue;
    const label = cleanText(rawPreset.label, 48) ?? presetId;
    const description = cleanText(rawPreset.description, 160);
    out.push({
      id: presetId,
      label,
      ...(description ? { description } : {}),
      values: normalizedValues,
    });
  }
  return out;
}

export function computeTuningDiffs(
  params: readonly GameTuningParam[],
  baseline: Record<string, GameTuningScalar>,
  current: Record<string, GameTuningScalar>,
): GameTuningDiffEntry[] {
  const diffs: GameTuningDiffEntry[] = [];
  for (const param of params) {
    const from = Object.hasOwn(baseline, param.id) ? baseline[param.id] : param.value;
    const to = Object.hasOwn(current, param.id) ? current[param.id] : param.value;
    if (!valuesEqual(from, to)) {
      diffs.push({
        id: param.id,
        label: param.label,
        from,
        to,
        ...(param.type === 'number' && param.unit ? { unit: param.unit } : {}),
      });
    }
  }
  return diffs;
}

export function serializeTuningDocument(
  params: readonly GameTuningParam[],
  committedValues: Record<string, GameTuningScalar>,
  presets: readonly GameTuningPreset[],
): string {
  const nextValues = params.map(param => {
    const rawCommitted = Object.hasOwn(committedValues, param.id) ? committedValues[param.id] : undefined;
    const clamped = clampTuningValue(param, rawCommitted);
    return {
      ...param,
      value: clamped !== undefined ? clamped : param.value,
    };
  });
  const presetMap: NonNullable<GameTuningDocument['presets']> = {};
  for (const preset of presets.slice(0, GAME_TUNING_MAX_PRESETS)) {
    presetMap[preset.id] = {
      label: preset.label,
      ...(preset.description ? { description: preset.description } : {}),
      values: preset.values,
    };
  }
  const doc: GameTuningDocument = {
    schemaVersion: GAME_TUNING_SCHEMA_VERSION,
    values: nextValues as GameTuningParam[],
    ...(Object.keys(presetMap).length > 0 ? { presets: presetMap } : {}),
  };
  return JSON.stringify(doc, null, 2) + '\n';
}

export function isGameTuningFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '').toLowerCase();
  return normalized === 'tuning.json' || normalized === 'public/tuning.json';
}

export function emptyGameTuningState(gameId: string, readOnly = false, error?: string): GameTuningState {
  return {
    gameId,
    available: false,
    readOnly,
    filePath: null,
    schemaVersion: GAME_TUNING_SCHEMA_VERSION,
    values: [],
    presets: [],
    savedValues: {},
    liveValues: {},
    activePreset: null,
    dirtyCount: 0,
    revision: 0,
    lastSource: 'saved',
    focusIds: [],
    updatedAt: Date.now(),
    ...(error ? { error } : {}),
  };
}
