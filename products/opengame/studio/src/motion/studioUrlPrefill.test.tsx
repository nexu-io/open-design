// @vitest-environment happy-dom
import { act, createRef, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AssetDraft } from './AssetComposer';
import { CreativeWorkspace } from './CreativeWorkspace';
import { mediaEditorDestination, studioDraftKey } from './creativeStudios';
import { useStudioDraftBoundary } from './useStudioDraftBoundary';
import { setPrivateSwrIdentity } from './swrCache';
import { armGuestStudioAutoSubmit, clearGuestStudioAutoSubmit, clearPersistedStudioDraft, hasPendingGuestStudioAutoSubmit, readPersistedStudioDrafts, savePersistedStudioDraft } from './authRecoveryStore';
import { readStudioUrlPrefill, applyStudioUrlPrefill, initialStudioMobileView } from './studioUrlPrefill';
import type { StudioCreation } from './CreativeWorkspace';

vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text, locale: 'en' }) }));
vi.mock('./useMediaCatalog', () => ({ useMediaCatalog: () => ({ catalog: undefined, failed: false, retry: vi.fn() }) }));
vi.mock('../utils/cloudFeatures', () => ({ useCloudFeatureEnabled: () => false }));

const submit = vi.fn();
let lastStudioProp: StudioCreation | undefined;
vi.mock('./AssetsPage', () => ({
  AssetsPage: ({ studio }: { studio?: StudioCreation }) => {
    lastStudioProp = studio;
    // Match the child passive effect that resumes a guest submission after sign-in.
    useEffect(() => {
      if (studio?.draftKey && hasPendingGuestStudioAutoSubmit(studio.draftKey)) {
        clearGuestStudioAutoSubmit(studio.draftKey);
        submit(studio.initialDraft);
      }
    }, [studio]);
    return <div data-testid="assets-page" data-prompt={studio?.initialDraft?.prompt ?? ''} />;
  },
}));

let host: HTMLDivElement;
let root: Root;
let originalUrl: string;
let originalState: unknown;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  submit.mockClear();
  lastStudioProp = undefined;
  originalUrl = window.location.href;
  originalState = window.history.state;
  clearPersistedStudioDraft('cinema/text-to-video');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearGuestStudioAutoSubmit();
  clearPersistedStudioDraft('design/text-to-image');
  setPrivateSwrIdentity(null);
  window.history.replaceState(originalState, '', originalUrl);
  clearPersistedStudioDraft('cinema/text-to-video');
  vi.restoreAllMocks();
});

it('parses prompt, ratio/aspect, and duration according to modality while skipping remix links', () => {
  expect(readStudioUrlPrefill(new URLSearchParams('ratio=9:16&duration=10s&prompt=Neon%20dragon'), 'video')).toEqual({
    prompt: 'Neon dragon',
    shotPreferences: { aspect: '9:16', duration: 10 },
  });
  expect(readStudioUrlPrefill(new URLSearchParams('aspect=3:4&duration=10s&prompt=Glass%20vase'), 'image')).toEqual({
    prompt: 'Glass vase',
    shotPreferences: { aspect: '3:4' },
  });
  expect(readStudioUrlPrefill(new URLSearchParams('prompt=Narration&ratio=16:9&duration=5s'), 'audio')).toEqual({
    prompt: 'Narration',
  });
  expect(readStudioUrlPrefill(new URLSearchParams('remix=sd26-hfl-532&prompt=Ignored'), 'video')).toBeNull();
  expect(readStudioUrlPrefill(new URLSearchParams('prompt=%20%20&ratio=invalid&duration=0s'), 'video')).toBeNull();
});

it('merges URL prefills cleanly over stale drafts and preserves prompt on ratio-only overrides', () => {
  const stale: AssetDraft = {
    modality: 'video',
    prompt: 'Old prompt',
    parameters: { ratio: '16:9', duration: 5 },
    references: [{ reference: { assetId: 'A', versionId: 'A-v1' }, name: 'A' }],
    source: { hubId: 'seedance-2-6', templateId: 'sd26-hfl-532' },
  };
  expect(applyStudioUrlPrefill('video', stale, { prompt: 'New prompt', shotPreferences: { aspect: '9:16', duration: 10 } }, 'opendesign:doubao-seedance-2-6-261215')).toEqual({
    modality: 'video',
    prompt: 'New prompt',
    preferredModel: undefined,
    model: 'opendesign:doubao-seedance-2-6-261215',
    shotPreferences: { aspect: '9:16', duration: 10 },
    parameters: undefined,
    references: [],
    source: undefined,
  });
  expect(applyStudioUrlPrefill('video', stale, { shotPreferences: { aspect: '4:3', duration: 8 } })).toEqual({
    modality: 'video',
    prompt: 'Old prompt',
    preferredModel: undefined,
    model: undefined,
    shotPreferences: { aspect: '4:3', duration: 8 },
    parameters: undefined,
    references: stale.references,
    source: stale.source,
  });
});

it('consumes prefill once, keeps route and history state, and retires the draft on account switch', async () => {
  const basePath = '/cinema/text-to-video?tab=community&hub=seedance-2-6&model=opendesign%3Adoubao-seedance-2-6-261215';
  window.history.replaceState({ idx: 4 }, '', `${basePath}&ratio=9%3A16&duration=10s&prompt=A%20neon%20dragon#keep`);
  const destination = mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215');
  const key = studioDraftKey(destination, null);
  let drafts: ReturnType<typeof useStudioDraftBoundary>['studioDrafts'];
  function Studio() {
    const { studioDrafts, studioVisit: visit } = useStudioDraftBoundary();
    drafts = studioDrafts;
    if (visit === 0 && !drafts.current.has(key)) {
      drafts.current.set(key, {
        modality: 'video',
        prompt: 'Stale draft',
        parameters: { ratio: '16:9', duration: 5 },
        references: [],
        source: { hubId: 'seedance-2-6', templateId: 'sd26-hfl-532' },
      });
    }
    return (
      <CreativeWorkspace
        active
        visit={visit}
        destination={destination}
        studioTab="community"
        communityHub="seedance-2-6"
        skill={null}
        hasProject={false}
        drafts={drafts}
        onNavigate={vi.fn()}
        onOpenStudio={vi.fn()}
        onCollection={vi.fn()}
        onExplore={vi.fn()}
      />
    );
  }
  await act(async () => root.render(<Studio />));

  expect(lastStudioProp?.initialDraft).toMatchObject({
    modality: 'video',
    prompt: 'A neon dragon',
    model: 'opendesign:doubao-seedance-2-6-261215',
    shotPreferences: { aspect: '9:16', duration: 10 },
    parameters: undefined,
    references: [],
    source: undefined,
  });
  expect(window.location.pathname + window.location.search + window.location.hash).toBe(`${basePath}#keep`);
  expect(window.history.state).toEqual({ idx: 4 });
  expect(drafts!.current.get(key)?.prompt).toBe('A neon dragon');
  await act(async () => { setPrivateSwrIdentity({ userId: 'first', workspaceId: 'one' }); });
  expect(readPersistedStudioDrafts()[key]).toBeDefined();
  await act(async () => { setPrivateSwrIdentity({ userId: 'second', workspaceId: 'two' }); });
  expect(readPersistedStudioDrafts()[key]).toBeUndefined();
  expect(drafts!.current.has(key)).toBe(false);
  expect(lastStudioProp?.initialDraft?.prompt).not.toBe('A neon dragon');
  await act(async () => { setPrivateSwrIdentity(null); });
});

it('does not consume URL prefill params when inactive or when remix is present', async () => {
  const remixUrl = '/cinema/text-to-video?tab=community&hub=seedance-2-6&remix=sd26-hfl-532&prompt=Ignored';
  window.history.replaceState({ idx: 1 }, '', remixUrl);
  const drafts = createRef<Map<string, AssetDraft>>();
  drafts.current = new Map();
  const destination = mediaEditorDestination('text-to-video');

  await act(async () => root.render(
    <CreativeWorkspace
      active
      visit={1}
      destination={destination}
      studioTab="community"
      communityHub="seedance-2-6"
      skill={null}
      hasProject={false}
      drafts={drafts}
      onNavigate={vi.fn()}
      onOpenStudio={vi.fn()}
      onCollection={vi.fn()}
      onExplore={vi.fn()}
    />,
  ));
  expect(lastStudioProp?.initialDraft).toBeUndefined();
  expect(window.location.pathname + window.location.search).toBe(remixUrl);
});

it.each(['', 'prompt=new-B', 'ratio=9:16', 'remix=sd26-hfl-532'])('resumes only an unchanged guest intent on return with %s', async query => {
  const destination = mediaEditorDestination('text-to-image');
  const key = studioDraftKey(destination, null);
  savePersistedStudioDraft(key, { modality: 'image', prompt: 'intent-A', references: [] });
  armGuestStudioAutoSubmit(key);
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'one' });
  window.history.replaceState(null, '', '/studio/create/text-to-image?' + query);
  await act(async () => root.render(
    <CreativeWorkspace active visit={1} destination={destination} skill={null} hasProject={false}
      drafts={{ current: new Map() }} onNavigate={vi.fn()} onOpenStudio={vi.fn()} onCollection={vi.fn()} onExplore={vi.fn()} />,
  ));
  expect(submit).toHaveBeenCalledTimes(query ? 0 : 1);
  if (!query) expect(submit).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'intent-A' }));
  if (query.startsWith('prompt')) expect(lastStudioProp?.initialDraft?.prompt).toBe('new-B');
  expect(hasPendingGuestStudioAutoSubmit(key)).toBe(false);
});

it.each(['switch', 'logout', 'same-account return'])('retires unclaimed intent while unmounted on %s', async transition => {
  const destination = mediaEditorDestination('text-to-video');
  const key = studioDraftKey(destination, null);
  function Panel() {
    const { studioVisit, studioDrafts } = useStudioDraftBoundary();
    return <CreativeWorkspace active visit={studioVisit} destination={destination} skill={null} hasProject={false}
      drafts={studioDrafts} onNavigate={vi.fn()} onOpenStudio={vi.fn()} onCollection={vi.fn()} onExplore={vi.fn()} />;
  }
  setPrivateSwrIdentity({ userId: 'A', workspaceId: 'one' });
  await act(async () => root.render(<Panel />));
  lastStudioProp!.remember({ modality: 'video', prompt: 'private A', references: [] });
  armGuestStudioAutoSubmit(key);
  expect(hasPendingGuestStudioAutoSubmit(key)).toBe(true);
  await act(async () => root.render(null));
  if (transition === 'logout') setPrivateSwrIdentity(null);
  else if (transition === 'switch') setPrivateSwrIdentity({ userId: 'B', workspaceId: 'two' });
  else setPrivateSwrIdentity({ userId: 'A', workspaceId: 'one' });
  expect(readPersistedStudioDrafts()[key]).toBeUndefined();
  expect(hasPendingGuestStudioAutoSubmit(key)).toBe(false);
  await act(async () => root.render(<Panel />));
  expect(lastStudioProp?.initialDraft?.prompt).not.toBe('private A');
  expect(submit).not.toHaveBeenCalled();
});

it.each(['guide', 'library', 'community'])('honors an explicit %s tab over a previous prompt', tab => {
  const draft: AssetDraft = { modality: 'video', prompt: 'previous', references: [] };
  history.replaceState(null, '', '?tab=' + tab);
  expect(initialStudioMobileView(tab, draft)).toBe('library');
  history.replaceState(null, '', '?tab=' + tab + '&prompt=new');
  expect(initialStudioMobileView(tab, { ...draft, prompt: 'new' })).toBe('create');
});

it.each(['unmount', 'pagehide', '/settings/general', '/motion', '/studios/game', '/assets'])(
  'retires authorization on %s when identity arrived after mount',
  async departure => {
    function Frame({ path }: { path: string }) {
      useStudioDraftBoundary(path);
      return null;
    }
    const key = 'cinema/text-to-video';
    const path = '/' + key;
    setPrivateSwrIdentity(null);
    savePersistedStudioDraft(key, { modality: 'video', prompt: 'guest', model: 'video-a', references: [] });
    armGuestStudioAutoSubmit(key);
    const registrations = vi.spyOn(window, 'addEventListener');
    await act(async () => root.render(<Frame path={path} />));
    const pageHide = registrations.mock.calls.find(([name]) => name === 'pagehide')?.[1];
    if (typeof pageHide !== 'function') throw new Error('Missing pagehide listener');
    pageHide.call(window, new Event('pagehide'));
    expect(hasPendingGuestStudioAutoSubmit(key)).toBe(true);
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'one' });
    expect(hasPendingGuestStudioAutoSubmit(key)).toBe(true);
    if (departure === 'pagehide') pageHide.call(window, new Event('pagehide'));
    else await act(async () => root.render(departure === 'unmount' ? null : <Frame path={departure} />));
    expect(hasPendingGuestStudioAutoSubmit(key)).toBe(false);
    expect(readPersistedStudioDrafts()[key]?.prompt).toBe('guest');
  },
);

it('prefills CreativeWorkspace initialDraft once from URL params and cleans the URL without losing route or history state', async () => {
  const basePath = '/cinema/text-to-video?tab=community&hub=seedance-2-6&model=opendesign%3Adoubao-seedance-2-6-261215';
  window.history.replaceState({ idx: 4 }, '', `${basePath}&ratio=9%3A16&duration=10s&prompt=A%20neon%20dragon#keep`);
  const destination = mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215');
  const key = studioDraftKey(destination, null);
  const drafts = createRef<Map<string, AssetDraft>>();
  drafts.current = new Map<string, AssetDraft>([
    [key, {
      modality: 'video',
      prompt: 'Stale draft',
      parameters: { ratio: '16:9', duration: 5 },
      references: [],
      source: { hubId: 'seedance-2-6', templateId: 'sd26-hfl-532' },
    }],
  ]);

  await act(async () => root.render(
    <CreativeWorkspace
      active
      visit={1}
      destination={destination}
      studioTab="community"
      communityHub="seedance-2-6"
      skill={null}
      hasProject={false}
      drafts={drafts}
      onNavigate={vi.fn()}
      onOpenStudio={vi.fn()}
      onCollection={vi.fn()}
      onExplore={vi.fn()}
    />,
  ));

  expect(lastStudioProp?.initialDraft).toMatchObject({
    modality: 'video',
    prompt: 'A neon dragon',
    model: 'opendesign:doubao-seedance-2-6-261215',
    shotPreferences: { aspect: '9:16', duration: 10 },
    parameters: undefined,
    references: [],
    source: undefined,
  });
  expect(window.location.pathname + window.location.search + window.location.hash).toBe(`${basePath}#keep`);
  expect(window.history.state).toEqual({ idx: 4 });
  expect(drafts.current.get(key)?.prompt).toBe('A neon dragon');
});
