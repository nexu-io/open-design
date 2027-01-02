// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { designRoutes } from '../../../shared/design-project';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { I18nProvider } from '../i18n/I18n';
import { installPrivateSession, readPrivateView, verifyPrivateSession } from '../motion/privateSession';
import { DesignProjectEditor } from './DesignProjectEditor';

it('ignores a save body decoded after confirmed logout even if the headers arrived earlier', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.head.innerHTML = `<meta name="od-public-base" content="/studio" data-origin="${location.origin}"
    data-api="/studio/site-api" data-assets="/studio/assets" data-auth="/studio/auth-api">`;
  resetPublicBaseCache();
  const id = '22222222-2222-4222-8222-222222222222';
  const revision = 'b'.repeat(64);
  const project = {
    id, title: 'Private A', scenario: 'prototype', entry: 'index.html', revision, openComments: 0,
    versionId: 'v1', versionLabel: 'v1', files: [{ path: 'index.html', size: 12, sha256: revision, kind: 'html' }],
    previewUrl: designRoutes.raw(id, 'index.html'),
  };
  const body = Promise.withResolvers<void>();
  const headers = { 'X-Studio-Owner': 'a' };
  const saved = Response.json({}, { headers });
  const decode = vi.spyOn(saved, 'json').mockImplementation(async () => {
    await body.promise;
    return { project: { ...project, revision: 'c'.repeat(64) } };
  });
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/auth/me') return Response.json({ errorCode: 'auth_required' }, { status: 401 });
    if (path === designRoutes.write(id)) return saved;
    return Response.json({ project, versions: [], editors: [], comments: [], path: project.entry, revision, content: '<h1>A</h1>' }, { headers });
  });
  const dispose = installPrivateSession(vi.fn());
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const click = (label: string) => act(async () => [...host.querySelectorAll('button')].find(b => b.textContent?.includes(label))!.click());
  const title = () => host.querySelector<HTMLInputElement>('input[aria-label="Project title"]')?.value;
  try {
    await act(async () => root.render(<I18nProvider><DesignProjectEditor projectId={id} onBack={vi.fn()} /></I18nProvider>));
    expect(title()).toBe('Private A');
    await click('Code');
    await click('Edit source');
    const editor = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Source editor"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor, 'New draft');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Save version');
    expect(decode).toHaveBeenCalledOnce();
    await act(async () => verifyPrivateSession(true));
    expect(readPrivateView()).toMatchObject({ guest: true, revision: 1 });
    expect(title()).toBeUndefined();
    await act(async () => body.resolve());
    expect(title()).toBeUndefined();
  } finally {
    act(() => root.unmount());
    host.remove();
    dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.head.querySelector('meta[name=od-public-base]')?.remove();
    resetPublicBaseCache();
  }
});

it('drops unsaved editor state when the next account can read the same team project', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.head.innerHTML = '<meta name="openmotion-runtime" content="cloud-diskless">';
  resetPublicBaseCache();
  const id = '22222222-2222-4222-8222-222222222222';
  const revision = 'b'.repeat(64);
  let user = 'first';
  vi.stubGlobal('fetch', async (path: string) => {
    const headers = { 'X-Studio-Owner': user };
    if (path === '/auth/me') return Response.json({
      authenticated: true, user: { id: user }, activeWorkspaceId: 'shared',
    }, { headers });
    const project = {
      id, title: 'Team project', scenario: 'prototype', entry: 'index.html', revision, openComments: 0,
      versionId: 'v1', versionLabel: 'v1', files: [{ path: 'index.html', size: 12, sha256: revision, kind: 'html' }],
      previewUrl: designRoutes.raw(id, 'index.html'),
    };
    return Response.json({ project, versions: [], editors: [], comments: [], content: '<h1>Team</h1>' }, { headers });
  });
  const dispose = installPrivateSession(vi.fn());
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const title = () => host.querySelector<HTMLInputElement>('input[aria-label="Project title"]')!;
  try {
    await act(async () => verifyPrivateSession());
    await act(async () => root.render(<I18nProvider><DesignProjectEditor projectId={id} onBack={vi.fn()} /></I18nProvider>));
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title(), 'Unpublished title');
      title().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      title().focus();
      verifyPrivateSession(true);
      expect(readPrivateView().masked).toBe(true);
      // A browser can blur the focused input when the private editor is covered.
      title().blur();
    });
    expect(title().value).toBe('Unpublished title');
    user = 'second';
    await act(async () => verifyPrivateSession(true));
    expect(title().value).toBe('Team project');
  } finally {
    act(() => root.unmount());
    host.remove();
    dispose();
    vi.unstubAllGlobals();
    document.head.querySelector('meta[name=openmotion-runtime]')?.remove();
    resetPublicBaseCache();
  }
});
