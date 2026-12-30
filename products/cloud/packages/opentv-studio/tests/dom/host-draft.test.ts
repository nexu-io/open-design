import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectActionsProvider } from '../../web/src/components/chrome/ProjectActions';
import { HomeView } from '../../web/src/components/home/HomeView';
import { homeDraftKey, initializeStore, useAppStore } from '../../web/src/store/useAppStore';
import { useHostDraft } from '../../web/src/utils/hostDraft';
import { resetStudioEmbedCache } from '../../web/src/utils/studioEmbed';

vi.mock('../../web/src/components/home/HomeSeedanceBanner', () => ({ HomeSeedanceBanner: () => null }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
  sessionStorage.clear();
  resetStudioEmbedCache();
});

it.each([true, false])('reports saved Home text to the Studio shell (embedded=%s)', embedded => {
  history.replaceState(null, '', embedded ? '/opentv-app/?embed=studio' : '/opentv-app/');
  resetStudioEmbedCache();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('self', {});
  const post = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
  const drafts = () => post.mock.calls.map(([message]) => message).filter(message => message?.type === 'opentv:draft');
  const account = { mode: 'opendesign' as const, signedIn: true, connectorInstalled: false, userId: 'ada', checkedAt: '' };
  const app = initializeStore({ get: key => key === homeDraftKey(account) ? 'Work in progress' : null, set() {} });
  useAppStore.setState({ accountStatus: account });
  const root = createRoot(document.createElement('div'));
  try {
    const view = createElement(ProjectActionsProvider, { children: createElement(HomeView) });
    act(() => root.render(createElement(MemoryRouter, {}, view)));
  } finally {
    act(() => root.unmount());
    app.dispose();
  }
  const reported = drafts();
  // The page reports once while open and once on closing; saved text is then found in storage.
  expect(reported).toEqual(embedded ? [true, false].map(unsent => ({ type: 'opentv:draft', source: 'home', unsent })) : []);
});

it('keeps reporting unsent content when text is added to a selected video', () => {
  history.replaceState(null, '', '/opentv-app/?embed=studio');
  resetStudioEmbedCache();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('self', {});
  const post = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
  const last = () => post.mock.calls.map(([message]) => message).filter(message => message?.type === 'opentv:draft').at(-1)?.unsent;
  function Adapt({ text }: { text: boolean }) {
    useHostDraft('adapt', true, text);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(Adapt, { text: false })));
  act(() => root.render(createElement(Adapt, { text: true })));
  expect(last()).toBe(true);
  act(() => root.unmount());
  expect(last()).toBe(true);
});
