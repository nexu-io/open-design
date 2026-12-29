import type { MemberChange } from '../auth/members.js';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { digest } from '../auth/common.js';
import { DesignAccessError } from '../auth/design-authorize.js';
import type { createDesignPilot, DesignPilotBinding, DesignPilotLease } from '../auth/pilot.js';
import { CloudError } from '../contracts/errors.js';
import type { TransactionalDb } from '../db/types.js';
import type { PilotClient, PilotProject, PilotStatus } from './client.js';
import type { PilotPreparedTurn } from './context.js';
import type { PilotHttpService, PilotRunInput, PilotRunView } from './http.js';
import type { PilotRun, PilotRunKey, PilotRunStore } from './store.js';

type Access = ReturnType<typeof createDesignPilot>;
interface Options {
  access: Access;
  store: PilotRunStore;
  client: PilotClient;
  sealSecret: string;
  context(binding: DesignPilotBinding, text: string): Promise<string | PilotPreparedTurn>;
  mount?(binding: DesignPilotBinding, project: PilotProject): Promise<PilotProject>;
  resolveProject?(binding: DesignPilotBinding): Promise<{ shelfProjectId: string; headRevision: string } | null>;
  writeback?(binding: DesignPilotBinding, receipt: { shelfRevision: string; summary: string }): Promise<{ versionId: string; revision: string }>;
  locks: TransactionalDb;
}

const keyOf = (b: PilotRunKey) => JSON.stringify([b.workspaceId, b.projectId, b.requestId]);
const finished = (run: PilotRun) => ['completed', 'cancelled', 'failed'].includes(run.state);
const denied = (error: unknown) => error instanceof DesignAccessError && [401, 402, 403, 404].includes(error.status);
const unavailable = () => new CloudError('SERVICE_UNAVAILABLE', 'Pilot state unavailable');

function sealer(secret: string) {
  const key = Buffer.from(secret, 'base64url');
  if (key.length !== 32 || key.toString('base64url') !== secret) throw new Error('Invalid Pilot sealing key');
  function aad(run: PilotRun, purpose: 'grant' | 'result') {
    const b = run.binding;
    return Buffer.from(JSON.stringify(['od-pilot-v1', purpose, keyOf(b), b.authUserId, b.appUserId,
      b.workspaceMemberId, b.credentialKind, b.credentialId, b.credentialRevision, run.inputHash]));
  }
  return {
    seal(run: PilotRun, purpose: 'grant' | 'result', value: unknown) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(aad(run, purpose));
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
    },
    open<T>(run: PilotRun, purpose: 'grant' | 'result'): T {
      try {
        const packed = Buffer.from((purpose === 'grant' ? run.sealedGrant : run.sealedResult) ?? '', 'base64url');
        const decipher = createDecipheriv('aes-256-gcm', key, packed.subarray(0, 12));
        decipher.setAAD(aad(run, purpose));
        decipher.setAuthTag(packed.subarray(12, 28));
        return JSON.parse(Buffer.concat([decipher.update(packed.subarray(28)), decipher.final()]).toString());
      } catch { throw unavailable(); }
    },
  };
}

// A different worker can mark removal during a remote call without taking this run's advisory lock.
// Check the flag returned by each checkpoint even if the identity service still reports membership.
function assertActive(run: PilotRun) {
  if (run.invalidated) throw new DesignAccessError('FORBIDDEN', 'Pilot membership revoked');
}

function verifyCaller(run: PilotRun, input: PilotRunInput) {
  const { binding: b } = run;
  const a = input.actor;
  if (keyOf(b) !== keyOf(input) || b.workspaceMemberId !== input.expectedMemberId ||
      b.credentialId !== a.credentialId || b.credentialKind !== a.credentialKind ||
      b.credentialRevision !== a.credentialRevision || b.authUserId !== a.authUserId ||
      b.appUserId !== a.appUserId || a.workspaceId !== b.workspaceId) {
    throw new CloudError('NOT_FOUND', 'Pilot request not found');
  }
}

/** One session per request. Never reuse a remote session across projects or grants. */
export function createPilotRuns({ access, store, client, context, mount, resolveProject, writeback, locks, sealSecret }: Options) {
  const { seal, open } = sealer(sealSecret);
  // Keep lock connections separate from business queries. Progress checkpoints must survive
  // process death, so they commit independently of this advisory transaction.
  async function exclusive<T>(key: PilotRunKey, work: () => Promise<T>) {
    return locks.withTransaction(async tx => {
      const { rows } = await tx.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked', ['od-pilot:' + keyOf(key)]);
      if (!rows[0]?.locked) throw new CloudError('PROJECT_BUSY', 'Pilot request busy');
      return work();
    });
  }

  function view(run: PilotRun): PilotRunView {
    if (run.invalidated) throw new CloudError('FORBIDDEN', 'Pilot membership revoked');
    const requestId = run.binding.requestId;
    if (run.sealedResult && finished(run)) return open<PilotRunView>(run, 'result');
    return { requestId, state: run.state === 'dispatching' || run.state === 'unknown' ? 'queued' :
      run.state === 'cancelling' || run.state === 'settling' ? 'running' : run.state };
  }

  async function settle(run: PilotRun, lease: DesignPilotLease, status?: PilotStatus) {
    if (status) {
      let written: { versionId: string; revision: string } | undefined;
      if (status.state === 'completed' && status.revisions && writeback && resolveProject) {
        const target = await resolveProject(run.binding);
        const committedRevision = target ? status.revisions[target.shelfProjectId] : undefined;
        if (target && committedRevision && BigInt(committedRevision) > BigInt(target.headRevision)) {
          written = await writeback(run.binding, {
            shelfRevision: committedRevision,
            summary: (status.text ?? '').trim().slice(0, 200),
          });
        }
      }
      const result: PilotRunView = { requestId: run.binding.requestId, state: status.state,
        ...(status.state === 'failed' && status.reason === 'quota_exceeded' && { reason: status.reason }),
        ...(status.state === 'completed' && {
          text: status.text,
          usage: status.usage,
          ...(written && { revision: written.revision, versionId: written.versionId }),
        }) };
      run = await store.update(run, { state: 'settling', sealedResult: seal(run, 'result', result) });
    }
    const { state } = open<PilotRunView>(run, 'result');
    if (state !== 'completed' && state !== 'cancelled' && state !== 'failed') throw unavailable();
    await access.revoke(lease);
    return store.update(run, { state });
  }

  async function stopDenied(run: PilotRun, lease: DesignPilotLease) {
    if (run.sessionId) {
      // Revocation can also invalidate the Pilot cancellation credential. Still revoke on AMR.
      await client.cancel(lease.grant.token, run.sessionId, cancelId(run)).catch(() => {});
    }
    return settle(run, lease, { state: 'failed' });
  }

  const cancelId = (run: PilotRun) => 'cancel-' + digest(keyOf(run.binding));
  const inputId = (run: PilotRun) => 'input-' + digest(keyOf(run.binding));

  async function start(input: PilotRunInput & { text: string }): Promise<PilotRunView> {
    const { actor, workspaceId, projectId, requestId, text } = input;
    const binding = await access.prepare(actor, { action: 'pilot.start', workspaceId, projectId, requestId });
    if (binding.workspaceMemberId !== input.expectedMemberId) {
      throw new CloudError('WORKSPACE_FORBIDDEN', 'Pilot membership changed');
    }
    const hash = digest(text);
    const { created, run: initial } = await store.claim(binding, hash);
    verifyCaller(initial, input);
    if (!created) return view(initial);
    let run = initial;
    let lease: DesignPilotLease | undefined;
    let submitted = false;
    let invalidated = false;
    const guard = access.revocation.track(binding, () => { invalidated = true; });
    try {
      await guard.check();
      const prepared = await context(binding, text);
      const body = typeof prepared === 'string' ? prepared : prepared.input;
      const project = typeof prepared === 'string' ? undefined
        : mount ? await mount(binding, prepared.project) : prepared.project;
      lease = await access.issue(binding);
      const { grant } = lease;
      run = await store.update(run, { grantId: grant.id, grantExpiresAt: new Date(grant.expires),
        sealedGrant: seal(run, 'grant', grant) });
      assertActive(run);
      await guard.check();
      const sessionId = await client.create(grant.token, 'design-' + digest(keyOf(run.binding)), project);
      run = await store.update(run, { sessionId });
      assertActive(run);
      await guard.check();
      submitted = true;
      const commandId = await client.input(grant.token, sessionId, inputId(run), body);
      run = await store.update(run, { commandId, state: 'running' });
      assertActive(run);
      await guard.check();
      return { requestId, state: 'queued' };
    } catch (error) {
      if (lease && (invalidated || denied(error))) await stopDenied(run, lease);
      else if (submitted && (!(error instanceof CloudError) || error.status >= 500 || error.status === 408)) {
        // The input may already be executing. Reconcile by its stable id, never resubmit it.
        run = await store.update(run, { state: 'unknown' });
        if (run.invalidated && lease) await stopDenied(run, lease);
        assertActive(run);
        return { requestId, state: 'queued' };
      } else {
        if (lease) await access.revoke(lease);
        await store.update(run, { state: 'failed' });
      }
      throw error;
    } finally { guard.close(); }
  }

  async function advance(run: PilotRun, cancel: boolean): Promise<PilotRunView> {
    const { binding, sessionId } = run;
    const requestId = binding.requestId;
    if (finished(run)) return view(run);
    if (!run.sealedGrant) return view(await store.update(run, { state: 'failed' }));
    let lease: DesignPilotLease = { binding, grant: open(run, 'grant') };
    if (run.state === 'settling') return view(await settle(run, lease));
    if (!sessionId) return view(await settle(run, lease, { state: 'failed' }));
    const left = Date.parse(lease.grant.expires) - Date.now();
    if (run.invalidated || left <= 0) return view(await stopDenied(run, lease));
    let invalidated = false;
    const guard = access.revocation.track(binding, () => { invalidated = true; });
    try {
      // An authenticated original caller can request a stop even when funding is exhausted.
      // Never require a new grant, a successful renewal or a balance lookup to stop work.
      if (cancel || run.state === 'cancelling') {
        if (run.state !== 'cancelling') run = await store.update(run, { state: 'cancelling' });
        await client.cancel(lease.grant.token, sessionId, cancelId(run));
        assertActive(run);
      }
      await guard.check();
      if (left < 120000 && run.state !== 'cancelling') {
        lease = await access.renew(binding, lease);
        run = await store.update(run, { sealedGrant: seal(run, 'grant', lease.grant),
          grantExpiresAt: new Date(lease.grant.expires) });
        assertActive(run);
      }
      const result = await client.status(lease.grant.token, sessionId, inputId(run));
      await guard.check();
      if (result.state === 'queued' || result.state === 'running') {
        run = await store.update(run, { state: run.state === 'cancelling' ? 'cancelling' : 'running' });
        assertActive(run);
        return { requestId, state: result.state };
      }
      run = await settle(run, lease, result);
    } catch (error) {
      if (invalidated || denied(error) || error instanceof CloudError && [401, 402, 403, 404, 410].includes(error.status)) {
        if (error instanceof CloudError && error.status === 404 && !run.commandId &&
            Date.now() - run.createdAt.getTime() < 60000) return { requestId, state: 'queued' };
        if (run.state === 'cancelling') await settle(run, lease, { state: 'failed' });
        else await stopDenied(run, lease);
      }
      throw error;
    } finally { guard.close(); }
    // A removal during settlement still hides the result. It cannot cancel a finished command.
    return view(run);
  }

  async function refresh(key: PilotRunKey, input?: PilotRunInput, cancel = false) {
    return exclusive(key, async () => {
      const run = await store.get(key);
      if (!run) throw new CloudError('NOT_FOUND', 'Pilot request not found');
      if (input) verifyCaller(run, input);
      const result = await advance(run, cancel);
      if (input) await access.check(run.binding);
      return result;
    });
  }

  async function reconcile(change?: MemberChange) {
    if (change) await store.invalidate(change);
    let cursor: PilotRunKey | undefined;
    for (;;) {
      const runs = await store.pending(100, cursor, change);
      for (let i = 0; i < runs.length; i += 3) {
        await Promise.all(runs.slice(i, i + 3).map(async ({ binding }) => {
          try { await refresh(binding); }
          catch (error) {
            if (!(error instanceof CloudError && (error.code === 'PROJECT_BUSY' || error.code === 'FORBIDDEN'))) {
              console.warn('Pilot reconciliation will retry');
            }
          }
        }));
      }
      if (runs.length < 100) return;
      cursor = runs.at(-1)!.binding;
    }
  }

  const service: PilotHttpService = {
    start: input => exclusive(input, () => start(input)),
    get: input => refresh(input, input),
    cancel: input => refresh(input, input, true),
  };
  return { service, reconcile };
}
