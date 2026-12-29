// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AssetGalleryToolbar } from './AssetGalleryToolbar';
import { useAssetBrowser } from './AssetBrowser';
import { assetRequest } from './assetClient';
import { invalidateAssetListCache } from './assetCache';
import { assetSourceLabel } from '../../../shared/asset-library';

let cloud = false;
vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text }) }));
vi.mock('./assetClient', () => ({ assetRequest: vi.fn() }));
vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...await importOriginal<typeof import('../utils/cloudRuntime')>(),
  useCloudDisklessMode: () => cloud,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, container: HTMLDivElement;
function Harness() {
  const browser = useAssetBrowser({ kind: 'image' });
  return <AssetGalleryToolbar browser={browser} onKindChange={() => {}} />;
}
beforeEach(() => {
  cloud = false;
  invalidateAssetListCache();
  vi.mocked(assetRequest).mockReset();
  vi.mocked(assetRequest).mockResolvedValue({ assets: [], total: 0, nextOffset: null });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

const sourceButton = () => [...container.querySelectorAll<HTMLButtonElement>('button')].find(node => node.getAttribute('aria-label') === 'Source')!;
async function openSourceMenu() {
  await act(async () => { await root.render(<Harness />); });
  await act(async () => sourceButton().click());
  return [...document.querySelectorAll<HTMLElement>('[role=menuitemradio]')];
}

it('keeps the game source out of the local library filter', async () => {
  expect((await openSourceMenu()).map(node => node.textContent)).toEqual(['All sources', 'AI generated', 'Local upload']);
});

it('filters the cloud media library by Rendered export without exposing the Games source option', async () => {
  cloud = true;
  const options = await openSourceMenu();
  expect(options.map(node => node.textContent)).toEqual(['All sources', 'AI generated', 'Local upload', 'Rendered export']);
  await act(async () => options.find(node => node.textContent === 'Rendered export')!.click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  const lists = vi.mocked(assetRequest).mock.calls.map(([args]) => args).filter(args => args.action === 'list');
  expect(lists.at(-1)).toMatchObject({ source: 'render', trash: false });
  expect(sourceButton().textContent).toBe('Rendered export');
});

it('lists cloud exports saved to the library from the source filter and distinguishes GIFs from videos', async () => {
  cloud = true;
  const options = await openSourceMenu();
  expect(assetSourceLabel('render', 'image/gif')).toBe('Rendered GIF');
  expect(assetSourceLabel('render', 'video/mp4')).toBe('Rendered video');
  await act(async () => options.find(node => node.textContent === 'Rendered export')!.click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  const lists = vi.mocked(assetRequest).mock.calls.map(([args]) => args).filter(args => args.action === 'list');
  expect(lists.at(-1)).toMatchObject({ source: 'render', trash: false });
  expect(sourceButton().textContent).toBe('Rendered export');
});

it('exposes the Visibility filter across Design, Motion, Games, and TV tabs but not on All or media tabs', async () => {
  const onVisibilityChange = vi.fn();
  function VisibilityHarness({ design, motion, games, tv, kind = 'all' }: { design?: boolean; motion?: boolean; games?: boolean; tv?: boolean; kind?: 'all' | 'image' }) {
    const browser = useAssetBrowser({ kind });
    return (
      <AssetGalleryToolbar
        browser={browser}
        onKindChange={() => {}}
        design={design}
        motion={motion}
        games={games}
        tv={tv}
        visibilityFilter="all"
        onVisibilityFilterChange={onVisibilityChange}
      />
    );
  }
  const visibilityButton = () => [...container.querySelectorAll<HTMLButtonElement>('button')].find(node => node.getAttribute('aria-label') === 'Visibility');

  await act(async () => { await root.render(<VisibilityHarness kind="all" />); });
  expect(visibilityButton()).toBeUndefined();

  await act(async () => { await root.render(<VisibilityHarness kind="image" />); });
  expect(visibilityButton()).toBeUndefined();

  await act(async () => { await root.render(<VisibilityHarness motion />); });
  expect(visibilityButton()).toBeDefined();

  await act(async () => { await root.render(<VisibilityHarness games />); });
  expect(visibilityButton()).toBeDefined();

  await act(async () => { await root.render(<VisibilityHarness tv />); });
  expect(visibilityButton()).toBeDefined();

  await act(async () => { await root.render(<VisibilityHarness design />); });
  expect(visibilityButton()).toBeDefined();
  await act(async () => visibilityButton()!.click());
  const teamOption = [...document.querySelectorAll<HTMLElement>('[role=menuitemradio]')].find(node => node.textContent === 'Team shared');
  expect(teamOption).toBeDefined();
  await act(async () => teamOption!.click());
  expect(onVisibilityChange).toHaveBeenCalledWith('team');
});

it('renders the Short Drama primary filter tab and activates TV selection when clicked (OPEND-8412)', async () => {
  const onTv = vi.fn();
  const onVisibilityChange = vi.fn();
  function TvToolbarHarness({ tv = false }: { tv?: boolean }) {
    const browser = useAssetBrowser({ kind: 'all' });
    return (
      <AssetGalleryToolbar
        browser={browser}
        onKindChange={() => {}}
        tv={tv}
        onTv={onTv}
        visibilityFilter="all"
        onVisibilityFilterChange={onVisibilityChange}
      />
    );
  }

  await act(async () => { await root.render(<TvToolbarHarness tv={false} />); });
  const tvButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === 'Short Drama');
  expect(tvButton).toBeDefined();
  expect(tvButton!.getAttribute('aria-current')).toBeNull();
  await act(async () => tvButton!.click());
  expect(onTv).toHaveBeenCalledTimes(1);

  await act(async () => { await root.render(<TvToolbarHarness tv />); });
  const activeTvButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === 'Short Drama');
  expect(activeTvButton!.getAttribute('aria-current')).toBe('page');
  const visBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(node => node.getAttribute('aria-label') === 'Visibility');
  expect(visBtn).toBeDefined();
});
