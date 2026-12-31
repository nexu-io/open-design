import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { workspaceHistoryIndex, workspaceSelectedAgentMode, writeWorkspaceHistory } from '../utils/workspaceHistory';
import type { WorkspacePage } from './workspacePageRouting';

export interface StudioRoutingConvergenceFixture {
  container: HTMLDivElement;
  fetcher: ReturnType<typeof vi.fn<(input: string, init?: RequestInit) => Promise<Response>>>;
  page: () => WorkspacePage;
  button: (label: string) => HTMLButtonElement;
  mount: (count?: number) => Promise<void>;
  click: (label: string) => Promise<void>;
  waitForMount: (query: () => unknown, message: string) => Promise<void>;
  openNewTaskFromSidebar: () => Promise<void>;
  chooseSidebarResult: (query: string, group: string, label: string) => Promise<void>;
}

export function registerStudioRoutingConvergenceCases(getFixture: () => StudioRoutingConvergenceFixture) {
  it('unifies Motion Studio, Design Studio, and Game Studio entries onto canonical /studios/* routes in OpenDesign Cloud mode', async () => {
    const { container, fetcher, page, button, mount, click, openNewTaskFromSidebar, chooseSidebarResult } = getFixture();
    setCachedCloudDisklessMode(true);
    setCloudFeatureOverridesForTest({
      designStudio: true,
      opendesignCloud: true,
      gameStudio: true,
      opentvCloud: true,
    });
    const baseFetcher = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, location.origin);
      if (
        pathname.endsWith('/design/templates')
        || pathname.endsWith('/design/design-systems')
        || pathname.endsWith('/design/projects')
      ) {
        return Response.json([]);
      }
      return baseFetcher(input, init);
    });
    try {
      history.replaceState(null, '', '/agent');
      await mount();
      await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-home [data-starter="design"]')!.click());
      expect(location.pathname + location.search).toBe('/studios/design');
      expect(workspaceSelectedAgentMode()).toBe('design');
      expect(page().designScene).toBe('prototype');

      await openNewTaskFromSidebar();
      expect(location.pathname + location.search).toBe('/agent');
      await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-home [data-starter="prototype"]')!.click());
      expect(location.pathname + location.search).toBe('/studios/design');
      expect(workspaceSelectedAgentMode()).toBe('design');

      await openNewTaskFromSidebar();
      await click('Design Studio');
      expect(location.pathname + location.search).toBe('/studios/design');
      expect(workspaceSelectedAgentMode()).toBe('design');

      await openNewTaskFromSidebar();
      await click('Motion Studio');
      expect(location.pathname + location.search).toBe('/studios/motion');
      expect(workspaceSelectedAgentMode()).toBe('motion');
      expect(container.querySelector('.om-sa-stream[data-mode="motion"]')).not.toBeNull();

      await act(async () => {
        const origin = location.href;
        const index = workspaceHistoryIndex()!;
        writeWorkspaceHistory(new URL('/assets/asset-motion-1', location.origin), false, {
          page: { href: origin, index },
          settings: null,
          selectedAgentMode: null,
        });
      });
      expect(location.pathname).toBe('/assets/asset-motion-1');
      const backToMotionBtn = button('Back to Motion Studio');
      expect(backToMotionBtn).toBeTruthy();
      await act(async () => { backToMotionBtn.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(location.pathname + location.search).toBe('/studios/motion');

      await openNewTaskFromSidebar();
      await chooseSidebarResult('Design Studio', 'Studios', 'Design Studio');
      expect(location.pathname + location.search).toBe('/studios/design');
      expect(workspaceSelectedAgentMode()).toBe('design');

      await act(async () => {
        const origin = location.href;
        const index = workspaceHistoryIndex()!;
        writeWorkspaceHistory(new URL('/assets/asset-design-1', location.origin), false, {
          page: { href: origin, index },
          settings: null,
          selectedAgentMode: null,
        });
      });
      expect(location.pathname).toBe('/assets/asset-design-1');
      const backBtn = button('Back to Design Studio');
      expect(backBtn).toBeTruthy();
      await act(async () => { backBtn.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(location.pathname + location.search).toBe('/studios/design');
    } finally {
      setCloudFeatureOverridesForTest(null);
      setCachedCloudDisklessMode(null);
    }
  });

  it('opens template preview overlay on /studios/motion?template=<slug> and returns to /studios/motion on close', async () => {
    const { container, mount, click } = getFixture();
    history.replaceState(null, '', '/studios/motion?template=product-promo');
    await mount();
    expect(container.querySelector('.om-sa-stream[data-mode="motion"]')).not.toBeNull();
    const detail = document.querySelector<HTMLElement>('[role="dialog"] [data-template-preview]');
    expect(detail).not.toBeNull();
    await click('Close template preview');
    expect(document.querySelector('[role="dialog"] [data-template-preview]')).toBeNull();
    expect(location.pathname + location.search).toBe('/studios/motion');
    expect(container.querySelector('.om-sa-stream[data-mode="motion"]')).not.toBeNull();
  });

  it('falls back cleanly when opendesignCloud is disabled across cloud and local search entries', async () => {
    const { mount, chooseSidebarResult } = getFixture();
    setCachedCloudDisklessMode(true);
    setCloudFeatureOverridesForTest({
      designStudio: true,
      opendesignCloud: false,
      gameStudio: true,
    });
    try {
      history.replaceState(null, '', '/agent');
      await mount();
      await chooseSidebarResult('Design Studio', 'Studios', 'Design Studio');
      expect(location.pathname + location.search).toBe('/agent?mode=design&scene=prototype');
      expect(workspaceSelectedAgentMode()).toBe('design');

      setCachedCloudDisklessMode(false);
      history.replaceState(null, '', '/agent');
      await mount(1);
      await chooseSidebarResult('Open Design Studio', 'Quick actions', 'Open Design Studio');
      expect(location.pathname + location.search).toBe('/agent?mode=design&scene=prototype');
      expect(workspaceSelectedAgentMode()).toBe('design');
    } finally {
      setCloudFeatureOverridesForTest(null);
      setCachedCloudDisklessMode(null);
    }
  });

  it('routes ModelHub Game Remix and Build to /studios/game in same-document mode with template and model seeds intact', async () => {
    const { container, fetcher, mount, waitForMount } = getFixture();
    setCloudFeatureOverridesForTest({ gameStudio: true });
    const baseFetcher = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, location.origin);
      if (pathname.endsWith('/settings/agents')) {
        return Response.json({
          default: { agent: 'claude', model: 'default', reasoning: 'default' },
          agents: [
            {
              id: 'claude',
              label: 'Claude Code',
              installed: true,
              auth: 'authenticated',
              models: [{ id: 'claude-fable-5-2', label: 'Claude Fable 5.2', default: false }],
            },
          ],
        });
      }
      return baseFetcher(input, init);
    });
    try {
      history.replaceState(null, '', '/model-hub/fable-5-2');
      await mount();
      const remixBtn = () => container.querySelector<HTMLButtonElement>('.om-fable-game-tile-remix');
      await waitForMount(remixBtn, 'Fable tile remix button');
      const remixedTileTitle = remixBtn()!.closest('.om-fable-game-tile')?.querySelector('strong')?.textContent?.trim();
      expect(remixedTileTitle).toBeTruthy();
      await act(async () => remixBtn()!.click());
      expect(location.pathname + location.search).toBe('/studios/game');
      expect(workspaceSelectedAgentMode()).toBe('game');
      await waitForMount(() => container.querySelector('.om-sa-composer-editor'), 'Game Studio composer');
      expect(container.querySelector('.om-sa-composer-editor')?.textContent).toContain(remixedTileTitle!);
      expect(container.querySelector('.om-sa-game-remix-chip')?.textContent).toContain(remixedTileTitle!);

      history.replaceState(null, '', '/model-hub/fable-5-2');
      await mount(1);
      const buildBtn = () => [...container.querySelectorAll<HTMLButtonElement>('.om-fable-hero-actions button')]
        .find(btn => /Fable 5\.2/i.test(btn.textContent ?? ''));
      await waitForMount(buildBtn, 'Fable hero build button');
      await act(async () => buildBtn()!.click());
      expect(location.pathname + location.search).toBe('/studios/game');
      expect(workspaceSelectedAgentMode()).toBe('game');
      await waitForMount(
        () => container.textContent?.includes('Claude Fable 5.2'),
        'Fable 5.2 model selection applied in Game Studio',
      );
    } finally {
      setCloudFeatureOverridesForTest(null);
    }
  });

  it('preserves ModelHub Game Remix seed in-document on /agent?mode=game when standalone Game Shell is active', async () => {
    const { container, mount, waitForMount } = getFixture();
    setCloudFeatureOverridesForTest({ gameStudio: true });
    const gameShellMeta = document.createElement('meta');
    gameShellMeta.setAttribute('data-game-shell', '1');
    document.head.append(gameShellMeta);
    try {
      history.replaceState(null, '', '/model-hub/fable-5-2');
      await mount();
      const remixBtn = () => container.querySelector<HTMLButtonElement>('.om-fable-game-tile-remix');
      await waitForMount(remixBtn, 'Fable tile remix button (standalone shell)');
      const remixedTileTitle = remixBtn()!.closest('.om-fable-game-tile')?.querySelector('strong')?.textContent?.trim();
      expect(remixedTileTitle).toBeTruthy();
      await act(async () => remixBtn()!.click());
      expect(location.pathname + location.search).toBe('/agent?mode=game');
      expect(workspaceSelectedAgentMode()).toBe('game');
      await waitForMount(() => container.querySelector('.om-sa-composer-editor'), 'Game Agent composer (standalone shell)');
      expect(container.querySelector('.om-sa-stream')?.getAttribute('data-mode')).toBe('game');
      expect(container.querySelector('.om-sa-game-remix-chip')?.textContent).toContain(remixedTileTitle!);
      expect(container.querySelector('.om-sa-composer-editor')?.textContent).toContain(remixedTileTitle!);
    } finally {
      gameShellMeta.remove();
      setCloudFeatureOverridesForTest(null);
    }
  });

  it('falls back to the image generator without selectedAgentMode when clicking CreationHome design cards with designStudio disabled', async () => {
    const { container, mount } = getFixture();
    setCachedCloudDisklessMode(true);
    setCloudFeatureOverridesForTest({ designStudio: false, opendesignCloud: true, gameStudio: true });
    try {
      for (const starter of ['design', 'prototype'] as const) {
        history.replaceState(null, '', '/agent');
        await mount(starter === 'design' ? 0 : 1);
        await act(async () => container.querySelector<HTMLButtonElement>(`.om-sa-home [data-starter="${starter}"]`)!.click());
        expect(location.pathname).toBe('/create/text-to-image');
        expect(workspaceSelectedAgentMode()).toBeNull();
      }
    } finally {
      setCloudFeatureOverridesForTest(null);
      setCachedCloudDisklessMode(null);
    }
  });
}
