import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch, subscribePrivateStorageInvalidation } from '../swrCache';
// Prebuilt looks and tunable numbers for game templates.
// A template declares them in its card (`remix` in templates/games/<id>/game.json) and ships the looks
// inside its own bundle under skins/<id>/, so a remix copy carries every look with it. The player swaps
// the look, drags numbers and drops in a hero picture before any Agent runs.
// Trial choices can change immediately. The remix request persists confirmed choices in the game files.
import { useSyncExternalStore } from 'react';
import { subscribeAccountChanged } from '../../gameHostBoundary/account';
import { gameResourceUrl } from '../../gameHostBoundary/api';
import { readStorage, storageLifetime, subscribeStorage, writeStorage, type Area } from '../../gameHostBoundary/storage';
import type { GameCard, GameCustomization, GameRemixSpec, HeroAiSubject, HeroAiView } from '../../../../shared/game-contract';
import { hasUnsavedRemixChanges, reconcileRemixReopen, remixEditRevision, remixScope, resetRemixSaveQueues } from './remixSaveQueue';
export { remixSaveAttempt, getCopySyncedVersion, useCopySyncedVersion, persistAgentHero, persistGameCopy, flushPendingRemixSaves, hasPendingRemixSaves, remixEditRevision, resolveRemixOutputRevision } from './remixSaveQueue';

export type GameSkin = GameRemixSpec['skins'][number];
export type GameParam = GameRemixSpec['params'][number];
export type GameSkinTemplate = GameRemixSpec & { id: string; templatePublicationId?: string; orientation?: GameCard['orientation'] };
/** `hero` replaces the template's hero picture: a file in the game's bundle, or a small data URL the player uploaded. */
export type GameSkinSelection = { skinId: string; params: Record<string, number>; hero?: string };
/** Standalone editor state for a recently created copy. */
export type GameCopyRecord = GameSkinSelection & {
  templateId: string; createdAt: number;
  /** Named overrides saved independently of a drawn theme, valid for this copy and skin only. */
  images?: Record<string, string>;
  /** The Agent redrew the hero inside the copy's own files: a drawn theme's hero must not cover it. Cleared by picking another theme. */
  agentHero?: boolean;
};
/**
 * `chatId`: the conversation that holds the request, once one has seen it; only that one settles the edit.
 * `draw`: the Agent draws a theme or hero and saves it to the copy's remix settings itself.
 */
export type GameAgentEdit = { prompt: string; kind: 'swap' | 'gameplay' | 'draw'; startedAt: number; finishedAt?: number; chatId?: string };
/** What a remix-aware game reports to the Studio (`postMessage` with `type: 'og-state'`). */
export type GameRemixEvent = { event: string; mode?: string; level?: number; score?: number; goal?: number; timeLeft?: number };
export type ThemeAiPart = NonNullable<GameRemixSpec['themeAi']>['parts'][number];
/**
 * A theme the player had drawn with AI. Its pictures are small data URLs swapped into the running game by name
 * (`og-asset`), on top of the original look's files. Kept in this browser until the service stores theme files
 * in the copy's bundle (see GameRemixOptions.skinId).
 */
export type AiTheme = {
  /** Relative saved paths are playable only within this copy. */
  copyId?: string;
  id: string;
  templateId: string;
  /** The first words of the description, shown under the thumbnail. */
  name: string;
  prompt: string;
  /** Picture name in the game's bundle → data URL. */
  assets: Record<string, string>;
  /** A frame of the game playing this theme (`thumbFrom: 'game'`), or until one is taken, the pictures laid out like one. */
  thumb?: string;
  thumbFrom?: 'game' | 'pictures';
  createdAt: number;
};
/** How a look appears in the panel, whether the template ships it or the player had it drawn. */
export type RemixLook = { id: string; name: string; thumbUrl: string | null; hero?: string; images?: Record<string, string>; ai?: AiTheme };

export const ORIGINAL_SKIN_ID = 'original';

const safeId = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const safePath = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_./-]*$/.test(value) && !value.includes('..');
const heroViews: HeroAiView[] = ['side', 'top-down', 'rear', 'front'];
const heroSubjects: HeroAiSubject[] = ['character', 'vehicle', 'object'];
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Keeps only well-formed looks and numbers from a card; a card without them yields null. */
export function readRemixSpec(card: Pick<GameCard, 'id' | 'orientation' | 'remix' | 'templatePublicationId'> | null | undefined): GameSkinTemplate | null {
  const spec = card?.remix;
  if (!card || !spec || typeof spec !== 'object') return null;
  const skins = (Array.isArray(spec.skins) ? spec.skins : []).filter(skin => skin && safeId.test(skin.id) && typeof skin.name === 'string' && safePath(skin.thumb))
    .map(skin => ({
      id: skin.id, name: skin.name, thumb: skin.thumb,
      ...(safePath(skin.hero) ? { hero: skin.hero } : {}),
      heroes: (Array.isArray(skin.heroes) ? skin.heroes : []).filter(hero => hero && safeId.test(hero.id) && typeof hero.name === 'string' && safePath(hero.src)),
    }));
  const params = (Array.isArray(spec.params) ? spec.params : []).filter(param => param && safeId.test(param.id) && typeof param.label === 'string'
    && finite(param.min) && finite(param.max) && param.max > param.min && finite(param.step) && param.step > 0 && finite(param.default));
  const heroAsset = typeof spec.heroAsset === 'string' && safeId.test(spec.heroAsset) ? spec.heroAsset : undefined;
  const heroNoun = heroAsset && typeof spec.heroNoun === 'string' && /^[a-z][a-z -]{0,31}$/.test(spec.heroNoun) ? spec.heroNoun : undefined;
  const themeParts: ThemeAiPart[] = (spec.themeAi?.enabled && Array.isArray(spec.themeAi.parts) ? spec.themeAi.parts : [])
    .filter(part => part && safeId.test(part.asset) && ['scene', 'sky', 'hero', 'prop'].includes(part.role))
    .map(part => ({
      asset: part.asset, role: part.role,
      ...(safePath(part.file) ? { file: part.file } : {}),
      ...(finite(part.width) && part.width > 0 && part.width <= 4096 ? { width: Math.round(part.width) } : {}),
      ...(finite(part.height) && part.height > 0 && part.height <= 4096 ? { height: Math.round(part.height) } : {}),
      ...(typeof part.transparent === 'boolean' ? { transparent: part.transparent } : {}),
      ...(finite(part.clearTop) && part.clearTop > 0 && part.clearTop < 0.5 ? { clearTop: part.clearTop } : {}),
      ...(typeof part.describe === 'string' && part.describe.trim() ? { describe: part.describe.trim().slice(0, 400) } : {}),
      ...(heroViews.includes(part.view as HeroAiView) ? { view: part.view } : {}),
      ...(heroSubjects.includes(part.subject as HeroAiSubject) ? { subject: part.subject } : {}),
      ...(part.fit === 'cover' || part.fit === 'contain' ? { fit: part.fit } : {}),
    }))
    // The hero picture is seen and shaped as the hero drawing says, unless the part says otherwise.
    .map(part => (part.role !== 'hero' ? part : {
      ...part,
      ...(!part.view && heroViews.includes(spec.heroAi?.view as HeroAiView) ? { view: spec.heroAi!.view } : {}),
      ...(!part.subject && heroSubjects.includes(spec.heroAi?.subject as HeroAiSubject) ? { subject: spec.heroAi!.subject } : {}),
      // Without its own description the hero is named the way the panel names it (heroNoun, e.g. "rocket").
      ...(!part.describe && heroNoun ? { describe: `The player's ${heroNoun}` } : {}),
    }));
  if (skins.length < 2 && params.length === 0 && !heroAsset && themeParts.length === 0) return null;
  return {
    id: card.id,
    ...(card.templatePublicationId ? { templatePublicationId: card.templatePublicationId } : {}),
    orientation: card.orientation,
    skins: skins.length ? skins : [{ id: ORIGINAL_SKIN_ID, name: 'Original version', thumb: 'cover.webp' }],
    params,
    ...(heroAsset ? { heroAsset } : {}),
    ...(heroNoun ? { heroNoun } : {}),
    ...(heroAsset && spec.heroAi?.enabled ? { heroAi: {
      enabled: true,
      ...(heroViews.includes(spec.heroAi.view as HeroAiView) ? { view: spec.heroAi.view } : {}),
      ...(heroSubjects.includes(spec.heroAi.subject as HeroAiSubject) ? { subject: spec.heroAi.subject } : {}),
    } } : {}),
    ...(themeParts.length ? { themeAi: { enabled: true, parts: themeParts } } : {}),
  };
}

export function defaultSelection(template: GameSkinTemplate): GameSkinSelection {
  return { skinId: template.skins[0]?.id ?? ORIGINAL_SKIN_ID, params: {} };
}

export function paramValue(param: GameParam, selection: GameSkinSelection | null | undefined): number {
  const value = selection?.params[param.id];
  return finite(value) ? Math.min(param.max, Math.max(param.min, value)) : param.default;
}

export const AI_THEME_PREFIX = 'ai-';
export const isAiThemeId = (skinId: string | undefined): skinId is string => Boolean(skinId?.startsWith(AI_THEME_PREFIX));

/**
 * The look whose own files the game loads. A drawn theme plays on the original look's files with its pictures
 * swapped in live, so moving between the original and drawn themes never restarts the round.
 */
export function baseSkinId(template: GameSkinTemplate, skinId: string | undefined): string {
  const first = template.skins[0]?.id ?? ORIGINAL_SKIN_ID;
  if (!skinId || isAiThemeId(skinId)) return first;
  return template.skins.some(skin => skin.id === skinId) ? skinId : first;
}

/** The look a selection plays: a template look, or a theme the player had drawn (falls back to the original). */
export function lookFor(template: GameSkinTemplate, skinId: string | undefined, themes: Record<string, AiTheme> = state.aiThemes, copyId?: string): RemixLook {
  const ai = isAiThemeId(skinId) ? (copyId ? themes[copyThemeKey(copyId, skinId)] : undefined) ?? themes[skinId] : undefined;
  if (ai && ai.templateId === template.id) {
    const heroAsset = template.heroAsset;
    return { id: ai.id, name: ai.name, thumbUrl: ai.thumb ?? null, ...(heroAsset && ai.assets[heroAsset] ? { hero: ai.assets[heroAsset] } : {}), ai };
  }
  const skin = template.skins.find(item => item.id === skinId) ?? template.skins[0];
  const copy = copyId ? state.copies[copyId] : undefined;
  return { ...(copy?.skinId === skinId && copy?.images ? { images: copy.images } : {}), id: skin?.id ?? ORIGINAL_SKIN_ID, name: skin?.name ?? 'Original version', thumbUrl: skin ? gamePlayFileUrl(template.id, skin.thumb, template.templatePublicationId) : null, ...(skin?.hero ? { hero: skin.hero } : {}) };
}

const copyThemeKey = (id: string, skin: string) => id + '/' + skin;

/** Drawn themes for one template, newest first. */
export function aiThemesFor(templateId: string, themes: Record<string, AiTheme> = state.aiThemes, copyId?: string): AiTheme[] {
  const visible = Object.values(themes).filter(theme => theme.templateId === templateId && (!theme.copyId || theme.copyId === copyId));
  const unique = new Map(visible.map(theme => [theme.id, theme]));
  return [...unique.values()].sort((a, b) => b.createdAt - a.createdAt);
}

/** Only the numbers that differ from the template defaults; this is what travels to `gameApi.remix`. */
export function changedParams(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const param of template.params) {
    const value = paramValue(param, selection);
    if (value !== param.default) out[param.id] = value;
  }
  return out;
}

/** Every number with its current value, for a live `og-tune` message. */
export function allParams(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): Record<string, number> {
  return Object.fromEntries(template.params.map(param => [param.id, paramValue(param, selection)]));
}

export function isOriginalSelection(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): boolean {
  const skinId = selection?.skinId ?? template.skins[0]?.id;
  return skinId === template.skins[0]?.id && !selection?.hero && Object.keys(changedParams(template, selection)).length === 0;
}

export function formatParamValue(param: GameParam, value: number): string {
  const digits = Math.max(0, (String(param.step).split('.')[1] ?? '').length);
  const shown = value.toFixed(digits);
  return param.unit === '×' ? `×${shown}` : param.unit ? `${shown} ${param.unit}` : shown;
}

/** The look and numbers as the query a remix-aware game reads on load (`skin=sea&time=120`). */
export function playQuery(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): string {
  const query = new URLSearchParams();
  const skinId = selection?.skinId;
  if (skinId && skinId !== template.skins[0]?.id && template.skins.some(skin => skin.id === skinId)) query.set('skin', skinId);
  for (const [id, value] of Object.entries(changedParams(template, selection))) query.set(id, String(value));
  return query.toString();
}

/** A file inside a game's playable bundle. Asking for it makes the service fetch the bundle if needed. */
export function gamePlayFileUrl(gameId: string, file: string, publication?: string) {
  const base = `/motion-api/games/${encodeURIComponent(gameId)}/play/`;
  const version = publication ? `.publication/${encodeURIComponent(publication)}/` : '';
  return gameResourceUrl(base + version + file.split('/').map(encodeURIComponent).join('/'));
}

/** True for a hero picture kept in the game's bundle rather than uploaded by the player. */
export const isBundleHero = (hero: string | undefined): hero is string => Boolean(hero) && !hero!.startsWith('data:') && safePath(hero);

/** Where the Studio shows a hero picture from: the bundle file, or the uploaded data URL itself. */
export const heroPreviewUrl = (gameId: string, hero: string, publication?: string) => (isBundleHero(hero) ? gamePlayFileUrl(gameId, hero, publication) : hero);

/** Shrinks a picked image to a small PNG data URL that fits a postMessage and browser storage. */
export async function heroDataUrl(file: Blob, maxSide = 256): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/png');
}

// ---- what the player picked, the copies made from it, and Agent edits (browser-side until the service stores them) -----

type RemixState = {
  selections: Record<string, GameSkinSelection>;
  copies: Record<string, GameCopyRecord>;
  agentEdits: Record<string, GameAgentEdit>;
  /** Template whose "make it mine" click is waiting for sign-in. */
  pendingMakeMine: string | null;
  /** The request for the new copy's Agent that waits with that click (AI drawing asked from the trial). */
  pendingFirstPrompt?: string | null;
  /** Heroes the player uploaded or had drawn, per template, so they stay among the options. */
  heroLibrary: Record<string, Array<{ id: string; src: string; kind: 'upload' | 'ai' }>>;
  /** Themes the player had drawn, kept in local storage so a copy made with one still has it after a reload. */
  aiThemes: Record<string, AiTheme>;
  /** In-memory signal bumped when the player clicks a tile's "1-click reskin" button to reopen the panel. */
  panelOpenRequest: { gameId: string; publicationId?: string } | null;
};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const SESSION_KEY = 'og.remix-flow.session.v3';
const COPIES_KEY = 'og.remix-flow.copies.v2';
const AI_THEMES_KEY = 'og.remix-flow.ai-themes.v1';
/** Drawn themes kept per template; themes a copy or the current pick uses are always kept on top of these. */
const AI_THEMES_PER_TEMPLATE = 6;
let activeScope = remixScope();
const scopedKey = (key: string) => activeScope ? key + ':' + activeScope : key;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const strings = (value: unknown) => isRecord(value) && Object.values(value).every(item => typeof item === 'string');
const isSelection = (item: unknown): item is GameSkinSelection =>
  isRecord(item) && typeof item.skinId === 'string' && isRecord(item.params) && Object.values(item.params).every(finite)
  && (item.hero === undefined || typeof item.hero === 'string');
const isCopy = (item: unknown): item is GameCopyRecord =>
  isRecord(item) && typeof item.templateId === 'string' && finite(item.createdAt)
  && (item.images === undefined || strings(item.images))
  && (item.agentHero === undefined || typeof item.agentHero === 'boolean') && isSelection(item);
const isTheme = (item: unknown): item is AiTheme =>
  isRecord(item) && typeof item.templateId === 'string' && typeof item.id === 'string'
  && typeof item.name === 'string' && typeof item.prompt === 'string' && strings(item.assets) && finite(item.createdAt)
  && (item.copyId === undefined || typeof item.copyId === 'string')
  && (item.thumb === undefined || typeof item.thumb === 'string')
  && (item.thumbFrom === undefined || item.thumbFrom === 'game' || item.thumbFrom === 'pictures');
const isEdit = (item: unknown): item is GameAgentEdit =>
  isRecord(item) && typeof item.prompt === 'string' && finite(item.startedAt)
  && (item.kind === 'swap' || item.kind === 'gameplay' || item.kind === 'draw')
  && (item.finishedAt === undefined || finite(item.finishedAt))
  && (item.chatId === undefined || typeof item.chatId === 'string');

function readRecord(area: Area, key: string): Record<string, unknown> {
  try {
    const raw = readStorage(area, scopedKey(key));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return isRecord(parsed) ? parsed : {};
  } catch {
    // fail-open: inaccessible or corrupt storage should start with empty remix data.
    return {};
  }
}

function validEntries<T>(data: unknown, valid: (item: unknown) => item is T): Record<string, T> {
  if (!isRecord(data)) return {};
  return Object.fromEntries(Object.entries(data).filter((pair): pair is [string, T] => valid(pair[1])));
}

const readThemes = () => validEntries(readRecord('local', AI_THEMES_KEY), isTheme);
const readCopies = () => validEntries(readRecord('local', COPIES_KEY), isCopy);
function readSession() {
  const session = readRecord('session', SESSION_KEY);
  const heroLibrary: RemixState['heroLibrary'] = {};
  if (isRecord(session.heroLibrary)) {
    for (const [id, heroes] of Object.entries(session.heroLibrary)) {
      if (!Array.isArray(heroes)) continue;
      const valid = heroes.filter(hero => isRecord(hero) && typeof hero.id === 'string' && typeof hero.src === 'string'
        && (hero.kind === 'upload' || hero.kind === 'ai'));
      if (valid.length) heroLibrary[id] = valid;
    }
  }
  return {
    selections: validEntries(session.selections, isSelection),
    agentEdits: validEntries(session.agentEdits, isEdit),
    pendingMakeMine: typeof session.pendingMakeMine === 'string' ? session.pendingMakeMine : null,
    pendingFirstPrompt: typeof session.pendingFirstPrompt === 'string' ? session.pendingFirstPrompt : null,
    heroLibrary,
  };
}
const write = (area: Area, key: string, value: unknown) => {
  try { writeStorage(area, scopedKey(key), JSON.stringify(value)); } catch { /* private mode or full storage: state stays in memory */ }
};
const emptySession = (): Omit<RemixState, 'copies' | 'aiThemes' | 'panelOpenRequest'> => ({ selections: {}, agentEdits: {}, pendingMakeMine: null, heroLibrary: {} });
const initialState = (): RemixState => {
  const session = typeof window === 'undefined'
    ? emptySession()
    : readSession();
  const copies = typeof window === 'undefined' ? {} : readCopies();
  const aiThemes = typeof window === 'undefined' ? {} : readThemes();
  return { ...session, copies, aiThemes, panelOpenRequest: null };
};
let state: RemixState = initialState();
/**
 * The themes this page knows plus any another tab stored since, so writing never drops another tab's theme
 * (the themes are stored as one entry).
 */
function withStoredThemes(): Record<string, AiTheme> {
  if (typeof window === 'undefined') return state.aiThemes;
  return { ...readThemes(), ...state.aiThemes };
}
// Another tab drew or captured a theme: show it here too.
function observeRemix(lifetime?: AbortSignal) {
  const offLocal = subscribeStorage('local', event => {
    if (lifetime && event.key === scopedKey(COPIES_KEY)) {
      state = { ...state, copies: readCopies() };
      emit();
    }
    if (event.key !== scopedKey(AI_THEMES_KEY)) return;
    // What is stored now is the truth: a theme another tab evicted leaves here too, except one just drawn here
    // that only lives for this visit.
    const stored = readThemes();
    const kept = keepThemeInMemory && state.aiThemes[keepThemeInMemory] && !stored[keepThemeInMemory] ? { [keepThemeInMemory]: state.aiThemes[keepThemeInMemory] } : {};
    const copies = Object.fromEntries(Object.entries(state.aiThemes).filter(([, theme]) => theme.copyId));
    state = { ...state, aiThemes: { ...stored, ...kept, ...copies } };
    emit();
  });
  const offAccount = subscribeAccountChanged(() => { refreshScope(); emit(); });
  if (!lifetime) return;
  const offSession = subscribeStorage('session', event => {
    if (event.key !== scopedKey(SESSION_KEY)) return;
    const session = readSession();
    const intent = state.pendingMakeMine;
    const selection = intent && state.selections[intent];
    state = { ...state, ...session, ...(intent && selection ? {
      pendingMakeMine: intent, pendingFirstPrompt: state.pendingFirstPrompt,
      selections: { ...session.selections, [intent]: selection },
    } : {}) };
    emit();
  });
  lifetime.addEventListener('abort', () => {
    offSession();
    offLocal();
    offAccount();
    hydrated.clear();
    resetRemixSaveQueues();
    state = { ...emptySession(), copies: {}, aiThemes: {}, panelOpenRequest: null };
    keepThemeInMemory = null;
  }, { once: true });
}
/** Local storage holds a few megabytes: when the themes do not fit, the oldest unused ones are left out of it. Returns the ids kept. */
function writeThemes(themes: Record<string, AiTheme>): Set<string> {
  const inUse = new Set([...Object.values(state.copies).map(copy => copy.skinId), ...Object.values(state.selections).map(pick => pick.skinId)]);
  let kept = Object.values(themes).filter(theme => !theme.copyId).sort((a, b) => b.createdAt - a.createdAt);
  for (;;) {
    try {
      writeStorage('local', scopedKey(AI_THEMES_KEY), JSON.stringify(Object.fromEntries(kept.map(theme => [theme.id, theme]))));
      return new Set(kept.map(theme => theme.id));
    } catch {
      const drop = [...kept].reverse().find(theme => !inUse.has(theme.id));
      if (!drop) return new Set();
      kept = kept.filter(theme => theme !== drop);
    }
  }
}
const setState = (next: RemixState) => {
  if (!isCurrentPrivateStorageEpoch(getPrivateStorageEpoch()) || activeScope !== remixScope()) return;
  const themesChanged = next.aiThemes !== state.aiThemes;
  state = next;
  if (typeof window !== 'undefined') {
    const { copies, aiThemes, panelOpenRequest: _panelOpenRequest, ...session } = next;
    write('session', SESSION_KEY, session);
    write('local', COPIES_KEY, copies);
    // Pictures are large: written only when the themes themselves changed. Themes left out of storage for room
    // leave the list too, so none can be picked that a reload would lose (except one just drawn, which stays for
    // this visit while the player is told it is not kept).
    if (themesChanged) {
      writeThemes(aiThemes);
      const stored = readThemes();
      const evicted = Object.keys(aiThemes).filter(id => !aiThemes[id].copyId && id !== keepThemeInMemory && !stored[id]);
      if (evicted.length) state = { ...state, aiThemes: Object.fromEntries(Object.entries(aiThemes).filter(([id]) => !evicted.includes(id))) };
    }
  }
  emit();
};
let keepThemeInMemory: string | null = null;
let lifetime = storageLifetime();
if (typeof window !== 'undefined') observeRemix(lifetime);

function refreshScope() {
  const scope = remixScope();
  const remounted = lifetime !== storageLifetime();
  if (remounted) {
    lifetime = storageLifetime();
    observeRemix(lifetime);
  }
  if (!remounted && scope === activeScope) return state;
  const guestIntent = !remounted && activeScope === 'cloud:guest' && scope.startsWith('cloud:') ? state.pendingMakeMine : null;
  const selection = guestIntent ? state.selections[guestIntent] : undefined;
  const firstPrompt = guestIntent ? state.pendingFirstPrompt : null;
  activeScope = scope;
  keepThemeInMemory = null;
  state = initialState();
  if (guestIntent && selection) {
    state = { ...state, pendingMakeMine: guestIntent, pendingFirstPrompt: firstPrompt ?? null, selections: { ...state.selections, [guestIntent]: selection } };
  }
  return state;
}
subscribePrivateStorageInvalidation(() => {
  if (lifetime?.aborted) return;
  hydrated.clear();
  refreshScope();
  emit();
});
export const useRemixState = () => useSyncExternalStore(subscribe, refreshScope, () => state);
export const getRemixState = refreshScope;

export function setSkinSelection(templateId: string, selection: GameSkinSelection) {
  refreshScope();
  setState({ ...state, selections: { ...state.selections, [templateId]: selection } });
}
/** Signals the active `GameRemixHost` to ensure the 1-click reskin panel is open for `gameId`. */
export function requestRemixPanelOpen(gameId: string, publicationId?: string) {
  state = { ...refreshScope(), panelOpenRequest: { gameId, publicationId } };
  emit();
}
export function setPendingMakeMine(templateId: string | null, firstPrompt?: string) {
  refreshScope();
  const pendingFirstPrompt = templateId ? firstPrompt ?? null : null;
  if (state.pendingMakeMine !== templateId || (state.pendingFirstPrompt ?? null) !== pendingFirstPrompt) {
    setState({ ...state, pendingMakeMine: templateId, pendingFirstPrompt });
  }
}
export function addHeroToLibrary(templateId: string, src: string, kind: 'upload' | 'ai') {
  refreshScope();
  const existing = state.heroLibrary[templateId] ?? [];
  if (existing.some(item => item.src === src)) return;
  // Newest first, and only a handful: uploads are data URLs kept in browser storage.
  setState({ ...state, heroLibrary: { ...state.heroLibrary, [templateId]: [{ id: `${kind}-${Date.now().toString(36)}`, src, kind }, ...existing].slice(0, 4) } });
}
/**
 * Keeps a newly drawn theme (and trims the oldest ones nobody uses). Returns false when the browser could not
 * store it: the theme then plays in this visit only, and a copy made with it falls back to the original after a reload.
 */
export function saveAiTheme(theme: AiTheme): boolean {
  refreshScope();
  const latest = withStoredThemes();
  const inUse = new Set([...Object.values(state.copies).map(copy => copy.skinId), ...Object.values(state.selections).map(pick => pick.skinId), theme.id]);
  const others = aiThemesFor(theme.templateId, latest).filter(item => item.id !== theme.id);
  const dropped = new Set(others.slice(AI_THEMES_PER_TEMPLATE - 1).filter(item => !inUse.has(item.id)).map(item => item.id));
  const aiThemes = Object.fromEntries(Object.entries(latest).filter(([id]) => !dropped.has(id)));
  keepThemeInMemory = theme.id;
  setState({ ...state, aiThemes: { ...aiThemes, [theme.id]: theme } });
  if (typeof window === 'undefined') return true;
  return Boolean(readThemes()[theme.id]);
}
/** Replaces a theme's stand-in thumbnail with a frame the game took while playing it; a frame already taken stays. */
export function setAiThemeThumb(themeId: string, thumb: string) {
  refreshScope();
  const theme = state.aiThemes[themeId];
  if (!theme || theme.thumbFrom === 'game') return;
  setState({ ...state, aiThemes: { ...withStoredThemes(), [themeId]: { ...theme, thumb, thumbFrom: 'game' } } });
}
/** Remembers which look, numbers and hero a copy was made with, until the service stores them. */
export function recordGameCopy(copyId: string, record: Omit<GameCopyRecord, 'createdAt'>) {
  refreshScope();
  setState({ ...state, copies: { ...state.copies, [copyId]: { ...record, createdAt: Date.now() } } });
}
export function updateGameCopy(copyId: string, selection: GameSkinSelection) {
  refreshScope();
  const existing = state.copies[copyId];
  if (!existing) return;
  const agentHero = existing.agentHero && existing.skinId === selection.skinId && !selection.hero;
  const key = copyThemeKey(copyId, existing.skinId);
  const aiThemes = existing.skinId !== selection.skinId && state.aiThemes[key]
    ? Object.fromEntries(Object.entries(state.aiThemes).filter(([id]) => id !== key)) : state.aiThemes;
  setState({ ...state, aiThemes, copies: { ...state.copies, [copyId]: { templateId: existing.templateId, createdAt: existing.createdAt, ...(existing.images && existing.skinId === selection.skinId ? { images: existing.images } : {}), ...selection, ...(agentHero ? { agentHero } : {}) } } });
}
export function startAgentEdit(copyId: string, edit: Pick<GameAgentEdit, 'prompt' | 'kind'>) {
  refreshScope();
  setState({ ...state, agentEdits: { ...state.agentEdits, [copyId]: { ...edit, startedAt: Date.now() } } });
}
/** The conversation that holds this hand-off's request claims it, so another one showing the copy leaves it alone. */
export function claimAgentEdit(copyId: string, chatId: string) {
  refreshScope();
  const edit = state.agentEdits[copyId];
  if (!edit || edit.finishedAt || edit.chatId) return;
  setState({ ...state, agentEdits: { ...state.agentEdits, [copyId]: { ...edit, chatId } } });
}
export function finishAgentEdit(copyId: string) {
  refreshScope();
  const edit = state.agentEdits[copyId];
  if (!edit || edit.finishedAt) return;
  // The Agent redrew the hero inside the copy's own files: the picture picked earlier must not cover it.
  const copy = state.copies[copyId];
  const copies = edit.kind === 'swap' && copy && (copy.hero || isAiThemeId(copy.skinId))
    ? { ...state.copies, [copyId]: { templateId: copy.templateId, createdAt: copy.createdAt, ...(copy.images ? { images: copy.images } : {}), skinId: copy.skinId, params: copy.params, ...(isAiThemeId(copy.skinId) ? { agentHero: true } : {}) } }
    : state.copies;
  setState({ ...state, copies, agentEdits: { ...state.agentEdits, [copyId]: { ...edit, finishedAt: Date.now() } } });
}

export function clearAgentEdit(copyId: string) {
  refreshScope();
  if (!state.agentEdits[copyId]) return;
  const { [copyId]: _removed, ...rest } = state.agentEdits;
  setState({ ...state, agentEdits: rest });
}

/** The same selection payload creates a new copy and saves later edits. */
export function buildRemixCustomization(template: GameSkinTemplate, selection: GameSkinSelection, options?: { copyId?: string; agentHero?: boolean }): GameCustomization {
  refreshScope();
  const look = lookFor(template, selection.skinId, state.aiThemes, options?.copyId);
  const ai = look.ai;
  const params = changedParams(template, selection);
  return {
    skinId: baseSkinId(template, selection.skinId),
    ...(Object.keys(params).length ? { params } : {}),
    ...(ai ? { themeId: ai.id, images: ai.assets } : look.images ? { images: look.images } : {}),
    ...(options?.agentHero ? { agentHero: true } : selection.hero ? { hero: selection.hero } : {}),
  };
}

const hydrated = new Map<string, string>();

export function hydrateGameCopyFromServer(game: GameCard, options?: { openedAfter: number }) {
  refreshScope();
  if (!game.remixOf || game.source !== 'mine' || !game.remix) return;
  const reopened = options ? reconcileRemixReopen(game, options.openedAfter) : 'same';
  if (reopened === 'stale' || hasUnsavedRemixChanges(game.id)) return;
  const key = JSON.stringify([activeScope, game.id]);
  const version = game.shelfRevision ?? game.updatedAt;
  if ((reopened !== 'adopt' && hydrated.get(key) === version) || remixEditRevision(game.id, game.shelfRevision) !== game.shelfRevision) return;
  hydrated.set(key, version);
  const persisted = game.remixState;
  const skinId = persisted?.skinId ?? game.remix.skins[0]?.id ?? ORIGINAL_SKIN_ID;
  const images = Object.fromEntries(Object.entries(persisted?.assets ?? {}).map(([name, item]) => [name, item.src]));
  const copy: GameCopyRecord = {
    ...(Object.keys(images).length && !isAiThemeId(skinId) ? { images } : {}),
    templateId: game.remixOf, skinId, params: persisted?.params ?? {},
    createdAt: state.copies[game.id]?.createdAt ?? Date.now(),
    ...(persisted?.hero ? { hero: persisted.hero } : {}),
    ...(persisted?.agentHero ? { agentHero: true } : {}),
  };
  // Keep portable, browser-generated themes independent of a particular copy's relative asset paths.
  const aiThemes = Object.fromEntries(Object.entries(state.aiThemes).filter(([, item]) => item.copyId !== game.id));
  if (isAiThemeId(skinId) && persisted?.assets) {
    const src = Object.values(images)[0];
    aiThemes[copyThemeKey(game.id, skinId)] = {
      id: skinId, templateId: game.remixOf, copyId: game.id,
      name: state.aiThemes[skinId]?.name ?? 'AI theme', prompt: '', createdAt: copy.createdAt, assets: images,
      ...(src ? { thumb: gamePlayFileUrl(game.id, src), thumbFrom: 'pictures' } : {}),
    };
  }
  setState({ ...state, aiThemes, copies: { ...state.copies, [game.id]: copy } });
}

/** Test seam. */
export function resetGameSkinsForTest() {
  resetRemixSaveQueues();
  hydrated.clear();
  state = { ...emptySession(), copies: {}, aiThemes: {}, panelOpenRequest: null };
  emit();
}
