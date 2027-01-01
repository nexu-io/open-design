// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from 'vitest';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { getStudioSaveSnapshot } from '../utils/studioSaveState';
import { editPanelComposition } from './compositionPanelEdits';

function nativePanel(readFailure = false) {
  const projectId = crypto.randomUUID();
  setCachedCloudDisklessMode(false);
  vi.stubGlobal('fetch', async () => readFailure
    ? new Response(null, { status: 403 }) : Response.json({ content: 'original' }));
  onTestFinished(() => {
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
  });
  return { projectId, activeCompPath: null, previewIframeRef: { current: null },
    writeProjectFile: vi.fn(), recordEdit: vi.fn(), reloadPreview: vi.fn() };
}

it.each(['read failure', 'no change', 'transform error'])('releases a queued native edit after %s', async outcome => {
  const shell = nativePanel(outcome === 'read failure');
  const { projectId } = shell;
  const invalid = new Error('Invalid edit');
  const edit = editPanelComposition(shell, 'Edit', source => {
    if (outcome === 'transform error') throw invalid;
    return source;
  });
  expect.soft(getStudioSaveSnapshot(projectId).pending).toBe(1);
  if (outcome === 'no change') await expect(edit).resolves.toEqual([]);
  else if (outcome === 'read failure') await expect(edit).rejects.toThrow();
  else await expect(edit).rejects.toBe(invalid);
  expect(getStudioSaveSnapshot(projectId)).toMatchObject({
    pending: 0, savedAt: null, failed: outcome === 'read failure',
  });
  expect(shell.writeProjectFile).not.toHaveBeenCalled();
});

it('preserves a failed native write when the next transform rejects', async () => {
  const shell = nativePanel();
  shell.writeProjectFile.mockRejectedValueOnce(new Error('Write failed'));
  await expect(editPanelComposition(shell, 'Edit', () => 'changed')).rejects.toThrow('Write failed');
  const failed = getStudioSaveSnapshot(shell.projectId);
  expect(failed).toMatchObject({ pending: 0, failed: true });
  await expect(editPanelComposition(shell, 'Edit', async () => { throw new Error('Invalid edit'); })).rejects.toThrow('Invalid edit');
  expect(getStudioSaveSnapshot(shell.projectId)).toEqual(failed);
  expect(shell.writeProjectFile).toHaveBeenCalledTimes(1);
});
