import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// The unsigned installer deliberately leaves Classes untouched. The journey
// transaction fixture can separately exercise the original registration code.
export function protocolFixture(env, installer, observer, ps, state) {
  const folder = join(env.OD_SCRATCH, 'activation');
  const stage = dirname(installer);
  mkdirSync(folder);
  for (const name of ['registration.ps1', 'link.cs', 'link.dll']) copyFileSync(join(stage, name), join(folder, name));
  const identity = JSON.parse(readFileSync(join(stage, 'identity.json')));
  if (!identity.fixture || state().scheme) throw Error('Unexpected protocol owner');
  writeFileSync(join(folder, 'identity.json'), JSON.stringify({
    ...identity, fixture: false, publisher: 'Unsigned CI fixture',
  }));
  env.OD_FIXTURE_DIR = folder;
  const toggle = remove => {
    env.OD_REMOVE_HANDLER = remove ? '1' : '0';
    ps('activation', join(dirname(observer), 'transaction.ps1'));
  };
  if (state().running) ps('quit');
  try {
    toggle(false);
    if (!state().handler) throw Error('Protocol command or owner mismatch');
    ps('capture');
    ps('wake');
    ps('ready');
    if (!state().window) throw Error('Protocol cold launch failed');
    ps('quit');
  } finally {
    toggle(true);
    if (state().scheme) throw Error('Test protocol was not removed');
  }
}
