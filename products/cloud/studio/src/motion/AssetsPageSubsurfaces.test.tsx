// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, Component, Suspense, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { resetFailedImport } from '../utils/chunkReload';
import { createRetryableSubsurface } from './AssetsPage';
import { AssetDetailWorkspace } from './AssetDetailWorkspace';
import type { LibraryAsset } from '../../../shared/asset-library';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

class CaptureBoundary extends Component<{ children: ReactNode; onError: (error: Error) => void }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error) {
    this.props.onError(error);
  }
  override render() {
    if (this.state.error) return <div data-testid="error">{this.state.error.message}</div>;
    return this.props.children;
  }
}

describe('AssetsPage lazy sub-surfaces recovery & Last-frame impression gating', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
  });

  it('recovers from a transient chunk failure after resetFailedImport instead of permanently caching rejection', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    const subsurface = createRetryableSubsurface(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('network down');
      return { default: ({ label }: { label: string }) => <div data-testid="loaded">{label}</div> };
    });

    let caught: Error | null = null;
    await act(async () => {
      root.render(
        <CaptureBoundary key="attempt-1" onError={err => { caught = err; }}>
          <Suspense fallback={<div data-testid="loading" />}>
            <subsurface.Component label="recovered" />
          </Suspense>
        </CaptureBoundary>,
      );
    });
    expect(attempts).toBe(1);
    expect(caught).toBeInstanceOf(Error);
    expect(host.querySelector('[data-testid="error"]')?.textContent).toBe('network down');

    // Simulate RouteErrorBoundary "Try again": clear failed React.lazy wrapper and remount.
    resetFailedImport(caught);
    await act(async () => {
      root.render(
        <CaptureBoundary key="attempt-2" onError={() => {}}>
          <Suspense fallback={<div data-testid="loading" />}>
            <subsurface.Component label="recovered" />
          </Suspense>
        </CaptureBoundary>,
      );
    });

    expect(attempts).toBe(2);
    expect(host.querySelector('[data-testid="loaded"]')?.textContent).toBe('recovered');
  });

  it('fires onLastFrameActionVisible only after the detail chunk mounts with the Last-frame control rendered', async () => {
    let resolveChunk!: (mod: { default: typeof AssetDetailWorkspace }) => void;
    const detailSubsurface = createRetryableSubsurface<typeof AssetDetailWorkspace>(
      () => new Promise(resolve => { resolveChunk = resolve; }),
    );
    const onLastFrameActionVisible = vi.fn();
    const videoAsset: LibraryAsset = {
      id: 'vid-1',
      name: 'Clip',
      modality: 'video',
      createdAt: 1,
      updatedAt: 2,
      currentVersionId: 'v1',
      versions: [{
        id: 'v1',
        createdAt: 1,
        source: 'upload',
        filename: 'clip.mp4',
        mimeType: 'video/mp4',
        bytes: 1024,
        sha256: 'abc',
        references: [],
      }],
    };
    const renderDetail = () => (
      <I18nProvider initialLocale="en">
        <Suspense fallback={null}>
          <detailSubsurface.Component
            asset={videoAsset}
            versionId="v1"
            active
            uploading={false}
            navigation={<div />}
            onBack={vi.fn()}
            onVersion={vi.fn()}
            onOpenReference={vi.fn()}
            onDownload={vi.fn()}
            onContinueFromLastFrame={vi.fn()}
            onLastFrameActionVisible={onLastFrameActionVisible}
          />
        </Suspense>
      </I18nProvider>
    );

    // Visit 1: open detail while chunk is still pending, then leave before it resolves.
    await act(async () => {
      root.render(renderDetail());
    });
    expect(onLastFrameActionVisible).not.toHaveBeenCalled();

    await act(async () => {
      root.render(<div data-testid="left" />);
    });
    expect(onLastFrameActionVisible).not.toHaveBeenCalled();

    // Visit 2: reopen and let the chunk finish loading -> control mounts and fires once.
    await act(async () => {
      root.render(renderDetail());
    });
    await act(async () => {
      resolveChunk({ default: AssetDetailWorkspace });
    });

    expect(onLastFrameActionVisible).toHaveBeenCalledOnce();
  });

  it('keeps community showcases on createRetryableSubsurface and recovers in-place on chunk failure (OPEND-10331)', async () => {
    const source = readFileSync(resolve(import.meta.dirname, 'AssetsPage.tsx'), 'utf8');
    expect(source).not.toMatch(/const Lazy(?:Video|Image)CommunityShowcase\s*=\s*lazy\(/);
    expect(source).toContain('videoCommunityShowcaseSubsurface = createRetryableSubsurface(');
    expect(source).toContain('imageCommunityShowcaseSubsurface = createRetryableSubsurface(');

    vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    const communitySubsurface = createRetryableSubsurface(
      async () => {
        attempts += 1;
        if (attempts === 1) throw new TypeError('Failed to fetch dynamically imported module: catalog.json');
        return { default: () => <div data-testid="community-recovered">306 cards</div> };
      },
      { viteOnly: true },
    );

    let caught: Error | null = null;
    await act(async () => {
      root.render(
        <CaptureBoundary key="fail" onError={err => { caught = err; }}>
          <Suspense fallback={<div data-testid="loading" />}>
            <communitySubsurface.Component />
          </Suspense>
        </CaptureBoundary>,
      );
    });
    expect(attempts).toBe(1);
    expect(caught?.message).toMatch(/dynamically imported module/);

    resetFailedImport(caught);
    await act(async () => {
      root.render(
        <CaptureBoundary key="retry" onError={() => {}}>
          <Suspense fallback={<div data-testid="loading" />}>
            <communitySubsurface.Component />
          </Suspense>
        </CaptureBoundary>,
      );
    });
    expect(attempts).toBe(2);
    expect(host.querySelector('[data-testid="community-recovered"]')?.textContent).toBe('306 cards');
  });

  it('keeps stylesheet preload failures on the recovery screen so in-place Retry cannot mount an unstyled workspace', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    const cssSubsurface = createRetryableSubsurface(
      async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('Unable to preload CSS for /editor-assets/StudioCommunityShowcase-test.css');
        return { default: () => <div data-testid="css-recovered">css ok</div> };
      },
      { viteOnly: true },
    );

    let caught: Error | null = null;
    await act(async () => {
      root.render(
        <CaptureBoundary key="css-fail" onError={err => { caught = err; }}>
          <Suspense fallback={<div data-testid="loading" />}>
            <cssSubsurface.Component />
          </Suspense>
        </CaptureBoundary>,
      );
    });
    expect(attempts).toBe(1);
    expect(caught?.message).toContain('Unable to preload CSS');

    // Stylesheet failures are excluded from in-place React.lazy reset because Vite's
    // preload cache will not re-request a spent <link>; full page reload restores CSS.
    resetFailedImport(caught);
    let retriedError: Error | null = null;
    await act(async () => {
      root.render(
        <CaptureBoundary key="css-retry" onError={err => { retriedError = err; }}>
          <Suspense fallback={<div data-testid="loading" />}>
            <cssSubsurface.Component />
          </Suspense>
        </CaptureBoundary>,
      );
    });
    expect(attempts).toBe(1);
    expect(retriedError?.message).toContain('Unable to preload CSS');
    expect(host.querySelector('[data-testid="css-recovered"]')).toBeNull();
  });
});
