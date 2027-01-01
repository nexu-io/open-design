export type MediaThreadKind = 'image' | 'video' | 'music';
export type MediaThreadSoundTab = 'music' | 'speech' | 'sfx';

export interface MediaThreadTurn {
  kind: MediaThreadKind;
  scene: string;
  sound?: MediaThreadSoundTab;
  ids: string[];
}

export interface MediaThreadRecord {
  id: string;
  turns: MediaThreadTurn[];
  title?: string;
  pinned?: boolean;
  updatedAt?: number;
}

export const MEDIA_THREADS_MAX_ITEMS = 200;
export const MEDIA_THREAD_MAX_TURNS = 200;
export const MEDIA_THREAD_MAX_IDS_PER_TURN = 32;
export const MEDIA_THREAD_MAX_ID_LEN = 200;
export const MEDIA_THREAD_MAX_SCENE_LEN = 64;
export const MEDIA_THREAD_MAX_TITLE_LEN = 100;

const VALID_KINDS = new Set<MediaThreadKind>(['image', 'video', 'music']);
const VALID_SOUNDS = new Set<MediaThreadSoundTab>(['music', 'speech', 'sfx']);

function cleanIdentifier(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen || /[\x00-\x1f\x7f]/.test(trimmed)) return undefined;
  return trimmed;
}

export function normalizeMediaThreadTitle(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, MEDIA_THREAD_MAX_TITLE_LEN);
  return trimmed || undefined;
}

export function normalizeMediaThreadTurn(raw: unknown): MediaThreadTurn | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const kind = typeof rec.kind === 'string' && VALID_KINDS.has(rec.kind as MediaThreadKind)
    ? (rec.kind as MediaThreadKind)
    : undefined;
  const scene = cleanIdentifier(rec.scene, MEDIA_THREAD_MAX_SCENE_LEN);
  if (!kind || !scene || !Array.isArray(rec.ids)) return null;

  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of rec.ids) {
    const id = cleanIdentifier(item, MEDIA_THREAD_MAX_ID_LEN);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= MEDIA_THREAD_MAX_IDS_PER_TURN) break;
  }
  if (!ids.length) return null;

  const sound = typeof rec.sound === 'string' && VALID_SOUNDS.has(rec.sound as MediaThreadSoundTab)
    ? (rec.sound as MediaThreadSoundTab)
    : undefined;

  return {
    kind,
    scene,
    ...(sound ? { sound } : {}),
    ids,
  };
}

export function normalizeMediaThreadRecord(raw: unknown): MediaThreadRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const id = cleanIdentifier(rec.id, MEDIA_THREAD_MAX_ID_LEN);
  if (!id || !Array.isArray(rec.turns)) return null;

  const turns: MediaThreadTurn[] = [];
  for (const item of rec.turns) {
    const turn = normalizeMediaThreadTurn(item);
    if (!turn) return null;
    turns.push(turn);
    if (turns.length >= MEDIA_THREAD_MAX_TURNS) break;
  }
  if (!turns.length) return null;

  const title = normalizeMediaThreadTitle(rec.title);
  const pinned = rec.pinned === true ? true : undefined;
  const updatedAt = typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) && rec.updatedAt > 0
    ? Math.floor(rec.updatedAt)
    : undefined;

  return {
    id,
    turns,
    ...(title ? { title } : {}),
    ...(pinned ? { pinned: true } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

export function sameMediaThreadTurn(a: MediaThreadTurn, b: MediaThreadTurn): boolean {
  if (a.kind !== b.kind || a.scene !== b.scene || (a.sound ?? undefined) !== (b.sound ?? undefined)) return false;
  if (a.ids.length !== b.ids.length) return false;
  return a.ids.every((id, idx) => id === b.ids[idx]);
}

// A resumed image batch reports the same turn with a longer list of accepted jobs.
export function appendMediaTurn<T extends Pick<MediaThreadTurn, 'kind' | 'scene' | 'ids'>>(turns: T[], turn: T): T[] {
  const index = turn.kind === 'image' ? turns.findIndex(item =>
    item.kind === turn.kind && item.scene === turn.scene && item.ids[0] === turn.ids[0]) : -1;
  if (index < 0) return [...turns, turn];
  const previous = turns[index];
  if (!previous.ids.slice(0, turn.ids.length).every((id, i) => id === turn.ids[i])) return [...turns, turn];
  if (previous.ids.length >= turn.ids.length) return turns;
  return turns.with(index, turn);
}
