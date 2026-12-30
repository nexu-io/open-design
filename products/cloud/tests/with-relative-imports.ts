import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** Lists repository files with every file they import by relative path, so a copied fixture stays complete. */
export async function withRelativeImports(files: Iterable<string>): Promise<Set<string>> {
  const found = new Set(files);
  for (const file of found) {
    if (!/\.[cm]?[jt]s$/.test(file)) continue;
    const source = await readFile(new URL('../' + file, import.meta.url), 'utf8');
    for (const [, specifier] of source.matchAll(/^(?:import|export)\b[^'"]*?['"](\.{1,2}\/[^'"]+)['"]/gm)) {
      found.add(path.posix.join(path.posix.dirname(file), specifier));
    }
  }
  return found;
}
