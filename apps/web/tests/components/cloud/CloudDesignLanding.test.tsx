// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../src/i18n';
import { CloudDesignLanding } from '../../../src/components/cloud/CloudDesignLanding';
import type { DesignCloudClient, DesignTemplate } from '../../../src/providers/design-cloud-client';

function makeClient() {
  return {
    buildTemplatePreviewUrl: (id: string) => `/api/design/templates/${id}/preview`,
    buildDesignSystemPreviewUrl: (id: string, page = 'colors.html') => `/api/design/design-systems/${id}/preview/${page}`,
  } as unknown as DesignCloudClient;
}

const templates: DesignTemplate[] = [
  {
    templateId: 'saas-landing',
    title: 'Saas Landing',
    entryPath: 'index.html',
    category: 'Marketing',
    mode: 'prototype',
    scenario: 'marketing',
    previewPosterUrl: 'https://repo-assets.open-design.ai/plugin-previews/example-saas-landing/0bd16af0fdda6e67/poster.jpg',
    previewVideoUrl: 'https://repo-assets.open-design.ai/plugin-previews/example-saas-landing/0bd16af0fdda6e67/preview.mp4',
    previewDurationMs: 5367,
    previewHoldMs: 2500,
    builtIn: true,
  },
  {
    templateId: 'aster-atelier',
    title: 'Aster Atelier',
    entryPath: 'index.html',
    category: 'Marketing',
    mode: 'prototype',
    scenario: 'marketing',
    builtIn: true,
  },
];

describe('CloudDesignLanding baked template previews', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders baked poster + hover-pan video for baked templates and iframe fallback for unbaked templates', () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});

    const { container } = render(
      <I18nProvider>
        <CloudDesignLanding
          client={makeClient()}
          templates={templates}
          systems={[]}
          projects={[]}
          hosted={false}
          pilotEnabled={false}
          workspaceReadOnly={false}
          create={vi.fn(async () => {})}
          renderProject={() => null}
        />
      </I18nProvider>,
    );

    const tiles = container.querySelectorAll('article');
    expect(tiles).toHaveLength(2);

    const bakedTile = tiles[0]!;
    expect(within(bakedTile).getByRole('button', { name: 'Use' })).toBeTruthy();
    expect(within(bakedTile).getByRole('button', { name: 'Remix' })).toBeTruthy();
    const img = bakedTile.querySelector('img');
    const video = bakedTile.querySelector('video');
    expect(img?.getAttribute('src')).toBe(templates[0]!.previewPosterUrl);
    expect(video?.getAttribute('src')).toBe(templates[0]!.previewVideoUrl);
    expect(bakedTile.querySelector('iframe')).toBeNull();
    expect(playSpy).toHaveBeenCalled();

    // Hovering seeks to holdMs (2.5s) to start the scroll-pan immediately.
    fireEvent.mouseEnter(bakedTile);
    expect(video!.currentTime).toBe(2.5);

    // Unbaked template falls back to sandboxed HTML iframe.
    const unbakedTile = tiles[1]!;
    expect(unbakedTile.querySelector('video')).toBeNull();
    expect(unbakedTile.querySelector('iframe')?.getAttribute('src')).toBe('/api/design/templates/aster-atelier/preview');

    // If the baked poster fails to load, gracefully fall back to the HTML iframe.
    fireEvent.error(img!);
    expect(within(bakedTile).queryByRole('img')).toBeNull();
    expect(bakedTile.querySelector('iframe')?.getAttribute('src')).toBe('/api/design/templates/saas-landing/preview');
    expect(pauseSpy).toHaveBeenCalled();
  });
});
