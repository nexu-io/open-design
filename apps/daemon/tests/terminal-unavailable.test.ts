import type { ApiErrorResponse } from '@open-design/contracts';
import express from 'express';
import type http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { sendApiError } from '../src/http/api-errors.js';
import { registerTerminalRoutes, type RegisterTerminalRoutesDeps } from '../src/routes/terminal.js';
import { NodePtyUnavailableError } from '../src/services/node-pty.js';
import { createTerminalService } from '../src/terminals.js';

/**
 * When node-pty's native addon cannot load (e.g. a Linux source install where
 * pnpm skipped node-pty's build script), `POST /api/projects/:id/terminals`
 * must tell the caller why and how to fix it, not only "could not be loaded".
 * The underlying loader error is node-pty's own `loadNativeModule` text; its
 * trailing Node `Require stack` (absolute host paths) is not forwarded.
 */
const NATIVE_LOAD_ERROR = new Error(
  "Failed to load native module: pty.node, checked: build/Release, build/Debug, prebuilds/linux-x64: "
    + "Error: Cannot find module '../build/Release//pty.node'\n"
    + 'Require stack:\n'
    + '- /home/someone/open-design/node_modules/node-pty/lib/utils.js',
);

describe('terminal create when the native PTY helper is unavailable', () => {
  let server: http.Server;
  let baseUrl = '';
  let loadError: unknown = null;

  beforeAll(async () => {
    const terminals = createTerminalService({
      loadPty: async () => {
        throw loadError;
      },
    });
    const app = express();
    app.use(express.json());
    // Only the deps the create route reads; the rest of RouteDeps is unused here.
    const deps = {
      db: {},
      http: { sendApiError, createSseResponse: () => undefined },
      paths: { PROJECTS_DIR: '/projects' },
      projectStore: { getProject: () => ({ id: 'project-a', metadata: null }) },
      projectFiles: { resolveProjectDir: () => process.cwd() },
      terminals,
      authorizeProjectRequest: async () => true,
    } as unknown as RegisterTerminalRoutesDeps;
    registerTerminalRoutes(app, deps);
    // The daemon's tsconfig lib predates ES2024, so no Promise.withResolvers.
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing address');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const createTerminal = () =>
    fetch(`${baseUrl}/api/projects/project-a/terminals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cols: 80, rows: 24 }),
    });

  it('answers with the native load reason and a rebuild remedy', async () => {
    loadError = new NodePtyUnavailableError(NATIVE_LOAD_ERROR);

    const resp = await createTerminal();
    const body = (await resp.json()) as ApiErrorResponse;

    expect(resp.status).toBe(500);
    expect(body.error.code).toBe('TERMINAL_SPAWN_FAILED');
    expect(body.error.message).toContain(
      "Failed to load native module: pty.node, checked: build/Release, build/Debug, prebuilds/linux-x64",
    );
    expect(body.error.message).toContain('pnpm -r rebuild node-pty');
    expect(body.error.message).not.toContain('Require stack');
    expect(body.error.message).not.toContain('/home/someone');
    expect(body.error.details).toMatchObject({
      reason: 'NODE_PTY_UNAVAILABLE',
      cause: expect.stringContaining('Failed to load native module: pty.node'),
    });
    expect(body.error.retryable).toBe(false);
  });

  it('keeps other spawn failures on their own message without the rebuild hint', async () => {
    loadError = new Error('posix_spawnp failed.');

    const resp = await createTerminal();
    const body = (await resp.json()) as ApiErrorResponse;

    expect(resp.status).toBe(500);
    expect(body.error.code).toBe('TERMINAL_SPAWN_FAILED');
    expect(body.error.message).toBe('posix_spawnp failed.');
    expect(body.error.details).toBeUndefined();
  });
});
