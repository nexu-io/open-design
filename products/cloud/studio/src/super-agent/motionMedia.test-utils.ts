import { bindChatAccount } from '../motion/chatOwner';
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import type { MediaTestHarness } from './ConversationStreamGameScaffoldGuard.test';

export function registerMotionMediaTests({ renderForSubmit, clickSend, flush, getContainer }: MediaTestHarness) {
  it('adds multiple library assets to the Motion media stack without duplicating an attached version or editing the prompt', async () => {
    const assets = ['cover', 'product', 'detail'].map(id => ({
      id, name: id + '.png', modality: 'image', currentVersionId: id + '-v1',
      versions: [{ id: id + '-v1', source: 'upload', mimeType: 'image/png', filename: id + '.png' }],
    }));
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (/\b\w+_assets_use\b/.test(String(init?.body))) {
        return Response.json({ assets, total: assets.length, nextOffset: null });
      }
      return Response.json({ games: [], items: [] });
    }));
    const query = 'Animate my product photos.';
    const { sends } = renderForSubmit({
      requestedMode: 'motion', promptText: query, engine: 'codex', onSendResult: true,
      attachments: [{ kind: 'asset', id: 'cover', title: 'cover.png', modality: 'image', versionId: 'cover-v1' }],
      agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
    });
    await flush();
    const picker = getContainer().querySelector('.om-sa-motion-media')!;
    const corner = picker.querySelector<HTMLButtonElement>('.om-sa-motion-media-add')!;
    const list = picker.querySelector('.om-sa-motion-media-list')!;
    // The pointer crosses the list padding before reaching the corner add action.
    await act(async () => {
      list.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
      corner.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse', relatedTarget: list }));
    });
    expect(picker.hasAttribute('data-open')).toBe(false);
    await act(async () => corner.click());
    expect(picker.hasAttribute('data-open')).toBe(false);
    const choices = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(choices.map(item => item.textContent)).toEqual(['Upload files', 'Add from asset library']);
    await act(async () => { choices[1].click(); });
    await act(async () => { await vi.dynamicImportSettled(); });
    await vi.waitFor(async () => {
      await flush();
      expect(document.querySelectorAll('.om-asset-picker .om-asset-open')).toHaveLength(3);
    });
    const library = document.querySelector('.om-asset-picker')!;
    expect(library.querySelector('[data-attached] [aria-label="cover.png"]')).toBeTruthy();
    for (const name of ['product.png', 'detail.png']) {
      await act(async () => library.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!.click());
    }
    const add = [...library.querySelectorAll('button')].find(button => button.textContent === 'Add (2)')!;
    await act(async () => add.click());
    expect(picker.querySelectorAll('.om-sa-motion-media-thumb')).toHaveLength(3);
    expect(getContainer().querySelector('.om-sa-composer-editor')?.textContent).toBe(query);
    await clickSend();
    expect(sends[0].meta?.overrideAttachments).toEqual(assets.map(asset =>
      expect.objectContaining({ id: asset.id, kind: 'asset', versionId: asset.currentVersionId }),
    ));
  });

  it.each([false, true])('keeps Motion uploads out of the prompt and sends only retained media (guest preview: %s)', async guest => {
    const uploaded: string[] = [];
    const owners: (string | null)[][] = [];
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockImplementation(file => 'blob:' + (file as File).name);
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    if (guest) {
      setCachedCloudDisklessMode(true);
      setCloudAuthHint('guest');
    }
    try {
      const files = ['first.png', 'second.png'].map(name => new File(['image'], name, { type: 'image/png' }));
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).endsWith('/super-agent/uploads')) {
          const title = new Headers(init?.headers).get('X-File-Name')!;
          const headers = new Headers(init?.headers);
          owners.push([headers.get('x-studio-draft-user-id'), headers.get('x-studio-draft-workspace-id')]);
          uploaded.push(title);
          return Response.json({ attachment: { kind: 'file', title, id: title, mimeType: 'image/png', previewUrl: '/' + title } });
        }
        return Response.json({ games: [], items: [] });
      }));
      const query = 'Animate these photos.';
      const { sends } = renderForSubmit({
        requestedMode: 'motion', promptText: query, engine: 'codex', onSendResult: true,
        agents: [{ id: 'codex', label: 'Codex', icon: 'codex', installed: true, auth: 'signed-in', models: [] }],
      });
      await flush();
      const picker = getContainer().querySelector('.om-sa-motion-media')!;
      const input = picker.querySelector('input')!;
      expect(input.multiple).toBe(true);
      expect(input.accept).toBe('image/*,video/*,audio/*');
      const chooseFiles = vi.spyOn(input, 'click');
      await act(async () => picker.querySelector<HTMLButtonElement>('.om-sa-motion-media-add')!.click());
      expect(chooseFiles).not.toHaveBeenCalled();
      const upload = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === 'Upload files')!;
      await act(async () => upload.click());
      expect(chooseFiles).toHaveBeenCalledOnce();
      Object.defineProperty(input, 'files', { value: files });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
      await flush();
      expect(picker.querySelectorAll('.om-sa-motion-media-thumb')).toHaveLength(2);
      expect(getContainer().querySelector('.om-sa-composer-editor')?.textContent).toBe(query);
      expect(getContainer().querySelector('.om-sa-composer-chips')).toBeNull();
      await act(async () => picker.querySelector<HTMLButtonElement>('.om-sa-motion-media-thumb')!.click());
      await act(async () => picker.querySelector<HTMLButtonElement>('[aria-label="Remove first.png"]')!.click());
      expect(picker.querySelectorAll('.om-sa-motion-media-thumb')).toHaveLength(1);
      if (guest) {
        expect(uploaded).toEqual([]);
        await act(async () => {
          bindChatAccount({ state: 'signed-in', userId: 'first', activeWorkspace: { id: 'shared' } } as Parameters<typeof bindChatAccount>[0]);
          setCloudAuthHint('authenticated');
        });
        await flush();
        expect(uploaded).toEqual([]);
      }
      await clickSend();
      expect(owners).toEqual(guest ? [['first', 'shared']] : [[null, null], [null, null]]);
      expect(uploaded).toEqual(guest ? ['second.png'] : ['first.png', 'second.png']);
      expect(sends[0].text).toBe(query);
      expect(sends[0].meta?.overrideAttachments).toEqual([expect.objectContaining({ title: 'second.png' })]);
    } finally {
      if (guest) {
        act(() => {
          bindChatAccount(null);
          setCloudAuthHint(null);
          setCachedCloudDisklessMode(null);
        });
      }
      createUrl.mockRestore();
      revokeUrl.mockRestore();
    }
  });
}
