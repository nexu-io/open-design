// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BrowserApp } from '../../src/App';
import { I18nProvider } from '../../src/i18n';
import * as runtime from '../../src/platform/hosted-runtime';
import { workspaceContextFixture } from '../helpers/workspace-context';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const session = { authenticated: true, mode: 'oidc', credentialRevision: 'r1' };

function open(sessionResponse: Response, contextStatus = 200) {
  const signIn = vi.fn();
  const send = vi.fn(async (path: string, _init?: RequestInit) => {
    if (path === '/api/design/auth/session') return sessionResponse;
    if (path === '/api/design/api/workspace/context') return Response.json({
      context: workspaceContextFixture({ workspaceId: 'team', workspaceMemberId: 'member' }),
    }, { status: contextStatus });
    if (path === '/api/design/api/design/templates') return Response.json([]);
    if (path === '/api/design/api/design/workspaces/team/projects') return Response.json([{ projectId: 'p', title: 'Team project' }]);
    throw Error('Unexpected request ' + path);
  });
  const direct = vi.fn();
  vi.stubGlobal('fetch', direct);
  vi.spyOn(runtime, 'workbenchHost').mockReturnValue({
    apiPrefix: '/api/design', fetch: send, signIn, subscribe: () => () => {},
  } as unknown as runtime.WorkbenchHost);
  render(<I18nProvider initial="en"><BrowserApp /></I18nProvider>);
  return { send, direct, signIn };
}

it.each([
  new Response('<html>'),
  new Response(null, { status: 404 }),
  new Response(null, { status: 503 }),
  Response.json({ ...session, mode: 'dev' }),
  Response.json({ ...session, credentialRevision: '' }),
])('fails closed on an unavailable or invalid hosted session %#', async response => {
  const { send, direct } = open(response);
  await screen.findByRole('alert');
  expect(send.mock.calls.map(([path]) => path)).toEqual(['/api/design/auth/session']);
  expect(direct).not.toHaveBeenCalled();
});

it('requests shell sign-in without navigating the workbench document', async () => {
  const { signIn } = open(Response.json({ authenticated: false, mode: 'oidc' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
  expect(signIn).toHaveBeenCalledOnce();
  expect(screen.queryByRole('link')).toBeNull();
});

it('uses the gateway workspace and its verified member, ignoring saved tab choices', async () => {
  sessionStorage.setItem('od.cloud.workspace.v1', JSON.stringify({
    revision: 'r1', workspaceId: 'personal', workspaceMemberId: 'other',
  }));
  const { send, direct } = open(Response.json(session));
  fireEvent.click(await screen.findByRole('button', { name: /^Designs\b/ }));
  await screen.findByText('Team project');
  expect(send.mock.calls[1]?.[1]?.headers).toBeUndefined();
  const projects = send.mock.calls.find(([path]) => path.endsWith('/projects'));
  expect(new Headers(projects?.[1]?.headers).get('x-od-workspace-member-id')).toBe('member');
  expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  expect(direct).not.toHaveBeenCalled();
});

it('never switches to a personal workspace on denial', async () => {
  const { send } = open(Response.json(session), 403);
  await screen.findByRole('alert');
  expect(send.mock.calls.map(([path]) => path)).toEqual(['/api/design/auth/session', '/api/design/api/workspace/context']);
});
