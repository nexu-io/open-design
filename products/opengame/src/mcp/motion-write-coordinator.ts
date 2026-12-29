import { createHash } from 'node:crypto';
import { CloudError, isCloudError } from '../contracts/errors.ts';

export interface MotionVersionLocks {
  readonly expectedRevision: string;
  readonly expectedVersionId: string;
}

export interface MotionVersionTransition {
  readonly prevRevision: string;
  readonly prevVersionId: string;
  readonly nextRevision: string;
  readonly nextVersionId: string;
  /**
   * Normalized project-relative paths touched by this commit.
   * `null` denotes an opaque / whole-project mutation (e.g. `params.edit`, `textEdits`,
   * `restore_version`, metadata updates) that must block fast-forwarding for any subsequent write.
   */
  readonly touchedPaths: ReadonlySet<string> | null;
  readonly at: number;
}

export interface MotionLockResolution {
  readonly locks: MotionVersionLocks;
  readonly fastForwarded: boolean;
}

export interface MotionWriteCoordinatorOptions {
  readonly ttlMs?: number;
  readonly maxProjects?: number;
  readonly maxTransitionsPerProject?: number;
  readonly now?: () => number;
}

export type MotionRequestIdPrefix = 'auto-fw' | 'auto-exp' | 'auto-cv';

const DEFAULT_TTL_MS = 120_000;
const DEFAULT_MAX_PROJECTS = 128;
const DEFAULT_MAX_TRANSITIONS_PER_PROJECT = 24;

/** Normalize a Motion project-relative path for disjoint-write comparison. */
export function normalizeMotionTrackedPath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
}

/**
 * Extract the exact set of file paths written by a pure `files` upsert batch.
 * Returns `null` whenever an opaque mutation is present or any file entry lacks a valid path,
 * signaling that optimistic-lock fast-forwarding must NOT be attempted.
 */
export function extractDisjointFileWritePaths(
  files: unknown,
  hasOpaqueMutation: boolean,
): ReadonlySet<string> | null {
  if (hasOpaqueMutation || !Array.isArray(files) || files.length === 0) return null;
  const paths = new Set<string>();
  for (const entry of files) {
    if (!entry || typeof entry !== 'object') return null;
    const rawPath = (entry as { path?: unknown }).path;
    if (typeof rawPath !== 'string') return null;
    const normalized = normalizeMotionTrackedPath(rawPath);
    if (!normalized) return null;
    paths.add(normalized);
  }
  return paths.size > 0 ? paths : null;
}

/** Read committed `{ revision, versionId }` from a Motion project mutation response. */
export function extractCommittedVersionState(result: Record<string, unknown>): MotionVersionLocks | null {
  const revision = typeof result.revision === 'string' && result.revision.trim()
    ? result.revision.trim()
    : undefined;
  const nestedVersion = result.version && typeof result.version === 'object'
    ? (result.version as Record<string, unknown>)
    : undefined;
  const versionIdCandidates = [
    nestedVersion?.versionId,
    result.currentVersionId,
    result.versionId,
  ];
  const versionId = versionIdCandidates.find(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  )?.trim();
  if (!revision || !versionId) return null;
  return { expectedRevision: revision, expectedVersionId: versionId };
}

/**
 * Synthesize a deterministic, payload-scoped idempotency key when an agent omits `requestId`.
 * Exact network/tool retries produce the identical key (preserving idempotency), while modified
 * follow-up payloads produce a distinct key (preventing false `REQUEST_ID_CONFLICT` errors).
 */
export function synthesizeMotionRequestId(prefix: MotionRequestIdPrefix, payload: unknown): string {
  const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 24);
  return `${prefix}-${digest}`;
}

/**
 * Enrich Motion optimistic-concurrency and idempotency-key conflicts with actionable recovery hints
 * so agents can retry immediately without wasting an extra `project_read` or repeating the same key.
 */
export function enrichMotionMutationError(error: unknown): unknown {
  if (!isCloudError(error)) return error;
  const details = error.details && typeof error.details === 'object'
    ? (error.details as Record<string, unknown>)
    : undefined;

  if (error.code === 'VERSION_CONFLICT' && details) {
    const rev = typeof details.currentRevision === 'string' && details.currentRevision.trim()
      ? details.currentRevision.trim()
      : undefined;
    const ver = typeof details.currentVersionId === 'string' && details.currentVersionId.trim()
      ? details.currentVersionId.trim()
      : undefined;
    if ((rev || ver) && !error.message.includes('currentRevision=') && !error.message.includes('currentVersionId=')) {
      const parts: string[] = [];
      if (rev) parts.push(`currentRevision="${rev}"`);
      if (ver) parts.push(`currentVersionId="${ver}"`);
      return new CloudError(
        error.code,
        `${error.message} Latest project lock: ${parts.join(', ')}.`,
        { status: error.status, applied: error.applied, details: error.details },
      );
    }
  }

  if (error.code === 'REQUEST_ID_CONFLICT' && !error.message.toLowerCase().includes('omit requestid')) {
    const sep = error.message.trimEnd().endsWith('.') ? ' ' : '. ';
    return new CloudError(
      error.code,
      `${error.message.trimEnd()}${sep}Omit requestId (cloud auto-generates a payload-scoped key) or pass a fresh unique requestId when changing content or options.`,
      { status: error.status, applied: error.applied, details: error.details },
    );
  }

  return error;
}

function setsOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of smaller) {
    if (larger.has(item)) return true;
  }
  return false;
}

/**
 * Coordinates in-process Motion project mutations to eliminate self-inflicted parallel-write
 * `VERSION_CONFLICT` cascades while strictly preserving optimistic concurrency against overlapping
 * writes, opaque mutations, and out-of-band external edits.
 *
 * Extensible across any Motion mutation (`opendesign_file_write`, `canvas`, `restore_version`,
 * `export`, etc.) by routing mutations through `enqueue()` or `runCoordinatedWrite()`.
 */
export class MotionWriteCoordinator {
  private readonly ttlMs: number;
  private readonly maxProjects: number;
  private readonly maxTransitionsPerProject: number;
  private readonly now: () => number;
  private readonly queues = new Map<string, Promise<void>>();
  private readonly transitions = new Map<string, MotionVersionTransition[]>();

  constructor(options: MotionWriteCoordinatorOptions = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.maxProjects = Math.max(1, options.maxProjects ?? DEFAULT_MAX_PROJECTS);
    this.maxTransitionsPerProject = Math.max(1, options.maxTransitionsPerProject ?? DEFAULT_MAX_TRANSITIONS_PER_PROJECT);
    this.now = options.now ?? (() => Date.now());
  }

  /** Serialize async operations targeting the same Motion project in strict FIFO order. */
  async enqueue<T>(projectId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(projectId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const nextTail = previous.then(() => gate);
    this.queues.set(projectId, nextTail);

    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.queues.get(projectId) === nextTail) {
        this.queues.delete(projectId);
      }
    }
  }

  /** Record a committed in-process version transition for safe disjoint lock fast-forwarding. */
  recordTransition(projectId: string, transition: Omit<MotionVersionTransition, 'at'>): void {
    const prevRevision = transition.prevRevision.trim();
    const prevVersionId = transition.prevVersionId.trim();
    const nextRevision = transition.nextRevision.trim();
    const nextVersionId = transition.nextVersionId.trim();
    if (!prevRevision || !prevVersionId || !nextRevision || !nextVersionId) return;
    if (prevRevision === nextRevision && prevVersionId === nextVersionId) return;

    const now = this.now();
    const existing = this.pruneProjectTransitions(projectId, now);
    existing.push({
      prevRevision,
      prevVersionId,
      nextRevision,
      nextVersionId,
      touchedPaths: transition.touchedPaths ? new Set(transition.touchedPaths) : null,
      at: now,
    });
    if (existing.length > this.maxTransitionsPerProject) {
      existing.splice(0, existing.length - this.maxTransitionsPerProject);
    }

    // Refresh LRU order and bound total tracked projects.
    this.transitions.delete(projectId);
    this.transitions.set(projectId, existing);
    while (this.transitions.size > this.maxProjects) {
      const oldestKey = this.transitions.keys().next().value;
      if (oldestKey === undefined) break;
      this.transitions.delete(oldestKey);
    }
  }

  /**
   * Advance `(expectedRevision, expectedVersionId)` across consecutive recent in-process commits
   * ONLY when every skipped commit touched file paths completely disjoint from `targetPaths`.
   * Never advances past opaque edits, overlapping file paths, expired transitions, or external edits.
   */
  resolveOptimisticLocks(
    projectId: string,
    locks: MotionVersionLocks,
    targetPaths: ReadonlySet<string> | null,
  ): MotionLockResolution {
    if (!targetPaths || targetPaths.size === 0) {
      return { locks, fastForwarded: false };
    }
    const history = this.pruneProjectTransitions(projectId, this.now());
    if (history.length === 0) {
      return { locks, fastForwarded: false };
    }

    let expectedRevision = locks.expectedRevision.trim();
    let expectedVersionId = locks.expectedVersionId.trim();
    let fastForwarded = false;

    for (const step of history) {
      if (step.prevRevision !== expectedRevision || step.prevVersionId !== expectedVersionId) {
        continue;
      }
      if (!step.touchedPaths || setsOverlap(step.touchedPaths, targetPaths)) {
        break;
      }
      expectedRevision = step.nextRevision;
      expectedVersionId = step.nextVersionId;
      fastForwarded = true;
    }

    return {
      locks: { expectedRevision, expectedVersionId },
      fastForwarded,
    };
  }

  /**
   * Execute a Motion project mutation under per-project serialization, safe disjoint lock
   * fast-forwarding, transition recording, and actionable conflict error enrichment.
   */
  async runCoordinatedWrite<T extends Record<string, unknown>>(input: {
    projectId: string;
    locks: MotionVersionLocks;
    targetPaths: ReadonlySet<string> | null;
    execute: (resolvedLocks: MotionVersionLocks) => Promise<T>;
  }): Promise<T> {
    return this.enqueue(input.projectId, async () => {
      const { locks: resolvedLocks } = this.resolveOptimisticLocks(
        input.projectId,
        input.locks,
        input.targetPaths,
      );
      try {
        const result = await input.execute(resolvedLocks);
        if (result.replayed !== true) {
          const next = extractCommittedVersionState(result);
          if (next) {
            this.recordTransition(input.projectId, {
              prevRevision: resolvedLocks.expectedRevision,
              prevVersionId: resolvedLocks.expectedVersionId,
              nextRevision: next.expectedRevision,
              nextVersionId: next.expectedVersionId,
              touchedPaths: input.targetPaths,
            });
          }
        }
        return result;
      } catch (error) {
        throw enrichMotionMutationError(error);
      }
    });
  }

  /** Clear all tracked transition history (for isolated unit tests). */
  clear(): void {
    this.transitions.clear();
  }

  private pruneProjectTransitions(projectId: string, now: number): MotionVersionTransition[] {
    const list = this.transitions.get(projectId);
    if (!list || list.length === 0) return [];
    const fresh = list.filter(item => now - item.at <= this.ttlMs);
    if (fresh.length === 0) {
      this.transitions.delete(projectId);
      return [];
    }
    if (fresh.length !== list.length) {
      this.transitions.set(projectId, fresh);
    }
    return fresh;
  }
}

export const defaultMotionWriteCoordinator = new MotionWriteCoordinator();
