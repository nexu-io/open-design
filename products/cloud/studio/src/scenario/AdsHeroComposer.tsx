import { lazyWithChunkReload } from '../utils/chunkReload';
import { Suspense, type ChangeEvent, type ClipboardEvent, type DragEvent, type RefObject } from 'react';
import { Button } from 'open-design-ui/button';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { Menu, MenuGroup, MenuGroupLabel, MenuItem } from '../components/ui/Menu';
import { useUnsentContent } from '../motion/unsentContent';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { loadStudioLauncherModelPicker } from '../router/pageImports';
import { HERO_CHANNEL_OPTIONS, HERO_STYLE_OPTIONS, type HeroChannelOption, type HeroStyleOption } from './adsHubOptions';
import type { UploadedSeedReference } from './adsStudioSeed';
import { reportAdsComposerV2Click } from './adsTracking';
import type { CuratedAdTemplate } from './curatedAdTemplates';

const LazyStudioLauncherModelPicker = lazyWithChunkReload(loadStudioLauncherModelPicker, { viteOnly: true });

export type HeroAgentSelection = NonNullable<SuperAgentHandoffPayload['agentSelection']>;

export type HeroPhotoState = {
  previewUrl: string;
  uploaded: UploadedSeedReference | null;
  uploading: boolean;
  name: string;
};

const HERO_CHANNEL_GROUPS: ReadonlyArray<{
  id: 'single' | 'kits';
  labelKey: string;
  options: HeroChannelOption[];
}> = [
  {
    id: 'single',
    labelKey: 'Single Visual',
    options: HERO_CHANNEL_OPTIONS.filter(option => option.id === 'quick-hero'),
  },
  {
    id: 'kits',
    labelKey: 'Marketing Kits',
    options: HERO_CHANNEL_OPTIONS.filter(option => option.id !== 'quick-hero'),
  },
];

export type AdsHeroComposerProps = {
  active: boolean;
  heroUrl: string;
  onHeroUrlChange: (next: string) => void;
  heroPhoto: HeroPhotoState | null;
  onRemoveHeroPhoto: () => void;
  heroStyleTemplate: CuratedAdTemplate | null;
  styleAppliedSeq: number;
  styleJustApplied: boolean;
  onRemoveStyleTemplate: () => void;
  heroDragOver: boolean;
  onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  onDragLeave: (event: DragEvent<HTMLDivElement>) => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  onPhotoInputChange: (event: ChangeEvent<HTMLInputElement>) => void;
  heroInputRef: RefObject<HTMLTextAreaElement | null>;
  heroPhotoInputRef: RefObject<HTMLInputElement | null>;
  heroChannelIdx: number;
  activeHeroChannel: HeroChannelOption;
  onSelectChannelIdx: (index: number) => void;
  heroStyleIdx: number;
  activeHeroStyle: HeroStyleOption;
  onSelectStyleIdx: (index: number) => void;
  onAgentSelectionChange: (next: HeroAgentSelection | null) => void;
  onGuestModelPick: (entryId: string) => void;
  heroSubmitting: boolean;
  submitLabel: string;
  onSubmit: () => void;
};

export function AdsHeroComposer({
  active,
  heroUrl,
  onHeroUrlChange,
  heroPhoto,
  onRemoveHeroPhoto,
  heroStyleTemplate,
  styleAppliedSeq,
  styleJustApplied,
  onRemoveStyleTemplate,
  heroDragOver,
  onDragOver,
  onDragLeave,
  onDrop,
  onPaste,
  onPhotoInputChange,
  heroInputRef,
  heroPhotoInputRef,
  heroChannelIdx,
  activeHeroChannel,
  onSelectChannelIdx,
  heroStyleIdx,
  activeHeroStyle,
  onSelectStyleIdx,
  onAgentSelectionChange,
  onGuestModelPick,
  heroSubmitting,
  submitLabel,
  onSubmit,
}: AdsHeroComposerProps) {
  const { t } = useI18n();
  useUnsentContent(() => Boolean(heroUrl.trim() || heroPhoto || heroStyleTemplate));

  return (
    <div className="om-sume-composer om-sume-composer--kit">
      <div
        className="om-fr-hero-command-bar om-sume-composer-panel"
        data-drag-over={heroDragOver ? 'true' : undefined}
        data-style-applied={styleJustApplied ? 'true' : undefined}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {(heroPhoto || heroStyleTemplate) && (
          <div className="om-sume-composer-top">
            {heroPhoto && (
              <span className="om-sume-file-chip">
                <img
                  src={heroPhoto.previewUrl}
                  alt={heroPhoto.name}
                  className="om-sume-file-chip-thumb"
                  draggable={false}
                />
                <span className="om-sume-file-chip-name">{heroPhoto.name}</span>
                <Button
                  variant="plain"
                  type="button"
                  className="om-sume-file-chip-remove"
                  aria-label={t('Remove product photo')}
                  onClick={() => {
                    reportAdsComposerV2Click('dismiss', 'product_photo');
                    onRemoveHeroPhoto();
                  }}
                >
                  <RemixIcon name="close-line" size={11} aria-hidden="true" />
                </Button>
              </span>
            )}
            {heroStyleTemplate && (
              <span
                key={`${heroStyleTemplate.id}-${styleAppliedSeq}`}
                className="om-sume-file-chip om-sume-style-chip"
                data-just-applied={styleJustApplied ? 'true' : undefined}
              >
                <img
                  src={heroStyleTemplate.poster}
                  alt={t(heroStyleTemplate.titleEn)}
                  className="om-sume-file-chip-thumb"
                  draggable={false}
                />
                <span className="om-sume-file-chip-name">
                  {t('Style · {title}', { title: t(heroStyleTemplate.titleEn) })}
                </span>
                {styleJustApplied && (
                  <RemixIcon name="check-line" size={12} className="om-sume-style-chip-check" aria-hidden="true" />
                )}
                <Button
                  variant="plain"
                  type="button"
                  className="om-sume-file-chip-remove"
                  aria-label={t('Remove style reference')}
                  onClick={() => {
                    reportAdsComposerV2Click('dismiss', 'style_template');
                    onRemoveStyleTemplate();
                  }}
                >
                  <RemixIcon name="close-line" size={11} aria-hidden="true" />
                </Button>
              </span>
            )}
          </div>
        )}

        <textarea
          ref={heroInputRef}
          rows={2}
          className="om-sume-composer-input"
          value={heroUrl}
          aria-label={t('Product URL or campaign brief')}
          placeholder={heroStyleTemplate
            ? t('Style applied — upload or paste a product screenshot, or paste a product URL…')
            : t('Paste a product URL, upload or paste a product screenshot, or describe your product…')}
          onChange={event => onHeroUrlChange(event.target.value)}
          onPaste={onPaste}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              onSubmit();
            }
          }}
        />

        <div className="om-sume-composer-footer">
          <div className="om-sume-composer-controls">
            <Menu
              presentation="panel"
              align="start"
              className="om-sume-select-menu om-sume-select-menu--rich"
              aria-label={t('Select distribution channel')}
              trigger={
                <Button
                  variant="plain"
                  type="button"
                  className="om-sume-ghost-select"
                  data-hero-channel-select=""
                  aria-label={t('Select distribution channel')}
                >
                  <span>{t(activeHeroChannel.triggerKey)}</span>
                  {activeHeroChannel.badgeKey ? (
                    <span className="om-sume-ghost-select-meta">{t(activeHeroChannel.badgeKey)}</span>
                  ) : null}
                  <RemixIcon name="arrow-down-s-line" size={13} className="om-sume-select-caret" aria-hidden="true" />
                </Button>
              }
            >
              {HERO_CHANNEL_GROUPS.map(group => (
                <MenuGroup key={group.id} className="om-sume-select-group">
                  <MenuGroupLabel className="om-sume-select-group-label">{t(group.labelKey)}</MenuGroupLabel>
                  {group.options.map(option => {
                    const index = HERO_CHANNEL_OPTIONS.indexOf(option);
                    return (
                      <MenuItem
                        key={option.id}
                        className="om-sume-select-item"
                        data-selected={index === heroChannelIdx ? 'true' : undefined}
                        onClick={() => {
                          reportAdsComposerV2Click('filter', option.id);
                          onSelectChannelIdx(index);
                        }}
                      >
                        <span className="om-sume-select-item-row">
                          <span className="om-sume-select-item-copy">
                            <strong>{t(option.labelKey)}</strong>
                            <small>{t(option.subKey)}</small>
                          </span>
                          {index === heroChannelIdx ? <RemixIcon name="check-line" size={13} aria-hidden="true" /> : null}
                        </span>
                      </MenuItem>
                    );
                  })}
                </MenuGroup>
              ))}
            </Menu>

            <Menu
              presentation="panel"
              align="start"
              className="om-sume-select-menu om-sume-select-menu--rich"
              aria-label={t('Switch visual style')}
              trigger={
                <Button
                  variant="plain"
                  type="button"
                  className="om-sume-ghost-select"
                  data-hero-style-select=""
                  aria-label={t('Switch visual style')}
                >
                  <span>{t(activeHeroStyle.labelKey)}</span>
                  <RemixIcon name="arrow-down-s-line" size={13} className="om-sume-select-caret" aria-hidden="true" />
                </Button>
              }
            >
              {HERO_STYLE_OPTIONS.map((option, index) => (
                <MenuItem
                  key={option.id}
                  className="om-sume-select-item"
                  data-selected={index === heroStyleIdx ? 'true' : undefined}
                  onClick={() => {
                    reportAdsComposerV2Click('filter', option.id);
                    onSelectStyleIdx(index);
                  }}
                >
                  <span className="om-sume-select-item-row">
                    <span className="om-sume-select-item-copy">
                      <strong>{t(option.labelKey)}</strong>
                      <small>{t(option.subKey)}</small>
                    </span>
                    {index === heroStyleIdx ? <RemixIcon name="check-line" size={13} aria-hidden="true" /> : null}
                  </span>
                </MenuItem>
              ))}
            </Menu>
          </div>

          <div className="om-sume-composer-actions">
            <Button
              variant="plain"
              type="button"
              className="om-sume-tool-btn"
              data-filled={heroPhoto ? 'true' : undefined}
              aria-label={t('Product')}
              onClick={() => {
                reportAdsComposerV2Click('upload_asset');
                heroPhotoInputRef.current?.click();
              }}
            >
              <RemixIcon name={heroPhoto ? 'image-line' : 'add-line'} size={14} aria-hidden="true" />
              <span>{t('Product')}</span>
            </Button>
            <input
              ref={heroPhotoInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={onPhotoInputChange}
            />
            <Suspense fallback={<span className="om-sume-model-picker-placeholder" aria-hidden="true" />}>
              <LazyStudioLauncherModelPicker
                active={active}
                disabled={heroSubmitting}
                studioId="motion"
                onSelectionChange={onAgentSelectionChange}
                onGuestPick={onGuestModelPick}
              />
            </Suspense>
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={heroSubmitting}
              className="om-fr-hero-command-cta om-sume-submit-btn"
              aria-label={submitLabel}
              title={submitLabel}
              onClick={onSubmit}
            >
              <RemixIcon
                name={heroPhoto?.uploading || heroSubmitting ? 'loader-4-line' : 'arrow-up-line'}
                size={16}
                className="om-sume-submit-arrow"
                aria-hidden="true"
              />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
