import { cp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { GameProjects } from '../game-projects.ts';

// Reproduce the on-disk layout of a single-player game created before blank drafts.
export async function installLegacyArcade(service: GameProjects, id: string) {
  const dir = path.join(service.root, id);
  const metaPath = path.join(dir, 'game.json');
  const meta = JSON.parse(await readFile(metaPath, 'utf8'));
  await cp(path.join(service.kits, 'arcade-2d'), dir, { recursive: true });
  await writeFile(metaPath, JSON.stringify({ ...meta, kit: 'arcade-2d' }));
}
