import assert from 'node:assert/strict';

const steps = ['digest', 'signature', 'install', 'registration', 'launch', 'uninstall',
  'stage', 'restart', 'draft', 'recovery'];

// A stage run cannot vouch for a later restart. A public installation cannot
// vouch for an isolated upgrade. Preserve unattempted steps in both cases.
export async function reportChecks({ mode, version, digest }, check, emit = console.log) {
  assert(['public-install', 'isolated-stage', 'isolated-verify'].includes(mode));
  assert.match(version, /^\d+\.\d+\.\d+-beta\.\d+$/);
  assert.match(digest, /^[0-9a-f]{64}$/);
  const results = Object.fromEntries(steps.map(key => [key, 'untested']));
  function step(name, run) {
    assert.equal(results[name], 'untested');
    results[name] = 'failed';
    const value = run();
    assert(!value?.then, 'Only synchronous checks may mark a step complete');
    results[name] = 'passed';
    return value;
  }
  let outcome = 'failed';
  try {
    await check(step);
    assert(Object.values(results).includes('passed') && !Object.values(results).includes('failed'));
    outcome = 'passed';
  } finally {
    emit(JSON.stringify({ mode, version, digest, outcome, steps: results,
      untested: steps.filter(key => results[key] === 'untested') }));
  }
}
