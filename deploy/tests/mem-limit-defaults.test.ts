import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// The container memory cap default is duplicated in the Compose file, the
// installer, and the example env file. A single agent run (daemon plus an
// OpenCode child of ~250 MiB RSS) does not fit under 384m, so the container
// sits at its cgroup limit and the daemon stops answering (#8933). These
// checks run without Docker.

const repoRoot = join(import.meta.dirname, '../..');
const MIN_DEFAULT_BYTES = 768 * 1024 * 1024;

function toBytes(value: string): number {
  const match = /^([0-9]+)([kmg]?)$/i.exec(value.trim());
  assert.ok(match, `unparseable memory value: ${value}`);
  const units: Record<string, number> = { '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 };
  return Number(match[1]) * units[match[2].toLowerCase()];
}

async function extract(relPath: string, pattern: RegExp): Promise<string> {
  const content = await readFile(join(repoRoot, relPath), 'utf8');
  const match = pattern.exec(content);
  assert.ok(match, `${relPath} has no memory-limit default matching ${pattern}`);
  return match[1];
}

async function readDefaults() {
  return {
    compose: await extract(
      'deploy/docker-compose.yml',
      /mem_limit:\s*\$\{OPEN_DESIGN_MEM_LIMIT:-([0-9]+[kmg]?)\}/,
    ),
    installer: await extract('deploy/scripts/install.sh', /^DEFAULT_MEM_LIMIT="([^"]+)"/m),
    envExample: await extract('deploy/.env.example', /^OPEN_DESIGN_MEM_LIMIT=(\S+)/m),
  };
}

test('memory-limit defaults agree across compose, installer and .env.example', async () => {
  const { compose, installer, envExample } = await readDefaults();
  assert.equal(installer, compose, 'install.sh DEFAULT_MEM_LIMIT differs from docker-compose.yml');
  assert.equal(envExample, compose, '.env.example OPEN_DESIGN_MEM_LIMIT differs from docker-compose.yml');
});

test('memory-limit default leaves headroom for one agent run (>= 768 MiB)', async () => {
  const { compose, installer, envExample } = await readDefaults();
  for (const [name, value] of Object.entries({ compose, installer, envExample })) {
    assert.ok(toBytes(value) >= MIN_DEFAULT_BYTES, `${name} default ${value} is below 768m`);
  }
});
