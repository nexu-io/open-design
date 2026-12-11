// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { FigmaImportModal } from '../../src/components/FigmaImportModal';
import { importProjectFigma } from '../../src/providers/registry';
import { workspaceContextFixture } from '../helpers/workspace-context';

vi.mock('../../src/providers/registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/providers/registry')>()),
  importProjectFigma: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderModal() {
  render(
    <FigmaImportModal
      onClose={vi.fn()}
      resolveProjectId={async () => 'project-a'}
      workspaceContext={workspaceContextFixture({ workspaceId: 'workspace-a', workspaceMemberId: 'member-a' })}
      onImported={vi.fn()}
    />,
  );
  const input = document.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error('expected file input');
  return input;
}

it('offers .pen next to .fig in the file picker', () => {
  const input = renderModal();
  expect(input.accept.split(',').map((type) => type.trim())).toEqual(['.fig', '.pen']);
});

it('uploads a picked Pencil .pen document through the same import', async () => {
  vi.mocked(importProjectFigma).mockResolvedValue({
    ok: true,
    result: {
      snapshotDir: 'figma',
      files: ['figma/DESIGN-context.md', 'figma/source.pen'],
      inventory: {
        decoded: true,
        source: 'pen-file',
        nodeCount: 4,
        pageCount: 1,
        frameCount: 1,
        componentCount: 0,
        colors: ['#3366ff'],
        fonts: [],
        assetCount: 0,
        hasThumbnail: false,
        warnings: [],
      },
      contextPath: 'figma/DESIGN-context.md',
      suggestedPrompt: 'Build it.',
      label: 'canvas.pen',
    },
  });
  const input = renderModal();
  const file = new File(['{"version":"2.28","children":[]}'], 'canvas.pen', { type: 'application/json' });

  fireEvent.change(input, { target: { files: [file] } });
  expect(screen.getByText('canvas.pen')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Import & build' }));

  await waitFor(() => {
    expect(importProjectFigma).toHaveBeenCalledWith('project-a', file, undefined, expect.anything());
  });
});

it('still turns away files that are neither .fig nor .pen', () => {
  const input = renderModal();
  fireEvent.change(input, { target: { files: [new File(['x'], 'mock.sketch')] } });
  expect(screen.getByText(/isn’t a \.fig or \.pen file/)).toBeTruthy();
  expect(importProjectFigma).not.toHaveBeenCalled();
});
