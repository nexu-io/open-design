import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import type { CloudEnv } from '../../auth/session.ts';
import { projects } from './index.ts';

function makeApp(db: Pool) {
  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    c.set('actor', {
      workspaceId: 'ws-1',
      appUserId: 'u-1',
      memberId: 'm-1',
      role: 'owner',
      writable: true,
    });
    await next();
  });
  app.route(
    '/projects',
    projects(db, fetch, {
      catalog: async () => [
        {
          id: 'happywan',
          name: 'HappyWan',
          displayName: 'HappyWan',
          modality: 'video',
          providerId: 'opendesign-account',
          providerKind: 'opendesign-account',
          categories: ['video'],
          source: 'live',
          description: 'Video gen',
          supportedModes: ['image-to-video'],
          capabilities: { durations: [5, 10], resolutions: ['720p', '1080p'] },
        },
      ],
    }),
  );
  return app;
}

test('OTVC-85: POST /projects/:id/canvases/:cid/run-review checks visibility, revision conflicts and returns RunReview rows & signature', async () => {
  const fakeDb = {
    async query(sql: string, params?: unknown[]) {
      if (sql.includes('FROM tv_projects')) {
        if (params?.[1] === 'hidden-proj') return { rows: [], rowCount: 0 };
        return { rows: [{ owner_member_id: 'm-1', visibility: 'private' }], rowCount: 1 };
      }
      if (sql.includes('FROM tv_canvases')) {
        return {
          rows: [
            {
              graph: {
                name: 'Canvas 1',
                nodes: [
                  {
                    id: 'vid-1',
                    type: 'video',
                    data: {
                      label: 'Shot 1',
                      prompt: 'Ocean waves',
                      model: 'happywan',
                      durationSec: 15,
                      resolution: '720p',
                    },
                  },
                  {
                    id: 'vid-2',
                    type: 'video',
                    data: {
                      label: 'Shot 2',
                      prompt: 'Harbor lights',
                      model: 'happywan',
                      durationSec: 5,
                      resolution: '720p',
                    },
                  },
                ],
                edges: [],
              },
              nodePositions: {},
              revision: '7',
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const app = makeApp(fakeDb);

  const hidden = await app.request('/projects/hidden-proj/canvases/can-1/run-review', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'all', expectedRevision: '7' }),
  });
  assert.equal(hidden.status, 404);

  const conflict = await app.request('/projects/proj-1/canvases/can-1/run-review', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'all', expectedRevision: '6' }),
  });
  assert.equal(conflict.status, 409);

  const badNode = await app.request('/projects/proj-1/canvases/can-1/run-review', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nodeIds: ['nonexistent'], expectedRevision: '7' }),
  });
  assert.equal(badNode.status, 400);

  const ok = await app.request('/projects/proj-1/canvases/can-1/run-review', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nodeIds: ['vid-1', 'vid-2'], expectedRevision: '7' }),
  });
  assert.equal(ok.status, 200);
  const review = await ok.json() as { signature: string; rows: Array<{ id: string; state: string; reason?: string; choices: unknown[] }> };
  assert.match(review.signature, /^[a-f0-9]{64}$/);
  assert.equal(review.rows.length, 2);
  const row1 = review.rows.find(r => r.id === 'vid-1');
  const row2 = review.rows.find(r => r.id === 'vid-2');
  assert.equal(row1?.state, 'blocked');
  assert.equal(row1?.reason, 'spec');
  assert.ok((row1?.choices.length ?? 0) > 0);
  assert.equal(row2?.state, 'run');
});
