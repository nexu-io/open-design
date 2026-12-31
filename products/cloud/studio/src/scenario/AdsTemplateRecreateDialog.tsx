import { useCallback, useEffect, useRef, useState, type ChangeEvent, type RefObject } from 'react';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { assetMediaUrl, type AssetReference } from '../../../shared/asset-library';
import type { ScenarioId } from '../../../shared/scenarios';
import { useI18n } from '../i18n/I18n';
import { uploadLibraryAsset } from '../motion/assetClient';
import '../motion/sceneDiscovery.css';
import { reportAdsClick, reportAdsDismiss, reportAdsRecreateModalShown, reportAdsRecreateV2Click } from './adsTracking';
import { resolveCuratedTemplateTrackingModality } from './adsTemplateLayout';
import { formatKitStyleTitle } from './adsKitStyleCatalog';
import type { CuratedAdTemplate } from './curatedAdTemplates';
import { MARKETPLACE_TEMPLATE_IDS } from './marketplaceImageTemplates';
import { RiArrowDownSLine, RiArrowLeftSLine, RiArrowRightSLine, RiArrowUpSLine, RiCheckLine, RiCloseLine, RiFileCopyLine, RiImageLine } from 'open-design-ui/icons';

const RATIO_META: Record<string, { css: string; portrait?: boolean }> = {
  '3:4': { css: '3 / 4', portrait: true },
  '9:16': { css: '9 / 16', portrait: true },
  '1:1': { css: '1 / 1' },
  '16:9': { css: '16 / 9' },
};

export type RecreateSinglePayload = {
  template: CuratedAdTemplate;
  brand: string;
  sellingPoint: string;
  priceTag: string;
  aspect: string;
  customProductPreview?: string | null;
  uploadedReference?: { reference: AssetReference; name: string } | null;
};

export type AdsTemplateDraft = {
  templateId: string;
  brand: string;
  sellingPoint: string;
  priceTag: string;
  selectedSpecId: string;
  sizePack: 'single' | 'multi-channel';
  uploadedReference: { reference: AssetReference; name: string } | null;
};

/**
 * Marketing Studio template preview lightbox — shares the frosted-glass
 * ModelHub / Community showcase lightbox visual language (`om-hub-lightbox`).
 */
export function AdsTemplateRecreateDialog({
  draft,
  template,
  initialAspect,
  currentIndex,
  totalCount,
  onStep,
  onClose,
  onCreateSingle,
  onUpgradeToKit,
}: {
  template: CuratedAdTemplate;
  initialAspect?: string;
  currentIndex?: number;
  totalCount?: number;
  onStep?: (delta: -1 | 1) => void;
  draft?: RefObject<AdsTemplateDraft | null>;
  onClose: () => void;
  onCreateSingle?: (payload: RecreateSinglePayload) => void;
  onUpgradeToKit: (scenarioId: ScenarioId, payload: RecreateSinglePayload) => void;
  onOpenSkill?: (skillId: string) => void;
}) {
  const { t, locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith('zh');
  const shownTemplateRef = useRef<string | null>(null);
  const isVideoTemplate = Boolean(template.previewVideo) || template.createModality === 'video';
  const templateTrackingModality = resolveCuratedTemplateTrackingModality(template);
  const templateLegacyModality: 'image' | 'video' = templateTrackingModality === 'video' ? 'video' : 'image';
  const dismissWith = useCallback((reason: 'close_button' | 'backdrop' | 'escape_key') => {
    reportAdsDismiss('template_detail', reason, { templateId: template.id, modality: templateTrackingModality });
    onClose();
  }, [onClose, template.id, templateTrackingModality]);
  const localizedTitle = t(template.titleEn);
  const kitStyleTitle = (isVideoTemplate || MARKETPLACE_TEMPLATE_IDS.has(template.id))
    ? localizedTitle
    : formatKitStyleTitle(template, t);

  const defaultPrompt = (isZh && template.promptZh)
    ? template.promptZh
    : (template.promptEn || (template.subEn ? t(template.subEn) : ''));
  const [promptText, setPromptText] = useState(defaultPrompt);
  const [copied, setCopied] = useState(false);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [productPhoto, setProductPhoto] = useState<{
    previewUrl: string;
    name: string;
    uploading: boolean;
    uploaded: { reference: AssetReference; name: string } | null;
    error: string | null;
    file: File | null;
  } | null>(() => {
    const existing = draft?.current?.uploadedReference;
    return existing
      ? {
          previewUrl: assetMediaUrl(existing.reference.assetId, existing.reference.versionId),
          name: existing.name,
          uploading: false,
          uploaded: existing,
          error: null,
          file: null,
        }
      : null;
  });
  const productInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setPromptText(defaultPrompt);
    setCopied(false);
  }, [template.id, defaultPrompt]);

  useEffect(() => {
    return () => {
      if (productPhoto?.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(productPhoto.previewUrl);
      }
    };
  }, [productPhoto?.previewUrl]);

  const uploadProductFile = async (file: File, reusePreviewUrl?: string) => {
    const displayName = file.name?.trim() || t('pasted-product.png');
    let previewUrl = reusePreviewUrl;
    if (!previewUrl) {
      if (productPhoto?.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(productPhoto.previewUrl);
      }
      previewUrl = URL.createObjectURL(file);
    }
    setProductPhoto({ previewUrl, name: displayName, uploading: true, uploaded: null, error: null, file });
    try {
      const asset = await uploadLibraryAsset(file);
      const uploaded = {
        reference: { type: 'asset' as const, assetId: asset.id, versionId: asset.currentVersionId },
        name: asset.name || displayName,
      };
      setProductPhoto(prev =>
        prev && prev.previewUrl === previewUrl
          ? { ...prev, uploading: false, uploaded, error: null, file: null }
          : prev,
      );
    } catch {
      const errorMessage = t('Could not upload {name}', { name: displayName });
      setProductPhoto(prev =>
        prev && prev.previewUrl === previewUrl
          ? { ...prev, uploading: false, uploaded: null, error: errorMessage }
          : prev,
      );
    }
  };

  const handleProductFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !file.type.startsWith('image/')) return;
    await uploadProductFile(file);
  };

  useEffect(() => {
    if (shownTemplateRef.current === template.id) return;
    shownTemplateRef.current = template.id;
    reportAdsRecreateModalShown(template.id, templateTrackingModality);
  }, [template.id, templateTrackingModality]);

  const canCycle = Boolean(onStep && totalCount && totalCount > 1);

  const stepShowcase = useCallback((delta: -1 | 1) => {
    reportAdsClick('ads_recreate', delta < 0 ? 'detail_previous' : 'detail_next', {
      templateId: template.id,
      modality: templateLegacyModality,
      workTypeHint: templateTrackingModality,
      ...(typeof currentIndex === 'number' ? { position: currentIndex } : {}),
    });
    onStep?.(delta);
  }, [currentIndex, onStep, template.id, templateLegacyModality, templateTrackingModality]);

  const escapeDismissRef = useRef(false);

  useEffect(() => {
    let escapeResetTimer: number | null = null;
    const onEscapeCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      escapeDismissRef.current = true;
      if (escapeResetTimer !== null) window.clearTimeout(escapeResetTimer);
      escapeResetTimer = window.setTimeout(() => {
        escapeDismissRef.current = false;
        escapeResetTimer = null;
      }, 0);
    };
    window.addEventListener('keydown', onEscapeCapture, true);
    return () => {
      window.removeEventListener('keydown', onEscapeCapture, true);
      if (escapeResetTimer !== null) window.clearTimeout(escapeResetTimer);
    };
  }, []);

  useEffect(() => {
    if (!canCycle) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditing = target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT';
      if (isEditing) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        stepShowcase(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        stepShowcase(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canCycle, stepShowcase]);

  const handleCopyPrompt = () => {
    if (!promptText.trim()) return;
    reportAdsClick('ads_recreate', 'copy_prompt', {
      templateId: template.id,
      modality: templateLegacyModality,
      workTypeHint: templateTrackingModality,
      promptEdited: promptText !== defaultPrompt,
    });
    void navigator.clipboard?.writeText(promptText).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }).catch(() => {
      // fail-open: clipboard access may be restricted in non-HTTPS or denied browser contexts
    });
  };

  const aspect = initialAspect ?? template.aspect ?? '3:4';
  const displayRatio = isVideoTemplate ? '9:16' : aspect;
  const ratioInfo = RATIO_META[displayRatio] ?? RATIO_META['3:4'];
  const sourceChip = isVideoTemplate
    ? template.ugcTrack === 'tiktok'
      ? 'TikTok'
      : 'UGC'
    : template.brand || t('Marketing Kit');
  const indexLabel =
    typeof currentIndex === 'number' && currentIndex >= 0 && typeof totalCount === 'number' && totalCount > 0
      ? `${String(currentIndex + 1).padStart(2, '0')} / ${String(totalCount).padStart(2, '0')}`
      : sourceChip;

  const targetScenarioId: ScenarioId = template.scenarioId ?? 'black-friday';
  const promptWasEdited = promptText !== defaultPrompt;
  const styleOnlyPayload: RecreateSinglePayload = {
    template: {
      ...template,
      ...(promptWasEdited
        ? { promptZh: promptText, promptEn: promptText }
        : isZh
          ? { promptZh: promptText }
          : { promptEn: promptText }),
    },
    brand: '',
    sellingPoint: '',
    priceTag: '',
    aspect,
    customProductPreview: productPhoto?.uploaded
      ? assetMediaUrl(productPhoto.uploaded.reference.assetId, productPhoto.uploaded.reference.versionId)
      : null,
    uploadedReference: productPhoto?.uploaded ?? null,
  };
  const productUploadPendingOrFailed = Boolean(
    productPhoto && (productPhoto.uploading || !productPhoto.uploaded),
  );
  const isSingleVideoPrimary = isVideoTemplate && template.createModality === 'video';
  const durationBadgeLabel = isSingleVideoPrimary ? null : t('~1 min');

  return (
    <Modal
      open
      title={t('Style reference: {title}', { title: kitStyleTitle })}
      footer={null}
      className="om-od-modal-shell"
      onOpenChange={open => {
        if (!open) {
          const viaEscape = escapeDismissRef.current;
          escapeDismissRef.current = false;
          dismissWith(viaEscape ? 'escape_key' : 'backdrop');
        }
      }}
    >
      <div
        className="om-hub-lightbox-shell w-[min(1240px,calc(100vw-32px))]!"
        onClick={event => {
          if (event.target === event.currentTarget) dismissWith('backdrop');
        }}
      >
        {canCycle && (
          <Button
            type="button"
            variant="plain"
            className="om-hub-lightbox-nav"
            aria-label={t('Previous showcase')}
            onClick={() => stepShowcase(-1)}
          >
            <RiArrowLeftSLine size={22} />
          </Button>
        )}

        <div className="om-hub-lightbox om-ads-lightbox">
          {template.poster && (
            <img
              className="om-hub-lightbox-aura"
              src={template.poster}
              alt=""
              aria-hidden="true"
            />
          )}

          <div className="om-hub-lightbox-stage">
            <div
              className="om-hub-lightbox-media"
              data-portrait={ratioInfo.portrait || undefined}
              style={{ aspectRatio: ratioInfo.css }}
            >
              {template.previewVideo ? (
                <video
                  key={template.id}
                  className="om-hub-lightbox-video"
                  src={template.previewVideo}
                  poster={template.poster}
                  controls
                  autoPlay
                  loop
                  playsInline
                  aria-label={localizedTitle}
                />
              ) : (
                <img src={template.poster} alt={localizedTitle} />
              )}
            </div>
          </div>

          <aside className="om-hub-lightbox-panel">
            <div className="om-hub-lightbox-top">
              <span className="om-hub-lightbox-index">{indexLabel}</span>
              <div className="om-hub-lightbox-top-actions">
                {canCycle && (
                  <div className="om-hub-lightbox-top-nav">
                    <Button
                      type="button"
                      variant="plain"
                      className="om-hub-lightbox-close"
                      aria-label={t('Previous showcase')}
                      onClick={() => stepShowcase(-1)}
                    >
                      <RiArrowLeftSLine size={18} />
                    </Button>
                    <Button
                      type="button"
                      variant="plain"
                      className="om-hub-lightbox-close"
                      aria-label={t('Next showcase')}
                      onClick={() => stepShowcase(1)}
                    >
                      <RiArrowRightSLine size={18} />
                    </Button>
                  </div>
                )}
                <Button
                  type="button"
                  variant="plain"
                  className="om-hub-lightbox-close"
                  aria-label={t('Close')}
                  onClick={() => dismissWith('close_button')}
                >
                  <RiCloseLine size={18} />
                </Button>
              </div>
            </div>

            <div className="om-hub-lightbox-heading">
              <h2 className="om-hub-lightbox-title">{kitStyleTitle}</h2>
              <div className="om-hub-lightbox-chips">
                <span>{sourceChip}</span>
                <span>{displayRatio}</span>
                {durationBadgeLabel ? (
                  <span className="om-ads-lightbox-chip--fast">{durationBadgeLabel}</span>
                ) : null}
              </div>
            </div>

            <div
              className="om-ads-lightbox-upload"
              data-filled={productPhoto ? 'true' : undefined}
              data-error={productPhoto && !productPhoto.uploading && !productPhoto.uploaded ? 'true' : undefined}
            >
              {productPhoto ? (
                <div className="om-ads-lightbox-upload-filled">
                  <img
                    src={productPhoto.previewUrl}
                    alt={productPhoto.name}
                    className="om-ads-lightbox-upload-thumb"
                    draggable={false}
                  />
                  <div className="om-ads-lightbox-upload-copy">
                    <strong>{productPhoto.name}</strong>
                    {productPhoto.uploading ? (
                      <small>{t('Uploading…')}</small>
                    ) : productPhoto.uploaded ? (
                      <small>{t('Your product will replace the template subject')}</small>
                    ) : (
                      <small className="om-ads-lightbox-upload-error" role="alert">
                        {productPhoto.error || t('Could not upload {name}', { name: productPhoto.name })}
                      </small>
                    )}
                  </div>
                  {!productPhoto.uploading && !productPhoto.uploaded && productPhoto.file && (
                    <Button
                      type="button"
                      variant="plain"
                      className="om-ads-lightbox-upload-retry"
                      onClick={() => void uploadProductFile(productPhoto.file!, productPhoto.previewUrl)}
                    >
                      {t('Retry')}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="plain"
                    className="om-ads-lightbox-upload-remove"
                    aria-label={t('Remove product photo')}
                    onClick={() => {
                      reportAdsRecreateV2Click(template.id, 'dismiss', 'product_photo', { modality: templateTrackingModality });
                      setProductPhoto(null);
                    }}
                  >
                    <RiCloseLine size={14} aria-hidden="true" />
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="plain"
                  className="om-ads-lightbox-upload-trigger"
                  onClick={() => {
                    reportAdsRecreateV2Click(template.id, 'upload_asset', undefined, { modality: templateTrackingModality });
                    productInputRef.current?.click();
                  }}
                >
                  <span className="om-ads-lightbox-upload-icon" aria-hidden="true">
                    <RiImageLine size={16} />
                  </span>
                  <span className="om-ads-lightbox-upload-copy">
                    <strong>{t('Upload your product photo (optional)')}</strong>
                    <small>{t('Leave empty to preview this look right away')}</small>
                  </span>
                </Button>
              )}
              <input
                ref={productInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={event => void handleProductFileChange(event)}
              />
            </div>

            <div className="om-hub-lightbox-prompt-box" data-collapsed={!promptExpanded ? 'true' : undefined}>
              <div className="om-hub-lightbox-prompt-head">
                <Button
                  type="button"
                  variant="plain"
                  className="om-ads-lightbox-prompt-toggle"
                  aria-expanded={promptExpanded}
                  onClick={() => {
                    const next = !promptExpanded;
                    reportAdsRecreateV2Click(template.id, 'toggle_instruction', next ? 'on' : 'off', { modality: templateTrackingModality });
                    setPromptExpanded(next);
                  }}
                >
                  <span>{t('Prompt')}</span>
                  {promptExpanded
                    ? <RiArrowUpSLine size={13} aria-hidden="true" />
                    : <RiArrowDownSLine size={13} aria-hidden="true" />}
                </Button>
                <Button
                  type="button"
                  variant="plain"
                  className="om-hub-lightbox-copy"
                  onClick={handleCopyPrompt}
                >
                  {copied ? <RiCheckLine size={13} /> : <RiFileCopyLine size={13} />}
                  <span>{copied ? t('Copied') : t('Copy')}</span>
                </Button>
              </div>
              <div
                className="om-hub-lightbox-prompt-field"
                hidden={!promptExpanded}
                onMouseDown={event => {
                  if (event.target === event.currentTarget) {
                    event.preventDefault();
                    event.currentTarget.querySelector('textarea')?.focus();
                  }
                }}
              >
                <textarea
                  className="om-hub-lightbox-prompt"
                  value={promptText}
                  onChange={event => setPromptText(event.target.value)}
                  rows={5}
                  aria-label={t('Prompt')}
                />
              </div>
            </div>

            <div className="om-hub-lightbox-actions om-ads-lightbox-actions">
              {onCreateSingle ? (
                <>
                  <Button
                    type="button"
                    variant="plain"
                    disabled={productUploadPendingOrFailed}
                    className="om-hub-lightbox-cta om-ads-recreate-primary"
                    onClick={() => {
                      reportAdsClick('ads_recreate', 'start_use', {
                        templateId: template.id,
                        sceneId: targetScenarioId,
                        templateAction: 'open_edit',
                        modality: isSingleVideoPrimary ? 'video' : 'image',
                        workTypeHint: templateTrackingModality,
                        promptEdited: promptWasEdited,
                      });
                      onCreateSingle({
                        ...styleOnlyPayload,
                        brand: productPhoto?.uploaded?.name
                          ? productPhoto.uploaded.name.replace(/\.[^.]+$/, '')
                          : template.brand,
                      });
                    }}
                  >
                    <span>
                      {isSingleVideoPrimary
                        ? t('Generate this short video')
                        : t('Generate this look (~1 min)')}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="plain"
                    disabled={productUploadPendingOrFailed}
                    className="om-ads-lightbox-secondary"
                    onClick={() => {
                      reportAdsClick('ads_recreate', 'open_studio', {
                        templateId: template.id,
                        sceneId: targetScenarioId,
                        templateAction: 'recreate_submit',
                        workTypeHint: templateTrackingModality,
                        promptEdited: promptWasEdited,
                      });
                      if (draft) draft.current = null;
                      onUpgradeToKit(targetScenarioId, styleOnlyPayload);
                    }}
                  >
                    {t('Build full 6-piece kit in this style')}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="plain"
                  disabled={productUploadPendingOrFailed}
                  className="om-hub-lightbox-cta om-ads-recreate-primary"
                  onClick={() => {
                    reportAdsClick('ads_recreate', 'open_studio', {
                      templateId: template.id,
                      sceneId: targetScenarioId,
                      templateAction: 'recreate_submit',
                      modality: isVideoTemplate ? 'video' : 'image',
                      workTypeHint: templateTrackingModality,
                      promptEdited: promptWasEdited,
                    });
                    if (draft) draft.current = null;
                    onUpgradeToKit(targetScenarioId, styleOnlyPayload);
                  }}
                >
                  <span>{t('Remix this look')}</span>
                </Button>
              )}
            </div>
          </aside>
        </div>

        {canCycle && (
          <Button
            type="button"
            variant="plain"
            className="om-hub-lightbox-nav"
            aria-label={t('Next showcase')}
            onClick={() => stepShowcase(1)}
          >
            <RiArrowRightSLine size={22} />
          </Button>
        )}
      </div>
    </Modal>
  );
}
