import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildWorkspacePermissions, buildWorkspaceSeatSummary, type WorkspaceCollabContext } from '@open-design/contracts';
import { activeFileSharesBeforeDelete } from '../../../src/components/project-actions/activeFileSharesBeforeDelete';

const context: WorkspaceCollabContext = {
  workspaceId: 'ws', workspaceType: 'personal', workspaceMemberId: 'member', role: 'owner',
  memberStatus: 'active', lifecycleState: 'active', billingState: 'active', planId: null,
  providerMode: 'platform_credits', seatSummary: buildWorkspaceSeatSummary({ seatLimit: 1, usedSeats: 1 }),
  permissions: buildWorkspacePermissions({ role: 'owner', lifecycleState: 'active' }),
};
const request = vi.fn<typeof fetch>();
beforeEach(() => { request.mockReset(); vi.stubGlobal('fetch', request); });
afterEach(() => { vi.unstubAllGlobals(); });

it('returns null without reading when no HTML file is targeted', async () => {
  await expect(activeFileSharesBeforeDelete('project', ['notes.md'], context)).resolves.toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it('reports zero active links without a workspace context and never reads share-state', async () => {
  await expect(activeFileSharesBeforeDelete('project', ['index.html'], null)).resolves.toBe(0);
  await expect(activeFileSharesBeforeDelete('project', ['index.html'], undefined)).resolves.toBe(0);
  expect(request).not.toHaveBeenCalled();
});

it('with a workspace context counts only active links of the targeted HTML files', async () => {
  request.mockResolvedValue(Response.json({ projectId: 'project', bindingExists: true, hasEverShared: true, publications: [
    { sourceFilePath: 'index.html', slug: 'first', status: 'active' },
    { sourceFilePath: 'other.html', slug: 'second', status: 'active' },
    { sourceFilePath: 'old.html', slug: 'old', status: 'stopped' },
  ] }));
  await expect(activeFileSharesBeforeDelete('project', ['index.html', 'old.html'], context)).resolves.toBe(1);
  expect(request).toHaveBeenCalledWith('/api/projects/project/share-state', expect.objectContaining({ headers: expect.objectContaining({ 'x-od-workspace-id': 'ws' }) }));
});

it('with a workspace context still fails closed on an unavailable share-state read', async () => {
  request.mockResolvedValue(new Response('', { status: 503 }));
  await expect(activeFileSharesBeforeDelete('project', ['index.html'], context)).rejects.toThrow();
});
