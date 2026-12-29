import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import {
  MotionWriteCoordinator,
  enrichMotionMutationError,
  extractDisjointFileWritePaths,
  synthesizeMotionRequestId,
} from '../../src/mcp/motion-write-coordinator.ts';
import { normalizeMotionKernelArgs, preparePilotMotionOperation } from '../../src/mcp/pilot-motion-kernel.ts';
import type { McpDomainPorts } from '../../src/mcp/tool-dispatcher.ts';

const REV_1 = '1'.repeat(64);
const REV_2 = '2'.repeat(64);
const REV_3 = '3'.repeat(64);
const REV_4 = '4'.repeat(64);
const REV_EXT = 'e'.repeat(64);

function makePilotAuth(): AuthContext {
  return {
    workspaceId: 'ws-motion-coord',
    userId: 'user-motion-coord',
    role: 'editor',
    authMode: 'oidc',
    authMethod: 'pilot_turn',
    scopes: ['projects:read', 'projects:write', 'exports:write', 'mcp:tools'],
    pilotTurn: { chatId: 'chat-mc-1', turnId: 'turn-mc-1' },
  };
}

function makeStatefulMotionPorts(initial: { revision: string; versionId: string }) {
  let revision = initial.revision;
  let versionId = initial.versionId;
  let seq = 1;
  const receipts = new Map<string, { hash: string; result: Record<string, unknown> }>();
  const log: Array<{ op: string; args: Record<string, unknown> }> = [];
  const nextRevs = [REV_2, REV_3, REV_4];

  const ports: McpDomainPorts = {
    projects: {
      async getProject() {
        return { projectId: 'proj-1', revision, currentVersionId: versionId };
      },
      async createProject() {
        throw new Error('unused');
      },
      async editProject(_auth, args) {
        log.push({ op: 'editProject', args: { ...args } });
        const requestId = String(args.requestId ?? '');
        const hash = JSON.stringify({
          expectedRevision: args.expectedRevision,
          expectedVersionId: args.expectedVersionId,
          files: args.files ?? null,
          canvas: args.canvas ?? null,
        });
        const existing = receipts.get(requestId);
        if (existing) {
          if (existing.hash !== hash) {
            throw new CloudError(
              'REQUEST_ID_CONFLICT',
              `requestId "${requestId}" was already used with a different payload.`,
              { status: 409, applied: false },
            );
          }
          return { ...existing.result, replayed: true };
        }
        // Small async delay to prove in-process serialization catches concurrent callers.
        await new Promise(resolve => setTimeout(resolve, 10));
        if (args.expectedRevision !== revision) {
          throw new CloudError(
            'VERSION_CONFLICT',
            'Project revision mismatch; reload the latest revision before retrying.',
            { status: 409, applied: false, details: { currentRevision: revision, currentVersionId: versionId } },
          );
        }
        if (args.expectedVersionId !== versionId) {
          throw new CloudError(
            'VERSION_CONFLICT',
            'Project versionId mismatch; reload the latest version before retrying.',
            { status: 409, applied: false, details: { currentRevision: revision, currentVersionId: versionId } },
          );
        }
        revision = nextRevs[seq - 1] ?? `${seq}`.repeat(64);
        versionId = `ver-${++seq}`;
        const result = {
          projectId: 'proj-1',
          revision,
          version: { versionId, versionNumber: seq },
          replayed: false,
        };
        receipts.set(requestId, { hash, result });
        return result;
      },
      async openPreview() {
        throw new Error('unused');
      },
      async manageProject() {
        throw new Error('unused');
      },
    },
    exports: {
      async exportRequest(_auth, args) {
        log.push({ op: 'exportRequest', args: { ...args } });
        if (args.requestId === 'reused-exp-key') {
          throw new CloudError(
            'REQUEST_ID_CONFLICT',
            'Export requestId / idempotencyKey was already used with different export options',
            { status: 409, applied: false },
          );
        }
        return { jobId: 'job-exp-1', revision, versionId, receivedArgs: args };
      },
      async exportCancel() {
        return { cancelled: true };
      },
    },
    versions: {
      async listVersions() {
        return { versions: [] };
      },
      async restoreVersion(_auth, args) {
        log.push({ op: 'restoreVersion', args: { ...args } });
        revision = REV_2;
        versionId = 'ver-restored';
        return { projectId: 'proj-1', revision, currentVersionId: versionId, replayed: false };
      },
    },
  };

  return {
    ports,
    log,
    setExternalVersion(nextRev: string, nextVer: string) {
      revision = nextRev;
      versionId = nextVer;
    },
  };
}

describe('MotionWriteCoordinator & OPEND-8678 Motion concurrency fixes', () => {
  it('serializes parallel disjoint opendesign_file_write calls and fast-forwards locks without 409 conflicts', async () => {
    const coordinator = new MotionWriteCoordinator();
    const { ports, log } = makeStatefulMotionPorts({ revision: REV_1, versionId: 'ver-1' });
    const auth = makePilotAuth();

    const makeCall = (path: string, content: string) =>
      preparePilotMotionOperation(
        'opendesign_file_write',
        {
          studio: 'motion',
          action: 'write',
          projectId: 'proj-1',
          expectedRevision: REV_1,
          expectedVersionId: 'ver-1',
          files: [{ path, content }],
        },
        { coordinator },
      );

    // Fire 3 parallel disjoint file writes all carrying the initial (REV_1, ver-1) lock.
    const [r1, r2, r3] = await Promise.all([
      makeCall('index.html', '<html>1</html>').execute(auth, ports),
      makeCall('styles.css', 'body { color: #fff; }').execute(auth, ports),
      makeCall('app.js', 'console.log(1);').execute(auth, ports),
    ]);

    assert.equal(r1.revision, REV_2);
    assert.equal(r2.revision, REV_3);
    assert.equal(r3.revision, REV_4);
    assert.equal(log.length, 3);
    assert.equal(log[0].args.expectedVersionId, 'ver-1');
    assert.equal(log[1].args.expectedVersionId, 'ver-2');
    assert.equal(log[2].args.expectedVersionId, 'ver-3');
    // Synthesized requestIds are deterministic and distinct per file payload.
    assert.match(String(log[0].args.requestId), /^auto-fw-[a-f0-9]{24}$/);
    assert.notEqual(log[0].args.requestId, log[1].args.requestId);
    assert.notEqual(log[1].args.requestId, log[2].args.requestId);
  });

  it('refuses to fast-forward overlapping file writes and enriches VERSION_CONFLICT with latest locks', async () => {
    const coordinator = new MotionWriteCoordinator();
    const { ports } = makeStatefulMotionPorts({ revision: REV_1, versionId: 'ver-1' });
    const auth = makePilotAuth();

    await preparePilotMotionOperation(
      'opendesign_file_write',
      {
        studio: 'motion',
        action: 'write',
        projectId: 'proj-1',
        expectedRevision: REV_1,
        expectedVersionId: 'ver-1',
        files: [{ path: './index.html', content: 'v1' }],
      },
      { coordinator },
    ).execute(auth, ports);

    // Second write targets the SAME normalized path (`index.html`) with stale (REV_1, ver-1) and new content.
    await assert.rejects(
      () =>
        preparePilotMotionOperation(
          'opendesign_file_write',
          {
            studio: 'motion',
            action: 'write',
            projectId: 'proj-1',
            expectedRevision: REV_1,
            expectedVersionId: 'ver-1',
            files: [{ path: 'index.html', content: 'v2-overwrite' }],
          },
          { coordinator },
        ).execute(auth, ports),
      (err: unknown) => {
        assert.ok(err instanceof CloudError);
        assert.equal(err.code, 'VERSION_CONFLICT');
        assert.match(err.message, new RegExp(`currentRevision="${REV_2}"`));
        assert.match(err.message, /currentVersionId="ver-2"/);
        return true;
      },
    );
  });

  it('preserves strict VERSION_CONFLICT against external out-of-band edits and opaque mutations (restore_version)', async () => {
    const coordinator = new MotionWriteCoordinator();
    const { ports, setExternalVersion } = makeStatefulMotionPorts({ revision: REV_1, versionId: 'ver-1' });
    const auth = makePilotAuth();

    // Human edits the project externally out-of-band.
    setExternalVersion(REV_EXT, 'ver-human');
    await assert.rejects(
      () =>
        preparePilotMotionOperation(
          'opendesign_file_write',
          {
            studio: 'motion',
            action: 'write',
            projectId: 'proj-1',
            expectedRevision: REV_1,
            expectedVersionId: 'ver-1',
            files: [{ path: 'styles.css', content: 'body{}' }],
          },
          { coordinator },
        ).execute(auth, ports),
      (err: unknown) => err instanceof CloudError && err.code === 'VERSION_CONFLICT' && err.message.includes('ver-human'),
    );

    // Opaque mutation (`restore_version`) must block fast-forwarding even for disjoint paths.
    const coordinator2 = new MotionWriteCoordinator();
    const state2 = makeStatefulMotionPorts({ revision: REV_1, versionId: 'ver-1' });
    await preparePilotMotionOperation(
      'opendesign_project_write',
      {
        studio: 'motion',
        action: 'restore_version',
        projectId: 'proj-1',
        requestId: 'req-restore',
        versionId: 'ver-0',
        expectedRevision: REV_1,
        expectedVersionId: 'ver-1',
      },
      { coordinator: coordinator2 },
    ).execute(auth, state2.ports);

    await assert.rejects(
      () =>
        preparePilotMotionOperation(
          'opendesign_file_write',
          {
            studio: 'motion',
            action: 'write',
            projectId: 'proj-1',
            expectedRevision: REV_1,
            expectedVersionId: 'ver-1',
            files: [{ path: 'other.css', content: 'a{}' }],
          },
          { coordinator: coordinator2 },
        ).execute(auth, state2.ports),
      (err: unknown) => err instanceof CloudError && err.code === 'VERSION_CONFLICT',
    );
  });

  it('preserves exact idempotent replay even after a fast-forwarded parallel write', async () => {
    const coordinator = new MotionWriteCoordinator();
    const { ports } = makeStatefulMotionPorts({ revision: REV_1, versionId: 'ver-1' });
    const auth = makePilotAuth();

    await preparePilotMotionOperation(
      'opendesign_file_write',
      {
        studio: 'motion',
        action: 'write',
        projectId: 'proj-1',
        expectedRevision: REV_1,
        expectedVersionId: 'ver-1',
        files: [{ path: 'index.html', content: 'a' }],
      },
      { coordinator },
    ).execute(auth, ports);

    const writeBArgs = {
      studio: 'motion',
      action: 'write',
      projectId: 'proj-1',
      expectedRevision: REV_1,
      expectedVersionId: 'ver-1',
      files: [{ path: 'styles.css', content: 'b' }],
    };
    const firstB = await preparePilotMotionOperation('opendesign_file_write', writeBArgs, { coordinator }).execute(auth, ports);
    assert.equal(firstB.replayed, false);
    assert.equal(firstB.revision, REV_3);

    // Exact retry of writeB with the original (REV_1, ver-1) resolves to (REV_2, ver-2) and replays cleanly.
    const replayB = await preparePilotMotionOperation('opendesign_file_write', writeBArgs, { coordinator }).execute(auth, ports);
    assert.equal(replayB.replayed, true);
    assert.equal(replayB.revision, REV_3);
  });

  it('respects TTL expiration and synthesizes deterministic export requestId + hoists expectedVersionId', async () => {
    let clock = 1_000;
    const coordinator = new MotionWriteCoordinator({ ttlMs: 5_000, now: () => clock });
    coordinator.recordTransition('proj-ttl', {
      prevRevision: REV_1,
      prevVersionId: 'ver-1',
      nextRevision: REV_2,
      nextVersionId: 'ver-2',
      touchedPaths: new Set(['index.html']),
    });
    assert.equal(
      coordinator.resolveOptimisticLocks('proj-ttl', { expectedRevision: REV_1, expectedVersionId: 'ver-1' }, new Set(['app.js'])).fastForwarded,
      true,
    );
    clock += 6_000;
    assert.equal(
      coordinator.resolveOptimisticLocks('proj-ttl', { expectedRevision: REV_1, expectedVersionId: 'ver-1' }, new Set(['app.js'])).fastForwarded,
      false,
    );

    const { ports, log } = makeStatefulMotionPorts({ revision: REV_1, versionId: 'ver-1' });
    const auth = makePilotAuth();
    const normalized = normalizeMotionKernelArgs('opendesign_studio_action', {
      studio: 'motion',
      projectId: 'proj-1',
      action: 'export',
      expectedRevision: REV_1,
      expectedVersionId: 'ver-1',
      audio: 'required',
    }) as Record<string, unknown>;

    const expRes = await preparePilotMotionOperation('opendesign_studio_action', normalized, { coordinator }).execute(auth, ports);
    assert.equal(expRes.studio, 'motion');
    const recorded = log.at(-1)!;
    assert.equal(recorded.op, 'exportRequest');
    assert.equal(recorded.args.versionId, 'ver-1');
    assert.equal('expectedVersionId' in recorded.args, false);
    // Omitted requestId is intentionally deferred so ExportService synthesizes a version-bound
    // auto-idempotency key inside the project row lock (preventing stale cross-version reuse).
    assert.equal('requestId' in recorded.args, false);

    // Explicit conflicting requestId still fails with actionable recovery hint.
    await assert.rejects(
      () =>
        preparePilotMotionOperation(
          'opendesign_studio_action',
          {
            studio: 'motion',
            projectId: 'proj-1',
            action: 'export',
            requestId: 'reused-exp-key',
          },
          { coordinator },
        ).execute(auth, ports),
      (err: unknown) => err instanceof CloudError && err.code === 'REQUEST_ID_CONFLICT' && err.message.includes('Omit requestId'),
    );

    // Pure helper checks
    assert.equal(extractDisjointFileWritePaths([{ path: 'a.html', content: 'x' }], true), null);
    assert.equal(
      synthesizeMotionRequestId('auto-exp', { a: 1 }),
      synthesizeMotionRequestId('auto-exp', { a: 1 }),
    );
    assert.notEqual(
      synthesizeMotionRequestId('auto-exp', { a: 1 }),
      synthesizeMotionRequestId('auto-exp', { a: 2 }),
    );
    const nonCloud = new Error('plain');
    assert.equal(enrichMotionMutationError(nonCloud), nonCloud);
  });
});
