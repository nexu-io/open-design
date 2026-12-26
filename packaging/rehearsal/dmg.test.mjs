import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mounted } from './dmg.mjs';

function fixture(t, statuses) {
  const calls = [];
  const warnings = t.mock.method(console, 'warn', () => {});
  function run(tool, ...args) {
    if (args[0] === 'attach') return;
    calls.push([tool, ...args]);
    if (tool === 'sleep') return;
    const status = statuses.shift();
    if (status) throw Object.assign(Error('detach failed'), { status });
  }
  return { run, calls, warnings: () => warnings.mock.calls.map(call => call.arguments[0]) };
}

const detach = ['hdiutil', 'detach', 'volume'];
const retries = [detach, ...[1, 2, 4, 8, 12].flatMap(seconds => [['sleep', String(seconds)], detach])];

test('a busy layout volume detaches on the second attempt without repeating the visit', t => {
  const { run, calls } = fixture(t, [16, 0]);
  let visits = 0;
  mounted(run, 'layout.dmg', 'volume', '-readwrite', () => { visits++; });
  assert.equal(visits, 1);
  assert.deepEqual(calls, [detach, ['sleep', '1'], detach]);
});

test('persistent busy status fails after six attempts without forcing the volume off', t => {
  const { run, calls, warnings } = fixture(t, Array(6).fill(16));
  assert.throws(() => mounted(run, 'app.dmg', 'volume', '-readonly', () => {}), { status: 16 });
  assert.deepEqual(calls, retries);
  assert.match(warnings().join(' '), /attempt 6/);
});

test('a detach error other than exit 16 fails immediately', t => {
  const { run, calls } = fixture(t, [1]);
  assert.throws(() => mounted(run, 'layout.dmg', 'volume', '-readwrite', () => {}), { status: 1 });
  assert.deepEqual(calls, [detach]);
});

test('a visit error survives even when every detach is busy', t => {
  const { run, calls, warnings } = fixture(t, Array(6).fill(16));
  const original = Error('verification failed');
  assert.throws(() => mounted(run, 'app.dmg', 'volume', '-readonly', () => { throw original; }),
    error => error === original);
  assert.deepEqual(calls, retries);
  assert.match(warnings().join(' '), /attempt 6/);
});
