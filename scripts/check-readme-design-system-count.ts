import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const countMarker = /<!-- design-system-count -->(\d+)<!-- \/design-system-count -->/g;

export async function readmeDesignSystemCountErrors(repoRoot: string): Promise<string[]> {
  const catalog = path.join(repoRoot, 'design-systems');
  const folders = await readdir(catalog, { withFileTypes: true });
  let expected = 0;
  for (const folder of folders) {
    if (!folder.isDirectory() || folder.name === '_schema') continue;
    const files = await readdir(path.join(catalog, folder.name), { withFileTypes: true });
    if (files.some((file) => file.isFile() && file.name === 'DESIGN.md')) expected++;
  }
  if (expected === 0) return ['No bundled design systems found under design-systems/*/DESIGN.md.'];

  const readme = await readFile(path.join(repoRoot, 'README.md'), 'utf8');
  const counts = [...readme.matchAll(countMarker)];
  const openings = readme.split('<!-- design-system-count -->').length - 1;
  const closings = readme.split('<!-- /design-system-count -->').length - 1;
  if (counts.length === 0 || counts.length !== openings || counts.length !== closings) {
    return ['README.md must mark current catalog counts with <!-- design-system-count -->N<!-- /design-system-count -->.'];
  }
  return counts.flatMap(([_, shown]) => shown === String(expected) ? [] : [
    `README.md reports ${shown} bundled design systems; design-systems/*/DESIGN.md contains ${expected}. Update the marked count.`,
  ]);
}

export async function checkReadmeDesignSystemCount({ repoRoot }: { repoRoot: string }): Promise<boolean> {
  const errors = await readmeDesignSystemCountErrors(repoRoot);
  for (const error of errors) console.error(error);
  return errors.length === 0;
}
