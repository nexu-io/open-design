import assert from 'node:assert/strict';
import test from 'node:test';
import { reportChecks } from './check-report.mjs';

test('reports only executed steps, without leaking exception details', async () => {
  const results = [];
  const run = (mode, action) => reportChecks({ mode, version: '1.0.0-beta.3', digest: 'a'.repeat(64) },
    action, line => results.push(JSON.parse(line)));
  await run('isolated-stage', step => step('stage', () => {}));
  assert(results[0].untested.includes('restart'));
  await assert.rejects(run('public-install', step => {
    step('digest', () => {});
    step('signature', () => { throw Error('sensitive'); });
  }));
  assert.equal(results[1].steps.digest, 'passed');
  assert.equal(results[1].steps.signature, 'failed');
  assert.equal(results[1].steps.install, 'untested');
  assert.equal(results[1].outcome, 'failed');
  assert(!JSON.stringify(results).includes('sensitive'));
  await assert.rejects(run('isolated-verify', () => {}));
});
