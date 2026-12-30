import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { build } from 'vite';
import { resolveHost } from '../../../build/resolve-host.ts';

// The full Game build needs every media file. This links the remix panel's code on its own,
// so an import the mounted adapters do not provide fails here first.
test('the remix panel links against the mounted adapters', async t => {
  const root = resolve(import.meta.dirname, '../../..');
  const dir = mkdtempSync(resolve(root, '.game-remix-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = resolve(dir, 'entry.ts');
  const files = ['motion/game/heroDrawing.ts', 'motion/game/themeDrawing.ts', 'super-agent/GameHeroPicker.tsx', 'super-agent/GameThemeAiPicker.tsx', 'super-agent/GameRemixHost.tsx'];
  writeFileSync(entry, files.map((file, i) => `export * as m${i} from '../../../studio/src/${file}';`).join('\n'));
  const [bundle] = await build({
    configFile: false, root, logLevel: 'silent',
    plugins: [await resolveHost()],
    build: { write: false, lib: { entry, formats: ['es'] }, rolldownOptions: { external: [/^react/, /^open-design-ui/, /^virtual:/, /\.css$/] } },
  });
  const modules = bundle.output.flatMap(chunk => Object.keys(chunk.modules ?? {}));
  for (const file of files) assert.ok(modules.some(id => id.endsWith('/studio/src/' + file)), file);
  assert.ok(!modules.some(id => /motion\/(assetClient|chatOwner|swrCache)\.ts$/.test(id)));
});
