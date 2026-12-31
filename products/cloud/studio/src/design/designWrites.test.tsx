// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DesignProject, DesignTemplateSummary } from '../../../shared/design-project';
import { I18nProvider } from '../i18n/I18n';
import { useStudioProjectCardManager } from '../motion/AssetsProjectsBridge';
import { useAssetDesignTrash } from '../motion/assetDesignTrash';
import { clearPrivateSwrCache } from '../motion/swrCache';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { designClient } from './designClient';
import { createDesignFromTemplate, designEditClient } from './designWrites';
import { HomeDesignCards } from './scenes/HomeDesignShelf';

vi.mock('./ScaledPreviewThumb', () => ({ ScaledPreviewThumb: () => null }));
vi.mock('./DesignTemplateDetailModal', () => ({
  DesignTemplateDetailModal: ({ templates, onRemix }: {
    templates: DesignTemplateSummary[];
    onRemix: (template: DesignTemplateSummary) => void;
  }) => <button id="remix" onClick={() => onRemix(templates[0])}>Remix</button>,
}));

const project = { id: 'p1', title: 'Old', visibility: 'private' } as DesignProject;
const projects = [project];
const template = { id: 'saas-landing', title: 'SAAS Landing', scenario: 'prototype' } as DesignTemplateSummary;
let root: Root;
let host: HTMLDivElement;
let workspace: string;
const writes: { path: string; member: string | null; body: unknown }[] = [];

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  setCachedCloudDisklessMode(true);
  workspace = 'a';
  writes.length = 0;
  setCloudFeatureOverridesForTest({ opendesignCloud: true });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url, location.href).pathname;
    if (path === '/api/design/session') return Response.json({
      authenticated: true, activeWorkspaceId: workspace,
      workspaces: ['a', 'b'].map(id => ({ workspaceId: id, workspaceMemberId: 'member-' + id })),
    });
    if (init?.method === 'POST' || init?.method === 'PATCH') {
      if (!path.includes('/design/')) return Response.json({});
      writes.push({ path, member: new Headers(init.headers).get('x-od-workspace-member-id'), body: JSON.parse(String(init.body)) });
      if (path.startsWith('/motion-api/design')) {
        return Response.json({ error: 'Legacy /motion-api/design writes are retired' }, { status: 410 });
      }
      return Response.json({ workspaceId: workspace, projectId: 'new-project' });
    }
    return Response.json({});
  }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setCloudFeatureOverridesForTest(null);
  setCachedCloudDisklessMode(null);
  vi.unstubAllGlobals();
});

it('edits asset title and visibility together and scopes the next quick toggle to the new workspace', async () => {
  function Cards() {
    const designTrash = useAssetDesignTrash(workspace, 'user', false, workspace);
    const manager = useStudioProjectCardManager({
      designTrash, designProjects: projects,
      isTeamWorkspace: true, refreshDesign: vi.fn(), refreshMotion: vi.fn(), refreshTv: vi.fn(),
      onToast: vi.fn(), onError: vi.fn(),
    });
    return <>
      <button id="edit" onClick={() => manager.designActions.onEdit?.(project)} />
      <button id="toggle" onClick={() => manager.designActions.onToggleVisibility?.(project, 'private')} />
      {manager.dialogs}
    </>;
  }
  await act(async () => root.render(<I18nProvider initialLocale="en"><Cards /></I18nProvider>));
  await act(async () => host.querySelector<HTMLButtonElement>('#edit')!.click());
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Project name"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'New');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    [...document.querySelectorAll<HTMLElement>('[role=radio]')].find(el => el.textContent?.includes('Team shared'))!.click();
  });
  await act(async () => document.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
  workspace = 'b';
  await act(async () => host.querySelector<HTMLButtonElement>('#toggle')!.click());
  expect(writes).toEqual([
    { path: '/api/design/projects/p1', member: 'member-a', body: { workspaceId: 'a', title: 'New' } },
    { path: '/api/design/projects/p1/visibility', member: 'member-a', body: { workspaceId: 'a', visibility: 'team' } },
    { path: '/api/design/projects/p1/visibility', member: 'member-b', body: { workspaceId: 'b', visibility: 'private' } },
  ]);
});

async function remix() {
  const open = vi.fn();
  await act(async () => root.render(<I18nProvider initialLocale="en">
    <HomeDesignCards active items={[template]} onOpenProject={open} />
  </I18nProvider>));
  await act(async () => host.querySelector<HTMLButtonElement>('.om-home-design-open')!.click());
  await act(async () => host.querySelector<HTMLButtonElement>('#remix')!.click());
  return open;
}

it('remixes the web template in the selected workspace and opens the returned project', async () => {
  workspace = 'b';
  const open = await remix();
  expect(writes).toEqual([{
    path: '/api/design/workspaces/b/projects', member: 'member-b',
    body: { templateId: 'saas-landing', requestId: expect.any(String) },
  }]);
  expect(open).toHaveBeenCalledWith('new-project', template);
});

it('keeps the preview open and reports failure instead of falling back to the first workspace', async () => {
  workspace = 'missing';
  const open = await remix();
  expect(writes).toEqual([]);
  expect(open).not.toHaveBeenCalled();
  expect(host.querySelector('#remix')).toBeTruthy();
  expect(document.body.textContent).toContain('Could not create project');
});

it('cancels creation if the workspace switches during the session lookup', async () => {
  const pending = createDesignFromTemplate(template);
  clearPrivateSwrCache();
  await expect(pending).rejects.toThrow('Check your active workspace');
  expect(writes).toEqual([]);
});

it('keeps the original edit client and template request in local mode', async () => {
  setCachedCloudDisklessMode(false);
  expect(await designEditClient()).toBe(designClient);
  await expect(createDesignFromTemplate(template)).rejects.toMatchObject({ status: 410 });
  expect(writes).toEqual([{
    path: '/motion-api/design/projects', member: null,
    body: { scenario: 'prototype', templateId: 'saas-landing', requestId: expect.any(String) },
  }]);
});
