// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { selectUploads, uploadBatch } from './composerUploads';
import { uploadSuperAgentFile } from './superAgentClient';

vi.mock('./superAgentClient', () => ({ uploadSuperAgentFile: vi.fn() }));

it('stops a batch on expired authentication and retains every remaining file for retry', async () => {
  const files = ['first.png', 'second.png', 'third.png'].map(name => new File(['test'], name));
  vi.mocked(uploadSuperAgentFile).mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }));
  const result = await uploadBatch(selectUploads({ files }), {
    id: 1, signal: new AbortController().signal, t: key => key, insert: vi.fn(),
  });
  expect(uploadSuperAgentFile).toHaveBeenCalledTimes(1);
  expect(result.authMessage).toContain('Sign in again');
  expect(selectUploads({ retry: result.failed }).map(entry => entry.upload.file)).toEqual(files);
});
