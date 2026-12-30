import { act } from 'react';
import type { vi } from 'vitest';

export function mockDraftUpload(fetcher: ReturnType<typeof vi.fn>) {
  const baseFetcher = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    if (new URL(input, location.origin).pathname.endsWith('/super-agent/uploads') && init?.method === 'POST') {
      return Response.json({ attachment: {
        id: 'draft-upload', kind: 'file', title: 'notes.txt', subtitle: 'Uploaded file',
        rootKey: 'upload', filePath: 'notes.txt', sizeBytes: 5, mimeType: 'text/plain',
      } });
    }
    return baseFetcher(input, init);
  });
}

export async function uploadDraftAttachment(container: HTMLElement) {
  const fileInput = container.querySelector<HTMLInputElement>('.om-sa-stream input[type="file"]')!;
  await act(async () => {
    Object.defineProperty(fileInput, 'files', { value: [new File(['notes'], 'notes.txt', { type: 'text/plain' })], configurable: true });
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
