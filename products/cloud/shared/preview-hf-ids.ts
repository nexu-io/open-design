import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHfIdOperations } from '../packages/edit-core/hf-id-operations.ts';

/** Resolve the preview host's parsers even when the project service runs from a read-only ZIP. */
export async function loadPreviewHfIds(runtimeRoot: string) {
  const require = createRequire(path.join(runtimeRoot, 'package.json'));
  async function runtimeExport(name: string, subpath: string) {
    const manifest = require.resolve(`${name}/package.json`);
    const pkg = JSON.parse(await readFile(manifest, 'utf8'));
    return import(pathToFileURL(path.join(path.dirname(manifest), pkg.exports[subpath].import)).href);
  }
  const [html, ids] = await Promise.all([
    runtimeExport('@hyperframes/core', './compiler/html-document'),
    runtimeExport('@hyperframes/parsers', './hf-ids'),
  ]);
  return createHfIdOperations(html, ids);
}
