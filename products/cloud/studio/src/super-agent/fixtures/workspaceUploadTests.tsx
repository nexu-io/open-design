import { act } from 'react';
import type { Root } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { apiUrl } from '../../../../shared/api-paths';
import { SUPER_AGENT_API, type SuperAgentResourceCatalog } from '../../../../shared/super-agent';
import { I18nProvider } from '../../i18n/I18n';
import { SuperAgentWorkspace } from '../SuperAgentWorkspace';
import { clearSuperAgentCache } from '../superAgentClient';

export function registerWorkspaceUploadTests(
  current: () => { root: Root; container: HTMLDivElement },
  sampleResources: SuperAgentResourceCatalog,
  flush: () => Promise<void>,
) {
  async function renderUploads(onUpload: (name: string, path: string) => { error: string; status: number } | void) {
    clearSuperAgentCache();
    const { root, container } = current();
    let sequence = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith(apiUrl('settings/agents'))) {
        return json({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
      }
      if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return json(sampleResources);
      if (url === `${SUPER_AGENT_API}/chats`) return json({ conversations: [] });
      if (url === `${SUPER_AGENT_API}/uploads` && init?.method === 'POST') {
        const headers = new Headers(init.headers);
        const name = decodeURIComponent(headers.get('X-File-Name') || '');
        const path = decodeURIComponent(headers.get('X-File-Path') || name);
        const failure = onUpload(name, path);
        if (failure) return json({ error: failure.error }, failure.status);
        return json({
          attachment: { id: `up-${++sequence}`, kind: 'file', title: path, subtitle: 'Uploaded file', rootKey: 'upload', filePath: path },
        });
      }
      return json({});
    });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={null}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();
    return container;
  }

  it('keeps folder paths of a dropped folder, uploads the rest when one file fails and says which files were left out', async () => {
    const uploads: { name: string; path: string }[] = [];

    const container = await renderUploads((name, path) => {
      uploads.push({ name, path });
      if (name === 'huge.bin') return { error: 'Uploaded file exceeds 50 MB limit', status: 413 };
    });

    type Entry = { isFile: boolean; isDirectory: boolean; name: string; file?: (ok: (file: File) => void) => void; createReader?: () => { readEntries: (ok: (entries: Entry[]) => void) => void } };
    const file = (name: string): Entry => ({ isFile: true, isDirectory: false, name, file: ok => ok(new File(['{}'], name, { type: 'application/json' })) });
    const folder = (name: string, children: Entry[]): Entry => ({
      isFile: false,
      isDirectory: true,
      name,
      createReader: () => {
        let done = false;
        return { readEntries: ok => { ok(done ? [] : children); done = true; } };
      },
    });
    const levels = folder('levels', [folder('one', [file('map.json')]), folder('two', [file('map.json')]), file('huge.bin')]);
    const streamEl = container.querySelector<HTMLElement>('.om-sa-stream')!;
    await act(async () => {
      const dropEv = new Event('drop', { bubbles: true, cancelable: true }) as unknown as DragEvent;
      Object.defineProperty(dropEv, 'dataTransfer', { value: { items: [{ webkitGetAsEntry: () => levels }], files: [], types: ['Files'] } });
      streamEl.dispatchEvent(dropEv);
      await flush();
    });
    await flush();

    expect(uploads).toEqual([
      { name: 'map.json', path: 'levels/one/map.json' },
      { name: 'map.json', path: 'levels/two/map.json' },
      { name: 'huge.bin', path: 'levels/huge.bin' },
    ]);
    const inlineTitles = [...container.querySelectorAll('.om-sa-composer .om-sa-inline-mention')].map(el => el.textContent?.trim());
    expect(inlineTitles).toEqual(['levels/one/map.json', 'levels/two/map.json']);
    expect(document.body.textContent).toContain('1 files were not uploaded: levels/huge.bin (Uploaded file exceeds 50 MB limit)');
  });

  it('lists omitted filenames when selecting more than 30 files (OPEND-6388)', async () => {
    const uploadAttempts: string[] = [];

    const container = await renderUploads((_, path) => { uploadAttempts.push(path); });

    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]:not([webkitdirectory])')!;
    const thirtyOneFiles = Array.from({ length: 31 }, (_, i) =>
      new File(['{}'], `file-${String(i + 1).padStart(2, '0')}.json`, { type: 'application/json' }),
    );
    await act(async () => {
      Object.defineProperty(fileInput, 'files', { value: thirtyOneFiles, configurable: true });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await flush();
    });
    await flush();

    expect(uploadAttempts.length).toBe(30);
    expect(document.body.textContent).toContain('A message can carry 30 files; 1 more were not added: file-31.json');
    const skippedRows = [...container.querySelectorAll('.om-sa-upload-status-item[data-status="skipped"]')];
    expect(skippedRows.length).toBe(1);
    expect(skippedRows[0].textContent).toContain('file-31.json');
    expect(container.querySelectorAll('.om-sa-upload-status-item[data-status="uploaded"]').length).toBe(30);
  });

  it('shows all failed items without truncating to 3 and retries failed uploads in place (OPEND-6388)', async () => {
    let shouldFailBatch = true;
    const uploadAttempts: string[] = [];

    const container = await renderUploads((_, path) => {
      uploadAttempts.push(path);
      if (shouldFailBatch && path.startsWith('fail-')) return { error: `Network error for ${path}`, status: 500 };
    });

    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]:not([webkitdirectory])')!;
    const mixedFiles = [
      new File(['{}'], 'ok-1.json', { type: 'application/json' }),
      new File(['{}'], 'fail-1.json', { type: 'application/json' }),
      new File(['{}'], 'fail-2.json', { type: 'application/json' }),
      new File(['{}'], 'fail-3.json', { type: 'application/json' }),
      new File(['{}'], 'fail-4.json', { type: 'application/json' }),
      new File(['{}'], 'fail-5.json', { type: 'application/json' }),
      new File(['{}'], 'ok-2.json', { type: 'application/json' }),
    ];
    await act(async () => {
      Object.defineProperty(fileInput, 'files', { value: mixedFiles, configurable: true });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await flush();
    });
    await flush();

    expect(document.body.textContent).toContain('5 files were not uploaded:');
    for (let i = 1; i <= 5; i += 1) {
      expect(document.body.textContent).toContain(`fail-${i}.json`);
    }
    expect(document.body.textContent).not.toContain(', and more');
    const statusItems = [...container.querySelectorAll('.om-sa-upload-status-item')];
    expect(statusItems.length).toBe(7);
    expect(container.querySelectorAll('.om-sa-upload-status-item[data-status="failed"]').length).toBe(5);
    expect(container.querySelectorAll('.om-sa-upload-status-item[data-status="uploaded"]').length).toBe(2);

    // Clicking "Retry failed" re-uploads ONLY the 5 failed files, attaches them, and clears the status panel once recovered.
    shouldFailBatch = false;
    uploadAttempts.length = 0;
    const retryAllBtn = container.querySelector<HTMLButtonElement>('.om-sa-upload-status-retry')!;
    expect(retryAllBtn).toBeTruthy();
    await act(async () => {
      retryAllBtn.click();
      await flush();
    });
    await flush();

    expect(uploadAttempts).toEqual(['fail-1.json', 'fail-2.json', 'fail-3.json', 'fail-4.json', 'fail-5.json']);
    expect(container.querySelector('.om-sa-upload-status')).toBeNull();
    const finalInlineTitles = [...container.querySelectorAll('.om-sa-composer .om-sa-inline-mention')].map(el => el.textContent?.trim());
    expect(finalInlineTitles).toEqual(['ok-1.json', 'ok-2.json', 'fail-1.json', 'fail-2.json', 'fail-3.json', 'fail-4.json', 'fail-5.json']);
  });
}
