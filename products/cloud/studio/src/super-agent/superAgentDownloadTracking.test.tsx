// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import * as trackingV2 from '../motion/trackingV2';
import { ArtifactDeliverableCard } from './ArtifactDeliverableCard';
import { SupportingAssetsSection } from './SupportingAssetsSection';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('SuperAgent deliverable & supporting asset download tracking v2', () => {
  let host: HTMLDivElement;
  let root: Root;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      }),
    ) as typeof fetch;
    URL.createObjectURL = vi.fn(() => 'blob:mock-download');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('tracks download_resource on ArtifactDeliverableCard media download', async () => {
    const v2ClickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
    const artifact: SuperAgentArtifact = {
      id: 'img:hero-1',
      kind: 'asset-image',
      title: 'Drama Keyframe Poster',
      url: assetMediaUrl('a1', 'v1'),
      createdAt: 1,
      updatedAt: 1,
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ArtifactDeliverableCard
            artifact={artifact}
            onOpenArtifactId={vi.fn()}
            onNotify={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const downloadBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
      .find(btn => /download/i.test(btn.textContent ?? '') || /download/i.test(btn.getAttribute('aria-label') ?? ''));
    expect(downloadBtn).toBeTruthy();

    await act(async () => {
      downloadBtn!.click();
    });

    expect(v2ClickSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'chat_action_card',
        element: 'download_resource',
        option_value: 'asset_image',
      }),
      expect.objectContaining({ studio: 'super_agent', workType: 'design' }),
    );
  });

  it('tracks download_resource on SupportingAssetsSection visual card and inline audio downloads', async () => {
    const v2ClickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
    const visualAsset: SuperAgentArtifact = {
      id: 'vid:clip-1',
      kind: 'asset-video',
      title: 'Episode 1 Cut',
      url: assetMediaUrl('v1', 'rev1'),
      createdAt: 1,
      updatedAt: 1,
    };
    const audioAsset: SuperAgentArtifact = {
      id: 'aud:bgm-1',
      kind: 'asset-audio',
      title: 'Dramatic BGM',
      url: assetMediaUrl('a2', 'rev1'),
      createdAt: 2,
      updatedAt: 2,
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SupportingAssetsSection
            assets={[visualAsset, audioAsset]}
            onOpenArtifactId={vi.fn()}
            onNotify={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const downloadBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-label="Download"]'));
    expect(downloadBtns.length).toBeGreaterThanOrEqual(2);

    await act(async () => {
      downloadBtns[0]!.click();
    });
    await act(async () => {
      downloadBtns[1]!.click();
    });

    expect(v2ClickSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'chat_action_card',
        element: 'download_resource',
        option_value: 'asset_video',
      }),
      expect.objectContaining({ studio: 'super_agent', workType: 'motion' }),
    );
    expect(v2ClickSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'chat_action_card',
        element: 'download_resource',
        option_value: 'asset_audio',
      }),
      expect.objectContaining({ studio: 'super_agent', workType: 'other' }),
    );
  });
});
