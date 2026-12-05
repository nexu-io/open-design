// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileViewer } from '../../src/components/FileViewer';
import { resetConsumedActionRequestsForTests } from '../../src/runtime/action-request';
import type { ProjectFile } from '../../src/types';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  resetConsumedActionRequestsForTests();
});

function htmlPreviewFile(): ProjectFile {
  return {
    name: 'index.html',
    path: 'index.html',
    type: 'file',
    size: 1024,
    mtime: 1710000000,
    kind: 'html',
    mime: 'text/html',
    artifactManifest: {
      version: 1,
      kind: 'html',
      title: 'Page',
      entry: 'index.html',
      renderer: 'html',
      exports: ['html'],
    },
  };
}

async function previewFrame() {
  return waitFor(() => {
    const node = screen.getByTestId('artifact-preview-frame') as HTMLIFrameElement;
    if (!node.contentWindow) throw new Error('Preview frame not ready');
    return node;
  });
}

async function acknowledgeRuntimeCaptureIfNeeded() {
  const frame = await previewFrame();
  const postMessageSpy = vi.spyOn(frame.contentWindow!, 'postMessage');
  await waitFor(() => {
    const captureRequest = postMessageSpy.mock.calls
      .map(([value]) => value)
      .find((value) => (
        typeof value === 'object' &&
        value !== null &&
        (value as { type?: unknown }).type === 'od:preview-runtime-state-capture'
      )) as { type: string; id: string } | undefined;
    if (!captureRequest) return;
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: {
          type: 'od:preview-runtime-state-captured',
          id: captureRequest.id,
          state: {
            version: 1,
            hash: '',
            htmlAttrs: {},
            bodyAttrs: {},
            entries: [],
          },
        },
        source: frame.contentWindow,
      }));
    });
  }, { timeout: 2000 }).catch(() => undefined);
}

describe('FileViewer canvas manual-edit action requests', () => {
  it('enters manual edit when manualEditEnterRequest nonce is consumed', async () => {
    const source = '<!doctype html><html><body><main data-od-id="hero">Hero</main></body></html>';
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(source, { status: 200, headers: { 'Content-Type': 'text/html' } }),
    ));

    render(
      <FileViewer
        projectId="project-1"
        projectKind="prototype"
        file={htmlPreviewFile()}
        liveHtml={source}
        manualEditEnterRequest={{ nonce: 1 }}
      />,
    );

    await acknowledgeRuntimeCaptureIfNeeded();
    await waitFor(() => {
      expect(screen.getByTestId('manual-edit-mode-toggle').getAttribute('aria-pressed')).toBe('true');
    });
  });

  it('exits manual edit when manualEditExitRequest nonce is consumed', async () => {
    const source = '<!doctype html><html><body><main data-od-id="hero">Hero</main></body></html>';
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(source, { status: 200, headers: { 'Content-Type': 'text/html' } }),
    ));

    const { rerender } = render(
      <FileViewer
        projectId="project-1"
        projectKind="prototype"
        file={htmlPreviewFile()}
        liveHtml={source}
        manualEditEnterRequest={{ nonce: 1 }}
      />,
    );

    await acknowledgeRuntimeCaptureIfNeeded();
    await waitFor(() => {
      expect(screen.getByTestId('manual-edit-mode-toggle').getAttribute('aria-pressed')).toBe('true');
    });

    rerender(
      <FileViewer
        projectId="project-1"
        projectKind="prototype"
        file={htmlPreviewFile()}
        liveHtml={source}
        manualEditEnterRequest={{ nonce: 1 }}
        manualEditExitRequest={{ nonce: 2 }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('manual-edit-mode-toggle').getAttribute('aria-pressed')).toBe('false');
    });
  });

  it('uses the file-tab manual-edit toggle as the only edit entry in canvas detail', async () => {
    const source = '<!doctype html><html><body><main data-od-id="hero">Hero</main></body></html>';
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(source, { status: 200, headers: { 'Content-Type': 'text/html' } }),
    ));

    const toolbarHost = document.createElement('div');
    document.body.appendChild(toolbarHost);

    render(
      <FileViewer
        projectId="project-1"
        projectKind="prototype"
        file={htmlPreviewFile()}
        liveHtml={source}
        canvasArtboardDetailEmbed
        canvasDetailViewerToolbarHost={toolbarHost}
      />,
    );

    const toggle = await waitFor(() => {
      const node = toolbarHost.querySelector('[data-testid="manual-edit-mode-toggle"]');
      if (!(node instanceof HTMLButtonElement)) throw new Error('edit toggle missing from portaled toolbar');
      return node;
    });
    expect(screen.getAllByTestId('manual-edit-mode-toggle')).toHaveLength(1);
    expect(toolbarHost.querySelector('.viewer-toolbar-zoom')).toBeNull();

    fireEvent.click(toggle);
    await acknowledgeRuntimeCaptureIfNeeded();
    await waitFor(() => {
      expect(toggle.getAttribute('aria-pressed')).toBe('true');
    });
    toolbarHost.remove();
  });
});