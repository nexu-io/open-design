import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../../shared/public-base.ts';
import { ProjectActionsProvider } from '../../web/src/components/chrome/ProjectActions';
import { HomeView } from '../../web/src/components/home/HomeView';
import { initializeStore, useAppStore } from '../../web/src/store/useAppStore';
import { projectDocument } from '../../web/src/api/cloudCanvas';
import { resetStudioEmbedCache } from '../../web/src/utils/studioEmbed';

vi.mock('../../web/src/components/home/HomeSeedanceBanner', () => ({ HomeSeedanceBanner: () => null }));

it.each(['', '/studio'])('opens all recent projects in the parent TV library under "%s"', prefix => {
  const originalUrl = location.href;
  history.replaceState(null, '', prefix + '/opentv-app/?embed=studio');
  if (prefix) {
    document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
      origin: location.origin, pagePrefix: prefix, apiPrefix: prefix, authPrefix: prefix, assetPrefix: prefix,
    }));
  }
  resetPublicBaseCache();
  resetStudioEmbedCache();
  const app = initializeStore({ get: () => null, set() {} });
  const container = document.createElement('div');
  const root = createRoot(container);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    const view = createElement(ProjectActionsProvider, { children: createElement(HomeView) });
    act(() => root.render(createElement(MemoryRouter, {}, view)));
    const link = container.querySelector('.otv-projects-heading a');
    expect(link?.getAttribute('target')).toBe('_parent');
    expect(link?.getAttribute('href')).toBe(prefix + '/assets?tab=tv&view=projects');
    const project = (id: string, creationSource?: 'home' | 'tv') => projectDocument({
      id, creationSource, name: id, kind: 'custom', createdAt: '2026-12-01T00:00:00Z',
    });
    act(() => useAppStore.setState({
      projects: [project('from-home', 'home'), project('bound-one'), project('bound-two'), project('drama', 'tv'), project('legacy-tv')],
      homeCanvasProjectIds: new Set(['bound-one', 'bound-two', 'drama']),
    }));
    expect([...container.querySelectorAll('.otv-recent-project')].map(card => card.getAttribute('title')))
      .toEqual(['drama', 'legacy-tv']);
    expect(useAppStore.getState().projects).toHaveLength(5);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    app.dispose();
    history.replaceState(null, '', originalUrl);
    document.querySelector('meta[name="od-public-base"]')?.remove();
    resetPublicBaseCache();
    resetStudioEmbedCache();
  }
});
