// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { FigmaImportResult } from '@open-design/contracts';

import { FigmaImportModal } from '../../src/components/FigmaImportModal';
import { importProjectFigma } from '../../src/providers/registry';

vi.mock('../../src/providers/registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/providers/registry')>()),
  importProjectFigma: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const importedResult: FigmaImportResult = {
  snapshotDir: 'figma',
  files: ['figma/DESIGN-context.md'],
  inventory: {
    decoded: true,
    source: 'fig-file',
    nodeCount: 3,
    pageCount: 1,
    frameCount: 1,
    componentCount: 0,
    colors: [],
    fonts: [],
    assetCount: 0,
    hasThumbnail: false,
    warnings: [],
  },
  contextPath: 'figma/DESIGN-context.md',
  suggestedPrompt: 'Build it.',
  label: 'product.fig',
};

function chooseFigFile() {
  const input = document.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error('expected .fig input');
  const file = new File(['fig'], 'product.fig', { type: 'application/octet-stream' });
  fireEvent.change(input, { target: { files: [file] } });
  return file;
}

it('keeps the dialog open, preserves the entered URL and notes, and reports the URL failure', async () => {
  const onClose = vi.fn();
  const onFigmaUrl = vi.fn().mockRejectedValue(new Error('network down.'));
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  process.on('unhandledRejection', onUnhandled);
  try {
    render(
      <FigmaImportModal
        onClose={onClose}
        resolveProjectId={async () => 'project-a'}
        onImported={vi.fn()}
        onFigmaUrl={onFigmaUrl}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Figma URL' }));
    const urlInput = screen.getByPlaceholderText('https://figma.com/design/…');
    const notesInput = screen.getByPlaceholderText(/Optional: notes/);
    fireEvent.change(urlInput, {
      target: { value: 'https://figma.com/design/ABC123/product' },
    });
    fireEvent.change(notesInput, { target: { value: 'Keep the hero' } });

    fireEvent.click(screen.getByRole('button', { name: 'Import & build' }));

    const alert = await screen.findByRole('alert');
    expect(onFigmaUrl).toHaveBeenCalledWith(
      'https://figma.com/design/ABC123/product',
      'Keep the hero',
    );
    expect(alert.textContent).toContain('network down');
    expect(alert.textContent).toContain('kept');
    expect(alert.textContent).toMatch(/try again/i);
    // The detail keeps its own period; the composed message must not double it.
    expect(alert.textContent).not.toContain('..');
    expect(onClose).not.toHaveBeenCalled();
    expect((urlInput as HTMLInputElement).value).toBe(
      'https://figma.com/design/ABC123/product',
    );
    expect((notesInput as HTMLTextAreaElement).value).toBe('Keep the hero');

    // Give any stray rejection a macrotask to surface before checking the wire.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(unhandled).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

it('submits the URL once under a rapid double click and disables the dialog until it resolves', async () => {
  const pending = deferred<void>();
  const onFigmaUrl = vi.fn(() => pending.promise);
  const onClose = vi.fn();
  render(
    <FigmaImportModal
      onClose={onClose}
      resolveProjectId={async () => 'project-a'}
      onImported={vi.fn()}
      onFigmaUrl={onFigmaUrl}
    />,
  );

  fireEvent.click(screen.getByRole('tab', { name: 'Figma URL' }));
  const urlInput = screen.getByPlaceholderText('https://figma.com/design/…');
  const notesInput = screen.getByPlaceholderText(/Optional: notes/);
  fireEvent.change(urlInput, {
    target: { value: 'https://figma.com/file/ABC123/product' },
  });
  fireEvent.change(notesInput, { target: { value: 'Checkout flow' } });

  const submit = screen.getByRole('button', { name: 'Import & build' });
  act(() => {
    submit.click();
    submit.click();
  });

  expect(onFigmaUrl).toHaveBeenCalledTimes(1);
  expect(onFigmaUrl).toHaveBeenCalledWith(
    'https://figma.com/file/ABC123/product',
    'Checkout flow',
  );
  expect(submit).toBeDisabled();
  expect(submit.textContent).toContain('Creating…');
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
  expect(screen.getByRole('tab', { name: 'Upload .fig' })).toBeDisabled();
  expect(screen.getByRole('tab', { name: 'Figma URL' })).toBeDisabled();
  expect(urlInput).toBeDisabled();
  expect(notesInput).toBeDisabled();
  expect(screen.getByRole('dialog')).toHaveAttribute('aria-busy', 'true');

  await act(async () => {
    pending.resolve();
    await pending.promise;
  });
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});

it('calls onImportFailed on a .fig decode failure and surfaces both the import error and cleanup outcome', async () => {
  vi.mocked(importProjectFigma).mockResolvedValue({
    ok: false,
    error: 'Asset bundle is corrupt.',
  });
  const onImportFailed = vi.fn().mockResolvedValue('Removed the empty project.');
  render(
    <FigmaImportModal
      onClose={vi.fn()}
      resolveProjectId={async () => 'project-a'}
      onImported={vi.fn()}
      onImportFailed={onImportFailed}
    />,
  );

  chooseFigFile();
  fireEvent.click(screen.getByRole('button', { name: 'Import & build' }));

  const alert = await screen.findByRole('alert');
  expect(onImportFailed).toHaveBeenCalledWith('project-a');
  expect(alert.textContent).toContain('Asset bundle is corrupt.');
  expect(alert.textContent).toContain('Removed the empty project.');

  cleanup();
  onImportFailed.mockRejectedValue(new Error('cleanup endpoint unavailable'));
  render(
    <FigmaImportModal
      onClose={vi.fn()}
      resolveProjectId={async () => 'project-a'}
      onImported={vi.fn()}
      onImportFailed={onImportFailed}
    />,
  );

  chooseFigFile();
  fireEvent.click(screen.getByRole('button', { name: 'Import & build' }));

  const rejectedAlert = await screen.findByRole('alert');
  expect(rejectedAlert.textContent).toContain('Asset bundle is corrupt.');
  expect(rejectedAlert.textContent).toContain(
    'Could not remove the empty project created for this import; it may remain in your projects.',
  );
});

it('surfaces only the import error when no cleanup hook is supplied', async () => {
  vi.mocked(importProjectFigma).mockResolvedValue({
    ok: false,
    error: 'The decoder rejected this file.',
  });
  render(
    <FigmaImportModal
      onClose={vi.fn()}
      resolveProjectId={async () => 'project-a'}
      onImported={vi.fn()}
    />,
  );

  chooseFigFile();
  fireEvent.click(screen.getByRole('button', { name: 'Import & build' }));

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('The decoder rejected this file.');
  expect(alert.textContent).not.toContain('Could not remove the empty project');
});

it('imports a .fig once under a rapid double click', async () => {
  const pending = deferred<{ ok: true; result: FigmaImportResult }>();
  vi.mocked(importProjectFigma).mockReturnValue(pending.promise);
  const resolveProjectId = vi.fn(async () => 'project-a');
  const onImported = vi.fn();
  render(
    <FigmaImportModal
      onClose={vi.fn()}
      resolveProjectId={resolveProjectId}
      onImported={onImported}
    />,
  );

  const file = chooseFigFile();
  const submit = screen.getByRole('button', { name: 'Import & build' });
  act(() => {
    submit.click();
    submit.click();
  });

  await waitFor(() => expect(resolveProjectId).toHaveBeenCalledTimes(1));
  expect(importProjectFigma).toHaveBeenCalledTimes(1);
  expect(importProjectFigma).toHaveBeenCalledWith('project-a', file, undefined, null);
  expect(submit).toBeDisabled();
  expect(submit.textContent).toContain('Decoding…');

  await act(async () => {
    pending.resolve({ ok: true, result: importedResult });
    await pending.promise;
  });
  await waitFor(() => expect(onImported).toHaveBeenCalledWith(importedResult, 'project-a'));
});
