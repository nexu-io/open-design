import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { designScenarios, findDesignScenario } from '../../../shared/design-project';
import {
  gameGenres,
  gameSettings,
  gameStyles,
  type GameGenre,
  type GameSetting,
  type GameStyle,
} from '../../../shared/game-contract';
import { formatResolutionLabel } from '../../../shared/generation-options';
import type { GatewayStatus, Modality, Model } from '../../../shared/gateway';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { cn } from '../components/ui/cn';
import { Popover } from '../components/ui/Popover';
import { Tooltip } from '../components/ui/Tooltip';
import { PlayableAdPreview } from './PlayableAdPreview';
import { DesignSystemPalettePopover } from './DesignSystemPalettePopover';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import {
  genreFigures,
  genreLabels,
  settingCovers,
  styleCovers,
  styleLabels,
  worldSettingLabels,
} from '../motion/game/gameCardMeta';
import {
  providerRank,
  providerReady,
} from '../motion/imageMenuModels';
import { MediaModelPopover } from '../motion/MediaModelPopover';
import { findPreferredTemplateModel } from '../motion/creationModels';
import { useMediaCatalog } from '../motion/useMediaCatalog';
import { Toggle } from '../ui';
import { useV2RouteContext } from '../router/V2RouteContext';
import { trackDesignFormatSelect, trackDesignModuleSelect, trackImageSceneSelect } from './designModuleTracking';
import {
  migrateModelParameters,
  preferredAudioModelFilters,
  preferredImageModelFilters,
  preferredVideoModelFilter,
  resolveEffectiveMediaModel,
  resolveSubmittedMediaParameters,
  type ModelFilter,
} from './modelParams';
import { useComposerMonetizationGates } from './useComposerMonetizationGates';
import { ModelParameterPills, ratioPreviewBox, type ModelParamMenuKey } from './ModelParameterPills';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';
import { DESIGN_DECK_ITEMS, DesignDeckArtwork } from './DesignModuleDeck';
import type { ResourceCategoryTab } from './ResourcePickerDialog';

import { RiArrowDownSLine, RiArrowRightUpLine, RiBarChartBoxLine, RiBookOpenLine, RiBrushLine, RiCheckLine, RiClapperboardLine, RiCodeSSlashLine, RiFileTextLine, RiFocus3Line, RiFolderLine, RiGlobalLine, RiImageLine, RiLandscapeLine, RiLayout2Line, RiLayoutLine, RiMovieLine, RiPaletteLine, RiSettings3Line, RiSlideshowLine, RiStackLine } from 'open-design-ui/icons';
export * from './modeComposerHelpers';
import {
  AUDIO_TYPE_LABELS,
  CLONE_FIDELITY_LABELS,
  CODING_FOCUS_LABELS,
  DECK_DENSITY_LABELS,
  DECK_FORMAT_LABELS,
  DEFAULT_MODE_COMPOSER_OPTIONS,
  DESIGN_VIEWPORT_CHOICES,
  DESIGN_VIEWPORT_LABELS,
  DOC_PAPER_LABELS,
  HTML_DESIGN_MOTION_LABELS,
  HTML_DESIGN_STYLE_LABELS,
  HTML_DESIGN_THEME_LABELS,
  IMAGE_BACKGROUND_LABELS,
  IMAGE_LIGHTING_LABELS,
  IMAGE_SCENE_CHOICES,
  IMAGE_STYLE_LABELS,
  LIVE_DATA_VIEW_LABELS,
  MOTION_DURATIONS,
  RESEARCH_DEPTH_CHOICES,
  RESEARCH_FORMAT_CHOICES,
  VIZ_ENGINE_LABELS,
  VIZ_STYLE_LABELS,
  VIZ_TYPE_CHOICES,
  WEBGL_INTERACTION_LABELS,
  WEBGL_SCENE_LABELS,
  WEB_TARGET_LABELS,
  canChoosePlayableAd,
  cloneReferenceHost,
  designScenarioOptionsPatch,
  effectiveGameOrientation,
  hasDesignMotion,
  hasDesignViewportPicker,
  isPlayableAd,
  visualizationOptionsPatch,
  type ModeComposerOptions,
} from './modeComposerHelpers';
/**
 * Keeps model, generation route, and reference choices above the composer.
 */
export function ModeComposerTopBar({
  active = true,
  modeId,
  options,
  attachments,
  disabled,
  showPlayableAdSwitch = true, designSlot = 'all', gameSlot = 'all',
  onChange,
  onCatalogModelsChange,
  onCatalogChange,
  onOpenResourcePicker,
  onOpenModelSettings,
}: {
  active?: boolean;
  modeId: SuperAgentCreationModeId;
  options: ModeComposerOptions;
  attachments?: SuperAgentResourceAttachment[];
  disabled?: boolean;
  /** False on the Game Studio landing screen where new briefs use the default portrait mini-game format; shown inside active conversations. */
  showPlayableAdSwitch?: boolean;
  /** Splits Design/Game Studio controls into inner header pill vs bottom toolbar controls. */
  designSlot?: 'all' | 'header' | 'footer'; gameSlot?: 'all' | 'footer';
  onChange: (patch: Partial<ModeComposerOptions>, explicitKeys?: readonly string[]) => void;
  onCatalogModelsChange?: (models: Model[]) => void;
  onCatalogChange?: (catalog: { models: Model[]; routes: GatewayStatus['routes']; providers?: GatewayStatus['providers'] }) => void;
  onOpenResourcePicker: (category: ResourceCategoryTab) => void;
  onOpenModelSettings: () => void;
}) {
  const { t } = useI18n();
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const needsMediaCatalog = active && (
    modeId === 'image'
    || modeId === 'media'
    || modeId === 'motion'
    || modeId === 'audio'
    || (modeId === 'design' && options.designFormat === 'image' && designSlot !== 'header')
  );
  const { catalog } = useMediaCatalog(needsMediaCatalog);
  const [openMenu, setOpenMenu] = useState<
    | 'video-model'
    | 'video-engine'
    | 'image-model'
    | 'audio-model'
    | 'audio-type'
    | 'import'
    | 'coding-workdir'
    | 'design-format'
    | 'design-module'
    | 'design-viewport'
    | 'design-deck'
    | 'design-style'
    | 'design-system-palette'
    | 'design-image-scene'
    | 'design-image-style'
    | 'research-format'
    | 'research-depth'
    | 'research-options'
    | 'viz-type'
    | 'viz-engine'
    | 'viz-style'
    | 'game-genre'
    | 'game-style'
    | 'game-setting'
    | 'game-orientation'
    | ModelParamMenuKey
    | null
  >(null);
  const isWebClone = modeId === 'design' && options.designFormat === 'html' && options.designScenario === 'web-clone';
  const routeCtx = useV2RouteContext({ page: 'home', scene: 'design', studio: 'super_agent', workType: 'design' });
  const [urlDraft, setUrlDraft] = useState(options.webReferenceUrl);
  const [workdirDraft, setWorkdirDraft] = useState(options.codingWorkdir);

  useEffect(() => {
    if (!isWebClone) setUrlDraft(options.webReferenceUrl);
  }, [isWebClone, options.webReferenceUrl]);

  useEffect(() => {
    setWorkdirDraft(options.codingWorkdir);
  }, [options.codingWorkdir]);

  useEffect(() => {
    if (!active) setOpenMenu(null);
  }, [active]);

  useEffect(() => {
    setOpenMenu(null);
  }, [modeId]);

  useEffect(() => {
    setOpenMenu(null);
  }, [options.designFormat, options.designScenario]);

  useEffect(() => {
    if (catalog?.models) {
      onCatalogModelsChange?.(catalog.models);
      onCatalogChange?.({ models: catalog.models, routes: catalog.status.routes, providers: catalog.status.providers });
    }
  }, [catalog, onCatalogModelsChange, onCatalogChange]);

  const providers = catalog?.status.providers ?? [];
  const { modelTierFor, interceptModelSelect, resolutionGateProps } =
    useComposerMonetizationGates({ modeId, providers, models: catalog?.models, openMenu, setOpenMenu });

  const getModelsFor = useMemo(() => {
    const all = catalog?.models ?? [];
    return (modality: Modality, preferredFilter?: ModelFilter | readonly ModelFilter[]) => {
      const filters = typeof preferredFilter === 'function'
        ? [preferredFilter]
        : preferredFilter
          ? [...preferredFilter]
          : [];
      const prefRank = (model: Model) => {
        if (!filters.length) return 0;
        const idx = filters.findIndex(fn => fn(model));
        return idx === -1 ? filters.length : idx;
      };
      return all
        .filter(item => item.modality === modality)
        .sort((a, b) => {
          const aReady = providerReady(providers, a.provider) ? 0 : 1;
          const bReady = providerReady(providers, b.provider) ? 0 : 1;
          if (aReady !== bReady) return aReady - bReady;
          const rankDiff = prefRank(a) - prefRank(b);
          if (rankDiff !== 0) return rankDiff;
          const provDiff = providerRank(a.provider) - providerRank(b.provider);
          if (provDiff !== 0) return provDiff;
          return a.label.localeCompare(b.label);
        });
    };
  }, [catalog?.models, providers]);

  const attachedImageAssets = (attachments ?? []).filter(item => item.kind === 'asset' && item.modality === 'image');
  const hasInputImage = attachedImageAssets.length > 0;
  const refImageLabel = attachedImageAssets.length === 1
    ? attachedImageAssets[0].title
    : attachedImageAssets.length > 1
      ? `${t('Reference')} (${attachedImageAssets.length})`
      : t('Reference');

  const renderReferenceImagePill = () => (
    <Button
      variant="plain"
      type="button"
      className="om-sa-composer-top-pill"
      data-active={hasInputImage || undefined}
      disabled={disabled}
      onClick={() => {
        setOpenMenu(null);
        onOpenResourcePicker('asset');
      }}
    >
      <RiImageLine size={13} />
      <span className="om-sa-composer-top-pill-label">{refImageLabel}</span>
    </Button>
  );

  const imageFilter = preferredImageModelFilters(options.imageScene, hasInputImage);
  const imageModelsList = getModelsFor('image', imageFilter);
  const effectiveImageModel = resolveEffectiveMediaModel(
    imageModelsList,
    catalog?.status.routes,
    'image',
    options.imageModelId,
    imageFilter,
    providers,
  );
  const imageParameters = resolveSubmittedMediaParameters(effectiveImageModel, options.imageParams, 'image', hasInputImage);
  const hasNativeImageBackground = imageParameters.schema.fields.some(
    field => field.standardKey === 'background' || field.key === 'background',
  );

  // A model change can rename a compatible wire field and fill in required sibling values.
  const changeMediaSelection = (
    modality: 'image' | 'video' | 'audio',
    from: Model | undefined,
    to: Model | undefined,
    patch: Partial<ModeComposerOptions>,
    selectedKey: keyof ModeComposerOptions,
  ) => {
    const group = `${modality}Params` as const;
    const previouslySelected = new Set(options.explicitOptionKeys);
    const transferred = new Map<string, unknown>();
    const values = migrateModelParameters(
      from, to, options[group], modality, modality !== 'audio' && hasInputImage, patch.audioType ?? options.audioType,
      (oldKey, newKey, value) => {
        if (previouslySelected.has(`${group}.${oldKey}`)) transferred.set(newKey, value);
      },
    );
    const explicitKeys: string[] = [selectedKey];
    for (const [key, value] of transferred) {
      if (values[key] === value) explicitKeys.push(`${group}.${key}`);
    }
    onChange({ ...patch, [group]: values }, explicitKeys);
  };

  const renderFloatingModelPill = ({
    menuKey,
    modality,
    selectedId,
    modelsActive = true,
    preferredFilter,
    fallbackLabel,
    title,
    imageSettings,
    onSelect,
  }: {
    menuKey: 'video-model' | 'image-model' | 'audio-model';
    modality: Modality;
    selectedId: string;
    modelsActive?: boolean;
    preferredFilter?: ModelFilter | readonly ModelFilter[];
    fallbackLabel: string;
    title: string;
    imageSettings?: { summary: string; panel: ReactElement };
    onSelect: (id: string, nextModel?: Model) => void;
  }) => {
    const list = getModelsFor(modality, preferredFilter);
    const defaultRouteModel = resolveEffectiveMediaModel(
      list,
      catalog?.status.routes,
      modality,
      'auto',
      preferredFilter,
      providers,
    );
    const selectedModel = selectedId !== 'auto' ? findPreferredTemplateModel(list, selectedId, undefined, providers) : undefined;
    return (
      <MediaModelPopover
        open={openMenu === menuKey}
        onOpenChange={next => setOpenMenu(next ? menuKey : null)}
        title={title}
        modality={modality}
        list={list}
        providers={providers}
        defaultRouteModel={defaultRouteModel}
        selectedModel={selectedModel}
        parameterStyle={modeId === 'design'}
        modelsActive={modelsActive}
        fallbackLabel={fallbackLabel}
        disabled={disabled}
        imageSettings={imageSettings && { ...imageSettings, advancedCount: imageParameters.activeAdvancedCount }}
        triggerAriaLabel={imageSettings
          ? [t('Parameter settings'), (selectedModel ?? defaultRouteModel)?.label ?? fallbackLabel, imageSettings.summary].filter(Boolean).join(' · ')
          : undefined}
        modelTier={modelTierFor}
        onSelect={interceptModelSelect(modality, list, onSelect)}
        onOpenModelSettings={modelProvidersEnabled ? onOpenModelSettings : undefined}
      />
    );
  };

  const attachedBrandKits = (attachments ?? []).filter(item => item.kind === 'brand-kit');
  const brandKitLabel = attachedBrandKits.length === 1
    ? attachedBrandKits[0].title
    : attachedBrandKits.length > 1
      ? `${t('Brand Kit')} (${attachedBrandKits.length})`
      : t('Brand Kit');
  const hasUrl = Boolean(options.webReferenceUrl.trim());
  const buildUrlShortLabel = (emptyLabel: string) =>
    hasUrl ? options.webReferenceUrl.trim().replace(/^https?:\/\//, '').slice(0, 26) : emptyLabel;

  const cloneHost = isWebClone ? cloneReferenceHost(options.webReferenceUrl) : '';
  const renderReferenceUrlField = () => {
    const applyUrl = (value: string) => {
      const webReferenceUrl = value.trim();
      setUrlDraft(webReferenceUrl);
      onChange({ webReferenceUrl });
      if (!isWebClone) setOpenMenu(null);
    };
    return (
      <div className="om-sa-mode-field">
        <span className="om-sa-popover-label">{t('Reference website URL')}</span>
        <div className="om-sa-mode-url-row">
          <Input
            type="url"
            aria-label={t('Reference website URL')}
            className="h-auto min-w-0 flex-1 overflow-visible rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
            inputClassName="om-sa-mode-url-input px-0"
            aria-invalid={(isWebClone && hasUrl && !cloneHost) || undefined}
            value={isWebClone ? options.webReferenceUrl : urlDraft}
            placeholder="https://example.com"
            onChange={event => {
              if (isWebClone) onChange({ webReferenceUrl: event.currentTarget.value });
              else setUrlDraft(event.currentTarget.value);
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!isWebClone) applyUrl(urlDraft);
              }
            }}
          />
          {!isWebClone && (
            <Button
              variant="plain"
              type="button"
              className="om-sa-popover-pill"
              data-active
              onClick={() => applyUrl(urlDraft)}
            >
              {t('Apply')}
            </Button>
          )}
          {hasUrl && (
            <Button
              variant="plain"
              type="button"
              className="om-sa-popover-pill"
              onClick={() => applyUrl('')}
            >
              {t('Clear')}
            </Button>
          )}
        </div>
      </div>
    );
  };

  const renderReferenceUrlPill = () => (
    <Popover
      open={openMenu === 'import'}
      onOpenChange={next => setOpenMenu(next ? 'import' : null)}
      side="top"
      align="start"
      aria-label={t('Reference URL')}
      className="om-sa-mode-popover"
      trigger={
        <Button
          variant="plain"
          type="button"
          className="om-sa-composer-top-pill"
          data-active={hasUrl || openMenu === 'import' || undefined}
          data-open={openMenu === 'import' || undefined}
          disabled={disabled}
        >
          <RiGlobalLine size={13} />
          <span className="om-sa-composer-top-pill-label">{buildUrlShortLabel(t('Import from…'))}</span>
          <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
        </Button>
      }
    >
      <div className="om-sa-mode-menu">
        {renderReferenceUrlField()}
        <div className="om-sa-model-menu-foot">
          <Button
            variant="plain"
            type="button"
            className="om-sa-popover-link-row"
            onClick={() => {
              setOpenMenu(null);
              onOpenResourcePicker('design-template');
            }}
          >
            <RiLayoutLine size={15} />
            <span>{t('Attach Design Template')}</span>
            <RiArrowRightUpLine size={14} />
          </Button>
          <Button
            variant="plain"
            type="button"
            className="om-sa-popover-link-row"
            onClick={() => {
              setOpenMenu(null);
              onOpenResourcePicker('skills');
            }}
          >
            <RiBookOpenLine size={15} />
            <span>{t('Attach Design Skill')}</span>
            <RiArrowRightUpLine size={14} />
          </Button>
        </div>
      </div>
    </Popover>
  );

  const renderBrandKitPill = () => (
    <Button
      variant="plain"
      type="button"
      className="om-sa-composer-top-pill"
      data-active={attachedBrandKits.length > 0 || undefined}
      disabled={disabled}
      onClick={() => {
        setOpenMenu(null);
        onOpenResourcePicker('brand-kit');
      }}
    >
      <RiPaletteLine size={13} />
      <span className="om-sa-composer-top-pill-label">{brandKitLabel}</span>
    </Button>
  );

  if (modeId === 'design') {
    const settingsClass = 'om-sa-mode-popover om-parameter-popover om-sa-style-settings';
    const pickerClass = 'om-sa-mode-popover om-parameter-popover om-sa-game-choice-popover';
    const isHtml = options.designFormat === 'html';
    const activeScenario = findDesignScenario(options.designScenario) ?? designScenarios[0];
    const showMotion = isHtml && hasDesignMotion(activeScenario.id);
    const activeViewport = DESIGN_VIEWPORT_CHOICES.find(v => v.id === options.designViewport) ?? DESIGN_VIEWPORT_CHOICES[0];
    const hasCustomWebglSettings = activeScenario.id === 'webgl' && (
      options.webglScene !== DEFAULT_MODE_COMPOSER_OPTIONS.webglScene
      || options.webglInteraction !== DEFAULT_MODE_COMPOSER_OPTIONS.webglInteraction
    );

    const slidesLabel = options.deckSlides === 'auto' ? t('Auto') : options.deckSlides;
    const docFormatLabel = DOC_PAPER_LABELS[options.docPaper];
    const activeImageScene = IMAGE_SCENE_CHOICES.find(item => item.id === options.imageScene) ?? IMAGE_SCENE_CHOICES[0];
    const styleMenuKey = isHtml ? 'design-style' : 'design-image-style';
    const styleTitle = isHtml ? t('Style & Theme') : t('Style & Mood');
    const styleParts = (isHtml ? [
      options.designStyle !== 'auto' ? t(HTML_DESIGN_STYLE_LABELS[options.designStyle]) : null,
      options.designTheme !== 'auto' ? t(HTML_DESIGN_THEME_LABELS[options.designTheme]) : null,
    ] : [
      options.imageStyle !== 'auto' ? t(IMAGE_STYLE_LABELS[options.imageStyle]) : null,
      options.imageLighting !== 'auto' ? t(IMAGE_LIGHTING_LABELS[options.imageLighting]) : null,
      !hasNativeImageBackground && options.imageBackground !== 'auto' ? t(IMAGE_BACKGROUND_LABELS[options.imageBackground]) : null,
    ]).filter(Boolean);
    const styleSummary = styleParts.length ? styleParts.slice(0, 2).join(' · ') : styleTitle;
    const styleActive = styleParts.length > 0
      || (showMotion && options.designMotion !== DEFAULT_MODE_COMPOSER_OPTIONS.designMotion);

    const renderStyleField = <Value extends string>(
      label: string,
      labels: Record<Value, string>,
      selected: Value,
      select: (value: Value) => void,
      groupClassName?: string,
    ) => (
      <div className="om-sa-mode-field">
        <span className="om-sa-popover-label">{label}</span>
        <div className={cn('om-sa-popover-pills om-parameter-choices', groupClassName)} role="group" aria-label={label}>
          {(Object.keys(labels) as Value[]).map(value => (
            <Button
              key={value}
              variant="plain"
              type="button"
              className="om-sa-popover-pill"
              aria-pressed={selected === value}
              data-active={selected === value || undefined}
              onClick={() => select(value)}
            >
              {t(labels[value])}
            </Button>
          ))}
        </div>
      </div>
    );

    const renderMotionField = () => renderStyleField(
      t('Motion'), HTML_DESIGN_MOTION_LABELS, options.designMotion, designMotion => onChange({ designMotion }),
      'om-sa-two-column-choices',
    );

    const renderDesignSystemMenu = () => <DesignSystemPalettePopover selectedId={options.designSystemId} selectedName={options.designSystemName} disabled={disabled} open={openMenu === 'design-system-palette'} onOpenChange={next => setOpenMenu(next ? 'design-system-palette' : null)} onSelect={sys => onChange({ designSystemId: sys?.id ?? null, designSystemName: sys?.name ?? null }, sys ? ['designSystemId'] : [])} />;

    const renderStyleMenu = () => (
      <Popover
        open={openMenu === styleMenuKey}
        onOpenChange={next => setOpenMenu(next ? styleMenuKey : null)}
        side="top"
        align="start"
        initialFocus={false}
        aria-label={styleTitle}
        className={settingsClass}
        trigger={
          <Button
            variant="plain"
            type="button"
            className="om-sa-composer-top-pill"
            aria-label={[styleTitle, ...styleParts].join(' · ')}
            data-active={styleActive || openMenu === styleMenuKey || undefined}
            data-open={openMenu === styleMenuKey || undefined} data-style-trigger=""
            disabled={disabled}
          >
            <RiBrushLine size={13} />
            <span className="om-sa-composer-top-pill-label">{styleSummary}</span>
            <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
          </Button>
        }
      >
        <div className="om-sa-mode-menu">
          {isHtml ? (
            <>
              {renderStyleField(
                t('Visual style'), HTML_DESIGN_STYLE_LABELS, options.designStyle, designStyle => onChange({ designStyle }),
              )}
              {renderStyleField(
                t('Theme'), HTML_DESIGN_THEME_LABELS, options.designTheme, designTheme => onChange({ designTheme }),
                'om-sa-theme-choices',
              )}
              {showMotion && renderMotionField()}
            </>
          ) : (
            <>
              {renderStyleField(
                t('Visual style'), IMAGE_STYLE_LABELS, options.imageStyle, imageStyle => onChange({ imageStyle }),
                'om-sa-image-style-choices',
              )}
              {renderStyleField(
                t('Lighting'), IMAGE_LIGHTING_LABELS, options.imageLighting, imageLighting => onChange({ imageLighting }),
              )}
              {!hasNativeImageBackground && renderStyleField(
                t('Background'), IMAGE_BACKGROUND_LABELS, options.imageBackground, imageBackground => onChange({ imageBackground }),
              )}
            </>
          )}
        </div>
      </Popover>
    );

    const htmlModuleOptionsSummary = (() => {
      if (activeScenario.id === 'webgl') {
        return `${t(WEBGL_SCENE_LABELS[options.webglScene])} · ${t(WEBGL_INTERACTION_LABELS[options.webglInteraction])}`;
      }
      if (isWebClone) return t('Clone settings');
      if (activeScenario.id === 'live-artifact') {
        return `${t(LIVE_DATA_VIEW_LABELS[options.liveDataView])} · ${t(activeViewport.label)}`;
      }
      return t(activeViewport.label);
    })();

    const renderViewportMenu = () => hasDesignViewportPicker(activeScenario.id) && (
      <Popover
        open={openMenu === 'design-viewport'}
        onOpenChange={next => setOpenMenu(next ? 'design-viewport' : null)}
        side="top"
        align="start"
        initialFocus={false}
        aria-label={isWebClone ? t('Clone settings') : t('Viewport & layout')}
        className={settingsClass}
        trigger={
          <Button
            variant="plain"
            type="button"
            className="om-sa-composer-top-pill"
            data-active={
              options.designViewport !== DEFAULT_MODE_COMPOSER_OPTIONS.designViewport
              || (isWebClone && (Boolean(cloneHost) || options.cloneFidelity !== DEFAULT_MODE_COMPOSER_OPTIONS.cloneFidelity))
              || hasCustomWebglSettings
              || openMenu === 'design-viewport'
              || undefined
            }
            data-open={openMenu === 'design-viewport' || undefined}
            disabled={disabled}
          >
            <span key={isWebClone ? activeScenario.id : activeViewport.id} className="om-sa-pill-swap">
              <RemixIcon name={isWebClone ? 'global-line' : activeScenario.id === 'webgl' ? 'sparkling-line' : activeViewport.icon} size={13} />
              {cloneHost && <span className="max-w-32 truncate">{cloneHost}</span>}
              <span className={cloneHost ? 'max-w-32 shrink-0 truncate' : 'om-sa-composer-top-pill-label'}>
                {cloneHost && ' · '}{htmlModuleOptionsSummary}
              </span>
            </span>
            <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
          </Button>
        }
      >
        <div className="om-sa-mode-menu">
          {activeScenario.id === 'webgl' && (
            <>
              {renderStyleField(
                t('3D scene'), WEBGL_SCENE_LABELS, options.webglScene, webglScene => onChange({ webglScene }),
                'om-sa-two-column-choices',
              )}
              {renderStyleField(
                t('Interaction'), WEBGL_INTERACTION_LABELS, options.webglInteraction,
                webglInteraction => onChange({ webglInteraction }),
              )}
            </>
          )}
          {isWebClone && (
            <>
              {renderReferenceUrlField()}
              {renderStyleField(
                t('Rebuild mode'), CLONE_FIDELITY_LABELS, options.cloneFidelity,
                cloneFidelity => onChange({ cloneFidelity }),
              )}
            </>
          )}
          {activeScenario.id === 'live-artifact' && renderStyleField(
            t('Data layout'), LIVE_DATA_VIEW_LABELS, options.liveDataView, liveDataView => onChange({ liveDataView }),
          )}
          {renderStyleField(
            t('Viewport'), DESIGN_VIEWPORT_LABELS, options.designViewport,
            designViewport => onChange({ designViewport }), 'om-sa-four-column-choices',
          )}
        </div>
      </Popover>
    );

    const imageSceneMenu = (
      <Popover
        open={openMenu === 'design-image-scene'}
        onOpenChange={next => setOpenMenu(next ? 'design-image-scene' : null)}
        side="top"
        align="start"
        initialFocus={false}
        aria-label={t('Image scene')}
        className={pickerClass}
        trigger={
          <Button
            variant="plain"
            type="button"
            className="om-sa-composer-top-pill"
            data-active={options.imageScene !== 'text-to-image' || openMenu === 'design-image-scene' || undefined}
            data-open={openMenu === 'design-image-scene' || undefined}
            aria-haspopup="listbox"
            aria-expanded={openMenu === 'design-image-scene'}
            disabled={disabled}
          >
            <span key={activeImageScene.id} className="om-sa-pill-swap">
              <RemixIcon name={activeImageScene.icon} size={13} />
              <span className="om-sa-composer-top-pill-label">{t(activeImageScene.label)}</span>
            </span>
            <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
          </Button>
        }
      >
        <div className="om-sa-mode-menu">
          <div className="om-sa-mode-menu-head">
            <span className="om-sa-popover-label">{t('Image scene')}</span>
          </div>
          <div className="om-sa-game-choice-list" role="listbox" aria-label={t('Image scene')}>
            {IMAGE_SCENE_CHOICES.map(sc => {
              const selected = options.imageScene === sc.id;
              return (
                <Button
                  key={sc.id}
                  variant="plain"
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-active={selected || undefined}
                  className="om-sa-game-choice-row"
                  onClick={() => { if (!selected) trackImageSceneSelect(routeCtx, sc.id);
                    const nextFilters = preferredImageModelFilters(sc.id, hasInputImage);
                    const nextAuto = resolveEffectiveMediaModel(
                      getModelsFor('image', nextFilters),
                      catalog?.status.routes,
                      'image',
                      'auto',
                      nextFilters,
                      providers,
                    );
                    const primaryNextFilter = nextFilters[0];
                    const incompatibleExplicit = options.imageModelId !== 'auto'
                      && Boolean(primaryNextFilter && effectiveImageModel && !primaryNextFilter(effectiveImageModel))
                      && Boolean(nextAuto);
                    const nextModelId = incompatibleExplicit ? 'auto' : options.imageModelId;
                    const nextModel = nextModelId === 'auto' ? nextAuto : effectiveImageModel;
                    if (nextModel?.id !== effectiveImageModel?.id || nextModelId !== options.imageModelId) {
                      changeMediaSelection('image', effectiveImageModel, nextModel, {
                        imageScene: sc.id,
                        ...(nextModelId !== options.imageModelId ? { imageModelId: nextModelId } : {}),
                      }, 'imageScene');
                    } else {
                      onChange({ imageScene: sc.id });
                    }
                    setOpenMenu(null);
                  }}
                >
                  <span className="om-sa-game-choice-visual" aria-hidden="true">
                    <RemixIcon name={sc.icon} size={15} />
                  </span>
                  <span className="om-sa-game-choice-copy">
                    <span className="om-sa-game-choice-title">
                      <strong>{t(sc.label)}</strong>
                    </span>
                    <span>{t(sc.description)}</span>
                  </span>
                  <span className="om-sa-game-choice-check" aria-hidden="true">
                    {selected && <RiCheckLine size={15} />}
                  </span>
                </Button>
              );
            })}
          </div>
        </div>
      </Popover>
    );

    const htmlModuleMenu = (
      <Popover
        open={openMenu === 'design-module'}
        onOpenChange={next => setOpenMenu(next ? 'design-module' : null)}
        side={designSlot === 'header' ? 'bottom' : 'top'}
        align="start"
        initialFocus={false}
        aria-label={t('Design module')}
        className={pickerClass}
        trigger={
          <Button
            variant="plain"
            type="button"
            className={designSlot === 'header' ? 'om-sa-design-inner-pill' : 'om-sa-composer-top-pill'}
            data-active={designSlot === 'header' ? (openMenu === 'design-module' || undefined) : true}
            data-open={openMenu === 'design-module' || undefined}
            aria-haspopup="listbox"
            aria-expanded={openMenu === 'design-module'}
            disabled={disabled}
          >
            <span key={isHtml ? activeScenario.id : 'image'} className="om-sa-pill-swap">
              {designSlot !== 'header' && <RemixIcon name={isHtml ? activeScenario.icon : 'image-line'} size={13} />}
              <span className="om-sa-composer-top-pill-label">{t(isHtml ? activeScenario.label : 'Image design')}</span>
            </span>
            <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
          </Button>
        }
      >
        <div className="om-sa-mode-menu">
          <div className="om-sa-mode-menu-head">
            <span className="om-sa-popover-label">{t('Design module')}</span>
          </div>
          <div className="om-sa-game-choice-list" role="listbox" aria-label={t('Design module')}>
            {DESIGN_DECK_ITEMS.map((sc, index) => {
              const selected = sc.id === 'image' ? !isHtml : isHtml && activeScenario.id === sc.id;
              return (
                <Button
                  key={sc.id}
                  variant="plain"
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-active={selected || undefined}
                  className="om-sa-game-choice-row"
                  onClick={() => { if (!selected) trackDesignModuleSelect(routeCtx, sc.id, { area: 'composer', position: index + 1 });
                    if (sc.id === 'image') onChange({ designFormat: 'image' });
                    else onChange(designScenarioOptionsPatch(sc.id), ['designScenario']);
                    setOpenMenu(null);
                  }}
                >
                  <span className="om-sa-game-choice-visual om-sa-design-choice-art" aria-hidden="true">
                    <DesignDeckArtwork id={sc.id} />
                  </span>
                  <span className="om-sa-game-choice-copy">
                    <span className="om-sa-game-choice-title">
                      <strong>{t(sc.label)}</strong>
                    </span>
                    <span>{t(sc.hint)}</span>
                  </span>
                  <span className="om-sa-game-choice-check" aria-hidden="true">
                    {selected && <RiCheckLine size={15} />}
                  </span>
                </Button>
              );
            })}
          </div>
        </div>
      </Popover>
    );

    if (designSlot === 'header') {
      return (
        <div className="om-sa-composer-top-bar om-sa-design-inner-head" role="group" aria-label={t('Design options')}>
          {htmlModuleMenu}
        </div>
      );
    }

    if (designSlot === 'footer') {
      if (!isHtml) {
        const summary = imageParameters.entries.flatMap(({ standardKey, displayValue, tier }) => {
          if (tier !== 'primary') return [];
          if (standardKey === 'count') return [`x${displayValue}`];
          if (standardKey === 'resolution') return [formatResolutionLabel(displayValue)];
          if (standardKey === 'aspectRatio' || standardKey === 'size' || standardKey === 'quality') {
            return [t(displayValue)];
          }
          return [];
        }).join(' · ');
        return (
          <div className="om-sa-design-footer-controls" role="group" aria-label={t('Design options')}>
            {imageSceneMenu}
            {renderFloatingModelPill({
              menuKey: 'image-model',
              modality: 'image',
              selectedId: options.imageModelId,
              modelsActive: true,
              preferredFilter: imageFilter,
              fallbackLabel: t('Image model'),
              title: t('Image model'),
              imageSettings: {
                summary,
                panel: (
                  <ModelParameterPills
                    key={effectiveImageModel?.id}
                    inlineParameters={imageParameters}
                    modality="image"
                    model={effectiveImageModel}
                    values={options.imageParams}
                    hasInputImage={hasInputImage}
                    openMenu={openMenu}
                    disabled={disabled}
                    {...resolutionGateProps('image', effectiveImageModel)}
                    onOpenMenuChange={next => setOpenMenu(next)}
                    onChange={(nextParams, field) => onChange({ imageParams: nextParams }, field ? [`imageParams.${field}`] : [])}
                  />
                ),
              },
              onSelect: (id, nextModel) => {
                const resolvedNext = nextModel ?? resolveEffectiveMediaModel(
                  imageModelsList,
                  catalog?.status.routes,
                  'image',
                  id,
                  imageFilter,
                  providers,
                );
                changeMediaSelection('image', effectiveImageModel, resolvedNext, {
                  imageModelId: id,
                }, 'imageModelId');
              },
            })}

            {renderStyleMenu()}
          </div>
        );
      }

      return (
        <div className="om-sa-design-footer-controls" role="group" aria-label={t('Design options')}>
          {activeScenario.id === 'deck' || activeScenario.id === 'document' ? (
            <Popover
              open={openMenu === 'design-deck'}
              onOpenChange={next => setOpenMenu(next ? 'design-deck' : null)}
              side="top"
              align="start"
              initialFocus={false}
              aria-label={t(activeScenario.id === 'deck' ? 'Slides' : 'Document')}
              className={settingsClass}
              trigger={
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-composer-top-pill"
                  data-active={openMenu === 'design-deck' || undefined}
                  data-open={openMenu === 'design-deck' || undefined}
                  disabled={disabled}
                >
                  {activeScenario.id === 'deck' ? <RiSlideshowLine size={13} /> : <RiFileTextLine size={13} />}
                  <span className="om-sa-composer-top-pill-label">
                    {activeScenario.id === 'deck'
                      ? `${t('Slides')} · ${slidesLabel}`
                      : `${t(docFormatLabel)} · ${t(DECK_DENSITY_LABELS[options.deckDensity])}`}
                  </span>
                  <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
                </Button>
              }
            >
              <div className="om-sa-mode-menu">
                {activeScenario.id === 'deck' ? (
                  renderStyleField(
                    t('Slide count'),
                    { '5-7': '5–7', '8-12': '8–12', '12-16': '12–16', auto: 'Auto' },
                    options.deckSlides,
                    deckSlides => onChange({ deckSlides }),
                    'om-sa-four-column-choices',
                  )
                ) : (
                  renderStyleField(
                    t('Page format'), DOC_PAPER_LABELS, options.docPaper,
                    docPaper => onChange({ docPaper, deckFormat: docPaper === 'report' ? 'report' : 'document' }, ['docPaper']),
                  )
                )}
                {renderStyleField(
                  t('Density'), DECK_DENSITY_LABELS, options.deckDensity, deckDensity => onChange({ deckDensity }),
                )}
                {activeScenario.id === 'deck' && (
                  <label className="flex min-h-8 cursor-pointer items-center justify-between gap-3">
                    <span className="om-sa-popover-label">{t('Speaker notes')}</span>
                    <Toggle
                      label={t('Speaker notes')}
                      checked={options.deckSpeakerNotes}
                      disabled={disabled}
                      onCommit={deckSpeakerNotes => onChange({ deckSpeakerNotes })}
                    />
                  </label>
                )}
              </div>
            </Popover>
          ) : renderViewportMenu()}

          {renderStyleMenu()}
          {renderDesignSystemMenu()}
        </div>
      );
    }

    return (
      <div className="om-sa-composer-top-bar" role="group" aria-label={t('Design options')}>
        {/* Pill 1: Format switcher (Image design / HTML Design) */}
        <Popover
          open={openMenu === 'design-format'}
          onOpenChange={next => setOpenMenu(next ? 'design-format' : null)}
          side="top"
          align="start"
          initialFocus={false}
          aria-label={t('Design medium')}
          className={pickerClass}
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active
              data-open={openMenu === 'design-format' || undefined}
              aria-haspopup="listbox"
              aria-expanded={openMenu === 'design-format'}
              disabled={disabled}
            >
              <span key={options.designFormat} className="om-sa-pill-swap">
                {isHtml ? <RiLayout2Line size={13} /> : <RiImageLine size={13} />}
                <span className="om-sa-composer-top-pill-label">
                  {t(isHtml ? 'HTML Design' : 'Image design')}
                </span>
              </span>
              <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-menu-head">
              <span className="om-sa-popover-label">{t('Design medium')}</span>
            </div>
            <div className="om-sa-game-choice-list" role="listbox" aria-label={t('Design medium')}>
              {([
                {
                  id: 'image' as const,
                  icon: 'image-line',
                  label: 'Image design',
                  badge: 'AI',
                  description: 'Posters, illustrations, product visuals & edits',
                },
                {
                  id: 'html' as const,
                  icon: 'layout-2-line',
                  label: 'HTML Design',
                  badge: 'HTML',
                  description: 'Interactive prototypes, apps, slides, docs & WebGL',
                },
              ]).map(item => {
                const selected = options.designFormat === item.id;
                return (
                  <Button
                    key={item.id}
                    variant="plain"
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-active={selected || undefined}
                    className="om-sa-game-choice-row"
                    onClick={() => { if (!selected) trackDesignFormatSelect(routeCtx, item.id);
                      onChange({ designFormat: item.id });
                      setOpenMenu(null);
                    }}
                  >
                    <span className="om-sa-game-choice-visual" aria-hidden="true">
                      <RemixIcon name={item.icon} size={15} />
                    </span>
                    <span className="om-sa-game-choice-copy">
                      <span className="om-sa-game-choice-title">
                        <strong>{t(item.label)}</strong>
                        <small>{item.badge}</small>
                      </span>
                      <span>{t(item.description)}</span>
                    </span>
                    <span className="om-sa-game-choice-check" aria-hidden="true">
                      {selected && <RiCheckLine size={15} />}
                    </span>
                  </Button>
                );
              })}
            </div>
          </div>
        </Popover>

        {isHtml ? (
          <>
            {/* Pill 2: HTML Design Module selector */}
            <Popover
              open={openMenu === 'design-module'}
              onOpenChange={next => setOpenMenu(next ? 'design-module' : null)}
              side="top"
              align="start"
              initialFocus={false}
              aria-label={t('Design module')}
              className={pickerClass}
              trigger={
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-composer-top-pill"
                  data-active
                  data-open={openMenu === 'design-module' || undefined}
                  aria-haspopup="listbox"
                  aria-expanded={openMenu === 'design-module'}
                  disabled={disabled}
                >
                  <span key={activeScenario.id} className="om-sa-pill-swap">
                    <RemixIcon name={activeScenario.icon} size={13} />
                    <span className="om-sa-composer-top-pill-label">{t(activeScenario.label)}</span>
                  </span>
                  <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
                </Button>
              }
            >
              <div className="om-sa-mode-menu">
                <div className="om-sa-mode-menu-head">
                  <span className="om-sa-popover-label">{t('Design module')}</span>
                </div>
                <div className="om-sa-game-choice-list" role="listbox" aria-label={t('Design module')}>
                  {designScenarios.map((sc, index) => {
                    const selected = activeScenario.id === sc.id;
                    return (
                      <Button
                        key={sc.id}
                        variant="plain"
                        type="button"
                        role="option"
                        aria-selected={selected}
                        data-active={selected || undefined}
                        className="om-sa-game-choice-row"
                        onClick={() => { if (!selected) trackDesignModuleSelect(routeCtx, sc.id, { area: 'composer', position: index + 1 });
                          onChange(designScenarioOptionsPatch(sc.id), ['designScenario']);
                          setOpenMenu(null);
                        }}
                      >
                        <span className="om-sa-game-choice-visual" aria-hidden="true">
                          <RemixIcon name={sc.icon} size={15} />
                        </span>
                        <span className="om-sa-game-choice-copy">
                          <span className="om-sa-game-choice-title">
                            <strong>{t(sc.label)}</strong>
                          </span>
                          <span>{t(sc.hint)}</span>
                        </span>
                        <span className="om-sa-game-choice-check" aria-hidden="true">
                          {selected && <RiCheckLine size={15} />}
                        </span>
                      </Button>
                    );
                  })}
                </div>
              </div>
            </Popover>

            {/* Pill 3: Contextual layout / format / module-specific options pill */}
            {activeScenario.id === 'deck' || activeScenario.id === 'document' ? (
              <Popover
                open={openMenu === 'design-deck'}
                onOpenChange={next => setOpenMenu(next ? 'design-deck' : null)}
                side="top"
                align="start"
                initialFocus={false}
                aria-label={t(activeScenario.id === 'deck' ? 'Slides' : 'Document')}
                className={settingsClass}
                trigger={
                  <Button
                    variant="plain"
                    type="button"
                    className="om-sa-composer-top-pill"
                    data-active={openMenu === 'design-deck' || undefined}
                    data-open={openMenu === 'design-deck' || undefined}
                    disabled={disabled}
                  >
                    {activeScenario.id === 'deck' ? <RiSlideshowLine size={13} /> : <RiFileTextLine size={13} />}
                    <span className="om-sa-composer-top-pill-label">
                      {activeScenario.id === 'deck'
                        ? `${t('Slides')} · ${slidesLabel}`
                        : `${t(docFormatLabel)} · ${t(DECK_DENSITY_LABELS[options.deckDensity])}`}
                    </span>
                    <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
                  </Button>
                }
              >
                <div className="om-sa-mode-menu">
                  {activeScenario.id === 'deck' ? (
                    <>
                      <div className="om-sa-mode-field">
                        <span className="om-sa-popover-label">{t('Length')}</span>
                        <div className="om-sa-popover-pills om-parameter-choices om-sa-four-column-choices">
                          {(['5-7', '8-12', '12-16', 'auto'] as const).map(len => (
                            <Button
                              key={len}
                              variant="plain"
                              type="button"
                              className="om-sa-popover-pill"
                              aria-pressed={options.deckSlides === len}
                              data-active={options.deckSlides === len || undefined}
                              onClick={() => onChange({ deckSlides: len })}
                            >
                              {len === 'auto' ? t('Auto') : len}
                            </Button>
                          ))}
                        </div>
                      </div>
                      <div className="om-sa-mode-field">
                        <span className="om-sa-popover-label">{t('Speaker notes')}</span>
                        <div className="om-sa-popover-pills om-parameter-choices om-sa-two-column-choices">
                          {([true, false] as const).map(include => (
                            <Button
                              key={String(include)}
                              variant="plain"
                              type="button"
                              className="om-sa-popover-pill"
                              aria-pressed={options.deckSpeakerNotes === include}
                              data-active={options.deckSpeakerNotes === include || undefined}
                              onClick={() => onChange({ deckSpeakerNotes: include })}
                            >
                              {t(include ? 'Included' : 'Off')}
                            </Button>
                          ))}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="om-sa-mode-field">
                      <span className="om-sa-popover-label">{t('Page format')}</span>
                      <div className="om-sa-popover-pills om-parameter-choices">
                        {(['a4', 'letter', 'report'] as const).map(paper => (
                          <Button
                            key={paper}
                            variant="plain"
                            type="button"
                            className="om-sa-popover-pill"
                            aria-pressed={options.docPaper === paper}
                            data-active={options.docPaper === paper || undefined}
                            onClick={() => onChange({ docPaper: paper, deckFormat: paper === 'report' ? 'report' : 'document' }, ['docPaper'])}
                          >
                            {t(DOC_PAPER_LABELS[paper])}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="om-sa-mode-field">
                    <span className="om-sa-popover-label">{t('Density')}</span>
                    <div className="om-sa-popover-pills om-parameter-choices">
                      {(['visual', 'balanced', 'detailed'] as const).map(density => (
                        <Button
                          key={density}
                          variant="plain"
                          type="button"
                          className="om-sa-popover-pill"
                          aria-pressed={options.deckDensity === density}
                          data-active={options.deckDensity === density || undefined}
                          onClick={() => onChange({ deckDensity: density })}
                        >
                          {t(DECK_DENSITY_LABELS[density])}
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>
              </Popover>
            ) : renderViewportMenu()}

            {/* Pill 4: Visual style & Theme */}
            {renderStyleMenu()}
            {renderDesignSystemMenu()}
          </>
        ) : (
          <>
            {/* Pill 2: Image Scene selector */}
            {imageSceneMenu}

            {/* Pill 3: Image Model */}
            {renderFloatingModelPill({
              menuKey: 'image-model',
              modality: 'image',
              selectedId: options.imageModelId,
              modelsActive: true,
              preferredFilter: imageFilter,
              fallbackLabel: t('Image model'),
              title: t('Image model'),
              onSelect: (id, nextModel) => {
                const resolvedNext = nextModel ?? resolveEffectiveMediaModel(
                  imageModelsList,
                  catalog?.status.routes,
                  'image',
                  id,
                  imageFilter,
                  providers,
                );
                changeMediaSelection('image', effectiveImageModel, resolvedNext, {
                  imageModelId: id,
                }, 'imageModelId');
              },
            })}

            {renderStyleMenu()}

            {/* SSOT variable parameter pills derived from the active image model */}
            <ModelParameterPills
              modality="image"
              popoverClassName="om-parameter-popover"
              model={effectiveImageModel}
              values={options.imageParams}
              hasInputImage={hasInputImage}
              openMenu={openMenu}
              disabled={disabled}
              {...resolutionGateProps('image', effectiveImageModel)}
              onOpenMenuChange={next => setOpenMenu(next)}
              onChange={(nextParams, field) => onChange({ imageParams: nextParams }, field ? [`imageParams.${field}`] : [])}
            />

            {/* Reference image shortcut pill */}
            {renderReferenceImagePill()}
          </>
        )}
      </div>
    );
  }

  if (modeId === 'research') {
    const activeFormat = RESEARCH_FORMAT_CHOICES.find(item => item.id === options.researchFormat) ?? RESEARCH_FORMAT_CHOICES[0];
    const activeDepth = RESEARCH_DEPTH_CHOICES.find(item => item.id === options.researchDepth) ?? RESEARCH_DEPTH_CHOICES[1];
    const visualsSummary = options.researchVisuals && options.researchCitations
      ? t('Charts & citations')
      : options.researchVisuals
        ? t('Charts & tables')
        : options.researchCitations
          ? t('Source citations')
          : t('Text only');

    return (
      <div className="om-sa-composer-top-bar" role="group" aria-label={t('Research options')}>
        <Popover
          open={openMenu === 'research-format'}
          onOpenChange={next => setOpenMenu(next ? 'research-format' : null)}
          side="top"
          align="start"
          initialFocus={false}
          aria-label={t('Deliverable')}
          className="om-sa-mode-popover om-sa-game-choice-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active
              data-open={openMenu === 'research-format' || undefined}
              aria-haspopup="listbox"
              aria-expanded={openMenu === 'research-format'}
              disabled={disabled}
            >
              <span key={activeFormat.id} className="om-sa-pill-swap">
                <RemixIcon name={activeFormat.icon} size={13} />
                <span className="om-sa-composer-top-pill-label">{t(activeFormat.label)}</span>
              </span>
              <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-menu-head">
              <span className="om-sa-popover-label">{t('Deliverable')}</span>
            </div>
            <div className="om-sa-game-choice-list" role="listbox" aria-label={t('Deliverable')}>
              {RESEARCH_FORMAT_CHOICES.map(item => {
                const selected = options.researchFormat === item.id;
                return (
                  <Button
                    key={item.id}
                    variant="plain"
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-active={selected || undefined}
                    className="om-sa-game-choice-row"
                    onClick={() => {
                      onChange({ researchFormat: item.id });
                      setOpenMenu(null);
                    }}
                  >
                    <span className="om-sa-game-choice-visual" aria-hidden="true">
                      <RemixIcon name={item.icon} size={15} />
                    </span>
                    <span className="om-sa-game-choice-copy">
                      <span className="om-sa-game-choice-title">
                        <strong>{t(item.label)}</strong>
                      </span>
                      <span>{t(item.description)}</span>
                    </span>
                    <span className="om-sa-game-choice-check" aria-hidden="true">
                      {selected && <RiCheckLine size={15} />}
                    </span>
                  </Button>
                );
              })}
            </div>
          </div>
        </Popover>

        <Popover
          open={openMenu === 'research-depth'}
          onOpenChange={next => setOpenMenu(next ? 'research-depth' : null)}
          side="top"
          align="start"
          initialFocus={false}
          aria-label={t('Research depth')}
          className="om-sa-mode-popover om-sa-game-choice-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active={options.researchDepth !== 'balanced' || openMenu === 'research-depth' || undefined}
              data-open={openMenu === 'research-depth' || undefined}
              aria-haspopup="listbox"
              aria-expanded={openMenu === 'research-depth'}
              disabled={disabled}
            >
              <RiFocus3Line size={13} />
              <span className="om-sa-composer-top-pill-label">{t(activeDepth.label)}</span>
              <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-menu-head">
              <span className="om-sa-popover-label">{t('Research depth')}</span>
            </div>
            <div className="om-sa-game-choice-list" role="listbox" aria-label={t('Research depth')}>
              {RESEARCH_DEPTH_CHOICES.map(item => {
                const selected = options.researchDepth === item.id;
                return (
                  <Button
                    key={item.id}
                    variant="plain"
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-active={selected || undefined}
                    className="om-sa-game-choice-row"
                    onClick={() => {
                      onChange({ researchDepth: item.id });
                      setOpenMenu(null);
                    }}
                  >
                    <span className="om-sa-game-choice-visual" aria-hidden="true">
                      <RiFocus3Line size={15} />
                    </span>
                    <span className="om-sa-game-choice-copy">
                      <span className="om-sa-game-choice-title">
                        <strong>{t(item.label)}</strong>
                      </span>
                      <span>{t(item.description)}</span>
                    </span>
                    <span className="om-sa-game-choice-check" aria-hidden="true">
                      {selected && <RiCheckLine size={15} />}
                    </span>
                  </Button>
                );
              })}
            </div>
          </div>
        </Popover>

        <Popover
          open={openMenu === 'research-options'}
          onOpenChange={next => setOpenMenu(next ? 'research-options' : null)}
          side="top"
          align="start"
          initialFocus={false}
          aria-label={t('Charts & citations')}
          className="om-sa-mode-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active={openMenu === 'research-options' || undefined}
              data-open={openMenu === 'research-options' || undefined}
              disabled={disabled}
            >
              <RiBarChartBoxLine size={13} />
              <span className="om-sa-composer-top-pill-label">{visualsSummary}</span>
              <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-field">
              <span className="om-sa-popover-label">{t('Include in output')}</span>
              <div className="om-sa-popover-pills">
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-popover-pill"
                  aria-pressed={options.researchVisuals}
                  data-active={options.researchVisuals || undefined}
                  onClick={() => onChange({ researchVisuals: !options.researchVisuals })}
                >
                  {t('Charts & tables')}
                </Button>
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-popover-pill"
                  aria-pressed={options.researchCitations}
                  data-active={options.researchCitations || undefined}
                  onClick={() => onChange({ researchCitations: !options.researchCitations })}
                >
                  {t('Source citations')}
                </Button>
              </div>
            </div>
          </div>
        </Popover>

        {renderBrandKitPill()}
        {renderReferenceUrlPill()}
      </div>
    );
  }

  if (modeId === 'visualization') {
    const activeVizType = VIZ_TYPE_CHOICES.find(item => item.id === options.vizType) ?? VIZ_TYPE_CHOICES[0];
    return (
      <div className="om-sa-composer-top-bar" role="group" aria-label={t('Visualization options')}>
        <Popover
          open={openMenu === 'viz-type'}
          onOpenChange={next => setOpenMenu(next ? 'viz-type' : null)}
          side="top"
          align="start"
          initialFocus={false}
          aria-label={t('Visual type')}
          className="om-sa-mode-popover om-sa-game-choice-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active
              data-open={openMenu === 'viz-type' || undefined}
              aria-haspopup="listbox"
              aria-expanded={openMenu === 'viz-type'}
              disabled={disabled}
            >
              <span key={activeVizType.id} className="om-sa-pill-swap">
                <RemixIcon name={activeVizType.icon} size={13} />
                <span className="om-sa-composer-top-pill-label">{t(activeVizType.label)}</span>
              </span>
              <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-menu-head">
              <span className="om-sa-popover-label">{t('Visual type')}</span>
            </div>
            <div className="om-sa-game-choice-list" role="listbox" aria-label={t('Visual type')}>
              {VIZ_TYPE_CHOICES.map(item => {
                const selected = options.vizType === item.id;
                return (
                  <Button
                    key={item.id}
                    variant="plain"
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-active={selected || undefined}
                    className="om-sa-game-choice-row"
                    onClick={() => {
                      onChange(visualizationOptionsPatch(item.id), ['vizType']);
                      setOpenMenu(null);
                    }}
                  >
                    <span className="om-sa-game-choice-visual" aria-hidden="true">
                      <RemixIcon name={item.icon} size={15} />
                    </span>
                    <span className="om-sa-game-choice-copy">
                      <span className="om-sa-game-choice-title">
                        <strong>{t(item.label)}</strong>
                      </span>
                      <span>{t(item.description)}</span>
                    </span>
                    <span className="om-sa-game-choice-check" aria-hidden="true">
                      {selected && <RiCheckLine size={15} />}
                    </span>
                  </Button>
                );
              })}
            </div>
          </div>
        </Popover>

        <Popover
          open={openMenu === 'viz-engine'}
          onOpenChange={next => setOpenMenu(next ? 'viz-engine' : null)}
          side="top"
          align="start"
          initialFocus={false}
          aria-label={t('Rendering engine')}
          className="om-sa-mode-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active={options.vizEngine !== 'html-svg' || options.vizLiveData || openMenu === 'viz-engine' || undefined}
              data-open={openMenu === 'viz-engine' || undefined}
              disabled={disabled}
            >
              <RiSettings3Line size={13} />
              <span className="om-sa-composer-top-pill-label">{t(VIZ_ENGINE_LABELS[options.vizEngine])}</span>
              <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-field">
              <span className="om-sa-popover-label">{t('Rendering engine')}</span>
              <div className="om-sa-popover-pills">
                {(['html-svg', 'd3', 'webgl'] as const).map(engine => (
                  <Button
                    key={engine}
                    variant="plain"
                    type="button"
                    className="om-sa-popover-pill"
                    aria-pressed={options.vizEngine === engine}
                    data-active={options.vizEngine === engine || undefined}
                    onClick={() => onChange({ vizEngine: engine })}
                  >
                    {t(VIZ_ENGINE_LABELS[engine])}
                  </Button>
                ))}
              </div>
            </div>
            <div className="om-sa-mode-field">
              <span className="om-sa-popover-label">{t('Data binding')}</span>
              <div className="om-sa-popover-pills">
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-popover-pill"
                  aria-pressed={options.vizLiveData}
                  data-active={options.vizLiveData || undefined}
                  onClick={() => onChange({ vizLiveData: !options.vizLiveData })}
                >
                  {t('Live data.json')}
                </Button>
              </div>
            </div>
          </div>
        </Popover>

        <Popover
          open={openMenu === 'viz-style'}
          onOpenChange={next => setOpenMenu(next ? 'viz-style' : null)}
          side="top"
          align="start"
          initialFocus={false}
          aria-label={t('Style & Theme')}
          className="om-sa-mode-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active={options.vizStyle !== 'editorial' || options.designTheme !== 'auto' || openMenu === 'viz-style' || undefined}
              data-open={openMenu === 'viz-style' || undefined}
              disabled={disabled}
            >
              <RiBrushLine size={13} />
              <span className="om-sa-composer-top-pill-label">{t(VIZ_STYLE_LABELS[options.vizStyle])}</span>
              <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-field">
              <span className="om-sa-popover-label">{t('Visual style')}</span>
              <div className="om-sa-popover-pills">
                {(['editorial', 'minimal', 'dark-terminal', 'bento'] as const).map(style => (
                  <Button
                    key={style}
                    variant="plain"
                    type="button"
                    className="om-sa-popover-pill"
                    aria-pressed={options.vizStyle === style}
                    data-active={options.vizStyle === style || undefined}
                    onClick={() => onChange({ vizStyle: style })}
                  >
                    {t(VIZ_STYLE_LABELS[style])}
                  </Button>
                ))}
              </div>
            </div>
            <div className="om-sa-mode-field">
              <span className="om-sa-popover-label">{t('Theme')}</span>
              <div className="om-sa-popover-pills">
                {(['auto', 'light', 'dark', 'both'] as const).map(theme => (
                  <Button
                    key={theme}
                    variant="plain"
                    type="button"
                    className="om-sa-popover-pill"
                    aria-pressed={options.designTheme === theme}
                    data-active={options.designTheme === theme || undefined}
                    onClick={() => onChange({ designTheme: theme })}
                  >
                    {t(HTML_DESIGN_THEME_LABELS[theme])}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </Popover>

        {renderBrandKitPill()}
        {renderReferenceUrlPill()}
      </div>
    );
  }

  if (modeId === 'motion' || modeId === 'media') {
    const isVideoModel = modeId === 'motion'
      ? options.motionEngine === 'video-model'
      : options.mediaSubMode === 'video';
    const videoFilter = preferredVideoModelFilter(hasInputImage);
    const videoModelsList = getModelsFor('video', videoFilter);
    const effectiveVideoModel = resolveEffectiveMediaModel(
      videoModelsList,
      catalog?.status.routes,
      'video',
      options.videoModelId,
      videoFilter,
      providers,
    );

    return (
      <div className="om-sa-composer-top-bar" role="group" aria-label={t('Video generation options')}>
        <Popover
          open={openMenu === 'video-engine'}
          onOpenChange={next => setOpenMenu(next ? 'video-engine' : null)}
          side="top"
          align="start"
          initialFocus={false}
          aria-label={t('Generation method')}
          className="om-sa-mode-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active
              data-open={openMenu === 'video-engine' || undefined}
              disabled={disabled}
            >
              {isVideoModel ? <RiClapperboardLine size={13} /> : <RiMovieLine size={13} />}
              <span className="om-sa-composer-top-pill-label">
                {t(isVideoModel ? 'AI Video' : 'Motion graphics')}
              </span>
              <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-game-choice-list">
              {([
                { id: 'video' as const, label: t('AI Video'), description: t('Generate a video clip from your prompt.'), icon: 'clapperboard-line' },
                { id: 'motion' as const, label: t('Motion graphics'), description: t('Create an editable animation. Adjust text and timing later.'), icon: 'movie-line' },
              ]).map(choice => {
                const selected = choice.id === 'video' ? isVideoModel : !isVideoModel;
                return (
                  <Button
                    key={choice.id}
                    variant="plain"
                    type="button"
                    className="om-sa-game-choice-row"
                    aria-pressed={selected}
                    onClick={() => {
                      onChange(modeId === 'motion'
                        ? { motionEngine: choice.id === 'video' ? 'video-model' : 'motion' }
                        : { mediaSubMode: choice.id });
                      setOpenMenu(null);
                    }}
                  >
                    <RemixIcon name={choice.icon} size={13} className="shrink-0" />
                    <span className="om-sa-game-choice-copy">
                      <span className="om-sa-game-choice-title"><strong>{choice.label}</strong></span>
                      <span>{choice.description}</span>
                    </span>
                    <span className="inline-flex w-4 shrink-0 justify-center" aria-hidden="true">
                      {selected && <RiCheckLine size={15} />}
                    </span>
                  </Button>
                );
              })}
            </div>
          </div>
        </Popover>

        {isVideoModel && (
          <>
            {renderFloatingModelPill({
              menuKey: 'video-model',
              modality: 'video',
              selectedId: options.videoModelId,
              preferredFilter: videoFilter,
              fallbackLabel: t('Auto'),
              title: t('Video model'),
              modelsActive: true,
              onSelect: (id, nextModel) => {
                const resolvedNext = nextModel ?? resolveEffectiveMediaModel(
                  videoModelsList,
                  catalog?.status.routes,
                  'video',
                  id,
                  videoFilter,
                  providers,
                );
                changeMediaSelection('video', effectiveVideoModel, resolvedNext, {
                  ...(modeId === 'motion'
                    ? { motionEngine: 'video-model' as const }
                    : { mediaSubMode: 'video' as const }),
                  videoModelId: id,
                }, 'videoModelId');
              },
            })}

            <ModelParameterPills
              modality="video"
              model={effectiveVideoModel}
              values={options.videoParams}
              hasInputImage={hasInputImage}
              openMenu={openMenu}
              disabled={disabled}
              {...resolutionGateProps('video', effectiveVideoModel)}
              onOpenMenuChange={next => setOpenMenu(next)}
              onChange={(nextParams, field) => onChange({ videoParams: nextParams }, field ? [`videoParams.${field}`] : [])}
            />

            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active={hasInputImage || undefined}
              disabled={disabled}
              onClick={() => {
                setOpenMenu(null);
                onOpenResourcePicker('asset');
              }}
            >
              <RiImageLine size={13} />
              <span className="om-sa-composer-top-pill-label">{t('First frame')}</span>
            </Button>
          </>
        )}
      </div>
    );
  }

  if (modeId === 'audio') {
    const audioFilter = preferredAudioModelFilters(options.audioType);
    const audioModelsList = getModelsFor('audio', audioFilter);
    const effectiveAudioModel = resolveEffectiveMediaModel(
      audioModelsList,
      catalog?.status.routes,
      'audio',
      options.audioModelId,
      audioFilter,
      providers,
    );
    const audioTypeIcon = options.audioType === 'voiceover'
      ? 'mic-line'
      : options.audioType === 'sfx'
        ? 'volume-up-line'
        : 'music-2-line';

    return (
      <div className="om-sa-composer-top-bar" role="group" aria-label={t('Audio & Sound options')}>
        <Popover
          open={openMenu === 'audio-type'}
          onOpenChange={next => setOpenMenu(next ? 'audio-type' : null)}
          side="top"
          align="start"
          initialFocus={false}
          aria-label={t('Audio type')}
          className="om-sa-mode-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active
              data-open={openMenu === 'audio-type' || undefined}
              disabled={disabled}
            >
              <RemixIcon name={audioTypeIcon} size={13} />
              <span className="om-sa-composer-top-pill-label">{t(AUDIO_TYPE_LABELS[options.audioType])}</span>
              <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-menu-head">
              <span className="om-sa-popover-label">{t('Audio type')}</span>
            </div>
            <div className="om-sa-popover-pills">
              {([
                { id: 'music' as const, label: 'Music', icon: 'music-2-line' },
                { id: 'voiceover' as const, label: 'Voiceover', icon: 'mic-line' },
                { id: 'sfx' as const, label: 'Sound FX', icon: 'volume-up-line' },
              ]).map(kind => (
                <Button
                  key={kind.id}
                  variant="plain"
                  type="button"
                  className="om-sa-popover-pill"
                  aria-pressed={options.audioType === kind.id}
                  data-active={options.audioType === kind.id || undefined}
                  onClick={() => {
                    const nextFilters = preferredAudioModelFilters(kind.id);
                    const nextList = getModelsFor('audio', nextFilters);
                    const keepExplicit = options.audioModelId !== 'auto'
                      && Boolean(effectiveAudioModel && nextFilters[0]?.(effectiveAudioModel));
                    const nextModelId = keepExplicit ? options.audioModelId : 'auto';
                    const nextModel = keepExplicit
                      ? effectiveAudioModel
                      : resolveEffectiveMediaModel(nextList, catalog?.status.routes, 'audio', 'auto', nextFilters, providers);
                    changeMediaSelection('audio', effectiveAudioModel, nextModel, {
                      audioType: kind.id,
                      ...(nextModelId !== options.audioModelId ? { audioModelId: nextModelId } : {}),
                    }, 'audioType');
                    setOpenMenu(null);
                  }}
                >
                  <RemixIcon name={kind.icon} size={13} />
                  <span>{t(kind.label)}</span>
                </Button>
              ))}
            </div>
          </div>
        </Popover>

        {renderFloatingModelPill({
          menuKey: 'audio-model',
          modality: 'audio',
          selectedId: options.audioModelId,
          preferredFilter: audioFilter,
          fallbackLabel: t('Audio model'),
          title: t('Audio model'),
          onSelect: (id, nextModel) => {
            const resolvedNext = nextModel ?? resolveEffectiveMediaModel(
              audioModelsList,
              catalog?.status.routes,
              'audio',
              id,
              audioFilter,
              providers,
            );
            changeMediaSelection('audio', effectiveAudioModel, resolvedNext, {
              audioModelId: id,
            }, 'audioModelId');
          },
        })}

        <ModelParameterPills
          modality="audio"
          model={effectiveAudioModel}
          values={options.audioParams}
          audioType={options.audioType}
          openMenu={openMenu}
          disabled={disabled}
          onOpenMenuChange={next => setOpenMenu(next)}
          onChange={(nextParams, field) => onChange({ audioParams: nextParams }, field ? [`audioParams.${field}`] : [])}
        />
      </div>
    );
  }

  if (modeId === 'image') {
    return (
      <div className="om-sa-composer-top-bar" role="group" aria-label={t('Image options')}>
        {renderFloatingModelPill({
          menuKey: 'image-model',
          modality: 'image',
          selectedId: options.imageModelId,
          preferredFilter: imageFilter,
          fallbackLabel: t('Image model'),
          title: t('Image model'),
          onSelect: (id, nextModel) => {
            const resolvedNext = nextModel ?? resolveEffectiveMediaModel(
              imageModelsList,
              catalog?.status.routes,
              'image',
              id,
              imageFilter,
              providers,
            );
            changeMediaSelection('image', effectiveImageModel, resolvedNext, {
              imageModelId: id,
            }, 'imageModelId');
          },
        })}

        <ModelParameterPills
          modality="image"
          model={effectiveImageModel}
          values={options.imageParams}
          hasInputImage={hasInputImage}
          openMenu={openMenu}
          disabled={disabled}
          {...resolutionGateProps('image', effectiveImageModel)}
          onOpenMenuChange={next => setOpenMenu(next)}
          onChange={(nextParams, field) => onChange({ imageParams: nextParams }, field ? [`imageParams.${field}`] : [])}
        />

        {renderReferenceImagePill()}
      </div>
    );
  }

  if (modeId === 'website') {
    const hasUrl = Boolean(options.webReferenceUrl.trim());
    return (
      <div className="om-sa-composer-top-bar" role="group" aria-label={t('Website references')}>
        <Popover
          open={openMenu === 'import'}
          onOpenChange={next => setOpenMenu(next ? 'import' : null)}
          side="top"
          align="start"
          aria-label={t('Import from URL or Brand Kit')}
          className="om-sa-mode-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active={hasUrl || openMenu === 'import' || undefined}
              disabled={disabled}
            >
              <RiGlobalLine size={13} />
              <span className="om-sa-composer-top-pill-label">
                {hasUrl ? options.webReferenceUrl.replace(/^https?:\/\//, '').slice(0, 26) : t('Import from…')}
              </span>
              <RiArrowDownSLine size={14} />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-field">
              <span className="om-sa-popover-label">{t('Reference website URL')}</span>
              <div className="om-sa-mode-url-row">
                <Input
                  type="url"
                  aria-label={t('Reference website URL')}
                  className="h-auto min-w-0 flex-1 overflow-visible rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
                  inputClassName="om-sa-mode-url-input px-0"
                  value={urlDraft}
                  placeholder="https://example.com"
                  onChange={event => setUrlDraft(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      onChange({ webReferenceUrl: urlDraft.trim() });
                      setOpenMenu(null);
                    }
                  }}
                />
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-popover-pill"
                  data-active
                  onClick={() => {
                    onChange({ webReferenceUrl: urlDraft.trim() });
                    setOpenMenu(null);
                  }}
                >
                  {t('Apply')}
                </Button>
                {hasUrl && (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-sa-popover-pill"
                    onClick={() => {
                      setUrlDraft('');
                      onChange({ webReferenceUrl: '' });
                      setOpenMenu(null);
                    }}
                  >
                    {t('Clear')}
                  </Button>
                )}
              </div>
            </div>
            <div className="om-sa-model-menu-foot">
              <Button
                variant="plain"
                type="button"
                className="om-sa-popover-link-row"
                onClick={() => {
                  setOpenMenu(null);
                  onOpenResourcePicker('brand-kit');
                }}
              >
                <RiPaletteLine size={15} />
                <span>{t('Attach Brand Kit')}</span>
                <RiArrowRightUpLine size={14} />
              </Button>
              <Button
                variant="plain"
                type="button"
                className="om-sa-popover-link-row"
                onClick={() => {
                  setOpenMenu(null);
                  onOpenResourcePicker('design-template');
                }}
              >
                <RiLayoutLine size={15} />
                <span>{t('Attach Design Template')}</span>
                <RiArrowRightUpLine size={14} />
              </Button>
            </div>
          </div>
        </Popover>
      </div>
    );
  }

  if (modeId === 'coding') {
    const trimmed = options.codingWorkdir.trim();
    const shortDir = trimmed ? (trimmed.split(/[\\/]/).filter(Boolean).pop() || trimmed) : '';
    return (
      <div className="om-sa-composer-top-bar" role="group" aria-label={t('Working directory')}>
        <Popover
          open={openMenu === 'coding-workdir'}
          onOpenChange={next => setOpenMenu(next ? 'coding-workdir' : null)}
          side="top"
          align="start"
          aria-label={t('Working directory')}
          className="om-sa-mode-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active={Boolean(trimmed) || openMenu === 'coding-workdir' || undefined}
              disabled={disabled}
            >
              <RiFolderLine size={13} />
              <span className="om-sa-composer-top-pill-label" title={trimmed || undefined}>
                {shortDir || t('Workspace folder')}
              </span>
              <RiArrowDownSLine size={14} />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-field">
              <span className="om-sa-popover-label">{t('Local project folder path')}</span>
              <div className="om-sa-mode-url-row">
                <Input
                  type="text"
                  aria-label={t('Local project folder path')}
                  className="h-auto min-w-0 flex-1 overflow-visible rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
                  inputClassName="om-sa-mode-url-input px-0"
                  value={workdirDraft}
                  placeholder="/path/to/repo"
                  onChange={event => setWorkdirDraft(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      onChange({ codingWorkdir: workdirDraft.trim() });
                      setOpenMenu(null);
                    }
                  }}
                />
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-popover-pill"
                  data-active
                  onClick={() => {
                    onChange({ codingWorkdir: workdirDraft.trim() });
                    setOpenMenu(null);
                  }}
                >
                  {t('Apply')}
                </Button>
                {trimmed && (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-sa-popover-pill"
                    onClick={() => {
                      setWorkdirDraft('');
                      onChange({ codingWorkdir: '' });
                      setOpenMenu(null);
                    }}
                  >
                    {t('Clear')}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Popover>
      </div>
    );
  }

  if (modeId === 'game') {
    const isGameFooter = gameSlot === 'footer', gameOrientation = effectiveGameOrientation(options);
    const displayedOrientation = gameOrientation ?? options.gameTemplate?.orientation ?? 'landscape';
    const isPortrait = displayedOrientation === 'portrait';
    const orientationLabel = t(isPortrait ? 'Portrait' : 'Landscape');
    const renderGameArtPicker = ({
      menuKey,
      fallbackIcon,
      label,
      clearLabel,
      selectedId,
      items,
      labels,
      covers,
      onSelect,
    }: {
      menuKey: 'game-genre' | 'game-style' | 'game-setting';
      fallbackIcon: (size: number) => ReactElement;
      label: string;
      clearLabel: string;
      selectedId: string | null;
      items: readonly string[];
      labels: Record<string, string>;
      covers: Record<string, string | null>;
      onSelect: (id: string | null) => void;
    }) => {
      const isWorldSetting = menuKey === 'game-setting';
      const selectedCover = selectedId ? covers[selectedId] : null;
      return (
        <Popover
          open={openMenu === menuKey}
          onOpenChange={next => setOpenMenu(next ? menuKey : null)}
          side="top"
          align="start"
          aria-label={label}
          className="om-sa-mode-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active={Boolean(selectedId) || openMenu === menuKey || undefined}
              data-open={openMenu === menuKey || undefined} data-ghost-trigger={isGameFooter ? '' : undefined}
              disabled={disabled}
            >
              <span key={selectedId ?? 'any'} className="om-sa-pill-swap">
                {selectedCover && !isGameFooter ? (
                  <img className="om-sa-game-pill-thumb" data-genre-figure={menuKey === 'game-genre' || undefined} src={selectedCover} alt="" decoding="async" />
                ) : fallbackIcon(13)}
                <span className="om-sa-composer-top-pill-label">
                  {selectedId ? t(labels[selectedId]) : label}
                </span>
              </span>
              <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-menu-head">
              <span className="om-sa-popover-label">{label}</span>
              {selectedId && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-popover-pill"
                  onClick={() => {
                    onSelect(null);
                    setOpenMenu(null);
                  }}
                >
                  {clearLabel}
                </Button>
              )}
            </div>
            <div className="om-sa-game-art-grid" data-layout={isWorldSetting ? 'list' : undefined} role="group" aria-label={label}>
              {items.map(id => {
                const activeItem = selectedId === id;
                const cover = covers[id];
                return (
                  <Button
                    key={id}
                    variant="plain"
                    type="button"
                    className="om-sa-game-art-option"
                    aria-pressed={activeItem}
                    data-active={activeItem || undefined}
                    onClick={() => {
                      onSelect(activeItem ? null : id);
                      setOpenMenu(null);
                    }}
                  >
                    {cover ? (
                      <img src={cover} data-genre-figure={menuKey === 'game-genre' || undefined} alt="" loading="lazy" decoding="async" />
                    ) : (
                      <span className="om-sa-game-art-fallback" aria-hidden="true">
                        {fallbackIcon(18)}
                      </span>
                    )}
                    <span>{t(labels[id])}</span>
                    {isWorldSetting && (
                      <span className="om-sa-game-choice-check" aria-hidden="true">
                        {activeItem && <RiCheckLine size={15} />}
                      </span>
                    )}
                  </Button>
                );
              })}
            </div>
          </div>
        </Popover>
      );
    };

    return (
      <div className={isGameFooter ? 'om-sa-game-footer-controls' : 'om-sa-composer-top-bar'} role="group" aria-label={t('Game studio options')}>
        {!isGameFooter && renderGameArtPicker({
          menuKey: 'game-genre',
          fallbackIcon: size => <RiStackLine size={size} />,
          label: t('Genre'),
          clearLabel: t('Any genre'),
          selectedId: options.gameGenre,
          items: gameGenres,
          labels: genreLabels,
          covers: genreFigures,
          onSelect: id => onChange({ gameGenre: id as GameGenre | null }),
        })}
        {renderGameArtPicker({
          menuKey: 'game-style',
          fallbackIcon: size => <RiBrushLine size={size} />,
          label: t('Art style'),
          clearLabel: t('Any style'),
          selectedId: options.gameStyle,
          items: gameStyles,
          labels: styleLabels,
          covers: styleCovers,
          onSelect: id => onChange({ gameStyle: id as GameStyle | null }),
        })}
        {renderGameArtPicker({
          menuKey: 'game-setting',
          fallbackIcon: size => <RiLandscapeLine size={size} />,
          label: t('Setting', undefined, 'game world'),
          clearLabel: t('Any setting', undefined, 'game world'),
          selectedId: options.gameSetting,
          items: gameSettings,
          labels: worldSettingLabels,
          covers: settingCovers,
          onSelect: id => onChange({ gameSetting: id as GameSetting | null }),
        })}
        <Popover
          open={openMenu === 'game-orientation'}
          onOpenChange={next => setOpenMenu(next ? 'game-orientation' : null)}
          side="top"
          align="start"
          aria-label={t('Screen layout')}
          className="om-sa-mode-popover om-sa-game-choice-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active={Boolean(gameOrientation) || openMenu === 'game-orientation' || undefined}
              data-open={openMenu === 'game-orientation' || undefined} data-ghost-trigger={isGameFooter ? '' : undefined}
              aria-description={t('Screen layout')}
              aria-haspopup="listbox"
              aria-expanded={openMenu === 'game-orientation'}
              disabled={disabled}
            >
              <span key={displayedOrientation} className="om-sa-pill-swap">
                <span className="om-sa-pill-ratio-icon" aria-hidden="true">
                  <span className="om-sa-ratio-glyph" data-ratio={isPortrait ? '9:16' : '16:9'} />
                </span>
                <span className="om-sa-composer-top-pill-label">{orientationLabel}</span>
              </span>
              <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-menu-head">
              <span className="om-sa-popover-label">{t('Screen layout')}</span>
              {options.gameOrientation && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-popover-pill"
                  onClick={() => {
                    onChange({ gameOrientation: null }, []);
                    setOpenMenu(null);
                  }}
                >
                  {t(isPlayableAd({ ...options, gameOrientation: null }) ? 'Reset' : 'Any screen layout')}
                </Button>
              )}
            </div>
            <div className="om-sa-game-choice-list" role="listbox" aria-label={t('Screen layout')}>
              {([
                {
                  id: 'landscape' as const,
                  label: 'Landscape',
                  ratio: '16:9',
                  description: 'Desktop & widescreen browser play',
                },
                {
                  id: 'portrait' as const,
                  label: 'Portrait',
                  ratio: '9:16',
                  description: 'Mobile & one-thumb vertical play',
                },
              ]).map(item => {
                const selected = gameOrientation === item.id;
                return (
                  <Button
                    key={item.id}
                    variant="plain"
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-active={selected || undefined}
                    className="om-sa-game-choice-row"
                    onClick={() => {
                      onChange({ gameOrientation: selected && !options.gamePlayableAd ? null : item.id });
                      setOpenMenu(null);
                    }}
                  >
                    <span className="om-sa-game-choice-visual" aria-hidden="true">
                      <span className="om-sa-ratio-glyph" data-ratio={item.ratio} />
                    </span>
                    <span className="om-sa-game-choice-copy">
                      <span className="om-sa-game-choice-title">
                        <strong>{t(item.label)}</strong>
                        <small>{item.ratio}</small>
                      </span>
                      <span>{t(item.description)}</span>
                    </span>
                    <span className="om-sa-game-choice-check" aria-hidden="true">
                      {selected && <RiCheckLine size={15} />}
                    </span>
                  </Button>
                );
              })}
            </div>
          </div>
        </Popover>
        {showPlayableAdSwitch && canChoosePlayableAd(options) && (
          <Tooltip
            label={t('Create an instantly playable portrait game with “Play again” and “Go to store” buttons added automatically.')}
            preview={<PlayableAdPreview />}
          >
            <label
              className="om-sa-composer-top-pill cursor-pointer"
              data-active={isPlayableAd(options) || undefined}
            >
              <span>{t('Playable ad', undefined, 'game mode')}</span>
              <Toggle
                label={t('Playable ad', undefined, 'game mode')}
                checked={isPlayableAd(options)}
                disabled={disabled}
                onCommit={enabled => onChange({ gamePlayableAd: enabled })}
              />
            </label>
          </Tooltip>
        )}
      </div>
    );
  }

  return null;
}

/**
 * Compact single-pill parameter control inside the composer's bottom toolbar.
 * Keeps the toolbar airy and strictly single-row alongside Mode pill and Agent selector.
 */
export function ModeComposerControls({
  active = true,
  modeId,
  options,
  disabled,
  onChange,
}: {
  active?: boolean;
  modeId: SuperAgentCreationModeId;
  options: ModeComposerOptions;
  disabled?: boolean;
  onChange: (patch: Partial<ModeComposerOptions>, explicitKeys?: readonly string[]) => void;
}) {
  const { t } = useI18n();
  const [openMenu, setOpenMenu] = useState<'params' | null>(null);

  useEffect(() => {
    if (!active) setOpenMenu(null);
  }, [active]);

  useEffect(() => {
    setOpenMenu(null);
  }, [modeId]);

  if (
    modeId === 'design'
    || modeId === 'research'
    || modeId === 'visualization'
    || modeId === 'image'
    || modeId === 'audio'
    || (modeId === 'media' && options.mediaSubMode === 'video')
    || (modeId === 'motion' && options.motionEngine === 'video-model')
  ) {
    return null;
  }

  const durationLabel = (duration: string) => t('{count}s', { count: Number.parseFloat(duration) });

  const renderMotionParamsPopover = () => {
    const durations = MOTION_DURATIONS.some(value => value === options.motionDuration)
      ? MOTION_DURATIONS : [...MOTION_DURATIONS, options.motionDuration];
    const frameRates = options.motionFps === '24fps'
      ? ['24fps', '25fps', '30fps', '60fps'] as const
      : ['25fps', '30fps', '60fps'] as const;
    const parameterLabel = modeId === 'motion'
      ? t('Parameter settings')
      : `${options.motionAspect} · ${durationLabel(options.motionDuration)} · ${options.motionFps}`;
    const renderChoices = <T extends string,>(
      label: string,
      choices: readonly T[],
      selected: T,
      select: (value: T) => void,
      format: (value: T) => string = value => value,
      ratios = false,
    ) => (
      <div className="om-sa-mode-field">
        <div className="om-sa-param-field-head">
          <span className="om-sa-popover-label">{label}</span>
        </div>
        <div className={`om-sa-popover-pills om-parameter-choices${ratios ? ' om-sa-ratio-pills' : ''}`}
          role="group" aria-label={label}>
          {choices.map(value => {
            const box = ratios ? ratioPreviewBox(value) : null;
            return (
              <Button key={value} variant="plain" type="button" className="om-sa-popover-pill"
                aria-pressed={selected === value} data-active={selected === value || undefined}
                onClick={() => select(value)}>
                {box && <span className="om-sa-ratio-mini" style={box} aria-hidden="true" />}
                <span>{format(value)}</span>
              </Button>
            );
          })}
        </div>
      </div>
    );
    return (
      <Popover
        open={openMenu === 'params'}
        onOpenChange={next => setOpenMenu(next ? 'params' : null)}
        side="top"
        align="start"
        aria-label={t('Motion graphics parameters')}
        className="om-sa-mode-popover om-sa-params-popover om-parameter-popover om-sa-motion-settings"
        trigger={
          <Button
            variant="plain"
            type="button"
            className="om-sa-mode-param-trigger"
            data-motion-params={modeId === 'motion' || undefined}
            data-active={openMenu === 'params' || undefined}
            disabled={disabled}
          >
            {modeId === 'motion'
              ? <RemixIcon name="equalizer-line" size={16} />
              : <RiMovieLine size={13} />}
            <span className="om-sa-mode-param-label">{parameterLabel}</span>
            {modeId !== 'motion' && <RiArrowDownSLine size={14} />}
          </Button>
        }
      >
        <div className="om-sa-mode-menu">
          <div className="om-sa-mode-menu-head">
            <span className="om-sa-popover-label">{t('Parameters')}</span>
          </div>
          {renderChoices(t('Aspect ratio'), ['16:9', '9:16', '1:1', '4:5'] as const, options.motionAspect,
            motionAspect => onChange({ motionAspect }), undefined, true)}
          {renderChoices(t('Duration'), durations, options.motionDuration,
            motionDuration => onChange({ motionDuration }), durationLabel)}
          {renderChoices(t('Frame rate'), frameRates, options.motionFps,
            motionFps => onChange({ motionFps }))}
        </div>
      </Popover>
    );
  };

  if (modeId === 'media' || modeId === 'motion') {
    return (
      <div className="om-sa-mode-controls" role="group" aria-label={t('Motion graphics options')}>
        {renderMotionParamsPopover()}
      </div>
    );
  }

  if (modeId === 'deck') {
    const slidesLabel = options.deckSlides === 'auto' ? t('Auto') : options.deckSlides;
    return (
      <div className="om-sa-mode-controls" role="group" aria-label={t('Slides & Docs options')}>
        <Popover
          open={openMenu === 'params'}
          onOpenChange={next => setOpenMenu(next ? 'params' : null)}
          side="top"
          align="start"
          aria-label={t('Deck format & length')}
          className="om-sa-mode-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-mode-param-trigger"
              data-active={openMenu === 'params' || undefined}
              disabled={disabled}
            >
              <RiSlideshowLine size={13} />
              <span className="om-sa-mode-param-label">{`${t(DECK_FORMAT_LABELS[options.deckFormat])} · ${slidesLabel}`}</span>
              <RiArrowDownSLine size={14} />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-field">
              <span className="om-sa-popover-label">{t('Output format')}</span>
              <div className="om-sa-popover-pills">
                {(['slides', 'document', 'report'] as const).map(fmt => (
                  <Button
                    key={fmt}
                    variant="plain"
                    type="button"
                    className="om-sa-popover-pill"
                    aria-pressed={options.deckFormat === fmt}
                    data-active={options.deckFormat === fmt || undefined}
                    onClick={() => onChange({ deckFormat: fmt })}
                  >
                    {t(DECK_FORMAT_LABELS[fmt])}
                  </Button>
                ))}
              </div>
            </div>
            <div className="om-sa-mode-field">
              <span className="om-sa-popover-label">{t('Length')}</span>
              <div className="om-sa-popover-pills">
                {(['5-7', '8-12', '12-16', 'auto'] as const).map(len => (
                  <Button
                    key={len}
                    variant="plain"
                    type="button"
                    className="om-sa-popover-pill"
                    aria-pressed={options.deckSlides === len}
                    data-active={options.deckSlides === len || undefined}
                    onClick={() => onChange({ deckSlides: len })}
                  >
                    {len === 'auto' ? t('Auto') : len}
                  </Button>
                ))}
              </div>
            </div>
            <div className="om-sa-mode-field">
              <span className="om-sa-popover-label">{t('Density')}</span>
              <div className="om-sa-popover-pills">
                {(['visual', 'balanced', 'detailed'] as const).map(density => (
                  <Button
                    key={density}
                    variant="plain"
                    type="button"
                    className="om-sa-popover-pill"
                    aria-pressed={options.deckDensity === density}
                    data-active={options.deckDensity === density || undefined}
                    onClick={() => onChange({ deckDensity: density })}
                  >
                    {t(DECK_DENSITY_LABELS[density])}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </Popover>
      </div>
    );
  }

  if (modeId === 'coding') {
    return (
      <div className="om-sa-mode-controls" role="group" aria-label={t('Coding focus')}>
        <Popover
          open={openMenu === 'params'}
          onOpenChange={next => setOpenMenu(next ? 'params' : null)}
          side="top"
          align="start"
          aria-label={t('Coding focus')}
          className="om-sa-mode-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-mode-param-trigger"
              data-active={openMenu === 'params' || undefined}
              disabled={disabled}
            >
              <RiCodeSSlashLine size={13} />
              <span className="om-sa-mode-param-label">{t(CODING_FOCUS_LABELS[options.codingFocus])}</span>
              <RiArrowDownSLine size={14} />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-field">
              <span className="om-sa-popover-label">{t('Coding focus')}</span>
              <div className="om-sa-popover-pills">
                {(['general', 'debug', 'refactor', 'test', 'review'] as const).map(focus => (
                  <Button
                    key={focus}
                    variant="plain"
                    type="button"
                    className="om-sa-popover-pill"
                    aria-pressed={options.codingFocus === focus}
                    data-active={options.codingFocus === focus || undefined}
                    onClick={() => {
                      onChange({ codingFocus: focus });
                      setOpenMenu(null);
                    }}
                  >
                    {t(CODING_FOCUS_LABELS[focus])}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </Popover>
      </div>
    );
  }

  if (modeId === 'website') {
    return (
      <div className="om-sa-mode-controls" role="group" aria-label={t('Website & App options')}>
        <Popover
          open={openMenu === 'params'}
          onOpenChange={next => setOpenMenu(next ? 'params' : null)}
          side="top"
          align="start"
          aria-label={t('Target viewport')}
          className="om-sa-mode-popover"
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-mode-param-trigger"
              data-active={openMenu === 'params' || undefined}
              disabled={disabled}
            >
              <RiLayoutLine size={13} />
              <span className="om-sa-mode-param-label">{t(WEB_TARGET_LABELS[options.webTarget])}</span>
              <RiArrowDownSLine size={14} />
            </Button>
          }
        >
          <div className="om-sa-mode-menu">
            <div className="om-sa-mode-field">
              <span className="om-sa-popover-label">{t('Target layout')}</span>
              <div className="om-sa-popover-pills">
                {(['responsive', 'mobile', 'dashboard'] as const).map(target => (
                  <Button
                    key={target}
                    variant="plain"
                    type="button"
                    className="om-sa-popover-pill"
                    aria-pressed={options.webTarget === target}
                    data-active={options.webTarget === target || undefined}
                    onClick={() => {
                      onChange({ webTarget: target });
                      setOpenMenu(null);
                    }}
                  >
                    {t(WEB_TARGET_LABELS[target])}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </Popover>
      </div>
    );
  }

  return null;
}
