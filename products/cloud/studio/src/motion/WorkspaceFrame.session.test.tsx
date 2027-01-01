// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DESIGN_API, designRoutes } from '../../../shared/design-project';
import { MCP_STATUS_API, MCP_TOKENS_API } from '../../../shared/mcp-http';
import { DesignProjectEditor } from '../design/DesignProjectEditor';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { acceptVerifiedSession, resetAccountSummaryCacheForTest } from './AccountSettings';
import { AgentMcpTokensCard } from './AgentMcpTokensCard';
import { clearAuthPendingDraft, readAuthPendingDraft, saveAuthPendingDraft } from './authRecoveryStore';
import { installPrivateSession, verifyPrivateSession } from './privateSession';
import { beginPrivateOwnerVerification, clearPrivateSwrCache, getPrivateSwrIdentity } from './swrCache';
import { WorkspaceFrame, useWorkspaceChrome } from './WorkspaceFrame';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const id = '22222222-2222-4222-8222-222222222222';
const revision = 'b'.repeat(64);
const project = {
  id, title: 'Team project', scenario: 'prototype', entry: 'index.html', revision, openComments: 0,
  versionId: 'v1', versionLabel: 'v1', files: [{ path: 'index.html', size: 12, sha256: revision, kind: 'html' }],
  previewUrl: designRoutes.raw(id, 'index.html'),
};

let workspace: ReturnType<typeof useWorkspaceChrome>['workspace'];
let editing = false;
vi.mock('../router/RouteViewport', () => ({
  RouteViewport() {
    workspace = useWorkspaceChrome().workspace;
    return editing ? <>
      <DesignProjectEditor projectId={id} onBack={vi.fn()} />
      <AgentMcpTokensCard showToast={vi.fn()} />
    </> : null;
  },
}));

const writes: { path: string; owner: string | null; body: Record<string, unknown> }[] = [];
let user: string, team: string, expireAt: string;
let expired: boolean;
let root: ReturnType<typeof createRoot>;
let dispose: () => void;
const head = document.head.innerHTML;
const url = location.href;
const host = document.createElement('div');
const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label);
const click = (label: string) => act(async () => button(label)!.click());

beforeEach(async () => {
  user = 'first';
  team = 'one';
  expired = editing = false;
  expireAt = '';
  writes.length = 0;
  history.replaceState(null, '', '/assets');
  document.head.innerHTML = '<meta name="openmotion-runtime" content="cloud-diskless">';
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('authenticated');
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), location.href).pathname;
    const headers = { 'X-Studio-Owner': user + '-' + team };
    const denied = () => Response.json({ errorCode: 'auth_required', sessionExpired: true }, { status: 401 });
    if (path === '/auth/me' || path.endsWith('/account/summary')) return expired ? denied()
      : Response.json({ authenticated: true, user: { id: user }, activeWorkspace: { id: team } }, { headers });
    if (path === MCP_STATUS_API) return Response.json({ publicEndpoint: '/mcp', tokens: [{ id: team, label: team + ' client' }] });
    if (path === MCP_TOKENS_API) return Response.json({ summary: { id: 'fixture' }, configs: { streamableHttpJson: 'fixture-json', claudeCli: 'fixture-cli' } });
    if (init?.method && init.method !== 'GET' && /^\/motion-api\/(projects|sessions|design)\b/.test(path)) {
      const body = JSON.parse(String(init.body));
      writes.push({ path, owner: new Headers(init.headers).get('X-Studio-Owner'), body });
      if (path === expireAt) {
        expired = true;
        return denied();
      }
      if (path.endsWith('/artifacts') && body.projectType === 'template') {
        return Response.json({ error: 'TEMPLATE_NOT_COPYABLE' }, { status: 400 });
      }
    }
    if (path.startsWith(DESIGN_API)) return Response.json({ project, versions: [], editors: [], comments: [], content: 'Original' }, { headers });
    return Response.json({ projects: [], projectId: id, revision, sessionId: 'created' });
  });
  dispose = installPrivateSession(acceptVerifiedSession);
  root = createRoot(document.body.appendChild(host));
  await act(async () => { verifyPrivateSession(); });
});

async function mount(sessionId?: string) {
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <WorkspaceFrame waitForSaves={async () => {}} sessionId={sessionId}>{null}</WorkspaceFrame>
    </I18nProvider>,
  ));
}

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  dispose();
  clearPrivateSwrCache();
  clearAuthPendingDraft();
  resetAccountSummaryCacheForTest();
  setCachedCloudDisklessMode(null);
  document.head.innerHTML = head;
  history.replaceState(null, '', url);
  vi.unstubAllGlobals();
});

function edit(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

it('keeps unsaved Design work and the one-time copy control only within the same account', async () => {
  editing = true;
  await mount();
  await click('Issue MCP token');
  await click('Code');
  await click('Edit source');
  const source = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Source editor"]');
  const title = () => host.querySelector<HTMLInputElement>('input[aria-label="Project title"]')!;
  const text = 'x'.repeat(4096);
  await act(async () => {
    edit(source()!, text);
    edit(title(), 'Unpublished');
  });
  const expectDraft = () => {
    expect(source()?.value).toBe(text);
    expect(title().value).toBe('Unpublished');
    expect(button('Copy MCP JSON')).toBeDefined();
  };
  expectDraft();
  await act(async () => { beginPrivateOwnerVerification(); });
  expect(host.querySelector<HTMLElement>('[data-design-editor]')!.style.display).toBe('none');
  team = 'two';
  await act(async () => { verifyPrivateSession(true); });
  expect(host.textContent).toContain('two client');
  expectDraft();
  await act(async () => { title().focus(); title().blur(); });
  await click('Save version');
  expect(writes).toEqual([]);
  team = 'one';
  await act(async () => { verifyPrivateSession(true); });
  expectDraft();
  await click('Save version');
  expect(writes).toMatchObject([{ path: designRoutes.write(id), owner: 'first-one', body: { files: [{ content: text }] } }]);
  await click('Edit source');
  await act(async () => { edit(source()!, 'Another unsaved edit'); });
  user = 'second';
  await act(async () => { verifyPrivateSession(true); });
  expect(source()).toBeNull();
  expect(title().value).toBe(project.title);
  expect(button('Copy MCP JSON')).toBeUndefined();
});

it.each([
  ['project', 'projects/' + id + '/open'],
  ['session', 'sessions/target/open'],
  ['artifact', 'sessions/target/artifacts'],
  ['first artifact', 'sessions/created/artifacts'],
  ['first template artifact', 'sessions/created/artifacts'],
  ['different user', 'sessions/target/artifacts'],
  ['different workspace', 'sessions/target/artifacts'],
])('continues the expired action only for its original owner and target (%s)', async (kind, path) => {
  await mount();
  const target = '/motion-api/' + path;
  expireAt = target;
  await act(async () => {
    if (kind === 'project') await workspace.open('projects', id);
    else if (kind === 'session') await workspace.openSession('target', id);
    else if (kind === 'first artifact') await workspace.startSession('Brief', undefined, 'motion', 'request');
    else if (kind === 'first template artifact') await workspace.startSession('Brief', 'fixture', 'motion', 'request');
    else await workspace.createArtifact('target', undefined, 'request');
  });
  expect(writes.at(-1)?.path).toBe(target);
  expect(readAuthPendingDraft()).toBeNull();
  expireAt = '';
  expired = false;
  history.replaceState(null, '', '/assets');
  if (kind === 'different user') user = 'second';
  if (kind === 'different workspace') team = 'two';
  writes.length = 0;
  await act(async () => { verifyPrivateSession(true); });
  expect(writes).toEqual([]);
  if (kind.startsWith('different')) {
    expect(button('Continue')).toBeUndefined();
    expect(readAuthPendingDraft()).toBeNull();
    return;
  }
  expect(button('Continue')).toBeDefined();
  await click('Continue');
  expect(writes.map(w => w.path)).toEqual([target]);
  if (kind === 'session') expect(writes[0].body.projectId).toBe(id);
  if (path.endsWith('/artifacts')) expect(writes[0].body.requestId).toBe('request');
  if (kind === 'first template artifact') {
    expect(writes[0].body).toMatchObject({ templateId: 'fixture', projectType: 'template' });
    expect(workspace.error).toBe('TEMPLATE_NOT_COPYABLE');
  }
});

it('reports a template that cannot be copied when its recovered action runs inside a session', async () => {
  saveAuthPendingDraft({ action: 'use_template', templateId: 'fixture', idempotencyKey: 'request' }, getPrivateSwrIdentity());
  await mount('target');
  await click('Continue');
  expect(writes).toMatchObject([{
    path: '/motion-api/sessions/target/artifacts',
    body: { templateId: 'fixture', projectType: 'template', requestId: 'request' },
  }]);
  expect(workspace.error).toBe('TEMPLATE_NOT_COPYABLE');
});
