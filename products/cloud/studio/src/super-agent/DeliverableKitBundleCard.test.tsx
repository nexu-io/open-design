// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { I18nProvider } from '../i18n/I18n';
import {
  closeMonetizationGate,
  getMonetizationGateSnapshot,
} from '../motion/monetization/monetizationGateBus';
import * as trackingV2 from '../motion/trackingV2';
import * as ArtifactCardModule from './ArtifactDeliverableCard';
import {
  DeliverablesTurnGroup,
  shouldRenderDeliverableKitBundle,
} from './DeliverableKitBundleCard';
import {
  buildDeliverableKitZip,
  buildStoredZip,
} from './deliverableKitZip';
import * as DeliverableKitZipModule from './deliverableKitZip';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const prototypeArtifact: SuperAgentArtifact = {
  id: 'design:p1',
  kind: 'design-project',
  title: 'White Musk Landing Page',
  projectId: 'p1',
  createdAt: 1,
  updatedAt: 2,
};

const motionProjectArtifact: SuperAgentArtifact = {
  id: 'motion:m1',
  kind: 'motion-project',
  title: 'White Musk 15s Film',
  projectId: 'm1',
  createdAt: 2,
  updatedAt: 3,
};

const motionExportArtifact: SuperAgentArtifact = {
  id: 'export:m1',
  kind: 'motion-export',
  title: 'Motion · MP4',
  projectId: 'm1',
  createdAt: 3,
  updatedAt: 4,
};

const zipDownloadUrl = apiUrl('scenarios/bundles/b1/file');

const zipArtifact: SuperAgentArtifact = {
  id: 'zip:kit',
  kind: 'workspace-file',
  title: 'white-musk-kit.zip',
  filePath: 'white-musk-kit.zip',
  downloadUrl: zipDownloadUrl,
  createdAt: 4,
  updatedAt: 5,
};

const imageArtifact: SuperAgentArtifact = {
  id: 'img:1',
  kind: 'asset-image',
  title: 'Hero Bottle Shot',
  assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  versionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  createdAt: 5,
  updatedAt: 6,
};

const coffeeKitArtifacts: SuperAgentArtifact[] = [
  {
    id: 'audio:pour',
    kind: 'asset-audio',
    title: '注水音效',
    url: assetMediaUrl('a1', 'v1'),
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'img:hero',
    kind: 'asset-image',
    title: '01 hero poster 9x16',
    url: assetMediaUrl('a2', 'v1'),
    createdAt: 2,
    updatedAt: 2,
  },
  {
    id: 'img:selling',
    kind: 'asset-image',
    title: '02 selling points 9x16',
    url: assetMediaUrl('a3', 'v1'),
    createdAt: 3,
    updatedAt: 3,
  },
  {
    id: 'img:lifestyle',
    kind: 'asset-image',
    title: '03 lifestyle 9x16',
    url: assetMediaUrl('a4', 'v1'),
    createdAt: 4,
    updatedAt: 4,
  },
  {
    id: 'img:main',
    kind: 'asset-image',
    title: '04 product main 1x1',
    url: assetMediaUrl('a5', 'v1'),
    createdAt: 5,
    updatedAt: 5,
  },
  {
    id: 'img:banner',
    kind: 'asset-image',
    title: '05 pdp banner 16x9',
    url: assetMediaUrl('a6', 'v1'),
    createdAt: 6,
    updatedAt: 6,
  },
  {
    id: 'vid:film',
    kind: 'asset-video',
    title: '06 film 9x16',
    url: assetMediaUrl('a7', 'v1'),
    createdAt: 7,
    updatedAt: 7,
  },
];

function parseZipEntryNames(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const names: string[] = [];
  let offset = 0;
  while (offset + 30 <= bytes.byteLength && view.getUint32(offset, true) === 0x04034b50) {
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    names.push(decoder.decode(bytes.subarray(nameStart, nameStart + nameLen)));
    offset = nameStart + nameLen + extraLen + compressedSize;
  }
  return names;
}

describe('DeliverableKitBundleCard', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    closeMonetizationGate();
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it.each([false, true])('shows one main export and playable history per project (mixed kit: %s)', async mixed => {
    const open = vi.fn();
    const clip = (id: string, time: number) => ({
      ...motionExportArtifact, id, title: id, jobId: id, exportRequestedAt: time, downloadUrl: apiUrl(`exports/${id}/file`),
    });
    const cards = [motionProjectArtifact, clip('v1', 1), clip('v3', 3), clip('v2', 2)];
    if (mixed) cards.unshift(prototypeArtifact);
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <DeliverablesTurnGroup deliverableArtifacts={cards} heroDeliverables={cards} supportingAssets={[]}
          heroPreviewGallery={[]} useHeroSingleLayout={false} onOpenArtifactId={open} />
      </I18nProvider>,
    ));
    if (mixed) expect(host.querySelector('[data-kit-bundle-card] [data-artifact-id="design:p1"]')).not.toBeNull();
    const main = host.querySelectorAll(mixed ? '[data-kind="motion-export"]' : '[data-kind="motion-export"][data-layout="hero"]');
    expect(main).toHaveLength(1);
    expect(main[0].textContent).toContain('v3');
    const history = host.querySelector('details')!;
    expect(history.open).toBe(false);
    expect(history.querySelector('summary')!.textContent).toContain('2');
    await act(async () => history.querySelector('summary')!.click());
    const plays = history.querySelectorAll('button');
    expect(plays[0].textContent).toContain('V2');
    await act(async () => plays[1].click());
    expect(open).toHaveBeenCalledWith('v1');
    expect(history.querySelectorAll('a')[0].getAttribute('href')).toContain('/exports/v2/');
  });

  it('puts a finished Motion export above the compact editor for the same project only', async () => {
    const open = vi.fn();
    const render = async (projectId: string) => {
      const cards = [motionProjectArtifact, { ...motionExportArtifact, projectId, downloadUrl: apiUrl('exports/e/file') }];
      await act(async () => root.render(
        <I18nProvider initialLocale="en">
          <DeliverablesTurnGroup deliverableArtifacts={cards} heroDeliverables={cards} supportingAssets={[]}
            heroPreviewGallery={[]} useHeroSingleLayout={false} onOpenArtifactId={open} />
        </I18nProvider>,
      ));
    };
    await render('m1');
    const cards = host.querySelectorAll<HTMLElement>('.om-sa-deliverable-card');
    expect([...cards].map(card => [card.dataset.kind, card.dataset.layout])).toEqual([
      ['motion-export', 'hero'], ['motion-project', 'compact-motion-project'],
    ]);
    expect(cards[1].textContent).toContain('Edit latest project');
    expect(cards[1].querySelector('[aria-label="Publish project preview"]')).toBeTruthy();
    await act(async () => cards[0].querySelector<HTMLButtonElement>('[data-primary]')!.click());
    expect(open).toHaveBeenCalledWith(motionExportArtifact.id);
    await act(async () => cards[1].querySelector<HTMLButtonElement>('[data-primary]')!.click());
    expect(open).toHaveBeenLastCalledWith(motionProjectArtifact.id);
    await render('other');
    expect(host.querySelector('.om-sa-deliverable-card[data-layout]')).toBeNull();
  });

  it('activates for full kits including multi-asset media kits while leaving single, 2-image, preserveIndividualCards, or plain motion runs untouched', () => {
    const secondImage: SuperAgentArtifact = { ...imageArtifact, id: 'img:2', title: 'Detail Shot' };
    const thirdImage: SuperAgentArtifact = { ...imageArtifact, id: 'img:3', title: 'Lifestyle Shot' };
    const videoArtifact: SuperAgentArtifact = coffeeKitArtifacts[6];

    expect(shouldRenderDeliverableKitBundle([prototypeArtifact])).toBe(false);
    expect(shouldRenderDeliverableKitBundle([motionProjectArtifact, motionExportArtifact])).toBe(false);
    expect(shouldRenderDeliverableKitBundle([imageArtifact, secondImage])).toBe(false);
    expect(shouldRenderDeliverableKitBundle([imageArtifact, secondImage, thirdImage], [], { preserveIndividualCards: true })).toBe(false);

    expect(shouldRenderDeliverableKitBundle([prototypeArtifact, motionProjectArtifact])).toBe(true);
    expect(shouldRenderDeliverableKitBundle([motionProjectArtifact, zipArtifact])).toBe(true);
    expect(shouldRenderDeliverableKitBundle([imageArtifact, zipArtifact])).toBe(true);
    expect(shouldRenderDeliverableKitBundle([imageArtifact, videoArtifact])).toBe(true);
    expect(shouldRenderDeliverableKitBundle([imageArtifact, secondImage, thirdImage])).toBe(true);
    expect(shouldRenderDeliverableKitBundle(coffeeKitArtifacts)).toBe(true);
    expect(shouldRenderDeliverableKitBundle([prototypeArtifact, motionProjectArtifact, motionExportArtifact, zipArtifact])).toBe(true);
  });

  it('unifies 3+ same-modality posters into the single DeliverableKitBundleCard with 1-click ZIP download', async () => {
    const packSpy = vi.spyOn(DeliverableKitZipModule, 'downloadDeliverableKitZip').mockResolvedValue({
      filename: 'poster-set.zip',
      includedCount: 3,
      failedCount: 0,
    });
    const onNotify = vi.fn();
    const posters = coffeeKitArtifacts.slice(1, 4);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <DeliverablesTurnGroup
            deliverableArtifacts={posters}
            heroDeliverables={posters}
            supportingAssets={[]}
            heroPreviewGallery={posters}
            useHeroSingleLayout={false}
            chatId="chat-posters"
            chatTitle="Poster Set"
            onOpenArtifactId={vi.fn()}
            onNotify={onNotify}
          />
        </I18nProvider>,
      );
    });

    const bundle = host.querySelector('[data-kit-bundle-card]');
    expect(bundle).not.toBeNull();
    expect(host.querySelectorAll('.om-sa-deliverable-card')).toHaveLength(0);
    expect(bundle?.textContent).toContain('全套营销产物 · 3 项');
    expect(bundle?.textContent).toContain('下载 ZIP');

    const zipBtn = bundle!.querySelector<HTMLButtonElement>('.om-sa-kit-bundle-cta')!;
    await act(async () => zipBtn.click());
    expect(packSpy).toHaveBeenCalledWith(posters, { kitTitle: 'Poster Set', cloud: false });
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('poster-set.zip'), 'info');
  });

  it('renders a unified 1-click full-kit card with server ZIP download and interactive deliverable rows', async () => {
    const v2ClickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
    const downloadSpy = vi.spyOn(ArtifactCardModule, 'triggerFetchDownload').mockResolvedValue('white-musk-kit.zip');
    const onOpenArtifactId = vi.fn();
    const onNotify = vi.fn();
    const onOpenInDesignStudio = vi.fn();

    const heroDeliverables = [prototypeArtifact, motionProjectArtifact, motionExportArtifact, zipArtifact];
    const supportingAssets = [imageArtifact];

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <DeliverablesTurnGroup
            deliverableArtifacts={[...heroDeliverables, ...supportingAssets]}
            heroDeliverables={heroDeliverables}
            supportingAssets={supportingAssets}
            heroPreviewGallery={[]}
            useHeroSingleLayout={false}
            chatId="chat-kit-1"
            chatTitle="White Musk Campaign"
            activeViewerArtifactId="design:p1"
            onOpenArtifactId={onOpenArtifactId}
            onNotify={onNotify}
            onOpenInDesignStudio={onOpenInDesignStudio}
          />
        </I18nProvider>,
      );
    });

    const bundle = host.querySelector('[data-kit-bundle-card]');
    expect(bundle).not.toBeNull();
    expect(bundle?.textContent).toContain('全套营销产物 · 4 项');
    expect(bundle?.textContent).toContain('White Musk Campaign');
    expect(bundle?.textContent).toContain('下载 ZIP');
    expect(bundle?.querySelector('[data-artifact-id="design:p1"]')?.getAttribute('data-active')).toBe('true');

    // Clicking a deliverable row previews it in the right pane and emits chat_action_card v2 click
    const motionRowBtn = bundle!.querySelector<HTMLButtonElement>('[data-artifact-id="motion:m1"] .om-sa-kit-bundle-row-main')!;
    await act(async () => motionRowBtn.click());
    expect(onOpenArtifactId).toHaveBeenCalledWith('motion:m1');
    expect(v2ClickSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'chat_action_card',
        element: 'open_detail',
        option_value: 'motion_project',
        position: 3,
        work_id: 'm1',
      }),
      expect.objectContaining({ studio: 'super_agent', workType: 'motion' }),
    );

    // Clicking the top CTA triggers 1-click ZIP download with chat_action_card v2 attribution
    const zipBtn = bundle!.querySelector<HTMLButtonElement>('.om-sa-kit-bundle-cta')!;
    await act(async () => zipBtn.click());
    expect(downloadSpy).toHaveBeenCalledWith(zipDownloadUrl, 'white-musk-kit.zip');
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('white-musk-kit.zip'), 'info');
    expect(v2ClickSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'chat_action_card',
        element: 'download_package',
        option_value: 'kit_zip',
        work_id: 'p1',
      }),
      expect.objectContaining({ studio: 'super_agent', workType: 'design' }),
    );
  });

  it('attributes 402 ZIP refusals to ads only for scenario bundles, preserves workType, and auto-retries without duplicating clicks', async () => {
    const v2ClickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
    const downloadSpy = vi.spyOn(ArtifactCardModule, 'triggerFetchDownload')
      .mockRejectedValueOnce(Object.assign(new Error('Insufficient credits'), { status: 402 }))
      .mockResolvedValueOnce('white-musk-kit.zip')
      .mockRejectedValueOnce(Object.assign(new Error('Insufficient credits'), { status: 402 }));

    const genericZip: SuperAgentArtifact = {
      ...zipArtifact,
      id: 'zip:generic',
      downloadUrl: apiUrl('files/workspace-bundle.zip'),
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <DeliverablesTurnGroup
            deliverableArtifacts={[prototypeArtifact, zipArtifact]}
            heroDeliverables={[prototypeArtifact, zipArtifact]}
            supportingAssets={[]}
            heroPreviewGallery={[]}
            useHeroSingleLayout={false}
            chatId="chat-kit-ads"
            onOpenArtifactId={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => host.querySelector<HTMLButtonElement>('.om-sa-kit-bundle-cta')!.click());
    const adsGate = getMonetizationGateSnapshot();
    expect(adsGate).toMatchObject({ kind: 'balance', studioId: 'ads', workType: 'design' });
    expect(v2ClickSpy.mock.calls.filter(([p]) => p.element === 'download_package')).toHaveLength(1);

    await act(async () => {
      await adsGate?.onRecovered?.();
    });
    expect(downloadSpy).toHaveBeenCalledTimes(2);
    expect(v2ClickSpy.mock.calls.filter(([p]) => p.element === 'download_package')).toHaveLength(1);

    closeMonetizationGate();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <DeliverablesTurnGroup
            deliverableArtifacts={[prototypeArtifact, genericZip]}
            heroDeliverables={[prototypeArtifact, genericZip]}
            supportingAssets={[]}
            heroPreviewGallery={[]}
            useHeroSingleLayout={false}
            chatId="chat-kit-generic"
            onOpenArtifactId={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => host.querySelector<HTMLButtonElement>('.om-sa-kit-bundle-cta')!.click());
    expect(getMonetizationGateSnapshot()?.studioId).not.toBe('ads');
    expect(getMonetizationGateSnapshot()?.workType).toBe('design');
  });

  it('renders a 1-click client-packed ZIP card with contact thumbnails for multi-media full kits without a server ZIP', async () => {
    const packSpy = vi.spyOn(DeliverableKitZipModule, 'downloadDeliverableKitZip').mockResolvedValue({
      filename: '做一个咖啡杯的营销全套方案.zip',
      includedCount: 7,
      failedCount: 0,
    });
    const singleDownloadSpy = vi.spyOn(ArtifactCardModule, 'triggerFetchDownload').mockResolvedValue('01-hero-poster-9x16.png');
    const onOpenArtifactId = vi.fn();
    const onNotify = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <DeliverablesTurnGroup
            deliverableArtifacts={coffeeKitArtifacts}
            heroDeliverables={coffeeKitArtifacts}
            supportingAssets={[]}
            heroPreviewGallery={coffeeKitArtifacts.filter(a => a.kind !== 'asset-audio')}
            useHeroSingleLayout={false}
            chatId="chat-coffee-1"
            chatTitle="做一个咖啡杯的营销全套方案"
            onOpenArtifactId={onOpenArtifactId}
            onNotify={onNotify}
          />
        </I18nProvider>,
      );
    });

    const bundle = host.querySelector('[data-kit-bundle-card]');
    expect(bundle).not.toBeNull();
    expect(bundle?.getAttribute('data-has-zip')).toBe('true');
    expect(bundle?.textContent).toContain('做一个咖啡杯的营销全套方案');
    expect(bundle?.textContent).toContain('全套营销产物 · 7 项');
    expect(bundle?.textContent).toContain('下载 ZIP');

    // Visual contact strip renders 4 thumbnails + overflow counter (+2 for 6 total visual assets)
    const thumbs = bundle!.querySelectorAll('.om-sa-kit-bundle-thumb');
    expect(thumbs).toHaveLength(4);
    expect(bundle!.querySelector('.om-sa-kit-bundle-thumb-more')?.textContent).toBe('+2');

    // Top CTA triggers client-side ZIP bundling of all 7 deliverables
    const zipBtn = bundle!.querySelector<HTMLButtonElement>('.om-sa-kit-bundle-cta')!;
    await act(async () => zipBtn.click());
    expect(packSpy).toHaveBeenCalledWith(coffeeKitArtifacts, {
      kitTitle: '做一个咖啡杯的营销全套方案',
      cloud: false,
    });
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('做一个咖啡杯的营销全套方案.zip'), 'info');

    // Individual row quick-download button still allows downloading a single asset
    const rowDownloadBtn = bundle!.querySelector<HTMLButtonElement>('[data-artifact-id="img:hero"] .om-sa-kit-bundle-row-edit')!;
    expect(rowDownloadBtn).not.toBeNull();
    await act(async () => rowDownloadBtn.click());
    expect(singleDownloadSpy).toHaveBeenCalledWith(
      `${assetMediaUrl('a2', 'v1')}?download=1`,
      '01-hero-poster-9x16.png',
    );
  });

  it('builds a valid UTF-8 ZIP archive with inferred extensions and deduplicated names', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/a1/')) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-type': 'audio/wav' },
        });
      }
      if (url.includes('/a7/')) {
        return new Response(new Uint8Array([4, 5, 6, 7]), {
          status: 200,
          headers: { 'content-type': 'video/mp4' },
        });
      }
      return new Response(new Uint8Array([9, 8, 7]), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    });

    const duplicatePoster: SuperAgentArtifact = {
      ...coffeeKitArtifacts[1],
      id: 'img:hero-dup',
    };
    const result = await buildDeliverableKitZip(
      [coffeeKitArtifacts[0], coffeeKitArtifacts[1], duplicatePoster, coffeeKitArtifacts[6]],
      { kitTitle: '做一个咖啡杯的营销全套方案' },
    );

    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(result.filename).toBe('做一个咖啡杯的营销全套方案.zip');
    expect(result.includedCount).toBe(4);
    expect(result.failedCount).toBe(0);

    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    const entryNames = parseZipEntryNames(bytes);
    expect(entryNames).toEqual([
      '做一个咖啡杯的营销全套方案/注水音效.wav',
      '做一个咖啡杯的营销全套方案/01 hero poster 9x16.jpg',
      '做一个咖啡杯的营销全套方案/01 hero poster 9x16-2.jpg',
      '做一个咖啡杯的营销全套方案/06 film 9x16.mp4',
    ]);
  });

  it('surfaces a partial-download error notification when some deliverables fail to package into the client ZIP', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/a3/')) {
        return new Response(null, { status: 404 });
      }
      return new Response(new Uint8Array([9, 8, 7]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    });
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:partial-kit');
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const onNotify = vi.fn();
    const posters = coffeeKitArtifacts.slice(1, 4);

    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="zh-CN">
            <DeliverablesTurnGroup
              deliverableArtifacts={posters}
              heroDeliverables={posters}
              supportingAssets={[]}
              heroPreviewGallery={posters}
              useHeroSingleLayout={false}
              chatId="chat-partial-zip"
              chatTitle="Partial Poster Set"
              onOpenArtifactId={vi.fn()}
              onNotify={onNotify}
            />
          </I18nProvider>,
        );
      });

      const zipBtn = host.querySelector<HTMLButtonElement>('.om-sa-kit-bundle-cta')!;
      await act(async () => zipBtn.click());

      expect(fetchSpy).toHaveBeenCalledTimes(3);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(onNotify).toHaveBeenCalledWith(
        expect.stringMatching(/partial-poster-set\.zip.*2.*1/),
        'error',
      );
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('produces valid ZIP headers from buildStoredZip', () => {
    const zip = buildStoredZip([{ name: 'kit/hello.txt', data: 'world' }]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(parseZipEntryNames(zip)).toEqual(['kit/hello.txt']);
  });

  it('tracks v2 element_viewed once per singleHeroForExpand and element_clicked on MarketingKitExpandCard CTA', async () => {
    const sent: Array<{ event_name: string; studio: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: typeof sent };
        if (Array.isArray(parsed.events)) sent.push(...parsed.events);
        return Response.json({ ok: true });
      }),
    );
    trackingV2.configureTrackingV2(
      buildBrowserTrackingRuntimeConfig({
        protocol: 'v2',
        env: 'test',
        surface: 'cloud_web',
        posthogEnabled: true,
        allowlistEnabled: true,
        appVersion: '2.0.0',
        appCommit: '1234567',
        testRunId: '55555555-5555-4555-8555-555555555555',
      }),
    );
    const onExpandToFullKit = vi.fn();
    const renderTree = () => (
      <I18nProvider initialLocale="en">
        <DeliverablesTurnGroup
          deliverableArtifacts={[imageArtifact]}
          heroDeliverables={[imageArtifact]}
          supportingAssets={[]}
          heroPreviewGallery={[imageArtifact]}
          useHeroSingleLayout
          chatId="chat-hero-expand"
          onOpenArtifactId={vi.fn()}
          onExpandToFullKit={onExpandToFullKit}
        />
      </I18nProvider>
    );

    try {
      await act(async () => root.render(renderTree()));
      await act(async () => root.render(renderTree()));
      await trackingV2.flushTrackingV2();

      const views = sent.filter(e => e.event_name === 'element_viewed');
      expect(views).toHaveLength(1);
      expect(views[0]).toMatchObject({
        studio: 'motion',
        properties: {
          page: 'chat',
          area: 'chat_action_card',
          element: 'cta_primary',
          work_id: imageArtifact.assetId,
        },
      });

      const cta = host.querySelector<HTMLButtonElement>('[data-kit-expand-card] button')!;
      expect(cta).not.toBeNull();
      await act(async () => cta.click());
      await trackingV2.flushTrackingV2();

      expect(onExpandToFullKit).toHaveBeenCalledExactlyOnceWith(imageArtifact);
      const clicks = sent.filter(e => e.event_name === 'element_clicked');
      expect(clicks).toHaveLength(1);
      expect(clicks[0]).toMatchObject({
        studio: 'motion',
        properties: {
          page: 'chat',
          area: 'chat_action_card',
          element: 'cta_primary',
          option_value: 'expand_marketing_kit',
          work_id: imageArtifact.assetId,
        },
      });
    } finally {
      trackingV2.resetTrackingV2ForTests();
      vi.unstubAllGlobals();
    }
  });
});
