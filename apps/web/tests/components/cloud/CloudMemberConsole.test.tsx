// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CloudMemberConsole } from '../../../src/components/cloud/CloudMemberConsole';
import { I18nProvider } from '../../../src/i18n';
import { workspaceContextFixture } from '../../helpers/workspace-context';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const base = workspaceContextFixture({ workspaceId: 'team', workspaceMemberId: 'member' });
const context = {
  ...base, authFlow: 'browser_oidc', workspaceSettingsUrl: 'https://amr.example/settings?workspaceId=team',
  permissions: { ...base.permissions, canManageMembers: true, canInviteMembers: true },
};
function view(value: typeof context) {
  return <I18nProvider initial="en"><CloudMemberConsole context={value} /></I18nProvider>;
}

it('limits member management to team admins and owners, keeping invitations available for members and personal spaces', () => {
  const { rerender } = render(view(context));
  expect(screen.getByRole('button', { name: 'Invite teammates' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Members' })).toBeNull();
  for (const role of ['owner', 'admin'] as const) {
    rerender(view({ ...context, role }));
    expect(screen.getByRole('button', { name: 'Members' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Invite teammates' })).toBeTruthy();
  }
  rerender(view({ ...context, role: 'owner', workspaceType: 'personal' }));
  expect(screen.queryByRole('button', { name: 'Members' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Invite teammates' })).toBeTruthy();
  for (const change of [{ workspaceMemberId: '' }, { lifecycleState: 'locked' as const },
    { workspaceSettingsUrl: '' }, { authFlow: 'other' }, { permissions: base.permissions }]) {
    rerender(view({ ...context, ...change }));
    expect(screen.queryByRole('button')).toBeNull();
  }
});

it('shows AMR failures and aborts outstanding requests on a scope change', async () => {
  const fetcher = vi.fn(async (_path: string, _init: RequestInit) => new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', fetcher);
  const { rerender } = render(view({ ...context, role: 'admin' }));
  fireEvent.click(screen.getByRole('button', { name: 'Members' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(fetcher.mock.calls[0]?.[1].headers).toMatchObject({ 'x-od-console-intent': 'members' });
  fireEvent.click(screen.getByRole('button', { name: 'Invite teammates' }));
  rerender(view({ ...context, role: 'admin', permissions: { ...context.permissions } }));
  expect(fetcher.mock.calls[1]?.[1].signal?.aborted).toBe(false);
  rerender(view({ ...context, workspaceMemberId: 'replacement' }));
  expect(fetcher.mock.calls[1]?.[1].signal?.aborted).toBe(true);
  expect(screen.queryByRole('alert')).toBeNull();
});
