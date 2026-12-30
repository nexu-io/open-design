import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { INITIAL_WORKFLOW_RUNS_LIMIT, shouldReloadWorkbenchOnAuth } from './dramaAdHelpers';

describe('drama-ad initial load performance guards', () => {
  it('keeps WorkflowAppPage initial chunk free of full assets.css and static queue/stage/modal/schema imports', () => {
    const source = readFileSync(path.resolve(__dirname, 'WorkflowAppPage.tsx'), 'utf8');
    expect(source).not.toMatch(/import\s+['"]\.\.\/motion\/assets\.css['"]/);
    expect(source).not.toMatch(/import\s+['"]\.\/workflowAppsStage\.css['"]/);
    expect(source).not.toMatch(/import\s+\{[^}]*DramaAdQueuePanel[^}]*\}\s+from\s+['"]\.\/DramaAdQueuePanel['"]/);
    expect(source).not.toMatch(/import\s+\{[^}]*DramaAdStagePanel[^}]*\}\s+from\s+['"]\.\/DramaAdStagePanel['"]/);
    expect(source).not.toMatch(/import\s+\{[^}]*DramaAdModals[^}]*\}\s+from\s+['"]\.\/DramaAdModals['"]/);
    expect(source).not.toMatch(/import\s+\{[^}]*SchemaWorkflowAppMain[^}]*\}\s+from\s+['"]\.\/SchemaWorkflowAppMain['"]/);
    expect(source).toContain('lazyWithChunkReload(loadDramaAdQueuePanel)');
    expect(source).toContain('lazyWithChunkReload(loadSchemaWorkflowAppMain)');
    // The two visible panes now load independently on mount. Only the modal is speculative.
    expect(source).toContain('lazyWithChunkReload(loadDramaAdStagePanel)');
    expect(source).toContain('lazyWithChunkReload(loadDramaAdModals)');
    expect(source).toContain('warmModule(loadDramaAdModals)');
  });

  it('retains workflowAppsStage.css on schema-form workflow app routes', () => {
    const schemaSource = readFileSync(path.resolve(__dirname, 'SchemaWorkflowAppMain.tsx'), 'utf8');
    expect(schemaSource).toMatch(/import\s+['"]\.\/workflowAppsStage\.css['"]/);
  });

  it('caps the default runs fetch limit well below 100 to keep initial/polled payloads bounded', () => {
    expect(INITIAL_WORKFLOW_RUNS_LIMIT).toBe(30);
  });

  it('skips duplicate reload when account hydrates from initial null/loading to signed-in without 401', () => {
    expect(
      shouldReloadWorkbenchOnAuth({
        prevIdentity: null,
        nextIdentity: 'user-1:ws-1',
        prevAccountState: undefined,
        authRequired: false,
        lastRecoveryIdentity: null,
        bootstrapIdentity: null,
      }),
    ).toEqual({ reload: false, force: false });

    expect(
      shouldReloadWorkbenchOnAuth({
        prevIdentity: null,
        nextIdentity: 'user-1:ws-1',
        prevAccountState: 'loading',
        authRequired: false,
        lastRecoveryIdentity: null,
        bootstrapIdentity: 'user-1:ws-1',
      }),
    ).toEqual({ reload: false, force: false });
  });

  it('still force-reloads on real sign-in, 401 recovery, workspace switch, or mismatched bootstrap identity', () => {
    // Guest signed in from signed-out state
    expect(
      shouldReloadWorkbenchOnAuth({
        prevIdentity: null,
        nextIdentity: 'user-1:ws-1',
        prevAccountState: 'signed-out',
        authRequired: false,
        lastRecoveryIdentity: null,
        bootstrapIdentity: null,
      }),
    ).toEqual({ reload: true, force: true });

    // 401 banner recovery even if previous state was loading
    expect(
      shouldReloadWorkbenchOnAuth({
        prevIdentity: null,
        nextIdentity: 'user-1:ws-1',
        prevAccountState: 'loading',
        authRequired: true,
        lastRecoveryIdentity: null,
        bootstrapIdentity: null,
      }),
    ).toEqual({ reload: true, force: true });

    // Workspace or account switch
    expect(
      shouldReloadWorkbenchOnAuth({
        prevIdentity: 'user-1:ws-1',
        nextIdentity: 'user-1:ws-2',
        prevAccountState: 'signed-in',
        authRequired: false,
        lastRecoveryIdentity: null,
        bootstrapIdentity: 'user-1:ws-1',
      }),
    ).toEqual({ reload: true, force: true });

    // Mount bootstrap belonged to a different workspace/user
    expect(
      shouldReloadWorkbenchOnAuth({
        prevIdentity: null,
        nextIdentity: 'user-2:ws-2',
        prevAccountState: 'loading',
        authRequired: false,
        lastRecoveryIdentity: null,
        bootstrapIdentity: 'user-1:ws-1',
      }),
    ).toEqual({ reload: true, force: true });
  });
});
