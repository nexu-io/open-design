import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { apiUrl } from '../../shared/api-paths.ts';
import { createBrowserSession, SESSION_COOKIE_NAME } from '../../src/auth/index.ts';
import { buildProjectApiPath } from '../../studio/src/utils/projectRouting.ts';
import type { createApiFixture } from './api-integration.test.ts';

type Fixture = Pick<ReturnType<typeof createApiFixture>, 'app' | 'authStore' | 'config'>;
type Owner = {
  auth: Parameters<typeof createBrowserSession>[1];
  project: { projectId: string };
  get(path: string): Promise<Response> | Response;
};

export function projectSessionRequest({ app, config }: Fixture) {
  return (session: Awaited<ReturnType<typeof createBrowserSession>>, path: string, method = 'GET', elementIds?: string[]) =>
    app.request(new URL(path, config.APP_PUBLIC_ORIGIN), {
      method,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
        Origin: config.APP_PUBLIC_ORIGIN,
        'Content-Type': 'application/json',
      },
      body: elementIds ? JSON.stringify({ elementIds }) : undefined,
    });
}

export async function verifyProjectSessionSwitch(
  t: TestContext,
  fixture: Fixture,
  createOwner: (label: string) => Promise<Owner>,
) {
  await t.test('ODSM-077 rejects stale A and current B writes to project P after the account switch', async () => {
    const { authStore } = fixture;
    const request = projectSessionRequest(fixture);
    const original = await createOwner('resume-a');
    const current = await createOwner('resume-b');
    const project = buildProjectApiPath(original.project.projectId, 'selection');
    const sessionA = await createBrowserSession(authStore, original.auth);
    assert.equal((await request(sessionA, project, 'PUT', ['original'])).status, 200);
    assert.equal((await request(sessionA, '/auth/logout', 'POST')).status, 200);
    assert.equal((await request(sessionA, project, 'PUT', ['stale'])).status, 401);
    // A fresh B session can write its own project, but reopening P cannot restore A's access.
    const sessionB = await createBrowserSession(authStore, current.auth);
    assert.equal((await request(sessionB, buildProjectApiPath(current.project.projectId, 'selection'), 'PUT', ['current'])).status, 200);
    assert.equal((await request(sessionB, apiUrl(`projects/${original.project.projectId}`))).status, 404);
    assert.equal((await request(sessionB, project)).status, 404);
    const denied = await request(sessionB, project, 'PUT', ['foreign']);
    assert.equal(denied.status, 404);
    assert.equal((await denied.json()).code, 'PROJECT_NOT_FOUND');
    const unchanged = await original.get(project);
    assert.equal(unchanged.status, 200);
    assert.deepEqual((await unchanged.json()).elementIds, ['original']);
  });
}
