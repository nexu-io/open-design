// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { ArtifactBrowserPane } from './ArtifactBrowserPane';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('ImageArtifactView via ArtifactBrowserPane', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container?.remove();
    container = null;
  });

  async function renderViewer(artifacts: SuperAgentArtifact[], activeTabId: string, chatRunning: boolean) {
    if (!container) {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    }
    const noop = vi.fn();
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ArtifactBrowserPane
            chatId="chat-8621"
            chatRunning={chatRunning}
            artifacts={artifacts}
            openTabIds={artifacts.map(item => item.id)}
            activeTabId={activeTabId}
            expanded={false}
            workspaceItems={[]}
            onSelectTab={noop}
            onCloseTab={noop}
            onNewTab={noop}
            onOpenWebUrl={noop}
            onOpenArtifact={noop}
            onOpenResource={noop}
            onToggleExpand={noop}
            onClosePane={noop}
            onAttachArtifact={noop}
            onOpenInDesignStudio={noop}
            onOpenInMotionStudio={noop}
            onOpenInAssets={noop}
            onOpenInBrandKit={noop}
          />
        </I18nProvider>,
      );
    });
  }

  it('keeps the transparency grid on the zoomable image and out of the surrounding canvas', async () => {
    const styles = document.createElement('style');
    styles.textContent = readFileSync(path.resolve(__dirname, 'superAgent.css'), 'utf8')
      + readFileSync(path.resolve(__dirname, '../../../packages/design-system/studio/propertyPanelControls.css'), 'utf8');
    document.head.append(styles);
    try {
      const artifact: SuperAgentArtifact = {
        id: 'asset:poster:v1',
        kind: 'asset-image',
        title: 'Poster',
        url: '/cloud-api/test/poster.png',
        createdAt: 1000,
        updatedAt: 1000,
      };
      await renderViewer([artifact], artifact.id, false);
      const stage = container!.querySelector('.om-sa-media-stage')!;
      const image = stage.querySelector('img')!;
      expect(getComputedStyle(image.parentElement!).backgroundImage).not.toContain('gradient');
      expect(getComputedStyle(image).backgroundImage).toContain('gradient');

      await act(async () => stage.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')!.click());
      expect(image.style.transform).toBe('scale(0.75)');
      expect(getComputedStyle(image).backgroundImage).toContain('gradient');
    } finally {
      styles.remove();
    }
  });

  it('shows a saving status instead of an image load error for uncommitted mid-turn pilot images while chat is running', async () => {
    const midTurnUrl = '/cloud-api/super-agent/file-content?chatId=chat-8621&rootKey=workspace%3Achat-8621&path=assets%2Fwitch_sparks.png&raw=1&v=mjob_witch';
    const committedUrl = '/cloud-api/super-agent/file-content?chatId=chat-8621&rootKey=workspace%3Achat-8621&path=assets%2Fwitch_sparks.png&raw=1&v=rev-101';
    const midTurnArtifact: SuperAgentArtifact = {
      id: 'pilot-asset:chat-8621:assets/witch_sparks.png',
      kind: 'asset-image',
      title: 'witch_sparks',
      filePath: 'assets/witch_sparks.png',
      url: midTurnUrl,
      previewUrl: midTurnUrl,
      createdAt: 1000,
      updatedAt: 1000,
    };

    await renderViewer([midTurnArtifact], midTurnArtifact.id, true);

    expect(container!.querySelector('.om-sa-image-pending')).not.toBeNull();
    expect(container!.querySelector('.om-sa-media-stage img')).toBeNull();
    expect(container!.textContent).not.toContain('Could not load image preview');
    expect(container!.textContent).toContain('Saving asset…');

    const committedArtifact: SuperAgentArtifact = {
      ...midTurnArtifact,
      url: committedUrl,
      previewUrl: committedUrl,
      updatedAt: 2000,
    };
    await renderViewer([committedArtifact], committedArtifact.id, false);

    expect(container!.querySelector('.om-sa-image-pending')).toBeNull();
    expect(container!.querySelector('.om-sa-media-stage img')?.getAttribute('src')).toBe(committedUrl);
    expect(container!.textContent).not.toContain('Could not load image preview');
  });

  it('shows recoverable Could not load image preview with Retry without looping when an idle image fails', async () => {
    const brokenArtifact: SuperAgentArtifact = {
      id: 'asset:broken-img:v1',
      kind: 'asset-image',
      title: 'Broken Image',
      url: '/cloud-api/test/broken-image.png',
      createdAt: 1000,
      updatedAt: 1000,
    };

    await renderViewer([brokenArtifact], brokenArtifact.id, false);

    const img = container!.querySelector<HTMLImageElement>('.om-sa-media-stage img')!;
    expect(img).not.toBeNull();

    await act(async () => {
      img.dispatchEvent(new Event('error'));
    });

    expect(container!.querySelector('.om-sa-media-stage img')).toBeNull();
    expect(container!.querySelector('.om-sa-image-pending')).toBeNull();
    expect(container!.textContent).toContain('Could not load image preview');

    const retryBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('.om-sa-viewer-empty button')).find(
      btn => btn.textContent?.includes('Retry'),
    )!;
    expect(retryBtn).toBeTruthy();
    await act(async () => {
      retryBtn.click();
    });
    expect(container!.querySelector<HTMLImageElement>('.om-sa-media-stage img')?.getAttribute('src')).toBe(brokenArtifact.url);
  });

  it('resets a mid-turn load error once chatRunning transitions from true to false', async () => {
    const artifact: SuperAgentArtifact = {
      id: 'asset:live-img:v1',
      kind: 'asset-image',
      title: 'Live Image',
      url: '/cloud-api/test/live-image.png',
      createdAt: 1000,
      updatedAt: 1000,
    };

    await renderViewer([artifact], artifact.id, true);
    const img = container!.querySelector<HTMLImageElement>('.om-sa-media-stage img')!;
    await act(async () => {
      img.dispatchEvent(new Event('error'));
    });
    // While running within retry budget, shows Saving asset… instead of an error alert.
    expect(container!.querySelector('.om-sa-image-pending')).not.toBeNull();
    expect(container!.textContent).not.toContain('Could not load image preview');

    // When the turn settles (`chatRunning: true -> false`), resets and re-renders the image.
    await renderViewer([artifact], artifact.id, false);
    expect(container!.querySelector('.om-sa-image-pending')).toBeNull();
    expect(container!.querySelector<HTMLImageElement>('.om-sa-media-stage img')?.getAttribute('src')).toBe(artifact.url);
  });
});
