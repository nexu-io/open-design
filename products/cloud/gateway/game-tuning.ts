/**
 * Server-side Live Tuning store for OpenGame projects.
 * Keeps in-memory preview drafts strictly isolated from saved tuning.json on disk
 * so automated playtest/simulate runs stay reproducible until the user or Agent commits.
 */
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  GAME_TUNING_CANDIDATE_PATHS,
  GAME_TUNING_MAX_BYTES,
  GAME_TUNING_PRIMARY_PATH,
  GAME_TUNING_SCHEMA_VERSION,
  computeTuningDiffs,
  emptyGameTuningState,
  extractSavedValues,
  normalizeTuningPatch,
  normalizeTuningPresets,
  parseTuningDocument,
  serializeTuningDocument,
  valuesEqual,
  type GameTuningParam,
  type GameTuningPatch,
  type GameTuningPreset,
  type GameTuningScalar,
  type GameTuningSource,
  type GameTuningState,
} from '../shared/game-tuning.ts';

export interface GameTuningLocator {
  locate(id: string, mineOnly?: boolean): Promise<{ dir: string; source: 'mine' | 'template'; resolvedId: string }>;
  /** Records that the game's saved content changed (moves its updatedAt), so a tuned copy counts as the player's own work. */
  touch?(id: string): Promise<void>;
}

interface DraftOverlay {
  /** Dirty parameter overrides only; untouched parameters always reflect disk tuning.json. */
  draftPatch: Record<string, GameTuningScalar>;
  presets?: GameTuningPreset[];
  activePreset: string | null;
  revision: number;
  lastSource: GameTuningSource;
  focusIds: string[];
  note?: string;
  updatedAt: number;
  lastValidDoc?: {
    filePath: string;
    values: GameTuningParam[];
    presets: GameTuningPreset[];
    savedValues: Record<string, GameTuningScalar>;
  };
}

const VALID_SOURCES = new Set<GameTuningSource>(['saved', 'user', 'agent', 'preset']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function normalizeSource(value: unknown, fallback: GameTuningSource): GameTuningSource {
  return typeof value === 'string' && VALID_SOURCES.has(value as GameTuningSource)
    ? (value as GameTuningSource)
    : fallback;
}

function normalizeActivePreset(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim().slice(0, 64);
    return trimmed || null;
  }
  return null;
}

export class GameTuningError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 400, code = 'GAME_TUNING_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function resolveSafeTuningPath(gameDir: string, relativePath: string, forWrite = false): Promise<string> {
  const normalized = path.posix.normalize(relativePath.replace(/\\/g, '/')).replace(/^\/+/, '');
  if (!GAME_TUNING_CANDIDATE_PATHS.includes(normalized as (typeof GAME_TUNING_CANDIDATE_PATHS)[number])) {
    throw new GameTuningError(`Unsupported tuning file path: ${relativePath}`, 400, 'GAME_TUNING_INVALID_PATH');
  }
  const fullRoot = path.resolve(gameDir);
  const fullTarget = path.resolve(fullRoot, normalized);
  if (!fullTarget.startsWith(fullRoot + path.sep)) {
    throw new GameTuningError('Tuning path escapes game directory', 400, 'GAME_TUNING_PATH_ESCAPE');
  }
  const segments = normalized.split('/');
  let cursor = fullRoot;
  for (let i = 0; i < segments.length; i++) {
    cursor = path.join(cursor, segments[i]!);
    const info = await lstat(cursor).catch(err => ((err as NodeJS.ErrnoException).code === 'ENOENT' ? null : Promise.reject(err)));
    if (info) {
      if (info.isSymbolicLink()) {
        throw new GameTuningError('Symlinks are not allowed for tuning.json', 400, 'GAME_TUNING_SYMLINK');
      }
      if (i === segments.length - 1 && !info.isFile()) {
        throw new GameTuningError('tuning.json path must be a regular file', 400, 'GAME_TUNING_NOT_FILE');
      }
      if (i < segments.length - 1 && !info.isDirectory()) {
        throw new GameTuningError('tuning.json parent is not a directory', 400, 'GAME_TUNING_NOT_DIR');
      }
    } else if (!forWrite) {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
  }
  return fullTarget;
}

async function readSavedTuningFile(gameDir: string): Promise<{ filePath: string; content: string } | null> {
  for (const candidate of GAME_TUNING_CANDIDATE_PATHS) {
    try {
      const target = await resolveSafeTuningPath(gameDir, candidate, false);
      const info = await lstat(target);
      if (info.size > GAME_TUNING_MAX_BYTES) {
        throw new GameTuningError(`tuning.json exceeds ${GAME_TUNING_MAX_BYTES} byte limit`, 400, 'GAME_TUNING_TOO_LARGE');
      }
      const content = await readFile(target, 'utf8');
      return { filePath: candidate, content };
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
      throw error;
    }
  }
  return null;
}

export interface GameTuningApplyDraftInput {
  patch?: Record<string, unknown>;
  focusIds?: unknown;
  activePreset?: string | null;
  source?: GameTuningSource;
  note?: string;
}

export interface GameTuningProposePresetsInput {
  presets: unknown;
  applyPresetId?: string;
  focusIds?: unknown;
  note?: string;
}

export interface GameTuningCommitInput {
  expectedRevision?: string;
  patch?: Record<string, unknown>;
  savePresets?: boolean;
  note?: string;
}

export interface GameTuningToolResult {
  action: 'get' | 'apply_draft' | 'propose_presets' | 'commit' | 'reset';
  gameId: string;
  state: GameTuningState;
  applied?: GameTuningPatch;
  previousValues?: Record<string, GameTuningScalar>;
  rejected?: string[];
  focusIds?: string[];
  note?: string;
}

export class GameTuningStore {
  private readonly drafts = new Map<string, DraftOverlay>();
  private readonly commitQueues = new Map<string, Promise<unknown>>();
  private readonly locator: GameTuningLocator;

  private readonly storage?: {
    revision(): string;
    read(): Promise<{ filePath: string; content: string } | null>;
    write(path: string, content: string, expectedRevision?: string): Promise<void>;
  };

  constructor(locator: GameTuningLocator, storage?: GameTuningStore['storage']) {
    this.storage = storage;
    this.locator = locator;
  }

  private async enqueueWrite<T>(gameId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.commitQueues.get(gameId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.then(() => undefined, () => undefined);
    this.commitQueues.set(gameId, tail);
    try {
      return await next;
    } finally {
      if (this.commitQueues.get(gameId) === tail) {
        this.commitQueues.delete(gameId);
      }
    }
  }

  private async loadResolved(gameId: string): Promise<{
    resolvedId: string;
    dir: string;
    readOnly: boolean;
    filePath: string | null;
    values: GameTuningParam[];
    presets: GameTuningPreset[];
    savedValues: Record<string, GameTuningScalar>;
    error?: string;
  }> {
    const located = await this.locator.locate(gameId, false);
    const readOnly = located.source !== 'mine';
    const overlay = this.drafts.get(located.resolvedId);
    const file = this.storage ? await this.storage.read() : await readSavedTuningFile(located.dir);

    if (!file) {
      return {
        resolvedId: located.resolvedId,
        dir: located.dir,
        readOnly,
        filePath: null,
        values: [],
        presets: [],
        savedValues: {},
      };
    }

    const parsed = parseTuningDocument(file.content);
    if ('error' in parsed) {
      if (overlay?.lastValidDoc) {
        return {
          resolvedId: located.resolvedId,
          dir: located.dir,
          readOnly,
          filePath: overlay.lastValidDoc.filePath,
          values: overlay.lastValidDoc.values,
          presets: overlay.lastValidDoc.presets,
          savedValues: overlay.lastValidDoc.savedValues,
          error: parsed.error,
        };
      }
      return {
        resolvedId: located.resolvedId,
        dir: located.dir,
        readOnly,
        filePath: file.filePath,
        values: [],
        presets: [],
        savedValues: {},
        error: parsed.error,
      };
    }

    const savedValues = extractSavedValues(parsed.doc.values);
    const nextCache = {
      filePath: file.filePath,
      values: parsed.doc.values,
      presets: parsed.presets,
      savedValues,
    };
    if (overlay) {
      overlay.lastValidDoc = nextCache;
    }
    return {
      resolvedId: located.resolvedId,
      dir: located.dir,
      readOnly,
      ...nextCache,
    };
  }

  private buildState(
    loaded: Awaited<ReturnType<GameTuningStore['loadResolved']>>,
    overlay?: DraftOverlay,
  ): GameTuningState {
    if (!loaded.values.length) {
      return emptyGameTuningState(loaded.resolvedId, loaded.readOnly, loaded.error);
    }

    const liveValues: Record<string, GameTuningScalar> = { ...loaded.savedValues };
    if (overlay && Object.keys(overlay.draftPatch).length > 0) {
      const { applied } = normalizeTuningPatch(loaded.values, overlay.draftPatch);
      Object.assign(liveValues, applied);
    }
    const presets = overlay?.presets?.length ? overlay.presets : loaded.presets;
    const diffs = computeTuningDiffs(loaded.values, loaded.savedValues, liveValues);

    return {
      gameId: loaded.resolvedId,
      ...(this.storage ? { shelfRevision: this.storage.revision() } : {}),
      available: true,
      readOnly: loaded.readOnly,
      filePath: loaded.filePath,
      schemaVersion: GAME_TUNING_SCHEMA_VERSION,
      values: loaded.values,
      presets,
      savedValues: loaded.savedValues,
      liveValues,
      activePreset: overlay?.activePreset ?? null,
      dirtyCount: diffs.length,
      revision: overlay?.revision ?? 0,
      lastSource: overlay?.lastSource ?? 'saved',
      focusIds: overlay?.focusIds ?? [],
      ...(overlay?.note ? { note: overlay.note } : {}),
      updatedAt: overlay?.updatedAt ?? Date.now(),
      ...(loaded.error ? { error: loaded.error } : {}),
    };
  }

  private ensureOverlay(loaded: Awaited<ReturnType<GameTuningStore['loadResolved']>>): DraftOverlay {
    let overlay = this.drafts.get(loaded.resolvedId);
    if (!overlay) {
      overlay = {
        draftPatch: {},
        activePreset: null,
        revision: 0,
        lastSource: 'saved',
        focusIds: [],
        updatedAt: Date.now(),
        lastValidDoc: {
          filePath: loaded.filePath ?? GAME_TUNING_PRIMARY_PATH,
          values: loaded.values,
          presets: loaded.presets,
          savedValues: loaded.savedValues,
        },
      };
      this.drafts.set(loaded.resolvedId, overlay);
    }
    return overlay;
  }

  private async enqueueForGame<T>(gameId: string, fn: (resolvedId: string) => Promise<T>): Promise<T> {
    const located = await this.locator.locate(gameId, false);
    return this.enqueueWrite(located.resolvedId, () => fn(located.resolvedId));
  }

  async get(gameId: string): Promise<GameTuningState> {
    const loaded = await this.loadResolved(gameId);
    const overlay = this.drafts.get(loaded.resolvedId);
    return this.buildState(loaded, overlay);
  }

  async applyDraft(gameId: string, input: GameTuningApplyDraftInput): Promise<{
    state: GameTuningState;
    applied: GameTuningPatch;
    previousValues: Record<string, GameTuningScalar>;
    rejected: string[];
    focusIds: string[];
  }> {
    if (!isPlainObject(input)) {
      throw new GameTuningError('Draft tuning payload must be a JSON object.', 400, 'GAME_TUNING_INVALID_INPUT');
    }
    return this.enqueueForGame(gameId, async resolvedId => {
      const loaded = await this.loadResolved(resolvedId);
      if (!loaded.values.length) {
        throw new GameTuningError(
          loaded.error || 'This game does not define a tuning.json parameter file yet.',
          404,
          'GAME_TUNING_NOT_CONFIGURED',
        );
      }
      const overlay = this.ensureOverlay(loaded);
      const prevState = this.buildState(loaded, overlay);
      const { applied, rejected } = normalizeTuningPatch(loaded.values, input.patch);

      const previousValues: Record<string, GameTuningScalar> = {};
      const changedIds: string[] = [];
      for (const [k, v] of Object.entries(applied)) {
        const before = Object.hasOwn(prevState.liveValues, k) ? prevState.liveValues[k] : loaded.savedValues[k];
        if (before !== undefined) previousValues[k] = before;
        if (valuesEqual(v, loaded.savedValues[k])) {
          delete overlay.draftPatch[k];
        } else {
          overlay.draftPatch[k] = v;
        }
        if (!valuesEqual(before, v)) changedIds.push(k);
      }

      const validIds = new Set(loaded.values.map(item => item.id));
      const explicitFocus = Array.isArray(input.focusIds)
        ? input.focusIds.filter((id): id is string => typeof id === 'string' && validIds.has(id))
        : [];
      const focusIds = explicitFocus.length > 0
        ? explicitFocus.slice(0, 8)
        : changedIds.length > 0
          ? changedIds.slice(0, 8)
          : Object.keys(applied).slice(0, 8);

      const nextPreset = normalizeActivePreset(input.activePreset);
      overlay.activePreset = nextPreset !== undefined ? nextPreset : null;
      overlay.lastSource = normalizeSource(input.source, 'user');
      overlay.focusIds = focusIds;
      overlay.note = typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 240) : undefined;
      overlay.revision += 1;
      overlay.updatedAt = Date.now();

      return {
        state: this.buildState(loaded, overlay),
        applied,
        previousValues,
        rejected,
        focusIds,
      };
    });
  }

  async proposePresets(gameId: string, input: GameTuningProposePresetsInput): Promise<{
    state: GameTuningState;
    presets: GameTuningPreset[];
    applied?: GameTuningPatch;
    previousValues?: Record<string, GameTuningScalar>;
    focusIds: string[];
  }> {
    if (!isPlainObject(input)) {
      throw new GameTuningError('Preset tuning payload must be a JSON object.', 400, 'GAME_TUNING_INVALID_INPUT');
    }
    return this.enqueueForGame(gameId, async resolvedId => {
      const loaded = await this.loadResolved(resolvedId);
      if (!loaded.values.length) {
        throw new GameTuningError(
          loaded.error || 'This game does not define a tuning.json parameter file yet.',
          404,
          'GAME_TUNING_NOT_CONFIGURED',
        );
      }
      const presets = normalizeTuningPresets(loaded.values, input.presets);
      if (presets.length === 0) {
        throw new GameTuningError('At least one valid preset with matching parameter ids is required.', 400, 'GAME_TUNING_INVALID_PRESETS');
      }

      const overlay = this.ensureOverlay(loaded);
      const prevState = this.buildState(loaded, overlay);
      overlay.presets = presets;

      let applied: GameTuningPatch | undefined;
      let previousValues: Record<string, GameTuningScalar> | undefined;
      const presetToApply = typeof input.applyPresetId === 'string'
        ? presets.find(p => p.id === input.applyPresetId)
        : undefined;

      if (presetToApply) {
        applied = { ...presetToApply.values };
        previousValues = {};
        for (const [k, v] of Object.entries(presetToApply.values)) {
          const before = Object.hasOwn(prevState.liveValues, k) ? prevState.liveValues[k] : loaded.savedValues[k];
          if (before !== undefined) previousValues[k] = before;
          if (valuesEqual(v, loaded.savedValues[k])) {
            delete overlay.draftPatch[k];
          } else {
            overlay.draftPatch[k] = v;
          }
        }
        overlay.activePreset = presetToApply.id;
      }

      const validIds = new Set(loaded.values.map(item => item.id));
      const explicitFocus = Array.isArray(input.focusIds)
        ? input.focusIds.filter((id): id is string => typeof id === 'string' && validIds.has(id))
        : [];
      const inferredFocus = new Set<string>();
      for (const preset of presets) {
        for (const key of Object.keys(preset.values)) inferredFocus.add(key);
      }
      const focusIds = explicitFocus.length > 0 ? explicitFocus.slice(0, 8) : [...inferredFocus].slice(0, 6);

      overlay.lastSource = 'agent';
      overlay.focusIds = focusIds;
      overlay.note = typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 240) : undefined;
      overlay.revision += 1;
      overlay.updatedAt = Date.now();

      return {
        state: this.buildState(loaded, overlay),
        presets,
        ...(applied ? { applied } : {}),
        ...(previousValues ? { previousValues } : {}),
        focusIds,
      };
    });
  }

  async resetDraft(gameId: string): Promise<GameTuningState> {
    return this.enqueueForGame(gameId, async resolvedId => {
      const loaded = await this.loadResolved(resolvedId);
      if (!loaded.values.length) {
        return emptyGameTuningState(loaded.resolvedId, loaded.readOnly, loaded.error);
      }
      const overlay = this.ensureOverlay(loaded);
      overlay.draftPatch = {};
      overlay.presets = undefined;
      overlay.activePreset = null;
      overlay.lastSource = 'saved';
      overlay.note = undefined;
      overlay.revision += 1;
      overlay.updatedAt = Date.now();
      return this.buildState(loaded, overlay);
    });
  }

  async commit(gameId: string, input: GameTuningCommitInput = {}): Promise<{
    state: GameTuningState;
    applied: GameTuningPatch;
    previousValues: Record<string, GameTuningScalar>;
  }> {
    if (!isPlainObject(input)) {
      throw new GameTuningError('Commit tuning payload must be a JSON object.', 400, 'GAME_TUNING_INVALID_INPUT');
    }
    return this.enqueueForGame(gameId, async resolvedId => {
      const loaded = await this.loadResolved(resolvedId);
      if (loaded.readOnly) {
        throw new GameTuningError('Built-in templates are read-only; remix the game first to save tuning.json.', 403, 'GAME_TUNING_READ_ONLY');
      }
      if (loaded.error) {
        throw new GameTuningError(
          `Cannot save tuning.json while the file on disk has syntax/schema errors: ${loaded.error}`,
          409,
          'GAME_TUNING_PARSE_ERROR',
        );
      }
      if (!loaded.values.length) {
        throw new GameTuningError(
          loaded.error || 'This game does not define a tuning.json parameter file yet.',
          404,
          'GAME_TUNING_NOT_CONFIGURED',
        );
      }

      const overlay = this.ensureOverlay(loaded);
      const beforeSaved = { ...loaded.savedValues };
      const { applied: draftApplied } = normalizeTuningPatch(loaded.values, overlay.draftPatch);
      const mergedValues: Record<string, GameTuningScalar> = { ...loaded.savedValues, ...draftApplied };
      let applied: GameTuningPatch = {};
      if (input.patch !== undefined) {
        const normalized = normalizeTuningPatch(loaded.values, input.patch);
        applied = normalized.applied;
        Object.assign(mergedValues, normalized.applied);
      } else {
        for (const param of loaded.values) {
          const val = mergedValues[param.id];
          if (val !== undefined && !valuesEqual(val, beforeSaved[param.id])) {
            applied[param.id] = val;
          }
        }
      }

      const presetsToPersist = input.savePresets === false
        ? loaded.presets
        : (overlay.presets?.length ? overlay.presets : loaded.presets);

      const serialized = serializeTuningDocument(loaded.values, mergedValues, presetsToPersist);
      if (Buffer.byteLength(serialized, 'utf8') > GAME_TUNING_MAX_BYTES) {
        throw new GameTuningError(`Serialized tuning.json exceeds ${GAME_TUNING_MAX_BYTES} byte limit`, 400, 'GAME_TUNING_TOO_LARGE');
      }

      const targetRel = loaded.filePath ?? GAME_TUNING_PRIMARY_PATH;
      if (this.storage) {
        await this.storage.write(targetRel, serialized, typeof input.expectedRevision === 'string' ? input.expectedRevision : undefined);
      } else {
        const targetAbs = await resolveSafeTuningPath(loaded.dir, targetRel, true);
        await mkdir(path.dirname(targetAbs), { recursive: true });
        const tmpPath = `${targetAbs}.${randomUUID()}.tmp`;
        try {
          await writeFile(tmpPath, serialized, 'utf8');
          await rename(tmpPath, targetAbs);
        } catch (error) {
          await unlink(tmpPath).catch(() => {});
          throw error;
        }
      }

      if (loaded.values.some(param => mergedValues[param.id] !== undefined && !valuesEqual(mergedValues[param.id], beforeSaved[param.id]))) {
        await this.locator.touch?.(loaded.resolvedId);
      }

      const refreshed = await this.loadResolved(loaded.resolvedId);
      const matchedPreset = overlay.activePreset
        ? refreshed.presets.find(p =>
            p.id === overlay.activePreset
            && Object.entries(p.values).every(([k, v]) => valuesEqual(refreshed.savedValues[k], v)),
          )
        : undefined;
      overlay.draftPatch = {};
      overlay.presets = undefined;
      overlay.activePreset = matchedPreset ? matchedPreset.id : null;
      overlay.lastSource = 'saved';
      overlay.note = typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 240) : undefined;
      overlay.revision += 1;
      overlay.updatedAt = Date.now();

      return {
        state: this.buildState(refreshed, overlay),
        applied,
        previousValues: beforeSaved,
      };
    });
  }

  async toolAction(args: {
    id: string;
    expectedRevision?: string;
    action: 'get' | 'apply_draft' | 'propose_presets' | 'commit' | 'reset';
    patch?: Record<string, unknown>;
    focusIds?: unknown;
    presets?: unknown;
    presetId?: string;
    note?: string;
  }): Promise<GameTuningToolResult> {
    const gameId = typeof args.id === 'string' ? args.id.trim() : '';
    if (!gameId) throw new GameTuningError('Game id is required', 400, 'GAME_TUNING_ID_REQUIRED');

    switch (args.action) {
      case 'get': {
        const state = await this.get(gameId);
        return { action: 'get', gameId: state.gameId, state };
      }
      case 'apply_draft': {
        let patch = args.patch;
        let activePreset: string | null | undefined;
        if (args.presetId && (!patch || Object.keys(patch).length === 0)) {
          const current = await this.get(gameId);
          const preset = current.presets.find(item => item.id === args.presetId);
          if (!preset) {
            throw new GameTuningError(`Unknown tuning preset: ${args.presetId}`, 400, 'GAME_TUNING_PRESET_NOT_FOUND');
          }
          patch = preset.values;
          activePreset = preset.id;
        }
        const res = await this.applyDraft(gameId, {
          patch,
          focusIds: args.focusIds,
          activePreset,
          source: activePreset ? 'preset' : 'agent',
          note: args.note,
        });
        return {
          action: 'apply_draft',
          gameId: res.state.gameId,
          state: res.state,
          applied: res.applied,
          previousValues: res.previousValues,
          ...(res.rejected.length ? { rejected: res.rejected } : {}),
          focusIds: res.focusIds,
          ...(args.note ? { note: args.note } : {}),
        };
      }
      case 'propose_presets': {
        const res = await this.proposePresets(gameId, {
          presets: args.presets,
          applyPresetId: args.presetId,
          focusIds: args.focusIds,
          note: args.note,
        });
        return {
          action: 'propose_presets',
          gameId: res.state.gameId,
          state: res.state,
          ...(res.applied ? { applied: res.applied } : {}),
          ...(res.previousValues ? { previousValues: res.previousValues } : {}),
          focusIds: res.focusIds,
          ...(args.note ? { note: args.note } : {}),
        };
      }
      case 'commit': {
        const res = await this.commit(gameId, { patch: args.patch, note: args.note, expectedRevision: args.expectedRevision });
        return {
          action: 'commit',
          gameId: res.state.gameId,
          state: res.state,
          applied: res.applied,
          previousValues: res.previousValues,
          focusIds: Object.keys(res.applied).slice(0, 8),
          ...(args.note ? { note: args.note } : {}),
        };
      }
      case 'reset': {
        const state = await this.resetDraft(gameId);
        return { action: 'reset', gameId: state.gameId, state };
      }
      default:
        throw new GameTuningError(`Unsupported tuning action: ${String(args.action)}`, 400, 'GAME_TUNING_UNKNOWN_ACTION');
    }
  }
}

const stores = new WeakMap<GameTuningLocator, GameTuningStore>();

export function gameTuningStoreFor(locator: GameTuningLocator): GameTuningStore {
  let store = stores.get(locator);
  if (!store) {
    store = new GameTuningStore(locator);
    stores.set(locator, store);
  }
  return store;
}
