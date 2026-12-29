import { unlink } from 'node:fs/promises';
import { z } from 'zod';
import { managedConfigPath, readConfigBytes, writePrivateConfig } from './providers/private-config.ts';

export const PENDING_RECHARGE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_WORKSPACES = 32;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Zero-PII record: never store user identifiers, tokens, emails, or checkout URLs.
const pendingRechargeRecordSchema = z.object({
  workspaceId: z.string().min(1).max(256),
  operationId: z.string().regex(UUID_RE),
  clientOperationId: z.string().regex(UUID_RE).optional(),
  amountUsd: z.number().int().positive().optional(),
  expectedBonusCents: z.number().int().nonnegative().optional(),
  updatedAt: z.number().int().positive(),
}).strict();

const pendingRechargeFileSchema = z.object({
  entries: z.array(pendingRechargeRecordSchema),
}).strict();

export type PendingRechargeRecord = z.infer<typeof pendingRechargeRecordSchema>;

export interface PendingRechargeStore {
  read(workspaceId: string, now?: number): Promise<PendingRechargeRecord | null>;
  save(record: PendingRechargeRecord): Promise<void>;
  clearIfMatches(workspaceId: string, operationId: string): Promise<void>;
}

async function readRawEntries(filePath: string): Promise<PendingRechargeRecord[]> {
  try {
    const bytes = await readConfigBytes(filePath);
    if (!bytes) return [];
    const parsedJson: unknown = JSON.parse(bytes.toString('utf8'));
    const multi = pendingRechargeFileSchema.safeParse(parsedJson);
    if (multi.success) return multi.data.entries;
    // Backward compatibility with legacy single-record format `{ workspaceId, operationId, updatedAt }`.
    const single = pendingRechargeRecordSchema.safeParse(parsedJson);
    return single.success ? [single.data] : [];
  } catch {
    // fail-open: missing, symlinked, or corrupted pending-recharge state must never block billing requests.
    return [];
  }
}

function pruneEntries(entries: PendingRechargeRecord[], now: number): PendingRechargeRecord[] {
  const byWorkspace = new Map<string, PendingRechargeRecord>();
  for (const entry of entries) {
    if (now - entry.updatedAt >= PENDING_RECHARGE_MAX_AGE_MS) continue;
    const existing = byWorkspace.get(entry.workspaceId);
    if (!existing || entry.updatedAt >= existing.updatedAt) {
      byWorkspace.set(entry.workspaceId, entry);
    }
  }
  const active = [...byWorkspace.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  return active.slice(0, MAX_PENDING_WORKSPACES);
}

async function safeUnlink(filePath: string): Promise<void> {
  try {
    await unlink(filePath);
  } catch {
    // fail-open: ignore already-removed or unremovable pending-recharge files.
  }
}

async function writeEntries(filePath: string, entries: PendingRechargeRecord[]): Promise<void> {
  if (entries.length === 0) {
    await safeUnlink(filePath);
    return;
  }
  try {
    // Uses private-config helpers: symlink-safe parent & file checks, private directory ACLs,
    // 0o600 temp file with Windows ACL, fsync, and renameWithRetry for Windows Defender lock safety.
    await writePrivateConfig(filePath, JSON.stringify({ entries }), managedConfigPath(filePath));
  } catch {
    // fail-open: local pending-recharge persistence is best-effort and must not fail checkout.
  }
}

export function createPendingRechargeStore(filePath: string): PendingRechargeStore {
  let queue: Promise<unknown> = Promise.resolve();
  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const next = queue.then(task, task);
    queue = next.then(
      () => undefined,
      () => {
        // fail-open: keep queue healthy even if an unexpected error escapes a store operation.
        return undefined;
      },
    );
    return next;
  }

  return {
    read(workspaceId: string, now = Date.now()): Promise<PendingRechargeRecord | null> {
      return serialize(async () => {
        const raw = await readRawEntries(filePath);
        if (raw.length === 0) return null;
        const active = pruneEntries(raw, now);
        if (active.length !== raw.length) {
          await writeEntries(filePath, active);
        }
        return active.find(entry => entry.workspaceId === workspaceId) ?? null;
      });
    },

    save(record: PendingRechargeRecord): Promise<void> {
      return serialize(async () => {
        const parsed = pendingRechargeRecordSchema.safeParse(record);
        if (!parsed.success) return;
        const now = Math.max(Date.now(), parsed.data.updatedAt);
        const existing = await readRawEntries(filePath);
        const merged = pruneEntries(
          [...existing.filter(entry => entry.workspaceId !== parsed.data.workspaceId), parsed.data],
          now,
        );
        await writeEntries(filePath, merged);
      });
    },

    clearIfMatches(workspaceId: string, operationId: string): Promise<void> {
      return serialize(async () => {
        const raw = await readRawEntries(filePath);
        if (raw.length === 0) return;
        const normalizedOp = operationId.toLowerCase();
        const remaining = pruneEntries(
          raw.filter(
            entry => !(entry.workspaceId === workspaceId && entry.operationId.toLowerCase() === normalizedOp),
          ),
          Date.now(),
        );
        if (remaining.length !== raw.length) {
          await writeEntries(filePath, remaining);
        }
      });
    },
  };
}
