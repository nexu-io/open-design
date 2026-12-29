import assert from 'node:assert/strict';
import { it } from 'node:test';
import { testClient } from 'hono/testing';
import type { createProjectsRouter } from '../../src/routes/projects.ts';
import type { createDisklessStudioApp } from '../../src/studio/index.ts';
import type { createStudioTestEnv } from './studio-diskless.test.ts';

export interface StudioTestOptions {
  catalog?: Parameters<typeof createProjectsRouter>[0]['catalog'];
  renderProgressKeepaliveMs?: number;
  programmatic?: boolean;
  fontCatalog?: Parameters<typeof createDisklessStudioApp>[0]['fontCatalog'];
  cloudTracking?: Parameters<typeof createDisklessStudioApp>[0]['cloudTracking'];
}

function createProject(env: ReturnType<typeof createStudioTestEnv>, json: Record<string, unknown>) {
  // The router registers its routes imperatively, so Hono cannot infer its client schema.
  const client = testClient(env.projectsApp) as {
    'motion-api': { projects: { $post(input: { json: Record<string, unknown> }): Promise<Response> } };
  };
  return client['motion-api'].projects.$post({ json });
}

export function registerProjectCreationCases(createEnv: typeof createStudioTestEnv) {
  it('rejects unsupported project types before creating a project', async () => {
    const env = createEnv();
    for (const projectType of ['motion', '', 1, ['template'], {}]) {
      const response = await createProject(env, { projectType });
      assert.equal(response.status, 400);
      const body = await response.json() as { code: string; applied: boolean; error: string };
      assert.equal(body.code, 'INVALID_ARGUMENT');
      assert.equal(body.applied, false);
      assert.match(body.error, /projectType/);
    }
    assert.equal((await env.workspace.getCatalog(env.auth)).projects.length, 0);
  });

  it('preserves explicit project types and the default when omitted', async () => {
    for (const projectType of ['natural_language', 'reference_video', 'legacy', undefined]) {
      const env = createEnv();
      const response = await createProject(env, { projectType });
      assert.equal(response.status, 201);
      const { projectId } = await response.json() as { projectId: string };
      const project = await env.workspace.getProject(env.auth, projectId);
      assert.equal(project.projectType, projectType ?? 'natural_language');
    }
  });

  it('defaults a null project type to natural_language', async () => {
    const env = createEnv();
    const response = await createProject(env, { projectType: null });
    assert.equal(response.status, 201);
    const { projectId } = await response.json() as { projectId: string };
    const project = await env.workspace.getProject(env.auth, projectId);
    assert.equal(project.projectType, 'natural_language');
  });

  it('clones the requested template with a null project type', async () => {
    const env = createEnv({
      catalog: {
        async cloneTemplateToProject(auth, { templateId }) {
          const project = await env.workspace.createProject(auth, { templateId });
          return {
            ...project,
            replayed: undefined,
            titleKey: null,
            templateId,
            projectType: 'template',
            fileCount: 0,
            files: [],
          };
        },
      },
    });
    const response = await createProject(env, { projectType: null, templateId: 'sample-template' });
    assert.equal(response.status, 201);
    const { project } = await response.json() as { project: { templateId: string; projectType: string } };
    assert.equal(project.templateId, 'sample-template');
    assert.equal(project.projectType, 'template');
  });

  it('keeps the templateId requirement for template projects', async () => {
    const env = createEnv();
    const response = await createProject(env, { projectType: 'template' });
    assert.equal(response.status, 400);
    assert.match((await response.json() as { error: string }).error, /templateId/);
  });
}
