// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from 'vitest';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { getStudioSaveSnapshot } from '../utils/studioSaveState';
import { editPanelComposition } from './compositionPanelEdits';

it.each(['read failure', 'no change', 'transform error'])('releases a queued native edit after %s', async outcome => {
  const projectId = crypto.randomUUID();
  setCachedCloudDisklessMode(false);
  vi.stubGlobal('fetch', async () => outcome === 'read failure'
    ? new Response(null, { status: 403 }) : Response.json({ content: 'original' }));
  onTestFinished(() => {
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
  });
  const shell = { projectId, activeCompPath: null, previewIframeRef: { current: null },
    writeProjectFile: vi.fn(), recordEdit: vi.fn(), reloadPreview: vi.fn() };
  const edit = editPanelComposition(shell, 'Edit', source => {
    if (outcome === 'transform error') throw new Error('Invalid edit');
    return source;
  });
  expect.soft(getStudioSaveSnapshot(projectId).pending).toBe(1);
  if (outcome === 'no change') await expect(edit).resolves.toEqual([]);
  else await expect(edit).rejects.toThrow();
  expect(getStudioSaveSnapshot(projectId)).toMatchObject({ pending: 0, savedAt: null });
  expect(shell.writeProjectFile).not.toHaveBeenCalled();
});
