import assert from 'node:assert/strict';

export function clean(state) {
  removedHandler(state);
  for (const key of ['directory', 'registered', 'pending', 'autorun', 'running'])
    assert.equal(state[key], false, key);
  assert.equal(state.shortcuts, 0, 'shortcuts');
}

export function installed(state, activation) {
  for (const key of ['directory', 'executable', 'registered', 'location', 'uninstall'])
    assert.equal(state[key], true, key);
  assert.equal(state.pending, false, 'pending');
  assert.equal(state.shortcuts, 2, 'shortcuts');
  assert.equal(state.targets, 2, 'targets');
  if (activation) assert.equal(state.handler, true, 'handler');
}

export function removedHandler(state) {
  assert.equal(state.scheme, false, 'scheme');
}
