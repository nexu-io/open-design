import { afterEach, expect, it, vi } from 'vitest';
import { openBrowserMembersConsole } from '../src/collab/browser-workspace';
import { workspaceScopeHeaders } from '../src/collab/workspace-identity';
import { workspaceContextFixture } from './helpers/workspace-context';

const base = workspaceContextFixture({ workspaceId: 'team', workspaceMemberId: 'member' });
const context = {
  ...base, permissions: { ...base.permissions, canInviteMembers: true },
  workspaceSettingsUrl: 'https://amr.example/settings?workspaceId=team',
  authFlow: 'browser_oidc',
};
const headers = { 'x-od-workspace-id': 'team', 'x-od-workspace-member-id': 'member' };
afterEach(() => vi.unstubAllGlobals());

it('sends only the selected principal and rejects incomplete scope', () => {
  expect(workspaceScopeHeaders(context)).toEqual(headers);
  expect(() => workspaceScopeHeaders({ ...context, workspaceMemberId: ' ' })).toThrow();
  expect(() => workspaceScopeHeaders({ ...context, workspaceId: '' })).toThrow();
});

it.each([
  ['https://amr.example/team?workspaceId=team', true],
  ['https://amr.example/team?workspaceId=other', false],
  ['https://other.example/team?workspaceId=team', false],
  ['https://amr.example/team?workspaceId=team&workspaceId=other', false],
  ['https://amr.example/team?workspaceId=team#extra', false],
  ['https://amr.example/other?workspaceId=team', false],
  ['https://amr.example/team?workspaceId=team&invite=auto', false],
  ['javascript:alert(1)', false],
] as const)('opens only a verified AMR console destination %s', async (url, valid) => {
  const assign = vi.fn();
  const dispatchEvent = vi.fn();
  vi.stubGlobal('window', { location: { assign }, dispatchEvent });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ url })));
  await openBrowserMembersConsole(context);
  expect(fetch).toHaveBeenCalledWith('/api/workspace/members/console', { cache: 'no-store', redirect: 'error', headers });
  if (valid) expect(assign).toHaveBeenCalledWith(url);
  else {
    expect(assign).not.toHaveBeenCalled();
    expect(dispatchEvent).toHaveBeenCalled();
  }
});

it('checks the exact configured prefix and only permits the AMR invitation intent', async () => {
  const assign = vi.fn();
  vi.stubGlobal('window', { location: { assign } });
  const selected = { ...context, workspaceSettingsUrl: 'https://amr.example/cloud/settings?workspaceId=team' };
  const url = 'https://amr.example/cloud/team?workspaceId=team&invite=auto';
  const fetcher = vi.fn(async () => Response.json({ url }));
  vi.stubGlobal('fetch', fetcher);
  expect(await openBrowserMembersConsole(selected, 'invite')).toBe(true);
  expect(fetcher).toHaveBeenCalledWith('/api/workspace/members/console', expect.objectContaining({
    headers: { ...headers, 'x-od-console-intent': 'invite' },
  }));
  expect(assign).toHaveBeenCalledWith(url + '&workspaceScope=invite');
  expect(await openBrowserMembersConsole(context, 'invite')).toBe(false);
  expect(await openBrowserMembersConsole({ ...selected, workspaceSettingsUrl: '' }, 'invite')).toBe(false);
  expect(assign).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('never follows a late response after the workspace has changed', async () => {
  const assign = vi.fn();
  vi.stubGlobal('window', { location: { assign } });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ url: 'https://amr.example/team?workspaceId=team&invite=auto' })));
  const controller = new AbortController();
  const result = openBrowserMembersConsole(context, 'invite', controller.signal);
  controller.abort();
  expect(await result).toBe(false);
  expect(assign).not.toHaveBeenCalled();
});
