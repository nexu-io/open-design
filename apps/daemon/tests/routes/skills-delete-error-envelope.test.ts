/**
 * `DELETE /api/skills/:id` must answer an unexpected failure with the same
 * `{ error: { code, message } }` envelope as its other failure paths, so web
 * and CLI clients can read one shape. The real daemon has no external trigger
 * for the catch-all (skill listing swallows IO errors), so this file mounts
 * the route directly with a catalog reader that throws and the production
 * `sendApiError`.
 */
import express from 'express';
import type http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { sendApiError } from '../../src/http/api-errors.js';
import { isLocalSameOrigin } from '../../src/origin-validation.js';
import { registerStaticResourceRoutes } from '../../src/routes/static-resource.js';

type RouteDeps = Parameters<typeof registerStaticResourceRoutes>[1];

describe('DELETE /api/skills/:id unexpected failure', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempRoot: string;

  // The daemon test tsconfig targets a lib without Promise.withResolvers.
  beforeAll(
    () =>
      new Promise<void>((resolve) => {
        tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'od-skills-delete-500-'));
        const app = express();
        app.use(express.json({ limit: '4mb' }));
        registerStaticResourceRoutes(app, {
          // Never read: the catalog read throws before the workspace gate.
          db: {} as unknown as RouteDeps['db'],
          http: {
            createSseResponse: () => undefined,
            isLocalSameOrigin,
            requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(),
            resolvedPortRef: {
              get current() {
                const address = server.address();
                return typeof address === 'object' && address ? address.port : 0;
              },
            },
            sendApiError,
            sendLiveArtifactRouteError: () => undefined,
            sendMulterError: () => undefined,
          },
          paths: {
            ARTIFACTS_DIR: path.join(tempRoot, 'artifacts'),
            BRANDS_DIR: path.join(tempRoot, 'brands'),
            BUNDLED_PETS_DIR: path.join(tempRoot, 'pets'),
            CRAFT_DIR: path.join(tempRoot, 'craft'),
            DESIGN_SYSTEMS_DIR: path.join(tempRoot, 'design-systems'),
            DESIGN_TEMPLATES_DIR: path.join(tempRoot, 'design-templates'),
            LIBRARY_DIR: path.join(tempRoot, 'library'),
            OD_BIN: path.join(tempRoot, 'od'),
            PROJECT_ROOT: tempRoot,
            PROJECTS_DIR: path.join(tempRoot, 'projects'),
            PROMPT_TEMPLATES_DIR: path.join(tempRoot, 'prompt-templates'),
            RUNTIME_DATA_DIR: path.join(tempRoot, 'data'),
            RUNTIME_DATA_DIR_CANONICAL: path.join(tempRoot, 'data'),
            SKILLS_DIR: path.join(tempRoot, 'skills'),
            USER_DESIGN_SYSTEMS_DIR: path.join(tempRoot, 'user-design-systems'),
            USER_DESIGN_TEMPLATES_DIR: path.join(tempRoot, 'user-design-templates'),
            USER_SKILLS_DIR: path.join(tempRoot, 'user-skills'),
          },
          resources: {
            listAllDesignSystems: async () => [],
            listAllSkills: async () => {
              throw new Error('boom');
            },
            listAllDesignTemplates: async () => [],
            listAllSkillLikeEntries: async () => [],
            mimeFor: () => 'application/octet-stream',
          },
        });

        server = app.listen(0, '127.0.0.1', () => {
          const address = server.address() as { port: number };
          baseUrl = `http://127.0.0.1:${address.port}`;
          resolve();
        });
      }),
  );

  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          fs.rmSync(tempRoot, { recursive: true, force: true });
          resolve();
        });
      }),
  );

  it('answers the catch-all 500 with a coded error envelope', async () => {
    const resp = await fetch(`${baseUrl}/api/skills/anything`, {
      method: 'DELETE',
      headers: { Origin: baseUrl },
    });

    expect(resp.status).toBe(500);
    expect(await resp.json()).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Error: boom' },
    });
  });
});
