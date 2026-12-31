import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkServiceBoundaries } from '../scripts/check-service-boundaries.ts';

async function withTree(files: Record<string, string>, run: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), 'service-boundaries-'));
  try {
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), content);
    }
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('the repository keeps local runtime code independent of the hosted service directories', async () => {
  await checkServiceBoundaries();
});

for (const [name, file, source] of [
  ['a value import from src', 'gateway/agent.ts', "import { CloudError } from '../src/contracts/errors.ts';\n"],
  ['a type-only import from src', 'shared/state.ts', "import type { AuthContext } from '../src/contracts/auth.ts';\n"],
  ['a dynamic import from gateway/cloud', 'server.ts', "const tools = await import('./gateway/cloud/game-tools.ts');\n"],
  ['a re-export from a service', 'studio/src/api.ts', "export { app } from '../../services/opentv-api/app.ts';\n"],
  ['the hosted bridge', 'scripts/local.ts', "import { bridge } from '../gateway/cloud-bridge.ts';\n"],
]) {
  test(`local runtime code cannot use ${name}`, async () => {
    await withTree({ [file]: source }, async root => {
      await assert.rejects(checkServiceBoundaries(root), new RegExp(`\\[local->hosted\\] ${file}`));
    });
  });
}

test('hosted code, hosted operator scripts and tests may import hosted code, and hosted code may import local code', async () => {
  await withTree({
    'gateway/cloud-bridge.ts': "import { CloudError } from '../src/contracts/errors.ts';\n",
    'gateway/cloud/game-tools.ts': "import { config } from '../../src/infra/config.ts';\n",
    'scripts/init-s3.ts': "import { createLogger } from '../src/infra/logger.ts';\n",
    'tests/bridge.test.ts': "import { config } from '../src/infra/config.ts';\n",
    'src/infra/config.ts': "import { env } from '../../shared/env.ts';\nexport const config = env;\n",
    'shared/env.ts': 'export const env = {};\n',
  }, root => checkServiceBoundaries(root));
});
