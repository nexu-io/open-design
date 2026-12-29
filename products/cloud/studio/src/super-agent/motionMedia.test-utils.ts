import * as v2 from '../motion/trackingV2';
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import type { MediaTestHarness } from './ConversationStreamGameScaffoldGuard.test';

export function registerMotionMediaTests({ renderForSubmit, clickSend, flush, getContainer }: MediaTestHarness) {
  it('adds multiple library assets to the Motion media stack without duplicating an attached version or editing the prompt', async () => {
    const clicks = vi.spyOn(v2, 'trackV2ElementClicked');
    const views = vi.spyOn(v2, 'trackV2ElementViewed');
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
    const tabs = getContainer().querySelectorAll<HTMLButtonElement>('.om-sa-motion-tab');
    await act(async () => tabs[1].click());
    const launch = clicks.mock.calls.find(([p]) => p.element === 'category_select');
    expect(launch?.[0]).toMatchObject({ option_value: 'launch', position: 2 });
    const traceId = launch?.[1]?.traceId;
    expect(traceId).toBeTruthy();
    expect(views.mock.calls.filter(([p]) => p.element === 'prompt' && p.template_id)).toHaveLength(4);
    expect(views.mock.calls.some(([p]) => p.element === 'motion_media_preview')).toBe(false);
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
    expect(clicks.mock.calls.filter(([p]) => p.element === 'motion_media_add')).toHaveLength(1);
    expect(clicks.mock.calls.find(([p]) => p.element === 'motion_media_source')?.[0].option_value).toBe('asset_library');
    const previews = views.mock.calls.filter(([p]) => p.element === 'motion_media_preview');
    expect(previews).toHaveLength(1);
    expect(previews[0][1]?.traceId).toBe(traceId);
    expect(previews[0][0].area).toBe('motion_media_asset_library');
    await act(async () => tabs[2].click());
    await clickSend();
    const submit = clicks.mock.calls.find(([p]) => p.element === 'motion_submit');
    expect(submit?.[0]).toMatchObject({ option_value: 'social', area: 'motion_with_media' });
    expect(submit?.[1]?.traceId).not.toBe(traceId);
    expect(submit?.[1]?.clickId).toBeTruthy();
    expect(sends[0].meta?.turnRequestId).toBe(submit?.[1]?.clickId);
    clicks.mockRestore();
    views.mockRestore();
    expect(sends[0].meta?.overrideAttachments).toEqual(assets.map(asset =>
      expect.objectContaining({ id: asset.id, kind: 'asset', versionId: asset.currentVersionId }),
    ));
  });

  it.each([false, true])('keeps Motion uploads out of the prompt and sends only retained media (guest preview: %s)', async guest => {
    const views = vi.spyOn(v2, 'trackV2ElementViewed');
    const previews = () => views.mock.calls.filter(([p]) => p.element === 'motion_media_preview');
    const uploaded: string[] = [];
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
      expect(previews()).toHaveLength(0);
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
        await act(async () => setCloudAuthHint('authenticated'));
        await flush();
        expect(uploaded).toEqual([]);
      }
      await clickSend();
      expect(uploaded).toEqual(guest ? ['second.png'] : ['first.png', 'second.png']);
      expect(previews()).toHaveLength(1);
      expect(previews()[0][0].area).toBe('motion_media_local_upload');
      expect(JSON.stringify(previews())).not.toContain('.png');
      expect(sends[0].text).toBe(query);
      expect(sends[0].meta?.overrideAttachments).toEqual([expect.objectContaining({ title: 'second.png' })]);
    } finally {
      if (guest) {
        act(() => {
          setCloudAuthHint(null);
          setCachedCloudDisklessMode(null);
        });
      }
      views.mockRestore();
      createUrl.mockRestore();
      revokeUrl.mockRestore();
    }
  });
}
