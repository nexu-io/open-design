/**
 * `DELETE /api/skills/:id` on a user skill that shadows a built-in of the
 * same id. Skill roots resolve `[USER_SKILLS_DIR, SKILLS_DIR]` with the
 * first match winning, so editing or installing a skill whose id equals a
 * built-in's leaves a user copy that the Skills list shows as `source:
 * 'user'` with a delete button. Deleting it must remove the user copy (the
 * built-in then reappears), while a pure built-in stays undeletable.
 *
 * Assertions stay on HTTP status and on-disk state, not the error body.
 */
import type http from 'node:http';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { startServer } from '../../src/server.js';

// Ships under the repo's bundled `skills/` root (SKILLS_DIR).
const BUILT_IN_ID = 'ad-creative';

describe('DELETE /api/skills/:id — user copy shadowing a built-in', () => {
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

  async function skillSource(id: string): Promise<string | undefined> {
    const resp = await fetch(`${baseUrl}/api/skills/${encodeURIComponent(id)}`);
    if (resp.status !== 200) return undefined;
    const json = (await resp.json()) as { source?: string };
    return json.source;
  }

  it('removes the user copy and lets the built-in reappear', async () => {
    const dir = path.join(userSkillsDir, BUILT_IN_ID);
    mkdirSync(dir, { recursive: true });
    seeded.push(dir);
    writeFileSync(
      path.join(dir, 'SKILL.md'),
      `---\nname: ${BUILT_IN_ID}\ndescription: user override of a built-in\n---\nuser body`,
    );
    expect(await skillSource(BUILT_IN_ID)).toBe('user');

    const resp = await fetch(`${baseUrl}/api/skills/${BUILT_IN_ID}`, { method: 'DELETE' });
    expect(resp.status).toBe(200);
    expect(existsSync(dir)).toBe(false);
    expect(await skillSource(BUILT_IN_ID)).toBe('built-in');
  });

  it('still refuses to delete a built-in that has no user copy', async () => {
    expect(await skillSource(BUILT_IN_ID)).toBe('built-in');
    const resp = await fetch(`${baseUrl}/api/skills/${BUILT_IN_ID}`, { method: 'DELETE' });
    expect(resp.status).toBe(403);
    expect(await skillSource(BUILT_IN_ID)).toBe('built-in');
  });
});
