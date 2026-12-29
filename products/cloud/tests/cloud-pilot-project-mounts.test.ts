// Mounting a conversation's project into its running Pilot session (OPEND-6489) with pilot-sdk 0.6 `mountProject`
// (OPEND-6526).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mountSessionProject, PilotSessionError, type PilotProjectMountInput } from '../gateway/cloud/pilot/sessions.ts';

const project = { projectId: 'game-1', shelfProjectId: 'shelf-1', access: 'rw' as const };

function client(answer: (input: PilotProjectMountInput) => unknown) {
  const calls: Array<{ sessionId: string; input: PilotProjectMountInput }> = [];
  return {
    calls,
    async mountProject(sessionId: string, input: PilotProjectMountInput) {
      calls.push({ sessionId, input });
      return answer(input) as never;
    },
  };
}

const code = (expected: string) => (error: unknown) => {
  assert.ok(error instanceof PilotSessionError);
  assert.equal(error.code, expected);
  return true;
};

describe('mountSessionProject (OPEND-6489)', () => {
  it('asks Pilot to mount the project under its own ID and returns the mount Pilot reports', async () => {
    const pilot = client(input => ({ ...input, path: '/workspace/projects/game-1/', writable: true }));
    const mount = await mountSessionProject(pilot, 'session-1', project);
    assert.deepEqual(pilot.calls, [{ sessionId: 'session-1', input: { shelfProjectId: 'shelf-1', name: 'game-1', access: 'rw' } }]);
    assert.deepEqual(mount, { name: 'game-1', shelfProjectId: 'shelf-1', access: 'rw', path: '/workspace/projects/game-1/', writable: true });

    const reference = client(input => ({ ...input, path: '/workspace/refs/game-1/', writable: false }));
    assert.equal((await mountSessionProject(reference, 'session-1', { ...project, access: 'ro' })).path, '/workspace/refs/game-1/');
  });

  it('refuses a mount Pilot put somewhere else or with other access', async () => {
    for (const wrong of [
      { path: '/workspace/shelf-1/', writable: true },
      { path: '/workspace/refs/game-1/', writable: true },
      { path: '/workspace/projects/game-1/', writable: false },
      { path: '/workspace/projects/game-1/', writable: true, shelfProjectId: 'shelf-2' },
    ]) {
      const pilot = client(input => ({ ...input, ...wrong }));
      await assert.rejects(mountSessionProject(pilot, 'session-1', project), code('project_binding_unverified'), JSON.stringify(wrong));
    }
  });

  it('says so when the project is not in Shelf', async () => {
    const pilot = client(() => ({}));
    await assert.rejects(mountSessionProject(pilot, 'session-1', { projectId: 'motion-1', access: 'rw' }), code('project_binding_unverified'));
    assert.equal(pilot.calls.length, 0);
  });

  it('passes remount=true without ever setting force when refreshing a mount (OPEND-8585)', async () => {
    const pilot = client(input => ({ ...input, path: '/workspace/projects/game-1/', writable: true }));
    await mountSessionProject(pilot, 'session-1', project, undefined, true);
    assert.deepEqual(pilot.calls, [{
      sessionId: 'session-1',
      input: { shelfProjectId: 'shelf-1', name: 'game-1', access: 'rw', remount: true },
    }]);
    assert.equal('force' in pilot.calls[0].input, false, 'mountSessionProject must never set force');
  });
});
