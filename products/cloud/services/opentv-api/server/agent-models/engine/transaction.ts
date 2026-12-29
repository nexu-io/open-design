import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { readdir, rm, rmdir } from 'node:fs/promises';
import { z } from 'zod';
import type { AgentId } from '../types.ts';
import { SwitchError } from '../error.ts';
import { assertLocked, atomicWrite, decode, hash, readBytes, stateDir, withConfigLock } from './io.ts';

const checksum = z.string().regex(/^[0-9a-f]{64}$/);
const snapshotId = z.string().regex(/^[0-9a-f]{64}-[0-9a-f]{64}$/);
const filePath = z.string().refine(file => path.isAbsolute(file) && !file.includes('\0'));
const fieldPath = z.array(z.union([z.string(), z.number().int().nonnegative()])).min(1);
const entry = z.object({
  createdParents: z.array(fieldPath),
  nullParents: z.array(fieldPath).optional(),
  path: fieldPath,
  existed: z.boolean(),
  original: z.unknown().optional(),
  secret: z.boolean().optional(),
  backup: snapshotId.optional(),
  written: checksum,
  writtenValue: z.string().optional(),
  time: z.string().datetime(),
}).strict().refine(f => f.secret ? f.original === undefined && f.writtenValue === undefined
  : f.existed === (f.original !== undefined));
const savedFile = z.object({
  file: filePath,
  format: z.enum(['json', 'jsonc', 'toml', 'yaml']),
  fields: z.array(entry).min(1),
  partial: z.boolean().optional(),
  private: z.boolean().optional(),
  // Missing baseline disables whole-file restore after an intervening user edit.
  baseline: snapshotId.nullable().optional(),
  written: checksum,
}).strict().refine(saved => {
  const prefix = hash(saved.file) + '-';
  return (!saved.baseline || saved.baseline.startsWith(prefix)) &&
    saved.fields.every(field => !field.backup || field.backup.startsWith(prefix));
});
const agentState = z.object({ model: z.string().trim().min(1), files: z.array(savedFile).min(1) }).strict();
const intent = z.object({
  file: filePath,
  before: checksum.nullable(),
  after: checksum.nullable(),
  snapshot: z.string(),
  newParentCount: z.number().int().positive().optional(),
  tempId: z.string().uuid().optional(),
  private: z.boolean().optional(),
}).strict().refine(i => i.before === null ? i.snapshot === '' || i.snapshot === hash(i.file) + '-null'
  : i.snapshot === hash(i.file) + '-' + i.before);
const envelope = z.object({
  // Early development builds wrote the same envelope without a version.
  version: z.literal(1).default(1),
  agents: z.partialRecord(z.enum(['codex', 'claude', 'antigravity', 'opencode', 'hermes']), z.unknown()),
  pending: z.array(intent).optional(),
}).strict();

export type Entry = z.infer<typeof entry>;
export type SavedFile = z.infer<typeof savedFile>;
export type Agents = Partial<Record<AgentId, z.infer<typeof agentState>>>;
type Intent = z.infer<typeof intent>;
type State = { version: 1; agents: Agents; pending?: Intent[] };
type Records = Omit<State, 'version'>;

export interface Change {
  file: string;
  before: Buffer | null;
  after: Buffer | string | null;
  newParentCount?: number;
  private?: boolean;
}

export const digest = (bytes: Buffer | null) => bytes === null ? null : hash(bytes);
export const snapshotName = (change: Change) =>
  hash(change.file) + '-' + digest(change.before);

// Atomic writes can create directories before the first rename. Roll back
// only the recorded depth and stop as soon as a directory is nonempty.
async function removeNewParents({ file, newParentCount = 0 }: Pick<Change, 'file' | 'newParentCount'>) {
  let dir = path.dirname(file);
  for (let i = 0; i < newParentCount && dir !== path.dirname(dir); i++) {
    assertLocked();
    try {
      await rmdir(dir);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOTEMPTY' && code !== 'EEXIST' && code !== 'ENOENT') {
        console.warn('Unable to remove an empty installation directory during rollback.');
      }
      break;
    }
    dir = path.dirname(dir);
  }
}

class Retry extends Error {}

export class Transaction {
  protected privateMode: true | 'required' = true;
  dir: string;
  state: string;
  // Preserve unparseable peers verbatim during a targeted restore.
  invalid: Partial<Record<AgentId, unknown>> = {};

  constructor(home: string, directory = stateDir(home)) {
    this.dir = directory;
    this.state = path.join(this.dir, 'state.json');
  }

  async readState(isolate?: AgentId | 'status'): Promise<State> {
    this.invalid = {};
    const bytes = await readBytes(this.state);
    if (bytes === null) return { version: 1, agents: {} };
    try {
      const state = envelope.parse(JSON.parse(decode(bytes)));
      const agents: Agents = {};
      const privateFiles = new Set<string>();
      for (const id of Object.keys(state.agents) as AgentId[]) {
        const parsed = agentState.safeParse(state.agents[id]);
        if (parsed.success) {
          for (const file of parsed.data.files) {
            if (file.private === undefined && file.fields.some(field => field.secret)) file.private = true;
            if (file.private) privateFiles.add(file.file);
          }
          agents[id] = parsed.data;
        } else if (isolate && isolate !== id) this.invalid[id] = state.agents[id];
        else throw new SwitchError('invalid_state');
      }
      for (const intent of state.pending ?? []) {
        if (intent.private === undefined && privateFiles.has(intent.file)) intent.private = true;
      }
      return { version: state.version, agents, pending: state.pending };
    } catch {
      throw new SwitchError('invalid_state');
    }
  }

  async load(isolate?: AgentId | 'status') {
    const state = await this.readState(isolate);
    if (state.pending) await this.rollback(state);
    return state.agents;
  }

  async save({ agents, pending }: Records) {
    const data = { version: 1, agents: { ...this.invalid, ...agents }, pending };
    const before = digest(await readBytes(this.state));
    await atomicWrite(this.state, JSON.stringify(data, null, 2) + '\n', async () => {
      if (digest(await readBytes(this.state)) !== before) throw new SwitchError('conflict');
    }, this.privateMode);
  }

  backup(name: string) {
    return path.join(this.dir, 'backups', name);
  }

  async snapshot(name: string) {
    const bytes = await readBytes(this.backup(name));
    if (!bytes || !name.endsWith('-' + hash(bytes))) throw new Error('Invalid backup');
    return bytes;
  }

  // Other consumers can retain baselines referenced by their own install records.
  protected async retainedSnapshots(): Promise<string[]> { return []; }

  // Only sweep engine snapshots after the referencing state is durable.
  async collect({ agents, pending }: Records) {
    const invalidRecords = JSON.stringify(this.invalid);
    const keep = new Set(pending?.map(i => i.snapshot));
    for (const name of await this.retainedSnapshots()) keep.add(name);
    for (const agent of Object.values(agents)) {
      for (const file of agent.files) {
        if (file.baseline) keep.add(file.baseline);
        for (const field of file.fields) if (field.backup) keep.add(field.backup);
      }
    }
    for (const name of await readdir(this.backup('')).catch(() => [])) {
      if (!keep.has(name) && snapshotId.safeParse(name).success && !invalidRecords.includes(name)) {
        assertLocked();
        await rm(this.backup(name), { force: true }).catch(() => undefined);
      }
    }
  }

  async rollback({ agents, pending = [] }: Records) {
    const failed: Intent[] = [];
    for (const record of pending.slice().reverse()) {
      assertLocked();
      try {
        const current = digest(await readBytes(record.file));
        // A process can stop after creating the skill directory and staging
        // the first file, before its rename. Never glob for other temp files.
        if (current === null && record.before === null && record.newParentCount && record.tempId) {
          const temp = record.file + '.tmp-' + record.tempId;
          // The journal includes future writes. Only a staged file proves this
          // installation actually reached the directory before interruption.
          if (await readBytes(temp) === null) continue;
          assertLocked();
          await rm(temp);
          await removeNewParents(record);
          continue;
        }
        // Never clobber a concurrent external edit during recovery.
        if (current !== record.after || current === record.before) continue;
        const check = async () => {
          if (digest(await readBytes(record.file)) !== current) throw new SwitchError('conflict');
          assertLocked();
        };
        if (record.before === null) {
          await check();
          await rm(record.file, { force: true });
          await removeNewParents(record);
        } else {
          const bytes = await this.snapshot(record.snapshot);
          await atomicWrite(record.file, bytes, check, record.private && this.privateMode);
        }
      } catch (error) {
        if (error instanceof SwitchError && error.code === 'lock_lost') throw error;
        failed.unshift(record);
      }
    }
    const state = { agents, pending: failed.length ? failed : undefined };
    await this.save(state);
    await this.collect(state);
    if (failed.length) throw new SwitchError('recovery_failed');
  }

  async commit(agents: Agents, next: Agents, changes: Change[], verify?: () => Promise<boolean>) {
    const pending: Intent[] = [];
    let intentSaved = false;
    let applied = 0;
    try {
      for (const change of changes) {
        const { file, before, after } = change;
        const snapshot = snapshotName(change);
        if (before !== null) {
          const target = this.backup(snapshot);
          const existing = await readBytes(target);
          if (existing && !existing.equals(before)) throw new Error('Invalid backup');
          if (!existing) {
            await atomicWrite(target, before, async () => {
              if (await readBytes(target)) throw new SwitchError('conflict');
            }, this.privateMode);
          }
        }
        pending.push({ file, before: digest(before), after: after === null ? null : hash(after),
          snapshot, private: change.private, newParentCount: change.newParentCount,
          tempId: change.newParentCount ? randomUUID() : undefined });
      }
      await this.save({ agents, pending });
      intentSaved = true;
      for (const { file, before, after, private: isPrivate } of changes) {
        const check = async () => {
          if (digest(await readBytes(file)) !== digest(before)) throw new Retry();
          assertLocked();
        };
        if (after === null) {
          await check();
          await rm(file, { force: true });
        } else {
          await atomicWrite(file, after, check, isPrivate && this.privateMode, undefined, pending[applied].tempId);
        }
        applied++;
      }
      if (verify && !await verify()) throw new SwitchError('write_failed');
      await this.save({ agents: next });
    } catch (error) {
      assertLocked();
      if (intentSaved) {
        if (changes[applied]?.newParentCount) await removeNewParents(changes[applied]);
        await this.rollback({ agents, pending: pending.slice(0, applied) });
      } else await this.collect({ agents });
      throw error;
    }
    await this.collect({ agents: next });
  }
}

export function locked<T>(home: string, work: (tx: Transaction, agents: Agents) => Promise<T>,
  isolate?: AgentId | 'status') {
  return withConfigLock(home, async () => {
    const tx = new Transaction(home);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await work(tx, await tx.load(isolate));
      } catch (error) {
        if (!(error instanceof Retry)) throw error;
      }
    }
    throw new SwitchError('conflict');
  });
}
