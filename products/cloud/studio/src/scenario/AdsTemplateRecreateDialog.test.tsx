// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assetMediaUrl } from '../../../shared/asset-library';
import { I18nProvider } from '../i18n/I18n';
import { CollectionCuratedCard } from './AdsTemplateCards';
import { AdsTemplateRecreateDialog, type AdsTemplateDraft } from './AdsTemplateRecreateDialog';
import type { CuratedAdTemplate } from './curatedAdTemplates';

const uploadLibraryAssetMock = vi.hoisted(() => vi.fn());
vi.mock('../motion/assetClient', () => ({
  uploadLibraryAsset: uploadLibraryAssetMock,
}));

const VIDEO_TEMPLATE: CuratedAdTemplate = {
  id: 'ugc-test-video',
  brand: 'SOLA',
  category: 'talking-head',
  badgeZh: '口播带货',
  badgeEn: 'TALKING-HEAD',
  titleZh: 'SOLA · 真实肤质手持种草',
  titleEn: 'SOLA · Authentic Skincare UGC',
  subZh: '自然光近景手持展示',
  subEn: 'Sunlit close-up handheld portrait built for social trust',
  poster: 'https://example.com/poster.webp',
  previewVideo: 'https://example.com/preview.mp4',
  ugcTrack: 'ugc',
  aspect: '9:16',
  scenarioId: 'black-friday',
  createModality: 'video',
  promptZh: '默认中文提示词',
  promptEn: 'Default English prompt',
};

describe('AdsTemplateRecreateDialog & CollectionCuratedCard regressions', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
  });

  it('preserves edited prompt on both primary Remix this look and single-asset CTAs', async () => {
    const onUpgradeToKit = vi.fn();
    const onCreateSingle = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <AdsTemplateRecreateDialog
            template={VIDEO_TEMPLATE}
            onClose={onClose}
            onUpgradeToKit={onUpgradeToKit}
            onCreateSingle={onCreateSingle}
          />
        </I18nProvider>,
      );
    });

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
    expect(dialog).toBeTruthy();
    expect(dialog?.getAttribute('tabindex')).toBe('-1');
    expect(dialog?.querySelector('.om-hub-lightbox-prompt-field textarea.om-hub-lightbox-prompt')).toBeTruthy();

    const textarea = dialog!.querySelector('textarea.om-hub-lightbox-prompt') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(textarea, '自定义编辑后的提示词：暖光特写');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const primaryCta = dialog!.querySelector('.om-ads-recreate-primary') as HTMLButtonElement;
    const secondaryCta = dialog!.querySelector('.om-ads-lightbox-secondary') as HTMLButtonElement;

    await act(async () => {
      primaryCta.click();
    });
    expect(onCreateSingle).toHaveBeenCalledTimes(1);
    const singlePayload = onCreateSingle.mock.calls[0]![0];
    expect(singlePayload.template.promptZh).toBe('自定义编辑后的提示词：暖光特写');
    expect(singlePayload.template.promptEn).toBe('自定义编辑后的提示词：暖光特写');

    await act(async () => {
      secondaryCta.click();
    });
    expect(onUpgradeToKit).toHaveBeenCalledTimes(1);
    const kitPayload = onUpgradeToKit.mock.calls[0]![1];
    expect(kitPayload.template.promptZh).toBe('自定义编辑后的提示词：暖光特写');
    expect(kitPayload.template.promptEn).toBe('自定义编辑后的提示词：暖光特写');

    await act(async () => {
      dialog!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('defers mounting template video until active and hovered or intersecting', async () => {
    const format = { id: 'tall' as const, ratio: '9:16', cssAspect: '9 / 16', aspectNum: 9 / 16, isWide: false };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <CollectionCuratedCard
            item={VIDEO_TEMPLATE}
            format={format}
            active={false}
            onSelect={() => {}}
          />
        </I18nProvider>,
      );
    });

    const card = host.querySelector('[data-curated-template="ugc-test-video"]') as HTMLElement;
    expect(card.querySelector('video')).toBeNull();
    expect(card.querySelector('img')?.getAttribute('src')).toBe(VIDEO_TEMPLATE.poster);

    await act(async () => {
      card.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(card.querySelector('video')).toBeNull();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <CollectionCuratedCard
            item={VIDEO_TEMPLATE}
            format={format}
            active
            onSelect={() => {}}
          />
        </I18nProvider>,
      );
    });

    await act(async () => {
      card.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
    });
    expect(card.querySelector('video')?.getAttribute('src')).toBe(VIDEO_TEMPLATE.previewVideo);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <CollectionCuratedCard
            item={VIDEO_TEMPLATE}
            format={format}
            active={false}
            onSelect={() => {}}
          />
        </I18nProvider>,
      );
    });
    expect(card.querySelector('video')).toBeNull();
  });

  it('surfaces product-photo upload failures with inline error, retry, and remove instead of showing ready copy', async () => {
    uploadLibraryAssetMock.mockReset();
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-upload-fail');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const uploadSpy = uploadLibraryAssetMock
      .mockRejectedValueOnce(new Error('Unauthorized'))
      .mockResolvedValueOnce({
        id: 'asset-retry-1',
        currentVersionId: 'ver-retry-1',
        name: 'serum.png',
      });

    const onUpgradeToKit = vi.fn();
    const onCreateSingle = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AdsTemplateRecreateDialog
            template={VIDEO_TEMPLATE}
            onClose={vi.fn()}
            onUpgradeToKit={onUpgradeToKit}
            onCreateSingle={onCreateSingle}
          />
        </I18nProvider>,
      );
    });

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    const fileInput = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(['pixels'], 'serum.png', { type: 'image/png' });
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });

    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const uploadBox = dialog.querySelector('.om-ads-lightbox-upload')!;
    expect(uploadBox.getAttribute('data-error')).toBe('true');
    expect(uploadBox.querySelector('[role="alert"]')?.textContent).toContain('Could not upload serum.png');
    expect(uploadBox.textContent).not.toContain('Your product will replace the template subject');
    expect((dialog.querySelector('.om-ads-recreate-primary') as HTMLButtonElement).disabled).toBe(true);
    expect((dialog.querySelector('.om-ads-lightbox-secondary') as HTMLButtonElement).disabled).toBe(true);

    // Retry succeeds -> transitions to ready state and emits assetMediaUrl instead of blob:
    const retryBtn = uploadBox.querySelector<HTMLButtonElement>('.om-ads-lightbox-upload-retry')!;
    expect(retryBtn).toBeTruthy();
    await act(async () => {
      retryBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(uploadSpy).toHaveBeenCalledTimes(2);
    expect(uploadBox.getAttribute('data-error')).toBeNull();
    expect(uploadBox.textContent).toContain('Your product will replace the template subject');
    expect((dialog.querySelector('.om-ads-lightbox-secondary') as HTMLButtonElement).disabled).toBe(false);

    await act(async () => {
      (dialog.querySelector('.om-ads-lightbox-secondary') as HTMLButtonElement).click();
    });
    expect(onUpgradeToKit).toHaveBeenCalledTimes(1);
    const payload = onUpgradeToKit.mock.calls[0]![1];
    expect(payload.uploadedReference).toEqual({
      reference: { type: 'asset', assetId: 'asset-retry-1', versionId: 'ver-retry-1' },
      name: 'serum.png',
    });
    expect(payload.customProductPreview).toBe(assetMediaUrl('asset-retry-1', 'ver-retry-1'));
    expect(payload.customProductPreview).not.toContain('blob:');
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('allows removing a failed upload to re-enable CTAs and restores draft thumbnails via assetMediaUrl', async () => {
    uploadLibraryAssetMock.mockReset();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-remove-fail');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    uploadLibraryAssetMock.mockRejectedValue(new Error('Network error'));

    const draftRef: { current: AdsTemplateDraft | null } = {
      current: {
        templateId: VIDEO_TEMPLATE.id,
        brand: 'SOLA',
        sellingPoint: '',
        priceTag: '',
        selectedSpecId: '',
        sizePack: 'single',
        uploadedReference: {
          reference: { type: 'asset', assetId: 'draft-asset-1', versionId: 'draft-ver-1' },
          name: 'bottle.png',
        },
      },
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AdsTemplateRecreateDialog
            draft={draftRef}
            template={VIDEO_TEMPLATE}
            onClose={vi.fn()}
            onUpgradeToKit={vi.fn()}
            onCreateSingle={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    const restoredThumb = dialog.querySelector<HTMLImageElement>('.om-ads-lightbox-upload-thumb')!;
    expect(restoredThumb.getAttribute('src')).toBe(assetMediaUrl('draft-asset-1', 'draft-ver-1'));

    // Replace with a failing upload, then remove it -> CTAs become enabled again.
    const removeBtn = dialog.querySelector<HTMLButtonElement>('.om-ads-lightbox-upload-remove')!;
    await act(async () => {
      removeBtn.click();
    });
    const fileInput = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(['pixels'], 'broken.png', { type: 'image/png' });
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect((dialog.querySelector('.om-ads-recreate-primary') as HTMLButtonElement).disabled).toBe(true);

    const removeFailedBtn = dialog.querySelector<HTMLButtonElement>('.om-ads-lightbox-upload-remove')!;
    await act(async () => {
      removeFailedBtn.click();
    });
    expect(dialog.querySelector('.om-ads-lightbox-upload-error')).toBeNull();
    expect((dialog.querySelector('.om-ads-recreate-primary') as HTMLButtonElement).disabled).toBe(false);
  });
});
