/**
 * `DELETE /api/skills/:id` on a derived example id. `listSkills` surfaces
 * every `examples/<name>.html` next to a SKILL.md as its own row with the
 * synthetic id `<parent>:<name>`, and that row carries the PARENT's `dir`.
 * The row is `source: 'user'` for a user-installed parent, so Settings →
 * Skills offers it a delete button. Deleting it must never recursively
 * remove the parent skill: the request is refused and the parent survives.
 *
 * Assertions stay on HTTP status and on-disk state, not the error body.
 */
import type http from 'node:http';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { startServer } from '../../src/server.js';

describe('DELETE /api/skills/:id — derived example ids', () => {
  let server: http.Server;
  let baseUrl: string;
  let userSkillsDir: string;
  const seeded: string[] = [];

  beforeAll(async () => {
    const started = (await startServer({ port: 0, returnServer: true })) as {
      url: string;
      server: http.Server;
    };
    baseUrl = started.url;
    server = started.server;
    const dataDir = process.env.OD_DATA_DIR;
    if (!dataDir) throw new Error('OD_DATA_DIR is required for daemon route tests');
    userSkillsDir = path.join(dataDir, 'skills');
    mkdirSync(userSkillsDir, { recursive: true });
  });

  afterEach(() => {
    for (const dir of seeded.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  function seedGallerySkill(id: string): string {
    const dir = path.join(userSkillsDir, id);
    mkdirSync(path.join(dir, 'examples'), { recursive: true });
    seeded.push(dir);
    writeFileSync(
      path.join(dir, 'SKILL.md'),
      `---\nname: ${id}\ndescription: user skill with an example gallery\n---\nbody`,
    );
    writeFileSync(path.join(dir, 'examples', 'poster.html'), '<!doctype html><p>poster</p>');
    return dir;
  }

  it('lists the derived row as a user skill', async () => {
    seedGallerySkill('gallery-skill');
    const resp = await fetch(`${baseUrl}/api/skills/gallery-skill:poster`);
    expect(resp.status).toBe(200);
    const json = (await resp.json()) as { source?: string };
    expect(json.source).toBe('user');
  });

  it('refuses to delete a derived id and leaves the parent skill on disk', async () => {
    const dir = seedGallerySkill('gallery-skill');

    const resp = await fetch(`${baseUrl}/api/skills/gallery-skill:poster`, { method: 'DELETE' });
    expect(resp.status).toBeGreaterThanOrEqual(400);
    expect(resp.status).toBeLessThan(500);
    expect(existsSync(path.join(dir, 'SKILL.md'))).toBe(true);
    expect(existsSync(path.join(dir, 'examples', 'poster.html'))).toBe(true);
  });

  it('still deletes the parent skill by its own id', async () => {
    const dir = seedGallerySkill('gallery-skill');
    const resp = await fetch(`${baseUrl}/api/skills/gallery-skill`, { method: 'DELETE' });
    expect(resp.status).toBe(200);
    expect(existsSync(dir)).toBe(false);
  });
});
