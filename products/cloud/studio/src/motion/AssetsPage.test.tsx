// @vitest-environment happy-dom
import { registerFrameUploadCases } from './assetFrameUploadTestCases';
import { Activity, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { beginPrivateOwnerVerification, refreshPrivateSwrAfterSignIn, setPrivateSwrIdentity } from './swrCache';
import { SkillsPage } from './SkillsPage';
import { findTechniqueStudio } from '../../../shared/studio-catalog';
import { useStudioDraftBoundary } from './useStudioDraftBoundary';
import { AssetPicker } from './AssetBrowser';
import { AssetsPage, preloadAssetsPageSubsurfaces } from './AssetsPage';
import type { AssetDraft } from './AssetComposer';
import { assetRequest, uploadLibraryAsset } from './assetClient';
import { AssetUploadError } from './assetUploadError';
import type { LibraryAsset } from '../../../shared/asset-library';
import type { GameCard } from '../../../shared/game-contract';
import { fixture, deferred, prepareGalleryVideos, hoverCard } from './assetPageFixtures';
import { gameApi } from './game/gameCatalogRuntime';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { workspaceSelectedAgentMode } from '../utils/workspaceHistory';
import { clearPersistedStudioDraft, readPersistedStudioDrafts, savePersistedStudioDraft } from './authRecoveryStore';

vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string, values?: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match)), formatDate: () => 'Nov 15' }) }));
vi.mock('./ResizablePane', () => ({ ResizablePane: ({ className, children }: { className?: string; children: ReactNode }) => <div className={className}>{children}</div> }));
let lastComposerOnCreated: ((job: import('../../../shared/gateway').GenerationJob) => void) | undefined;
let lastComposerOnClose: (() => void) | undefined;
let lastShowCurrentJob: boolean | undefined;
let lastComposerLayout: 'sidebar' | 'dock' | undefined;
let lastComposerOnUploadReference: ((role?: 'first_frame' | 'last_frame') => void) | undefined;
let lastComposerOnUploadFiles: ((files: File[], source?: 'drop' | 'paste', target?: { mode: 'frames'; supportsEndFrame: boolean }) => void) | undefined;
let lastComposerUploadingReferences: boolean | undefined;
let lastComposerDockCollapsed: boolean | undefined;
let lastComposerCanCollapseDock: boolean | undefined;
let lastComposerOnDockCollapsedChange: ((collapsed: boolean) => void) | undefined;
vi.mock('./AssetComposer', () => ({ AssetComposer: ({ draft, composerLayout, onReference, onUploadReference, onUploadFiles, uploadingReferences, onCreated, onClose, showCurrentJob, dockCollapsed, canCollapseDock, onDockCollapsedChange }: { draft: AssetDraft; composerLayout?: 'sidebar' | 'dock'; onReference: () => void; onUploadReference?: typeof lastComposerOnUploadReference; onUploadFiles?: (files: File[], source?: 'drop' | 'paste', target?: { mode: 'frames'; supportsEndFrame: boolean }) => void; uploadingReferences?: boolean; onCreated: (job: import('../../../shared/gateway').GenerationJob) => void; onClose: () => void; showCurrentJob?: boolean; dockCollapsed?: boolean; canCollapseDock?: boolean; onDockCollapsedChange?: (collapsed: boolean) => void }) => { lastComposerOnCreated = onCreated; lastComposerOnClose = onClose; lastShowCurrentJob = showCurrentJob; lastComposerLayout = composerLayout; lastComposerOnUploadReference = onUploadReference; lastComposerOnUploadFiles = onUploadFiles; lastComposerUploadingReferences = uploadingReferences; lastComposerDockCollapsed = dockCollapsed; lastComposerCanCollapseDock = canCollapseDock; lastComposerOnDockCollapsedChange = onDockCollapsedChange; return <><input aria-label="Creation draft" data-prompt={draft.prompt} data-reference-count={draft.references.length} data-dock-collapsed={dockCollapsed ? 'true' : 'false'} /><button onClick={() => onReference()}>References</button></>; } }));
vi.mock('./AssetTaskHistory', () => ({ AssetTaskMenu: () => null }));
vi.mock('./assetClient', () => ({ assetRequest: vi.fn(), uploadLibraryAsset: vi.fn() }));
let accountState = 'signed-in';
vi.mock('./videoLastFrame', () => ({ captureVideoLastFrame: vi.fn(async () => new File(['jpg'], 'clip-last-frame.jpg', { type: 'image/jpeg' })) }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: async (path: string) => path === 'settings/account' || path === 'account/summary' ? { state: accountState } : { conversations: [] } }));
vi.mock('./game/gameCatalogRuntime', async importOriginal => {
  const actual = await importOriginal<typeof import('./game/gameCatalogRuntime')>();
  return { ...actual, gameApi: { ...actual.gameApi, catalog: vi.fn(async () => ({ games: [] })) } };
});

function game(id: string, changes: Partial<GameCard> = {}): GameCard {
  return { id, title: `Game ${id}`, description: '', genre: 'shooter', style: null, setting: null, multiplayer: false, maxPlayers: 1, status: 'published', cover: null, playUrl: `/api/games/${id}/play/index.html`,
    plays: 0, likes: 0, dislikes: 0, reaction: 0, favorite: false, source: 'mine', remixOf: null, controls: '', createdAt: '2026-11-20T00:00:00.000Z', updatedAt: '2026-11-20T00:00:00.000Z', ...changes };
}

let root: Root, container: HTMLDivElement, records: Map<string, LibraryAsset>;
let pendingWrite: ReturnType<typeof deferred<void>> | undefined;
let pendingRead: ReturnType<typeof deferred<{ asset: LibraryAsset }>> | undefined;
let pendingList: ReturnType<typeof deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>> | undefined;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => preloadAssetsPageSubsurfaces());
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks(); pendingWrite = undefined; pendingRead = undefined; pendingList = undefined;
  accountState = 'signed-in';
  records = new Map(['A', 'B'].map(id => [id, fixture(id)]));
  vi.mocked(assetRequest).mockImplementation(async args => {
    if (args.action === 'jobs') return { jobs: [] };
    if (args.action === 'list') {
      if (pendingList) { const current = pendingList; pendingList = undefined; return current.promise; }
      const assets = [...records.values()].filter(asset => Boolean(asset.trashedAt) === Boolean(args.trash)
        && (!args.modality || asset.modality === args.modality)
        && asset.name.toLowerCase().includes(String(args.query ?? '').toLowerCase()));
      return { assets: structuredClone(assets), total: assets.length, nextOffset: null };
    }
    if (args.action === 'get') {
      if (pendingRead) { const current = pendingRead; pendingRead = undefined; return current.promise; }
      return { asset: structuredClone(records.get(String(args.assetId))!) };
    }
    if (args.action === 'update') {
      if (pendingWrite) { const current = pendingWrite; pendingWrite = undefined; await current.promise; }
      const asset = structuredClone(records.get(String(args.assetId))!);
      const changes = args.changes as { trashed?: boolean };
      if (changes.trashed) asset.trashedAt = 10;
      if (changes.trashed === false) delete asset.trashedAt;
      asset.updatedAt++;
      records.set(asset.id, asset);
      return { asset: structuredClone(asset) };
    }
    throw new Error(`Unexpected action ${args.action}`);
  });
  vi.mocked(gameApi.catalog).mockResolvedValue({ games: [] });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function flush() { await act(async () => { await vi.advanceTimersByTimeAsync(0); }); }
async function render(active = true) { await act(async () => root.render(<AssetsPage active={active} />)); await flush(); }
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === text || node.getAttribute('aria-label') === text)!;
async function click(text: string) { await act(async () => button(text).click()); await flush(); }
async function openCreator() {
  await act(async () => container.querySelector<HTMLButtonElement>('.om-asset-card-menu-btn')!.click()); await flush();
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(node => node.textContent?.includes('Create from asset'))!.click()); await flush();
}
const previewName = () => container.querySelector('.om-asset-workspace-header strong')?.textContent;
const updates = () => vi.mocked(assetRequest).mock.calls.map(([args]) => args).filter(args => args.action === 'update');

async function uploadBatch(count: number) {
  const input = container.querySelector<HTMLInputElement>('input[type=file][multiple]')!;
  const files = Array.from({ length: count }, (_, i) => new File(['data'], `file-${i}.png`));
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true }))); await flush();
}

it('skips the owner lookup for an empty library file', async () => {
  setCachedCloudDisklessMode(true);
  try {
    await render();
    const capture = vi.spyOn(await import('./chatOwner'), 'captureChatSubmission');
    const input = container.querySelector<HTMLInputElement>('input[type=file][multiple]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([], 'empty.png')] });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    await flush();
    expect(capture).not.toHaveBeenCalled();
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it('offers sign-in on an empty local library while keeping upload available and removing the header AI Create button', async () => {
  accountState = 'signed-out';
  records.clear();
  await render();
  expect(container.querySelector('.om-assets-guest-empty button')?.textContent).toBe('Sign in with OpenDesign');
  expect(button('Upload').disabled).toBe(false); expect(button('AI Create')).toBeUndefined();
  await click('Trash');
  expect(container.textContent).toContain('Trash is empty');
  await click('All');
});

it('shows existing local assets to a signed-out user', async () => {
  accountState = 'signed-out';
  await render();
  expect(container.querySelector('.om-assets-guest-empty')).toBeNull();
  await click('Picture A');
  expect(previewName()).toBe('Picture A');
});

it('clears a refused library and restores its rows after the account changes', async () => {
  let authorized = true;
  const request = vi.mocked(assetRequest).getMockImplementation()!;
  vi.mocked(assetRequest).mockImplementation(async args => {
    if (!authorized && args.action === 'list') throw Object.assign(new Error('Sign in required'), { status: 401 });
    return request(args);
  });
  await render();
  expect(button('Picture A')).toBeDefined();
  const accountChanged = async () => {
    await act(async () => { window.dispatchEvent(new Event('motion:account-changed')); });
    await flush();
  };
  authorized = false;
  await accountChanged();
  expect(button('Picture A')).toBeUndefined();
  expect(container.querySelector('.om-assets-guest-empty h2')?.textContent).toBe('Sign in to access your asset library');
  authorized = true;
  await accountChanged();
  expect(container.querySelector('.om-assets-guest-empty')).toBeNull();
  expect(button('Picture A')).toBeDefined();
});

it('summarizes four failures and one success once and displays the successful asset in the library', async () => {
  await render();
  vi.mocked(uploadLibraryAsset).mockRejectedValue(new AssetUploadError('rejected', 'size'))
    .mockImplementationOnce(async () => { const asset = fixture('uploaded'); records.set(asset.id, asset); return asset; });
  await uploadBatch(5);
  const notices = document.querySelectorAll('[role=alert], [role=status]');
  expect(notices).toHaveLength(1);
  expect(notices[0].textContent).toBe('Uploaded 1, not uploaded 4. Known issue: files exceed the size limit. Compress or replace those files.');
  expect(container.querySelector('[aria-label="Picture uploaded"]')).not.toBeNull();
  expect(vi.mocked(uploadLibraryAsset)).toHaveBeenCalledTimes(5);
  expect([...notices[0].querySelectorAll('button')].map(b => b.getAttribute('aria-label'))).toEqual(['Dismiss error']);
  await act(async () => vi.advanceTimersByTimeAsync(2999));
  expect(document.querySelector('[role=alert]')).not.toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(161));
  expect(document.querySelector('[role=alert]')).toBeNull();
  expect(container.querySelector('[aria-label="Picture uploaded"]')).not.toBeNull();
});
it('combines only observed causes and keeps unknown results out of the failure count', async () => {
  await render();
  vi.mocked(uploadLibraryAsset).mockRejectedValueOnce(new AssetUploadError('rejected', 'unreadable'))
    .mockRejectedValueOnce(new AssetUploadError('rejected', 'unsupported'))
    .mockRejectedValueOnce(new AssetUploadError('unknown'));
  await uploadBatch(3);
  const text = document.querySelector('[role=alert]')?.textContent;
  expect(text).toBe('Uploaded 0, not uploaded 2, awaiting confirmation 1. Known issues: unreadable files and unsupported formats. Re-export, convert or replace those files. Supported image formats: PNG, JPG/JPEG, WebP, GIF and AVIF. Check the asset library before uploading unconfirmed files again.');
  expect(text).not.toContain('oversized');
  expect(vi.mocked(uploadLibraryAsset)).toHaveBeenCalledTimes(3);
});
it('refreshes the library after an unconfirmed response without resubmitting or inventing success', async () => {
  await render();
  vi.mocked(uploadLibraryAsset).mockImplementationOnce(async () => { records.set('uncertain', fixture('uncertain')); throw new AssetUploadError('unknown'); });
  await uploadBatch(1);
  expect(document.querySelector('[role=alert]')?.textContent).toBe('Uploaded 0, awaiting confirmation 1. Check the asset library before uploading unconfirmed files again.');
  expect(container.querySelector('[aria-label="Picture uncertain"]')).not.toBeNull();
  expect(vi.mocked(uploadLibraryAsset)).toHaveBeenCalledOnce();
});

it('shows supported image formats for a refused new version and preserves the original', async () => {
  await render(); await click('Picture A');
  vi.mocked(uploadLibraryAsset).mockRejectedValueOnce(new AssetUploadError('rejected', 'unsupported'));
  const input = [...container.querySelectorAll<HTMLInputElement>('input[type=file][accept="image/*"]:not([multiple])')].at(-1)!;
  // No filename or MIME hint: the selected image supplies the upload context.
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['unsupported'], 'replacement')] });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true }))); await flush();
  expect(vi.mocked(uploadLibraryAsset)).toHaveBeenCalledWith(expect.any(File), { assetId: 'A', parentVersionId: 'A-v1' });
  expect(document.querySelector('[role=alert]')?.textContent).toContain('Supported image formats: PNG, JPG/JPEG, WebP, GIF and AVIF.');
  expect(records.get('A')!.versions).toHaveLength(1);
  expect(previewName()).toBe('Picture A');
});
it('shows one short success summary and no notice for an empty selection', async () => {
  await render(); vi.mocked(uploadLibraryAsset).mockResolvedValue(fixture('uploaded'));
  await uploadBatch(0); expect(document.querySelector('[role=status]')).toBeNull();
  await uploadBatch(2); expect(document.querySelector('[role=status]')?.textContent).toBe('Uploaded 2.');
  await act(async () => vi.advanceTimersByTimeAsync(3160));
  expect(document.querySelector('[role=status]')).toBeNull();
});
it('reports a definite rejection with no invented cause', async () => {
  await render(); vi.mocked(uploadLibraryAsset).mockRejectedValue(new AssetUploadError('rejected'));
  await uploadBatch(2);
  expect(document.querySelector('[role=alert]')?.textContent).toBe('Uploaded 0, not uploaded 2.');
});

it('switches between the narrow gallery and creator without remounting the draft or losing gallery state', async () => {
  await render(); await openCreator();
  const draft = container.querySelector<HTMLInputElement>('[aria-label="Creation draft"]')!; draft.value = 'Keep this draft';
  const gallery = container.querySelector<HTMLElement>('.om-assets-main')!; gallery.scrollTop = 240;
  const listCount = vi.mocked(assetRequest).mock.calls.filter(([args]) => args.action === 'list').length;
  const switcher = container.querySelector('.om-assets-view-switch')!;
  await act(async () => switcher.querySelectorAll('button')[0].click());
  expect(container.querySelector('.om-assets-page')?.getAttribute('data-mobile-view')).toBe('library');
  await act(async () => switcher.querySelectorAll('button')[1].click());
  expect(container.querySelector('.om-assets-page')?.getAttribute('data-mobile-view')).toBe('create');
  expect(container.querySelector('[aria-label="Creation draft"]')).toBe(draft);
  expect(draft.value).toBe('Keep this draft');
  expect(gallery.scrollTop).toBe(240);
  expect(vi.mocked(assetRequest).mock.calls.filter(([args]) => args.action === 'list')).toHaveLength(listCount);
});

it('keeps the existing combined filters and ordering when using the gallery toolbar and returning from preview', async () => {
  await render();
  const choose = async (menu: string, label: string) => {
    await click(menu);
    const option = [...document.querySelectorAll<HTMLElement>('[role=menuitemradio]')].find(node => node.textContent === label)!;
    expect(option).toBeDefined();
    await act(async () => option.click()); await flush();
  };
  const latestList = () => vi.mocked(assetRequest).mock.calls.map(([args]) => args).filter(args => args.action === 'list').at(-1);
  await click('Images');
  await choose('Source', 'Local upload');
  await choose('Sort', 'Name');
  const input = container.querySelector<HTMLInputElement>('input[type=search]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Picture'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(180); }); await flush();
  expect(latestList()).toMatchObject({ modality: 'image', source: 'upload', sort: 'name', query: 'Picture', trash: false });
  await click('Picture A'); await click('All assets');
  expect(button('Images').getAttribute('aria-current')).toBe('page');
  expect(button('Source').textContent).toBe('Local upload');
  await click('Sort'); expect([...document.querySelectorAll<HTMLElement>('[role=menuitemradio][aria-checked=true]')].some(node => node.textContent === 'Name')).toBe(true); await click('Sort');
  expect(container.querySelector<HTMLInputElement>('input[type=search]')?.value).toBe('Picture');
  await click('Clear filters');
  expect(latestList()).toMatchObject({ modality: 'image', sort: 'name', query: '', trash: false });
  expect(latestList()).not.toHaveProperty('source');
  await click('Trash');
  expect(latestList()).toMatchObject({ sort: 'name', trash: true });
  expect(latestList()).not.toHaveProperty('modality');
  await click('All');
  expect(latestList()).toMatchObject({ sort: 'name', trash: false });
  expect(latestList()).not.toHaveProperty('modality');
});

it.each(['All', 'Images'])('searches uploaded filenames and replaces old results in the %s tab', async tab => {
  const prefix = 'OPEND-5852-M07-R3-5ffa17a7';
  records.clear();
  for (let i = 1; i <= 22; i++) {
    const asset = fixture(String(i));
    asset.modality = i <= 13 ? 'image' : 'audio';
    asset.name = asset.versions[0].filename = i <= 13 ? `${prefix}-${i}.png` : `track-${i}.wav`;
    records.set(asset.id, asset);
  }
  await render();
  if (tab === 'Images') await click(tab);
  const results = container.querySelector('.om-asset-results')!;
  const visibleNames = () => [...results.querySelectorAll('button.om-asset-open')].map(node => node.getAttribute('aria-label'));
  const initialCount = tab === 'Images' ? 13 : 22;
  expect(visibleNames()).toHaveLength(initialCount);
  expect(results.textContent).toContain(`${initialCount} assets`);

  const input = container.querySelector<HTMLInputElement>('[aria-label="Search library assets"]')!;
  const typeQuery = async (query: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const listCalls = () => vi.mocked(assetRequest).mock.calls.map(([args]) => args).filter(args => args.action === 'list');

  // Typing a zero-match query hides the old 22/13 items and count immediately behind skeletons before the request resolves.
  const pendingZero = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>();
  pendingList = pendingZero;
  const callsBeforeZero = listCalls().length;
  await typeQuery(`${prefix}-absent`);
  expect(results.getAttribute('aria-busy')).toBe('true');
  expect(visibleNames()).toEqual([]);
  expect(results.textContent).not.toContain(`${initialCount} assets`);
  expect(results.querySelectorAll('.om-asset-loading-card')).toHaveLength(6);
  // Still debounced for ordinary typing until 180ms passes.
  expect(listCalls()).toHaveLength(callsBeforeZero);

  await act(async () => vi.advanceTimersByTimeAsync(180));
  expect(listCalls()).toHaveLength(callsBeforeZero + 1);
  expect(visibleNames()).toEqual([]);
  expect(results.querySelectorAll('.om-asset-loading-card')).toHaveLength(6);

  await act(async () => pendingZero.resolve({ assets: [], total: 0, nextOffset: null }));
  expect(results.getAttribute('aria-busy')).toBe('false');
  expect(results.textContent).toContain('No matching assets');
  expect(visibleNames()).toEqual([]);

  await click('Clear filters');
  expect(visibleNames()).toHaveLength(initialCount);

  const filename = `${prefix}-2.png`;
  // A browser-restored value can reach Enter or blur without a React change event.
  const callsBeforeExact = listCalls().length;
  await act(async () => {
    input.focus();
    input.value = filename;
    if (tab === 'Images') input.blur();
    else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  if (tab === 'All') {
    // Enter submits immediately without waiting 180ms.
    expect(listCalls()).toHaveLength(callsBeforeExact + 1);
    expect(listCalls().at(-1)?.query).toBe(filename);
    await flush();
  } else {
    await act(async () => vi.advanceTimersByTimeAsync(180));
    await flush();
  }
  expect(visibleNames()).toEqual([filename]);
  expect(results.querySelector('img')?.getAttribute('src')).toContain('/assets/2/versions/2-v1/');
  expect(results.textContent).toContain('1 assets');

  await typeQuery('zzm07nohitsvprq8129');
  await act(async () => vi.advanceTimersByTimeAsync(180));
  await flush();
  expect(results.getAttribute('aria-busy')).toBe('false');
  expect(results.textContent).toContain('No matching assets');
  expect(visibleNames()).toEqual([]);

  await click('Clear filters');
  expect(visibleNames()).toHaveLength(initialCount);
});

it('submits search immediately on non-composing Enter, retries same-query and failed searches, and syncs default picker search', async () => {
  const prefix = 'OPEND-6588-exact';
  records.clear();
  for (let i = 1; i <= 22; i++) {
    const asset = fixture(String(i));
    asset.name = asset.versions[0].filename = `${prefix}-${i}.png`;
    records.set(asset.id, asset);
  }
  await render();
  const results = container.querySelector('.om-asset-results')!;
  const visibleNames = () => [...results.querySelectorAll('button.om-asset-open')].map(node => node.getAttribute('aria-label'));
  const listCalls = () => vi.mocked(assetRequest).mock.calls.map(([args]) => args).filter(args => args.action === 'list');
  expect(visibleNames()).toHaveLength(22);

  const input = container.querySelector<HTMLInputElement>('[aria-label="Search library assets"]')!;
  const filename = `${prefix}-7.png`;
  const callsBeforeType = listCalls().length;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, filename);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // Composing Enter must not bypass debounce.
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
  });
  expect(listCalls()).toHaveLength(callsBeforeType);
  expect(visibleNames()).toEqual([]);
  expect(results.querySelectorAll('.om-asset-loading-card')).toHaveLength(6);

  // Non-composing Enter submits immediately without waiting 180ms, and a follow-up blur must not cancel it.
  const inflightEnter = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>();
  pendingList = inflightEnter;
  await act(async () => {
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(listCalls()).toHaveLength(callsBeforeType + 1);
  expect(listCalls().at(-1)?.query).toBe(filename);
  expect(document.activeElement).toBe(input);
  await act(async () => input.blur());
  expect(document.activeElement).not.toBe(input);
  await act(async () => inflightEnter.resolve({ assets: [records.get('7')!], total: 1, nextOffset: null }));
  await flush();
  expect(visibleNames()).toEqual([filename]);
  expect(results.textContent).toContain('1 assets');

  // Pressing Enter on the same query forces a fresh request immediately, and a failed same-query retry clears old results.
  const callsBeforeSameRetry = listCalls().length;
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(listCalls()).toHaveLength(callsBeforeSameRetry + 1);
  await flush();
  expect(visibleNames()).toEqual([filename]);

  const sameQueryFailure = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>();
  pendingList = sameQueryFailure;
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await act(async () => sameQueryFailure.reject(new Error('timeout')));
  await flush();
  expect(results.textContent).toContain('Could not load assets');
  expect(visibleNames()).toEqual([]);

  const sameQueryRecovery = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>();
  pendingList = sameQueryRecovery;
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  // While retrying after a same-query error, stale cards must NOT reappear before the new response resolves.
  expect(visibleNames()).toEqual([]);
  expect(results.textContent).not.toContain('1 assets');
  expect(results.querySelectorAll('.om-asset-loading-card')).toHaveLength(6);
  await act(async () => sameQueryRecovery.resolve({ assets: [], total: 0, nextOffset: null }));
  await flush();
  expect(results.textContent).toContain('No matching assets');
  expect(visibleNames()).toEqual([]);

  // A failed search never exposes old assets/counts, and Enter recovers immediately without waiting 180ms.
  await click('Clear filters');
  expect(visibleNames()).toHaveLength(22);
  const failedSearch = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>();
  pendingList = failedSearch;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, `${prefix}-missing`);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await act(async () => failedSearch.reject(new Error('network down')));
  await flush();
  expect(results.textContent).toContain('Could not load assets');
  expect(visibleNames()).toEqual([]);
  expect(results.textContent).not.toContain('22 assets');

  const retryPending = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>();
  pendingList = retryPending;
  const callsBeforeErrorRetry = listCalls().length;
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(listCalls()).toHaveLength(callsBeforeErrorRetry + 1);
  expect(results.querySelectorAll('.om-asset-loading-card')).toHaveLength(6);
  expect(visibleNames()).toEqual([]);
  expect(results.textContent).not.toContain('22 assets');
  await act(async () => retryPending.resolve({ assets: [], total: 0, nextOffset: null }));
  await flush();
  expect(results.textContent).toContain('No matching assets');
  expect(visibleNames()).toEqual([]);

  // Default AssetBrowserContent search input inside AssetPicker also supports Enter immediate search and blur sync.
  await click('Clear filters'); await openCreator();
  await click('References');
  const dialog = document.querySelector('[role=dialog]')!; const pickerInput = dialog.querySelector<HTMLInputElement>('input[aria-label="Search assets"]')!;
  const callsBeforePickerEnter = listCalls().length;
  await act(async () => {
    pickerInput.focus();
    pickerInput.value = filename;
    pickerInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(listCalls()).toHaveLength(callsBeforePickerEnter + 1);
  expect(listCalls().at(-1)?.query).toBe(filename);
  await flush();
  expect([...dialog.querySelectorAll('button.om-asset-open')].map(node => node.getAttribute('aria-label'))).toEqual([filename]);

  const blurFilename = `${prefix}-9.png`;
  await act(async () => {
    pickerInput.focus();
    pickerInput.value = blurFilename;
    pickerInput.blur();
  });
  await act(async () => vi.advanceTimersByTimeAsync(180));
  await flush();
  expect([...dialog.querySelectorAll('button.om-asset-open')].map(node => node.getAttribute('aria-label'))).toEqual([blurFilename]);
});

it('hides unrelated generation placeholders during library search so zero-match and error states remain visible', async () => {
  await render();
  await openCreator();
  const runningJob: import('../../../shared/gateway').GenerationJob = {
    id: 'job-search-guard',
    modality: 'image',
    prompt: 'Neon city',
    state: 'running',
    model: {
      id: 'opendesign:gpt-image-2',
      provider: 'opendesign',
      modelId: 'gpt-image-2',
      label: 'GPT Image 2',
      modality: 'image',
      source: 'live',
      mode: 'text-to-image',
    },
    parameters: {},
    requestHash: 'hash-search-guard',
    phase: 'running',
    assets: [],
    createdAt: 100,
    updatedAt: 100,
  };
  await act(async () => { lastComposerOnCreated?.(runningJob); });
  await flush();
  const results = container.querySelector('.om-asset-results')!;
  expect(results.querySelector('.om-placeholder-stage')).not.toBeNull();
  expect(lastShowCurrentJob).toBe(false);

  const input = container.querySelector<HTMLInputElement>('[aria-label="Search library assets"]')!;
  // A whitespace-only query trims to empty on the backend, so gallery placeholders stay visible.
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '   ');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await flush();
  expect(results.querySelector('.om-placeholder-stage')).not.toBeNull();
  expect(lastShowCurrentJob).toBe(false);

  // Even when a search matches the running job prompt, hiding the gallery placeholder keeps current job progress visible in the composer.
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Neon');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await flush();
  expect(results.querySelector('.om-placeholder-stage')).toBeNull();
  expect(lastShowCurrentJob).toBe(true);

  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'zz-no-match-99.png');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await flush();
  expect(results.querySelector('.om-placeholder-stage')).toBeNull();
  expect(lastShowCurrentJob).toBe(true);
  expect(results.textContent).toContain('No matching assets');

  const failure = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>();
  pendingList = failure;
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await act(async () => failure.reject(new Error('offline')));
  await flush();
  expect(results.textContent).toContain('Could not load assets');
  expect(button('Retry')).toBeDefined();
});

it('preserves the selected model filter in MediaGenerationHistory while a search request is loading alongside a running job', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const modelA: import('../../../shared/gateway').Model = {
    id: 'opendesign:model-alpha',
    provider: 'opendesign',
    modelId: 'model-alpha',
    label: 'Model Alpha',
    modality: 'image',
    source: 'live',
    mode: 'text-to-image',
  };
  const modelB: import('../../../shared/gateway').Model = {
    id: 'opendesign:model-beta',
    provider: 'opendesign',
    modelId: 'model-beta',
    label: 'Model Beta',
    modality: 'image',
    source: 'live',
    mode: 'text-to-image',
  };
  const alphaAsset: LibraryAsset = {
    ...fixture('alpha-1'),
    name: 'Alpha Poster.png',
    versions: [{ ...fixture('alpha-1').versions[0], source: 'generated', model: modelA.id, width: 1024, height: 1024 }],
  };
  records.clear();
  records.set(alphaAsset.id, alphaAsset);
  const studio = {
    destination: mediaEditorDestination('text-to-image'),
    catalog: {
      catalog: { models: [modelA, modelB], status: { routes: {}, providers: [], agents: [], capabilities: [] } },
      failed: false,
      retry: vi.fn(),
    },
    remember: vi.fn(),
    chooseModel: vi.fn(),
  };

  await act(async () => root.render(<AssetsPage active studio={studio} />));
  await flush();
  const runningBetaJob: import('../../../shared/gateway').GenerationJob = {
    id: 'job-beta-running',
    modality: 'image',
    prompt: 'Alpha preview',
    state: 'running',
    model: modelB,
    parameters: {},
    requestHash: 'hash-beta',
    phase: 'running',
    assets: [],
    createdAt: 200,
    updatedAt: 200,
  };
  await act(async () => { lastComposerOnCreated?.(runningBetaJob); });
  await flush();

  // Select Model Alpha in the Filter popover.
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Filter"]')!.click());
  const alphaPill = [...document.querySelectorAll<HTMLButtonElement>('.om-gen-filter-popover .om-option-pill')]
    .find(btn => btn.textContent?.trim() === 'Model Alpha')!;
  await act(async () => alphaPill.click());
  expect(container.querySelector('.om-gen-filter-badge')?.textContent).toBe('1');

  // Start a slow search: while data is undefined during loading, Model Alpha filter must stay selected.
  const pendingSearch = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>();
  pendingList = pendingSearch;
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Search assets"]')!.click());
  const searchInput = container.querySelector<HTMLInputElement>('input[type=search]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput, 'Alpha');
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(180));
  expect(container.querySelector('.om-gen-filter-badge')?.textContent).toBe('1');

  await act(async () => pendingSearch.resolve({ assets: [alphaAsset], total: 1, nextOffset: null }));
  await flush();
  expect(container.querySelector('.om-gen-filter-badge')?.textContent).toBe('1');
  expect(container.querySelectorAll('.om-gen-card')).toHaveLength(1);
});

it('opens an audio asset as a new version without adding an image reference', async () => {
  const audio = fixture('audio');
  audio.name = 'Narration';
  audio.modality = 'audio';
  Object.assign(audio.versions[0], { filename: 'narration.wav', mimeType: 'audio/wav' });
  records.set(audio.id, audio);
  await render(); await click('Narration'); await click('Edit as new version');
  expect(container.querySelector('[aria-label="Creation draft"]')?.getAttribute('data-reference-count')).toBe('0');
});

it('extracts a gallery video cover from the current immutable version using the editor frame timing', async () => {
  const asset = fixture('video');
  asset.modality = 'video';
  Object.assign(asset.versions[0], { filename: 'clip.mov', mimeType: 'video/quicktime', duration: 24 });
  records = new Map([[asset.id, asset]]);
  const createElement = document.createElement.bind(document), videos: HTMLVideoElement[] = [];
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
    const element = createElement(tag, options);
    if (tag === 'video') {
      videos.push(element as HTMLVideoElement);
      Object.defineProperties(element, { duration: { value: 24 }, videoWidth: { value: 640 }, videoHeight: { value: 360 } });
    }
    return element;
  }) as typeof document.createElement);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,AAAA');

  await render();
  expect(videos).toHaveLength(1);
  expect(videos[0].getAttribute('src')).toBe('/motion-api/assets/video/versions/video-v1/file?frame=1');
  await act(async () => videos[0].dispatchEvent(new Event('loadedmetadata')));
  expect(videos[0].currentTime).toBe(2);
  await act(async () => videos[0].dispatchEvent(new Event('seeked')));
  expect(drawImage).toHaveBeenCalledWith(videos[0], 0, 0);
  expect(container.querySelector('.om-asset-preview img')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
  expect(container.querySelector('.om-asset-preview')?.textContent).toContain('00:24');
  expect(videos[0].getAttribute('src')).toBe('');
});

const hoverVideo = () => container.querySelector<HTMLVideoElement>('.om-asset-hover-video');

it('plays one silent gallery hover preview over the retained poster and preserves click-to-open', async () => {
  const { play, pause } = prepareGalleryVideos(records);
  await render();
  expect(hoverVideo()).toBeNull();
  expect(play).not.toHaveBeenCalled();
  const poster = button('Picture A').querySelector('[data-thumbnail-loading]');
  await hoverCard(button('Picture A'));
  const first = hoverVideo()!;
  expect(first.src).toContain('/motion-api/assets/A/versions/A-v1/file');
  expect(first.muted).toBe(true);
  expect(first.loop).toBe(true);
  expect(first.hasAttribute('playsinline')).toBe(true);
  expect(first.controls).toBe(false);
  expect(first.style.visibility).toBe('hidden');
  await act(async () => first.dispatchEvent(new Event('playing')));
  expect(first.style.visibility).toBe('visible');
  expect(button('Picture A').querySelector('[data-thumbnail-loading]')).toBe(poster);
  await hoverCard(button('Picture B'));
  expect(container.querySelectorAll('.om-asset-hover-video')).toHaveLength(1);
  expect(first.getAttribute('src')).toBeNull();
  expect(pause.mock.instances).toContain(first);
  const second = hoverVideo()!;
  await act(async () => button('Picture B').dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })));
  expect(hoverVideo()).toBeNull();
  expect(second.getAttribute('src')).toBeNull();
  await hoverCard(button('Picture A'));
  const clicked = hoverVideo()!;
  await click('Picture A');
  expect(previewName()).toBe('Picture A');
  expect(clicked.getAttribute('src')).toBeNull();
  expect(hoverVideo()).toBeNull();
  expect(container.querySelector('video[controls]')?.getAttribute('src')).toContain('/A/versions/A-v1/file');
  await hoverCard(button('Picture B'));
  expect(hoverVideo()).toBeNull();
});

it('releases gallery hover media on scrolling, backgrounding and leaving the Assets surface', async () => {
  prepareGalleryVideos(records);
  await render();
  await hoverCard(button('Picture A'));
  const scrolling = hoverVideo()!;
  await act(async () => container.querySelector('.om-assets-main')!.dispatchEvent(new Event('scroll')));
  expect(hoverVideo()).toBeNull();
  expect(scrolling.getAttribute('src')).toBeNull();
  await hoverCard(button('Picture A'));
  const backgrounded = hoverVideo()!;
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(hoverVideo()).toBeNull();
  expect(backgrounded.getAttribute('src')).toBeNull();
  await hoverCard(button('Picture A'));
  expect(hoverVideo()).toBeNull();
  hidden.mockReturnValue(false);
  await hoverCard(button('Picture A'));
  const inactive = hoverVideo()!;
  await render(false);
  expect(hoverVideo()).toBeNull();
  expect(inactive.getAttribute('src')).toBeNull();
  await render(true);
  expect(hoverVideo()).toBeNull();
});

it('keeps gallery posters on touch, reduced motion and failed hover playback', async () => {
  const { play } = prepareGalleryVideos(records);
  await render();
  await hoverCard(button('Picture A'), 'touch');
  expect(hoverVideo()).toBeNull();
  const preference = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
  await hoverCard(button('Picture A'));
  expect(hoverVideo()).toBeNull();
  preference.mockRestore();
  play.mockRejectedValueOnce(new Error('Playback unavailable'));
  await hoverCard(button('Picture A'));
  expect(hoverVideo()?.getAttribute('src')).toBeNull();
  expect(hoverVideo()?.style.visibility).toBe('hidden');
  expect(button('Picture A').querySelector('[data-thumbnail-loading]')).not.toBeNull();
  await hoverCard(button('Picture B'));
  const failed = hoverVideo()!;
  await act(async () => failed.dispatchEvent(new Event('playing')));
  await act(async () => failed.dispatchEvent(new Event('error')));
  expect(failed.getAttribute('src')).toBeNull();
  expect(failed.style.visibility).toBe('hidden');
  await hoverCard(button('Picture A'));
  const stalled = hoverVideo()!;
  await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  expect(stalled.getAttribute('src')).toBeNull();
  expect(stalled.style.visibility).toBe('hidden');
});

it('shows the complete card title on hover only while it overflows, including after resizing', async () => {
  const observers: ResizeObserverStub[] = [];
  class ResizeObserverStub {
    targets = new Set<Element>();
    constructor(public callback: ResizeObserverCallback) { observers.push(this); }
    observe(target: Element) { this.targets.add(target); }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  const name = 'A complete asset filename that needs more room.mp4';
  records.get('A')!.name = name;
  await render();
  const title = container.querySelector<HTMLElement>('.om-asset-tile-caption strong')!;
  let width = 400;
  Object.defineProperties(title, { clientWidth: { get: () => width }, scrollWidth: { get: () => 300 } });
  const observer = observers.find(item => item.targets.has(title))!;
  const resize = () => observer.callback([], observer as unknown as ResizeObserver);
  const hover = async () => {
    await act(async () => {
      title.parentElement!.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false, composed: true }));
      title.parentElement!.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, composed: true }));
      title.parentElement!.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, composed: true }));
      await vi.advanceTimersByTimeAsync(250);
    });
  };
  await act(async () => resize()); await hover();
  expect(document.querySelector('[role=tooltip]')).toBeNull();
  await act(async () => { width = 120; resize(); }); await hover();
  expect(document.querySelector('[role=tooltip]')?.textContent).toBe(name);
  await act(async () => { width = 400; resize(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(document.querySelector('[role=tooltip]')).toBeNull();
  expect(title.hasAttribute('aria-describedby')).toBe(false);
});

it('removes only the selected asset, exits its preview and restores the exact asset with Undo', async () => {
  await render(); await click('Picture A'); await click('Move to trash');
  expect(previewName()).toBeUndefined();
  expect(container.querySelector('[aria-label="Picture A"]')).toBeNull();
  expect(container.querySelector('[aria-label="Picture B"]')).not.toBeNull();
  expect(container.textContent).toContain('1 assets');
  expect(document.querySelector('[role=status]')?.textContent).toContain('Asset removed');
  expect(updates()).toEqual([{ action: 'update', assetId: 'A', changes: { trashed: true } }]);
  await click('Picture B'); await click('Undo');
  expect(previewName()).toBe('Picture B');
  expect(records.get('A')?.trashedAt).toBeUndefined();
  expect(records.get('B')?.trashedAt).toBeUndefined();
  expect(container.querySelector('[aria-label="Picture A"]')).not.toBeNull();
  expect(container.textContent).toContain('2 assets');
  expect(updates()[1]).toEqual({ action: 'update', assetId: 'A', changes: { trashed: false } });
});

it('does not change a later selection when a pending trash write finishes and blocks duplicate writes', async () => {
  await render(); await click('Picture A');
  const write = deferred<void>(); pendingWrite = write;
  await click('Move to trash'); await click('Move to trash');
  expect(updates()).toHaveLength(1);
  await click('Picture B');
  expect(button('Move to trash').disabled).toBe(false);
  await act(async () => write.resolve()); await flush();
  expect(previewName()).toBe('Picture B');
  expect(container.querySelector('[aria-label="Picture A"]')).toBeNull();
  expect(records.get('B')?.trashedAt).toBeUndefined();
});

it('keeps the selected asset on failure and allows a failed Undo to be retried once', async () => {
  await render(); await click('Picture A');
  const failure = deferred<void>(); pendingWrite = failure;
  await click('Move to trash');
  await act(async () => failure.reject(new Error('Failed to fetch'))); await flush();
  expect(previewName()).toBe('Picture A'); expect(records.get('A')?.trashedAt).toBeUndefined();
  expect(document.querySelector('[role=alert]')?.textContent).toContain('Connection lost');
  await click('Move to trash');
  const restore = deferred<void>(); pendingWrite = restore;
  await click('Undo'); await click('Undo');
  expect(updates()).toHaveLength(3);
  await act(async () => restore.reject(new Error('Failed to fetch'))); await flush();
  expect(records.get('A')?.trashedAt).toBeDefined(); expect(button('Undo').disabled).toBe(false);
  await click('Undo'); expect(updates()).toHaveLength(4); expect(records.get('A')?.trashedAt).toBeUndefined();
});

it('ignores stale detail and filmstrip reads after a successful trash operation', async () => {
  await render(); await click('Picture A'); await render(false);
  const read = deferred<{ asset: LibraryAsset }>(); pendingRead = read;
  const list = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>(); pendingList = list;
  await render(); await click('Move to trash');
  await act(async () => { read.resolve({ asset: fixture('A') }); list.resolve({ assets: [fixture('A'), fixture('B')], total: 2, nextOffset: null }); }); await flush();
  expect(previewName()).toBeUndefined();
  expect(container.querySelector('[aria-label="Picture A"]')).toBeNull();
  expect(container.querySelector('[aria-label="Picture B"]')).not.toBeNull();
  expect(container.textContent).toContain('1 assets');
});

it('reuses the loaded collection when entering and leaving preview, preserving filters and scroll', async () => {
  await render();
  const input = container.querySelector<HTMLInputElement>('input[type=search]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Picture'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(180); }); await flush();
  const lists = () => vi.mocked(assetRequest).mock.calls.filter(([args]) => args.action === 'list');
  const before = lists().length;
  container.querySelector<HTMLElement>('.om-assets-main')!.scrollTop = 240;
  await click('Picture A');
  expect(container.querySelector('.om-asset-loading-card')).toBeNull();
  expect(container.querySelector<HTMLInputElement>('input[type=search]')?.value).toBe('Picture');
  await click('Picture B'); await click('All assets');
  expect(container.querySelector('.om-asset-loading-card')).toBeNull();
  expect(container.querySelector<HTMLInputElement>('input[type=search]')?.value).toBe('Picture');
  expect(container.querySelector<HTMLElement>('.om-assets-main')?.scrollTop).toBe(240);
  expect(lists()).toHaveLength(before);
});

it('keeps the settled gallery visible while switching asset tabs', async () => {
  await render();
  expect(container.querySelector('.om-asset-loading-card')).toBeNull();
  const list = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>(); pendingList = list;
  await click('Images');
  expect(container.querySelector('.om-asset-loading-card')).toBeNull();
  expect(container.querySelector('[aria-label="Picture A"]')).not.toBeNull();
  expect(container.querySelector('.om-asset-results')?.getAttribute('aria-busy')).toBe('true');
  expect(container.querySelector('.om-asset-results')?.hasAttribute('inert')).toBe(true);
  await act(async () => list.resolve({ assets: [fixture('A')], total: 1, nextOffset: null })); await flush();
  expect(container.querySelector('.om-asset-loading-card')).toBeNull();
  expect(container.querySelector('[aria-label="Picture A"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Picture B"]')).toBeNull();
  expect(container.querySelector('.om-asset-results')?.getAttribute('aria-busy')).toBe('false');
  expect(container.querySelector('.om-asset-results')?.hasAttribute('inert')).toBe(false);
});

it('shows skeletons on the first load but retains the empty state on later tab loads', async () => {
  const initial = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>(); pendingList = initial;
  await render();
  expect(container.querySelectorAll('.om-asset-loading-card')).toHaveLength(6);
  expect(container.querySelector('.om-asset-welcome')).toBeNull();
  await act(async () => initial.resolve({ assets: [], total: 0, nextOffset: null })); await flush();
  const next = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>(); pendingList = next;
  await click('Videos');
  expect(container.querySelector('.om-asset-loading-card')).toBeNull();
  expect(container.querySelector('.om-asset-welcome')).not.toBeNull();
  await act(async () => next.resolve({ assets: [], total: 0, nextOffset: null })); await flush();
  expect(container.querySelector('.om-asset-results')?.getAttribute('aria-busy')).toBe('false');
});

it('ignores an older tab response after a newer tab finishes loading', async () => {
  await render();
  const older = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>(); pendingList = older;
  await click('Images');
  const newer = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>(); pendingList = newer;
  await click('Videos');
  expect(container.querySelector('.om-asset-loading-card')).toBeNull();
  await act(async () => newer.resolve({ assets: [], total: 0, nextOffset: null })); await flush();
  await act(async () => older.resolve({ assets: [fixture('A')], total: 1, nextOffset: null })); await flush();
  expect(container.querySelector('[aria-label="Picture A"]')).toBeNull();
  expect(container.querySelector('.om-asset-welcome')).not.toBeNull();
  expect(container.querySelector('.om-asset-results')?.getAttribute('aria-busy')).toBe('false');
});

it('replaces retained results with a usable retry on failure and recovers', async () => {
  await render();
  const failure = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>(); pendingList = failure;
  await click('Videos');
  await act(async () => failure.reject(new Error('offline'))); await flush();
  expect(container.textContent).toContain('Could not load assets');
  expect(container.querySelector('.om-asset-results')?.hasAttribute('inert')).toBe(false);
  expect(container.querySelector('.om-asset-results')?.getAttribute('aria-busy')).toBe('false');
  const retry = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>(); pendingList = retry;
  await click('Retry');
  expect(container.querySelector('.om-asset-loading-card')).toBeNull();
  expect(container.querySelector('.om-asset-results')?.getAttribute('aria-busy')).toBe('true');
  await act(async () => retry.resolve({ assets: [], total: 0, nextOffset: null })); await flush();
  expect(container.textContent).not.toContain('Could not load assets');
  expect(container.querySelector('.om-asset-welcome')).not.toBeNull();
  expect(container.querySelector('.om-asset-results')?.hasAttribute('inert')).toBe(false);
});

it('restores from Trash without switching the filmstrip into the active library', async () => {
  records.get('A')!.trashedAt = 10;
  await render(); await click('Trash'); await click('Picture A'); await click('Restore asset');
  expect(previewName()).toBeUndefined();
  expect(container.textContent).toContain('Trash is empty');
  expect(document.querySelector('[role=status]')?.textContent).toContain('Asset restored');
  await click('All');
  expect(container.querySelector('[aria-label="Picture A"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Picture B"]')).not.toBeNull();
});

it('keeps Undo accessible inside the reference modal and refreshes both asset browsers', async () => {
  await render(); await click('Picture A'); await click('Move to trash');
  await openCreator(); await click('References');
  expect(document.querySelector('[data-feedback-layer]')?.closest('[role=dialog]')).not.toBeNull();
  await click('Undo');
  expect(document.querySelector('[role=dialog] [aria-label="Picture A"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Picture A"]')).not.toBeNull();
  expect(container.querySelector('.om-assets-page')?.getAttribute('data-creating')).toBe('true');
});

it('hands the selected still version to the Cinema first-frame draft', async () => {
  const { findMediaStudio } = await import('../../../shared/studio-catalog');
  const { studioDestination } = await import('./creativeStudios');
  const asset = records.get('A')!;
  asset.versions.push({ ...asset.versions[0], id: 'A-v2' });
  asset.currentVersionId = 'A-v2';
  const useAsFirstFrame = vi.fn();
  const studio = { destination: studioDestination(findMediaStudio('design')!, 'text-to-image'),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() }, remember: vi.fn(), chooseModel: vi.fn(), useAsFirstFrame };
  await act(async () => root.render(<AssetsPage active studio={studio} />));
  await flush();
  await click('Picture A');
  const versions = container.querySelectorAll<HTMLButtonElement>('.om-asset-version-list button');
  await act(async () => versions[1].click());
  await click('Use as first frame');
  expect(useAsFirstFrame).toHaveBeenCalledWith({ reference: { assetId: 'A', versionId: 'A-v1' }, name: 'Picture A' });
  expect(vi.mocked(assetRequest).mock.calls.some(([args]) => args.action === 'generate')).toBe(false);
});

it('prepares a first-frame draft from a guide and an uploaded image without submitting it', async () => {
  const { findMediaStudio } = await import('../../../shared/studio-catalog');
  const { studioDestination } = await import('./creativeStudios');
  const remember = vi.fn();
  const studio = { destination: studioDestination(findMediaStudio('cinema')!, 'image-to-video'),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() }, remember, chooseModel: vi.fn() };
  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();
  expect(container.querySelector('.om-scene-guide.om-video-steps-stage')).toBeTruthy();
  expect(container.querySelectorAll('.om-video-step-card')).toHaveLength(3);
  await act(async () => container.querySelector<HTMLButtonElement>('.om-video-remix-bar')!.click());
  expect(remember.mock.lastCall?.[0].prompt).toMatch(/bullet-time/);
  const file = new File(['data'], 'still.png', { type: 'image/png' });
  const imported = fixture('new-still');
  vi.mocked(uploadLibraryAsset).mockResolvedValueOnce(imported);
  const input = container.querySelector<HTMLInputElement>('input[type=file][accept="image/*"]:not([multiple])')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true }))); await flush();
  expect(remember.mock.lastCall?.[0].references).toEqual([{ name: imported.name, reference: { assetId: imported.id, versionId: imported.currentVersionId } }]);
  const tab = container.querySelectorAll<HTMLButtonElement>('.om-assets-heading .om-choice-tabs button')[1];
  await act(async () => tab.click());
  expect(container.querySelector('.om-scene-guide')).toBeNull();
  expect(vi.mocked(assetRequest).mock.calls.some(([args]) => args.action === 'generate')).toBe(false);
});

it('opens a pinned older version and ignores an earlier route read when search changes selection', async () => {
  const asset = records.get('B')!;
  asset.versions.push({ ...asset.versions[0], id: 'B-v2', parentVersionId: 'B-v1' });
  asset.currentVersionId = 'B-v2';
  const onAssetRoute = vi.fn(), lateRead = deferred<{ asset: LibraryAsset }>();
  pendingRead = lateRead;
  const select = async (id: string, version: string) => {
    await act(async () => root.render(<AssetsPage active routeId={id} routeVersion={version} onAssetRoute={onAssetRoute} />));
    await flush();
  };
  await select('A', 'A-v1');
  await select('B', 'B-v1');
  await act(async () => lateRead.resolve({ asset: records.get('A')! }));
  expect(previewName()).toBe('Picture B');
  expect(container.querySelector('.om-asset-version[aria-pressed=true] strong')?.textContent).toBe('V1');
  await select('B', 'B-v2');
  expect(container.querySelector('.om-asset-version[aria-pressed=true] strong')?.textContent).toBe('V2Current');
  expect(onAssetRoute).not.toHaveBeenCalled();
  await select('B', 'missing');
  expect(onAssetRoute).toHaveBeenCalledWith(null, null);
  expect(document.querySelector('[role=alert]')?.textContent).toContain('Asset version unavailable');
});

it('opens Image Studio on its full-width Generations gallery with a floating dock and switches to examples via How it works', async () => {
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const studio = { destination: sceneDestination(studioScenes.find(scene => scene.id === 'text-to-image')!),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() }, remember: vi.fn(), chooseModel: vi.fn() };
  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();
  expect(container.querySelector('.om-image-dock-shell')).not.toBeNull();
  expect(container.querySelector('.om-creator-pane')).toBeNull();
  expect(container.querySelector('.om-assets-main')!.textContent).toContain(records.get('A')!.name);
  const howItWorks = container.querySelectorAll<HTMLButtonElement>('.om-assets-heading .om-choice-tabs button')[0];
  await act(async () => howItWorks.click());
  expect(container.querySelector('.om-canvas-deck')).not.toBeNull();
  const library = container.querySelectorAll<HTMLButtonElement>('.om-assets-heading .om-choice-tabs button')[1];
  await act(async () => library.click());
  expect(container.querySelector('.om-canvas-deck')).toBeNull();
  expect(container.querySelector('.om-assets-main')!.textContent).toContain(records.get('A')!.name);
});

it.each([true, false])('opens the default image tab based on existing records (has records: %s)', async hasRecords => {
  if (!hasRecords) records.clear();
  const { mediaEditorDestination } = await import('./creativeStudios');
  const studio = { destination: mediaEditorDestination('text-to-image'),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() }, remember: vi.fn(), chooseModel: vi.fn() };
  await act(async () => root.render(<AssetsPage active studio={studio} />));
  await flush();
  expect(button('How it works').getAttribute('aria-pressed')).toBe(String(!hasRecords));
  expect(button('Generations').getAttribute('aria-pressed')).toBe(String(hasRecords));
  expect(Boolean(container.querySelector('.om-canvas-deck'))).toBe(!hasRecords);
  const tabs = container.querySelector('.om-assets-main > .om-studio-bar-views .om-choice-tabs');
  expect(tabs?.contains(button('Generations'))).toBe(true);
  if (hasRecords) await click('How it works');
  await click('Generations');
  expect(tabs?.contains(button('Generations'))).toBe(true);
  expect(button('Generations').getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('.om-canvas-deck')).toBeNull();
  if (!hasRecords) expect(container.querySelector('.om-asset-results')?.textContent).toContain('No assets yet');
  await click('How it works');
  expect(tabs?.contains(button('How it works'))).toBe(true);
  expect(container.querySelector('.om-canvas-deck')).not.toBeNull();
});

it.each([
  {
    scene: 'image-edit', image: 'sofa-edit.webp', title: 'Edit images with ease',
    description: /describe what to change/,
  },
  {
    scene: 'remove-background', image: 'sofa-cutout.webp', title: 'Remove the background in one click',
    description: /Keep the sofa and coffee table/,
  },
  {
    scene: 'relight', image: 'sofa-relight.webp', title: 'Relight with flexible lighting controls',
    description: /Adjust light direction, color temperature, and mood/,
  },
] as const)('shows a comparison image and its caption in the $scene guide', async ({ scene, image, title, description }) => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const studio = { destination: mediaEditorDestination(scene),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() }, remember: vi.fn(), chooseModel: vi.fn() };
  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();
  await click('How it works');

  const guide = container.querySelector('.om-scene-comparison')!;
  expect(guide.querySelectorAll('img')).toHaveLength(1);
  expect(guide.querySelector('img')?.getAttribute('src')).toContain(image);
  expect(guide.querySelector('h2')?.textContent).toBe(title);
  expect(guide.querySelector('p')?.textContent).toMatch(description);
  expect(guide.firstElementChild?.matches('header.om-canvas-head')).toBe(true);
  expect(guide.children[1]?.querySelector('img')).toBe(guide.querySelector('img'));
  expect(guide.querySelector('video, ol, button')).toBeNull();
  await click('Generations');
  expect(container.querySelector('.om-scene-comparison')).toBeNull();
});

it('hides Use as reference for video and audio assets, omits video from edit references, and limits direct reference picker to images', async () => {
  const video = fixture('video');
  video.name = 'Clip';
  video.modality = 'video';
  Object.assign(video.versions[0], { filename: 'clip.mp4', mimeType: 'video/mp4' });
  const audio = fixture('audio');
  audio.name = 'Voice';
  audio.modality = 'audio';
  Object.assign(audio.versions[0], { filename: 'voice.wav', mimeType: 'audio/wav' });
  records.set(video.id, video);
  records.set(audio.id, audio);

  await render();
  await click('Picture A');
  expect([...container.querySelectorAll('button')].some(node => node.textContent?.includes('Use as reference'))).toBe(true);
  await click('All assets');

  await click('Clip');
  expect([...container.querySelectorAll('button')].some(node => node.textContent?.includes('Use as reference'))).toBe(false);
  await click('Edit as new version');
  expect(container.querySelector('[aria-label="Creation draft"]')?.getAttribute('data-reference-count')).toBe('0');
  await click('References');
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog).toBeTruthy();
  expect(dialog.textContent).toContain('Picture A');
  expect(dialog.textContent).not.toContain('Clip');
  expect(dialog.textContent).not.toContain('Voice');
  expect(dialog.querySelector('.om-asset-tabs')).toBeNull();
});

it('hides Use as reference on video assets, edits video without self-reference, and keeps direct reference picker image-only', async () => {
  const video = fixture('clip');
  video.name = 'Sample clip';
  video.modality = 'video';
  Object.assign(video.versions[0], { filename: 'clip.mp4', mimeType: 'video/mp4', duration: 5 });
  records.set(video.id, video);

  await render();
  await click('Sample clip');
  expect(button('Use as reference')).toBeUndefined();
  expect(button('Use as first frame')).toBeUndefined();

  await click('Edit as new version');
  expect(container.querySelector('[aria-label="Creation draft"]')?.getAttribute('data-reference-count')).toBe('0');

  await click('References');
  const dialog = document.querySelector('[role=dialog]')!;
  expect(dialog).not.toBeNull();
  expect([...dialog.querySelectorAll('button')].some(node => node.textContent === 'Videos' || node.textContent === 'Audio')).toBe(false);
});

it('switches to Asset library on generate and shows blurred placeholder tiles at the front of the grid without duplicating composer progress', async () => {
  records.clear();
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const studio = {
    destination: sceneDestination(studioScenes.find(scene => scene.id === 'text-to-image')!),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    remember: vi.fn(),
    chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();
  expect(container.querySelector('.om-canvas-deck')).not.toBeNull();
  expect(button('How it works').getAttribute('aria-pressed')).toBe('true');
  expect(button('Generations').getAttribute('aria-pressed')).toBe('false');
  const makeJob = (id: string, prompt: string, createdAt: number, hasRef = false): import('../../../shared/gateway').GenerationJob => ({
    id, requestId: `req-${id}`, modality: 'image', prompt, state: 'running',
    model: { id: 'gpt-image-2', label: 'GPT Image 2', provider: 'opendesign' },
    ...(hasRef ? { library: { references: [{ assetId: 'ref-1', versionId: 'ref-v1' }] } } : {}),
    createdAt, updatedAt: createdAt,
  });
  await act(async () => {
    lastComposerOnCreated?.(makeJob('job-1', 'Amber bottle in warm sunlight', 100));
    lastComposerOnCreated?.(makeJob('job-2', 'Refined glass lighting pass', 200, true));
  });
  await flush();
  // Auto-switched to Asset library tab with live running badge and suppressed duplicate left-pane card.
  expect(container.querySelector('.om-canvas-deck')).toBeNull();
  expect(lastShowCurrentJob).toBe(false);
  const libraryTab = container.querySelectorAll<HTMLButtonElement>('.om-assets-heading .om-choice-tabs button')[1];
  expect(libraryTab.getAttribute('aria-pressed')).toBe('true');
  expect(libraryTab.querySelector('.om-tab-count')?.textContent).toBe('2');
  const tiles = [...container.querySelectorAll('.om-gen-flow .om-gen-card-pending')];
  expect(tiles).toHaveLength(2);
  // Newest active job appears first, with blurred reference backdrop when a reference exists.
  expect(tiles[0].querySelector('img.om-placeholder-backdrop')).not.toBeNull();
  expect(tiles[1].querySelector('.om-placeholder-aura')).not.toBeNull();
});

it('transitions completed placeholders in place without duplicating assets and lets users reuse or dismiss failed placeholders', async () => {
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const studio = {
    destination: sceneDestination(studioScenes.find(scene => scene.id === 'text-to-image')!),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    remember: vi.fn(),
    chooseModel: vi.fn(),
  };
  let polledJobs: import('../../../shared/gateway').GenerationJob[] = [];
  const baseImpl = vi.mocked(assetRequest).getMockImplementation()!;
  vi.mocked(assetRequest).mockImplementation(async args => {
    if (args.action === 'jobs') return { jobs: structuredClone(polledJobs) };
    return baseImpl(args);
  });
  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();
  // Submitting a new version of existing asset A starts as running, then transitions to completed with A-v2.
  const jobRunning: import('../../../shared/gateway').GenerationJob = {
    id: 'job-v2', requestId: 'req-v2', modality: 'image', prompt: 'Upgrade asset A lighting', state: 'running',
    model: { id: 'gpt-image-2', label: 'GPT Image 2', provider: 'opendesign' },
    createdAt: 300, updatedAt: 300,
  };
  const jobFailed: import('../../../shared/gateway').GenerationJob = {
    id: 'job-fail', requestId: 'req-fail', modality: 'image', prompt: 'Neon alley rain scene', state: 'failed',
    error: 'Provider timeout',
    model: { id: 'gpt-image-2', label: 'GPT Image 2', provider: 'opendesign' },
    createdAt: 250, updatedAt: 250,
  };
  polledJobs = [jobRunning, jobFailed];
  await act(async () => {
    lastComposerOnCreated?.(jobRunning);
    lastComposerOnCreated?.(jobFailed);
  });
  await flush();
  expect(container.querySelectorAll('.om-placeholder-stage')).toHaveLength(2);
  // Once job-v2 finishes with version A-v2 and the library refreshes, it unblurs in place and deduplicates A from the rest of the stream.
  records.get('A')!.versions.push({ ...records.get('A')!.versions[0], id: 'A-v2', parentVersionId: 'A-v1' });
  records.get('A')!.currentVersionId = 'A-v2';
  polledJobs = [{ ...jobRunning, state: 'completed', libraryAssets: [{ assetId: 'A', versionId: 'A-v2' }], updatedAt: 301 }, jobFailed];
  await act(async () => { vi.advanceTimersByTime(2600); }); await flush();
  await act(async () => { vi.advanceTimersByTime(10); }); await flush();
  expect(container.querySelectorAll('.om-placeholder-stage')).toHaveLength(1);
  expect(container.querySelectorAll('[aria-label="Picture A"]')).toHaveLength(1);
  // Reuse prompt refills the left composer draft; Dismiss removes the failed placeholder tile.
  await act(async () => { button('Reuse prompt')!.click(); }); await flush();
  expect(studio.remember.mock.lastCall?.[0].prompt).toBe('Neon alley rain scene');
  await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!.click(); }); await flush();
  expect(container.querySelectorAll('.om-placeholder-stage')).toHaveLength(0);
});

it('renders justified equal-height Generations flows for both Image and Video with human model names and unclipped Cinema Lightbox', async () => {
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const imageStudio = {
    destination: sceneDestination(studioScenes.find(scene => scene.id === 'text-to-image')!),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    remember: vi.fn(),
    chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage active studio={imageStudio} />)); await flush();
  const generationsTab = container.querySelectorAll<HTMLButtonElement>('.om-assets-heading .om-choice-tabs button')[1];
  expect(generationsTab.textContent).toBe('Generations');
  // Generations belongs to generated outputs only — Upload stays in the top-right global Asset Library.
  expect(button('Upload')).toBeUndefined();
  await act(async () => generationsTab.click()); await flush();
  const history = container.querySelector<HTMLElement>('.om-gen-history')!;
  const search = history.querySelector<HTMLButtonElement>('button[aria-label="Search assets"]')!;
  expect(search.getAttribute('data-odui-component')).toBe('button');
  expect(search.getAttribute('data-icon-only')).toBe('true');
  expect(search.classList.contains('om-nav-item')).toBe(false);
  const imageSizeButtons = [...history.querySelectorAll<HTMLButtonElement>('.om-gen-view-scale button')];
  expect(imageSizeButtons.map(btn => btn.getAttribute('aria-label'))).toEqual(['Compact grid', 'Large preview']);
  expect(history.dataset.density).toBe('compact');
  await act(async () => imageSizeButtons[1].click());
  expect(history.dataset.density).toBe('large');
  await act(async () => imageSizeButtons[0].click());
  expect(history.dataset.density).toBe('compact');
  // Clicking an image card opens the zoomable lightbox right inside the Image tab.
  await act(async () => { container.querySelector<HTMLButtonElement>('.om-gen-open')!.click(); });
  const lightbox = container.querySelector('[role="dialog"].om-gen-lightbox')!;
  expect(lightbox).not.toBeNull();
  expect(lightbox.matches('dialog[open]')).toBe(true);
  expect(lightbox.textContent).toContain('Zoom 100%');
  await act(async () => { lightbox.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click(); });
  expect(container.querySelector('.om-gen-lightbox')).toBeNull();

  // Video tab renders justified equal-height cards with human model labels, ratio/duration/resolution tags, and Cinema Lightbox.
  const clipA = fixture('vid-1');
  clipA.name = 'Portrait dance';
  clipA.modality = 'video';
  Object.assign(clipA.versions[0], {
    filename: 'shot1.mp4', mimeType: 'video/mp4', duration: 5.1, width: 720, height: 1280,
    model: 'account:doubao-seedance-2-5-260628', prompt: 'Slow dolly across studio table',
  });
  const clipB = fixture('vid-2');
  clipB.name = 'Closing shot';
  clipB.modality = 'video';
  Object.assign(clipB.versions[0], {
    filename: 'shot2.mp4', mimeType: 'video/mp4', duration: 4, width: 1920, height: 1080,
    model: 'opendesign:wan-2.7', prompt: 'Wide pull-back at dusk',
  });
  records.set(clipA.id, clipA);
  records.set(clipB.id, clipB);
  const videoStudio = {
    destination: sceneDestination(studioScenes.find(scene => scene.id === 'text-to-video')!),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    remember: vi.fn(),
    chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage key="video" active studio={videoStudio} />)); await flush();
  const videoTab = container.querySelectorAll<HTMLButtonElement>('.om-assets-heading .om-choice-tabs button')[1];
  expect(videoTab.textContent).toBe('Generations');
  await act(async () => videoTab.click()); await flush();
  const videoHistory = container.querySelector<HTMLElement>('.om-gen-history')!;
  const sizeButtons = [...videoHistory.querySelectorAll<HTMLButtonElement>('.om-gen-view-scale button')];
  expect(sizeButtons.map(btn => btn.getAttribute('aria-label'))).toEqual(['Compact grid', 'Large preview']);
  await act(async () => sizeButtons[1].click());
  expect(videoHistory.dataset.density).toBe('large');
  await act(async () => sizeButtons[0].click());
  expect(videoHistory.dataset.density).toBe('compact');
  const videoCards = [...container.querySelectorAll<HTMLElement>('.om-gen-flow .om-gen-card')];
  expect(videoCards).toHaveLength(2);
  expect(videoCards[0].style.getPropertyValue('--ar')).toBe(String(720 / 1280));
  expect(videoCards[0].textContent).toContain('Seedance 2.5');
  expect(videoCards[0].textContent).toContain('9:16');
  expect(videoCards[0].textContent).toContain('5s');
  expect(videoCards[0].textContent).toContain('720p');
  expect(videoCards[0].textContent).not.toContain('account:doubao-seedance-2-5-260628');
  // Clicking the vertical video opens the Cinema Lightbox with controls intact.
  await act(async () => { videoCards[0].querySelector<HTMLButtonElement>('.om-gen-open')!.click(); });
  const videoLightbox = container.querySelector('[role="dialog"].om-gen-lightbox')!;
  expect(videoLightbox).not.toBeNull();
  expect(videoLightbox.querySelector('video.om-gen-lightbox-video')).not.toBeNull();
  expect(videoLightbox.textContent).toContain('Slow dolly across studio table');
});

/** A pointer click: a bare `.click()` reads as keyboard activation to Base UI. */
function mouseClick(target: Element) {
  const init = { bubbles: true, cancelable: true, composed: true, detail: 1 };
  act(() => {
    target.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType: 'mouse' }));
    target.dispatchEvent(new MouseEvent('mousedown', init));
    target.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerType: 'mouse' }));
    target.dispatchEvent(new MouseEvent('mouseup', init));
    target.dispatchEvent(new MouseEvent('click', init));
  });
}

it('routes the shared generation card menu to the card that opened it', async () => {
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const studio = {
    destination: sceneDestination(studioScenes.find(scene => scene.id === 'text-to-image')!),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    remember: vi.fn(),
    chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage active studio={studio} />));
  await flush();
  const generationsTab = container.querySelectorAll<HTMLButtonElement>('.om-assets-heading .om-choice-tabs button')[1];
  expect(generationsTab.textContent).toBe('Generations');
  await act(async () => generationsTab.click());
  await flush();

  // Every card shares one payload-driven menu root, so the trigger's payload decides the target.
  const cards = [...container.querySelectorAll<HTMLElement>('.om-gen-flow .om-gen-card')];
  expect(cards).toHaveLength(2);
  const secondTrigger = cards[1].querySelector<HTMLButtonElement>('[aria-label="More actions"]')!;
  expect(secondTrigger.dataset.assetId).toBe('B');
  expect(document.querySelector('[role="menu"]')).toBeNull();

  mouseClick(secondTrigger);
  // Fake timers: let Base UI's deferred popup mount run before asserting.
  await act(async () => { await vi.advanceTimersByTimeAsync(32); });
  const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="More actions"]');
  expect(menu).not.toBeNull();
  expect(menu!.textContent).toContain('Use as reference');

  const details = [...menu!.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find(item => item.textContent === 'Asset details')!;
  mouseClick(details);
  await flush();
  // The action resolved against the second card's asset, not the first one it shares a root with.
  expect(previewName()).toBe('Picture B');
});

it('shows games made in Game Studio above the library and in their own category', async () => {
  vi.mocked(gameApi.catalog).mockResolvedValue({ games: [
    game('draft', { status: 'draft', title: 'Pixel art style, Shooter, Cyberpunk setting', style: 'pixel', setting: 'cyberpunk' }),
    game('bundled', { source: 'template', title: 'Bundled game' }),
    game('done', { title: 'Station Defense', updatedAt: '2026-11-19T00:00:00.000Z' }),
  ] });
  window.history.replaceState(null, '', '/?page=assets');
  // Four 200px columns fit; the row shows one line only.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
  await render();
  const section = container.querySelector('.om-asset-games')!;
  expect(section.querySelector('h2')?.textContent).toBe('Games');
  // Only the user's own games, newest first; a composed draft brief is shown as its chosen options.
  expect([...section.querySelectorAll('.om-asset-tile strong')].map(node => node.textContent)).toEqual(['Cyberpunk · Pixel art · Shooter', 'Station Defense']);
  expect([...section.querySelectorAll('.om-asset-game-status')].map(node => node.textContent)).toEqual(['Waiting for your Agent', 'Published']);
  expect(container.textContent).toContain('Picture A');

  await click('View all');
  expect(container.querySelector('.om-asset-games')).toBeNull();
  expect(button('Games').getAttribute('aria-current')).toBe('page');
  expect(button('All').getAttribute('aria-current')).toBeNull();
  expect(container.textContent).not.toContain('Picture A');
  expect(container.querySelectorAll('.om-asset-tile')).toHaveLength(2);

  await click('Open Station Defense in Game Studio');
  expect(new URL(location.href).pathname).toBe('/studios/game');
  expect(new URL(location.href).searchParams.get('game')).toBe('done');
});

it('names the game on a card for media found in a game and opens that game in Game Studio', async () => {
  const inGame = fixture('G');
  inGame.versions[0] = { ...inGame.versions[0], source: 'game', game: { id: 'game-7', title: 'Station Defense' } };
  records.set('G', inGame);
  window.history.replaceState(null, '', '/?page=assets');
  await render();
  const tile = button('Picture G').closest('.om-asset-tile')!;
  expect(tile.querySelector('.om-asset-tile-game')?.textContent).toBe('Station Defense · V1');
  expect(button('Picture A').closest('.om-asset-tile')?.querySelector('.om-asset-game-link')).toBeNull();
  await act(async () => tile.querySelector<HTMLButtonElement>('.om-asset-game-link')!.click()); await flush();
  const url = new URL(location.href);
  expect(url.pathname).toBe('/studios/game');
  expect(url.searchParams.get('game')).toBe('game-7');
  expect(previewName()).toBeUndefined();
});

it('keeps GameAssetsRow tile count aligned with the forced two-column rules on narrow gallery and workspace widths', async () => {
  const fourGames = [
    game('g1', { title: 'Game One', updatedAt: '2026-11-24T00:00:00.000Z' }),
    game('g2', { title: 'Game Two', updatedAt: '2026-11-23T00:00:00.000Z' }),
    game('g3', { title: 'Game Three', updatedAt: '2026-11-22T00:00:00.000Z' }),
    game('g4', { title: 'Game Four', updatedAt: '2026-11-21T00:00:00.000Z' }),
  ];
  vi.mocked(gameApi.catalog).mockResolvedValue({ games: fourGames });
  window.history.replaceState(null, '', '/?page=assets');

  // Case 1: ~400px gallery (<= 520px asset-gallery breakpoint) renders 2 tiles instead of 1.
  const widthSpy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  await render();
  expect(container.querySelectorAll('.om-asset-games .om-asset-tile')).toHaveLength(2);

  // Case 2: 660px gallery inside a <=700px .om-assets-host workspace renders 2 tiles instead of 3.
  widthSpy.mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('om-assets-host')) return 680;
    return 660;
  });
  await act(async () => {
    root.render(<div className="om-assets-host"><AssetsPage active /></div>);
  });
  await flush();
  expect(container.querySelectorAll('.om-asset-games .om-asset-tile')).toHaveLength(2);
});

it('hides the games row without games and offers Game Studio from the empty category', async () => {
  window.history.replaceState(null, '', '/?page=assets');
  await render();
  expect(container.querySelector('.om-asset-games')).toBeNull();
  await click('Games');
  expect(container.textContent).toContain('No games yet');
  await click('Go to Game Studio');
  const url = new URL(location.href);
  expect(url.pathname).toBe('/studios/game'); expect(url.searchParams.has('game')).toBe(false); expect(workspaceSelectedAgentMode()).toBe('game');
});

it('keeps the empty studio canvas model aligned with composer selection on Codex-only text-to-image and multi-ref drafts', async () => {
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const { creationModels } = await import('./creationModels');
  records.clear();
  const codex = { id: 'codex:image-generation', provider: 'codex', modelId: 'image-generation', label: 'Codex Image', modality: 'image' as const, mode: 'text-to-image', source: 'builtin' as const, supportsImageReference: true, maxInputImages: 1 };
  const textToImageStudio = {
    destination: sceneDestination(studioScenes.find(scene => scene.id === 'text-to-image')!),
    catalog: {
      catalog: { models: [codex], status: { routes: {}, providers: [{ id: 'codex', label: 'Codex', available: true }] } },
      failed: false, retry: vi.fn(),
    },
    remember: vi.fn(), chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage active studio={textToImageStudio} />)); await flush();
  expect(button('How it works').getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('.om-canvas-head h2')?.textContent).toContain('Codex Image');

  const sunburst = { id: 'opendesign:gpt-image-2.6-sunburst', provider: 'opendesign', modelId: 'gpt-image-2.6-sunburst', label: 'gpt-image-2.6-sunburst', modality: 'image' as const, mode: 'text-to-image', source: 'live' as const, supportsImageReference: true, maxInputImages: 16 };
  const singleRef = { id: 'opendesign:single-ref-editor', provider: 'opendesign', modelId: 'single-ref-editor', label: 'Single-Ref Editor', modality: 'image' as const, mode: 'text-to-image', source: 'live' as const, supportsImageReference: true, maxInputImages: 1 };
  const multiRefResult = creationModels(
    { models: [singleRef, sunburst], status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] } } as never,
    'image',
    singleRef.id,
    sceneDestination(studioScenes.find(scene => scene.id === 'image-blend')!),
    2,
  );
  expect(multiRefResult.selected?.id).toBe(sunburst.id);
  expect(multiRefResult.available.map(model => model.id)).toEqual([sunburst.id]);
  expect(multiRefResult.compatible.some(model => model.modelId === 'single-ref-editor')).toBe(false);
});

it('supports multi-file reference upload up to 5 images on Image blend while keeping single-file upload on Remove background', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const sunburst = { id: 'opendesign:gpt-image-2.6-sunburst', provider: 'opendesign', modelId: 'gpt-image-2.6-sunburst', label: 'gpt-image-2.6-sunburst', modality: 'image' as const, mode: 'text-to-image', source: 'live' as const, supportsImageReference: true, maxInputImages: 16 };
  const seedream = { id: 'opendesign:seedream-5.5', provider: 'opendesign', modelId: 'seedream-5.5', label: 'seedream-5.5', modality: 'image' as const, mode: 'text-to-image', source: 'live' as const, supportsImageReference: true, maxInputImages: 1 };
  const catalog = {
    models: [seedream, sunburst],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
  };
  const remember = vi.fn();
  const blendStudio = {
    destination: mediaEditorDestination('image-blend'),
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember, chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage active studio={blendStudio} />)); await flush();

  const refInput = container.querySelector<HTMLInputElement>('input[data-reference-upload="true"]')!;
  expect(refInput.multiple).toBe(true);

  const imported = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map(id => fixture(id));
  vi.mocked(uploadLibraryAsset).mockClear();
  for (const item of imported.slice(0, 5)) vi.mocked(uploadLibraryAsset).mockResolvedValueOnce(item);
  const files = imported.map(item => new File(['data'], `${item.id}.png`, { type: 'image/png' }));
  Object.defineProperty(refInput, 'files', { configurable: true, value: files });
  await act(async () => refInput.dispatchEvent(new Event('change', { bubbles: true }))); await flush();

  // Caps imported references at the Image blend limit (5) without uploading the excess 6th file.
  expect(uploadLibraryAsset).toHaveBeenCalledTimes(5);
  expect(remember.mock.lastCall?.[0].references).toHaveLength(5);
  expect(remember.mock.lastCall?.[0].references.map((item: { reference: { assetId: string } }) => item.reference.assetId)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
  expect(container.querySelector('.om-source-actions')).toBeNull();
  expect(document.body.textContent).toContain('Reference limit reached.');

  // Nearly-full case (4 of 5 attached) with mixed non-image + 2 images: keeps 1 image and shows both notices.
  await act(async () => root.unmount()); root = createRoot(container);
  const rememberPartial = vi.fn();
  const fourRefs = ['c1', 'c2', 'c3', 'c4'].map(id => ({ reference: { assetId: id, versionId: `${id}-v1` }, name: `Picture ${id}` }));
  const partialStudio = {
    destination: mediaEditorDestination('image-blend'),
    initialDraft: { modality: 'image' as const, prompt: '', references: fourRefs },
    draftKey: 'image-blend:partial',
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember: rememberPartial, chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage active studio={partialStudio} />)); await flush();
  const partialInput = container.querySelector<HTMLInputElement>('input[data-reference-upload="true"]')!;
  const extraFive = fixture('c5');
  vi.mocked(uploadLibraryAsset).mockResolvedValueOnce(extraFive);
  Object.defineProperty(partialInput, 'files', {
    configurable: true,
    value: [
      new File(['bad'], 'notes.txt', { type: 'text/plain' }),
      new File(['data'], 'c5.png', { type: 'image/png' }),
      new File(['data'], 'c6.png', { type: 'image/png' }),
    ],
  });
  await act(async () => partialInput.dispatchEvent(new Event('change', { bubbles: true }))); await flush();
  expect(rememberPartial.mock.lastCall?.[0].references.map((item: { reference: { assetId: string } }) => item.reference.assetId)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
  expect(document.body.textContent).toContain('Choose an image file.');
  expect(document.body.textContent).toContain('Reference limit reached.');

  await act(async () => root.unmount()); root = createRoot(container);
  const removeBgStudio = {
    destination: mediaEditorDestination('remove-background'),
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember: vi.fn(), chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage active studio={removeBgStudio} />)); await flush();
  const singleRefInput = container.querySelector<HTMLInputElement>('input[data-reference-upload="true"]')!;
  expect(singleRefInput.multiple).toBe(false);
});

it('shows Reference limit reached when another reference fills the last slot while an upload is in flight', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const sunburst = { id: 'opendesign:gpt-image-2.6-sunburst', provider: 'opendesign', modelId: 'gpt-image-2.6-sunburst', label: 'gpt-image-2.6-sunburst', modality: 'image' as const, mode: 'text-to-image', source: 'live' as const, supportsImageReference: true, maxInputImages: 16 };
  const catalog = {
    models: [sunburst],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
  };
  const fourRefs = ['c1', 'c2', 'c3', 'c4'].map(id => ({ reference: { assetId: id, versionId: `${id}-v1` }, name: `Picture ${id}` }));
  const remember = vi.fn();
  const studio = {
    destination: mediaEditorDestination('image-blend'),
    initialDraft: { modality: 'image' as const, prompt: '', references: fourRefs },
    draftKey: 'image-blend:race',
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember, chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();

  const inflight = deferred<LibraryAsset>();
  vi.mocked(uploadLibraryAsset).mockReturnValueOnce(inflight.promise);
  const refInput = container.querySelector<HTMLInputElement>('input[data-reference-upload="true"]')!;
  Object.defineProperty(refInput, 'files', { configurable: true, value: [new File(['data'], 'late.png', { type: 'image/png' })] });
  await act(async () => refInput.dispatchEvent(new Event('change', { bubbles: true })));

  // Fill the 5th slot via the reference picker while the upload is still in flight.
  await click('References'); await flush();
  const pickBtn = document.querySelector<HTMLButtonElement>('[role=dialog] [aria-label="Picture A"]')!;
  await act(async () => pickBtn.click()); await flush();
  await click('Use selected version');
  expect(remember.mock.lastCall?.[0].references).toHaveLength(5);

  // Resolve the in-flight upload; it should not exceed 5 and must surface Reference limit reached.
  await act(async () => { inflight.resolve(fixture('late-upload')); await inflight.promise; }); await flush();
  expect(remember.mock.lastCall?.[0].references).toHaveLength(5);
  expect(remember.mock.lastCall?.[0].references.some((item: { reference: { assetId: string } }) => item.reference.assetId === 'late-upload')).toBe(false);
  expect(document.body.textContent).toContain('Reference limit reached.');
});

it('supports multi-select in AssetPicker capped to remaining reference slots, preserves 2K PNG originals on drop, and rejects uncompressible >30 MiB drops early', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const sunburst = { id: 'opendesign:gpt-image-2.6-sunburst', provider: 'opendesign', modelId: 'gpt-image-2.6-sunburst', label: 'gpt-image-2.6-sunburst', modality: 'image' as const, mode: 'text-to-image', source: 'live' as const, supportsImageReference: true, maxInputImages: 16 };
  const catalog = {
    models: [sunburst],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
  };
  records.set('C', fixture('C'));
  const remember = vi.fn();
  const threeRefs = ['r1', 'r2', 'r3'].map(id => ({ reference: { assetId: id, versionId: `${id}-v1` }, name: `Picture ${id}` }));
  const studio = {
    destination: mediaEditorDestination('image-blend'),
    initialDraft: { modality: 'image' as const, prompt: '', references: threeRefs },
    draftKey: 'image-blend:multipick',
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember, chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();

  // 3 of 5 slots used -> picker opens in multi-select mode with maxSelect = 2 and hides Import all.
  await click('References'); await flush();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.textContent).toContain('Select up to 2 images.');
  expect([...dialog.querySelectorAll('button')].some(b => b.textContent?.includes('Import all'))).toBe(false);

  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Picture A"]')!.click());
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Picture B"]')!.click());
  expect(dialog.textContent).toContain('2 / 2 selected');

  // Clicking a 3rd item is blocked by maxSelect = 2 and shows Reference limit reached.
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Picture C"]')!.click());
  expect(dialog.textContent).toContain('2 / 2 selected');
  expect(dialog.textContent).toContain('Reference limit reached.');

  await click('Use selected (2)');
  expect(remember.mock.lastCall?.[0].references.map((item: { reference: { assetId: string } }) => item.reference.assetId)).toEqual(['r1', 'r2', 'r3', 'A', 'B']);

  // Dropping a 4.5 MiB supported PNG imports the untouched original into the library without browser compression.
  await act(async () => root.unmount()); root = createRoot(container);
  vi.mocked(uploadLibraryAsset).mockClear();
  vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('cannot decode'); }));
  vi.stubGlobal('Image', undefined);
  const freshStudio = {
    destination: mediaEditorDestination('image-blend'),
    draftKey: 'image-blend:oversized',
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember: vi.fn(), chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage active studio={freshStudio} />)); await flush();
  const twoKPng = new File(['original-2k'], 'gpt-image-2-2k.png', { type: 'image/png' });
  Object.defineProperty(twoKPng, 'size', { value: Math.round(4.5 * 1024 * 1024), configurable: true });
  vi.mocked(uploadLibraryAsset).mockResolvedValueOnce(fixture('imported-2k'));
  await act(async () => { lastComposerOnUploadFiles?.([twoKPng]); }); await flush();
  expect(uploadLibraryAsset).toHaveBeenCalledTimes(1);
  expect(vi.mocked(uploadLibraryAsset).mock.calls[0]?.[0]).toBe(twoKPng);

  // Dropping an uncompressible > 30 MiB image surfaces the 30 MiB error early without calling uploadLibraryAsset.
  vi.mocked(uploadLibraryAsset).mockClear();
  const huge = new File(['huge'], 'huge.png', { type: 'image/png' });
  Object.defineProperty(huge, 'size', { value: 30 * 1024 * 1024 + 512, configurable: true });
  await act(async () => { lastComposerOnUploadFiles?.([huge]); }); await flush();
  expect(uploadLibraryAsset).not.toHaveBeenCalled();
  expect(lastComposerUploadingReferences).toBe(false);
  expect(document.body.textContent).toContain('The reference image is larger than the 30 MiB OpenDesign limit.');

  // Undecodable HEIC is rejected early without consuming slots from a following valid PNG.
  const validPng = new File(['ok'], 'valid.png', { type: 'image/png' });
  const heic = new File([new Uint8Array(1024)], 'iphone.heic', { type: 'image/heic' });
  vi.mocked(uploadLibraryAsset).mockResolvedValueOnce(fixture('valid-after-heic'));
  await act(async () => { lastComposerOnUploadFiles?.([heic, validPng]); }); await flush();
  expect(uploadLibraryAsset).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain('OpenDesign does not accept this reference image format.');
});

it('keeps AssetPicker multi-select stable across in-flight uploads, ignores already-attached assets for quota, allows 4.5 MiB 2K picks while rejecting >30 MiB picks, and stops batch on unmount', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const sunburst = { id: 'opendesign:gpt-image-2.6-sunburst', provider: 'opendesign', modelId: 'gpt-image-2.6-sunburst', label: 'gpt-image-2.6-sunburst', modality: 'image' as const, mode: 'text-to-image', source: 'live' as const, supportsImageReference: true, maxInputImages: 16 };
  const catalog = {
    models: [sunburst],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
  };
  records.set('C', fixture('C'));
  const twoKAsset = fixture('TWOK');
  twoKAsset.versions[0].bytes = Math.round(4.5 * 1024 * 1024);
  records.set('TWOK', twoKAsset);
  const bigLibraryAsset = fixture('BIG');
  bigLibraryAsset.versions[0].bytes = 31 * 1024 * 1024;
  records.set('BIG', bigLibraryAsset);
  const remember = vi.fn();
  // Asset A is already attached (plus 2 more -> 3 / 5 attached, 2 remaining).
  const initialRefs = [
    { reference: { assetId: 'A', versionId: 'A-v1' }, name: 'Picture A' },
    { reference: { assetId: 'r2', versionId: 'r2-v1' }, name: 'Picture r2' },
    { reference: { assetId: 'r3', versionId: 'r3-v1' }, name: 'Picture r3' },
  ];
  const studio = {
    destination: mediaEditorDestination('image-blend'),
    initialDraft: { modality: 'image' as const, prompt: '', references: initialRefs },
    draftKey: 'image-blend:picker-stability',
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember, chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();

  // Start an in-flight upload (1 file), then open the picker while 2 slots remain.
  const inflight = deferred<LibraryAsset>();
  vi.mocked(uploadLibraryAsset).mockReturnValueOnce(inflight.promise);
  await act(async () => { lastComposerOnUploadFiles?.([new File(['data'], 'u1.png', { type: 'image/png' })]); });

  await click('References'); await flush();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  // Already-attached Asset A shows Already attached and does not consume a slot.
  expect(dialog.textContent).toContain('Already attached');
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Picture A"]')!.click());
  expect(dialog.textContent).not.toContain('1 / 2 selected');

  // Select Picture B while upload is in flight, then complete the upload (draft moves 3 -> 4, remaining 2 -> 1).
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Picture B"]')!.click());
  expect(dialog.textContent).toContain('1 / 2 selected');
  await act(async () => { inflight.resolve(fixture('uploaded-4')); await inflight.promise; }); await flush();
  // Picker stays in multi-select mode with Picture B still selected (1 / 1 selected) and confirm button intact!
  expect(dialog.textContent).toContain('1 / 1 selected');
  expect(dialog.textContent).toContain('Use selected (1)');
  await click('Use selected (1)');
  expect(remember.mock.lastCall?.[0].references).toHaveLength(5);

  // 4.5 MiB 2K library asset is accepted at pick time for OpenDesign models; >30 MiB asset is rejected early.
  await act(async () => root.unmount()); root = createRoot(container);
  const rememberTwoK = vi.fn();
  await act(async () => root.render(<AssetsPage active studio={{
    destination: mediaEditorDestination('image-blend'),
    draftKey: 'image-blend:2k-pick',
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember: rememberTwoK, chooseModel: vi.fn(),
  }} />)); await flush();
  await click('References'); await flush();
  const twoKDialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  await act(async () => twoKDialog.querySelector<HTMLButtonElement>('[aria-label="Picture TWOK"]')!.click());
  await click('Use selected (1)');
  expect(rememberTwoK.mock.lastCall?.[0].references.map((item: { reference: { assetId: string } }) => item.reference.assetId)).toEqual(['TWOK']);

  await act(async () => root.unmount()); root = createRoot(container);
  const rememberBig = vi.fn();
  await act(async () => root.render(<AssetsPage active studio={{
    destination: mediaEditorDestination('image-blend'),
    draftKey: 'image-blend:big-pick',
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember: rememberBig, chooseModel: vi.fn(),
  }} />)); await flush();
  await click('References'); await flush();
  const bigDialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  await act(async () => bigDialog.querySelector<HTMLButtonElement>('[aria-label="Picture BIG"]')!.click());
  await click('Use selected (1)');
  expect(document.body.textContent).toContain('The reference image is larger than the 30 MiB OpenDesign limit.');
  expect(rememberBig.mock.lastCall?.[0].references ?? []).toHaveLength(0);

  // Unmounting mid-batch stops subsequent uploads in the batch.
  vi.mocked(uploadLibraryAsset).mockClear();
  const firstUpload = deferred<LibraryAsset>();
  vi.mocked(uploadLibraryAsset).mockReturnValueOnce(firstUpload.promise);
  await act(async () => {
    lastComposerOnUploadFiles?.([
      new File(['1'], 'one.png', { type: 'image/png' }),
      new File(['2'], 'two.png', { type: 'image/png' }),
    ]);
  });
  await act(async () => root.unmount());
  await act(async () => { firstUpload.resolve(fixture('one')); await firstUpload.promise; });
  expect(uploadLibraryAsset).toHaveBeenCalledTimes(1);
  root = createRoot(container);

  // A backend-rejected file (e.g. empty PNG) does not consume the remaining slot from a following valid PNG.
  const fourRefs = ['r1', 'r2', 'r3', 'r4'].map(id => ({ reference: { assetId: id, versionId: `${id}-v1` }, name: `Picture ${id}` }));
  const rememberFallback = vi.fn();
  await act(async () => root.render(<AssetsPage active studio={{
    destination: mediaEditorDestination('image-blend'),
    initialDraft: { modality: 'image' as const, prompt: '', references: fourRefs },
    draftKey: 'image-blend:rejected-first',
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember: rememberFallback, chooseModel: vi.fn(),
  }} />)); await flush();
  vi.mocked(uploadLibraryAsset).mockClear();
  vi.mocked(uploadLibraryAsset)
    .mockRejectedValueOnce(new AssetUploadError('rejected', 'empty'))
    .mockResolvedValueOnce(fixture('valid-5th'));
  await act(async () => {
    lastComposerOnUploadFiles?.([
      new File([], 'empty.png', { type: 'image/png' }),
      new File(['ok'], 'valid.png', { type: 'image/png' }),
    ]);
  }); await flush();
  expect(uploadLibraryAsset).toHaveBeenCalledTimes(2);
  expect(rememberFallback.mock.lastCall?.[0].references).toHaveLength(5);
  expect(rememberFallback.mock.lastCall?.[0].references[4].reference.assetId).toBe('valid-5th');

  // Codex-only edit-image does NOT enforce OpenDesign's 30 MiB limit on a valid library asset.
  await act(async () => root.unmount()); root = createRoot(container);
  const codexOnlyCatalog = {
    models: [
      { id: 'codex:image-generation', provider: 'codex', modelId: 'image-generation', label: 'Codex Image', modality: 'image' as const, mode: 'text-to-image', source: 'builtin' as const, supportsImageReference: true, maxInputImages: 1 },
      { ...sunburst },
    ],
    status: {
      routes: {},
      providers: [
        { id: 'codex', label: 'Codex', available: true },
        { id: 'opendesign', label: 'OpenDesign Cloud', available: false },
      ],
    },
  };
  const rememberCodex = vi.fn();
  await act(async () => root.render(<AssetsPage active studio={{
    destination: mediaEditorDestination('image-edit'),
    draftKey: 'image-edit:codex-only',
    catalog: { catalog: codexOnlyCatalog, failed: false, retry: vi.fn() },
    remember: rememberCodex, chooseModel: vi.fn(),
  }} />)); await flush();
  await click('References'); await flush();
  const codexDialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  await act(async () => codexDialog.querySelector<HTMLButtonElement>('[aria-label="Picture BIG"]')!.click());
  await click('Use selected version');
  expect(rememberCodex.mock.lastCall?.[0].references.map((item: { reference: { assetId: string } }) => item.reference.assetId)).toEqual(['BIG']);
});

it('attaches 4.5 MiB 2K generated assets from Generations lightbox and detail actions while rejecting >30 MiB generated assets', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const sunburst = { id: 'opendesign:gpt-image-2.6-sunburst', provider: 'opendesign', modelId: 'gpt-image-2.6-sunburst', label: 'gpt-image-2.6-sunburst', modality: 'image' as const, mode: 'text-to-image', source: 'live' as const, supportsImageReference: true, maxInputImages: 16 };
  const catalog = {
    models: [sunburst],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
  };
  records.clear();
  const generatedTwoK = fixture('GEN2K');
  generatedTwoK.versions[0].source = 'generation';
  generatedTwoK.versions[0].bytes = Math.round(4.5 * 1024 * 1024);
  records.set('GEN2K', generatedTwoK);
  const rememberGen2k = vi.fn();
  const useAsFirstFrame = vi.fn();
  await act(async () => root.render(<AssetsPage active studio={{
    destination: mediaEditorDestination('image-blend'),
    draftKey: 'image-blend:gen-history-2k',
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember: rememberGen2k, chooseModel: vi.fn(), useAsFirstFrame,
  }} />)); await flush();

  await act(async () => container.querySelectorAll<HTMLButtonElement>('.om-assets-heading .om-choice-tabs button')[1].click()); await flush();
  await act(async () => { container.querySelector<HTMLButtonElement>('.om-gen-open')!.click(); }); await flush();
  const lightbox2k = container.querySelector<HTMLElement>('[role="dialog"].om-gen-lightbox')!;
  expect(lightbox2k).not.toBeNull();
  const useRefBtn2k = [...lightbox2k.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.includes('Use as reference'));
  expect(useRefBtn2k).toBeDefined();
  await act(async () => { useRefBtn2k!.click(); }); await flush();
  expect(document.body.textContent).not.toContain('The reference image is larger than the 30 MiB OpenDesign limit.');
  expect(rememberGen2k.mock.lastCall?.[0].references.map((item: { reference: { assetId: string } }) => item.reference.assetId)).toEqual(['GEN2K']);

  // Detail-page Use as first frame & Reference actions also work cleanly on 4.5 MiB 2K generated images.
  await act(async () => root.unmount()); root = createRoot(container);
  await act(async () => root.render(<AssetsPage active />)); await flush();
  await click('Picture GEN2K');
  await click('Use as reference');
  expect(container.querySelector<HTMLInputElement>('[aria-label="Creation draft"]')?.dataset.referenceCount).toBe('1');
  expect(document.body.textContent).not.toContain('The reference image is larger than the 30 MiB OpenDesign limit.');

  await act(async () => root.unmount()); root = createRoot(container);
  const { findMediaStudio } = await import('../../../shared/studio-catalog');
  const { studioDestination } = await import('./creativeStudios');
  await act(async () => root.render(<AssetsPage active studio={{
    destination: studioDestination(findMediaStudio('design')!, 'text-to-image'),
    draftKey: 'design:detail-2k',
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember: vi.fn(), chooseModel: vi.fn(), useAsFirstFrame,
  }} />)); await flush();
  await click('Picture GEN2K');
  await click('Use as first frame');
  expect(useAsFirstFrame).toHaveBeenCalledWith({ reference: { assetId: 'GEN2K', versionId: 'GEN2K-v1' }, name: 'Picture GEN2K' });

  // Assets exceeding 30 MiB are still rejected when attaching from the Generations lightbox.
  await act(async () => root.unmount()); root = createRoot(container);
  records.clear();
  const generatedBig = fixture('GENBIG');
  generatedBig.versions[0].source = 'generation';
  generatedBig.versions[0].bytes = 31 * 1024 * 1024;
  records.set('GENBIG', generatedBig);
  const rememberGen = vi.fn();
  await act(async () => root.render(<AssetsPage active studio={{
    destination: mediaEditorDestination('image-blend'),
    draftKey: 'image-blend:gen-history-big',
    catalog: { catalog, failed: false, retry: vi.fn() },
    remember: rememberGen, chooseModel: vi.fn(),
  }} />)); await flush();

  expect(document.body.textContent).not.toContain('The reference image is larger than the 30 MiB OpenDesign limit.');
  expect(rememberGen).toHaveBeenCalled();

  await act(async () => container.querySelectorAll<HTMLButtonElement>('.om-assets-heading .om-choice-tabs button')[1].click()); await flush();
  await act(async () => { container.querySelector<HTMLButtonElement>('.om-gen-open')!.click(); }); await flush();
  const lightbox = container.querySelector<HTMLElement>('[role="dialog"].om-gen-lightbox')!;
  expect(lightbox).not.toBeNull();
  const useRefBtn = [...lightbox.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.includes('Use as reference'));
  expect(useRefBtn).toBeDefined();
  await act(async () => { useRefBtn!.click(); }); await flush();
  expect(document.body.textContent).toContain('The reference image is larger than the 30 MiB OpenDesign limit.');
  expect(rememberGen.mock.lastCall?.[0].references).toEqual([]);
});

it('validates Sound Studio picker references as audio or video and enforces capability reference limits', async () => {
  const { resolveCapabilityCatalog } = await import('../../../shared/capability-registry');
  const { sceneDestination } = await import('./creativeStudios');
  const { studioScenes } = await import('../../../shared/studio-catalog');
  const { WorkspaceChromeContext } = await import('./WorkspaceChromeContext');
  const chromeValue = {
    openModelSettings: vi.fn(),
    openProviderSettings: vi.fn(),
    openAccountSettings: vi.fn(),
    openSubscriptionSettings: vi.fn(),
  } as never;

  const liveCapabilities = resolveCapabilityCatalog([
    { id: 'dubbing', status: 'live', channels: { gui: true, mcp: true } },
  ]);
  const speechModel = {
    id: 'opendesign:minimax-speech-2.8-hd',
    provider: 'opendesign',
    modelId: 'minimax-speech-2.8-hd',
    label: 'MiniMax Speech 2.8 HD',
    modality: 'audio' as const,
    mode: 'text-to-speech',
    source: 'live' as const,
  };
  const audioAsset: LibraryAsset = {
    id: 'AUD1',
    name: 'Voiceover clip',
    modality: 'audio',
    createdAt: 1,
    updatedAt: 1,
    currentVersionId: 'AUD1-v1',
    versions: [{ id: 'AUD1-v1', createdAt: 1, source: 'upload', filename: 'voice.mp3', mimeType: 'audio/mpeg', bytes: 4096, sha256: 'aud1', references: [] }],
  };
  const videoAsset: LibraryAsset = {
    id: 'VID1',
    name: 'Demo clip',
    modality: 'video',
    createdAt: 1,
    updatedAt: 1,
    currentVersionId: 'VID1-v1',
    versions: [{ id: 'VID1-v1', createdAt: 1, source: 'upload', filename: 'demo.mp4', mimeType: 'video/mp4', bytes: 8192, sha256: 'vid1', references: [] }],
  };
  records.set('AUD1', audioAsset);
  records.set('VID1', videoAsset);

  const rememberSound = vi.fn();
  const soundStudio = {
    destination: sceneDestination(studioScenes.find(scene => scene.id === 'speech')!),
    soundTab: 'dubbing' as const,
    draftKey: 'sound:dubbing',
    catalog: {
      catalog: {
        models: [speechModel],
        capabilities: liveCapabilities,
        status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
      },
      failed: false,
      retry: vi.fn(),
    },
    remember: rememberSound,
    chooseModel: vi.fn(),
  };

  await act(async () => root.render(
    <WorkspaceChromeContext.Provider value={chromeValue}>
      <AssetsPage active studio={soundStudio} />
    </WorkspaceChromeContext.Provider>,
  )); await flush();

  // Picking an image asset in Sound Studio is rejected with an audio/video message.
  await click('Choose an asset'); await flush();
  let dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Picture A"]')!.click()); await flush();
  await click('Use selected version');
  expect(document.body.textContent).toContain('Choose an audio or video asset.');
  expect(rememberSound.mock.lastCall?.[0].references).toEqual([]);

  // Picking an existing audio asset attaches cleanly without an image-format error.
  await click('Choose an asset'); await flush();
  dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Voiceover clip"]')!.click()); await flush();
  await click('Use selected version');
  expect(document.body.textContent).not.toContain('OpenDesign does not accept this reference image format.');
  expect(rememberSound.mock.lastCall?.[0].references).toEqual([
    { reference: { assetId: 'AUD1', versionId: 'AUD1-v1' }, name: 'Voiceover clip' },
  ]);

  // Video assets are also accepted when attaching a fresh dubbing source.
  await act(async () => root.unmount()); root = createRoot(container);
  const rememberVideo = vi.fn();
  await act(async () => root.render(
    <WorkspaceChromeContext.Provider value={chromeValue}>
      <AssetsPage active studio={{ ...soundStudio, draftKey: 'sound:dubbing-video', remember: rememberVideo }} />
    </WorkspaceChromeContext.Provider>,
  )); await flush();
  await click('Choose an asset'); await flush();
  dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Demo clip"]')!.click()); await flush();
  await click('Use selected version');
  expect(rememberVideo.mock.lastCall?.[0].references).toEqual([
    { reference: { assetId: 'VID1', versionId: 'VID1-v1' }, name: 'Demo clip' },
  ]);
});

it('uses backLabel and onBackToSource in AssetDetailWorkspace when opened from another surface', async () => {
  const onAssetRoute = vi.fn();
  const onBackToSource = vi.fn();
  await act(async () => root.render(
    <AssetsPage
      active
      routeId="A"
      routeVersion="A-v1"
      onAssetRoute={onAssetRoute}
      backLabel="Back to Super Agent"
      onBackToSource={onBackToSource}
    />,
  ));
  await flush();

  const backBtn = button('Back to Super Agent');
  expect(backBtn).toBeTruthy();
  await act(async () => backBtn!.click());
  expect(onBackToSource).toHaveBeenCalledTimes(1);
  expect(onAssetRoute).not.toHaveBeenCalledWith(null, null);
});

it('uploads a local file directly from the image composer flyout and filters the Image gallery by model and ratio', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const sunburst = {
    id: 'opendesign:gpt-image-2.6-sunburst', provider: 'opendesign', modelId: 'gpt-image-2.6-sunburst',
    label: 'GPT Image 2.6 Sunburst', modality: 'image' as const, mode: 'text-to-image', source: 'live' as const,
    supportsImageReference: true, maxInputImages: 16,
  };
  const wide = {
    ...fixture('wide-img'),
    name: 'Wide Banner',
    versions: [{
      ...fixture('wide-img').versions[0],
      model: sunburst.id,
      width: 1920,
      height: 1080,
      source: 'generated' as const,
    }],
  };
  const square = {
    ...fixture('sq-img'),
    name: 'Square Shot',
    versions: [{
      ...fixture('sq-img').versions[0],
      model: 'opendesign:seedream-5.5',
      width: 1024,
      height: 1024,
      source: 'generated' as const,
    }],
  };
  records.clear();
  records.set(wide.id, wide);
  records.set(square.id, square);
  const remember = vi.fn();
  const studio = {
    destination: mediaEditorDestination('text-to-image'),
    catalog: {
      catalog: { models: [sunburst], status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] } },
      failed: false, retry: vi.fn(),
    },
    remember,
    chooseModel: vi.fn(),
  };

  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();
  // Gallery opens directly with both assets visible, then Filter narrows to 16:9 only.
  expect(container.querySelectorAll('.om-gen-card')).toHaveLength(2);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Filter"]')!.click());
  const ratio169 = [...document.querySelectorAll<HTMLButtonElement>('.om-gen-filter-popover .om-option-pill')].find(btn => btn.textContent?.trim() === '16:9')!;
  await act(async () => ratio169.click());
  expect(container.querySelectorAll('.om-gen-card')).toHaveLength(1);
  expect(container.querySelector('.om-gen-filter-badge')?.textContent).toBe('1');
  const resetFilter = [...document.querySelectorAll<HTMLButtonElement>('.om-gen-filter-popover button')].find(btn => btn.textContent === 'Reset')!;
  await act(async () => resetFilter.click());
  expect(container.querySelectorAll('.om-gen-card')).toHaveLength(2);

  // Close filter popover, then open unified AssetPicker and upload a local file directly.
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Filter"]')!.click());
  await click('References'); await flush();
  const picker = document.querySelector<HTMLElement>('.om-asset-picker')!;
  expect(picker.querySelector('.om-picker-upload-tile')).not.toBeNull();
  expect(picker.querySelector('.om-asset-picker-toolbar')).toBeNull();
  const dialog = picker.closest('[role="dialog"]')!;
  expect(document.querySelector('.om-settings-backdrop')).toBeNull();
  expect(dialog.classList.contains('om-image-picker-flyout')).toBe(true);
  expect(picker.querySelector<HTMLElement>('.om-asset-grid')?.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))');
  const tabs = [...dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  expect(tabs.map(tab => tab.textContent)).toEqual(['Local upload', 'AI generated']);
  expect(tabs[0].getAttribute('aria-selected')).toBe('true');
  await act(async () => tabs[1].click()); await flush();
  expect(tabs[1].getAttribute('aria-selected')).toBe('true');
  expect(picker.querySelector('.om-picker-upload-tile')).toBeNull();
  expect(vi.mocked(assetRequest).mock.calls.some(([args]) => args.action === 'list' && args.source === 'generated' && args.modality === 'image')).toBe(true);
  const filterButton = [...picker.querySelectorAll('button')].find(item => item.textContent === 'Filter')!;
  await act(async () => filterButton.click()); await flush();
  const options = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
  expect(options.map(option => option.textContent)).toEqual(['Newest first', 'Oldest first', 'Name', 'Images']);
  await act(async () => options[1].click()); await flush();
  expect(vi.mocked(assetRequest).mock.calls.some(([args]) => args.source === 'generated' && args.sort === 'oldest')).toBe(true);
  await act(async () => tabs[0].click()); await flush();
  expect(picker.querySelector('.om-picker-upload-tile')).not.toBeNull();
  const uploaded = { ...fixture('picked-local'), name: 'Studio Ref' };
  vi.mocked(uploadLibraryAsset).mockResolvedValueOnce(uploaded);
  const pickerInput = picker.querySelector<HTMLInputElement>('input[data-picker-upload="true"]')!;
  const localFile = new File(['png'], 'ref.png', { type: 'image/png' });
  Object.defineProperty(pickerInput, 'files', { configurable: true, value: [localFile] });
  await act(async () => pickerInput.dispatchEvent(new Event('change', { bubbles: true }))); await flush();
  expect(remember.mock.lastCall?.[0].references).toEqual([
    { name: uploaded.name, reference: { assetId: uploaded.id, versionId: uploaded.currentVersionId } },
  ]);
});

it('keeps video view tabs in the right panel when the workspace offers a header slot', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { MediaTabsHost } = await import('./MediaTabsHost');
  const host = document.createElement('div');
  const studio = {
    destination: mediaEditorDestination('text-to-video'),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    remember: vi.fn(), chooseModel: vi.fn(), setSceneTabsHost: vi.fn(),
  };
  await act(async () => root.render(
    <MediaTabsHost.Provider value={host}><AssetsPage active studio={studio} /></MediaTabsHost.Provider>,
  ));
  await flush();
  const tabs = container.querySelector('.om-assets-main > .om-studio-bar-views .om-choice-tabs');
  expect(tabs?.contains(button('Generations'))).toBe(true);
  expect(host.childElementCount).toBe(0);
  expect(container.querySelector('.om-video-panel-modes')).toBeNull();
});

it('opens video reference assets next to the creator without a backdrop and dismisses the panel independently', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const studio = {
    destination: mediaEditorDestination('text-to-video'),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    remember: vi.fn(), chooseModel: vi.fn(),
  };
  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();
  await click('References');
  const flyout = document.querySelector<HTMLElement>('.om-video-picker-flyout')!;
  expect(container.querySelector('.om-creator-pane .om-video-picker-anchor')).not.toBeNull();
  expect(document.querySelector('.om-settings-backdrop')).toBeNull();
  expect(flyout.querySelector<HTMLElement>('.om-asset-grid')?.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))');
  await act(async () => flyout.querySelector<HTMLButtonElement>('[data-tab-id="generated"]')!.click());
  expect(flyout.isConnected).toBe(true);
  await act(async () => flyout.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
  expect(document.querySelector('.om-video-picker-flyout')).toBeNull();
  expect(container.querySelector('.om-creator-pane')).not.toBeNull();
});

it('extracts a video last frame from the Video Generations card and loads it as first_frame', async () => {
  const { captureVideoLastFrame } = await import('./videoLastFrame');
  const { mediaEditorDestination } = await import('./creativeStudios');
  const clip: LibraryAsset = {
    id: 'vid-clip-1',
    name: 'Orbit Shot',
    modality: 'video',
    createdAt: 1000,
    updatedAt: 1000,
    currentVersionId: 'vid-v1',
    versions: [{
      id: 'vid-v1',
      createdAt: 1000,
      source: 'generate',
      filename: 'orbit.mp4',
      mimeType: 'video/mp4',
      bytes: 8000,
      sha256: 'vidsha',
      width: 1280,
      height: 720,
      duration: 5,
      prompt: '360 orbit',
      references: [],
    }],
  };
  records.set(clip.id, clip);
  const extractedAsset = { ...fixture('last-frame-1'), name: 'Orbit Shot Last Frame' };
  vi.mocked(uploadLibraryAsset).mockResolvedValueOnce(extractedAsset);

  const remember = vi.fn();
  const studio = {
    destination: mediaEditorDestination('text-to-video'),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    remember,
    chooseModel: vi.fn(),
  };

  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();
  await click('Generations'); await flush();
  const continueBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Continue from last frame"]')!;
  expect(continueBtn).not.toBeNull();
  await act(async () => continueBtn.click()); await flush();

  expect(captureVideoLastFrame).toHaveBeenCalledWith(
    '/motion-api/assets/vid-clip-1/versions/vid-v1/file',
    'Orbit Shot',
  );
  expect(uploadLibraryAsset).toHaveBeenCalledTimes(1);
  expect(remember.mock.lastCall?.[0].references).toEqual([
    { name: extractedAsset.name, reference: { assetId: extractedAsset.id, versionId: extractedAsset.currentVersionId, role: 'first_frame' } },
  ]);
});

registerFrameUploadCases(() => ({
  root, container, flush, layout: lastComposerLayout,
  uploadReference: lastComposerOnUploadReference!,
  uploadFiles: lastComposerOnUploadFiles!,
}));

it('opens Community showcase inside Image and Video generators, syncs composer models, and remixes templates in place', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-14T12:00:00+08:00'));
  try {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const gptFlare = {
    id: 'account:gpt-image-2.6-flare',
    provider: 'account',
    modelId: 'gpt-image-2.6-flare',
    label: 'GPT Image 2.6 Flare',
    modality: 'image' as const,
    mode: 'text-to-image',
    source: 'catalog' as const,
  };
  const nanoBanana3 = {
    id: 'opendesign:nano-banana-3',
    provider: 'opendesign',
    modelId: 'nano-banana-3',
    label: 'Nano Banana 3',
    modality: 'image' as const,
    mode: 'text-to-image',
    source: 'catalog' as const,
  };
  const chooseImageModel = vi.fn();
  const selectImageTab = vi.fn();
  const rememberImage = vi.fn();
  const imageStudio = {
    destination: mediaEditorDestination('text-to-image'),
    initialTab: 'community' as const,
    communityHub: 'gpt-image-2-6' as const,
    onSelectStudioTab: selectImageTab,
    catalog: {
      catalog: {
        models: [gptFlare, nanoBanana3],
        status: {
          routes: {},
          providers: [
            { id: 'opendesign', label: 'OpenDesign Cloud', available: true },
            { id: 'account', label: 'OpenDesign', available: true },
          ],
        },
      },
      failed: false,
      retry: vi.fn(),
    },
    remember: rememberImage,
    chooseModel: chooseImageModel,
  };

  await act(async () => root.render(<AssetsPage key="img-community" active studio={imageStudio} />));
  await act(async () => { await vi.dynamicImportSettled(); });
  await flush();

  const headingTabs = [...container.querySelectorAll<HTMLButtonElement>('.om-assets-heading .om-choice-tabs button')];
  expect(headingTabs.map(tab => tab.textContent)).toEqual(['How it works', 'Generations', 'Community']);
  expect(headingTabs[2].getAttribute('aria-pressed')).toBe('true');

  // Auto-selects the GPT Image composer model matching the initial hub.
  expect(chooseImageModel).toHaveBeenCalledWith(gptFlare.id, true);
  expect(container.querySelector('.om-studio-community')?.getAttribute('data-hub')).toBe('gpt-image-2-6');

  const modelTabs = [...container.querySelectorAll<HTMLButtonElement>('.om-studio-community-model-tab')];
  expect(modelTabs.map(tab => tab.textContent)).toEqual(['All models', 'Nano Banana 3', 'GPT Image 2.0']);
  expect(modelTabs[2].getAttribute('data-active')).toBe('true');

  // Smooth scrolling down the Image Community masonry wall auto-collapses the floating dock.
  expect(lastComposerCanCollapseDock).toBe(true);
  expect(lastComposerDockCollapsed).toBe(false);
  const communityMainEl = container.querySelector<HTMLElement>('.om-assets-main')!;
  Object.defineProperty(communityMainEl, 'scrollTop', { configurable: true, writable: true, value: 0 });
  for (const nextTop of [24, 48, 72, 92, 95]) {
    communityMainEl.scrollTop = nextTop;
    await act(async () => communityMainEl.dispatchEvent(new Event('scroll')));
  }
  expect(lastComposerDockCollapsed).toBe(true);
  expect(container.querySelector('.om-image-dock-shell')?.getAttribute('data-collapsed')).toBe('true');

  // Switching to Nano Banana 3 filter tab updates the showcase wall without changing the composer model.
  chooseImageModel.mockClear();
  await act(async () => modelTabs[1].click());
  await flush();
  expect(selectImageTab).toHaveBeenCalledWith('community', 'nano-banana-3', true);
  expect(chooseImageModel).not.toHaveBeenCalled();
  expect(container.querySelector('.om-studio-community')?.getAttribute('data-hub')).toBe('nano-banana-3');

  // Remixing a template expands the dock, switches to that template's model, and populates prompt/aspect.
  const firstRemix = container.querySelector<HTMLButtonElement>('.om-hub-showcase-cta');
  expect(firstRemix).not.toBeNull();
  await act(async () => firstRemix!.click());
  await flush();
  expect(lastComposerDockCollapsed).toBe(false);
  expect(chooseImageModel).toHaveBeenLastCalledWith(nanoBanana3.id, true);
  expect(rememberImage.mock.lastCall?.[0].prompt.length).toBeGreaterThan(0);
  expect(rememberImage.mock.lastCall?.[0].shotPreferences?.aspect).toBeTruthy();

  // Generations keeps the current Image Studio gallery header after leaving Community.
  await act(async () => headingTabs[1].click());
  await flush();
  const generationsHeading = container.querySelector('.om-assets-main > header.om-assets-heading');
  expect(generationsHeading).not.toBeNull();
  expect(button('Generations').getAttribute('aria-pressed')).toBe('true');
  expect([...generationsHeading!.querySelectorAll<HTMLButtonElement>('.om-choice-tabs button')].map(tab => tab.textContent)).toEqual(['How it works', 'Generations', 'Community']);

  // Video studio with Happywan hub keeps composer model stable when browsing model tabs, and switches on remix.
  const videoModel = (provider: string, modelId: string, label: string) => ({
    id: `${provider}:${modelId}`,
    provider,
    modelId,
    label,
    modality: 'video' as const,
    mode: 'text-to-video',
    source: 'catalog' as const,
  });
  const seedanceModel = videoModel('account', 'doubao-seedance-2-5-260628', 'Seedance 2.5');
  const seedance26Model = videoModel('account', 'doubao-seedance-2-6', 'Seedance 2.6');
  const happywanModel = videoModel('opendesign', 'happywan', 'HappyWan');
  const chooseVideoModel = vi.fn();
  const videoStudio = {
    destination: mediaEditorDestination('text-to-video'),
    initialTab: 'community' as const,
    communityHub: 'happywan' as const,
    onSelectStudioTab: vi.fn(),
    catalog: {
      catalog: {
        models: [seedanceModel, happywanModel, seedance26Model],
        status: {
          routes: {},
          providers: [
            { id: 'opendesign', label: 'OpenDesign Cloud', available: true },
            { id: 'account', label: 'OpenDesign', available: true },
          ],
        },
      },
      failed: false,
      retry: vi.fn(),
    },
    remember: vi.fn(),
    chooseModel: chooseVideoModel,
  };
  await act(async () => root.render(<AssetsPage key="vid-community" active studio={videoStudio} />));
  await act(async () => { await vi.dynamicImportSettled(); });
  await flush();

  expect(chooseVideoModel).toHaveBeenCalledWith(happywanModel.id, true);
  const videoModelTabs = [...container.querySelectorAll<HTMLButtonElement>('.om-studio-community-model-tab')];
  expect(videoModelTabs.map(tab => tab.textContent)).toEqual(['All models', 'HappyWan', 'Seedance 2.5', 'Gemini 4 Neon', 'Seedance 2.6']);
  const browse = async (index: number, hubId: string) => {
    chooseVideoModel.mockClear();
    await act(async () => videoModelTabs[index].click());
    await flush();
    expect(chooseVideoModel).not.toHaveBeenCalled();
    expect(container.querySelector('.om-studio-community')?.getAttribute('data-hub')).toBe(hubId);
  };
  const remixFirst = async (modelId: string) => {
    const remix = container.querySelector<HTMLButtonElement>('.om-hub-showcase-cta');
    expect(remix).not.toBeNull();
    await act(async () => remix!.click());
    await flush();
    expect(chooseVideoModel).toHaveBeenCalledWith(modelId, true);
  };
  await browse(2, 'seedance-2-5');
  // Seedance 2.5 shows the current Year-End offer inside the in-studio Community showcase.
  const bfPill = container.querySelector<HTMLAnchorElement>('.om-hub-promo-pill');
  expect(bfPill).not.toBeNull();
  expect(bfPill!.textContent).toContain('Up to 60% Off');
  expect(bfPill!.href).toContain('od_entry_source=model_hub_bf_pill');
  expect(bfPill!.href).toContain('od_campaign_id=year_end_2026');
  await remixFirst(seedanceModel.id);
  await browse(3, 'gemini-4');
  expect(container.querySelectorAll('.om-hub-showcase-card').length).toBeGreaterThan(50);
  await browse(4, 'seedance-2-6');
  await remixFirst(seedance26Model.id);
  expect(videoStudio.remember.mock.lastCall?.[0].prompt.length).toBeGreaterThan(0);
  expect(videoStudio.remember.mock.lastCall?.[0].source.hubId).toBe('seedance-2-6');

  // Cold-loading / reloading a shared Community URL with an explicit model keeps that model instead of overriding from hub.
  const preserveModel = vi.fn();
  await act(async () => root.render(<AssetsPage
    key="reload-explicit-model"
    active
    studio={{
      destination: mediaEditorDestination('text-to-image', gptFlare.id),
      initialTab: 'community',
      communityHub: 'nano-banana-3',
      catalog: imageStudio.catalog,
      remember: vi.fn(),
      chooseModel: preserveModel,
    }}
  />));
  await flush();
  expect(preserveModel).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('keeps curated studio backgrounds for Model Hub remix drafts and collapses the Image dock on gallery scroll', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const generatedImg: LibraryAsset = {
    id: 'img-gen-1',
    name: 'Emerald Bottle',
    modality: 'image',
    createdAt: 2000,
    updatedAt: 2000,
    currentVersionId: 'img-gen-v1',
    versions: [{
      id: 'img-gen-v1',
      createdAt: 2000,
      source: 'generate',
      filename: 'bottle.png',
      mimeType: 'image/png',
      bytes: 2048,
      sha256: 'imgsha',
      width: 1024,
      height: 1024,
      prompt: 'Emerald bottle',
      references: [],
    }],
  };
  records.clear();
  records.set(generatedImg.id, generatedImg);

  const studio = {
    destination: mediaEditorDestination('text-to-image'),
    initialDraft: {
      modality: 'image' as const,
      prompt: 'Couture portrait from hub template',
      guideExample: { title: 'Couture Template', prompt: 'Couture portrait from hub template', poster: '/hub-template.jpg' },
      references: [],
    },
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    remember: vi.fn(),
    chooseModel: vi.fn(),
  };

  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();
  // Model Hub remix draft stays on the Generations gallery instead of hijacking the background with the template card.
  expect(container.querySelector('[data-remix-guide="true"]')).toBeNull();
  expect(container.querySelectorAll('.om-gen-card')).toHaveLength(1);
  expect(lastComposerCanCollapseDock).toBe(true);
  expect(lastComposerDockCollapsed).toBe(false);

  // Scrolling down the Generations gallery auto-collapses the floating dock.
  const mainEl = container.querySelector<HTMLElement>('.om-assets-main')!;
  Object.defineProperty(mainEl, 'scrollTop', { configurable: true, writable: true, value: 160 });
  await act(async () => mainEl.dispatchEvent(new Event('scroll')));
  expect(lastComposerDockCollapsed).toBe(true);
  expect(container.querySelector('.om-image-dock-shell')?.getAttribute('data-collapsed')).toBe('true');

  // Manually expanding holds against small jitter scroll until scrolling further down, and resets at top.
  await act(async () => lastComposerOnDockCollapsedChange?.(false));
  expect(lastComposerDockCollapsed).toBe(false);
  mainEl.scrollTop = 180;
  await act(async () => mainEl.dispatchEvent(new Event('scroll')));
  expect(lastComposerDockCollapsed).toBe(false);

  mainEl.scrollTop = 260;
  await act(async () => mainEl.dispatchEvent(new Event('scroll')));
  expect(lastComposerDockCollapsed).toBe(true);

  mainEl.scrollTop = 0;
  await act(async () => mainEl.dispatchEvent(new Event('scroll')));
  expect(lastComposerDockCollapsed).toBe(false);

  // Switching to How it works renders the curated 5-card exhibition, never the single template override.
  await click('How it works'); await flush();
  expect(container.querySelector('[data-remix-guide="true"]')).toBeNull();
  expect(container.querySelector('.om-canvas-deck[data-curated="true"]')).not.toBeNull();
});

it('uses WebP thumbnails, fetch priority tiers, and /file fallback in the Image Generation Gallery while keeping lightbox and downloads full-resolution', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  records.clear();
  for (let i = 1; i <= 8; i++) {
    const isSvg = i === 7;
    const isGif = i === 8;
    const ext = isSvg ? 'svg' : isGif ? 'gif' : 'png';
    const mimeType = isSvg ? 'image/svg+xml' : isGif ? 'image/gif' : 'image/png';
    records.set(`img-${i}`, {
      id: `img-${i}`,
      name: `Image ${i}`,
      modality: 'image',
      createdAt: 10_000 - i * 100,
      updatedAt: 10_000 - i * 100,
      currentVersionId: `img-v${i}`,
      versions: [{
        id: `img-v${i}`,
        createdAt: 10_000 - i * 100,
        source: 'generated',
        filename: `img-${i}.${ext}`,
        mimeType,
        bytes: 4_000_000,
        sha256: `sha-${i}`,
        width: 1536,
        height: 1536,
        prompt: `Prompt ${i}`,
        references: [],
      }],
    });
  }

  const studio = {
    destination: mediaEditorDestination('text-to-image'),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    remember: vi.fn(),
    chooseModel: vi.fn(),
  };

  await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();
  const imgs = [...container.querySelectorAll<HTMLImageElement>('.om-gen-card .om-gen-open img')];
  expect(imgs).toHaveLength(8);

  // Raster cards default to w640_webp thumbnails; SVG and GIF stay on /file.
  expect(imgs[0].getAttribute('src')).toBe('/motion-api/assets/img-1/versions/img-v1/thumbnail?spec=w640_webp');
  expect(imgs[5].getAttribute('src')).toBe('/motion-api/assets/img-6/versions/img-v6/thumbnail?spec=w640_webp');
  expect(imgs[6].getAttribute('src')).toBe('/motion-api/assets/img-7/versions/img-v7/file');
  expect(imgs[7].getAttribute('src')).toBe('/motion-api/assets/img-8/versions/img-v8/file');

  // Above-the-fold first row is eager + high priority; below-the-fold cards are lazy + low priority.
  for (let i = 0; i < 4; i++) {
    expect(imgs[i].getAttribute('loading')).toBe('eager');
    expect(imgs[i].getAttribute('fetchpriority')).toBe('high');
  }
  expect(imgs[4].getAttribute('loading')).toBe('eager');
  expect(imgs[6].getAttribute('loading')).toBe('lazy');
  expect(imgs[6].getAttribute('fetchpriority')).toBe('low');

  // Download links and Lightbox preview stay on the full-resolution /file endpoint.
  const firstDownload = container.querySelector<HTMLAnchorElement>('.om-gen-card a[download]')!;
  expect(firstDownload.getAttribute('href')).toBe('/motion-api/assets/img-1/versions/img-v1/file?download=1');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-gen-card .om-gen-open')!.click()); await flush();
  expect(container.querySelector('.om-gen-lightbox img')?.getAttribute('src')).toBe('/motion-api/assets/img-1/versions/img-v1/file');
  await click('Close');

  // Switching to Large preview upgrades thumbnails to w960_webp.
  await click('Large preview');
  expect(container.querySelectorAll<HTMLImageElement>('.om-gen-card .om-gen-open img')[0].getAttribute('src')).toBe(
    '/motion-api/assets/img-1/versions/img-v1/thumbnail?spec=w960_webp',
  );

  // A thumbnail load error falls back to the original /file URL for that version.
  const firstImg = container.querySelectorAll<HTMLImageElement>('.om-gen-card .om-gen-open img')[0];
  await act(async () => firstImg.dispatchEvent(new Event('error')));
  expect(container.querySelectorAll<HTMLImageElement>('.om-gen-card .om-gen-open img')[0].getAttribute('src')).toBe(
    '/motion-api/assets/img-1/versions/img-v1/file',
  );
});

it('reopens AI Create with the persisted cloud library draft after sign-in and clears it once created', async () => {
  setCachedCloudDisklessMode(true);
  savePersistedStudioDraft('assets/create', { modality: 'image', prompt: 'Retro pixel sword', references: [] });
  try {
    await render();
    const draftInput = container.querySelector<HTMLInputElement>('[aria-label="Creation draft"]');
    expect(draftInput).not.toBeNull();
    expect(draftInput?.dataset.prompt).toBe('Retro pixel sword');
    await act(async () => {
      lastComposerOnCreated?.({
        id: 'job-created-1',
        modality: 'image',
        prompt: 'Retro pixel sword',
        model: 'opendesign:gpt-image-2.6-flare',
        state: 'queued',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        libraryAssets: [],
      } as unknown as import('../../../shared/gateway').GenerationJob);
    });
    expect(readPersistedStudioDrafts()['assets/create']).toBeUndefined();
  } finally {
    clearPersistedStudioDraft('assets/create');
    setCachedCloudDisklessMode(null);
  }
});

it('restores the persisted cloud library draft when cloud mode resolves asynchronously after mount', async () => {
  setCachedCloudDisklessMode(false);
  savePersistedStudioDraft('assets/create', { modality: 'image', prompt: 'Async cloud draft', references: [] });
  try {
    await render();
    expect(container.querySelector('[aria-label="Creation draft"]')).toBeNull();
    await act(async () => {
      setCachedCloudDisklessMode(true);
    });
    const draftInput = container.querySelector<HTMLInputElement>('[aria-label="Creation draft"]');
    expect(draftInput).not.toBeNull();
    expect(draftInput?.dataset.prompt).toBe('Async cloud draft');
  } finally {
    clearPersistedStudioDraft('assets/create');
    setCachedCloudDisklessMode(null);
  }
});

it('still refreshes a stale cached library after a failed search when initial jobs hydration reports an unseen completed output', async () => {
  const { invalidateAssetListCache, runCachedAssetList } = await import('./assetCache');
  const { setClientCacheOverrideForTest } = await import('../utils/clientCacheMode');
  setClientCacheOverrideForTest(true);
  invalidateAssetListCache();
  try {
    const staleAsset = fixture('A');
    const newlyCompleted = fixture('NEW');
    newlyCompleted.updatedAt = 2;
    newlyCompleted.createdAt = 2;
    await runCachedAssetList(
      { trash: false, query: '', sort: 'newest', offset: 0, limit: 40 },
      async () => ({ assets: [staleAsset], total: 1, nextOffset: null }),
    );
    records = new Map([[staleAsset.id, staleAsset], [newlyCompleted.id, newlyCompleted]]);

    const jobsDeferred = deferred<{ jobs: import('../../../shared/gateway').GenerationJob[] }>();
    const searchFailure = deferred<{ assets: LibraryAsset[]; total: number; nextOffset: null }>();
    let jobsPollCount = 0;
    vi.mocked(assetRequest).mockImplementation(async args => {
      if (args.action === 'jobs') {
        jobsPollCount++;
        if (jobsPollCount === 1) return jobsDeferred.promise;
        return {
          jobs: [{
            id: 'job-new-complete',
            modality: 'image',
            prompt: 'Fresh output',
            state: 'completed',
            model: { id: 'builtin:img', provider: 'builtin', modelId: 'img', label: 'Img', modality: 'image', source: 'live', mode: 'text-to-image' },
            parameters: {},
            requestHash: 'hash-new-complete',
            phase: 'completed',
            assets: [],
            libraryAssets: [{ assetId: newlyCompleted.id, versionId: newlyCompleted.currentVersionId }],
            createdAt: 2,
            updatedAt: 2,
          }],
        };
      }
      if (args.action === 'list') {
        if (String(args.query ?? '').trim()) return searchFailure.promise;
        const assets = [...records.values()];
        return { assets: structuredClone(assets), total: assets.length, nextOffset: null };
      }
      throw new Error(`Unexpected action ${args.action}`);
    });

    await act(async () => root.render(<AssetsPage active />));
    await flush();
    expect(container.querySelector('.om-asset-results')?.textContent).toContain('Picture A');

    // Trigger a search that fails BEFORE the initial jobs hydration settles.
    const input = container.querySelector<HTMLInputElement>('[aria-label="Search library assets"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'missing.png');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await act(async () => searchFailure.reject(new Error('offline')));
    await flush();
    expect(container.querySelector('.om-asset-results')?.textContent).toContain('Could not load assets');

    // Now the initial jobs hydration arrives with a completed output missing from the cached list.
    await act(async () => {
      jobsDeferred.resolve({
        jobs: [{
          id: 'job-new-complete',
          modality: 'image',
          prompt: 'Fresh output',
          state: 'completed',
          model: { id: 'builtin:img', provider: 'builtin', modelId: 'img', label: 'Img', modality: 'image', source: 'live', mode: 'text-to-image' },
          parameters: {},
          requestHash: 'hash-new-complete',
          phase: 'completed',
          assets: [],
          libraryAssets: [{ assetId: newlyCompleted.id, versionId: newlyCompleted.currentVersionId }],
          createdAt: 2,
          updatedAt: 2,
        }],
      });
    });
    await flush();

    // Clearing the search must bypass the stale cache and render the newly completed asset.
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    expect(container.querySelector('.om-asset-results')?.textContent).toContain('Picture NEW');
  } finally {
    invalidateAssetListCache();
    setClientCacheOverrideForTest(null);
  }
});

it('keeps sidebar composer layout and visible edit job tracking inside Image Studio asset detail', async () => {
  const { findMediaStudio } = await import('../../../shared/studio-catalog');
  const { studioDestination } = await import('./creativeStudios');
  const puppy = fixture('puppy');
  puppy.name = 'Generate a puppy';
  puppy.versions[0].source = 'generation';
  puppy.versions[0].prompt = 'Generate a puppy';
  records.clear();
  records.set(puppy.id, puppy);

  let polledJobs: import('../../../shared/gateway').GenerationJob[] = [];
  const baseImpl = vi.mocked(assetRequest).getMockImplementation()!;
  vi.mocked(assetRequest).mockImplementation(async args => {
    if (args.action === 'jobs') return { jobs: structuredClone(polledJobs) };
    return baseImpl(args);
  });

  const studio = {
    destination: studioDestination(findMediaStudio('design')!, 'text-to-image'),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    remember: vi.fn(),
    chooseModel: vi.fn(),
  };

  await act(async () => root.render(<AssetsPage active studio={studio} />));
  await flush();
  await act(async () => { container.querySelector<HTMLButtonElement>('.om-gen-open')!.click(); });
  await flush();
  await click('Asset details');
  await click('Edit as new version');

  // Inside AssetDetailWorkspace, Image Studio must use the sidebar composer layout and keep live job tracking visible.
  expect(lastComposerLayout).toBe('sidebar');
  expect(lastShowCurrentJob).toBe(true);

  const editJob: import('../../../shared/gateway').GenerationJob = {
    id: 'job-husky',
    requestId: 'req-husky',
    modality: 'image',
    prompt: 'Generate a husky',
    state: 'running',
    model: { id: 'opendesign:gpt-image-2', label: 'GPT Image 2', provider: 'opendesign' },
    library: { assetId: puppy.id, parentVersionId: puppy.currentVersionId, createNew: false, references: [{ assetId: puppy.id, versionId: puppy.currentVersionId }] },
    createdAt: 500,
    updatedAt: 500,
  };
  polledJobs = [editJob];
  await act(async () => {
    lastComposerOnCreated?.(editJob);
  });
  await flush();
  expect(lastShowCurrentJob).toBe(true);

  // Closing the right-side editor keeps the edit job status card visible in the Asset Detail inspector.
  await act(async () => {
    lastComposerOnClose?.();
  });
  await flush();
  const activity = container.querySelector('.om-asset-inspector .om-creation-job');
  expect(activity).not.toBeNull();
  expect(activity?.textContent).toContain('Generate a husky');

  // Once the edit completes as V2, clicking View asset switches the detail viewer from V1 to V2.
  const v2Id = 'puppy-v2';
  const updatedPuppy: LibraryAsset = {
    ...structuredClone(puppy),
    updatedAt: 600,
    currentVersionId: v2Id,
    versions: [
      ...structuredClone(puppy.versions),
      {
        id: v2Id,
        createdAt: 600,
        source: 'generated',
        parentVersionId: puppy.currentVersionId,
        prompt: 'Generate a husky',
        filename: 'husky.png',
        mimeType: 'image/png',
        bytes: 2048,
        sha256: 'husky',
        references: [{ assetId: puppy.id, versionId: puppy.currentVersionId }],
      },
    ],
  };
  records.set(puppy.id, updatedPuppy);
  polledJobs = [{
    ...editJob,
    state: 'completed',
    updatedAt: 600,
    libraryAssets: [{ assetId: puppy.id, versionId: v2Id }],
  }];
  await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
  await flush();

  const viewResultBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-asset-inspector button')].find(node => node.textContent?.includes('View asset'));
  expect(viewResultBtn).toBeDefined();
  await act(async () => viewResultBtn!.click());
  await flush();
  expect(container.querySelector('.om-asset-workspace-header .om-badge')?.textContent).toBe('V2');
  expect(container.querySelector('.om-asset-inspector .om-creation-job')).toBeNull();
});

it('remixes Community templates into their destination scene with a fresh draft and guards multi-reference fallback matching', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const nanoBanana3 = {
    id: 'opendesign:nano-banana-3',
    provider: 'opendesign',
    modelId: 'nano-banana-3',
    label: 'Nano Banana 3',
    modality: 'image' as const,
    mode: 'text-to-image',
    source: 'catalog' as const,
    supportsImageReference: true,
    maxInputImages: 1,
  };
  const existingAsset = fixture('edit-target');
  const twoRefs = [
    { reference: { assetId: 'ref-a', versionId: 'v1' }, name: 'Ref A' },
    { reference: { assetId: 'ref-b', versionId: 'v1' }, name: 'Ref B' },
  ];

  // 1. Starting from image-edit with active edit target, references, and stale capability options:
  // banner arrival must not pin a 1-ref fallback model for a 2-ref draft, and remix routes to text-to-image with a fresh draft.
  const reuseInScene = vi.fn();
  const chooseModel = vi.fn();
  await act(async () => root.render(<AssetsPage key="community-cross-scene" active studio={{
    destination: mediaEditorDestination('image-edit'),
    initialTab: 'community',
    communityHub: 'nano-banana-3',
    initialDraft: {
      modality: 'image',
      prompt: 'Old edit prompt',
      target: { asset: existingAsset, versionId: existingAsset.currentVersionId },
      references: twoRefs,
      capabilityOptions: { style: 'vivid' },
      relight: { lightDirection: 'left', temperature: 'warm', mood: 'cinematic' },
    },
    catalog: {
      catalog: {
        models: [nanoBanana3],
        status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
      },
      failed: false,
      retry: vi.fn(),
    },
    remember: vi.fn(),
    chooseModel,
    reuseInScene,
  }} />));
  await act(async () => { await vi.dynamicImportSettled(); });
  await flush();

  expect(chooseModel).not.toHaveBeenCalled();
  const remixBtn = container.querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!;
  expect(remixBtn).not.toBeNull();
  await act(async () => remixBtn.click());
  await flush();

  expect(reuseInScene).toHaveBeenCalledTimes(1);
  const [nextSceneId, nextDraft, nextModel] = reuseInScene.mock.calls[0];
  expect(nextSceneId).toBe('text-to-image');
  expect(nextModel).toBe(nanoBanana3.id);
  expect(nextDraft).toMatchObject({
    modality: 'image',
    model: nanoBanana3.id,
    references: [],
    source: { hubId: 'nano-banana-3', promptEdited: false },
  });
  expect(nextDraft.prompt.length).toBeGreaterThan(0);
  expect(nextDraft.target).toBeUndefined();
  expect(nextDraft.capabilityOptions).toBeUndefined();
  expect(nextDraft.relight).toBeUndefined();

  // 2. Starting on text-to-image with an active edit target and references:
  // remix replaces the draft in place cleanly without carrying over target or references.
  const rememberSameScene = vi.fn();
  await act(async () => root.render(<AssetsPage key="community-same-scene" active studio={{
    destination: mediaEditorDestination('text-to-image'),
    initialTab: 'community',
    communityHub: 'nano-banana-3',
    initialDraft: {
      modality: 'image',
      prompt: 'Old target prompt',
      target: { asset: existingAsset, versionId: existingAsset.currentVersionId },
      references: twoRefs,
    },
    catalog: {
      catalog: {
        models: [nanoBanana3],
        status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
      },
      failed: false,
      retry: vi.fn(),
    },
    remember: rememberSameScene,
    chooseModel: vi.fn(),
  }} />));
  await act(async () => { await vi.dynamicImportSettled(); });
  await flush();

  const sameSceneRemix = container.querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!;
  await act(async () => sameSceneRemix.click());
  await flush();
  const savedDraft = rememberSameScene.mock.lastCall?.[0];
  expect(savedDraft?.target).toBeUndefined();
  expect(savedDraft?.references).toEqual([]);
  expect(savedDraft?.model).toBe(nanoBanana3.id);
  expect(savedDraft?.batchCount).toBeUndefined();
});

it('keeps Nano Banana 3 unpinned on cloud Community arrivals/remixes and switches mobileView when selecting studio tabs', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { findModelHub } = await import('./modelHubs');
  accountState = 'signed-out';
  const { guestMediaCatalog } = await import('./guestMediaCatalog');
  const nb3Lite = guestMediaCatalog.models.find(model => model.modelId === 'nano-banana-3-lite')!;
  expect(nb3Lite.source).toBe('builtin');
  setCachedCloudDisklessMode(true);
  try {
    const chooseModel = vi.fn();
    const remember = vi.fn();
    await act(async () => root.render(<AssetsPage key="cloud-nb3-community" active studio={{
      destination: mediaEditorDestination('text-to-image'),
      guestPreview: true,
      initialTab: 'community',
      communityHub: 'nano-banana-3',
      communityHubArrival: 1,
      initialDraft: { modality: 'image', prompt: 'Old prompt', batchCount: 4, references: [] },
      catalog: {
        catalog: {
          models: [nb3Lite],
          status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true, mediaEntitlement: 'not-included' }] },
        },
        failed: false,
        retry: vi.fn(),
      },
      remember,
      chooseModel,
    }} />));
    await act(async () => { await vi.dynamicImportSettled(); });
    await flush();

    // Banner arrival must never pin opendesign:nano-banana-3-lite into URL or draft.model.
    expect(chooseModel).not.toHaveBeenCalled();
    expect(remember.mock.lastCall?.[0]).toMatchObject({ preferredModel: 'hub:nano-banana-3', model: undefined });
    // Public previews identify the hub, not a runnable variant or a personal grant.
    const header = container.querySelector('.om-studio-community .om-hub-editorial-title-block')!;
    expect(header.querySelector('h2')?.textContent).toBe('Nano Banana 3');
    expect(header.querySelector('p')?.textContent).toBe(findModelHub('nano-banana-3')!.summary);
    expect(header.textContent).not.toContain('Nano Banana 3 Lite generates 1K images');
    expect(header.textContent).not.toContain('Standard Free signup gift');
    expect(header.textContent).not.toContain('Shared signup gift remaining:');

    // Same-scene remix clears batchCount and keeps preferredModel='hub:nano-banana-3' without pinning Lite.
    const remixBtn = container.querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!;
    expect(remixBtn).not.toBeNull();
    await act(async () => remixBtn.click());
    await flush();
    const remixed = remember.mock.lastCall?.[0];
    expect(remixed?.preferredModel).toBe('hub:nano-banana-3');
    expect(remixed?.model).toBeUndefined();
    expect(remixed?.batchCount).toBeUndefined();
    expect(chooseModel).not.toHaveBeenCalled();

    // Switching studio view tabs reveals the library/main pane on narrow screens.
    const pageEl = container.querySelector<HTMLElement>('.om-assets-page')!;
    expect(pageEl.dataset.mobileView).toBe('create');
    const generationsTab = [...container.querySelectorAll<HTMLButtonElement>('.om-choice-tabs button')]
      .find(btn => btn.textContent?.includes('Generations'))!;
    expect(generationsTab).not.toBeUndefined();
    await act(async () => generationsTab.click());
    await flush();
    expect(pageEl.dataset.mobileView).toBe('library');
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it('keeps hub: preferredModel out of AssetDraft.model when same-scene Community remix has no catalog match', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const chooseModel = vi.fn();
  const remember = vi.fn();
  await act(async () => root.render(<AssetsPage key="community-unmatched-hub-pref" active studio={{
    destination: mediaEditorDestination('text-to-image'),
    initialTab: 'community',
    communityHub: 'gpt-image-2-6',
    initialDraft: { modality: 'image', prompt: 'Old prompt', preferredModel: 'hub:nano-banana-3', references: [] },
    catalog: {
      catalog: undefined,
      failed: false,
      retry: vi.fn(),
    },
    remember,
    chooseModel,
  }} />));
  await act(async () => { await vi.dynamicImportSettled(); });
  await flush();

  const remixBtn = container.querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!;
  expect(remixBtn).not.toBeNull();
  await act(async () => remixBtn.click());
  await flush();

  const remixed = remember.mock.lastCall?.[0];
  expect(remixed?.model).toBeUndefined();
  expect(remixed?.preferredModel).toBe('hub:nano-banana-3');
  expect(chooseModel).not.toHaveBeenCalled();
});

it('defaults cloud guests on Video non-landing sub-scenes to the guide instead of a login lock screen', async () => {
  setCachedCloudDisklessMode(true);
  accountState = 'signed-out';
  records.clear();
  try {
    const { mediaEditorDestination } = await import('./creativeStudios');
    const videoSubScene = { ...mediaEditorDestination('image-to-video'), landing: false };
    await act(async () => root.render(<AssetsPage key="video-subscene-guest" active studio={{
      destination: videoSubScene,
      guestPreview: true,
      catalog: { catalog: undefined, failed: false, retry: vi.fn() },
      remember: vi.fn(),
      chooseModel: vi.fn(),
    }} />));
    await flush();

    const pageEl = container.querySelector<HTMLElement>('.om-assets-page')!;
    expect(pageEl.dataset.studioTab).toBe('guide');
    expect(container.querySelector('[data-guest-auth-guide="true"]')).toBeNull();
    expect(container.textContent).not.toContain('Sign in to view your assets');
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it('offers a secondary Explore inspiration CTA in the cloud Library guest empty state', async () => {
  setCachedCloudDisklessMode(true);
  accountState = 'signed-out';
  records.clear();
  const { WorkspaceChromeContext } = await import('./WorkspaceChromeContext');
  const openHome = vi.fn();
  try {
    await act(async () => root.render(
      <WorkspaceChromeContext.Provider value={{ openHome } as never}>
        <AssetsPage active />
      </WorkspaceChromeContext.Provider>,
    ));
    await flush();

    const buttons = [...container.querySelectorAll<HTMLButtonElement>('.om-assets-guest-empty button')];
    expect(buttons.map(b => b.textContent)).toEqual(['Sign in with OpenDesign', 'Explore inspiration']);
    await act(async () => buttons[1].click());
    expect(openHome).toHaveBeenCalledOnce();
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

async function renderHomeVideo() {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const model = {
    id: 'opendesign:doubao-seedance-2-0-260128', provider: 'opendesign', modelId: 'doubao-seedance-2-0-260128', label: 'Seedance 2.0',
    modality: 'video' as const, mode: 'text-to-video', source: 'live' as const, maxInputImages: 2,
  };
  const catalog = { models: [model], status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] } };
  const remember = vi.fn();
  const editor = <AssetsPage active studio={{
    destination: mediaEditorDestination('text-to-video', model.id),
    catalog: { catalog, failed: false, retry: vi.fn() }, remember, chooseModel: vi.fn(),
    homeMediaControls: { mode: 'Video generation', feature: 'All-in-one', scrollRef: { current: null } },
  }} />;
  const renderMode = (mode: 'visible' | 'hidden') => act(async () => root.render(<Activity mode={mode}>{editor}</Activity>));
  await renderMode('visible');
  await flush();
  return { remember, renderMode };
}

it.each(['page', 'picker'])('drops the old asset list and selection when the %s resumes in another workspace', async surface => {
  const owner = { userId: 'first', workspaceId: 'one' };
  setPrivateSwrIdentity(owner);
  const view = surface === 'page' ? <AssetsPage active /> : <AssetPicker onClose={vi.fn()} onPick={vi.fn()} />;
  const show = (mode: 'hidden' | 'visible') => act(async () => root.render(<Activity mode={mode}>{view}</Activity>));
  try {
    await show('visible');
    await flush();
    await click('Picture A');
    expect(button('Picture A')).toBeDefined();
    await act(async () => { beginPrivateOwnerVerification(); });
    await show('hidden');
    records.delete('A');
    await act(async () => { setPrivateSwrIdentity({ ...owner, workspaceId: 'two' }); });
    await show('visible');
    expect(button('Picture A')).toBeUndefined();
    await flush();
    expect(document.body.textContent).not.toContain('Picture A');
    expect(button('Picture B')).toBeDefined();
  } finally {
    await act(async () => { setPrivateSwrIdentity(null); });
  }
});

it('stops home video uploads on verification even when the mode is already hidden', async () => {
  const owner = { userId: 'first', workspaceId: 'team' };
  setPrivateSwrIdentity(owner);
  try {
    const { renderMode, remember } = await renderHomeVideo();
    const file = new File(['clip'], 'ref.mp4', { type: 'video/mp4' });
    const pending = deferred<LibraryAsset>();
    vi.mocked(uploadLibraryAsset).mockReturnValueOnce(pending.promise);
    await act(async () => { lastComposerOnUploadFiles!([file], 'drop'); });
    expect(uploadLibraryAsset).toHaveBeenCalledOnce();
    await renderMode('hidden');
    await act(async () => { beginPrivateOwnerVerification(); });
    const input = container.querySelector<HTMLInputElement>('input[data-reference-upload="true"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(uploadLibraryAsset).toHaveBeenCalledOnce();
    await act(async () => { setPrivateSwrIdentity(owner); });
    await renderMode('visible');
    expect(lastComposerUploadingReferences).toBe(false);
    await act(async () => pending.resolve({ ...fixture('late'), modality: 'video' }));
    expect(remember.mock.lastCall?.[0].references).toEqual([]);
    expect(uploadLibraryAsset).toHaveBeenCalledOnce();

    // A normal mode switch must still accept a new upload for the verified owner.
    const fresh = deferred<LibraryAsset>();
    vi.mocked(uploadLibraryAsset).mockReturnValueOnce(fresh.promise);
    await act(async () => { lastComposerOnUploadFiles!([file], 'drop'); });
    await renderMode('hidden');
    await act(async () => fresh.resolve({ ...fixture('fresh'), modality: 'video' }));
    await renderMode('visible');
    expect(remember.mock.lastCall?.[0].references).toMatchObject([{ reference: { assetId: 'fresh' } }]);
    expect(lastComposerUploadingReferences).toBe(false);
  } finally {
    setPrivateSwrIdentity(null);
  }
});

it('uploads a reference clip unchanged in home video creation and enforces the clip limit', async () => {
  const { remember } = await renderHomeVideo();
  expect(lastComposerLayout).toBe('dock');
  const input = container.querySelector<HTMLInputElement>('input[data-reference-upload="true"]')!;
  expect(input.accept).toContain('video/mp4');
  const file = new File(['clip'], 'ref.mp4', { type: 'video/mp4' });
  vi.mocked(uploadLibraryAsset).mockResolvedValueOnce({ ...fixture('clip'), modality: 'video' });
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await flush();
  expect(vi.mocked(uploadLibraryAsset).mock.lastCall?.[0]).toBe(file);
  expect(remember.mock.lastCall?.[0].references).toMatchObject([{ reference: { assetId: 'clip' }, isVideo: true }]);
  vi.mocked(uploadLibraryAsset).mockClear();
  await act(async () => { lastComposerOnUploadFiles!([file], 'drop'); });
  expect(uploadLibraryAsset).not.toHaveBeenCalled();
});

it.each([false, true])('keeps a creator seeded by a library asset only for a known owner (verified %s)', async verified => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  const owner = { userId: 'first', workspaceId: 'team' };
  const field = () => container.querySelector<HTMLInputElement>('[aria-label="Creation draft"]');
  records.get('A')!.versions[0].prompt = 'Private image';
  try {
    if (verified) setPrivateSwrIdentity(owner);
    await render();
    await openCreator();
    expect(field()?.dataset.prompt).toBe('Private image');
    await act(async () => {
      if (verified) refreshPrivateSwrAfterSignIn(owner);
      else setPrivateSwrIdentity(owner);
    });
    expect(field()?.dataset.prompt).toBe(verified ? 'Private image' : undefined);
  } finally {
    await act(async () => { setPrivateSwrIdentity(null); });
  }
});

it('drops an unverified asset selection on first sign-in', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  try {
    await act(async () => root.render(<AssetPicker onClose={vi.fn()} onPick={vi.fn()} />));
    await flush();
    await click('Picture A');
    records.delete('A');
    await act(async () => { setPrivateSwrIdentity({ userId: 'first', workspaceId: 'team' }); });
    await flush();
    expect(document.body.textContent).not.toContain('Picture A');
    expect(button('Picture B')).toBeDefined();
  } finally {
    await act(async () => { setPrivateSwrIdentity(null); });
  }
});

it('retires a Skills brief populated from a private asset before first sign-in', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  const studio = findTechniqueStudio('shorts')!;
  const id = studio.techniques[0];
  let boundary!: ReturnType<typeof useStudioDraftBoundary>;
  function Page() {
    boundary = useStudioDraftBoundary();
    return <SkillsPage studio={studio} briefs={boundary.skillBriefs.current} skillId={id} onSkillChange={vi.fn()} />;
  }
  try {
    await act(async () => root.render(<Page />));
    await click('Choose an asset');
    await click('Picture A');
    await click('Use selected version');
    expect(boundary.skillBriefs.current.get(id)?.reference?.assetId).toBe('A');
    await act(async () => { setPrivateSwrIdentity({ userId: 'first', workspaceId: 'team' }); });
    expect(boundary.skillBriefs.current.has(id)).toBe(false);
    expect(container.textContent).not.toContain('Picture A');
  } finally {
    await act(async () => { setPrivateSwrIdentity(null); });
  }
});
