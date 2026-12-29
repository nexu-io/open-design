import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildProjectApiPath } from '../../studio/src/utils/projectRouting.ts';
import { registerProjectGsapCases } from './project-gsap-cases.ts';
import type { createStudioTestEnv } from './studio-diskless.test.ts';

export function registerStudioSaveCases(createEnv: typeof createStudioTestEnv) {
  registerProjectGsapCases(createEnv);

  for (const [scenario, loseReply] of [
    ['ODSM-112 saves exactly one V2 on the first request after idle', false],
    ['ODSM-113 reads back V2 after a lost acknowledgement and replays the same receipt', true],
  ] as const) {
    it(scenario, async t => {
      const env = createEnv();
      const { projectId } = await env.workspace.createProject(env.auth);
      const file = 'notes.txt';
      const base = buildProjectApiPath(projectId);
      await env.files.commitChanges(env.auth, { projectId, ops: [{ op: 'upsert_text', path: file, content: 'V1' }] });
      const read = async () => {
        const response = await env.studioApp.request(base + '/files/' + file);
        assert.equal(response.status, 200);
        return response.json() as Promise<{ content: string; version: string }>;
      };
      const initial = await read();
      assert.equal(initial.content, 'V1');
      const body = JSON.stringify({ operations: [{
        id: 'save-v2', files: [{ path: file, baseVersion: initial.version, content: 'V2' }],
      }] });
      const versions = () => env.pgClient.rows('project_versions').length;
      const before = versions();
      const history = env.pgClient.rows('project_history_entries').length;
      const post = t.mock.fn(() => env.studioApp.request(base + '/text-edits/batch', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      }));
      // Keep session and storage, but retire the idle handler and force cold reads.
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      t.mock.timers.tick(120_000);
      env.studioApp = env.createStudioApp();
      t.mock.method(env.hotTextCache, 'getText', async () => null);
      const first = await post();
      assert.equal(first.status, 200);
      const receipt = await first.clone().json();
      assert.equal(receipt.committed.length, 1);
      const [commit] = receipt.committed;
      assert.equal(commit.id, 'save-v2');
      assert.notEqual(commit.versions[file], initial.version);
      assert.equal(versions(), before + 1);

      if (loseReply) {
        // The proxy recorded the receipt, but the client never received the body.
        await first.body!.cancel();
        const observed = await read();
        assert.equal(observed.content, 'V2');
        assert.equal(observed.version, commit.versions[file]);
        const replay = await post();
        assert.equal(replay.status, 200);
        assert.deepEqual(await replay.json(), receipt);
      } else {
        assert.deepEqual(await first.json(), receipt);
      }
      const final = await read();
      assert.equal(final.content, 'V2');
      assert.equal(final.version, commit.versions[file]);
      assert.equal(post.mock.callCount(), loseReply ? 2 : 1);
      assert.equal(env.pgClient.rows('projects').length, 1);
      assert.equal(versions(), before + 1);
      assert.equal(env.pgClient.rows('project_history_entries').length, history + 1);
    });
  }
}
