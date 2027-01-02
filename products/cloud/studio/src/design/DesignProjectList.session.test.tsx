// @vitest-environment happy-dom
import { act, Profiler } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { designRoutes } from '../../../shared/design-project';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { installPrivateSession, readPrivateView, verifyPrivateSession } from '../motion/privateSession';
import { DesignProjectList } from './DesignProjectList';
import { designClient } from './designClient';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.head.querySelector('meta[name=od-public-base]')?.remove();
  resetPublicBaseCache();
});

it.each([
  ['import', 'first', true], ['create', 'first', true],
  ['import', 'other', false], ['create', 'other', false],
] as const)('opens a completed %s only for the original account after a switch notice (%s)', async (action, next, opens) => {
  document.head.innerHTML = `<meta name="od-public-base" content="/studio" data-origin="${location.origin}"
    data-api="/studio/site-api" data-assets="/studio/assets" data-auth="/studio/auth-api">`;
  resetPublicBaseCache();
  let user = 'first';
  vi.stubGlobal('fetch', async () => Response.json({
    authenticated: true, user: { id: user }, activeWorkspaceId: 'workspace',
  }, { headers: { 'X-Studio-Owner': user } }));
  const verified = vi.fn();
  const dispose = installPrivateSession(verified);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const open = vi.fn();
  const pending = Promise.withResolvers<void>();
  const project = { id: 'project' } as Awaited<ReturnType<typeof designClient.createProject>>['project'];
  vi.spyOn(designClient, 'listProjects').mockResolvedValue({ projects: [] });
  vi.spyOn(designClient, 'detectEditors').mockResolvedValue({ editors: [] });
  const create = vi.spyOn(designClient, 'createProject').mockImplementation(async () => { await pending.promise; return { project }; });
  const upload = vi.spyOn(designClient, 'importZipFile').mockImplementation(async () => { await pending.promise; return { projects: [project] }; });
  try {
    verifyPrivateSession();
    await vi.waitFor(() => expect(verified).toHaveBeenCalledOnce());
    await act(async () => root.render(<DesignProjectList onOpen={open} onCreate={open} />));
    if (action === 'import') {
      const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
      Object.defineProperty(input, 'files', { value: [new File([], 'design.zip')] });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(upload).toHaveBeenCalledOnce();
    } else {
      await act(async () => { [...host.querySelectorAll('button')].find(b => b.textContent === 'New project')!.click(); });
      await act(async () => { document.querySelector<HTMLButtonElement>('.om-design-popover button')!.click(); });
      expect(create).toHaveBeenCalledOnce();
    }
    await act(async () => {
      user = next;
      verifyPrivateSession(true);
      expect(readPrivateView().masked).toBe(true);
      await vi.waitFor(() => expect(readPrivateView().masked).toBe(false));
      pending.resolve();
    });
    if (opens) expect(open).toHaveBeenCalledExactlyOnceWith(project.id);
    else expect(open).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    dispose();
  }
});

it('reloads projects when a verified workspace changes without leaving the account', async () => {
  document.head.innerHTML = '<meta name="od-public-base" content="/studio" data-origin="' + location.origin +
    '" data-api="/studio/site-api" data-assets="/studio/assets" data-auth="/studio/auth-api">';
  resetPublicBaseCache();
  let workspace = 'one';
  vi.stubGlobal('fetch', async () => Response.json({
    authenticated: true, user: { id: 'first' }, activeWorkspaceId: workspace,
  }, { headers: { 'X-Studio-Owner': workspace } }));
  const verified = vi.fn();
  const dispose = installPrivateSession(verified);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const list = vi.spyOn(designClient, 'listProjects').mockResolvedValue({ projects: [] });
  vi.spyOn(designClient, 'detectEditors').mockResolvedValue({ editors: [] });
  try {
    verifyPrivateSession();
    await vi.waitFor(() => expect(verified).toHaveBeenCalledOnce());
    await act(async () => root.render(<DesignProjectList onOpen={vi.fn()} />));
    expect(list).toHaveBeenCalledOnce();
    workspace = 'two';
    await act(async () => {
      verifyPrivateSession();
      await vi.waitFor(() => expect(readPrivateView().owner).toBe('two'));
    });
    expect(readPrivateView().revision).toBe(0);
    expect(list).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    host.remove();
    dispose();
  }
});

it('keeps the first signed-in list mounted when its response supplies the initial owner', async () => {
  document.head.innerHTML = `<meta name="od-public-base" content="/studio" data-origin="${location.origin}"
    data-api="/studio/site-api" data-assets="/studio/assets" data-auth="/studio/auth-api">`;
  resetPublicBaseCache();
  let requests = 0;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url !== designRoutes.projects) throw new Error('Unexpected request');
    const project = {
      id: 'project', title: `Read ${++requests}`, scenario: 'prototype', entry: 'index.html', source: 'blank',
      createdAt: 1, updatedAt: 1, revision: 'v1', trashedAt: null, designSystemId: null, templateId: null,
      versionId: null, versionLabel: null,
    };
    return Response.json({ projects: [project] }, { headers: { 'X-Studio-Owner': 'signed-in' } });
  });
  const dispose = installPrivateSession(vi.fn());
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  // ProjectList detects editors once per mount, independently of the list request.
  const mounts = vi.spyOn(designClient, 'detectEditors').mockResolvedValue({ editors: [] });
  const loaders = new Set<Element>();
  function recordLoading() {
    const loading = host.querySelector('.om-design-muted');
    if (loading?.textContent === 'Loading design projects…') loaders.add(loading);
  }
  try {
    expect(readPrivateView().owner).toBeUndefined();
    await act(async () => root.render(
      <Profiler id="projects" onRender={recordLoading}><DesignProjectList onOpen={vi.fn()} /></Profiler>,
    ));
    expect(readPrivateView().owner).toBe('signed-in');
    expect({
      requests, mounts: mounts.mock.calls.length, loaders: loaders.size,
      title: host.querySelector('.om-design-card-title')?.textContent,
    }).toEqual({ requests: 1, mounts: 1, loaders: 1, title: 'Read 1' });
  } finally {
    act(() => root.unmount());
    host.remove();
    dispose();
  }
});
