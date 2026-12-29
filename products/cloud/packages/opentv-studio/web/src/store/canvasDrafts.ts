import { desktopCanvasDrafts } from '../host';
import { maxDraftBytes as maxBytes, draftRetention as retention, maxDrafts, type DraftKey } from '../../../../../packages/opentv-shared/canvas-drafts.ts';
export { draftScope, type DraftKey } from '../../../../../packages/opentv-shared/canvas-drafts.ts';
import { localPreferences, type Preferences } from './preferences';
import { reconcileCanvas } from './reconcileCanvas';
import type { CanvasDocument } from '@shared/types';
import type { CanvasHistorySnapshot } from './useAppStore';

export interface CanvasDraft {
  canvas: CanvasDocument;
  base?: CanvasDocument;
  past: CanvasHistorySnapshot[];
  future: CanvasHistorySnapshot[];
}

export function draftMatches(key: DraftKey, scope: string | undefined, root: string | undefined, doc: CanvasDocument) {
  return key[0] === scope && key[1] === root && key[2] === doc.projectId && key[3] === doc.id;
}

// Both documents came from JSON. Object member order can change on save,
// but array order (including the stacking order of nodes) is significant.
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key =>
    Object.hasOwn(b, key) && sameJson(Reflect.get(a, key), Reflect.get(b, key)));
}

// A PUT can commit before its ACK reaches the renderer. Only the server's
// write metadata may differ. In particular, revision alone omits viewport.
export function draftAlreadySaved(draft: CanvasDocument, saved: CanvasDocument) {
  return sameJson({ ...draft, revision: saved.revision, updatedAt: saved.updatedAt }, saved);
}

const historyDepth = 5;
const snapshots = new WeakMap<CanvasHistorySnapshot, string>();

// History snapshots are immutable. Avoid serializing the same large graph
// on every keystroke. Prefer the current document over its base and history.
export function encodeDraft(canvas: CanvasDocument, past: CanvasHistorySnapshot[], future: CanvasHistorySnapshot[], base?: CanvasDocument) {
  const doc = JSON.stringify(canvas);
  let remaining = maxBytes - new Blob([doc]).size - 64;
  if (remaining < 0) return;
  function fits(json: string) {
    const size = new Blob([json]).size + 1;
    if (size > remaining) return false;
    remaining -= size;
    return true;
  }
  const original = base && base !== canvas ? JSON.stringify(base) : undefined;
  const before = original && fits(original) ? ',"base":' + original : '';
  function recent(items: CanvasHistorySnapshot[]) {
    const values: string[] = [];
    for (const item of items) {
      const json = snapshots.get(item) ?? JSON.stringify(item);
      if (!fits(json)) break;
      snapshots.set(item, json);
      values.push(json);
    }
    return values;
  }
  const undo = recent(past.slice(-historyDepth).reverse()).reverse();
  const redo = recent(future.slice(0, historyDepth));
  return '{"canvas":' + doc + before + ',"past":[' + undo.join(',') + '],"future":[' + redo.join(',') + ']}';
}

function validGraph(graph: CanvasHistorySnapshot) {
  return Array.isArray(graph?.nodes) && Array.isArray(graph.edges) &&
    graph.nodes.every(n => typeof n?.id === 'string' && typeof n.type === 'string' &&
      n.data && typeof n.data === 'object' && Number.isFinite(n.position?.x) && Number.isFinite(n.position?.y)) &&
    graph.edges.every(e => typeof e?.id === 'string' && typeof e.source === 'string' && typeof e.target === 'string');
}

export function decodeDraft(key: DraftKey, payload: string): CanvasDraft | undefined {
  if (typeof payload !== 'string' || new Blob([payload]).size > maxBytes) return;
  try {
    const draft: CanvasDraft = JSON.parse(payload);
    const valid = (doc: CanvasDocument) => validGraph(doc) && draftMatches(key, key[0], key[1], doc) && typeof doc.name === 'string';
    if (valid(draft.canvas) && (!draft.base || (valid(draft.base) && draft.base.revision === draft.canvas.revision)) &&
        [draft.past, draft.future].every(items => Array.isArray(items) && items.length <= historyDepth && items.every(validGraph))) {
      return draft;
    }
  } catch {
    // fail-open: damaged local data must never block opening the saved canvas.
    return undefined;
  }
}

export function recoveryFields({ name, viewport, consistencyLock }: Pick<CanvasDocument, 'name' | 'viewport' | 'consistencyLock'>) {
  return { name, viewport, consistencyLock };
}

export function recoveryHistory(current: CanvasDocument) {
  return [{ nodes: current.nodes, edges: current.edges, fields: recoveryFields(current) }];
}

export function recoverDraft(draft: CanvasDraft, current: CanvasDocument) {
  if (draft.canvas.revision === current.revision) {
    // The revision omits viewport changes saved by other editors.
    const before = draft.base?.viewport;
    const local = draft.canvas.viewport;
    if (draft.base && before?.x === local?.x && before?.y === local?.y && before?.zoom === local?.zoom) {
      return { ...draft, canvas: { ...draft.canvas, viewport: current.viewport } };
    }
    return draft;
  }
  // A background job may have added outputs since the crash. Avoid replaying
  // old undo entries across revisions. One Undo returns to the disk snapshot.
  const canvas = draft.base ? reconcileCanvas(draft.canvas, current, draft.base) :
    { ...draft.canvas, revision: current.revision };
  return { canvas, past: recoveryHistory(current), future: [] };
}

let connection: Promise<IDBDatabase> | undefined;

async function database() {
  return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('opentv-canvas-drafts', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('drafts').createIndex('savedAt', 'savedAt');
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { connection = undefined; db.close(); };
      db.onclose = () => { connection = undefined; };
      resolve(db);
    };
  }).catch(error => {
    connection = undefined;
    throw error;
  });
}

// Read only index keys during pruning, never load unrelated canvas content.
// Bound each active writer separately. Only the recovery scan, with Web
// Locks ownership information, may evict abandoned slots across writers.
function prune(store: IDBObjectStore, eligible: (key: DraftKey) => boolean, keep?: DraftKey[]) {
  const cursor = store.index('savedAt').openKeyCursor(null, 'prev');
  let count = 0;
  cursor.onsuccess = () => {
    const item = cursor.result;
    if (!item) return;
    const key = item.primaryKey as DraftKey;
    if (Number(item.key) < Date.now() - retention) store.delete(key);
    else if (eligible(key)) {
      if (++count > maxDrafts) store.delete(key);
      else keep?.push(key);
    }
    item.continue();
  };
}

async function transaction(run: (store: IDBObjectStore) => void) {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('drafts', 'readwrite', { durability: 'strict' });
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    run(tx.objectStore('drafts'));
  });
}

export async function removeDraft(key: DraftKey) {
  const native = desktopCanvasDrafts();
  if (native) {
    if (!await native({ action: 'remove', key })) throw new Error('Draft deletion not confirmed');
    return;
  }
  return transaction(store => store.delete(key));
}

// Legacy IndexedDB markers contain only opaque write IDs. Native drafts
// are always retired through the profile database, independent of origin.
const discardedKey = 'discardedCanvasDrafts';
interface PendingDraft {
  key: DraftKey;
  writeId: string;
  latest?: CanvasDraft;
  writing: boolean;
  retry?: ReturnType<typeof setTimeout>;
}
const writes = new Map<string, PendingDraft>();
export function noteDiscard(id: string, preferences: Preferences = localPreferences()) {
  const ids = (preferences.get(discardedKey) ?? '').split(',').filter(Boolean);
  preferences.set(discardedKey, [...ids, id].slice(-maxDrafts).join(','));
}

export function isDiscarded(id?: string, preferences: Preferences = localPreferences()) {
  return !!id && preferences.get(discardedKey)?.split(',').includes(id);
}

export async function readDraft(key: DraftKey) {
  const native = desktopCanvasDrafts();
  if (native) {
    const record = await native({ action: 'read', key });
    return record.payload ? decodeDraft(key, record.payload) : undefined;
  }
  const db = await database();
  const record = await new Promise<{ payload: string; savedAt: number; writeId?: string } | undefined>((resolve, reject) => {
    const request = db.transaction('drafts').objectStore('drafts').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (record && isDiscarded(record.writeId)) {
    await removeDraft(key);
    return;
  }
  if (record && record.savedAt >= Date.now() - retention) return decodeDraft(key, record.payload);
}

const lockPrefix = 'opentv-canvas:';
let writer: string | undefined;
let ownership: Promise<void> | undefined;

export function draftWriter() {
  return writer ??= crypto.randomUUID();
}

function ownWriter() {
  return ownership ??= new Promise<void>((resolve, reject) => {
    void navigator.locks.request(lockPrefix + draftWriter(), () => {
      resolve();
      return new Promise<void>(() => {});
    }).catch(reject);
  });
}

export async function availableDrafts(scope: string, locks: LockManager | null = navigator.locks) {
  const native = desktopCanvasDrafts();
  if (native) {
    const { keys } = await native({ action: 'list', scope });
    return (keys ?? []).filter(key => key[4] !== writer);
  }
  if (!locks?.query) return [];
  const keys: DraftKey[] = [];
  // A writer acquires its lock before publishing. Inspect only writers
  // already present when we query locks, never a newly opened tab.
  const db = await database();
  const candidates = await new Promise<Set<string>>((resolve, reject) => {
    const request = db.transaction('drafts').objectStore('drafts').getAllKeys();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(new Set((request.result as DraftKey[]).map(key => key[4])));
  });
  const live = new Set((await locks.query()).held?.map(lock => lock.name));
  await transaction(store => prune(store, key => key[0] === scope && candidates.has(key[4]) &&
    key[4] !== writer && !live.has(lockPrefix + key[4]), keys));
  return keys;
}

// Serialize recovery with other tabs' restore and discard decisions. Keep the
// orphan intact on a stale navigation. Transfer it to the new writer in the
// same transaction so a crash before the next capture cannot lose the edit.
export function discardOrphan(key: DraftKey) {
  if (desktopCanvasDrafts()) return removeDraft(key);
  return navigator.locks.request(lockPrefix + key[4], { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('Draft is in use');
    await removeDraft(key);
  });
}

export async function claimDraft(key: DraftKey, apply: (draft: CanvasDraft) => boolean) {
  const native = desktopCanvasDrafts();
  if (native) {
    const draft = await readDraft(key);
    if (!draft) return true;
    if (!apply(draft)) return false;
    // Dispatch before the newly enqueued edit drains on the next microtask.
    await native({ action: 'claim', key, writer: draftWriter() });
    return true;
  }
  await ownWriter();
  return navigator.locks.request(lockPrefix + key[4], { ifAvailable: true }, lock =>
    lock ? transferDraft(key, apply) : false);
}

async function transferDraft(key: DraftKey, apply: (draft: CanvasDraft) => boolean) {
  let consumed = false;
  await transaction(store => {
    const request = store.get(key);
    request.onsuccess = () => {
      const record = request.result;
      const draft = record && !isDiscarded(record.writeId) && record.savedAt >= Date.now() - retention && decodeDraft(key, record.payload);
      if (!draft) {
        consumed = true;
        return;
      }
      if (!apply(draft) || !writer) return;
      store.put(record, [key[0], key[1], key[2], key[3], writer]);
      store.delete(key);
      consumed = true;
    };
  });
  return consumed;
}

// A writer owns its slot for the renderer lifetime. IDB serializes readwrite
// transactions on the same store, including an ACK racing an earlier put.
export function captureDraft(
  key: DraftKey, draft: CanvasDraft, warn: () => void,
) {
  if (!desktopCanvasDrafts() && !navigator.locks?.query) {
    warn();
    return;
  }
  // Enqueue allocates fresh key arrays. Keep one marker until the whole
  // pending cycle retires, including a previous durable but superseded write.
  const slot = JSON.stringify(key);
  const pending: PendingDraft = writes.get(slot) ?? { key, writeId: crypto.randomUUID(), writing: false };
  writes.set(slot, pending);
  clearTimeout(pending.retry);
  pending.latest = draft;
  if (!pending.writing) void drainDraft(key, pending, warn);
  return (departing?: boolean) => {
    if (writes.get(slot) !== pending) return;
    // Login can change during one save cycle. The latest ACK covers every
    // slot this renderer wrote for the same physical canvas.
    const removals: Promise<void>[] = [];
    for (const [id, entry] of writes) {
      if (entry.key[1] !== key[1] || entry.key[2] !== key[2] || entry.key[3] !== key[3] || entry.key[4] !== key[4]) continue;
      writes.delete(id);
      clearTimeout(entry.retry);
      entry.latest = undefined;
      if (desktopCanvasDrafts()) removals.push(removeDraft(entry.key));
      else {
        if (departing) {
          try { noteDiscard(entry.writeId); } catch { warn(); }
        }
        void ownWriter().then(() => removeDraft(entry.key)).catch(warn);
      }
    }
    return Promise.all(removals).then(() => true, () => { warn(); return false; });
  };
}

// Hold at most the in-flight payload and the latest immutable edit per slot.
// Start each transaction before accepting the next payload for serialization.
async function drainDraft(key: DraftKey, pending: PendingDraft, warn: () => void) {
  pending.writing = true;
  try {
    const native = desktopCanvasDrafts();
    await (native ? undefined : ownWriter());
    while (pending.latest) {
      const draft = pending.latest;
      pending.latest = undefined;
      try {
        const payload = encodeDraft(draft.canvas, draft.past, draft.future, draft.base);
        if (!payload) {
          warn();
          continue;
        }
        if (native) {
          try {
            if (!await native({ action: 'put', key, payload, writeId: pending.writeId })) {
              throw new Error('Draft write not confirmed');
            }
          } catch {
            // Keep one retry per slot. Never recreate a retired draft or
            // overwrite a more recent edit while the IPC was outstanding.
            if (writes.get(JSON.stringify(key)) !== pending) return;
            warn();
            if (pending.latest) continue;
            pending.latest = draft;
            pending.retry = setTimeout(() => void drainDraft(key, pending, warn), 1000);
            return;
          }
          continue;
        }
        await transaction(store => {
          store.put({ savedAt: Date.now(), payload, writeId: pending.writeId }, key);
          prune(store, slot => slot[4] === key[4]);
        });
      } catch {
        warn();
      }
    }
  } catch {
    warn();
  } finally {
    pending.writing = false;
  }
}
