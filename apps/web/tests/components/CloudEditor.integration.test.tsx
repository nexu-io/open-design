// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '@opendesignai/contracts/testing';
import { mount } from '../../shell/App';
import { I18nProvider } from '../../src/i18n';
import { LOCALES, type Locale } from '../../src/i18n/types';
import { editorCopy } from '../../src/components/cloud/editor-copy';
import { BrowserApp } from '../../src/App';
import type { DesignProjectCapabilities, DesignProjectDetail } from '../../src/providers/design-cloud-client';
import * as hosted from '../../src/platform/hosted-runtime';
import { workspaceContextFixture } from '../helpers/workspace-context';
import * as exportsApi from '../../src/runtime/exports';

beforeAll(() => {
  // jsdom lacks the native dialog top layer.
  const original = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  return () => { HTMLDialogElement.prototype.showModal = original; };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const markdown = { path: 'readme.md', contentType: 'text/markdown', blobSha256: 'md', sizeBytes: 14 };
const file = { path: 'index.html', contentType: 'text/html', blobSha256: 'abc', sizeBytes: 12 };
const base = '/api/design/projects/p';
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const code = () => screen.getByRole('textbox', { name: 'Code' }) as HTMLTextAreaElement;

function setup(overrides: Partial<DesignProjectCapabilities> = {}, path = '/projects/p', locale: Locale = 'en', extra: Partial<DesignProjectDetail> = {},
  session: { workspaceMemberId?: string; mode?: 'oidc' | 'dev'; pilotEnabled?: boolean } = {}) {
  const capabilities = {
    canWrite: true, canExport: true, canComment: true, canPublish: true, canStopShare: true,
    canManageProject: true, canFork: true, canRestoreVersion: true, ...overrides,
  };
  let pilotSent = false;
  let annotationRun: 'text' | 'commit' | 'resolved' | undefined;
  let revision = 2;
  let detailGate: Promise<void> | undefined;
  let failure = '';
  let commentPath = file.path;
  let html: string | undefined;
  let restoreGate: Promise<void> | undefined;
  const restoredVersions = new Map<string, string>();
  let stateFailure = 0;
  const project = (): DesignProjectDetail => ({
    projectId: 'p', workspaceId: 'w', projectMode: 'editable', title: 'Demo', entryPath: file.path,
    filesManifest: [file, markdown], headRevision: String(revision), currentVersionId: 'v' + revision, capabilities,
    createdAt: '', updatedAt: '', templateId: null, ownerMemberId: 'm', description: '', isOwner: true, visibility: 'team', ...extra,
  });
  const requests: { path: string; method: string; body: any }[] = [];
  const send = vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input, location.origin);
    const body = init.body && JSON.parse(String(init.body));
    requests.push({ path: input, method: init.method!, body });
    const ok = (value: unknown) => Response.json(value);
    switch (url.pathname) {
      case '/auth/session': return ok({ authenticated: true, mode: session.mode ?? 'oidc', pilotEnabled: session.pilotEnabled });
      case '/api/workspace/context': return ok({ context: { workspaceId: 'w', workspaceMemberId: session.workspaceMemberId } });
      case base + '/pilot/runs':
        pilotSent = true;
        return ok({ requestId: body.requestId, state: 'completed', text: 'Try a two-column layout.',
        ...(annotationRun && annotationRun !== 'text' && { versionId: 'v3', revision: '3' }) });
      case '/api/design/workspaces/w/projects': return ok([project()]);
      case '/api/design/templates': return ok([]);
      case '/api/workspaces/w/archives/projects/p': return ok({ deleted: true, projectId: 'p' });
      case base:
        if (detailGate) await detailGate;
        return ok(project());
      case base + '/state':
        if (stateFailure) {
          return Response.json(
            { error: { code: stateFailure === 403 ? 'WORKSPACE_FORBIDDEN' : 'PROJECT_NOT_FOUND', message: 'Denied', retryable: false, applied: false } },
            { status: stateFailure },
          );
        }
        return ok({ projectId: 'p', capabilities, headRevision: String(revision),
          currentVersionId: 'v' + revision, updatedAt: '', versionCount: revision, openCommentCount: 0 });
      case base + '/visibility': return ok({ ...project(), visibility: body.visibility });
      case base + '/fork':
      case '/api/design/projects/copy':
      case '/api/design/projects/copy/state': return ok({ ...project(), projectId: 'copy', title: 'Forked' });
      case '/api/design/projects/copy/comments': return ok([]);
      case '/api/design/projects/copy/file': return new Response('fork');
      case base + '/comments/batch-status': return ok({ comments: [] });
      case base + '/comments': return ok([{
        commentId: 'note', projectId: 'p', authorDisplayName: 'Signed author', body: 'Review this',
        anchor: { selector: '#hero' }, filePath: commentPath,
        status: pilotSent && annotationRun === 'resolved' ? 'resolved' : 'open', canManage: !!annotationRun,
      }]);
      case base + '/file': {
        const path = url.searchParams.get('filePath');
        const version = url.searchParams.get('versionId') ?? '';
        if (path === markdown.path) return new Response('# Heading');
        if (path === 'style.css') return new Response('/* ' + version + ' */');
        return new Response(html ?? 'content ' + (restoredVersions.get(version) ?? version));
      }
      case base + '/versions': return ok([revision, 1].map(n => ({
        version_id: 'v' + n, shelf_revision: String(n), files_manifest: [file], label: '', summary: '',
      })));
      case base + '/publication': return ok({ publication: {
        status: body?.action === 'stop' ? 'stopped' : 'active', url: 'https://preview.example/s/test',
        generation: 1, sourceRevision: '2',
      } });
      case base + '/snapshot':
      case base + '/versions/v1/restore': {
        if (failure) {
          const status = failure === 'PROJECT_BUSY' ? 423
            : failure === 'REVISION_CONFLICT' ? 409
            : failure === 'WORKSPACE_FORBIDDEN' ? 403
            : 410;
          return Response.json({ error: { code: failure, message: failure, retryable: status === 423, applied: false } }, { status });
        }
        if (url.pathname.endsWith('/restore')) {
          await restoreGate;
          restoredVersions.set('v' + (revision + 1), 'v1');
        }
        revision++;
        return ok({ revision: String(revision), versionId: 'v' + revision,
          version: { files_manifest: extra.filesManifest ?? [file], created_at: 'now' }, applied: true });
      }
      default: throw new Error('Unexpected request ' + input);
    }
  });
  vi.stubGlobal('fetch', send);
  window.history.replaceState(null, '', path);
  const view = render(<I18nProvider initial={locale}><BrowserApp /></I18nProvider>);
  return {
    requests, view,
    annotation(mode: 'text' | 'commit' | 'resolved') { annotationRun = mode; },
    preview(value: string) { html = value; },
    commentOn(path: string) { commentPath = path; },
    delayRestore(gate: Promise<void>) { restoreGate = gate; },
    fail(code: string) { failure = code; },
    failState(status: number) { stateFailure = status; },
    advance(gate?: Promise<void>) { detailGate = gate; revision++; },
  };
}

async function openCode() {
  fireEvent.click(await screen.findByRole('tab', { name: 'Code' }));
  await screen.findByDisplayValue('content v2');
}

async function mountedEditor(query = '') {
  const initial = '/design/projects/p' + query;
  history.replaceState(null, '', initial);
  const targets: string[] = [];
  const shell = createFakeHost({
    product: 'design', env: { features: { platformSession: true } },
    state: { account: { state: 'signed-in', user: { id: 'user' },
      workspace: { id: 'w', name: 'Workspace', role: 'editor' } } },
    handlers: { 'chrome@1': { navigate: ({ to }) => {
      targets.push(String(to));
      return { ok: true, data: null };
    } } },
  });
  const el = document.createElement('div');
  document.body.append(el);
  const handle = await mount(el, shell.context());
  const frame = el.querySelector<hosted.WorkbenchFrameElement>('iframe')!;
  const host = frame.connectWorkbench!(frame.contentWindow!);
  vi.spyOn(hosted, 'workbenchHost').mockReturnValue(host);
  vi.spyOn(hosted, 'workbenchPathname').mockImplementation(() => new URL(host.snapshot().href, location.origin).pathname);
  vi.spyOn(host, 'fetch').mockImplementation(async (input, init) => {
    const path = String(input).slice(host.apiPrefix.length);
    if (path === '/auth/session') return Response.json({ authenticated: true, mode: 'oidc', credentialRevision: 'r1' });
    if (path === '/api/workspace/context') return Response.json({
      context: workspaceContextFixture({ workspaceId: 'w', workspaceMemberId: 'm' }),
    });
    return fetch(path, init);
  });
  const { requests, view } = setup({}, initial);
  return {
    targets, requests, host,
    async arrive(index: number) {
      await waitFor(() => expect(targets[index]).toBeDefined());
      await act(async () => {
        history.replaceState(null, '', targets[index]!);
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    },
    async dispose() {
      view.unmount();
      await handle.unmount();
      el.remove();
      history.replaceState(null, '', '/');
    },
  };
}

it.each([false, true])('guards new edits while the shell delays a file switch (discard: %s)', async discard => {
  const editor = await mountedEditor();
  try {
    await openCode();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(discard);
    click(markdown.path);
    await waitFor(() => expect(editor.targets).toEqual(['/design/projects/p/files/readme.md']));
    fireEvent.change(code(), { target: { value: 'typed after navigation' } });
    await editor.arrive(0);
    expect(confirm).toHaveBeenCalledExactlyOnceWith('Discard unsaved changes?');
    if (discard) {
      await screen.findByDisplayValue('# Heading');
      expect((button('Save') as HTMLButtonElement).disabled).toBe(true);
    } else {
      await editor.arrive(1);
      expect(editor.host.snapshot().href).toBe('/projects/p');
      expect(location.pathname).toBe('/design/projects/p');
      expect(code().value).toBe('typed after navigation');
      click('Save');
      await waitFor(() => expect(editor.requests.find(r => r.path === base + '/snapshot')?.body.puts)
        .toMatchObject([{ path: file.path, content: 'typed after navigation' }]));
    }
  } finally { await editor.dispose(); }
});

it('does not repeat a confirmed discard without further edits', async () => {
  const editor = await mountedEditor();
  try {
    await openCode();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.change(code(), { target: { value: 'original draft' } });
    click(markdown.path);
    await editor.arrive(0);
    await screen.findByDisplayValue('# Heading');
    expect(confirm).toHaveBeenCalledOnce();
  } finally { await editor.dispose(); }
});

it('preserves only the embedded opt-in on a mounted file deep link', async () => {
  const editor = await mountedEditor('?other=value&embedded=1#old');
  try {
    await openCode();
    expect(editor.host.embedded).toBe(true);
    click('Files');
    click(markdown.path);
    await editor.arrive(0);
    expect(editor.host.snapshot().href).toBe('/projects/p/files/readme.md?embedded=1');
    expect(editor.host.embedded).toBe(true);
    await screen.findByDisplayValue('# Heading');
  } finally { await editor.dispose(); }
});

describe('standalone cloud editor', () => {
  it.each(['local', 'snapshot'])('follows the %s companion theme and keeps Super Agent in fullscreen', async mode => {
    const snapshot = { theme: 'light' } as hosted.WorkbenchSnapshot;
    const listeners = new Set<(next: hosted.WorkbenchSnapshot) => void>();
    const onSendToSuperAgent = vi.fn();
    const onRequestHostSidebarCollapse = vi.fn();
    const onToggleFullscreen = vi.fn();
    const registerFullscreenToggle = vi.fn<NonNullable<hosted.WorkbenchHost['registerFullscreenToggle']>>();
    const host: Partial<hosted.WorkbenchHost> = {
      apiPrefix: '', embedded: true, onSendToSuperAgent, onRequestHostSidebarCollapse, onToggleFullscreen,
      ...(mode === 'local' ? { theme: 'light' as const, registerFullscreenToggle } : { snapshot: () => snapshot }),
      fetch: async (input, init) => {
        if (String(input).endsWith('/auth/session')) return Response.json({
          authenticated: true, mode: 'oidc', credentialRevision: 'r1', pilotEnabled: true,
        });
        if (String(input).endsWith('/workspace/context')) return Response.json({
          context: workspaceContextFixture({ workspaceId: 'w', workspaceMemberId: 'm' }),
        });
        return fetch(input, init);
      },
      setLeaveGuard: vi.fn(),
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    };
    vi.spyOn(hosted, 'workbenchHost').mockReturnValue(host as hosted.WorkbenchHost);
    const { view } = setup({}, '/projects/p', 'en', {}, { workspaceMemberId: 'm', pilotEnabled: true });
    await screen.findByTitle('Preview');
    const theme = () => button('Files').closest('[data-theme]')?.getAttribute('data-theme');
    expect(theme()).toBe('light');
    if (mode === 'snapshot') {
      act(() => listeners.forEach(fn => fn({ ...snapshot, theme: 'dark' })));
      expect(theme()).toBe('dark');
    }
    click('Files');
    expect(onRequestHostSidebarCollapse).toHaveBeenLastCalledWith(true);
    click('Files');
    expect(onRequestHostSidebarCollapse).toHaveBeenLastCalledWith(false);
    click('Comments');
    fireEvent.click(await screen.findByText('Send to AI'));
    expect(onRequestHostSidebarCollapse).toHaveBeenLastCalledWith(true);
    expect(onSendToSuperAgent.mock.calls[0]?.[0]).toMatchObject([
      { annotation: { comment: 'Review this', filePath: 'index.html', element: { selector: '#hero' } } },
    ]);
    click('More actions');
    fireEvent.click(await screen.findByText('Fullscreen'));
    expect(onToggleFullscreen).toHaveBeenLastCalledWith(true);
    expect(screen.queryByRole('button', { name: 'Back to projects' })).toBeNull();
    expect(screen.queryByText('AI · Ask')).toBeNull();
    click('Send to AI');
    expect(onSendToSuperAgent).toHaveBeenCalledTimes(2);
    click('Exit fullscreen');
    expect(onToggleFullscreen).toHaveBeenLastCalledWith(false);
    click('Close');
    expect(onRequestHostSidebarCollapse).toHaveBeenLastCalledWith(false);
    if (mode === 'local') {
      expect(registerFullscreenToggle).toHaveBeenCalledOnce();
      const toggle = registerFullscreenToggle.mock.calls[0]![0]!;
      act(() => toggle());
      expect(onToggleFullscreen).toHaveBeenLastCalledWith(true);
      act(() => toggle());
      expect(onToggleFullscreen).toHaveBeenLastCalledWith(false);
      view.unmount();
      expect(registerFullscreenToggle).toHaveBeenLastCalledWith(null);
    }
  });

  it('preserves a source draft through refresh cancellation and fullscreen changes', async () => {
    setup({}, '/projects/p?embedded=1');
    await openCode();
    expect(document.documentElement.dataset.theme).toBe('dark');
    fireEvent.change(code(), { target: { value: 'unsaved' } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    click('Refresh');
    expect(confirm).toHaveBeenCalledOnce();
    click('More actions');
    fireEvent.click(await screen.findByText('Fullscreen'));
    await screen.findByText('Demo');
    expect(button('Files').getAttribute('aria-expanded')).toBe('true');
    expect(button('Versions').getAttribute('aria-pressed')).toBe('true');
    click('Exit fullscreen');
    expect(code().value).toBe('unsaved');
    expect(button('Files').getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps companion drawers exclusive and falls back to copy without a host', async () => {
    sessionStorage.setItem('od.pilot.v1:["w","m","p"]', crypto.randomUUID());
    const { requests } = setup({}, '/projects/p?embedded=1', 'en', {}, { workspaceMemberId: 'm', pilotEnabled: true });
    await screen.findByTitle('Preview');
    expect(button('Files').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Demo')).toBeNull();
    click('Files');
    expect(button('index.html')).toBeTruthy();
    expect(screen.queryByText('AI · Ask')).toBeNull();
    click('Comments');
    await screen.findByText('Review this');
    expect(button('Files').getAttribute('aria-expanded')).toBe('false');
    click('Send to AI');
    await screen.findByTestId('cloud-comment-handoff-card');
    click('Files');
    expect(screen.queryByTestId('cloud-comment-stream')).toBeNull();
    sessionStorage.removeItem('od.pilot.v1:["w","m","p"]');
    expect(requests.some(r => r.path.includes('/pilot/'))).toBe(false);
  });

  it.each([
    { mode: 'oidc', pilotEnabled: undefined, workspaceMemberId: 'm' },
    { mode: 'oidc', pilotEnabled: false, workspaceMemberId: 'm' },
    { mode: 'oidc', pilotEnabled: true, workspaceMemberId: undefined },
    { mode: 'dev', pilotEnabled: true, workspaceMemberId: 'm' },
  ] as const)('hides Pilot unless the member and server both enable it: %j', async session => {
    const { requests } = setup({}, '/projects/p', 'en', {}, session);
    await openCode();
    expect(screen.queryByRole('button', { name: 'AI · Ask' })).toBeNull();
    expect(requests.some(r => r.path.includes('/pilot/'))).toBe(false);
  });

  it.each(['text', 'commit', 'resolved'] as const)('marks only a committed annotation handoff for review (%s)', async mode => {
    const { requests, annotation } = setup({}, '/projects/p', 'en', {}, { workspaceMemberId: 'm', pilotEnabled: true });
    annotation(mode);
    fireEvent.click(await screen.findByRole('button', { name: 'Comments' }));
    await screen.findByText('Review this');
    click('Send to AI');
    await screen.findByText('Try a two-column layout.');
    const writes = () => requests.filter(r => r.path.endsWith('/comments/batch-status'));
    if (mode === 'commit') {
      await waitFor(() => expect(writes()).toHaveLength(1));
      expect(writes()[0]?.body).toMatchObject({ status: 'pending_review', commentIds: ['note'] });
    } else expect(writes()).toHaveLength(0);
  });

  it('shows Pilot in the authenticated editor and preserves its reply across file changes without saving it', async () => {
    const { requests } = setup({}, '/projects/p', 'en', {}, { workspaceMemberId: 'm', pilotEnabled: true });
    fireEvent.click(await screen.findByRole('button', { name: 'AI · Ask' }));
    expect(screen.queryByText(/only the saved entry file/)).toBeNull();
    const files = screen.getByRole('complementary', { name: 'Files' });
    expect(files.contains(button('AI · Ask'))).toBe(true);
    expect(files.contains(button(markdown.path))).toBe(true);
    click('Files');
    expect(button('Files').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: markdown.path })).toBeNull();
    click('Files');
    expect(button('Files').getAttribute('aria-expanded')).toBe('true');
    fireEvent.change(screen.getByRole('textbox', { name: 'Ask mode' }), { target: { value: 'Review the layout' } });
    click('Send');
    await screen.findByText('Try a two-column layout.');
    fireEvent.click(button(markdown.path));
    await screen.findByText('Try a two-column layout.');
    expect(requests.filter(r => r.path.includes('/pilot/'))).toEqual([expect.objectContaining({
      method: 'POST', body: { requestId: expect.any(String), text: 'Review the layout' },
    })]);
    expect(requests.some(r => r.path.includes('/snapshot'))).toBe(false);
  });

  it('hides the general comment form only while annotating', async () => {
    setup();
    fireEvent.click(await screen.findByTestId('cloud-annotate-toggle'));
    await screen.findByText('Review this');
    expect(screen.queryByPlaceholderText('Add a comment…')).toBeNull();
    fireEvent.click(screen.getByTestId('cloud-annotate-toggle'));
    expect(screen.getByPlaceholderText('Add a comment…')).toBeTruthy();
  });

  it('keeps the visual selection, iframe and panel mounted across a local snapshot', async () => {
    const { preview, requests } = setup();
    preview('<h1 id="title">Before</h1>');
    fireEvent.click(await screen.findByRole('button', { name: 'Visual Edit' }));
    const frame = await screen.findByTitle('Preview') as HTMLIFrameElement;
    const panel = screen.getByTestId('cloud-visual-edit-panel');
    const doc = frame.contentDocument!;
    Object.defineProperty(doc, 'URL', { value: 'about:srcdoc' });
    doc.body.innerHTML = '<h1 id="title">Before</h1>';
    fireEvent.load(frame);
    fireEvent.click(doc.getElementById('title')!);
    fireEvent.change(screen.getByLabelText('Text'), { target: { value: 'After' } });
    click('Save');
    await waitFor(() => expect(screen.queryByTestId('cloud-visual-dirty-badge')).toBeNull());
    expect(requests.find(r => r.path === base + '/snapshot')?.body.source).toBe('visual');
    expect(frame.isConnected && panel.isConnected).toBe(true);
    expect(screen.getByDisplayValue('After')).toBeTruthy();
    expect(requests.filter(r => r.path.startsWith(base + '/file?'))).toHaveLength(1);
  });

  it('keeps the Pilot answer and draft while a remote revision waits for its manifest', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { advance, requests } = setup({}, '/projects/p', 'en', {}, { workspaceMemberId: 'm', pilotEnabled: true });
    fireEvent.click(await screen.findByRole('button', { name: 'AI · Ask' }));
    const ask = () => screen.getByRole('textbox', { name: 'Ask mode' }) as HTMLTextAreaElement;
    fireEvent.change(ask(), { target: { value: 'Review' } });
    click('Send');
    await screen.findByText('Try a two-column layout.');
    fireEvent.change(ask(), { target: { value: 'Next question' } });
    let release!: () => void;
    advance(new Promise<void>(resolve => { release = resolve; }));
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(ask().value).toBe('Next question');
    expect(screen.getByTitle('Preview').getAttribute('srcdoc')).toContain('content v2');
    await act(async () => { release(); });
    expect((await screen.findByTitle('Preview')).getAttribute('srcdoc')).toContain('content v3');
    await screen.findByRole('button', { name: 'AI · Ask' });
    expect(screen.getByText('Try a two-column layout.')).toBeTruthy();
    expect(ask().value).toBe('Next question');
    expect(requests.filter(r => r.path.includes('/pilot/'))).toHaveLength(1);
  });

  it('resolves OIDC and workspace before mounting the project and saving a pinned snapshot', async () => {
    const { requests } = setup({}, '/projects');
    fireEvent.click(await screen.findByRole('button', { name: /Designs/ }));
    fireEvent.click(await screen.findByText('Demo'));
    await openCode();
    expect(requests.map(req => req.path)).toContain(base + '/file?workspaceId=w&filePath=index.html&versionId=v2');
    expect(requests.some(req => req.path.startsWith('/api/projects/'))).toBe(false);
    fireEvent.change(code(), { target: { value: 'new source' } });
    click('Save');
    await screen.findByDisplayValue('content v3');
    expect(requests.find(req => req.path === base + '/snapshot')).toMatchObject({
      method: 'POST', body: { workspaceId: 'w', expectedRevision: '2', requestId: expect.any(String),
        puts: [{ path: file.path, content: 'new source', contentType: file.contentType }] },
    });
  });

  it('keeps Markdown edits pinned to the selected file and guards switching files', async () => {
    const { requests } = setup();
    await openCode();
    fireEvent.click(button(markdown.path));
    await screen.findByDisplayValue('# Heading');
    fireEvent.change(code(), { target: { value: '# Edited' } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(button(file.path));
    expect(confirm).toHaveBeenCalledOnce();
    expect(button(markdown.path).getAttribute('aria-current')).toBe('page');
    expect(code().value).toBe('# Edited');
    fireEvent.click(screen.getByRole('tab', { name: 'Preview' }));
    expect(screen.getByTitle('Preview').getAttribute('srcdoc')).toContain('Edited');
    click('Save');
    await waitFor(() => expect(requests.find(req => req.path === base + '/snapshot')?.body.puts)
      .toEqual([{ path: markdown.path, content: '# Edited', contentType: 'text/markdown' }]));
  });

  it('wires team visibility, signed comments and fork navigation to a fresh project session', async () => {
    const { requests } = setup();
    await openCode();
    fireEvent.click(screen.getByRole('switch', { name: 'Team' }));
    await screen.findByText('Private');
    expect(requests.find(req => req.path === base + '/visibility')?.body.visibility).toBe('private');
    click('Comments');
    await screen.findByText('Signed author');
    expect(screen.getByText('Review this')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    click('Close');
    click('Fork to my projects');
    await screen.findByText('Forked');
    expect(location.pathname).toBe('/projects/copy');
    expect(requests.find(req => req.path === base + '/fork')?.body.sourceVersionId).toBe('v2');
    expect(requests.some(req => req.path === '/api/design/projects/copy/state?workspaceId=w')).toBe(true);
  });

  it('hands sign-in to the shell without navigating the connected frame', async () => {
    const signIn = vi.fn();
    const fetch = vi.fn().mockResolvedValue(Response.json({ authenticated: false, mode: 'oidc' }));
    vi.spyOn(hosted, 'workbenchHost').mockReturnValue({ apiPrefix: '/gateway', fetch, signIn } as unknown as hosted.WorkbenchHost);
    render(<BrowserApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(signIn).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]![0]).toBe('/gateway/auth/session');
  });

  it('retries cloud requests without reloading the connected shell frame', async () => {
    window.history.replaceState(null, '', '/projects');
    let attempts = 0;
    const fetch = async (path: string) => {
      if (path.endsWith('/auth/session')) return Response.json({
        authenticated: true, mode: 'oidc', credentialRevision: 'r1',
      });
      if (path.endsWith('/workspace/context')) return Response.json({
        context: workspaceContextFixture({ workspaceId: 'w', workspaceMemberId: 'm' }),
      });
      if (path.endsWith('/templates')) return ++attempts === 1 ? new Response(null, { status: 503 })
        : Response.json([{ templateId: 'portfolio', title: 'Portfolio' }]);
      return Response.json([]);
    };
    vi.spyOn(hosted, 'workbenchHost').mockReturnValue({
      apiPrefix: '/gateway', fetch, subscribe: () => () => {},
    } as unknown as hosted.WorkbenchHost);
    render(<I18nProvider initial="en"><BrowserApp /></I18nProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: /^Portfolio/ })).toBeTruthy();
    expect(attempts).toBe(2);
  });

  it('offers browser sign-in without booting project or daemon requests for a signed-out session', async () => {
    const send = vi.fn().mockResolvedValue(Response.json({ authenticated: false, mode: 'oidc' }));
    vi.stubGlobal('fetch', send);
    window.history.replaceState(null, '', '/projects/p');
    render(<BrowserApp />);
    expect((await screen.findByRole('link', { name: 'Sign in' })).getAttribute('href')).toBe('/auth/login?returnTo=%2Fprojects%2Fp');
    expect(send).toHaveBeenCalledOnce();
  });

  it('provides cloud recovery messages in every locale and renders RTL actions', async () => {
    for (const locale of LOCALES) {
      expect(editorCopy[locale].every(message => message.trim())).toBe(true);
      if (locale !== 'en') expect(editorCopy[locale]).not.toEqual(editorCopy.en);
    }
    setup({}, '/projects/p', 'ar');
    await screen.findByText('مشاركة');
    expect(document.documentElement.dir).toBe('rtl');
    expect(button('تصدير')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'الفريق' })).toBeTruthy();
  });

  it('preserves the draft through a lock and a conflict until explicit reload', async () => {
    const { fail, advance, requests } = setup();
    await openCode();
    fireEvent.change(code(), { target: { value: 'my draft' } });
    fail('PROJECT_BUSY');
    click('Save');
    await screen.findByText(/Project busy/);
    expect(code().value).toBe('my draft');
    fail('REVISION_CONFLICT');
    advance();
    click('Retry');
    await screen.findByText(/A newer version/);
    expect(code().value).toBe('my draft');
    const saves = requests.filter(req => req.path === base + '/snapshot');
    expect(saves[0]?.body.requestId).toBe(saves[1]?.body.requestId);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    click('Reload');
    expect(code().value).toBe('my draft');
    click('Reload');
    expect(confirm).toHaveBeenCalledTimes(2);
    await screen.findByRole('tab', { name: 'Code' });
    if (!screen.queryByRole('textbox')) fireEvent.click(screen.getByRole('tab', { name: 'Code' }));
    await screen.findByDisplayValue('content v3');
  });

  it('keeps code through preview and confirms before discarding it for another file', async () => {
    const css = { ...file, path: 'style.css', contentType: 'text/css' };
    setup({}, '/projects/p', 'en', { filesManifest: [file, css] });
    await openCode();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.change(code(), { target: { value: 'draft' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Preview' }));
    expect(screen.getByTitle('Preview').getAttribute('srcdoc')).toContain('draft');
    fireEvent.click(screen.getByRole('tab', { name: 'Code' }));
    expect((button(css.path) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button(css.path));
    expect(confirm).toHaveBeenCalledWith('Discard unsaved changes?');
    expect(button(file.path).getAttribute('aria-current')).toBe('page');
    expect(code().value).toBe('draft');
    confirm.mockReturnValue(true);
    fireEvent.click(button(css.path));
    await screen.findByDisplayValue('/* v2 */');
    expect(button(css.path).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    fireEvent.change(code(), { target: { value: 'body {}' } });
    click('Save');
    await screen.findByDisplayValue('/* v3 */');
    expect(button(css.path).getAttribute('aria-current')).toBe('page');
    fireEvent.click(button(file.path));
    expect(button(file.path).getAttribute('aria-current')).toBe('page');
    await screen.findByDisplayValue('content v3');
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('only leaves the draft for a cross-file comment after confirmation', async () => {
    const other = { ...file, path: 'other.html' };
    const { commentOn } = setup({}, '/projects/p', 'en', { filesManifest: [file, other] });
    commentOn(other.path);
    await openCode();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.change(code(), { target: { value: 'draft' } });
    click('Comments');
    fireEvent.click(await screen.findByRole('button', { name: 'Locate' }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(code().value).toBe('draft');
    confirm.mockReturnValue(true);
    click('Locate');
    await screen.findByTitle('Preview');
    expect(button(other.path).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it.each(['Code', 'Preview'])('guards history in %s and exits without restoring', async mode => {
    const { requests } = setup({ canRestoreVersion: false });
    await openCode();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.change(code(), { target: { value: 'draft' } });
    fireEvent.click(screen.getByRole('tab', { name: mode }));
    click('Versions');
    fireEvent.click(await screen.findByRole('button', { name: 'Version 2' }));
    expect(confirm).not.toHaveBeenCalled();
    click('Version 1');
    expect(confirm).toHaveBeenCalledOnce();
    expect(button('Version 2').getAttribute('aria-current')).toBe('true');
    if (mode === 'Code') expect(code().value).toBe('draft');
    else expect(screen.getByTitle('Preview').getAttribute('srcdoc')).toContain('draft');
    confirm.mockReturnValue(true);
    click('Version 1');
    expect(screen.getByText('Read-only')).toBeTruthy();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(screen.queryByText('Switch to this version')).toBeNull();
    if (mode === 'Preview') expect((await screen.findByTitle('Preview')).getAttribute('srcdoc')).toContain('content v1');
    fireEvent.click(screen.getByRole('tab', { name: 'Code' }));
    await screen.findByDisplayValue('content v1');
    expect(code().readOnly).toBe(true);
    click('Current');
    await screen.findByDisplayValue('content v2');
    expect(code().readOnly).toBe(false);
    expect(requests.some(r => r.path.endsWith('/restore'))).toBe(false);
  });

  it('inspects a pinned version, surfaces collection and restores forward', async () => {
    const { fail, requests, delayRestore } = setup();
    await openCode();
    click('Versions');
    fireEvent.click(await screen.findByRole('button', { name: 'Version 1' }));
    await screen.findByDisplayValue('content v1');
    fail('REVISION_GC_PURGED');
    click('Switch to this version');
    await screen.findByText(/no longer available/);
    expect(code().readOnly).toBe(true);
    fail('');
    fireEvent.click(screen.getByRole('tab', { name: 'Preview' }));
    let release!: () => void;
    delayRestore(new Promise<void>(resolve => { release = resolve; }));
    click('Switch to this version');
    expect((button('Switch to this version') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { release(); });
    fireEvent.click(screen.getByRole('tab', { name: 'Code' }));
    await screen.findByDisplayValue('content v1');
    expect(code().readOnly).toBe(false);
    expect(requests.some(r => r.path.endsWith('versionId=v3'))).toBe(true);
    expect(requests.some(req => req.path === base + '/versions/v1/restore' && req.body.requestId)).toBe(true);
  });

  it('refreshes a clean editor at 2500ms and only warns when dirty', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { requests, advance, view } = setup();
    await openCode();
    advance();
    await act(() => vi.advanceTimersByTimeAsync(2499));
    expect(code().value).toBe('content v2');
    await act(() => vi.advanceTimersByTimeAsync(1));
    if (!screen.queryByRole('textbox')) fireEvent.click(screen.getByRole('tab', { name: 'Code' }));
    await screen.findByDisplayValue('content v3');
    fireEvent.change(code(), { target: { value: 'mine' } });
    advance();
    const before = requests.length;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(code().value).toBe('mine');
    expect(screen.getByText(/A newer version/)).toBeTruthy();
    expect(requests.slice(before).map(req => req.path)).toEqual(Array(2).fill(base + '/state?workspaceId=w'));
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('exposes version-aware HTML/ZIP and emergency stop to a read-only manager', async () => {
    const html = vi.spyOn(exportsApi, 'exportProjectAsHtml').mockResolvedValue('download');
    const zip = vi.spyOn(exportsApi, 'exportProjectAsZip').mockResolvedValue('download');
    const { requests } = setup({ canWrite: false, canPublish: false, canStopShare: true, canRestoreVersion: false });
    await openCode();
    expect(code().readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    click('Export');
    expect((button('PPTX') as HTMLButtonElement).disabled).toBe(true);
    expect((button('PDF') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText(/HyperFrames/)).toBeNull();
    click('HTML');
    await waitFor(() => expect((button('ZIP') as HTMLButtonElement).disabled).toBe(false));
    expect(html).toHaveBeenCalledWith(expect.objectContaining({
      versionId: 'v2', filePath: file.path, cloudClient: expect.anything(), capabilities: expect.objectContaining({ canExport: true }),
    }));
    click('Versions');
    fireEvent.click(await screen.findByRole('button', { name: 'Version 1' }));
    await screen.findByDisplayValue('content v1');
    click('Export');
    click('ZIP');
    expect(zip).toHaveBeenCalledWith(expect.objectContaining({ versionId: 'v1' }));
    click('Share');
    fireEvent.click(await screen.findByRole('button', { name: 'Pause sharing' }));
    await screen.findByText(/Sharing is paused/);
    expect(requests.some(req => req.body?.action === 'stop')).toBe(true);
  });

  it('keeps an unsaved draft read-only with a revocation banner when save and poll fail with 403', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { fail, failState, requests } = setup({}, '/projects/p', 'zh-CN', {}, { workspaceMemberId: 'm', pilotEnabled: true });
    fireEvent.click(await screen.findByRole('tab', { name: '代码' }));
    const editor = await screen.findByDisplayValue('content v2') as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: 'unsaved revoked draft' } });
    fail('WORKSPACE_FORBIDDEN');
    failState(403);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const banner = await screen.findByTestId('cloud-access-revoked-banner');
    expect(banner.textContent).toContain('权限已撤销。草稿只读，离开前请复制。');
    expect(banner.textContent).not.toContain('文件缺失');
    expect(screen.queryByText('保存失败')).toBeNull();
    expect(editor.value).toBe('unsaved revoked draft');
    expect(editor.readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'AI · 提问' })).toBeNull();
    expect((screen.getByRole('button', { name: '版本管理' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '导出' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '分享' }) as HTMLButtonElement).disabled).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(editor.value).toBe('unsaved revoked draft');
    expect(editor.readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull();
    expect(requests.filter(req => req.path === base + '/snapshot')).toHaveLength(1);
  });

  it('exits a clean editor with an accurate revocation message instead of a file-missing error on 403 poll', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { failState } = setup({}, '/projects/p', 'zh-CN');
    await screen.findByRole('tab', { name: '代码' });
    failState(403);
    await act(() => vi.advanceTimersByTimeAsync(2500));
    const view = await screen.findByTestId('cloud-access-denied-view');
    expect(view.textContent).toContain('已失去项目访问权限');
    expect(view.textContent).not.toContain('文件缺失');
    expect(screen.getByRole('button', { name: '返回项目列表' })).toBeTruthy();
  });
});

it('shows archive badges and downloads a pinned authenticated ZIP without editing or sharing controls', async () => {
  const { requests } = setup({}, '/projects', 'en', {
    projectMode: 'archived', isImported: true, entryPath: markdown.path, filesManifest: [markdown],
  });
  fireEvent.click(await screen.findByRole('button', { name: /Designs/ }));
  expect(await screen.findByText('Desktop import')).toBeTruthy();
  fireEvent.click(screen.getByText('Read-only archive'));
  await screen.findByTestId('archived-project-banner');
  const zip = vi.spyOn(exportsApi, 'exportProjectAsZip').mockResolvedValue('download');
  const button = screen.getByTestId('archived-download-zip-button');
  expect(button.tagName).toBe('BUTTON');
  fireEvent.click(button);
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  expect(zip).toHaveBeenCalledWith(expect.objectContaining({
    projectId: 'p', versionId: 'v2', cloudClient: expect.objectContaining({ downloadExport: expect.any(Function) }),
  }));
  expect(screen.getByText(/readme.md.*14 B.*text\/markdown/)).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: 'Code' }));
  expect((await screen.findByDisplayValue('# Heading') as HTMLTextAreaElement).readOnly).toBe(true);
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByRole('button', { name: /Save|Fork|Share|Comment|Edit/i })).toBeNull();
  click('Export');
  expect(screen.queryByText('HTML')).toBeNull();
  click('ZIP');
  expect(zip).toHaveBeenCalledTimes(2);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  fireEvent.click(screen.getByTestId('delete-imported-cloud-copy-button'));
  expect(requests.some(r => r.method === 'DELETE')).toBe(false);
  fireEvent.click(screen.getByTestId('delete-imported-cloud-copy-button'));
  await screen.findByTestId('open-desktop-migration-button');
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(requests).toContainEqual(expect.objectContaining({ path: '/api/workspaces/w/archives/projects/p', method: 'DELETE' }));
});

it('withholds deletion and downloads without owner and export authority', async () => {
  setup({ canExport: false }, '/projects/p', 'zh-CN', { projectMode: 'archived', isImported: true, isOwner: false });
  await screen.findByText('只读归档项目');
  expect(screen.queryByTestId('archived-download-zip-button')).toBeNull();
  expect(screen.queryByTestId('delete-imported-cloud-copy-button')).toBeNull();
});

it('shows coming-soon desktop hint for disabled PPTX and PDF exports in cloud mode', async () => {
  setup({}, '/projects/p', 'zh-CN');
  await screen.findByRole('tab', { name: '代码' });
  click('导出');
  const exportPanel = await screen.findByTestId('cloud-export-panel');
  expect((screen.getByRole('button', { name: 'PPTX' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'PDF' }) as HTMLButtonElement).disabled).toBe(true);
  expect(exportPanel.textContent).toContain('即将上线（急用可暂在旧端导出）');
});
