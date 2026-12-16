import { afterEach, expect, it, vi } from 'vitest';
import { openBrowserMembersConsole } from '../src/collab/browser-workspace';
import { workspaceScopeHeaders } from '../src/collab/workspace-identity';
import { workspaceContextFixture } from './helpers/workspace-context';

const context = {
  ...workspaceContextFixture({ workspaceId: 'team', workspaceMemberId: 'member' }),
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
  ['javascript:alert(1)', false],
] as const)('opens only a verified AMR console destination %s', async (url, valid) => {
  const assign = vi.fn();
  const dispatchEvent = vi.fn();
  vi.stubGlobal('window', { location: { assign }, dispatchEvent });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ url })));
  await openBrowserMembersConsole(context);
  expect(fetch).toHaveBeenCalledWith('/api/workspace/members/console', { cache: 'no-store', headers });
  if (valid) expect(assign).toHaveBeenCalledWith(url);
  else {
    expect(assign).not.toHaveBeenCalled();
    expect(dispatchEvent).toHaveBeenCalled();
  }
});
