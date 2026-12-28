// Read-only rehearsal probe. Stage and recheck an update without launching it.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { source } from '../../apps/desktop/dist/update-source.js';
import { checkUpdateV2, stageUpdateV2, updateRoot } from '../../packages/desktop-adapters/dist/index.js';
import { readBack } from './read-back.mjs';
import { check } from './next-store.mjs';

const [target, version, expected] = process.argv.slice(2);
check(['darwin-arm64', 'darwin-x64', 'win32-x64'].includes(target), 'Choose a supported target');
const [platform, arch] = target.split('-');
const url = updateRoot('test');
const root = mkdtempSync(join(tmpdir(), 'next-recheck-'));
const client = {
  root, source: { channel: 'test', url, publicKeyPem: source.publicKeyPem },
  target: { platform, arch, version },
  state: () => ({ effectiveArch: arch, policy: {
    source: 'built-in', disableAutoUpdates: false, primaryRootRevoked: false, revokedShellVersions: [],
  } }),
  async read(address, signal, consume) {
    check(address.startsWith(url), 'Unexpected root');
    const bytes = await readBack(address, { maxBytes: address.endsWith('.json') ? 16384 : 2 ** 30 });
    signal.throwIfAborted();
    await consume(bytes);
  },
};
const terminal = createInterface({ input: process.stdin, output: process.stdout });
try {
  const signal = new AbortController().signal;
  const staged = await stageUpdateV2(client, signal, async () => true);
  check(staged?.item.version === expected, 'Expected release unavailable');
  check(await checkUpdateV2(client, signal, staged.item), 'Already withdrawn');
  await terminal.question('Staged and eligible. Pause and verify in another terminal, then press Return. ');
  check(!await checkUpdateV2(client, signal, staged.item), 'Still eligible');
  await staged.dispose();
  console.log('PASS staged update rejected and discarded');
} finally {
  terminal.close();
  rmSync(root, { recursive: true, force: true });
}
