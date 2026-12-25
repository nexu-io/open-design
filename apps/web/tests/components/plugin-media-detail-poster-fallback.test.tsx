// @vitest-environment jsdom

// Plugin media detail — broken-poster fallback (#3894).
//
// The gallery card has degraded cleanly since #2955: a poster that fails to
// load swaps in a fallback instead of leaving the browser's broken-image glyph
// on the tile. The detail stage never got the same treatment —
// `PluginMediaDetail` mounted `od.preview.poster` in a bare `<img>` with no
// error handler, so a dead host, a hotlink block or a decode error left the
// broken-image glyph plus the plugin title as alt text in the middle of the
// preview pane (reported against `3D Stone Staircase Evolution Infographic`,
// whose poster is a third-party CDN link).
//
// This is not hypothetical for the shipped catalog: image-template posters
// point at third-party hosts (cms-assets.youmind.com, pbs.twimg.com,
// raw.githubusercontent.com), and `video-templates/traditional-dance-performance`
// ships a poster URL that already answers 403.
//
// These cases pin the degradation: a failed image poster is replaced by the
// same "preview unavailable" state a poster-less plugin gets, a failed audio
// cover falls back to the existing glyph while the player stays usable, and a
// new record / poster URL gets a fresh attempt instead of inheriting the
// previous failure.

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { InstalledPluginRecord } from '@open-design/contracts';

import { PluginMediaDetail } from '../../src/components/plugin-details/PluginMediaDetail';

function make(args: {
  id: string;
  title?: string;
  preview: Record<string, unknown>;
}): InstalledPluginRecord {
  return {
    id: args.id,
    title: args.title ?? args.id,
    version: '0.1.0',
    sourceKind: 'bundled',
    source: '/tmp',
    trust: 'bundled',
    capabilitiesGranted: [],
    manifest: {
      name: args.id,
      version: '0.1.0',
      title: args.title ?? args.id,
      od: {
        kind: 'scenario',
        preview: args.preview,
      },
    },
    fsPath: '/tmp',
    installedAt: 0,
    updatedAt: 0,
  };
}

function renderDetail(record: InstalledPluginRecord) {
  return render(
    <PluginMediaDetail record={record} onClose={() => {}} onUse={() => {}} />,
  );
}

afterEach(() => {
  cleanup();
});

describe('PluginMediaDetail broken-poster fallback (#3894)', () => {
  it('shows the poster while it loads', () => {
    const { container } = renderDetail(
      make({
        id: 'image-staircase',
        title: '3D Stone Staircase Evolution Infographic',
        preview: {
          type: 'image',
          poster: 'https://cdn.invalid/poster.jpg',
        },
      }),
    );

    const img = container.querySelector('img.plugin-media-stage__image');
    expect(img).not.toBeNull();
    expect((img as HTMLImageElement).getAttribute('src')).toBe(
      'https://cdn.invalid/poster.jpg',
    );
    expect(container.querySelector('.plugin-media-stage__empty')).toBeNull();
  });

  it('replaces a poster that fails to load with the preview-unavailable state', () => {
    const { container } = renderDetail(
      make({
        id: 'image-staircase',
        title: '3D Stone Staircase Evolution Infographic',
        preview: {
          type: 'image',
          poster: 'https://cdn.invalid/poster.jpg',
        },
      }),
    );

    fireEvent.error(
      container.querySelector('img.plugin-media-stage__image') as HTMLImageElement,
    );

    // The broken <img> (which is what painted the glyph + alt text users
    // reported) must be gone, and the stage must say the preview is
    // unavailable instead.
    expect(container.querySelector('img.plugin-media-stage__image')).toBeNull();
    expect(container.querySelector('.plugin-media-stage__empty')).not.toBeNull();
  });

  it('retries the poster when the modal switches to another plugin', () => {
    const { container, rerender } = renderDetail(
      make({
        id: 'image-broken',
        preview: { type: 'image', poster: 'https://cdn.invalid/broken.jpg' },
      }),
    );
    fireEvent.error(
      container.querySelector('img.plugin-media-stage__image') as HTMLImageElement,
    );
    expect(container.querySelector('.plugin-media-stage__empty')).not.toBeNull();

    // Another record (even one that ships the very same poster URL) is a new
    // request: the previous failure must not poison it.
    rerender(
      <PluginMediaDetail
        record={make({
          id: 'image-recovered',
          preview: { type: 'image', poster: 'https://cdn.invalid/broken.jpg' },
        })}
        onClose={() => {}}
        onUse={() => {}}
      />,
    );

    expect(container.querySelector('img.plugin-media-stage__image')).not.toBeNull();
    expect(container.querySelector('.plugin-media-stage__empty')).toBeNull();
  });

  it('retries when the same plugin gets a different poster URL', () => {
    // A daemon that repopulates `od.preview.poster` after an offline flip
    // hands the SAME record a new URL — the stage has to attempt it instead
    // of staying on the fallback for the rest of the session.
    const { container, rerender } = renderDetail(
      make({
        id: 'image-staircase',
        preview: { type: 'image', poster: 'https://cdn.invalid/poster.jpg' },
      }),
    );
    fireEvent.error(
      container.querySelector('img.plugin-media-stage__image') as HTMLImageElement,
    );
    expect(container.querySelector('.plugin-media-stage__empty')).not.toBeNull();

    rerender(
      <PluginMediaDetail
        record={make({
          id: 'image-staircase',
          preview: { type: 'image', poster: 'https://cdn.invalid/poster-v2.jpg' },
        })}
        onClose={() => {}}
        onUse={() => {}}
      />,
    );

    const img = container.querySelector('img.plugin-media-stage__image');
    expect(img).not.toBeNull();
    expect((img as HTMLImageElement).getAttribute('src')).toBe(
      'https://cdn.invalid/poster-v2.jpg',
    );
    expect(container.querySelector('.plugin-media-stage__empty')).toBeNull();
  });

  it('falls back to the audio glyph when an audio cover poster fails to load', () => {
    const { container } = renderDetail(
      make({
        id: 'audio-jingle',
        preview: {
          type: 'audio',
          poster: 'https://cdn.invalid/cover.jpg',
          audio: 'https://cdn.invalid/jingle.mp3',
        },
      }),
    );

    fireEvent.error(
      container.querySelector(
        'img.plugin-media-stage__audio-poster',
      ) as HTMLImageElement,
    );

    expect(container.querySelector('img.plugin-media-stage__audio-poster')).toBeNull();
    expect(container.querySelector('.plugin-media-stage__audio-glyph')).not.toBeNull();
    // The player itself is untouched — only the artwork degrades.
    expect(container.querySelector('audio.plugin-media-stage__audio-player')).not.toBeNull();
  });

  it('keeps poster-less plugins on the unavailable state', () => {
    const { container } = renderDetail(
      make({ id: 'no-media', preview: { type: 'image' } }),
    );

    expect(container.querySelector('.plugin-media-stage img')).toBeNull();
    expect(container.querySelector('.plugin-media-stage__empty')).not.toBeNull();
  });
});
