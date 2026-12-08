import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'vitest';
import { readmeDesignSystemCountErrors } from '../../../scripts/check-readme-design-system-count.ts';

const marked = (n: number) => `<!-- design-system-count -->${n}<!-- /design-system-count -->`;

test('checks current README claims against top-level bundled DESIGN.md files', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'od-readme-catalog-'));
  t.onTestFinished(() => rm(root, { recursive: true, force: true }));
  for (const name of ['legacy', 'bundled', '_schema', 'misc/subpackage']) {
    const dir = path.join(root, 'design-systems', name);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'DESIGN.md'), '# Fixture');
  }
  await writeFile(path.join(root, 'design-systems/bundled/manifest.json'), '{}');
  const readme = path.join(root, 'README.md');
  await writeFile(readme, `Launch included 1 design system. Today: ${marked(2)}. Also ${marked(2)}.\n`);
  assert.deepEqual(await readmeDesignSystemCountErrors(root), []);

  await writeFile(readme, `${marked(2)} and ${marked(1)}\n`);
  assert.match((await readmeDesignSystemCountErrors(root)).join('\n'), /reports 1.*contains 2/);

  await writeFile(readme, `${marked(2)} <!-- design-system-count -->many<!-- /design-system-count -->\n`);
  assert.match((await readmeDesignSystemCountErrors(root)).join('\n'), /must mark current catalog counts/);

  await writeFile(readme, 'Launch included 1 design system.\n');
  assert.match((await readmeDesignSystemCountErrors(root)).join('\n'), /must mark current catalog counts/);

  for (const name of ['legacy', 'bundled']) {
    await rm(path.join(root, 'design-systems', name), { recursive: true });
  }
  assert.match((await readmeDesignSystemCountErrors(root)).join('\n'), /No bundled design systems found/);
});
