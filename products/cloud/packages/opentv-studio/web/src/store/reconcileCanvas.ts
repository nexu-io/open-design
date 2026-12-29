import type { StoreApi } from 'zustand';
import type { AppState } from './useAppStore';
import type { CanvasDocument, CanvasNode } from '@shared/types';
import { dropsStoredTake } from '../../../../../packages/opentv-shared/canvas-takes.ts';
import { generationSnapshot } from './canvasBase.ts';

function equal(a: unknown, b: unknown) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

// Replay only locally changed fields. A prompt edit, for example, must not
// restore a previous take or remove output assets written by a job.
function mergeFields<T extends object>(base: T, local: T, remote: T, prior: T[]): T {
  const merged = { ...remote };
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...prior.flatMap(item => Object.keys(item))] as (keyof T)[])) {
    const before = prior.find(item => equal(item[key], remote[key])) ?? base;
    if (equal(before[key], local[key])) continue;
    if (Object.hasOwn(local, key)) merged[key] = local[key];
    else delete merged[key];
  }
  return merged;
}

const resultFields: string[] = [
  'takes', 'takeHistory', 'activeTakeIndex', 'activeOrderSeq', 'outputAssets', 'outputText',
  'lastJobId', 'status', 'errorCode', 'errorMessage',
];

function newResult(before: CanvasNode, latest: CanvasNode) {
  return Boolean(latest.data.lastJobId || latest.data.takeHistory?.length || latest.data.takes?.length ||
    latest.data.outputAssets?.length) && generationSnapshot(before) !== generationSnapshot(latest);
}

function mergeItems<T extends { id: string }>(
  base: T[], local: T[], remote: T[], prior: T[][], merge: (before: T, edit: T, latest: T, sent: T[]) => T,
  preserve?: (before: T, latest: T) => boolean,
) {
  const before = new Map(base.map(item => [item.id, item]));
  const attempted = prior.map(items => new Map(items.map(item => [item.id, item])));
  const latest = new Map(remote.map(item => [item.id, item]));
  const result: T[] = [];
  for (const item of local) {
    const sent = attempted.map(items => items.get(item.id)).filter((value): value is T => !!value);
    const server = latest.get(item.id);
    // An attempted addition is a merge base only if it reached disk.
    const original = before.get(item.id) ?? (server && sent.at(-1));
    latest.delete(item.id);
    // With no shared ancestor for this ID, the disk alternative must keep
    // the server item, including outputs appended since a possible commit.
    if (server) result.push(original ? merge(original, item, server, sent) : server);
    else if (!original || !equal(original, item) || sent.length < attempted.length) result.push(item);
  }
  for (const item of latest.values()) {
    const original = before.get(item.id) ?? attempted.find(items => items.has(item.id))?.get(item.id);
    if (!original || preserve?.(original, item)) result.push(item);
  }
  return result;
}

export function reconcileCanvas(local: CanvasDocument, remote: CanvasDocument, base: CanvasDocument | undefined, ...prior: CanvasDocument[]) {
  if (!base) throw new Error('Missing original canvas for revision conflict');
  const nodes = mergeItems(base.nodes, local.nodes, remote.nodes, prior.map(doc => doc.nodes), (before, edit, latest, sent) => {
    const data = mergeFields(before.data, edit.data, latest.data, sent.map(node => node.data));
    if (newResult(before, latest) || dropsStoredTake(latest.data, edit.data)) {
      for (const field of resultFields) {
        if (Object.hasOwn(latest.data, field)) data[field] = latest.data[field];
        else delete data[field];
      }
    }
    return { ...mergeFields(before, edit, latest, sent), data };
  }, newResult);
  const ids = new Set(nodes.map(node => node.id));
  const edges = mergeItems(base.edges, local.edges, remote.edges, prior.map(doc => doc.edges), mergeFields)
    .filter(edge => ids.has(edge.source) && ids.has(edge.target));
  function fields({ name, viewport, consistencyLock }: CanvasDocument) {
    return { name, viewport, consistencyLock };
  }
  return {
    ...remote, nodes, edges,
    ...mergeFields(fields(base), fields(local), fields(remote), prior.map(fields)),
  };
}

interface RebaseContext {
  get: StoreApi<AppState>['getState'];
  set: StoreApi<AppState>['setState'];
  key: string;
  queued: Map<string, CanvasDocument>;
  originals: WeakMap<CanvasDocument, CanvasDocument>;
  unacknowledged: Map<string, CanvasDocument[]>;
  rebase: (current: CanvasDocument, next: CanvasDocument) => void;
}

// The queue owns the persistent snapshot. Progress updates can replace the
// visible snapshot without scheduling another save. Replay them only in UI.
function visibleAfterRebase(context: RebaseContext, edit: CanvasDocument, next: CanvasDocument, base: CanvasDocument) {
  const { get, key, originals } = context;
  const visible = get().canvases[key];
  if (visible === edit) return next;
  if (!visible || !originals.has(edit) || originals.get(visible) !== originals.get(edit)) {
    throw new Error('Canvas replaced during save');
  }
  const result = reconcileCanvas(visible, next, edit);
  originals.set(result, base);
  return result;
}

export function rebasePending(context: RebaseContext, saved: CanvasDocument, sent: CanvasDocument) {
  const { set, key, queued, unacknowledged, rebase, originals } = context;
  const current = queued.get(key)!;
  const next = current === sent ? saved : reconcileCanvas(current, saved, sent);
  const visible = visibleAfterRebase(context, current, next, saved);
  originals.set(next, saved);
  unacknowledged.delete(key);
  if (current !== sent) rebase(current, next);
  set(state => ({ canvases: { ...state.canvases, [key]: visible } }));
}

export async function rebaseConflict(
  context: RebaseContext, sent: CanvasDocument, confirmAmbiguousSave: (locale: AppState['locale']) => boolean,
  read: (projectId: string, id: string, signal: AbortSignal) => Promise<CanvasDocument>,
) {
  const { get, set, key, unacknowledged, rebase, originals } = context;
  const latest = await read(sent.projectId, sent.id, AbortSignal.timeout(6000));
  const current = context.queued.get(key);
  // A newer queued write owns any edits made while reading the conflict.
  if (current !== sent) throw new Error('Canvas changed during conflict resolution');
  if (latest.revision === current.revision) {
    unacknowledged.delete(key);
    // A same-revision conflict can also mean a stale UI snapshot stripped
    // worker history. Repair it before retrying the rejected PUT.
    const edits = new Map(current.nodes.map(node => [node.id, node.data]));
    if (!latest.nodes.some(node => edits.has(node.id) && dropsStoredTake(node.data, edits.get(node.id)))) {
      return current;
    }
  }
  // A lost response may be followed by independent job output. Use the
  // attempted write only where its individual effects are visible on disk.
  const prior = unacknowledged.get(key)?.filter(doc => doc.revision === current.revision) ?? [];
  // Even an exact match could be another writer making the same edit.
  // Ask only when assuming a lost response changes the actual merge.
  const { name, viewport, consistencyLock, nodes, edges } = latest;
  const committed = prior.find(doc => doc.name === name && equal(doc.viewport, viewport) &&
    equal(doc.consistencyLock, consistencyLock) && equal(doc.nodes, nodes) && equal(doc.edges, edges));
  const base = originals.get(current);
  const independent = reconcileCanvas(current, latest, base);
  let merged: CanvasDocument = independent;
  let keepHistory = false;
  let useDisk = false;
  if (prior.length) {
    const retry = committed ? reconcileCanvas(current, latest, committed) : reconcileCanvas(current, latest, base, ...prior);
    if (equal(retry, independent) || confirmAmbiguousSave(get().locale)) {
      merged = retry;
      keepHistory = Boolean(committed);
    } else {
      // The user chose disk. Do not send another PUT, even for fields
      // changed on both sides. Keep the complete local snapshot for Undo.
      useDisk = true;
      merged = latest;
    }
  }
  const visible = visibleAfterRebase(context, current, merged, latest);
  originals.set(merged, latest);
  const previous = useDisk ? current : latest;
  unacknowledged.delete(key);
  set(state => ({
    canvases: { ...state.canvases, [key]: visible },
    ...(!keepHistory && {
      historyPast: { ...state.historyPast, [key]: [{
        nodes: previous.nodes, edges: previous.edges,
        fields: { name: previous.name, viewport: previous.viewport, consistencyLock: previous.consistencyLock },
      }] },
      historyFuture: { ...state.historyFuture, [key]: [] },
      ...(state.getActiveCanvas() === state.canvases[key] && { canUndo: true, canRedo: false }),
    }),
  }));
  if (useDisk) return;
  rebase(current, merged);
  return merged;
}
