import { applyImageProfileDefaults, defaultProfileResolution } from './generationDefaults';
import { applyVideoDisplayedDefaults, isValidDraftOptionValue } from './videoSubmissionDefaults';
import { RatioGlyph } from './RatioGlyph';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { InputNumber } from 'open-design-ui/input-number';
import { Slider } from 'open-design-ui/slider';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { modelReferenceLimit, type Model } from '../../../shared/gateway';
import { compatibleImageResolutions, formatResolutionLabel, generationOptions, hasGenerationImage, type GenerationImageInput, resolveGenerationParameters, resolveSpeechVoice, usesInputImageRatio, validateGenerationOptions, videoAudioAlwaysOn, type GenerationOption } from '../../../shared/generation-options';
import type { ImageDockSettings } from './MediaModelPopover';
import { isResolutionParameterField, ModelPickerRow, ModelPickerTierTag, ModelPickerUpgradeBar, resolutionLockedTier } from './ModelPickerMenu';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { cn } from '../components/ui/cn';
import { FieldTrigger } from '../components/ui/FormField';
import { Popover } from '../components/ui/Popover';
import { Select } from '../components/ui/Select';
import { SelectArrow } from '../components/ui/SelectArrow';
import { LockedTierBadge } from './ResolutionLockBadge';
import { useI18n } from '../i18n/I18n';
import { newCampaignEntryId, useBlackFridayActive } from './campaignAttribution';
import { peekCachedGateway } from './gatewayCache';
import { YearEndExposure, interactionMethod, reportYearEndClick, reportYearEndClickV2, reportYearEndView, reportYearEndViewV2, yearEndExposureKey, yearEndFields } from './yearEndTracking';
import { RiAddLine, RiArrowDownSLine, RiArrowRightSLine, RiCheckLine, RiEqualizerLine, RiLockLine, RiRefreshLine, RiRulerLine, RiStackLine, RiTimeLine, RiVolumeMuteLine, RiVolumeUpLine } from 'open-design-ui/icons';

export type ParameterDraft = { values: Record<string, unknown>; advanced: string };
export const emptyParameters: ParameterDraft = { values: {}, advanced: '{}' };

export const durationUnitsPerSecond = (field: GenerationOption) => field.key === 'music_length_ms' ? 1000 : 1;

export function durationTicks(min: number, max: number): number[] {
  if (max <= min) return [min];
  const step = max - min > 30 ? 10 : 5;
  const ticks = [min];
  for (let t = Math.ceil((min + 1) / step) * step; t < max; t += step) {
    if (t - min >= 3 && max - t >= 5) ticks.push(t);
  }
  ticks.push(max);
  if (ticks.length > 5 && step === 5) ticks.splice(ticks.length - 2, 1);
  return ticks;
}

/** Map shot preferences to choices the current provider actually publishes. */
export function shotParameters(model: Model, preferences?: { aspect?: string; duration?: number }): ParameterDraft {
  if (!preferences) return emptyParameters;
  const values: Record<string, unknown> = {};
  for (const field of model.generationOptions?.fields ?? []) {
    const value = field.presentation === 'ratio' ? preferences.aspect : field.key === 'duration' ? preferences.duration : undefined;
    if (value === undefined) continue;
    if (field.kind === 'choice' && field.choices?.some(choice => choice.value === value && !choice.requires)) {
      values[field.key] = value;
    } else if (field.kind === 'number' && typeof value === 'number' && Number.isFinite(value)
      && (field.step !== 1 || Number.isInteger(value))
      && (field.min === undefined || value >= field.min)
      && (field.max === undefined || value <= field.max)) {
      values[field.key] = value;
    }
  }
  return { values, advanced: '{}' };
}
/** Prune structured quick-control overrides that are no longer valid for the active model schema. */
export function sanitizeParameterDraft(draft: ParameterDraft, model: Model, hasInputImage = false): ParameterDraft {
  const entries = Object.entries(draft.values);
  if (!entries.length) return draft;
  const fields = ((hasInputImage ? generationOptions(model, true) : undefined) ?? model.generationOptions ?? generationOptions(model, false))?.fields ?? [];
  const fieldByKey = new Map(fields.map(field => [field.key, field]));
  const aspectField = fieldByKey.get('aspect_ratio');
  const activeRatio = draft.values.aspect_ratio ?? model.defaults?.aspect_ratio ?? aspectField?.default;
  const allowedResolutions = compatibleImageResolutions(model, activeRatio, hasInputImage);
  let changed = false;
  const nextValues: Record<string, unknown> = {};
  for (const [key, val] of entries) {
    const field = fieldByKey.get(key);
    if (!field) { changed = true; continue; }
    if (isValidDraftOptionValue(model, field, val, allowedResolutions)) nextValues[key] = val;
    else changed = true;
  }
  return changed ? { ...draft, values: nextValues } : draft;
}
/** Restore persisted generation parameters into structured quick-control values instead of raw JSON. */
export function parameterDraftFromParams(
  params: Record<string, unknown>,
  model: Model,
  hasInputImage = false,
): ParameterDraft {
  const activeFields = ((hasInputImage ? generationOptions(model, true) : undefined) ?? model.generationOptions ?? generationOptions(model, false))?.fields ?? [];
  const baseFields = (model.generationOptions ?? generationOptions(model, false))?.fields ?? [];
  const structuredKeys = new Set([...activeFields, ...baseFields].map(field => field.key));
  const values: Record<string, unknown> = {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (key === 'output' && value && typeof value === 'object' && !Array.isArray(value)
      && (structuredKeys.has('aspect_ratio') || structuredKeys.has('resolution'))) {
      const restOutput: Record<string, unknown> = {};
      for (const [subKey, subValue] of Object.entries(value as Record<string, unknown>)) {
        if (subValue === undefined) continue;
        if ((subKey === 'aspect_ratio' || subKey === 'resolution') && structuredKeys.has(subKey)) {
          values[subKey] = subValue;
        } else {
          restOutput[subKey] = subValue;
        }
      }
      if (Object.keys(restOutput).length) extra.output = restOutput;
      continue;
    }
    if (structuredKeys.has(key)) values[key] = value;
    else extra[key] = value;
  }
  // Never hide uneditable `extra` keys in `advanced` on structured or OpenDesign models where raw JSON is removed.
  const keepSchemalessExtra = structuredKeys.size === 0 && model.provider !== 'account' && model.provider !== 'opendesign';
  const advanced = keepSchemalessExtra && Object.keys(extra).length ? JSON.stringify(extra, null, 2) : '{}';
  return sanitizeParameterDraft({ values, advanced }, model, hasInputImage);
}
export function requestParameters(draft: ParameterDraft, model?: Model, input: GenerationImageInput = false, defaultValues?: Record<string, unknown>): Record<string, unknown> {
  const extra = JSON.parse(draft.advanced);
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) throw new Error('Model parameters must be a JSON object');
  const values = { ...draft.values };
  // Retain the inactive text-to-video choice in the editor, but keep explicit JSON instructions for validation.
  if (model && parameterInputImageRatio(model, draft, input)) delete values.ratio;
  // Quick controls override advanced JSON, which in turn overrides Studio-level fallback defaults.
  const parameters = { ...defaultValues, ...extra, ...values };
  if (!model) return parameters;
  applyImageProfileDefaults(model, parameters, hasGenerationImage(input));
  const resolved = resolveGenerationParameters(model, parameters, input);
  applyVideoDisplayedDefaults(model, parameters, resolved, input);
  if (resolved.music_length_ms !== undefined && model.modality === 'audio') validateGenerationOptions(model, resolved);
  if (model.modality === 'image' && (parameters.aspect_ratio !== undefined || parameters.resolution !== undefined)
    && resolved.aspect_ratio !== undefined && resolved.resolution !== undefined) {
    return { ...parameters, aspect_ratio: resolved.aspect_ratio, resolution: resolved.resolution };
  }
  return parameters;
}
export function parameterInputImageRatio(model: Model, draft: ParameterDraft, input: GenerationImageInput): boolean {
  let parameters = draft.values;
  try { parameters = requestParameters(draft); } catch { /* Keep the reference constraint visible while JSON is being edited. */ }
  return modelReferenceLimit(model) > 0 && usesInputImageRatio(model, input, parameters);
}

export function DurationControl({
  field,
  currentValue,
  inputId,
  inlineLabel,
  showInput = true,
  boxed = false,
  onCommit,
}: {
  field: GenerationOption;
  currentValue: number | undefined;
  inputId?: string;
  inlineLabel?: ReactNode;
  showInput?: boolean;
  boxed?: boolean;
  onCommit: (next: number | undefined) => void;
}) {
  const { t, locale } = useI18n();
  const generatedId = useId();
  const [preview, setPreview] = useState<number | null>(null);
  const seconds = new Intl.NumberFormat(locale ?? 'en', { style: 'unit', unit: 'second', unitDisplay: 'narrow' });

  if (field.kind === 'choice') {
    return (
      <div className="om-option-pills om-parameter-choices" role="group" aria-label={t(field.label)}>
        {field.choices?.map(option => (
          <Button
            variant="plain"
            key={String(option.value)}
            className="om-option-pill"
            aria-pressed={currentValue === option.value}
            onClick={() => onCommit(Number(option.value))}
          >
            {typeof option.value === 'number' && option.value > 0 ? seconds.format(option.value) : t(option.value === -1 ? 'Auto' : option.label)}
          </Button>
        ))}
      </div>
    );
  }

  const min = field.min ?? 1;
  const max = field.max ?? 30;
  const step = field.step ?? 1;
  const displayValue = preview ?? currentValue;
  const sliderValue = displayValue ?? (typeof field.default === 'number' ? field.default : min);
  const ticks = durationTicks(min, max);

  return (
    <div className="om-duration-control">
      <div className="om-creation-row om-duration-header">
        {inlineLabel ?? <span className="om-duration-readout">{displayValue !== undefined ? seconds.format(displayValue) : t('Auto')}</span>}
        {showInput && <InputNumber
          size="small"
          controls={false}
          className="om-duration-input"
          id={inputId ?? generatedId}
          aria-label={t(field.label)}
          min={min}
          max={max}
          step={step}
          placeholder={t('Auto')}
          value={typeof displayValue === 'number' && Number.isFinite(displayValue) ? displayValue : null}
          onValueChange={next => {
            setPreview(null);
            onCommit(next === null ? undefined : next);
          }}
        />}
      </div>
      <div className="om-duration-track">
        <Slider
          label={t(field.label)}
          min={min}
          max={max}
          step={step}
          value={sliderValue}
          onPreview={setPreview}
          onCommit={next => {
            setPreview(null);
            onCommit(next);
          }}
        />
      </div>
      <div className="om-duration-ticks">
        {ticks.map(tick => (
          <Button
            variant="plain"
            key={tick}
            className="om-duration-tick"
            data-active={displayValue === tick || undefined}
            style={{ left: max > min ? `${((tick - min) / (max - min)) * 100}%` : '0%' }}
            onClick={() => {
              setPreview(null);
              onCommit(tick);
            }}
          >
            <span className="om-duration-tick-dot" aria-hidden="true" />
            <span>{tick}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}

/** Pixel-aligned aspect-ratio glyph inside a uniform square box. */
/** `hidden` fields are set by the feature itself, so they are not offered as choices. */
export function GenerationParameters({ modelLocked, isLockedParameter, onLockedParameterClick, model, draft, defaultValues, references, hasInputImage = Boolean(references?.length), hidden = [], appearance = 'standard', layout = 'default', popupClassName, batchCount, onBatchCountChange, isLockedResolution, onLockedResolutionClick, renderImagePicker, suppressCampaign = false, onChange }: {
  model: Model; draft: ParameterDraft; defaultValues?: Record<string, unknown>; references?: readonly { role?: string }[]; hasInputImage?: boolean; hidden?: readonly string[];
  appearance?: 'standard' | 'boxed'; layout?: 'default' | 'video-strip' | 'image-dock'; popupClassName?: string;
  batchCount?: number;
  onBatchCountChange?: (next: number) => void;
  modelLocked?: boolean;
  isLockedParameter?: (field: string, value: string) => boolean;
  onLockedParameterClick?: () => void;
  isLockedResolution?: (value: string) => boolean;
  onLockedResolutionClick?: (value: string, label: string, entryId?: string) => void;
  renderImagePicker?: (settings: ImageDockSettings) => ReactNode;
  suppressCampaign?: boolean;
  onChange: (draft: ParameterDraft) => void;
}) {
  const { t } = useI18n();
  const customVoiceIdEnabled = useCloudFeatureEnabled('customVoiceId');
  const campaign = useBlackFridayActive() && !suppressCampaign;
  // Touchpoint 08 entry: shared by the hint's exposure, its click and the resolution gate it opens (which reports the outcome).
  const [resolutionHintEntryId, setResolutionHintEntryId] = useState(newCampaignEntryId);
  const settingsLabelId = useId();
  const settingsSummaryId = useId();
  const [openPopover, setOpenPopover] = useState<string | null>(null);
  const popoverOpenChange = (key: string) => (next: boolean) => {
    setOpenPopover(current => (next ? key : current === key ? null : current));
  };
  const boxed = appearance === 'boxed';
  const isVideoStrip = layout === 'video-strip';
  const isImageDock = layout === 'image-dock';
  const combined = isImageDock && Boolean(renderImagePicker);
  const pillGroupClass = combined ? 'om-sa-popover-pills om-parameter-choices' : 'om-option-pills om-parameter-choices';
  const pillClass = combined ? 'om-sa-popover-pill' : 'om-option-pill';
  let extra: Record<string, unknown> = {};
  try { extra = requestParameters({ ...draft, values: {} }); } catch { /* Submission reports invalid saved parameters. */ }
  const inputImageRatio = parameterInputImageRatio(model, draft, references ?? hasInputImage);
  const activeOptions = (model.modality === 'image' && hasInputImage ? generationOptions(model, true) : undefined)
    ?? model.generationOptions
    ?? generationOptions(model, false);
  const fields = (activeOptions?.fields ?? []).filter(field => (!inputImageRatio || field.key !== 'ratio') && !hidden.includes(field.key));
  const aspectField = fields.find(field => field.key === 'aspect_ratio');
  const activeAspectRatio = draft.values.aspect_ratio ?? extra.aspect_ratio ?? model.defaults?.aspect_ratio ?? aspectField?.default;
  const allowedResolutions = compatibleImageResolutions(model, activeAspectRatio, hasInputImage);
  const effectiveDefault = (field: GenerationOption) => {
    const preferred = defaultValues?.[field.key] ?? model.defaults?.[field.key] ?? field.default;
    if (field.key === 'resolution' && allowedResolutions) {
      if (!allowedResolutions.length) return undefined;
      return defaultProfileResolution(allowedResolutions, preferred);
    }
    return preferred;
  };
  const value = (field: GenerationOption) => {
    const raw = draft.values[field.key] ?? extra[field.key] ?? effectiveDefault(field);
    if (field.key === 'voice' && field.kind === 'choice') {
      return resolveSpeechVoice(model, raw, customVoiceIdEnabled);
    }
    return raw;
  };
  const planLocked = (field: GenerationOption, value: unknown) =>
    modelLocked || (typeof value === 'string' && isLockedParameter?.(field.key, value));
  const lockedChoice = (field: GenerationOption, value: unknown) => planLocked(field, value)
    || (isResolutionParameterField(field) && typeof value === 'string' && isLockedResolution?.(value));
  const choicesFor = (field: GenerationOption) => {
    const choices = field.choices ?? [];
    if (field.key !== 'resolution' || !allowedResolutions) return choices;
    const current = value(field);
    return choices.filter(c => allowedResolutions.includes(String(c.value)) || c.value === current);
  };
  const label = (field: GenerationOption) => {
    const v = value(field), option = field.choices?.find(c => c.value === v);
    if (v === undefined) return t('Auto');
    if (typeof v === 'object') return t('Custom');
    if (typeof v === 'boolean') return t(v ? 'On' : 'Off');
    if ((field.key === 'duration' || field.key === 'music_length_ms') && typeof v === 'number' && v > 0) return `${v / durationUnitsPerSecond(field)}s`;
    const rawLabel = option?.label ?? String(v);
    return t(isResolutionParameterField(field) ? formatResolutionLabel(rawLabel) : rawLabel);
  };
  const reset = () => {
    if (modelLocked) return onLockedParameterClick?.();
    onChange(emptyParameters);
  };
  const set = (field: GenerationOption, value: unknown, closePopover = false) => {
    if (planLocked(field, value)) {
      setOpenPopover(null);
      onLockedParameterClick?.();
      return;
    }
    if (isResolutionParameterField(field) && typeof value === 'string' && isLockedResolution?.(value)) {
      const option = field.choices?.find(c => c.value === value);
      setOpenPopover(null);
      onLockedResolutionClick?.(value, formatResolutionLabel(option?.label ?? value));
      return;
    }
    const values = { ...draft.values };
    if (value === undefined) delete values[field.key]; else values[field.key] = value;
    Object.assign(values, field.choices?.find(c => c.value === value)?.requires);
    if (field.key === 'aspect_ratio') {
      const nextAllowed = compatibleImageResolutions(model, value ?? extra.aspect_ratio ?? model.defaults?.aspect_ratio ?? aspectField?.default, hasInputImage);
      if (nextAllowed && typeof values.resolution === 'string' && !nextAllowed.includes(values.resolution)) delete values.resolution;
    }
    if (closePopover) setOpenPopover(null);
    onChange({ ...draft, values });
  };
  const summaryLabel = (field: GenerationOption) => {
    const text = label(field);
    if (/\d/.test(text) || field.key === 'aspect_ratio' || field.key === 'ratio' || field.key === 'resolution' || field.key === 'size' || field.key === 'duration') {
      return text;
    }
    return `${t(field.label)} ${text}`;
  };
  const summary = [...(inputImageRatio ? [t('Follows first frame')] : []), ...fields.filter(f => f.kind !== 'text' && f.key !== 'seed' && f.presentation !== 'count' && value(f) !== undefined).map(summaryLabel)].slice(0, 3).join(' · ');
  const constraints = Object.assign({}, ...fields.map(f => f.choices?.find(c => c.value === value(f))?.requires)) as Record<string, string | number>;
  const count = fields.find(f => f.presentation === 'count');
  const isVideo = model.modality === 'video';
  const durationField = isVideo ? fields.find(f => f.key === 'duration') : undefined;
  const resolutionField = isVideo ? fields.find(f => f.key === 'resolution') : undefined;
  const ratioField = isVideo ? fields.find(f => f.key === 'ratio') : undefined;
  const audioField = isVideo ? fields.find(f => f.key === 'generate_audio' && f.kind === 'boolean') : undefined;
  const alwaysOnAudio = isVideo && !audioField && videoAudioAlwaysOn(model);
  const hasQuickCards = Boolean(durationField || resolutionField || ratioField || audioField || alwaysOnAudio);
  const quickCardKeys = new Set(['duration', 'resolution', 'ratio', 'generate_audio']);
  const remainingFields = fields.filter(f => !quickCardKeys.has(f.key));

  // Image dock field extraction (honors exact model schema; never invents unsupported params).
  const dockRatioField = isImageDock ? fields.find(f => f.presentation === 'ratio' || f.key === 'aspect_ratio' || f.key === 'ratio') : undefined;
  const dockResolutionField = isImageDock ? fields.find(f => f.key === 'resolution' || f.key === 'size') : undefined;
  const dockQualityField = isImageDock ? fields.find(f => f.key === 'quality') : undefined;
  const dockBackgroundField = isImageDock ? fields.find(f => f.key === 'background') : undefined;
  const dockLockedTransparent = isImageDock && !dockBackgroundField && hidden.includes('background');
  const dockHandledKeys = new Set([dockRatioField?.key, dockResolutionField?.key, dockQualityField?.key, dockBackgroundField?.key, count?.key].filter(Boolean));
  const dockExtraFields = isImageDock ? fields.filter(f => !dockHandledKeys.has(f.key)) : [];
  const compactSummary = hasQuickCards && remainingFields.length === 0 && !inputImageRatio;
  const popoverFields = isVideoStrip ? fields.filter(field => field !== count && field !== audioField) : isImageDock ? dockExtraFields : compactSummary ? [] : fields;
  const showSettingsPopover = isImageDock
    ? dockExtraFields.length > 0 || activeOptions?.delivery === 'prompt'
    : popoverFields.length > 0 || inputImageRatio || activeOptions?.delivery === 'prompt';
  const popoverMounted = openPopover === null
    || (openPopover === 'settings' && showSettingsPopover)
    || (openPopover === 'quick:duration' && Boolean(durationField))
    || (openPopover === 'quick:resolution' && Boolean(resolutionField))
    || (openPopover === 'quick:ratio' && Boolean(ratioField))
    || (openPopover === 'image-settings' && isImageDock)
    || (openPopover === 'count' && Boolean(count));
  useEffect(() => {
    if (!popoverMounted) setOpenPopover(null);
  }, [popoverMounted]);

  const renderRatioTiles = (field: GenerationOption, closeOnPick = false) => (
    <div className={combined ? 'om-sa-popover-pills om-sa-ratio-pills om-parameter-choices' : 'om-generation-ratios om-parameter-choices'} role="group" aria-label={t(field.label)}>
      {field.choices?.map(option => {
        const locked = lockedChoice(field, option.value);
        const match = option.label.match(/(\d+):(\d+)/);
        return (
          <Button
            variant="plain"
            key={String(option.value)}
            className={combined ? 'om-sa-popover-pill' : 'om-option-tile'}
            disabled={constraints[field.key] !== undefined && constraints[field.key] !== option.value}
            aria-pressed={!locked && value(field) === option.value}
            data-locked={locked || undefined}
            onClick={() => set(field, option.value, closeOnPick)}
          >
            {locked ? <RiLockLine size={13} /> : match ? <RatioGlyph label={option.label} size={combined ? 14 : 18} /> : <RiRulerLine size={18} />}
            <span>{t(option.label)}</span>
          </Button>
        );
      })}
    </div>
  );

  const renderLockedResolutionHint = (field: GenerationOption, options: ReadonlyArray<{ value: string | number | boolean; label: string }>) => {
    if (!campaign || !isResolutionParameterField(field) || !onLockedResolutionClick) return null;
    const lockedResolutions = options.filter(option => typeof option.value === 'string' && Boolean(isLockedResolution?.(option.value)));
    const firstLocked = lockedResolutions[0];
    if (!firstLocked || typeof firstLocked.value !== 'string') return null;
    const lockedLabels = [...new Set(lockedResolutions.map(option => formatResolutionLabel(option.label)))];
    // Touchpoint 08: the hint opens the resolution gate (touchpoint 11), which reports its own view and Pricing click.
    const yearEnd = yearEndFields('ye_08', { campaign, targetTier: 'pro', fallbackPlan: peekCachedGateway()?.status.providers.find(provider => provider.id === 'account')?.plan });
    const modality = model.modality === 'image' || model.modality === 'video' || model.modality === 'audio' ? { modality: model.modality } : {};
    return (
      <ModelPickerUpgradeBar
        className="om-sa-resolution-yearend-wrap"
        buttonClassName="om-resolution-yearend-hint"
        copy={t('Year-End 60% off · Unlock {resolutions}', { resolutions: lockedLabels.join(' / ') })}
        exposure={openPopover !== null ? (
          <YearEndExposure exposureKey={yearEndExposureKey(yearEnd, `resolution_hint|${resolutionHintEntryId}`)} report={() => {
            reportYearEndView('creative_studio', 'generation_params', 'upgrade', { ...yearEnd, hook_id: 'studio_res_gate', entry_id: resolutionHintEntryId, ...modality });
            reportYearEndViewV2('resolution_hint', 'studio', resolutionHintEntryId);
          }} />
        ) : undefined}
        onClick={event => {
          reportYearEndClick('creative_studio', 'generation_params', 'open_upgrade', { ...yearEnd, hook_id: 'studio_res_gate', entry_id: resolutionHintEntryId, interaction_method: interactionMethod(event), ...modality });
          reportYearEndClickV2('resolution_hint', 'studio', resolutionHintEntryId);
          setOpenPopover(null);
          onLockedResolutionClick(String(firstLocked.value), formatResolutionLabel(firstLocked.label), resolutionHintEntryId);
          window.setTimeout(() => setResolutionHintEntryId(newCampaignEntryId()), 0);
        }}
      />
    );
  };

  const renderResolutionList = (field: GenerationOption, options: ReadonlyArray<{ value: string | number | boolean; label: string }>, closeOnPick = false) => {
    const current = value(field);
    return (
      <>
        <div className="om-sa-model-list om-sa-resolution-list om-parameter-choices" role="listbox" aria-label={t(field.label)}>
          {options.map(option => {
            const locked = lockedChoice(field, option.value);
            const active = !locked && current === option.value;
            const displayLabel = t(formatResolutionLabel(option.label));
            const lockedTier = locked ? resolutionLockedTier(String(option.value)) : null;
            return (
              <ModelPickerRow
                key={String(option.value)}
                active={active}
                selected={active}
                locked={locked}
                disabled={constraints[field.key] !== undefined && constraints[field.key] !== option.value}
                label={displayLabel}
                trailing={lockedTier ? (
                  <ModelPickerTierTag
                    tone="locked"
                    tier={lockedTier.tier}
                    label={lockedTier.label}
                    className="om-picker-lock-badge"
                  />
                ) : undefined}
                onSelect={() => set(field, option.value, closeOnPick)}
              />
            );
          })}
        </div>
        {renderLockedResolutionHint(field, options)}
      </>
    );
  };

  const renderChoicePills = (field: GenerationOption, closeOnPick = false) => {
    const options = choicesFor(field);
    if (isResolutionParameterField(field) && !combined) return renderResolutionList(field, options, closeOnPick);
    return (
      <>
        <div className={pillGroupClass} role="group" aria-label={t(field.label)}>
          {field.key === 'background' && !options.some(option => option.value === 'auto') && (
            <Button variant="plain" className={pillClass} data-locked={modelLocked || undefined} aria-pressed={!modelLocked && value(field) === undefined}
              onClick={() => set(field, undefined)}>{t(combined ? 'Smart' : 'Auto')}{modelLocked && <RiLockLine size={12} />}</Button>
          )}
          {options.map(option => {
            const locked = lockedChoice(field, option.value);
            return (
              <Button
                variant="plain"
                key={String(option.value)}
                className={pillClass}
                disabled={constraints[field.key] !== undefined && constraints[field.key] !== option.value}
                aria-pressed={!locked && value(field) === option.value}
                data-locked={locked || undefined}
                onClick={() => set(field, option.value, closeOnPick)}
              >
                {t(combined && field.key === 'background' && option.value === 'auto' ? 'Smart' : isResolutionParameterField(field) ? formatResolutionLabel(option.label) : option.label)}
                {locked && <LockedTierBadge fieldKey={field.key} value={option.value} iconSize={11} />}
              </Button>
            );
          })}
        </div>
        {renderLockedResolutionHint(field, options)}
      </>
    );
  };

  const selectValue = (field: GenerationOption) => {
    const current = value(field);
    return current === undefined || typeof current === 'object' ? '__auto' : String(current);
  };
  const fieldSelect = (field: GenerationOption) => {
    const choices = choicesFor(field);
    const current = selectValue(field);
    const hasDefault = (model.defaults?.[field.key] ?? effectiveDefault(field)) !== undefined;
    const autoOption = !hasDefault || current === '__auto' ? [{ value: '__auto', label: t('Model default') }] : [];
    return (
      <>
        <Select appearance={appearance} label={t(field.label)} value={current} popupClassName={popupClassName} onCommit={next => set(field, choices.find(choice => String(choice.value) === next)?.value)}
          options={[...autoOption, ...choices.map(choice => {
            const baseLabel = t(field.key === 'resolution' ? formatResolutionLabel(choice.label) : choice.label);
            const locked = lockedChoice(field, choice.value);
            return {
              value: String(choice.value),
              label: locked ? `${baseLabel} · ${planLocked(field, choice.value) ? t('View plans') : 'Pro'}` : baseLabel,
              allowReselect: locked || undefined,
              disabled: constraints[field.key] !== undefined && constraints[field.key] !== choice.value,
            };
          })]} />
        {renderLockedResolutionHint(field, choices)}
      </>
    );
  };
  const quickPicker = (field: GenerationOption, title: string, popupClass: string, content: ReactNode) => {
    const name = t(title);
    const popoverKey = `quick:${field.key}`;
    const trigger = boxed
      ? <FieldTrigger className="om-picker-trigger" aria-label={name}>
        <span className="om-picker-trigger-label">{label(field)}</span><SelectArrow />
      </FieldTrigger>
      : <Button variant="plain" className="om-param-card" aria-label={name}>
        <span className="om-param-card-copy">
          <span className="om-param-card-label">{name}</span>
          <span className="om-param-card-value">{label(field)}</span>
        </span>
        <RiArrowRightSLine size={15} />
      </Button>;
    const picker = <Popover side="right" align="start" aria-label={name} className={cn(popupClass, popupClassName)}
      open={openPopover === popoverKey} onOpenChange={popoverOpenChange(popoverKey)} trigger={trigger}>
      <div className="om-creation-row">
        <strong>{name}</strong>
        {Object.hasOwn(draft.values, field.key) && <Button variant="plain" className="om-nav-item" onClick={() => set(field, undefined)}>{t('Reset')}</Button>}
      </div>
      {content}
    </Popover>;
    return boxed ? <div className="om-label"><span className="om-eyebrow">{name}</span>{picker}</div> : picker;
  };
  const settingsLabel = t('Generation settings');
  const renderNumberField = (field: GenerationOption) => {
    const unit = durationUnitsPerSecond(field);
    const current = value(field);
    const min = field.min === undefined ? undefined : field.min / unit;
    const max = field.max === undefined ? undefined : field.max / unit;
    const step = field.step === undefined ? undefined : field.step / unit;
    return <div className="om-generation-number">
      <InputNumber
        size="default"
        controls={false}
        id={`generation-${field.key}`}
        aria-label={t(field.label)}
        min={min}
        max={max}
        step={step}
        precision={step === undefined ? 4 : undefined}
        placeholder={t('Auto')}
        value={typeof current === 'number' && Number.isFinite(current) ? current / unit : null}
        onValueChange={next => set(field, next === null ? undefined : next * unit)}
      />
      {min !== undefined && max !== undefined && <Slider label={t(field.label)} min={min} max={max} step={step}
        value={typeof current === 'number' ? current / unit : min} onCommit={next => set(field, next * unit)} />}
    </div>;
  };
  const settingsSummary = compactSummary ? t('Advanced parameters') : summary || (boxed ? t('Model parameters') : settingsLabel);
  const settingsTrigger = isVideoStrip
    ? <Button variant="plain" className="om-video-param-strip" aria-label={settingsLabel} aria-describedby={settingsSummaryId}>
        <span id={settingsSummaryId} className="om-video-param-values">
          {durationField && <span><RiTimeLine size={13} />{label(durationField)}</span>}
          {ratioField && <span><RatioGlyph label={label(ratioField)} size={13} />{label(ratioField)}</span>}
          {inputImageRatio && <span>{t('Follows first frame')}</span>}
          {resolutionField && <span>{label(resolutionField)}</span>}
          {!durationField && !ratioField && !inputImageRatio && !resolutionField && <span>{settingsLabel}</span>}
        </span>
      </Button>
    : boxed ? <FieldTrigger className="om-picker-trigger om-generation-summary"
        aria-labelledby={settingsLabelId} aria-describedby={settingsSummaryId}>
        <RiEqualizerLine size={17} /><span id={settingsSummaryId}>{settingsSummary}</span><SelectArrow />
      </FieldTrigger> : <Button variant="plain" className="om-nav-item om-generation-summary">
        <RiEqualizerLine size={17} /><span>{settingsSummary}</span><RiArrowDownSLine size={15} />
      </Button>;

  const renderSettingsField = (field: GenerationOption) => {
    const inlineDuration = isVideoStrip && field.key === 'duration' && field.kind === 'number';
    const heading = <>
      <label className="om-label" htmlFor={`generation-${field.key}`}>{t(field.label)}{field.required ? ' *' : ''}</label>
      {Object.hasOwn(draft.values, field.key) && <Button variant="plain" className="om-nav-item"
        aria-label={t('Reset {name}', { name: t(field.label) })} onClick={() => set(field, undefined)}><RiRefreshLine size={14} /></Button>}
    </>;
    return <div className="om-generation-field" key={field.key}>
      {!inlineDuration && <div className="om-creation-row">{heading}</div>}
      {field.key === 'duration' && (field.kind === 'number' || (field.kind === 'choice' && (isVideoStrip || (field.choices?.length ?? 0) <= 6)))
        ? <DurationControl field={field} boxed={boxed} inlineLabel={inlineDuration ? heading : undefined}
            currentValue={typeof value(field) === 'number' ? value(field) as number : undefined}
            inputId={`generation-${field.key}`} onCommit={v => set(field, v)} />
        : <>
            {field.kind === 'choice' && ((field.presentation === 'ratio' || (isVideoStrip && field === ratioField)) ? renderRatioTiles(field) : isVideo && field.key === 'resolution' && (isVideoStrip || (field.choices?.length ?? 0) <= 4) ? renderChoicePills(field) : fieldSelect(field))}
            {field.kind === 'boolean' && <button className="om-switch" role="switch" aria-label={t(field.label)} aria-checked={Boolean(value(field))} onClick={() => set(field, !value(field))}><span /></button>}
            {field.kind === 'number' && renderNumberField(field)}
            {field.kind === 'text' && <Input
              id={`generation-${field.key}`}
              aria-label={t(field.label)}
              value={String(value(field) ?? '')}
              onChange={e => set(field, e.target.value || undefined)}
            />}
          </>}
    </div>;
  };
  const settingsFields = <>
    {inputImageRatio && <p className="om-muted">{t('Aspect ratio follows the first frame.')}</p>}
    {activeOptions?.delivery === 'prompt' && <p className="om-muted">{t('Creative preferences sent to Codex. The Agent chooses the final output settings.')}</p>}
    {popoverFields.length > 0 && <div className="om-generation-fields">{popoverFields.map(renderSettingsField)}</div>}
  </>;
  const settingsPopoverNode = !isImageDock && showSettingsPopover && <Popover side="top" align="start" aria-label={settingsLabel} className={cn('om-generation-popover', isVideoStrip && 'om-video-settings-popover om-parameter-popover', popupClassName)}
    open={openPopover === 'settings'} onOpenChange={popoverOpenChange('settings')} trigger={settingsTrigger}>
    <div className="om-creation-row">
      <strong className={isVideoStrip ? 'om-subtitle' : undefined}>{settingsLabel}</strong>
      <Button variant="plain" className="om-nav-item" onClick={reset}>{t('Reset')}</Button>
    </div>
    {!isVideoStrip && <p className="om-eyebrow">{model.label}</p>}
    {settingsFields}
  </Popover>;

  if (isVideoStrip) {
    const hasVideoBatch = Boolean(count || onBatchCountChange);
    const videoBatchMax = count?.max ?? 4;
    const videoBatchVal = count ? Number(value(count) ?? 1) : Math.max(1, Math.min(videoBatchMax, batchCount ?? 1));
    const setVideoBatch = (next: number) => {
      if (modelLocked) return onLockedParameterClick?.();
      const clamped = Math.max(1, Math.min(videoBatchMax, next));
      if (count) set(count, clamped);
      else onBatchCountChange?.(clamped);
    };
    const showControls = showSettingsPopover || audioField || alwaysOnAudio;
    if (!showControls && !hasVideoBatch) return null;
    return <div className="om-video-param-section">
      <div className="om-video-param-card">
        {showControls && (
          <div className="om-video-param-row">
            {settingsPopoverNode}
            {audioField && (
              <Button
                variant="plain"
                role="switch"
                aria-label={t('Generate audio')}
                aria-checked={Boolean(value(audioField))}
                className="om-strip-audio"
                data-active={Boolean(value(audioField)) || undefined}
                onClick={() => set(audioField, !value(audioField))}
              >
                {value(audioField) ? <RiVolumeUpLine size={14} /> : <RiVolumeMuteLine size={14} />}
              </Button>
            )}
            {alwaysOnAudio && (
              <span className="om-strip-audio" aria-label={t('Generate audio')} data-active="true" title={t('Generate audio')}>
                <RiVolumeUpLine size={14} />
              </span>
            )}
          </div>
        )}
        {hasVideoBatch && (
          <div className="om-video-batch-row min-w-0" role="group" aria-label={t('Batch size')}>
            <span className="om-video-batch-label inline-flex min-w-0 items-center gap-1">
              <span className="truncate">{t('Batch size')}</span>
              {modelLocked && <RiLockLine className="shrink-0" size={12} />}
            </span>
            <div className="om-video-batch-stepper shrink-0">
              <Button variant="plain" className="om-dock-stepper-btn" aria-label={t('Previous')} disabled={videoBatchVal <= 1}
                onClick={() => setVideoBatch(videoBatchVal - 1)}><span aria-hidden="true">−</span></Button>
              <span className="om-dock-stepper-val">{videoBatchVal}/{videoBatchMax}</span>
              <Button variant="plain" className="om-dock-stepper-btn" aria-label={t('Next')} disabled={videoBatchVal >= videoBatchMax}
                onClick={() => setVideoBatch(videoBatchVal + 1)}><RiAddLine size={12} /></Button>
            </div>
          </div>
        )}
      </div>
    </div>;
  }

  if (isImageDock) {
    const hasDockBatch = Boolean(count || onBatchCountChange);
    const countMin = count?.min ?? 1;
    const countMax = count?.max ?? 4;
    const countVal = count ? Number(value(count) ?? countMin) : Math.max(countMin, Math.min(countMax, batchCount ?? 1));
    const ratioLabel = dockRatioField && label(dockRatioField);
    const resolutionLabel = dockResolutionField && label(dockResolutionField);
    const qualityLabel = dockQualityField && label(dockQualityField);
    const countLabel = hasDockBatch ? `x${countVal}` : undefined;
    const open = openPopover === 'image-settings';
    const onOpenChange = popoverOpenChange('image-settings');
    const renderSection = (title: string, content: ReactNode, field?: GenerationOption) => (
      <div className={combined ? 'om-sa-mode-field' : 'om-image-setting'}>
        <div className={combined ? 'om-sa-param-field-head' : 'om-image-setting-head'}>
          <span className="om-sa-popover-label">{title}</span>
          {field && Object.hasOwn(draft.values, field.key) && (
            <Button type="button" variant="plain" className="om-sa-param-clear-btn" aria-label={t('Reset {name}', { name: title })}
              onClick={() => set(field, undefined)}>{t('Reset')}</Button>
          )}
        </div>
        {content}
      </div>
    );
    const hasControls = fields.length > 0 || dockLockedTransparent || hasDockBatch || showSettingsPopover;
    const changed = fields.some(field => Object.hasOwn(draft.values, field.key)) || (hasDockBatch && countVal !== countMin);
    const panel = (
      <div key={model.id} className={combined ? 'om-sa-mode-menu' : 'contents'}>
        {combined && <div className="om-sa-mode-menu-head">
          <span className="om-sa-popover-label">{t('Parameters')}</span>
          {changed && <Button type="button" variant="plain" className="om-sa-param-clear-btn" onClick={() => {
            if (modelLocked) return onLockedParameterClick?.();
            onChange(emptyParameters);
            if (!count) onBatchCountChange?.(countMin);
          }}>{t('Reset to defaults')}</Button>}
        </div>}
        {!hasControls && <span className="om-muted">{t('Default parameters')}</span>}
        {dockRatioField && renderSection(t('Aspect ratio'), renderRatioTiles(dockRatioField), dockRatioField)}
        {dockResolutionField && renderSection(t('Resolution'), renderChoicePills(dockResolutionField), dockResolutionField)}
        {dockQualityField && renderSection(t('Quality'), renderChoicePills(dockQualityField), dockQualityField)}
        {dockBackgroundField && renderSection(t('Background'), renderChoicePills(dockBackgroundField))}
        {dockLockedTransparent && renderSection(t('Background'), <span className="om-muted">{t('Transparent')}</span>)}
        {hasDockBatch && renderSection(t('Output count'),
          <div className={pillGroupClass} role="group" aria-label={t('Output count')}>
            {Array.from({ length: countMax - countMin + 1 }, (_, i) => {
              const n = countMin + i;
              return <Button type="button" variant="plain" key={n} className={pillClass} aria-pressed={countVal === n}
                data-locked={modelLocked || undefined}
                onClick={() => {
                  if (modelLocked) return onLockedParameterClick?.();
                  if (count) set(count, n);
                  else onBatchCountChange?.(n);
                }}>{n}{modelLocked && <RiLockLine size={12} />}</Button>;
            })}
          </div>)}
        {showSettingsPopover && <details className="om-image-settings-more">
          <summary>{t('More')}<SelectArrow /></summary>
          {settingsFields}
          {!combined && <Button variant="plain" className="om-nav-item" onClick={reset}>{t('Reset')}</Button>}
        </details>}
      </div>
    );
    if (renderImagePicker) {
      const summary = [ratioLabel, resolutionLabel, qualityLabel,
        dockBackgroundField && value(dockBackgroundField) === 'transparent' && t('Transparent'),
        (countVal > 1 || (!ratioLabel && !resolutionLabel && !qualityLabel)) && countLabel,
      ].filter(Boolean).join(' · ');
      return renderImagePicker({ summary, panel, open, onOpenChange });
    }
    const labels = [ratioLabel, resolutionLabel, qualityLabel, countLabel].filter(Boolean);
    return <div className="om-dock-params">
      <Popover side="top" align="start" aria-label={settingsLabel} className={cn('om-image-settings-popover', popupClassName)}
        open={open} onOpenChange={onOpenChange}
        trigger={<Button variant="plain" className="om-image-settings-trigger" aria-label={[settingsLabel, ...labels].join(', ')}>
          <span>{labels.join(' · ') || settingsLabel}</span><SelectArrow />
        </Button>}>
        {panel}
      </Popover>
    </div>;
  }
  if (!hasQuickCards && !showSettingsPopover && !count) return null;
  return <div className={boxed ? 'om-label' : 'om-generation-settings'}>
    {boxed && <span id={settingsLabelId} className="om-eyebrow">{settingsLabel}</span>}
    {hasQuickCards && (
      <div className="om-param-cards">
        {durationField && quickPicker(durationField, 'Duration', 'om-duration-popover',
          <DurationControl field={durationField} boxed={boxed} currentValue={typeof value(durationField) === 'number' ? value(durationField) as number : undefined}
            onCommit={v => set(durationField, v)} />)}
        {/* Single-field quick pickers auto-close on selection; multi-field Generation settings keeps its popover open. */}
        {resolutionField && quickPicker(resolutionField, 'Resolution', 'om-choice-popover', renderChoicePills(resolutionField, true))}
        {ratioField && quickPicker(ratioField, 'Aspect ratio', 'om-ratio-popover', renderRatioTiles(ratioField, true))}
        {audioField && (
          <Button
            variant="plain"
            role="switch"
            aria-label={t('Generate audio')}
            aria-checked={Boolean(value(audioField))}
            className="om-param-card om-param-audio"
            onClick={() => set(audioField, !value(audioField))}
          >
            <span className="om-param-card-copy">
              <span className="om-param-card-label">{t('Generate audio')}</span>
              <span className="om-param-card-value">{t(value(audioField) ? 'On' : 'Off')}</span>
            </span>
            {value(audioField) ? <RiVolumeUpLine size={15} /> : <RiVolumeMuteLine size={15} />}
          </Button>
        )}
        {alwaysOnAudio && (
          <div className="om-param-card om-param-audio om-param-card-static" aria-label={t('Generate audio')}>
            <span className="om-param-card-copy">
              <span className="om-param-card-label">{t('Generate audio')}</span>
              <span className="om-param-card-value">{t('On')}</span>
            </span>
            <RiVolumeUpLine size={15} />
          </div>
        )}
      </div>
    )}
    {(showSettingsPopover || count) && <div className="om-generation-summary-row" data-compact={compactSummary || undefined}>
      {settingsPopoverNode}
      {count && <Popover side="top" align="end" aria-label={t('Output count')} className={popupClassName}
        open={openPopover === 'count'} onOpenChange={popoverOpenChange('count')}
        trigger={<Button variant="plain" className="om-nav-item"><RiStackLine size={16} />×{label(count)}</Button>}>
        <label className="om-label">{t('Output count')}
          <InputNumber
            size="default"
            controls={false}
            aria-label={t('Output count')}
            min={1}
            max={count.max}
            step={1}
            value={typeof value(count) === 'number' && Number.isFinite(value(count) as number) ? value(count) as number : 1}
            onValueChange={next => set(count, next === null ? undefined : next)}
          />
        </label>
      </Popover>}
    </div>}
  </div>;
}
