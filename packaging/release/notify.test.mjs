import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { card, notify } from './notify.mjs';

test('disabled and incomplete configuration skip; failures stay on the alert route', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'notify-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const facts = { version: '1.0.0-beta.3', event: 'failure', runId: 11, releaseId: 12, target: 'all', log: 'private' };
  const env = { RUNNER_TEMP: dir, GITHUB_RUN_ATTEMPT: '1', GITHUB_REF: 'refs/heads/next-beta-publish',
    GITHUB_REPOSITORY: 'nexu-io/open-design' };
  assert.equal(await notify(facts, env, assert.fail), 'disabled');
  env.NEXT_NOTIFY_ENABLED = 'true';
  env.NEXT_RELEASE_WEBHOOK = 'https://open.feishu.cn/open-apis/bot/v2/hook/release';
  env.NEXT_RELEASE_SIGNING_SECRET = 'fixture';
  assert.equal(await notify(facts, env, assert.fail), 'unconfigured');
  env.NEXT_ALERT_WEBHOOK = 'https://open.feishu.cn/open-apis/bot/v2/hook/alert';
  env.NEXT_ALERT_SIGNING_SECRET = 'fixture';
  const calls = [];
  const post = async (url, options) => {
    calls.push([url, JSON.parse(options.body)]);
    return Response.json({ code: 0 });
  };
  assert.equal(await notify(facts, env, post), 'sent');
  assert.equal(await notify(facts, env, post), 'duplicate');
  assert.equal(calls[0][0], env.NEXT_ALERT_WEBHOOK);
  assert.equal(calls[0][1].card.header.template, 'red');
  assert.doesNotMatch(JSON.stringify(calls[0][1]), /private|fixture|安装包可用/);
  assert.equal(await notify({ ...facts, event: 'success' }, env, post), 'sent');
  assert.equal(calls[1][0], env.NEXT_RELEASE_WEBHOOK);
  assert.equal(calls.length, 2);
  assert.equal(await notify({ ...facts, releaseId: 13 }, env, async () => Response.json({ code: 1 })), 'rejected');
  assert.equal(await notify({ ...facts, releaseId: 14 }, env, async () => { throw Error('timeout'); }), 'delivery failed');
  assert.throws(() => card({ ...facts, version: 'https://example.org' }));
});
