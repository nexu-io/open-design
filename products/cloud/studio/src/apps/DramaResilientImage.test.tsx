// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { DramaResilientImage, deriveAssetThumbnailUrl } from './DramaResilientImage';
import { DramaTurnaroundTab } from './DramaTurnaroundTab';
import { assetMediaUrl, assetThumbnailUrl } from '../../../shared/asset-library';
import type { WorkflowAppRunRecord } from '../../../shared/workflow-apps';

const ASSET_ID = '8247fd35-b909-4405-97c5-ed8bcf841d61';
const VERSION_ID = '4ec73cb2-0005-494f-8af1-b91b8f353cb2';
const ASSET_FILE_URL = assetMediaUrl(ASSET_ID, VERSION_ID);
const ASSET_W960_URL = assetThumbnailUrl(ASSET_ID, VERSION_ID, 'w960_webp');
const ASSET_W320_URL = assetThumbnailUrl(ASSET_ID, VERSION_ID, 'w320');

describe('deriveAssetThumbnailUrl', () => {
  it('derives thumbnail URLs for library asset /file paths with or without merged-site prefix', () => {
    expect(deriveAssetThumbnailUrl(ASSET_FILE_URL, 'w320')).toBe(ASSET_W320_URL);
    expect(deriveAssetThumbnailUrl(ASSET_FILE_URL, 'w960_webp')).toBe(ASSET_W960_URL);
    expect(deriveAssetThumbnailUrl(`/studio${ASSET_FILE_URL}`, 'w320')).toBe(`/studio${ASSET_W320_URL}`);
    expect(deriveAssetThumbnailUrl('https://cdn.example.com/image.jpg', 'w320')).toBeNull();
    expect(deriveAssetThumbnailUrl('blob:https://open-design.ai/123', 'w320')).toBeNull();
  });
});

describe('DramaResilientImage', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
  });

  it('uses the requested thumbnail first, falls back to /file immediately, retries with backoff, and supports manual reload', async () => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <DramaResilientImage
            src={ASSET_FILE_URL}
            alt="Character turnaround"
            thumbnailSpec="w960_webp"
          />
        </I18nProvider>,
      );
    });

    // Step 0: lightweight w960_webp thumbnail
    const img0 = container.querySelector('img');
    expect(img0?.getAttribute('src')).toBe(ASSET_W960_URL);

    // Thumbnail fails -> immediate fallback to original /file
    await act(async () => {
      img0?.dispatchEvent(new Event('error'));
    });
    const img1 = container.querySelector('img');
    expect(img1?.getAttribute('src')).toBe(ASSET_FILE_URL);

    // /file fails -> waits 800ms then retries thumbnail with cache-busting param
    await act(async () => {
      img1?.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[role="status"]')).not.toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(850);
    });
    const img2 = container.querySelector('img');
    expect(img2?.getAttribute('src')).toBe(`${ASSET_W960_URL}&_retry=1`);

    // Retry 1 fails -> waits 2200ms then retries /file with cache-busting param
    await act(async () => {
      img2?.dispatchEvent(new Event('error'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2250);
    });
    const img3 = container.querySelector('img');
    expect(img3?.getAttribute('src')).toBe(`${ASSET_FILE_URL}?_retry=2`);

    // Final auto-retry fails -> shows alert with manual reload button & original /file open link
    await act(async () => {
      img3?.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    const openLink = container.querySelector('a');
    expect(openLink?.getAttribute('href')).toBe(ASSET_FILE_URL);

    // Manual reload starts a fresh cache-busted cycle
    const reloadBtn = container.querySelector('button');
    expect(reloadBtn).not.toBeNull();
    await act(async () => {
      reloadBtn?.click();
    });
    const img4 = container.querySelector('img');
    expect(img4?.getAttribute('src')).toBe(`${ASSET_W960_URL}&_retry=m1_0`);
  });

  it('uses w960_webp in DramaTurnaroundTab preview while opening the full-res /file in lightbox', async () => {
    const onOpenLightbox = vi.fn();
    const run: WorkflowAppRunRecord = {
      runId: 'run_img_test',
      workspaceId: 'ws_1',
      userId: 'user_1',
      appSlug: 'drama-ad',
      title: 'Script 1',
      status: 'awaiting_confirmation',
      mode: 'confirm_turnaround',
      currentStep: 'confirm_turnaround',
      input: {
        script: 'Alice: Hi',
        imageModel: 'seedream-5.0-flash',
        videoModel: 'magi-2',
      },
      state: {
        steps: [],
        turnaround: {
          status: 'succeeded',
          version: 2,
          url: ASSET_FILE_URL,
          versions: [
            { version: 1, url: assetMediaUrl('a1', 'v1'), prompt: 'v1', createdAt: '2026-12-28T06:01:00Z' },
            { version: 2, url: ASSET_FILE_URL, prompt: 'v2', createdAt: '2026-12-28T06:04:00Z' },
          ],
        },
        shots: [],
      },
      createdAt: '2026-12-28T06:00:00Z',
      updatedAt: '2026-12-28T06:04:00Z',
    };

    await act(async () => {
      root.render(
        <I18nProvider>
          <DramaTurnaroundTab
            selectedRun={run}
            videoModel="Magi-2"
            summary="5 clips · 35s"
            viewingCastVersion={2}
            castAdjustNote=""
            onOpenLightbox={onOpenLightbox}
            onViewingCastVersionChange={() => {}}
            onCastAdjustNoteChange={() => {}}
            onConfirmRun={() => {}}
            onRequestReroll={() => {}}
          />
        </I18nProvider>,
      );
    });

    const img = container.querySelector('img.od-wa-cast-img') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe(ASSET_W960_URL);

    await act(async () => {
      img?.click();
    });
    expect(onOpenLightbox).toHaveBeenCalledWith(ASSET_FILE_URL);
  });
});
