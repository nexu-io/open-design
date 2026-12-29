import type { Database } from '../../src/db/client.ts';
import { jobs } from '../../src/db/schema/jobs.ts';
import { createLogger } from '../../src/infra/logger.ts';

export const WID = '11111111-1111-4111-8111-111111111111';
export const JID = '44444444-4444-4444-8444-444444444444';
export const AID = '77777777-7777-4777-8777-777777777777';
export const VID = '88888888-8888-4888-8888-888888888888';

export const SILENT_LOGGER = createLogger({ level: 'error', sink: () => {} });

export interface MutableJobRow {
  id: string;
  workspaceId: string;
  projectId: string | null;
  state: 'queued' | 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled';
  stage: string | null;
  progress: number;
  claimToken: string | null;
  workerId: string | null;
  remoteId: string | null;
  remoteTerminal: boolean;
  savePending: boolean;
  failureStage: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  inputPayload: Record<string, unknown>;
  resultJson: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
  deadlineAt: Date | null;
  startedAt: Date | null;
  terminalAt: Date | null;
}

export function createStatefulJobDb(options: {
  row: MutableJobRow;
  refRows?: unknown[];
  concurrentCancelBeforeRequeue?: boolean;
}): Database {
  const row = options.row;
  let sawClaim = false;
  let triggeredCancelRace = false;

  const makeSelect = () => {
    let resolved: unknown[] | null = null;
    const resolve = () => {
      if (resolved === null) {
        if (options.refRows && options.refRows.length > 0 && row.stage === 'uploading_refs') {
          resolved = options.refRows;
        } else {
          resolved = [{ ...row }];
        }
      }
      return resolved;
    };
    const chain = Object.assign(Promise.resolve().then(resolve), {
      from: () => chain,
      innerJoin: () => chain,
      leftJoin: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      for: () => chain,
    });
    return chain;
  };

  const exec: Record<string, unknown> = {
    select: () => makeSelect(),
    execute: async () => [],
    insert: () => ({
      values(values: unknown) {
        const result = Promise.resolve([values]);
        const chain = Object.assign(result, {
          onConflictDoUpdate: () => chain,
          returning: () => result,
        });
        return chain;
      },
    }),
    update: (table: unknown) => ({
      set(values: unknown) {
        const patch = values as Record<string, unknown>;
        const apply = (): unknown[] => {
          if (table !== jobs) return [{ id: row.id }];
          if (patch.stage === 'claiming' && typeof patch.claimToken === 'string') {
            if (row.state !== 'queued') return [];
            sawClaim = true;
            Object.assign(row, patch);
            return [{ ...row }];
          }
          if (patch.state === 'queued' && patch.stage === 'queued_busy') {
            if (options.concurrentCancelBeforeRequeue && sawClaim && !triggeredCancelRace) {
              triggeredCancelRace = true;
              row.state = 'cancelling';
              row.stage = 'cancelling';
            }
            if (row.state !== 'running') return [];
            Object.assign(row, patch);
            return [{ id: row.id }];
          }
          if (patch.state === 'cancelled' && patch.stage === 'cancelled') {
            if (row.state !== 'cancelling' && row.state !== 'running') return [];
            Object.assign(row, patch);
            return [{ id: row.id }];
          }
          Object.assign(row, patch);
          return [{ ...row }];
        };
        let memo: unknown[] | null = null;
        const run = () => {
          if (memo === null) memo = apply();
          return memo;
        };
        const result = Promise.resolve().then(run);
        const chain = Object.assign(result, {
          where: () => chain,
          returning: () => result,
        });
        return chain;
      },
    }),
    transaction: async <T>(fn: (tx: Database) => Promise<T>): Promise<T> => fn(exec as unknown as Database),
  };

  return exec as unknown as Database;
}

export function makeJobRow(overrides: Partial<MutableJobRow> = {}): MutableJobRow {
  const now = new Date();
  return {
    id: JID,
    workspaceId: WID,
    projectId: null,
    state: 'queued',
    stage: 'queued',
    progress: 0,
    claimToken: null,
    workerId: null,
    remoteId: null,
    remoteTerminal: false,
    savePending: false,
    failureStage: null,
    errorCode: null,
    errorMessage: null,
    inputPayload: {
      modality: 'video',
      mode: 'text-to-video',
      modelId: 'happywan-lite',
      prompt: 'Cinematic cyberpunk alley rain shot',
      parameters: {},
      assetName: 'Shot 5',
      caller: 'own_agent',
      appUserId: 'user-plan-free',
    },
    resultJson: null,
    createdAt: now,
    updatedAt: now,
    deadlineAt: null,
    startedAt: null,
    terminalAt: null,
    ...overrides,
  };
}
