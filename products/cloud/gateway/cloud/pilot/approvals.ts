/**
 * OPEND-6604 / OPEND-6792 v1.2: paid media approval reconciliation loop over Pilot SDK 0.8.0.
 *
 * Bridges Pilot's durable `pilot_media_approvals` state machine (`getTurnApprovals`, `decideApproval`)
 * to OpenGame's `SuperAgentApproval` cards and persistent `paid_media_approval` tool receipts.
 */
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  ApprovalDecisionInput,
  ApprovalDecisionReceipt,
  MediaApprovalRecord,
  MediaApprovalStatus,
  TurnApprovalsSnapshot,
  WatchApprovalsEvent,
} from '@powerformer-internal/pilot-sdk';
import {
  APPROVAL_CONNECTION_MESSAGE,
  formatSuperAgentUsd,
  superAgentCreditsToUsd,
  type SuperAgentApproval,
  type SuperAgentApprovalBatchItem,
  type SuperAgentMessage,
  type SuperAgentPilotInput,
} from '../../../shared/super-agent.ts';
import { CloudTurnError } from './models.ts';
import type { PilotInputClient } from './run.ts';

type Scope = Pick<SuperAgentPilotInput, 'sessionId' | 'requestId'>;

export interface PilotApprovalSdk {
  getTurnApprovals(
    scope: Scope,
    options: { sinceRevision?: number; signal: AbortSignal },
  ): Promise<WatchApprovalsEvent>;
  decideApproval(
    scope: Scope,
    approvalId: string,
    decision: ApprovalDecisionInput,
    signal: AbortSignal,
  ): Promise<ApprovalDecisionReceipt>;
}

const VALID_STATUSES = new Set<MediaApprovalStatus>([
  'pending',
  'approved',
  'declined',
  'expired',
  'cancelled',
  'superseded',
  'executing',
  'consumed',
  'failed_before_submit',
]);

const CONFLICT_CODES = new Set([
  'approval_conflict',
  'approval_terminal',
  'approval_revision_conflict',
]);

export function pilotApprovalEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.OPENGAME_PILOT_MEDIA_APPROVALS?.trim().toLowerCase();
  return raw !== '0' && raw !== 'false';
}

export function createPilotApprovalSdk(client: PilotInputClient): PilotApprovalSdk | undefined {
  if (typeof client.getTurnApprovals !== 'function' || typeof client.decideApproval !== 'function') {
    return undefined;
  }
  const getTurnApprovals = client.getTurnApprovals.bind(client);
  const decideApproval = client.decideApproval.bind(client);
  return {
    getTurnApprovals(scope, options) {
      return getTurnApprovals(scope.sessionId, scope.requestId, options);
    },
    decideApproval(scope, approvalId, decision, signal) {
      return decideApproval(scope.sessionId, approvalId, decision, signal);
    },
  };
}

export { APPROVAL_CONNECTION_MESSAGE };
export const PILOT_APPROVAL_REQUEST_TIMEOUT_MS = 5_000;
const unavailable = () => new CloudTurnError(503, 'PILOT_APPROVAL_UNAVAILABLE', APPROVAL_CONNECTION_MESSAGE);
const noLongerPending = () => new CloudTurnError(409, 'APPROVAL_NOT_PENDING', 'Approval is no longer pending');
const forbidden = () => new CloudTurnError(403, 'APPROVAL_FORBIDDEN', 'Only the turn owner can decide this approval');

const CARD_PREFIX = 'pilot-approval:';
const BATCH_CARD_PREFIX = 'pilot-approval:batch:';
const BATCH_DECISION_CONCURRENCY = 4;
const MAX_KNOWN_BATCHES = 100;
export const isPilotApprovalCardId = (id: unknown): id is string => typeof id === 'string' && id.startsWith(CARD_PREFIX);
export const isPilotBatchApprovalCardId = (id: unknown): id is string => typeof id === 'string' && id.startsWith(BATCH_CARD_PREFIX);
const decisionSummary = (accepted: boolean) => (accepted ? 'Paid media approved.' : 'Paid media declined.');

export const hasPilotApprovalReceipt = (messages: SuperAgentMessage[], id: string, accepted: boolean): boolean =>
  messages.some(message => message.id === id && message.toolEvent?.tool === 'paid_media_approval'
    && message.toolEvent.summary === decisionSummary(accepted));

function isApprovedStatus(status: MediaApprovalStatus): boolean {
  return status === 'approved' || status === 'executing' || status === 'consumed';
}

function matchesDecision(status: MediaApprovalStatus, accepted: boolean): boolean {
  return accepted ? isApprovedStatus(status) : status === 'declined';
}

function parseExpiresAtMs(value: string): number {
  if (typeof value !== 'string' || !value) return Number.NaN;
  return Date.parse(value);
}

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function isApprovalConflictError(error: unknown): boolean {
  if (error instanceof CloudTurnError && error.status === 409) return true;
  const code = errorCode(error);
  return code !== undefined && CONFLICT_CODES.has(code);
}

type NormalizedMediaKind = 'image' | 'video' | 'audio' | 'media';

function normalizeMediaKind(mediaKind: unknown): NormalizedMediaKind {
  if (typeof mediaKind !== 'string') return 'media';
  const normalized = mediaKind.trim().toLowerCase();
  if (normalized === 'image' || normalized === 'video' || normalized === 'audio') return normalized;
  return 'media';
}

function approvalTitle(mediaKind: unknown): string {
  const normalized = normalizeMediaKind(mediaKind);
  if (normalized === 'image') return 'Generate image';
  if (normalized === 'video') return 'Generate video';
  if (normalized === 'audio') return 'Generate audio';
  return 'Generate media';
}

function extractRecordLabel(item: MediaApprovalRecord): string | undefined {
  const summary = item.summary;
  if (!summary || typeof summary !== 'object') return undefined;
  for (const key of ['title', 'label', 'name', 'targetFilename', 'filename', 'prompt'] as const) {
    const val = summary[key];
    if (typeof val === 'string' && val.trim()) {
      const compact = val.replace(/\s+/g, ' ').trim();
      return compact.length > 80 ? `${compact.slice(0, 79)}…` : compact;
    }
  }
  return undefined;
}

function cardId(scope: Scope, item: MediaApprovalRecord): string {
  // Bind the click to the quote displayed on the card, not merely an operation ID.
  const binding = [scope.sessionId, scope.requestId, item.approvalId, item.model, item.quote.credits, item.expiresAt];
  return CARD_PREFIX + createHash('sha256').update(JSON.stringify(binding)).digest('hex');
}

function sortedByApprovalId(items: readonly MediaApprovalRecord[]): MediaApprovalRecord[] {
  return [...items].sort((a, b) => a.approvalId.localeCompare(b.approvalId));
}

function batchCardId(scope: Scope, items: readonly MediaApprovalRecord[]): string {
  // Cryptographically bind the batch decision to the exact set of operations, models, quotes, and expirations shown.
  const sorted = sortedByApprovalId(items);
  const binding = [
    scope.sessionId,
    scope.requestId,
    ...sorted.map(item => [item.approvalId, item.model, item.quote.credits, item.expiresAt]),
  ];
  return BATCH_CARD_PREFIX + createHash('sha256').update(JSON.stringify(binding)).digest('hex');
}

function earliestExpiresAt(items: readonly MediaApprovalRecord[]): string {
  let best = items[0].expiresAt;
  let bestMs = parseExpiresAtMs(best);
  for (let i = 1; i < items.length; i++) {
    const ms = parseExpiresAtMs(items[i].expiresAt);
    if (ms < bestMs) {
      bestMs = ms;
      best = items[i].expiresAt;
    }
  }
  return best;
}

function formatBatchTarget(items: readonly MediaApprovalRecord[]): string {
  const models: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!seen.has(item.model)) {
      seen.add(item.model);
      models.push(item.model);
    }
  }
  const head = models[0] ?? 'media';
  return models.length > 1
    ? `${items.length} × ${head} (+${models.length - 1})`
    : `${items.length} × ${head}`;
}

function formatBatchDetail(
  mediaKind: NormalizedMediaKind,
  items: readonly MediaApprovalRecord[],
  totalUsd: number,
  expiresAt: string,
): string {
  const lines = [
    `Batch approval (${items.length} ${mediaKind} requests · Total: ${formatSuperAgentUsd(totalUsd)})`,
    `Expires at: ${expiresAt}`,
    ...items.map((item, idx) => {
      const label = extractRecordLabel(item);
      const itemUsd = superAgentCreditsToUsd(item.quote.credits);
      return `${idx + 1}. ${item.model} — ${formatSuperAgentUsd(itemUsd)}${label ? ` — ${label}` : ''}`;
    }),
  ];
  return lines.join('\n');
}

function toCard(scope: Scope, item: MediaApprovalRecord): SuperAgentApproval {
  const label = extractRecordLabel(item);
  return {
    id: cardId(scope, item),
    kind: 'generation',
    title: approvalTitle(item.mediaKind),
    detail: label ? `${label}\nExpires at: ${item.expiresAt}` : '',
    estimatedCredits: item.quote.credits,
    estimatedUsd: superAgentCreditsToUsd(item.quote.credits),
    target: item.model,
    singleUse: true,
    expiresAt: item.expiresAt,
  };
}

function toBatchCard(
  scope: Scope,
  mediaKind: NormalizedMediaKind,
  items: readonly MediaApprovalRecord[],
): { card: SuperAgentApproval; sorted: MediaApprovalRecord[] } {
  const sorted = sortedByApprovalId(items);
  const totalCredits = sorted.reduce((sum, item) => sum + item.quote.credits, 0);
  const totalUsd = superAgentCreditsToUsd(totalCredits);
  const expiresAt = earliestExpiresAt(sorted);
  const batchItems: SuperAgentApprovalBatchItem[] = sorted.map(item => {
    const label = extractRecordLabel(item);
    return {
      id: item.approvalId,
      model: item.model,
      credits: item.quote.credits,
      usd: superAgentCreditsToUsd(item.quote.credits),
      ...(label ? { label } : {}),
      expiresAt: item.expiresAt,
    };
  });
  return {
    sorted,
    card: {
      id: batchCardId(scope, sorted),
      kind: 'generation',
      title: approvalTitle(mediaKind),
      detail: formatBatchDetail(mediaKind, sorted, totalUsd, expiresAt),
      estimatedCredits: totalCredits,
      estimatedUsd: totalUsd,
      target: formatBatchTarget(sorted),
      singleUse: true,
      expiresAt,
      batchCount: sorted.length,
      batchItems,
    },
  };
}

/**
 * Group same-turn concurrent pending approvals by normalized modality (`image`, `video`, `audio`, `media`).
 * A modality with 1 pending item emits a standard single card; >= 2 pending items merge into one
 * quote-bound batch card so the user confirms all listed requests in a single click (OPEND-8434).
 */
function groupPendingByModality(
  items: readonly MediaApprovalRecord[],
): Array<{ mediaKind: NormalizedMediaKind; items: MediaApprovalRecord[] }> {
  const groups = new Map<NormalizedMediaKind, MediaApprovalRecord[]>();
  for (const item of items) {
    const key = normalizeMediaKind(item.mediaKind);
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  return Array.from(groups.entries(), ([mediaKind, group]) => ({ mediaKind, items: group }));
}

function validateRecord(item: MediaApprovalRecord): MediaApprovalRecord {
  if (
    !item
    || typeof item.approvalId !== 'string' || !item.approvalId
    || !Number.isSafeInteger(item.revision) || item.revision < 1
    || !VALID_STATUSES.has(item.status)
    || typeof item.model !== 'string' || !item.model || item.model.length > 200
    || !Number.isFinite(item.quote?.credits) || item.quote.credits < 0
    || !Number.isFinite(parseExpiresAtMs(item.expiresAt))
  ) {
    throw unavailable();
  }
  return item;
}

function validateEvent(value: WatchApprovalsEvent): WatchApprovalsEvent {
  if (!value || typeof value !== 'object') throw unavailable();
  if (!Number.isSafeInteger(value.approvalsRevision) || value.approvalsRevision < 0) throw unavailable();
  if ('unchanged' in value && value.unchanged === true) return value;
  const snapshot = value as TurnApprovalsSnapshot;
  if (!Array.isArray(snapshot.approvals)) throw unavailable();
  const ids = new Set<string>();
  for (const item of snapshot.approvals) {
    validateRecord(item);
    if (ids.has(item.approvalId)) throw unavailable();
    ids.add(item.approvalId);
  }
  return snapshot;
}

function validateReceipt(value: ApprovalDecisionReceipt): ApprovalDecisionReceipt {
  if (!value || typeof value !== 'object') throw unavailable();
  if (!Number.isSafeInteger(value.approvalsRevision) || value.approvalsRevision < 0) throw unavailable();
  validateRecord(value.approval);
  return value;
}

/** An abort also bounds SDK calls that fail to observe their signal. */
async function bounded<T>(signal: AbortSignal, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(unavailable());
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([call(signal), cancelled]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export type PilotApprovalView = { pending: SuperAgentApproval[]; receipts: SuperAgentMessage[]; unavailable: boolean };

type NormalizedSnapshot = {
  approvalsRevision: number;
  consentRevision: number;
  approvals: MediaApprovalRecord[];
};

/** One input, one independent polling loop; decision and list responses cannot overwrite each other out of order. */
export class PilotApprovalLoop {
  private readonly pollController = new AbortController();
  private readonly pollSignal: AbortSignal;
  private readonly decisionSignal: AbortSignal;
  private closed = false;
  private tail: Promise<unknown> = Promise.resolve();
  private current?: NormalizedSnapshot;
  private readonly knownBatches = new Map<string, ReadonlyArray<{ approvalId: string; itemCardId: string }>>();
  private readonly decidedBatchReceipts = new Map<string, { approvalIds: readonly string[]; accepted: boolean }>();
  private readonly polling: Promise<void>;

  private readonly options: {
    sdk: PilotApprovalSdk;
    scope: Scope;
    publish: (view: PilotApprovalView) => Promise<void>;
    mayDecide: (accepted: boolean) => Promise<boolean>;
    parent: AbortSignal;
    intervalMs?: number;
    timeoutMs?: number;
  };

  constructor(options: PilotApprovalLoop['options']) {
    this.options = options;
    this.decisionSignal = options.parent;
    this.pollSignal = AbortSignal.any([options.parent, this.pollController.signal]);
    this.polling = this.watch();
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const pending = this.tail.then(run);
    this.tail = pending.catch(() => {});
    return pending;
  }

  private async read(signal: AbortSignal, full = false): Promise<NormalizedSnapshot> {
    const sinceRevision = full ? undefined : this.current?.approvalsRevision;
    const event = validateEvent(await bounded(
      AbortSignal.any([signal, AbortSignal.timeout(this.options.timeoutMs ?? PILOT_APPROVAL_REQUEST_TIMEOUT_MS)]),
      attempt => this.options.sdk.getTurnApprovals(this.options.scope, { sinceRevision, signal: attempt }),
    ));
    if (this.current && event.approvalsRevision < this.current.approvalsRevision) throw unavailable();
    if ('unchanged' in event && event.unchanged === true) {
      if (!this.current) {
        return this.read(signal, true);
      }
      return {
        approvalsRevision: event.approvalsRevision,
        consentRevision: typeof event.consentRevision === 'number' ? event.consentRevision : this.current.consentRevision,
        approvals: this.current.approvals,
      };
    }
    const snapshot = event as TurnApprovalsSnapshot;
    return {
      approvalsRevision: snapshot.approvalsRevision,
      consentRevision: typeof snapshot.consentRevision === 'number' ? snapshot.consentRevision : 0,
      approvals: [...snapshot.approvals],
    };
  }

  private rememberBatch(id: string, sorted: readonly MediaApprovalRecord[]) {
    if (this.knownBatches.has(id)) return;
    if (this.knownBatches.size >= MAX_KNOWN_BATCHES) {
      const oldest = this.knownBatches.keys().next().value;
      if (oldest !== undefined) this.knownBatches.delete(oldest);
    }
    this.knownBatches.set(
      id,
      sorted.map(item => ({ approvalId: item.approvalId, itemCardId: cardId(this.options.scope, item) })),
    );
  }

  private async apply(snapshot: NormalizedSnapshot) {
    this.current = snapshot;
    const now = Date.now();
    const activePending = snapshot.approvals.filter(
      item => item.status === 'pending' && parseExpiresAtMs(item.expiresAt) > now,
    );
    const pending: SuperAgentApproval[] = [];
    for (const { mediaKind, items } of groupPendingByModality(activePending)) {
      if (items.length === 1) {
        pending.push(toCard(this.options.scope, items[0]));
      } else {
        const { card, sorted } = toBatchCard(this.options.scope, mediaKind, items);
        this.rememberBatch(card.id, sorted);
        pending.push(card);
      }
    }

    const byApprovalId = new Map(snapshot.approvals.map(item => [item.approvalId, item]));
    const coveredByBatchReceipt = new Set<string>();
    const receipts: SuperAgentMessage[] = [];
    for (const [batchId, entry] of this.decidedBatchReceipts.entries()) {
      const records = entry.approvalIds.map(aid => byApprovalId.get(aid));
      if (records.every((record): record is MediaApprovalRecord => Boolean(record && matchesDecision(record.status, entry.accepted)))) {
        for (const aid of entry.approvalIds) coveredByBatchReceipt.add(aid);
        const summary = decisionSummary(entry.accepted);
        receipts.push({
          id: batchId,
          role: 'tool',
          text: summary,
          createdAt: now,
          toolEvent: {
            callId: batchId,
            tool: 'paid_media_approval',
            label: 'Paid media approval',
            status: 'completed',
            summary,
            startedAt: now,
            finishedAt: now,
          },
        });
      }
    }
    for (const item of snapshot.approvals) {
      if (coveredByBatchReceipt.has(item.approvalId)) continue;
      const approved = isApprovedStatus(item.status);
      const declined = item.status === 'declined';
      if (!approved && !declined) continue;
      const id = cardId(this.options.scope, item);
      const summary = decisionSummary(approved);
      receipts.push({
        id,
        role: 'tool',
        text: summary,
        createdAt: now,
        toolEvent: {
          callId: id,
          tool: 'paid_media_approval',
          label: 'Paid media approval',
          status: 'completed',
          summary,
          startedAt: now,
          finishedAt: now,
        },
      });
    }

    await this.options.publish({
      pending,
      receipts,
      unavailable: false,
    });
  }

  private async degraded() {
    await this.options.publish({ pending: [], receipts: [], unavailable: true });
  }

  private async watch() {
    while (!this.pollSignal.aborted) {
      await this.serial(async () => {
        if (this.pollSignal.aborted) return;
        try {
          await this.apply(await this.read(this.pollSignal));
        } catch {
          if (!this.pollSignal.aborted) await this.degraded();
        }
      }).catch(() => {});
      await delay(this.options.intervalMs ?? 1_000, undefined, { signal: this.pollSignal }).catch(() => {});
    }
  }

  private async canDecide(accepted: boolean): Promise<boolean> {
    try {
      return !this.decisionSignal.aborted && await this.options.mayDecide(accepted) && !this.decisionSignal.aborted;
    } catch {
      throw unavailable();
    }
  }

  private resolveBatchRecords(snapshot: NormalizedSnapshot, batchId: string): MediaApprovalRecord[] | undefined {
    const now = Date.now();
    const activePending = snapshot.approvals.filter(
      item => item.status === 'pending' && parseExpiresAtMs(item.expiresAt) > now,
    );
    for (const { items } of groupPendingByModality(activePending)) {
      if (items.length < 2) continue;
      const sorted = sortedByApprovalId(items);
      if (batchCardId(this.options.scope, sorted) === batchId) {
        this.rememberBatch(batchId, sorted);
        return sorted;
      }
    }
    const remembered = this.knownBatches.get(batchId);
    if (!remembered) return undefined;
    const byId = new Map(snapshot.approvals.map(item => [item.approvalId, item]));
    const resolved: MediaApprovalRecord[] = [];
    for (const member of remembered) {
      const record = byId.get(member.approvalId);
      // Enforce strict quote & expiry hash binding for every member of the batch.
      if (!record || cardId(this.options.scope, record) !== member.itemCardId) return undefined;
      resolved.push(record);
    }
    return resolved;
  }

  private async decideSingleRecord(item: MediaApprovalRecord, accepted: boolean): Promise<ApprovalDecisionReceipt> {
    const expectedCardId = cardId(this.options.scope, item);
    const receipt = validateReceipt(await bounded(
      AbortSignal.any([this.decisionSignal, AbortSignal.timeout(this.options.timeoutMs ?? PILOT_APPROVAL_REQUEST_TIMEOUT_MS)]),
      signal => this.options.sdk.decideApproval(
        this.options.scope,
        item.approvalId,
        { decision: accepted ? 'approve' : 'decline', expectedRevision: item.revision },
        signal,
      ),
    ));
    if (
      receipt.approval.approvalId !== item.approvalId
      || cardId(this.options.scope, receipt.approval) !== expectedCardId
      || !matchesDecision(receipt.approval.status, accepted)
    ) {
      throw unavailable();
    }
    return receipt;
  }

  private async answerBatch(batchId: string, snapshot: NormalizedSnapshot, accepted: boolean): Promise<void> {
    const members = this.resolveBatchRecords(snapshot, batchId);
    if (!members || members.length < 2) throw noLongerPending();
    if (members.every(record => matchesDecision(record.status, accepted))) {
      this.decidedBatchReceipts.set(batchId, {
        approvalIds: members.map(item => item.approvalId),
        accepted,
      });
      await this.apply(snapshot);
      return;
    }
    const now = Date.now();
    if (members.some(record => record.status !== 'pending' || parseExpiresAtMs(record.expiresAt) <= now)) {
      throw noLongerPending();
    }
    if (!await this.canDecide(accepted)) throw noLongerPending();

    const updatedById = new Map<string, MediaApprovalRecord>();
    const serverBatchCoveredIds = new Set<string>();
    let maxConsentRevision = snapshot.consentRevision;

    const recordReceipt = (receipt: ApprovalDecisionReceipt) => {
      updatedById.set(receipt.approval.approvalId, receipt.approval);
      if (typeof receipt.consentRevision === 'number') {
        maxConsentRevision = Math.max(maxConsentRevision, receipt.consentRevision);
      }
      if (accepted && Array.isArray(receipt.batchApprovedIds)) {
        for (const coveredId of receipt.batchApprovedIds) {
          if (typeof coveredId === 'string' && coveredId) serverBatchCoveredIds.add(coveredId);
        }
      }
    };

    try {
      // Decide the first member first so any Pilot-native `batchApprovedIds` skip redundant RPCs.
      recordReceipt(await this.decideSingleRecord(members[0], accepted));
      const remaining = members.slice(1).filter(item => !serverBatchCoveredIds.has(item.approvalId));
      for (let i = 0; i < remaining.length; i += BATCH_DECISION_CONCURRENCY) {
        const wave = remaining.slice(i, i + BATCH_DECISION_CONCURRENCY);
        const settled = await Promise.allSettled(wave.map(item => this.decideSingleRecord(item, accepted)));
        let firstError: unknown;
        for (const outcome of settled) {
          if (outcome.status === 'fulfilled') recordReceipt(outcome.value);
          else firstError ??= outcome.reason;
        }
        if (firstError !== undefined) throw firstError;
      }

      if (serverBatchCoveredIds.size > 0) {
        // Refresh canonical statuses for server-side batchApprovedIds when available.
        try {
          const refreshed = await this.read(this.decisionSignal, true);
          this.decidedBatchReceipts.set(batchId, {
            approvalIds: members.map(item => item.approvalId),
            accepted,
          });
          await this.apply(refreshed);
          return;
        } catch {
          // Fall through to local merge using the verified receipts if post-read momentarily blips.
        }
      }

      const merged: NormalizedSnapshot = {
        approvalsRevision: snapshot.approvalsRevision,
        consentRevision: maxConsentRevision,
        approvals: snapshot.approvals.map(record => {
          const direct = updatedById.get(record.approvalId);
          if (direct) return direct;
          if (accepted && serverBatchCoveredIds.has(record.approvalId)) {
            return { ...record, status: 'approved' as const };
          }
          return record;
        }),
      };
      this.decidedBatchReceipts.set(batchId, {
        approvalIds: members.map(item => item.approvalId),
        accepted,
      });
      await this.apply(merged);
    } catch (error) {
      if (!this.decisionSignal.aborted && errorCode(error) === 'approval_actor_forbidden') {
        throw forbidden();
      }
      if (!this.decisionSignal.aborted && isApprovalConflictError(error)) {
        try {
          await this.apply(await this.read(this.decisionSignal, true));
        } catch {
          if (!this.decisionSignal.aborted) await this.degraded();
          throw unavailable();
        }
        const reconciled = this.current;
        if (reconciled) {
          const byId = new Map(reconciled.approvals.map(item => [item.approvalId, item]));
          if (members.every(m => {
            const currentRec = byId.get(m.approvalId);
            return Boolean(currentRec && matchesDecision(currentRec.status, accepted));
          })) {
            this.decidedBatchReceipts.set(batchId, {
              approvalIds: members.map(item => item.approvalId),
              accepted,
            });
            await this.apply(reconciled);
            return;
          }
        }
        throw noLongerPending();
      }
      if (!this.decisionSignal.aborted) await this.degraded();
      throw unavailable();
    }
  }

  async answer(id: string, accepted: boolean) {
    if (this.closed) throw noLongerPending();
    return this.serial(async () => {
      if (!await this.canDecide(accepted)) throw noLongerPending();
      try {
        await this.apply(await this.read(this.decisionSignal, true));
      } catch {
        if (!this.decisionSignal.aborted) await this.degraded();
        throw unavailable();
      }
      const snapshot = this.current!;
      if (isPilotBatchApprovalCardId(id)) {
        return this.answerBatch(id, snapshot, accepted);
      }
      const item = snapshot.approvals.find(record => cardId(this.options.scope, record) === id);
      if (item && matchesDecision(item.status, accepted)) return; // Canonical receipt, including retry after lost response.
      if (!item || item.status !== 'pending' || parseExpiresAtMs(item.expiresAt) <= Date.now()) throw noLongerPending();
      if (!await this.canDecide(accepted)) throw noLongerPending();
      try {
        const receipt = await this.decideSingleRecord(item, accepted);
        // Keep the pre-decision approvalsRevision on the locally merged view because the
        // receipt only carries the decided record; concurrent approvals created, expired,
        // or removed between the full read and the decision would otherwise fall behind
        // the incremental poll cursor and be skipped as `unchanged: true`.
        const merged: NormalizedSnapshot = {
          approvalsRevision: snapshot.approvalsRevision,
          consentRevision: typeof receipt.consentRevision === 'number'
            ? Math.max(snapshot.consentRevision, receipt.consentRevision)
            : snapshot.consentRevision,
          approvals: snapshot.approvals.map(record =>
            record.approvalId === receipt.approval.approvalId ? receipt.approval : record),
        };
        await this.apply(merged);
      } catch (error) {
        if (!this.decisionSignal.aborted && errorCode(error) === 'approval_actor_forbidden') {
          throw forbidden();
        }
        if (!this.decisionSignal.aborted && isApprovalConflictError(error)) {
          // An operation may have expired or another decision won. Reconcile the full
          // snapshot; do not remove independent pending cards on a known conflict.
          try {
            await this.apply(await this.read(this.decisionSignal, true));
          } catch {
            if (!this.decisionSignal.aborted) await this.degraded();
            throw unavailable();
          }
          if (this.current?.approvals.some(record => cardId(this.options.scope, record) === id && matchesDecision(record.status, accepted))) {
            return;
          }
          throw noLongerPending();
        }
        // A failed response does not establish a decision. Only re-reading Pilot can establish what happened.
        if (!this.decisionSignal.aborted) await this.degraded();
        throw unavailable();
      }
    });
  }

  async close(terminal = false) {
    this.closed = true;
    this.pollController.abort();
    await this.polling;
    await this.tail;
    if (terminal && !this.decisionSignal.aborted) {
      // The final decision may have been committed just as the turn completed.
      await this.read(this.decisionSignal, true).then(snapshot => this.apply(snapshot)).catch(() => {});
    }
  }
}

export type MockApprovalSeedItem = Partial<Omit<MediaApprovalRecord, 'quote'>> & {
  approvalId: string;
  status: MediaApprovalStatus;
  model: string;
  quote: Partial<MediaApprovalRecord['quote']> & { credits: number };
  expiresAt: string | number;
};

export type MockApprovalSeed = {
  approvalsRevision?: number;
  revision?: number;
  consentRevision?: number;
  inputState?: TurnApprovalsSnapshot['inputState'];
  approvals: MockApprovalSeedItem[];
};

function normalizeMockRecord(item: MockApprovalSeedItem, nowIso: string): MediaApprovalRecord {
  const expiresAt = typeof item.expiresAt === 'number'
    ? new Date(item.expiresAt).toISOString()
    : item.expiresAt;
  return {
    approvalId: item.approvalId,
    operationId: item.operationId ?? `op-${item.approvalId}`,
    toolRequestId: item.toolRequestId ?? `tool-req-${item.approvalId}`,
    toolCallId: item.toolCallId ?? `call-${item.approvalId}`,
    attempt: item.attempt ?? 1,
    revision: item.revision ?? 1,
    status: item.status,
    submitDispatched: item.submitDispatched ?? false,
    allowBatchApprove: item.allowBatchApprove ?? false,
    capabilityId: item.capabilityId ?? 'media.image.generate',
    mediaKind: item.mediaKind ?? 'image',
    model: item.model,
    summary: item.summary ?? {},
    quote: {
      currency: 'credits',
      credits: item.quote.credits,
      minCredits: item.quote.minCredits ?? item.quote.credits,
      maxCredits: item.quote.maxCredits ?? item.quote.credits,
      exact: item.quote.exact ?? true,
      isEstimate: item.quote.isEstimate ?? false,
      range: item.quote.range ?? false,
      waiverApplied: item.quote.waiverApplied ?? false,
      priceVersion: item.quote.priceVersion ?? 'v1',
      quoteExpiresAt: item.quote.quoteExpiresAt ?? expiresAt,
    },
    expiresAt,
    createdAt: item.createdAt ?? nowIso,
    updatedAt: item.updatedAt ?? nowIso,
  };
}

/** In-memory test SDK matching Pilot SDK 0.8.0's v1.2 approval contract. Never wired in production. */
export class MockPilotApprovalSdk implements PilotApprovalSdk {
  readonly inputs = new Map<string, TurnApprovalsSnapshot>();
  readonly decisions: Array<{ scope: Scope; approvalId: string; body: ApprovalDecisionInput }> = [];

  seed(scope: Scope, seed: MockApprovalSeed) {
    const nowIso = new Date().toISOString();
    const approvalsRevision = seed.approvalsRevision ?? seed.revision ?? 0;
    const snapshot: TurnApprovalsSnapshot = {
      sessionId: scope.sessionId,
      requestId: scope.requestId,
      runId: `run-${scope.requestId}`,
      inputState: seed.inputState ?? 'processing',
      effectiveMediaPolicy: {
        version: 1,
        mode: 'ask',
        failFastOnApproval: false,
        approvalTimeoutMs: 300_000,
      },
      scopeRevisions: { workspace: 0, actor: 0, session: 0 },
      approvalsRevision,
      consentRevision: seed.consentRevision ?? 0,
      approvals: seed.approvals.map(item => normalizeMockRecord(item, nowIso)),
    };
    this.inputs.set(JSON.stringify([scope.sessionId, scope.requestId]), structuredClone(snapshot));
  }

  private empty(scope: Scope): TurnApprovalsSnapshot {
    return {
      sessionId: scope.sessionId,
      requestId: scope.requestId,
      runId: `run-${scope.requestId}`,
      inputState: 'processing',
      effectiveMediaPolicy: {
        version: 1,
        mode: 'ask',
        failFastOnApproval: false,
        approvalTimeoutMs: 300_000,
      },
      scopeRevisions: { workspace: 0, actor: 0, session: 0 },
      approvalsRevision: 0,
      consentRevision: 0,
      approvals: [],
    };
  }

  async getTurnApprovals(
    scope: Scope,
    options: { sinceRevision?: number; signal: AbortSignal },
  ): Promise<WatchApprovalsEvent> {
    options.signal.throwIfAborted();
    const snapshot = structuredClone(this.inputs.get(JSON.stringify([scope.sessionId, scope.requestId])) ?? this.empty(scope));
    if (options.sinceRevision !== undefined && options.sinceRevision === snapshot.approvalsRevision) {
      return {
        unchanged: true,
        inputState: snapshot.inputState,
        approvalsRevision: snapshot.approvalsRevision,
        consentRevision: snapshot.consentRevision,
      };
    }
    return snapshot;
  }

  async decideApproval(
    scope: Scope,
    approvalId: string,
    body: ApprovalDecisionInput,
    signal: AbortSignal,
  ): Promise<ApprovalDecisionReceipt> {
    signal.throwIfAborted();
    const key = JSON.stringify([scope.sessionId, scope.requestId]);
    const snapshot = structuredClone(this.inputs.get(key) ?? this.empty(scope));
    const idx = snapshot.approvals.findIndex(item => item.approvalId === approvalId);
    const record = idx >= 0 ? snapshot.approvals[idx] : undefined;
    const accepted = body.decision === 'approve';
    if (record && matchesDecision(record.status, accepted)) {
      return {
        approval: record,
        idempotentReplay: true,
        approvalsRevision: snapshot.approvalsRevision,
        consentRevision: snapshot.consentRevision,
        alwaysAllowGranted: false,
        batchApprovedIds: [],
      };
    }
    if (!record || record.status !== 'pending') {
      throw Object.assign(new Error('approval_terminal'), { code: 'approval_terminal' });
    }
    if (parseExpiresAtMs(record.expiresAt) <= Date.now()) {
      throw Object.assign(new Error('approval_terminal'), { code: 'approval_terminal' });
    }
    if (record.revision !== body.expectedRevision) {
      throw Object.assign(new Error('approval_revision_conflict'), { code: 'approval_revision_conflict' });
    }
    this.decisions.push({ scope, approvalId, body });
    const updated: MediaApprovalRecord = {
      ...record,
      status: accepted ? 'approved' : 'declined',
      revision: record.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    const nextApprovals = [...snapshot.approvals];
    nextApprovals[idx] = updated;
    const nextSnapshot: TurnApprovalsSnapshot = {
      ...snapshot,
      approvalsRevision: snapshot.approvalsRevision + 1,
      approvals: nextApprovals,
    };
    this.inputs.set(key, nextSnapshot);
    return {
      approval: updated,
      idempotentReplay: false,
      approvalsRevision: nextSnapshot.approvalsRevision,
      consentRevision: nextSnapshot.consentRevision,
      alwaysAllowGranted: false,
      batchApprovedIds: [],
    };
  }
}
