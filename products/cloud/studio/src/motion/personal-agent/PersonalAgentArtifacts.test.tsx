// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assetMediaUrl, assetThumbnailUrl } from '../../../../shared/asset-library';
import type { PersonalAgentArtifactItem } from '../../../../shared/personal-agent';
import { PUBLIC_BASE_META_NAME, resetPublicBaseCache } from '../../../../shared/public-base';
import { SUPER_AGENT_API } from '../../../../shared/super-agent';
import { I18nProvider } from '../../i18n/I18n';
import { PersonalAgentArtifacts, resolveOdiImageMedia } from './PersonalAgentArtifacts';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ASSET_ID = 'asset-wallpaper-1234';
const VERSION_ID = 'ver-wallpaper-5678';
const FULL_FILE_URL = assetMediaUrl(ASSET_ID, VERSION_ID);
const THUMB_W960_URL = assetThumbnailUrl(ASSET_ID, VERSION_ID, 'w960_webp');

describe('resolveOdiImageMedia', () => {
  it('uses w960_webp thumbnail for raster library images while keeping Open and Download on full-res /file', () => {
    const media = resolveOdiImageMedia({
      id: 'art-1',
      kind: 'asset-image',
      title: 'OpenDesign brand wallpaper 16:9',
      assetId: ASSET_ID,
      versionId: VERSION_ID,
      mimeType: 'image/png',
      previewUrl: FULL_FILE_URL,
      url: FULL_FILE_URL,
      downloadUrl: `${FULL_FILE_URL}?download=1`,
    });

    expect(media).toEqual({
      previewCandidates: [THUMB_W960_URL, FULL_FILE_URL],
      openUrl: FULL_FILE_URL,
      downloadUrl: `${FULL_FILE_URL}?download=1`,
    });
  });

  it('infers library thumbnail from confirmed downloadUrl on legacy _outputs file-content artifacts', () => {
    const fileContentUrl = `${SUPER_AGENT_API}/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fwallpaper.png&raw=1&v=rev-2`;
    const media = resolveOdiImageMedia({
      id: 'pilot-asset:chat-1:assets/wallpaper.png',
      kind: 'asset-image',
      title: 'OpenDesign brand wallpaper 16:9',
      mimeType: 'image/png',
      previewUrl: fileContentUrl,
      url: fileContentUrl,
      downloadUrl: `${FULL_FILE_URL}?download=1`,
    });

    expect(media).toEqual({
      previewCandidates: [THUMB_W960_URL, FULL_FILE_URL, fileContentUrl],
      openUrl: FULL_FILE_URL,
      downloadUrl: `${FULL_FILE_URL}?download=1`,
    });
  });

  it('keeps a distinct same-origin library preview ref instead of overwriting it with the parent asset ids', () => {
    const coverAssetId = 'asset-cover-image-1234';
    const coverVersionId = 'ver-cover-image-5678';
    const coverFileUrl = assetMediaUrl(coverAssetId, coverVersionId);
    const coverThumbUrl = assetThumbnailUrl(coverAssetId, coverVersionId, 'w960_webp');

    const media = resolveOdiImageMedia({
      id: 'asset-3d-cover',
      kind: 'asset-image',
      title: 'Sculpted robot cover',
      assetId: ASSET_ID,
      versionId: VERSION_ID,
      mimeType: 'image/png',
      previewUrl: coverFileUrl,
      url: FULL_FILE_URL,
      downloadUrl: `${coverFileUrl}?download=1`,
    });

    expect(media).toEqual({
      previewCandidates: [coverThumbUrl, coverFileUrl, FULL_FILE_URL],
      openUrl: coverFileUrl,
      downloadUrl: `${coverFileUrl}?download=1`,
    });
    expect(media?.previewCandidates[0]).not.toContain(ASSET_ID);
  });

  it('skips thumbnail conversion for SVG and GIF images', () => {
    const gifMedia = resolveOdiImageMedia({
      id: 'art-gif',
      kind: 'asset-image',
      title: 'loop.gif',
      assetId: ASSET_ID,
      versionId: VERSION_ID,
      mimeType: 'image/gif',
      previewUrl: FULL_FILE_URL,
    });
    expect(gifMedia?.previewCandidates).toEqual([FULL_FILE_URL]);

    const svgMedia = resolveOdiImageMedia({
      id: 'art-svg',
      kind: 'asset-image',
      title: 'logo.svg',
      assetId: ASSET_ID,
      versionId: VERSION_ID,
      mimeType: 'image/svg+xml; charset=utf-8',
      previewUrl: FULL_FILE_URL,
    });
    expect(svgMedia?.previewCandidates).toEqual([FULL_FILE_URL]);

    // Legacy _outputs GIF without mimeType or extension in title still skips static thumbnailing.
    const gifFileContent = `${SUPER_AGENT_API}/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Floop.gif&raw=1&v=rev-3`;
    const outputsGifMedia = resolveOdiImageMedia({
      id: 'pilot-asset:chat-1:assets/loop.gif',
      kind: 'asset-image',
      title: 'Loop animation',
      previewUrl: gifFileContent,
      downloadUrl: `${FULL_FILE_URL}?download=1`,
    });
    expect(outputsGifMedia?.previewCandidates).toEqual([FULL_FILE_URL, gifFileContent]);
  });

  it('canonicalizes legacy /media, /cloud-api/assets, and /thumbnail URLs and upgrades file-content downloadUrl', () => {
    const legacyMediaUrl = `/cloud-api/assets/${ASSET_ID}/versions/${VERSION_ID}/media`;
    const fileContentUrl = `${SUPER_AGENT_API}/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fhero.png&raw=1`;
    const media = resolveOdiImageMedia({
      id: 'art-legacy',
      kind: 'asset-image',
      title: 'Legacy media',
      previewUrl: legacyMediaUrl,
      downloadUrl: `${fileContentUrl}&download=1`,
    });

    expect(media).toEqual({
      previewCandidates: [THUMB_W960_URL, FULL_FILE_URL, legacyMediaUrl],
      openUrl: FULL_FILE_URL,
      downloadUrl: `${FULL_FILE_URL}?download=1`,
    });
  });

  it('keeps cross-origin URLs untouched without rewriting them to same-origin asset thumbnails', () => {
    const externalUrl = 'https://cdn.other-origin.example/motion-api/assets/asset-wallpaper-1234/versions/ver-wallpaper-5678/file';
    const media = resolveOdiImageMedia({
      id: 'art-ext',
      kind: 'asset-image',
      title: 'External preview',
      previewUrl: externalUrl,
      url: externalUrl,
    });

    expect(media?.previewCandidates).toEqual([externalUrl]);
    expect(media?.openUrl).toBe(externalUrl);
  });
});

describe('PersonalAgentArtifacts image preview', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.head.querySelectorAll(`meta[name="${PUBLIC_BASE_META_NAME}"]`).forEach((el) => el.remove());
    resetPublicBaseCache();
    vi.restoreAllMocks();
  });

  it('renders w960_webp thumbnail with loading state, dimensions, and full-res Open/Copy/Download links', async () => {
    const onCopyLink = vi.fn();
    const artifact: PersonalAgentArtifactItem = {
      id: 'art-wallpaper',
      kind: 'asset-image',
      title: 'OpenDesign brand wallpaper 16:9',
      assetId: ASSET_ID,
      versionId: VERSION_ID,
      mimeType: 'image/png',
      width: 2752,
      height: 1536,
      previewUrl: FULL_FILE_URL,
      url: FULL_FILE_URL,
      downloadUrl: `${FULL_FILE_URL}?download=1`,
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentArtifacts
            artifacts={[artifact]}
            onOpenInternal={vi.fn()}
            onCopyLink={onCopyLink}
          />
        </I18nProvider>,
      );
    });

    const img = container.querySelector<HTMLImageElement>('img.om-pa-art-img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe(THUMB_W960_URL);
    expect(img?.getAttribute('decoding')).toBe('async');

    const frame = container.querySelector<HTMLElement>('.om-pa-art-img-frame');
    expect(frame?.getAttribute('data-loading')).toBe('true');
    expect(frame?.style.aspectRatio).toBe('2752 / 1536');
    expect(container.querySelector('.om-pa-art-dim')?.textContent).toBe('2752 × 1536');
    expect(container.querySelector<HTMLAnchorElement>('.om-pa-art-img-link')?.getAttribute('href')).toBe(FULL_FILE_URL);

    // Finish load and verify loading state clears.
    await act(async () => {
      img?.dispatchEvent(new Event('load'));
    });
    expect(frame?.getAttribute('data-loading')).toBeNull();
    expect(img?.getAttribute('data-loaded')).toBe('true');

    // Copy link copies the full-resolution URL, not the thumbnail URL.
    const copyBtn = [...container.querySelectorAll<HTMLButtonElement>('button.om-pa-art-btn')]
      .find((btn) => btn.textContent?.includes('Copy link'));
    expect(copyBtn).toBeDefined();
    await act(async () => {
      copyBtn!.click();
    });
    expect(onCopyLink).toHaveBeenCalledWith(`${window.location.origin}${FULL_FILE_URL}`);
  });

  it('shows the shared Skeleton while an image loads and removes it after load', async () => {
    const artifact: PersonalAgentArtifactItem = {
      id: 'art-skeleton',
      kind: 'asset-image',
      title: 'Skeleton poster',
      assetId: ASSET_ID,
      versionId: VERSION_ID,
      mimeType: 'image/png',
      previewUrl: FULL_FILE_URL,
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentArtifacts artifacts={[artifact]} onOpenInternal={vi.fn()} />
        </I18nProvider>,
      );
    });

    const loading = container.querySelector<HTMLElement>('.om-pa-art-img-loading');
    expect(loading?.getAttribute('role')).toBe('status');
    expect(loading?.getAttribute('aria-label')).toBe('Loading…');
    expect(loading?.querySelector('.om-pa-art-img-skeleton')).not.toBeNull();
    expect(container.querySelector('.om-pa-art-img-spin')).toBeNull();

    const img = container.querySelector<HTMLImageElement>('img.om-pa-art-img');
    await act(async () => {
      img?.dispatchEvent(new Event('load'));
    });
    expect(container.querySelector('.om-pa-art-img-loading')).toBeNull();
    expect(container.querySelector('.om-pa-art-img-skeleton')).toBeNull();
  });

  it('falls back to full-res /file when thumbnail errors, and shows a Reload button if all candidates fail', async () => {
    const artifact: PersonalAgentArtifactItem = {
      id: 'art-fallback',
      kind: 'asset-image',
      title: 'Fallback poster',
      assetId: ASSET_ID,
      versionId: VERSION_ID,
      mimeType: 'image/png',
      previewUrl: FULL_FILE_URL,
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentArtifacts
            artifacts={[artifact]}
            onOpenInternal={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const firstImg = container.querySelector<HTMLImageElement>('img.om-pa-art-img');
    expect(firstImg?.getAttribute('src')).toBe(THUMB_W960_URL);

    // 1. Thumbnail fails -> falls back to full-resolution /file.
    await act(async () => {
      firstImg?.dispatchEvent(new Event('error'));
    });
    const secondImg = container.querySelector<HTMLImageElement>('img.om-pa-art-img');
    expect(secondImg?.getAttribute('src')).toBe(FULL_FILE_URL);

    // 2. Full-resolution /file also fails -> renders Reload fallback UI.
    await act(async () => {
      secondImg?.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('img.om-pa-art-img')).toBeNull();
    const reloadBtn = container.querySelector<HTMLButtonElement>('.om-pa-art-img-fallback button');
    expect(reloadBtn?.textContent).toContain('Reload');

    // 3. Clicking Reload restarts from thumbnail with a cache-busting retry token.
    await act(async () => {
      reloadBtn!.click();
    });
    const retriedImg = container.querySelector<HTMLImageElement>('img.om-pa-art-img');
    expect(retriedImg?.getAttribute('src')).toBe(`${THUMB_W960_URL}&_retry=1`);
  });

  it('clears loading state when candidatesKey changes while an already-cached image remains complete', async () => {
    const fileContentUrl = `${SUPER_AGENT_API}/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fwallpaper.png&raw=1`;
    const initialArtifact: PersonalAgentArtifactItem = {
      id: 'art-cache',
      kind: 'asset-image',
      title: 'Wallpaper',
      mimeType: 'image/png',
      previewUrl: fileContentUrl,
      downloadUrl: `${FULL_FILE_URL}?download=1`,
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentArtifacts artifacts={[initialArtifact]} onOpenInternal={vi.fn()} />
        </I18nProvider>,
      );
    });

    const img = container.querySelector<HTMLImageElement>('img.om-pa-art-img')!;
    Object.defineProperty(img, 'complete', { value: true, configurable: true });
    Object.defineProperty(img, 'naturalWidth', { value: 960, configurable: true });
    await act(async () => {
      img.dispatchEvent(new Event('load'));
    });
    expect(img.getAttribute('data-loaded')).toBe('true');

    // State refresh switches previewUrl from file-content to canonical /file -> candidatesKey shrinks
    // while the first candidate (THUMB_W960_URL) stays identical and cached (no second load event).
    const syncedArtifact: PersonalAgentArtifactItem = {
      ...initialArtifact,
      assetId: ASSET_ID,
      versionId: VERSION_ID,
      previewUrl: FULL_FILE_URL,
      url: FULL_FILE_URL,
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentArtifacts artifacts={[syncedArtifact]} onOpenInternal={vi.fn()} />
        </I18nProvider>,
      );
    });

    const frame = container.querySelector<HTMLElement>('.om-pa-art-img-frame');
    expect(frame?.getAttribute('data-loading')).toBeNull();
    expect(img.getAttribute('data-loaded')).toBe('true');
  });

  it('preserves merged-site od-public-base prefix on preview, open, download, and Copy link, and dedupes fallbackText', async () => {
    const meta = document.createElement('meta');
    meta.name = PUBLIC_BASE_META_NAME;
    meta.content = '/studio';
    meta.setAttribute('data-origin', window.location.origin);
    meta.setAttribute('data-api', '/studio/_api/site');
    meta.setAttribute('data-auth', '/studio/_api/game');
    meta.setAttribute('data-assets', '/studio-assets/game/build1');
    document.head.append(meta);
    resetPublicBaseCache();

    const onCopyLink = vi.fn();
    const fileContentUrl = `${SUPER_AGENT_API}/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fwallpaper.png&raw=1`;
    const artifact: PersonalAgentArtifactItem = {
      id: 'pilot-asset:chat-1:assets/wallpaper.png',
      kind: 'asset-image',
      title: 'Merged site wallpaper',
      mimeType: 'image/png',
      previewUrl: fileContentUrl,
      downloadUrl: `${FULL_FILE_URL}?download=1`,
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentArtifacts
            artifacts={[artifact]}
            fallbackText={`See ${FULL_FILE_URL} and https://evil.example${FULL_FILE_URL}`}
            onOpenInternal={vi.fn()}
            onCopyLink={onCopyLink}
          />
        </I18nProvider>,
      );
    });

    // Deduped against inferred downloadUrl and ignored cross-origin fallbackText link.
    expect(container.querySelectorAll('figure.om-pa-art-media').length).toBe(1);
    expect(container.querySelector<HTMLImageElement>('img.om-pa-art-img')?.getAttribute('src'))
      .toBe(`/studio/_api/site${THUMB_W960_URL}`);
    expect(container.querySelector<HTMLAnchorElement>('.om-pa-art-img-link')?.getAttribute('href'))
      .toBe(`/studio/_api/site${FULL_FILE_URL}`);

    const copyBtn = [...container.querySelectorAll<HTMLButtonElement>('button.om-pa-art-btn')]
      .find((btn) => btn.textContent?.includes('Copy link'));
    await act(async () => {
      copyBtn!.click();
    });
    expect(onCopyLink).toHaveBeenCalledWith(`${window.location.origin}/studio/_api/site${FULL_FILE_URL}`);
  });

  it('replaces _retry cleanly before #hash and leaves blob: URLs uncorrupted on Reload', async () => {
    const hashArtifact: PersonalAgentArtifactItem = {
      id: 'art-hash',
      kind: 'asset-image',
      title: 'Hash image',
      previewUrl: 'https://cdn.other.example/hero.png?_retry=9#section',
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentArtifacts artifacts={[hashArtifact]} onOpenInternal={vi.fn()} />
        </I18nProvider>,
      );
    });
    await act(async () => {
      container.querySelector('img.om-pa-art-img')?.dispatchEvent(new Event('error'));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-pa-art-img-fallback button')?.click();
    });
    expect(container.querySelector<HTMLImageElement>('img.om-pa-art-img')?.getAttribute('src'))
      .toBe('https://cdn.other.example/hero.png?_retry=1#section');

    const blobArtifact: PersonalAgentArtifactItem = {
      id: 'art-blob',
      kind: 'asset-image',
      title: 'Blob preview',
      previewUrl: 'blob:https://open-design.ai/550e8400-e29b-41d4-a716-446655440000',
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentArtifacts artifacts={[blobArtifact]} onOpenInternal={vi.fn()} />
        </I18nProvider>,
      );
    });
    await act(async () => {
      container.querySelector('img.om-pa-art-img')?.dispatchEvent(new Event('error'));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-pa-art-img-fallback button')?.click();
    });
    expect(container.querySelector<HTMLImageElement>('img.om-pa-art-img')?.getAttribute('src'))
      .toBe('blob:https://open-design.ai/550e8400-e29b-41d4-a716-446655440000');
  });
});
