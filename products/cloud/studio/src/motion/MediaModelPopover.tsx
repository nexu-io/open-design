import { Button } from 'open-design-ui/button';
import { RiAddLine, RiArrowDownSLine, RiArrowRightUpLine, RiMovieLine, RiSettings3Line, RiSparklingFill } from 'open-design-ui/icons';
import { useMemo, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import type { Modality, Model, ProviderState } from '../../../shared/gateway';
import { cn } from '../components/ui/cn';
import { Popover } from '../components/ui/Popover';
import { useI18n } from '../i18n/I18n';
import { ModelPickerRow, ModelPickerSearch, ModelPickerYearEndBar } from './ModelPickerMenu';
import { ModelAvatar } from './settingsPrimitives';
import './mediaModelPopover.css';

export interface ImageSettings {
  compact?: boolean;
  summary: readonly string[];
  panel: ReactNode;
  advancedCount?: number;
  anchor?: RefObject<HTMLElement | null>;
}

export interface ImageDockSettings extends ImageSettings {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Unified MediaModelPopover aligned 1:1 with ModelPickerMenu (A1 compact single-line style + search + Year-End bar). */
export function MediaModelPopover({
  open, onOpenChange, title, modality, list, providers: _providers, defaultRouteModel, selectedModel,
  parameterStyle, modelsActive = true, fallbackLabel = title, disabled, imageSettings, onSelect, onOpenModelSettings, modelTier, dock,
  showAuto = false, showYearEndBar = true, previewYearEndHover = false, side = 'top', align = 'start', trigger, triggerRole, triggerAriaLabel, studioId = 'model_picker',
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  title: string;
  modality: Modality;
  list: Model[];
  providers?: ProviderState[];
  defaultRouteModel?: Model;
  selectedModel?: Model;
  parameterStyle?: boolean;
  modelsActive?: boolean;
  fallbackLabel?: string;
  disabled?: boolean;
  imageSettings?: ImageSettings;
  onSelect: (id: string, model?: Model) => void;
  onOpenModelSettings?: () => void;
  showAuto?: boolean;
  showYearEndBar?: boolean;
  previewYearEndHover?: boolean;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  trigger?: ReactElement;
  triggerRole?: string;
  triggerAriaLabel?: string;
  studioId?: string;
  modelTier?: (model: Model) => { locked: boolean; badge: ReactNode };
  dock?: {
    label: (model: Model) => string;
    total: number;
    search?: ReactNode;
    filtering: boolean;
    badge?: ReactNode;
    description?: string;
    tier: (model: Model) => { locked: boolean; badge: ReactNode };
  };
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const advancedCount = imageSettings?.advancedCount ?? 0;
  const displayModel = selectedModel ?? defaultRouteModel;
  const modelLabel = (model: Model) => dock?.label(model) ?? model.label;
  const label = displayModel ? modelLabel(displayModel) : fallbackLabel;
  const settingsTitle = imageSettings ? t('Parameter settings') : undefined;
  const summary = imageSettings?.summary.join(' · ');
  const triggerLabel = [label, summary || (!dock && settingsTitle)].filter(Boolean).join(' · ');
  const compactParams = imageSettings?.compact && imageSettings.summary.length ? imageSettings.summary : undefined;
  const autoSelected = showAuto && modelsActive && !selectedModel;
  const activeModelId = showAuto ? selectedModel?.id : displayModel?.id;

  const query = search.trim().toLowerCase();
  const filteredList = useMemo(() => {
    if (dock?.search || !query) return list;
    return list.filter(model =>
      (dock?.label(model) ?? model.label).toLowerCase().includes(query)
      || model.modelId.toLowerCase().includes(query)
      || model.provider.toLowerCase().includes(query),
    );
  }, [list, query, dock]);
  const isFiltering = Boolean(dock?.filtering || query);
  const showAutoRow = showAuto && (!dock || (defaultRouteModel && !isFiltering));

  const defaultTrigger = (
    <Button
      variant="plain"
      type="button"
      className={cn('om-sa-composer-top-pill', dock && 'om-image-settings-trigger')}
      role={triggerRole}
      aria-description={dock ? [triggerLabel, dock.description].filter(Boolean).join(' · ') : undefined}
      aria-label={triggerAriaLabel ?? (dock ? t('Generation model') : imageSettings ? [settingsTitle, label, imageSettings.summary].filter(Boolean).join(' · ') : undefined)}
      data-active={!imageSettings || undefined}
      data-open={open || undefined}
      disabled={disabled}
    >
      {displayModel ? (
        <span className="om-sa-mode-param-avatar" aria-hidden="true">
          <ModelAvatar
            name={displayModel.label}
            modelId={displayModel.modelId}
            provider={{ id: displayModel.provider, custom: displayModel.source === 'custom' }}
            preferMark
          />
        </span>
      ) : modality === 'video' ? (
        <span className="om-sa-mode-param-avatar" aria-hidden="true">
          <RiMovieLine size={14} />
        </span>
      ) : (
        <RiAddLine size={13} />
      )}
      <span className="om-sa-composer-top-pill-label">{compactParams ? label : triggerLabel}</span>
      {compactParams && (
        <span className="om-home-media-params">
          {compactParams.map((param, index) => <span key={index}>{param}</span>)}
        </span>
      )}
      {dock?.badge}
      {imageSettings && advancedCount > 0 && (
        <span className="om-sa-param-badge">+{advancedCount}</span>
      )}
      <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
    </Button>
  );

  return (
    <Popover
      open={open}
      onOpenChange={next => {
        if (!next) setSearch('');
        onOpenChange(next);
      }}
      anchor={imageSettings?.anchor}
      collisionAvoidance={imageSettings?.compact
        ? { side: 'flip', align: 'shift', fallbackAxisSide: 'none' }
        : imageSettings?.anchor ? { side: 'none', align: 'shift' } : undefined}
      side={imageSettings?.compact ? 'bottom' : side}
      align={align}
      initialFocus={false}
      aria-label={settingsTitle ?? title}
      tooltip={settingsTitle}
      className={imageSettings
        ? cn('om-sa-mode-popover om-parameter-popover om-sa-creation-settings', imageSettings.compact && 'om-home-media-settings om-asset-parameters')
        : cn('om-sa-mode-popover om-sa-mode-model-popover om-sa-model-popover', parameterStyle && 'om-parameter-popover')}
      trigger={trigger ?? defaultTrigger}
    >
      <div className={imageSettings ? 'om-sa-mode-menu' : undefined}>
        <div className="om-sa-model-col">
          {imageSettings?.compact
            ? <div className="om-sa-mode-menu-head"><span className="om-sa-popover-label">{modality === 'image' ? t('Image model', undefined, 'home composer') : title}</span></div>
            : dock?.search ?? <ModelPickerSearch value={search} onChange={setSearch} />}

          <div className="om-sa-model-list om-sa-mode-model-list" role="listbox" aria-label={title}>
            {showAutoRow && (
              <ModelPickerRow
                avatar={<RiSparklingFill size={14} />}
                label={t('Auto (Recommended)')}
                active={autoSelected}
                mainClassName="om-sa-mode-model-row"
                title={defaultRouteModel ? t('Uses {model}', { model: modelLabel(defaultRouteModel) }) : undefined}
                onSelect={() => {
                  onSelect('auto', defaultRouteModel);
                  if (!imageSettings) onOpenChange(false);
                }}
              />
            )}

            {filteredList.map(model => {
              const tier = modelTier?.(model) ?? dock?.tier(model);
              const isLocked = Boolean(tier?.locked);
              const isSelected = modelsActive && activeModelId === model.id && !isLocked;
              return (
                <ModelPickerRow
                  key={model.id}
                  avatar={(
                    <ModelAvatar
                      name={model.label}
                      modelId={model.modelId}
                      provider={{ id: model.provider, custom: model.source === 'custom' }}
                      preferMark
                    />
                  )}
                  label={modelLabel(model)}
                  active={isSelected}
                  locked={isLocked}
                  trailing={tier?.badge}
                  mainClassName="om-sa-mode-model-row"
                  onSelect={() => {
                    onSelect(model.id, model);
                    if (!imageSettings || isLocked) onOpenChange(false);
                  }}
                />
              );
            })}

            {isFiltering && !filteredList.length && (
              <div className="om-sa-model-unavailable">
                <p className="om-muted">{t('No matching models')}</p>
              </div>
            )}
            {!isFiltering && list.length === 0 && (
              <div className="om-sa-model-unavailable">
                <p className="om-muted">{t(onOpenModelSettings ? 'No configured models yet. Connect a provider in Settings.' : 'No models available')}</p>
              </div>
            )}
          </div>
        </div>

        {showYearEndBar && (
          <ModelPickerYearEndBar
            open={open}
            surface="media"
            modality={modality}
            studioId={studioId}
            previewHover={previewYearEndHover}
            onClose={() => onOpenChange(false)}
          />
        )}

        {onOpenModelSettings && (
          <div className="om-sa-model-menu-foot">
            <Button
              variant="plain"
              type="button"
              className="om-sa-popover-link-row"
              onClick={() => {
                onOpenChange(false);
                onOpenModelSettings();
              }}
            >
              <RiSettings3Line size={15} />
              <span>{t('Manage providers')}</span>
              <RiArrowRightUpLine size={14} />
            </Button>
          </div>
        )}
      </div>
      {imageSettings?.panel}
    </Popover>
  );
}
