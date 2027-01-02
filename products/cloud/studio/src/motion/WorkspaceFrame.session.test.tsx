// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DESIGN_API, designRoutes } from '../../../shared/design-project';
import { MCP_STATUS_API, MCP_TOKENS_API } from '../../../shared/mcp-http';
import { DesignProjectEditor } from '../design/DesignProjectEditor';
import { I18nProvider } from '../i18n/I18n';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { acceptVerifiedSession, resetAccountSummaryCacheForTest } from './AccountSettings';
import { AgentMcpTokensCard } from './AgentMcpTokensCard';
import { clearAuthPendingDraft, readAuthPendingDraft, saveAuthPendingDraft } from './authRecoveryStore';
import { clearPrivateAccountStorage, PRIVATE_SCOPE_STORAGE_KEY, STUDIO_LOGOUT_REVISION } from './privateAccountStorage';
import { installPrivateSession, verifyPrivateSession } from './privateSession';
import { beginPrivateOwnerVerification, checkMissedLogout, clearPrivateSwrCache, getPrivateSwrIdentity, setPrivateSwrIdentity } from './swrCache';
import { WorkspaceFrame, useWorkspaceChrome } from './WorkspaceFrame';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const id = '22222222-2222-4222-8222-222222222222';
const revision = 'b'.repeat(64);
const project = {
  id, title: 'Team project', scenario: 'prototype', entry: 'index.html', revision, openComments: 0,
  versionId: 'v1', versionLabel: 'v1', previewUrl: designRoutes.raw(id, 'index.html'),
  files: ['index.html', 'second.html'].map(path => ({ path, size: 12, sha256: revision, kind: 'html' })),
};

let workspace: ReturnType<typeof useWorkspaceChrome>['workspace'];
let editing = false;
vi.mock(import('../router/RouteViewport'), async importOriginal => {
  const { RouteViewport } = await importOriginal();
  return {
    RouteViewport(props) {
      workspace = useWorkspaceChrome().workspace;
      if (!props.page.assets) return <RouteViewport {...props} />;
      return editing ? <>
        <DesignProjectEditor projectId={id} onBack={vi.fn()} />
        <AgentMcpTokensCard showToast={vi.fn()} />
      </> : null;
    },
  };
});

const requests: string[] = [];
let stored: Record<string, string>;
let storedTitle: string;
let secondRead: PromiseWithResolvers<void> | undefined;
const writes: { path: string; owner: string | null; scope: string | null; body: Record<string, unknown> }[] = [];
let user: string, team: string, expireAt: string;
let expired: boolean;
let memberships: string[] | undefined;
const membershipCheck = vi.fn<() => Response | Promise<Response>>();
const forbidden = (error: string) => Response.json({ code: 'WORKSPACE_FORBIDDEN', error }, { status: 403 });
let failReads: number | 'network' | undefined;
let saving: PromiseWithResolvers<void> | undefined;
let root: ReturnType<typeof createRoot>;
let dispose: () => void;
const head = document.head.innerHTML;
const url = location.href;
const host = document.createElement('div');
const frameFetch = window.happyDOM.settings.fetch;
const interceptor = frameFetch.interceptor;
const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label);
const click = (label: string) => act(async () => button(label)!.click());
const source = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Source editor"]');
const editorDisplay = () => host.querySelector<HTMLElement>('[data-design-editor]')!.style.display;
const title = () => host.querySelector<HTMLInputElement>('input[aria-label="Project title"]')!;
const text = 'x'.repeat(4096);

beforeEach(async () => {
  vi.useFakeTimers();
  frameFetch.interceptor = { beforeAsyncRequest: async ({ window: frame }) => new frame.Response('<!doctype html>') };
  localStorage.clear();
  storedTitle = project.title;
  stored = { 'index.html': 'FIRST', 'second.html': 'SECOND' };
  secondRead = failReads = saving = undefined;
  requests.length = 0;
  memberships = undefined;
  membershipCheck.mockReset().mockImplementation(() => Response.json({ authenticated: true, user: { id: user }, activeWorkspaceId: 'one' }));
  user = 'first';
  team = 'one';
  expired = editing = false;
  expireAt = '';
  writes.length = 0;
  history.replaceState(null, '', '/assets');
  document.head.innerHTML = '<meta name="openmotion-runtime" content="cloud-diskless">';
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('authenticated');
  let currentRevision = revision;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), location.href).pathname;
    const headers = { 'X-Studio-Owner': user + '-' + team };
    const denied = () => Response.json({ errorCode: 'auth_required', sessionExpired: true }, { status: 401 });
    if (path === '/auth/me' && new Headers(init?.headers).get('X-OpenMotion-Workspace-Id') === 'one') {
      return membershipCheck();
    }
    if (path === '/auth/me' || path === '/auth/session' || path.endsWith('/account/summary')) return expired ? denied()
      : Response.json({ authenticated: true, user: { id: user }, activeWorkspace: { id: team }, workspaces: memberships?.map(id => ({ id })) }, { headers });
    if (path === MCP_STATUS_API) return Response.json({ publicEndpoint: '/mcp', tokens: [{ id: team, label: team + ' client' }] });
    if (path === MCP_TOKENS_API) return Response.json({ summary: { id: 'fixture' }, configs: { streamableHttpJson: 'fixture-json', claudeCli: 'fixture-cli' } });
    if (init?.method && init.method !== 'GET' && /^\/motion-api\/(projects|sessions|design)\b/.test(path)) {
      const body = JSON.parse(String(init.body));
      writes.push({ path, scope: getPrivateSwrIdentity(), owner: new Headers(init.headers).get('X-Studio-Owner'), body });
      if (path === expireAt) {
        expired = true;
        return denied();
      }
      if (path.endsWith('/artifacts') && body.projectType === 'template') {
        return Response.json({ error: 'TEMPLATE_NOT_COPYABLE' }, { status: 400 });
      }
    }
    if (path.startsWith(DESIGN_API)) {
      requests.push(path);
      if (failReads && path === designRoutes.project(id)) {
        if (failReads === 'network') throw new TypeError('Failed to fetch');
        return Response.json({ error: 'Temporarily unavailable' }, { status: failReads, headers });
      }
      if (path === designRoutes.project(id) && init?.method === 'PATCH') storedTitle = JSON.parse(String(init.body)).title;
      if (path === designRoutes.write(id)) {
        const body = JSON.parse(String(init?.body));
        if (saving) {
          if (body.expectedRevision !== currentRevision) return Response.json({ code: 'VERSION_CONFLICT' }, { status: 409, headers });
          await saving.promise;
          currentRevision = 'c'.repeat(64);
        }
        for (const file of body.files) stored[file.path] = file.content;
        if (saving) return Response.json({ project: { ...project, title: storedTitle, revision: currentRevision } }, { headers });
      }
      const file = path === designRoutes.file(id, 'second.html') ? 'second.html' : 'index.html';
      if (file === 'second.html') await secondRead?.promise;
      return Response.json({ project: { ...project, title: storedTitle, revision: currentRevision }, versions: [], editors: [], comments: [], revision: currentRevision, versionId: 'v1', openComments: 0,
        path: file, content: stored[file] }, { headers });
    }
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
  setCloudFeatureOverridesForTest(null);
  document.head.innerHTML = head;
  history.replaceState(null, '', url);
  setCloudAuthHint(null);
  frameFetch.interceptor = interceptor;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function edit(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

async function openCode() {
  editing = true;
  await mount();
  await click('Code');
}

async function draft() {
  await openCode();
  await click('Issue MCP token');
  await click('Edit source');
  await act(async () => {
    edit(source()!, text);
    edit(title(), 'Unpublished');
  });
  expectDraft();
}

function expectDraft() {
  expect(source()?.value).toBe(text);
  expect(title().value).toBe('Unpublished');
  expect(button('Copy MCP JSON')).toBeDefined();
}

it('keeps unsaved Design work and the one-time copy control only within the same account', async () => {
  await draft();
  await act(async () => { beginPrivateOwnerVerification(); });
  expect(host.querySelector<HTMLElement>('[data-design-editor]')!.style.display).toBe('none');
  expect(host.textContent).not.toContain('Project not in current workspace');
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

async function switchTo(workspaceId: string) {
  await act(async () => { beginPrivateOwnerVerification(); });
  team = workspaceId;
  await act(async () => { verifyPrivateSession(true); });
}

// The other tab purges shared storage while this tab cannot receive storage events.
function missedSwitch(workspaceId: string) {
  team = workspaceId;
  localStorage.setItem(PRIVATE_SCOPE_STORAGE_KEY, user + ':' + team);
  clearPrivateAccountStorage(localStorage, true, false);
}

async function remoteSwitch(next: string) {
  const oldValue = getPrivateSwrIdentity();
  missedSwitch(next);
  await act(async () => {
    window.dispatchEvent(new StorageEvent('storage', { key: PRIVATE_SCOPE_STORAGE_KEY, oldValue, newValue: user + ':' + team }));
  });
  expect(getPrivateSwrIdentity()).toBe(user + ':' + next);
}

async function openProjectRoute(path: string) {
  memberships = ['one', 'two'];
  setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: false, gameStudio: true, workflows: true, openAds: true });
  history.replaceState(null, '', path);
  await mount();
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(host.querySelector('.om-account-trigger')).not.toBeNull();
  expect(location.pathname + location.search).toBe(path);
}

it.each(['/design/projects/', '/studios/design/projects/'].flatMap(path =>
  [1, 4096].map(size => ({ path, size })),
))('keeps $size unsaved characters on $path through a remote workspace round trip', async ({ path, size }) => {
  await openProjectRoute(path + id);
  await click('Code');
  await click('Edit source');
  const editor = source()!;
  const value = text.slice(0, size);
  await act(async () => {
    edit(editor, value);
    edit(title(), 'Unpublished');
  });
  for (const next of ['two', 'one']) {
    await remoteSwitch(next);
    expect(location.pathname + location.search).toBe(path + id);
    expect(source()).toBe(editor);
    expect(editor.value).toBe(value);
    expect(title().value).toBe('Unpublished');
    if (next === 'two') {
      await act(async () => { title().focus(); title().blur(); });
      await click('Save version');
      expect(writes).toEqual([]);
    }
  }
  await click('Save version');
  expect(writes).toMatchObject([{ owner: 'first-one', body: { files: [{ content: value }] } }]);
});

it.each([
  '/editor/' + id, '/editor/' + id + '?session=target', '/editor?session=' + id,
  '/studios/game?game=' + id, '/scenarios/black-friday/' + id, '/scenarios/black-friday?run=' + id,
])('keeps the open route %s across a remote workspace round trip', async path => {
  await openProjectRoute(path);
  for (const next of ['two', 'one']) {
    await remoteSwitch(next);
    expect(location.pathname + location.search).toBe(path);
  }
});

const resyncAccount = () => act(async () => { window.dispatchEvent(new Event('motion:account-resync')); });

async function editDesignDraft(value: string) {
  await click('Edit source');
  const editor = source()!;
  await act(async () => {
    edit(editor, value);
    edit(title(), 'Unpublished');
  });
  return editor;
}

it.each([
  { kind: 'one-character', value: 'x' },
  { kind: 'Unicode', value: 'Café 🧑🏽‍💻 e\u0301' },
  { kind: '131,072-character', value: 'z'.repeat(131_072) },
])('saves a $kind Design edit after the workspace list temporarily omits its team', async ({ value }) => {
  const path = '/design/projects/' + id;
  await openProjectRoute(path);
  await click('Code');
  await click('Edit source');
  await act(async () => edit(source()!, 'Checkpoint'));
  await click('Save version');
  expect(stored['index.html']).toBe('Checkpoint');
  const editor = await editDesignDraft(value);

  memberships = ['two'];
  await remoteSwitch('two');
  await resyncAccount();
  expect(location.pathname).toBe(path);
  expect(source()).toBe(editor);
  expect(editorDisplay()).toBe('none');
  expect(host.textContent).toContain('Project not in current workspace');
  await act(async () => { title().focus(); title().blur(); });
  await click('Save version');
  expect(writes).toHaveLength(1);
  expect(stored['index.html']).toBe('Checkpoint');

  memberships = ['one', 'two'];
  await resyncAccount();
  expect(editorDisplay()).toBe('none');
  await remoteSwitch('one');
  expect(location.pathname).toBe(path);
  expect(source()).toBe(editor);
  expect(editor.value).toBe(value);
  expect(title().value).toBe('Unpublished');
  expect(editorDisplay()).not.toBe('none');
  await act(async () => { title().focus(); title().blur(); });
  await click('Save version');
  expect(writes).toMatchObject([
    { path: designRoutes.write(id), owner: 'first-one', body: { files: [{ content: 'Checkpoint' }] } },
    { path: designRoutes.project(id), owner: 'first-one', body: { title: 'Unpublished' } },
    { path: designRoutes.write(id), owner: 'first-one', body: { files: [{ content: value }] } },
  ]);
  expect(storedTitle).toBe('Unpublished');
  expect(stored['index.html']).toBe(value);
});

it('ignores an uncertain workspace selection and a denial that arrives after returning', async () => {
  const path = '/studios/design/projects/' + id;
  await openProjectRoute(path);
  await click('Code');
  await editDesignDraft(text);
  memberships = ['two'];
  membershipCheck.mockImplementation(() => forbidden('Workspace selection could not be verified.'));
  await remoteSwitch('two');
  expect(membershipCheck).toHaveBeenCalled();
  expect(editorDisplay()).toBe('none');

  const pending = Promise.withResolvers<Response>();
  membershipCheck.mockClear().mockReturnValue(pending.promise);
  await resyncAccount();
  expect(membershipCheck).toHaveBeenCalled();
  memberships = ['one', 'two'];
  await remoteSwitch('one');
  await act(async () => pending.resolve(forbidden('Workspace membership not found.')));
  expect(location.pathname).toBe(path);
  expect(source()?.value).toBe(text);
  expect(writes).toEqual([]);
});

it.each(['sign-out', 'account change'])('clears a covered Design draft on %s even if the membership check failed', async change => {
  await openProjectRoute('/design/projects/' + id);
  await click('Code');
  await editDesignDraft(text);
  memberships = ['two'];
  membershipCheck.mockRejectedValue(new TypeError('Failed to fetch'));
  await remoteSwitch('two');
  expect(editorDisplay()).toBe('none');
  if (change === 'sign-out') expired = true;
  else user = 'second';
  await act(async () => { verifyPrivateSession(true); });
  expect(source()).toBeNull();
  expect(title()?.value).not.toBe('Unpublished');
  expect(writes).toEqual([]);
});

it.each(['revocation', 'revocation while away', 'account change'])('leaves a Design project on %s', async change => {
  await openProjectRoute('/design/projects/' + id);
  await click('Code');
  await click('Edit source');
  await act(async () => edit(source()!, text));
  if (change === 'revocation while away') {
    await remoteSwitch('two');
    expect(membershipCheck).not.toHaveBeenCalled();
    membershipCheck.mockImplementation(() => forbidden('You do not have access to the requested workspace.'));
    memberships = ['two'];
    await act(async () => { window.dispatchEvent(new Event('motion:account-resync')); });
  } else {
    if (change === 'account change') user = 'second';
    else {
      memberships = ['two'];
      membershipCheck.mockImplementation(() => forbidden('Workspace membership not found.'));
    }
    await remoteSwitch('two');
  }
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(location.pathname).toBe('/studios/design');
  expect(source()).toBeNull();
  expect(writes).toEqual([]);
});

it('opens Design when quota prevents publishing the verified account', async () => {
  clearPrivateSwrCache();
  vi.stubGlobal('localStorage', new Storage());
  const write = localStorage.setItem.bind(localStorage);
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (key === PRIVATE_SCOPE_STORAGE_KEY) throw new DOMException('Full', 'QuotaExceededError');
    write(key, value);
  });
  await act(async () => { verifyPrivateSession(true); });
  await openProjectRoute('/design/projects/' + id);
  await act(async () => { window.dispatchEvent(new Event('pageshow')); });
  expect(localStorage.getItem(PRIVATE_SCOPE_STORAGE_KEY)).toBeNull();
  expect(title()?.value).toBe(project.title);
});

it.each(['local', 'remote', 'missed', 'missed round trip'])('keeps Design work and the one-time copy control across a %s workspace switch', async change => {
  await draft();
  requests.length = 0;
  if (change === 'local') await switchTo('two');
  else {
    missedSwitch('two');
    if (change === 'missed round trip') missedSwitch('one');
    await act(async () => {
      if (change === 'remote') {
        window.dispatchEvent(new StorageEvent('storage', { key: PRIVATE_SCOPE_STORAGE_KEY, oldValue: 'first:one', newValue: 'first:two' }));
      } else window.dispatchEvent(new Event('pageshow'));
    });
  }
  expectDraft();
  if (team === 'two') {
    expect(host.textContent).toContain('two client');
    await act(async () => { title().focus(); title().blur(); });
    await click('Save version');
    await act(() => vi.advanceTimersByTimeAsync(11000));
    expect(requests).toEqual([]);
    await switchTo('one');
    expectDraft();
  }
  await click('Save version');
  expect(writes).toMatchObject([{ owner: 'first-one', scope: 'first:one', body: { expectedRevision: revision, files: [{ path: 'index.html', content: text }] } }]);
});

it.each(['account', 'sign-out', 'missed sign-out', 'missed sign-out then switch', 'unknown revision', 'removed revision', 'unmarked switch'])('retires Design work and one-time results on %s', async change => {
  await draft();
  if (change === 'removed revision') await switchTo('two');
  await act(async () => {
    if (change === 'account') user = 'other';
    if (change === 'sign-out') setPrivateSwrIdentity(null, true);
    if (change.startsWith('missed sign-out')) clearPrivateAccountStorage(localStorage, true);
    if (change === 'missed sign-out then switch') missedSwitch('two');
    if (change === 'removed revision') {
      missedSwitch('one');
      localStorage.removeItem(STUDIO_LOGOUT_REVISION);
    }
    if (change === 'unmarked switch') {
      team = 'two';
      localStorage.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'first:two');
    }
    if (change === 'unknown revision') localStorage.setItem(STUDIO_LOGOUT_REVISION, 'unknown');
    if (change === 'account' || change === 'sign-out') verifyPrivateSession(true);
    else checkMissedLogout();
  });
  expect(source()).toBeNull();
  expect(title().value).toBe(project.title);
  expect(button('Copy MCP JSON')).toBeUndefined();
});

it('waits for session verification when the cached workspace returns before the tab owner', async () => {
  await draft();
  await switchTo('two');
  await act(async () => { setPrivateSwrIdentity({ userId: user, workspaceId: 'one' }); });
  await click('Save version');
  expect(writes).toEqual([]);
  expectDraft();
  await switchTo('one');
  await click('Save version');
  expect(writes).toMatchObject([{ owner: 'first-one', scope: 'first:one', body: { files: [{ content: text }] } }]);
});

it('never writes the first file into the second after an edit attempt in another workspace', async () => {
  await openCode();
  expect(host.textContent).toContain('FIRST');
  await switchTo('two');
  await click('second.html');
  await click('Edit source');
  const field = source();
  if (field) await act(async () => edit(field, field.value + '!'));
  await switchTo('one');
  if (!field) {
    await click('Edit source');
    await act(async () => edit(source()!, source()!.value + '!'));
  }
  await click('Save version');
  expect(stored).toEqual({ 'index.html': 'FIRST', 'second.html': 'SECOND!' });
});

it.each([false, true])('requires the selected file’s own source before editing and saving it (switch=%s)', async switching => {
  await openCode();
  expect(host.textContent).toContain('FIRST');
  secondRead = Promise.withResolvers<void>();
  if (switching) await switchTo('two');
  await click('second.html');
  if (switching) {
    await click('Edit source');
    expect(source()).toBeNull();
    await switchTo('one');
  }
  await click('Edit source');
  expect(source()).toBeNull();
  await act(async () => secondRead!.resolve());
  await click('Edit source');
  expect(source()?.value).toBe('SECOND');
  await act(async () => edit(source()!, source()!.value + '!'));
  await click('Save version');
  expect(writes).toMatchObject([{ owner: 'first-one', scope: 'first:one', body: { expectedRevision: revision, files: [{ path: 'second.html', content: 'SECOND!' }] } }]);
  expect(stored).toEqual({ 'index.html': 'FIRST', 'second.html': 'SECOND!' });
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

it.each([
  ['session check', 501], ['session check', 503], ['session check', 'network'], ['workspace return', 503], ['workspace return', 'network'],
] as const)('keeps unsaved Design work when the refresh after a %s fails (%s)', async (change, failure) => {
  await draft();
  failReads = failure;
  if (change === 'session check') {
    await act(async () => { verifyPrivateSession(true); });
  } else {
    await switchTo('two');
    await switchTo('one');
  }
  const notice = () => host.querySelector('[data-testid="design-refresh-failed"]');
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(notice()).not.toBeNull();
  expect(button('Retry')?.classList.contains('om-design-tonal-btn')).toBe(true);
  expectDraft();
  await click('Retry');
  expect(notice()).not.toBeNull();
  failReads = undefined;
  if (failure === 503) await click('Retry');
  else await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(notice()).toBeNull();
  expectDraft();
  await click('Save version');
  expect(writes).toMatchObject([{ owner: 'first-one', body: { expectedRevision: revision, files: [{ path: 'index.html', content: text }] } }]);
});

it.each([403, 404])('closes the Design editor when the project is no longer available (%s)', async status => {
  await draft();
  failReads = status;
  await switchTo('two');
  await switchTo('one');
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(source()).toBeNull();
});

it('saves text typed during a save against the version that save created', async () => {
  await draft();
  saving = Promise.withResolvers<void>();
  await click('Save version');
  await act(async () => { edit(source()!, text + '!'); });
  await act(async () => { saving!.resolve(); });
  expect(source()?.value).toBe(text + '!');
  await click('Save version');
  expect(writes.at(-1)).toMatchObject({ body: { expectedRevision: 'c'.repeat(64), files: [{ content: text + '!' }] } });
});

it('conflicts instead of rebasing a reopened file on a save from its previous edit', async () => {
  await openCode();
  await click('Edit source');
  await act(async () => edit(source()!, 'Revised'));
  saving = Promise.withResolvers<void>();
  await click('Save version');
  await click('second.html');
  await click('index.html');
  await click('Edit source');
  expect(source()?.value).toBe('FIRST');
  const reopened = 'FIRST<p>New paragraph</p>';
  await act(async () => edit(source()!, reopened));
  await act(async () => saving!.resolve());
  await click('Save version');
  expect(writes.at(-1)).toMatchObject({ body: { expectedRevision: revision, files: [{ content: reopened }] } });
  expect(button('Overwrite with my draft')).toBeDefined();
  expect(source()?.value).toBe(reopened);
  await click('Discard draft & reload latest');
  expect(source()?.value).toBe('Revised');
});

it('keeps the accepted revision when a save completes during verification', async () => {
  await draft();
  saving = Promise.withResolvers<void>();
  await click('Save version');
  await act(async () => edit(source()!, text + '!'));
  await act(async () => beginPrivateOwnerVerification());
  await act(async () => saving!.resolve());
  await act(async () => { verifyPrivateSession(true); });
  expect(source()?.value).toBe(text + '!');
  await click('Save version');
  expect(writes).toMatchObject([
    { body: { expectedRevision: revision } },
    { body: { expectedRevision: 'c'.repeat(64), files: [{ content: text + '!' }] } },
  ]);
  expect(button('Overwrite with my draft')).toBeUndefined();
});

it.each(['title', 'title failure', 'comment', 'region', 'pen'])('keeps newer Design text through verification (%s)', async kind => {
  await openCode();
  const pending = Promise.withResolvers<Response>();
  const call = globalThis.fetch;
  const attempts: string[] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (String(input).includes(DESIGN_API) && init?.body) {
      attempts.push(String(init.body));
      return pending.promise;
    }
    return call(input, init);
  });
  if (kind === 'region' || kind === 'pen') {
    const label = kind === 'region' ? 'Region' : 'Draw';
    await act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
    const overlay = host.querySelector<HTMLElement>('.om-design-overlay')!;
    overlay.setPointerCapture = vi.fn();
    for (const event of ['pointerdown', 'pointermove', 'pointerup']) {
      const pos = event === 'pointerdown' ? 10 : 80;
      await act(async () => {
        overlay.dispatchEvent(new PointerEvent(event, { bubbles: true, buttons: 1, clientX: pos, clientY: pos }));
      });
    }
    await act(() => vi.advanceTimersByTimeAsync(250));
  } else if (kind === 'comment') {
    await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Comment"]')!.click(); });
    const frame = host.querySelector<HTMLIFrameElement>('.om-design-iframe')!;
    const post = vi.spyOn(frame.contentWindow!, 'postMessage');
    await act(async () => { frame.dispatchEvent(new Event('load')); });
    const token = post.mock.calls[0][0].token;
    post.mockRestore();
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        source: frame.contentWindow,
        data: { type: 'om:design-pick', token, element: { tagName: 'h1', selector: 'h1', label: 'Heading' } },
      }));
    });
  }
  const field = () => kind.startsWith('title') ? title() : host.querySelector<HTMLTextAreaElement>('.om-design-popover textarea')!;
  await act(async () => edit(field(), 'My new text'));
  await switchTo('one');
  expect(field().value).toBe('My new text');
  if (kind.startsWith('title')) await act(async () => { title().focus(); title().blur(); });
  else await click('Save annotation');
  expect(attempts).toHaveLength(1);
  await act(async () => edit(field(), 'My newer text'));
  await act(async () => beginPrivateOwnerVerification());
  if (kind !== 'title failure') {
    await act(async () => pending.resolve(Response.json({ project, comments: [], comment: { id: 'saved' } }, { headers: { 'X-Studio-Owner': 'first-one' } })));
  }
  failReads = 503;
  await act(async () => { verifyPrivateSession(true); });
  if (kind === 'title failure') await act(async () => pending.resolve(new Response(null, { status: 503 })));
  expect(field()?.value).toBe('My newer text');
  expect(attempts).toHaveLength(1);
});
