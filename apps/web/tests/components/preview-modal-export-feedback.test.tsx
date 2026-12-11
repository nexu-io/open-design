// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreviewModal } from '../../src/components/PreviewModal';

// Regression coverage for issue #1236: the PreviewModal share menu's
// exports (PDF / ZIP / standalone HTML) used to complete with no success
// feedback at all. Each action must now surface the shared export toast:
// a preparing state for async exports, then a result toast that names
// the downloaded file — except PDF, whose copy must say the print/export
// window was opened instead of claiming a saved file.
//
// On main (without the fix) no toast is rendered by these menu actions,
// so every test below fails; with the fix they pass.
//
// The exports module is mocked so the test can drive each exporter's
// resolution without real Blob downloads or print windows.

const { exportAsHtmlMock, exportAsPdfMock, exportAsZipMock } = vi.hoisted(() => ({
  exportAsHtmlMock: vi.fn(),
  exportAsPdfMock: vi.fn(),
  exportAsZipMock: vi.fn(),
}));

vi.mock('../../src/runtime/exports', () => ({
  captureHostIframeSnapshot: vi.fn(),
  exportAsHtml: exportAsHtmlMock,
  exportAsImage: vi.fn(),
  exportAsPdf: exportAsPdfMock,
  exportAsZip: exportAsZipMock,
  openSandboxedPreviewInNewTab: vi.fn(),
  requestPreviewSnapshot: vi.fn(),
  // Faithful re-implementation of the real slug rules for these titles.
  safeFilename: (name: string, fallback: string) =>
    (name || fallback).replace(/[^\w.\-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || fallback,
}));

const baseProps = {
  title: 'Sample',
  views: [{ id: 'main', label: 'Main', html: '<p>hello</p>' }],
  exportTitleFor: (id: string) => id,
};

function openShareMenu() {
  const share = screen.getByRole('button', { name: /share/i });
  fireEvent.click(share);
}

describe('PreviewModal export feedback (#1236)', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows a preparing toast, then "Download started: <file>" for ZIP', async () => {
    let resolveZip!: (result: 'download') => void;
    exportAsZipMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveZip = resolve;
      }),
    );
    render(<PreviewModal {...baseProps} onClose={() => {}} />);

    openShareMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /download as \.zip/i }));

    // Preparing state while the archive is being built.
    expect(await screen.findByText('Exporting…')).toBeTruthy();

    await act(async () => {
      resolveZip('download');
    });

    expect(await screen.findByText('Download started: main.zip')).toBeTruthy();
  });

  it('stays silent when the ZIP save is cancelled', async () => {
    exportAsZipMock.mockResolvedValueOnce('cancelled');
    render(<PreviewModal {...baseProps} onClose={() => {}} />);

    openShareMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /download as \.zip/i }));

    await act(async () => {});
    expect(screen.queryByText(/Download started/)).toBeNull();
    expect(screen.queryByText(/Saved:/)).toBeNull();
  });

  it('names the file for the standalone HTML export', async () => {
    render(<PreviewModal {...baseProps} onClose={() => {}} />);

    openShareMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /export as standalone html/i }));

    expect(await screen.findByText('Download started: main.html')).toBeTruthy();
  });

  it('says the print/export window opened for PDF instead of claiming a save', async () => {
    exportAsPdfMock.mockResolvedValueOnce(undefined);
    render(<PreviewModal {...baseProps} onClose={() => {}} />);

    openShareMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /export as pdf/i }));

    expect(await screen.findByText('Print/export window opened')).toBeTruthy();
    expect(
      screen.getByText(/nothing is saved until you do/i),
    ).toBeTruthy();
    expect(screen.queryByText(/Download started/)).toBeNull();
  });
});
