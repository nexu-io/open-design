import path from 'node:path';
import type { AgentId, FileEdit, PreviewResult, RestoreResult } from '../types.ts';
import { SwitchError } from '../error.ts';
import { decode, hash, readBytes } from './io.ts';
import { fingerprint, lookup, parseConfig, patch } from './patch.ts';
import { locked, snapshotName, type Agents, type Change, type Entry, type SavedFile, Transaction, digest } from './transaction.ts';

const display = (value: unknown, secret?: boolean) =>
  value === undefined ? undefined : secret ? '••••••' : typeof value === 'string' ? value : JSON.stringify(value);

function mergeFiles(plan: FileEdit[]) {
  const files = new Map<string, FileEdit>();
  for (const edit of plan) {
    if (!path.isAbsolute(edit.file)) throw new SwitchError('unsupported');
    const file = path.normalize(edit.file);
    const merged = files.get(file) ?? { ...edit, file, edits: [] };
    if (merged.format !== edit.format) throw new SwitchError('unsupported');
    merged.private ||= edit.private;
    merged.edits.push(...edit.edits);
    files.set(file, merged);
  }
  return files;
}

async function prepare(plan: FileEdit[], previous: SavedFile[], key: string) {
  const saved = new Map(previous.map(f => [f.file, f]));
  const changes: Change[] = [];
  const files: PreviewResult['files'] = [];
  const inputs: unknown[] = [];
  for (const { file, format, edits, private: isPrivate } of mergeFiles(plan).values()) {
    const before = await readBytes(file);
    const text = decode(before);
    const parsed = parseConfig(format, text);
    const last = saved.get(file);
    const fields = [...last?.fields ?? []];
    const after = patch(format, text, edits);
    const change: Change = { file, before, after, private: isPrivate || last?.private };
    const baseline = !last ? (before === null ? null : snapshotName(change))
      : last.written === digest(before) ? last.baseline : undefined;
    saved.set(file, { file, format, fields, baseline, private: change.private, written: hash(after) });
    const preview: PreviewResult['files'][number] = { path: file, changes: [] };
    for (const edit of edits) {
      const old = lookup(parsed, edit.path);
      const index = fields.findIndex(f => fingerprint(f.path) === fingerprint(edit.path));
      const prior = fields[index];
      const secret = edit.secret || prior?.secret || [old, edit.value].some(v => JSON.stringify(v)?.includes(key));
      const written = fingerprint(edit.value);
      inputs.push([file, format, edit.path, fingerprint(old), written, !!secret]);
      preview.changes.push({
        field: edit.path.join('.'),
        before: display(old, secret),
        after: display(edit.value, secret),
      });
      // A new switch after manual changes restores to the newly previewed value.
      const reuse = prior && prior.written === fingerprint(old) && !!prior.secret === !!secret;
      const parents = edit.value === undefined ? [] : edit.path.slice(1).map((_, i) => edit.path.slice(0, i + 1));
      const createdParents = parents.filter(parent => lookup(parsed, parent) === undefined ||
        fields.some(f => f.createdParents.some(p => fingerprint(p) === fingerprint(parent))));
      const nullParents = format === 'yaml' ? parents.filter(parent => lookup(parsed, parent) === null ||
        fields.some(f => f.nullParents?.some(p => fingerprint(p) === fingerprint(parent)))) : undefined;
      const original = reuse ? prior : {
        createdParents, nullParents,
        existed: old !== undefined,
        original: secret ? undefined : old,
        backup: secret && old !== undefined ? snapshotName(change) : undefined,
      };
      const field = { ...original, path: edit.path, secret, written,
        writtenValue: secret ? undefined : display(edit.value) ?? '(deleted)', time: new Date().toISOString() };
      if (index < 0) fields.push(field);
      else fields[index] = field;
    }
    changes.push(change);
    files.push(preview);
  }
  if (!changes.length) throw new SwitchError('unsupported');
  return { saved: [...saved.values()], changes, files, signature: fingerprint([inputs, key]) };
}

export function preview(home: string, agent: AgentId, plan: () => Promise<FileEdit[]>, key: string) {
  return locked(home, async (_, agents) => {
    const { files, signature } = await prepare(await plan(), agents[agent]?.files ?? [], key);
    return { files, signature };
  });
}

export function enable(home: string, agent: AgentId, model: string, plan: () => Promise<FileEdit[]>,
  key: string, signature: string, verify: () => Promise<boolean>) {
  return locked(home, async (tx, agents) => {
    const prepared = await prepare(await plan(), agents[agent]?.files ?? [], key);
    if (signature !== prepared.signature) throw new SwitchError('conflict');
    const next = { ...agents, [agent]: { model, files: prepared.saved } };
    await tx.commit(agents, next, prepared.changes, verify);
  });
}

async function original(tx: Transaction, saved: SavedFile, field: Entry) {
  if (!field.existed || !field.secret) return field.original;
  if (!field.backup) throw new SwitchError('write_failed');
  const bytes = await tx.snapshot(field.backup);
  const value = lookup(parseConfig(saved.format, decode(bytes)), field.path);
  if (value === undefined) throw new SwitchError('write_failed');
  return value;
}

async function restoreFields(tx: Transaction, saved: SavedFile, input: string, id: AgentId) {
  const { file, format } = saved;
  let after = input;
  const parsed = parseConfig(format, after);
  const fields: Entry[] = [];
  const conflicts: RestoreResult['conflicts'] = [];
  let unavailable = false;
  const parents: { path: Entry['path']; value: null | undefined }[] = [];
  for (const field of saved.fields) {
    const current = lookup(parsed, field.path);
    if (fingerprint(current) !== field.written) {
      conflicts.push({ agent: id, file, field: field.path.join('.'), current: display(current, field.secret),
        written: field.secret ? '••••••' : field.writtenValue });
      fields.push(field);
      continue;
    }
    // Missing secret snapshots must also prevent restoring routing in this file.
    let value: unknown;
    try {
      value = await original(tx, saved, field);
    } catch (error) {
      if (error instanceof SwitchError && error.code === 'lock_lost') throw error;
      conflicts.push({ agent: id, file, field: field.path.join('.'), current: display(current, true), written: '••••••' });
      unavailable = true;
      continue;
    }
    after = patch(format, after, [{ path: field.path, value }]);
    for (const path of field.createdParents) parents.push({ path, value: undefined });
    for (const path of field.nullParents ?? []) parents.push({ path, value: null });
  }
  if (unavailable) return { unavailable: true as const, conflicts };
  for (const parent of parents.sort((a, b) => b.path.length - a.path.length)) {
    const value = lookup(parseConfig(format, after), parent.path);
    if (value && typeof value === 'object' && !Object.keys(value).length) {
      after = patch(format, after, [parent]);
    }
  }
  return { unavailable: false as const, fields, after, conflicts };
}

export function restore(home: string, agent: AgentId | 'all') {
  return locked(home, async (tx, agents) => {
    const conflicts: RestoreResult['conflicts'] = [];
    const next: Agents = { ...agents };
    const changes = new Map<string, Change>();
    for (const id of Object.keys(agents) as AgentId[]) {
      const state = agents[id];
      if (!state || (agent !== 'all' && agent !== id)) continue;
      const remaining: SavedFile[] = [];
      for (const saved of state.files) {
        const { file, baseline } = saved;
        try {
          const existing = changes.get(file);
          const before = existing ? existing.before : await readBytes(file);
          const input = existing ? existing.after : before;
          const isPrivate = saved.private || existing?.private;
          if (!existing && before !== null && baseline !== undefined && digest(before) === saved.written) {
            try {
              changes.set(file, { file, before, private: isPrivate,
                after: baseline === null ? null : await tx.snapshot(baseline) });
              continue;
            } catch (error) {
              if (error instanceof SwitchError && error.code === 'lock_lost') throw error;
              // A missing byte snapshot may still allow field restore from state.
            }
          }
          if (input === null) throw new SwitchError('conflict');
          const result = await restoreFields(tx, saved, typeof input === 'string' ? input : decode(input), id);
          conflicts.push(...result.conflicts);
          if (result.unavailable) {
            remaining.push(saved);
            continue;
          }
          const { fields, after } = result;
          if (fields.length) remaining.push({ ...saved, fields, partial: true, baseline: undefined });
          if (fields.length < saved.fields.length) changes.set(file, { file, before, after, private: isPrivate });
        } catch (error) {
          if (error instanceof SwitchError && error.code === 'lock_lost') throw error;
          // Nothing from this file has been staged. Keep every entry for retry.
          remaining.push(saved);
          for (const field of saved.fields) {
            conflicts.push({ agent: id, file, field: field.path.join('.'),
              written: field.secret ? '••••••' : field.writtenValue });
          }
        }
      }
      if (remaining.length) next[id] = { ...state, files: remaining };
      else delete next[id];
    }
    if (changes.size) await tx.commit(agents, next, [...changes.values()]);
    return conflicts;
  }, agent === 'all' ? undefined : agent);
}

export async function drifted(files: SavedFile[]) {
  try {
    if (!Array.isArray(files) || !files.length) return true;
    for (const { file, format, fields, partial } of files) {
      if (partial || !Array.isArray(fields) || !fields.length) return true;
      const bytes = await readBytes(file);
      if (bytes === null) return true;
      const parsed = parseConfig(format, decode(bytes));
      if (fields.some(f => fingerprint(lookup(parsed, f.path)) !== f.written)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

// CLI launches must not acquire a write lock, create directories or run recovery.
export async function readCommittedModel(home: string, id: AgentId): Promise<string | undefined> {
  try {
    const state = await new Transaction(home).readState();
    const saved = state.agents[id];
    if (state.pending || !saved?.files?.length || typeof saved.model !== 'string' || !saved.model.trim()) return;
    if (!await drifted(saved.files)) return saved.model.trim();
  } catch {
    // Missing or malformed state must not block ordinary local CLI use.
    return;
  }
}
