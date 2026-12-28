import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { InputNumber } from 'open-design-ui/input-number';
import { Slider } from 'open-design-ui/slider';
import { useEffect, useState } from 'react';
import type { Modality, Model } from '../../../shared/gateway';
import { compatibleImageResolutions, formatResolutionLabel, type GenerationOption } from '../../../shared/generation-options';
import { cn } from '../components/ui/cn';
import { Popover } from '../components/ui/Popover';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import {
  isResolutionParameterField,
  ModelPickerRow,
  ModelPickerTierTag,
  ModelPickerUpgradeBar,
  resolutionLockedTier,
  resolveLockedResolutionUpgradeTarget,
} from '../motion/ModelPickerMenu';
import { useBlackFridayActive } from '../motion/campaignAttribution';
import {
  applyModelParamChange,
  effectiveFieldValue,
  formatParamDisplayValue,
  resolveSubmittedMediaParameters,
} from './modelParams';
import { RiArrowDownSLine, RiArrowRightSLine, RiEqualizerLine, RiFullscreenLine, RiImageLine, RiLayoutLine, RiVolumeUpLine } from 'open-design-ui/icons';

export type ModelParamMenuKey = 'param-geometry' | 'param-duration' | 'param-all';

export function ratioPreviewBox(label: string): { width: number; height: number } | null {
  const match = label.match(/(\d+):(\d+)/);
  if (!match) return null;
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!w || !h) return null;
  const ratio = w / h;
  return {
    width: Math.round(14 * Math.min(ratio, 1)),
    height: Math.round(14 / Math.max(ratio, 1)),
  };
}

export function ModelParameterPills({
  modality,
  model,
  values,
  hasInputImage = false,
  audioType,
  inlineParameters,
  popoverClassName = 'om-sa-ssot-popover',
  openMenu,
  disabled,
  isLockedResolution,
  onLockedResolutionClick,
  onLockedResolutionViewed,
  onOpenMenuChange,
  onChange,
}: {
  modality: Modality;
  model: Model | undefined;
  values: Record<string, unknown>;
  hasInputImage?: boolean;
  audioType?: 'music' | 'voiceover' | 'sfx';
  inlineParameters?: ReturnType<typeof resolveSubmittedMediaParameters>;
  popoverClassName?: string;
  openMenu: string | null;
  disabled?: boolean;
  isLockedResolution?: (value: string) => boolean;
  onLockedResolutionClick?: (value: string, label: string, entryId?: string) => void;
  onLockedResolutionViewed?: () => void;
  onOpenMenuChange: (menu: ModelParamMenuKey | null) => void;
  onChange: (nextValues: Record<string, unknown>, chosenField?: string) => void;
}) {
  const { t } = useI18n();
  const campaign = useBlackFridayActive();
  const inline = Boolean(inlineParameters);

  const {
    schema,
    wireParameters,
    activeAdvancedCount,
  } = inlineParameters ?? resolveSubmittedMediaParameters(model, values, modality, hasInputImage, audioType);

  // Featured top-bar pills pulled straight from SSOT primary tier fields
  const geometryField = modality !== 'audio'
    ? schema.primaryFields.find(f =>
        f.standardKey === 'aspectRatio' || f.presentation === 'ratio' || f.standardKey === 'size')
    : undefined;
  const durationField = modality === 'video'
    ? schema.primaryFields.find(f => f.standardKey === 'duration')
    : undefined;
  const audioLeadField = modality === 'audio'
    ? (schema.primaryFields.find(f => f.standardKey === 'voice')
      ?? schema.primaryFields.find(f => f.standardKey === 'duration'))
    : undefined;

  const featuredKeys = new Set(
    [geometryField?.key, durationField?.key, audioLeadField?.key].filter((k): k is string => Boolean(k)),
  );
  const remainingPrimary = schema.primaryFields.filter(f => !featuredKeys.has(f.key));
  const defaultAdvancedOpen = remainingPrimary.length === 0 && !schema.alwaysOnAudio;
  const [advancedOpen, setAdvancedOpen] = useState(() => defaultAdvancedOpen);

  useEffect(() => {
    setAdvancedOpen(defaultAdvancedOpen);
  }, [model?.id, modality, defaultAdvancedOpen]);

  const hasVisibleLockedResolution = Boolean(
    isLockedResolution
      && (inline
        || openMenu === 'param-all'
        || (openMenu === 'param-geometry' && Boolean(geometryField && isResolutionParameterField(geometryField))))
      && schema.fields.some(field =>
        field.kind === 'choice'
        && isResolutionParameterField(field)
        && (field.choices ?? []).some(option => typeof option.value === 'string' && isLockedResolution(option.value)),
      ),
  );

  useEffect(() => {
    if (hasVisibleLockedResolution) onLockedResolutionViewed?.();
  }, [hasVisibleLockedResolution, onLockedResolutionViewed]);

  // Track active sibling requirements across current effective values
  const activeConstraints: Record<string, string | number> = {};
  for (const field of schema.fields) {
    const val = effectiveFieldValue(model, field, values, hasInputImage);
    const matched = field.choices?.find(c => c.value === val);
    if (matched?.requires) {
      Object.assign(activeConstraints, matched.requires);
    }
  }

  const updateField = (field: GenerationOption, nextVal: unknown) => {
    const nextValues = applyModelParamChange(model, values, field, nextVal, hasInputImage);
    onChange(nextValues, nextValues[field.key] === undefined ? undefined : field.key);
  };

  const renderDynamicField = (field: GenerationOption, options?: { hideHeader?: boolean; autoClose?: boolean }) => {
    const rawOverride = values[field.key];
    const currentVal = effectiveFieldValue(model, field, values, hasInputImage);
    const hasOverride = rawOverride !== undefined && rawOverride !== '';
    // Smart clears an optional choice. Keep model defaults and profile-derived selections intact.
    const showSmart = inline && field.kind === 'choice' && !field.required
      && effectiveFieldValue(model, field, { ...values, [field.key]: undefined }, hasInputImage) === undefined;

    const renderHeader = !options?.hideHeader && (
      <div className="om-sa-param-field-head">
        <span className="om-sa-popover-label" title={field.description ? t(field.description) : undefined}>
          {t(field.label)}
        </span>
        {hasOverride && !showSmart && (
          <Button
            variant="plain"
            type="button"
            className="om-sa-param-clear-btn"
            onClick={() => updateField(field, undefined)}
          >
            {t('Reset')}
          </Button>
        )}
      </div>
    );

    if (field.kind === 'choice') {
      const rawChoices = field.choices ?? [];
      const activeAspectRatio = values.aspect_ratio ?? model?.defaults?.aspect_ratio;
      const allowedRes = field.key === 'resolution' && model
        ? compatibleImageResolutions(model, activeAspectRatio, hasInputImage)
        : undefined;
      const visibleChoices = allowedRes
        ? rawChoices.filter(c => allowedRes.includes(String(c.value)) || c.value === currentVal)
        : rawChoices;
      const isRatioTiles = field.presentation === 'ratio' || (inline && field === geometryField);
      // A provider's default option and an unset choice share one control.
      const defaultChoice = showSmart
        ? visibleChoices.find(choice => choice.value === 'default' || choice.value === 'auto')
        : undefined;
      const choices = showSmart
        ? [{ value: undefined, label: t('Smart') }, ...visibleChoices.filter(choice => choice !== defaultChoice)]
        : visibleChoices;
      const selectedValue = currentVal === defaultChoice?.value ? undefined : currentVal;
      const isResolutionField = isResolutionParameterField(field);
      const lockedResChoices = isResolutionField && isLockedResolution
        ? choices.filter(o => o.value !== undefined && isLockedResolution(String(o.value)))
        : [];
      if (isResolutionField && lockedResChoices.length > 0) {
        const upgradeTarget = resolveLockedResolutionUpgradeTarget(
          lockedResChoices.map(o => ({
            value: String(o.value),
            label: formatResolutionLabel(formatParamDisplayValue(field, o.value, t)),
          })),
        )!;
        return (
          <div key={field.key} className="om-sa-mode-field">
            {renderHeader}
            <div
              className="om-sa-model-list om-sa-resolution-list"
              role="listbox"
              aria-label={t(field.label)}
            >
              {choices.map(option => {
                const isSmart = option.value === undefined;
                const activeOption = selectedValue === option.value;
                const rawVal = option.value !== undefined ? String(option.value) : '';
                const isLocked = Boolean(rawVal && isLockedResolution?.(rawVal));
                const displayLabel = isSmart ? option.label
                  : option.value === -1 ? t('Auto') : formatResolutionLabel(formatParamDisplayValue(field, option.value, t));
                const lockedTier = isLocked ? resolutionLockedTier(rawVal) : null;
                return (
                  <ModelPickerRow
                    key={String(option.value)}
                    label={displayLabel}
                    active={activeOption && !isLocked}
                    locked={isLocked}
                    trailing={lockedTier ? <ModelPickerTierTag tone="locked" tier={lockedTier.tier} label={lockedTier.label} /> : undefined}
                    onSelect={() => {
                      if (isLocked) {
                        onLockedResolutionClick?.(rawVal, displayLabel);
                        return;
                      }
                      updateField(field, option.value);
                      if (options?.autoClose) onOpenMenuChange(null);
                    }}
                  />
                );
              })}
            </div>
            {onLockedResolutionClick && (
              <div className="om-sa-resolution-yearend-wrap">
                <ModelPickerUpgradeBar
                  copy={campaign
                    ? t('Year-End 60% off · Unlock {res}', { res: upgradeTarget.unlockLabel })
                    : t('Upgrade to {plan} to unlock {res}', { plan: upgradeTarget.planLabel, res: upgradeTarget.unlockLabel })}
                  onClick={() => onLockedResolutionClick(upgradeTarget.primaryValue, upgradeTarget.unlockLabel)}
                />
              </div>
            )}
          </div>
        );
      }

      return (
        <div key={field.key} className="om-sa-mode-field">
          {renderHeader}
          <div
            className={cn('om-sa-popover-pills om-parameter-choices', isRatioTiles && 'om-sa-ratio-pills')}
            role={inline ? 'group' : undefined}
            aria-label={inline ? t(field.label) : undefined}
          >
            {choices.map(option => {
              const isSmart = option.value === undefined;
              const locked = Boolean(
                !isSmart && isResolutionField && typeof option.value === 'string' && isLockedResolution?.(option.value),
              );
              const activeOption = !locked && selectedValue === option.value;
              const blockedByReq = activeConstraints[field.key] !== undefined && activeConstraints[field.key] !== option.value;
              const rawLabel = option.label ?? String(option.value);
              const displayLabel = isSmart ? option.label
                : option.value === -1 ? t('Auto') : formatParamDisplayValue(field, option.value, t);
              const formattedLabel = isResolutionField ? formatResolutionLabel(displayLabel) : displayLabel;
              const box = isRatioTiles ? ratioPreviewBox(rawLabel) : null;
              return (
                <Button
                  key={String(option.value)}
                  variant="plain"
                  type="button"
                  className="om-sa-popover-pill"
                  aria-pressed={activeOption}
                  data-active={activeOption || undefined}
                  data-locked={locked || undefined}
                  disabled={blockedByReq}
                  onClick={() => {
                    if (locked && typeof option.value === 'string') {
                      onOpenMenuChange(null);
                      onLockedResolutionClick?.(option.value, formattedLabel);
                      return;
                    }
                    updateField(field, option.value);
                    if (options?.autoClose) onOpenMenuChange(null);
                  }}
                >
                  {box ? (
                    <span
                      className="om-sa-ratio-mini"
                      style={{ width: `${box.width}px`, height: `${box.height}px` }}
                      aria-hidden="true"
                    />
                  ) : inline && isRatioTiles ? (
                    (isSmart ? <RiFullscreenLine size={16} /> : <RiLayoutLine size={16} />)
                  ) : null}
                  <span>
                    {inline && field.standardKey === 'resolution' ? formattedLabel : displayLabel}
                  </span>
                  {locked && <RemixIcon name="lock-line" size={11} aria-hidden="true" />}
                </Button>
              );
            })}
          </div>
          {field.allowCustom && (
            <Input
              type="text"
              className="h-auto w-full overflow-visible rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
              inputClassName="om-sa-mode-url-input px-0"
              aria-label={`${t(field.label)} (${t('Custom value')})`}
              value={typeof rawOverride === 'string' && !visibleChoices.some(c => c.value === rawOverride) ? rawOverride : ''}
              placeholder={t('Custom value')}
              onChange={event => updateField(field, event.target.value)}
            />
          )}
        </div>
      );
    }

    if (field.kind === 'boolean') {
      const boolVal = typeof currentVal === 'boolean' ? currentVal : undefined;
      return (
        <div key={field.key} className="om-sa-mode-field">
          {renderHeader}
          <div className="om-sa-popover-pills om-parameter-choices" role={inline ? 'group' : undefined} aria-label={inline ? t(field.label) : undefined}>
            {([true, false] as const).map(flag => (
              <Button
                key={String(flag)}
                variant="plain"
                type="button"
                className="om-sa-popover-pill"
                aria-pressed={boolVal === flag}
                data-active={boolVal === flag || undefined}
                onClick={() => updateField(field, flag)}
              >
                {t(flag ? 'On' : 'Off')}
              </Button>
            ))}
          </div>
        </div>
      );
    }

    if (field.kind === 'number') {
      const hasBounds = field.min !== undefined && field.max !== undefined
        && Number.isFinite(field.min) && Number.isFinite(field.max) && field.max > field.min;
      const numericCurrent = typeof currentVal === 'number' && Number.isFinite(currentVal)
        ? currentVal
        : (typeof field.default === 'number' ? field.default : field.min ?? 0);

      return (
        <div key={field.key} className="om-sa-mode-field">
          {renderHeader}
          <div className="om-sa-param-slider-row">
            {hasBounds && (
              <div className="om-sa-param-slider-wrap">
                <Slider
                  label={t(field.label)}
                  min={field.min!}
                  max={field.max!}
                  step={field.step ?? 1}
                  value={Math.min(field.max!, Math.max(field.min!, numericCurrent))}
                  onCommit={next => updateField(field, next)}
                />
              </div>
            )}
            <InputNumber
              controls={false}
              size="small"
              className={cn(
                hasBounds ? 'om-sa-param-number-input' : 'min-w-0 flex-1',
                '*:data-[slot=input-number-group]:h-auto *:data-[slot=input-number-group]:overflow-visible *:data-[slot=input-number-group]:rounded-none *:data-[slot=input-number-group]:border-0 *:data-[slot=input-number-group]:bg-transparent *:data-[slot=input-number-group]:px-0 *:data-[slot=input-number-group]:ring-0',
              )}
              inputClassName={hasBounds ? 'om-sa-mode-url-input om-sa-param-number-input' : 'om-sa-mode-url-input'}
              aria-label={t(field.label)}
              min={field.min}
              max={field.max}
              step={field.step ?? 1}
              precision={field.step !== undefined && Number.isInteger(field.step) ? 0 : 4}
              placeholder={field.default !== undefined ? String(field.default) : t('Auto')}
              value={typeof rawOverride === 'number' ? rawOverride : null}
              onValueChange={next => {
                if (next === null) {
                  updateField(field, undefined);
                  return;
                }
                if (Number.isFinite(next)) {
                  updateField(field, next);
                }
              }}
              onBlur={() => {
                if (typeof rawOverride !== 'number' || !Number.isFinite(rawOverride)) return;
                let next = rawOverride;
                if ((field.step ?? 1) === 1) next = Math.round(next);
                if (field.min !== undefined) next = Math.max(field.min, next);
                if (field.max !== undefined) next = Math.min(field.max, next);
                if (next !== rawOverride) updateField(field, next);
              }}
            />
          </div>
        </div>
      );
    }

    return (
      <div key={field.key} className="om-sa-mode-field">
        {renderHeader}
        <Input
          type="text"
          className="h-auto w-full overflow-visible rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
          inputClassName="om-sa-mode-url-input px-0"
          aria-label={t(field.label)}
          placeholder={field.description ? t(field.description) : t(field.label)}
          value={typeof rawOverride === 'string' ? rawOverride : ''}
          onChange={event => updateField(field, event.target.value)}
        />
      </div>
    );
  };

  // Summary for the unified "Parameters" pill covering remaining primary + active advanced overrides
  const summaryParts: string[] = [];
  for (const field of remainingPrimary) {
    const val = effectiveFieldValue(model, field, values, hasInputImage);
    if (val === undefined || val === '') continue;
    if (field.standardKey === 'count') {
      summaryParts.push(`${val}×`);
    } else if (field.standardKey === 'generateAudio') {
      if (val === true) summaryParts.push(t('Audio'));
    } else if (field.kind === 'boolean') {
      if (val === true) summaryParts.push(t(field.label));
    } else {
      summaryParts.push(formatParamDisplayValue(field, val, t));
    }
  }
  const hasAnyOverride = Object.keys(wireParameters).length > 0;
  const remainingPrimaryOverrides = remainingPrimary.some(f => values[f.key] !== undefined && values[f.key] !== '');
  const showAllPill = remainingPrimary.length > 0 || schema.advancedFields.length > 0 || schema.alwaysOnAudio;
  const allPillLabel = summaryParts.length > 0
    ? summaryParts.slice(0, 2).join(' · ')
    : t('Parameters');

  const renderLeadFieldPill = (
    menuKey: ModelParamMenuKey,
    field: GenerationOption,
    icon: string,
    autoClose: boolean,
  ) => {
    const currentVal = effectiveFieldValue(model, field, values, hasInputImage);
    const hasOverride = values[field.key] !== undefined && values[field.key] !== '';
    const displayText = currentVal !== undefined && currentVal !== ''
      ? formatParamDisplayValue(field, currentVal, t)
      : t(field.label);

    return (
      <Popover
        open={openMenu === menuKey}
        onOpenChange={next => onOpenMenuChange(next ? menuKey : null)}
        side="top"
        align="start"
        initialFocus={field.kind === 'text' ? undefined : false}
        aria-label={t(field.label)}
        className={cn('om-sa-mode-popover', popoverClassName)}
        trigger={
          <Button
            variant="plain"
            type="button"
            className="om-sa-composer-top-pill"
            data-active={hasOverride || openMenu === menuKey || undefined}
            data-open={openMenu === menuKey || undefined}
            disabled={disabled}
          >
            <RemixIcon name={icon} size={13} />
            <span className="om-sa-composer-top-pill-label">{displayText}</span>
            <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
          </Button>
        }
      >
        <div className="om-sa-mode-menu">
          {renderDynamicField(field, { autoClose })}
        </div>
      </Popover>
    );
  };

  const parameterPanel = (
    <div className="om-sa-mode-menu">
      <div className="om-sa-mode-menu-head">
        <span className="om-sa-popover-label">
          {!inline && model ? `${model.label} · ${t('Parameters')}` : t('Parameters')}
        </span>
        {hasAnyOverride && (
          <Button
            variant="plain"
            type="button"
            className="om-sa-param-clear-btn"
            onClick={() => onChange({})}
          >
            {t('Reset to defaults')}
          </Button>
        )}
      </div>

      {schema.alwaysOnAudio && (
        <div className="om-sa-param-note-row">
          <RiVolumeUpLine size={14} />
          <span>{t('Native audio · On')}</span>
        </div>
      )}

      {inline && geometryField && renderDynamicField(geometryField)}
      {remainingPrimary.map(field => renderDynamicField(field))}

      {schema.advancedFields.length > 0 && (
        <details
          className="om-sa-adv-params"
          open={advancedOpen}
          onToggle={event => {
            const details = event.currentTarget;
            if (inline && details.open && !advancedOpen) details.scrollIntoView({ block: 'nearest' });
            setAdvancedOpen(details.open);
          }}
        >
          <summary className="om-sa-adv-summary">
            <span className="om-sa-adv-summary-title">
              <RiArrowRightSLine size={14} className="om-sa-adv-chevron" />
              <span>{t('Advanced parameters')}</span>
            </span>
            <span className="om-sa-mode-menu-count">
              {activeAdvancedCount > 0
                ? `${activeAdvancedCount}/${schema.advancedFields.length}`
                : schema.advancedFields.length}
            </span>
          </summary>
          <div className="om-sa-adv-body">
            {schema.advancedFields.map(field => renderDynamicField(field))}
          </div>
        </details>
      )}
    </div>
  );
  if (inline) return parameterPanel;

  return (
    <>
      {modality === 'video' && schema.inputImageRatioLocked ? (
        <span
          className="om-sa-composer-top-pill om-sa-param-lock-pill"
          data-active
          title={t('First-frame video follows the input image ratio')}
        >
          <RiImageLine size={13} />
          <span className="om-sa-composer-top-pill-label">{t('Follows first frame')}</span>
        </span>
      ) : (
        geometryField && renderLeadFieldPill(
          'param-geometry',
          geometryField,
          'layout-line',
          geometryField.kind === 'choice' && !geometryField.allowCustom,
        )
      )}

      {durationField && renderLeadFieldPill(
        'param-duration',
        durationField,
        'time-line',
        durationField.kind === 'choice',
      )}

      {audioLeadField && renderLeadFieldPill(
        audioLeadField.standardKey === 'duration' ? 'param-duration' : 'param-geometry',
        audioLeadField,
        audioLeadField.standardKey === 'duration' ? 'time-line' : 'voiceprint-line',
        audioLeadField.kind === 'choice' && !audioLeadField.allowCustom,
      )}

      {showAllPill && (
        <Popover
          open={openMenu === 'param-all'}
          onOpenChange={next => onOpenMenuChange(next ? 'param-all' : null)}
          side="top"
          align="start"
          initialFocus={false}
          aria-label={t('Parameters')}
          className={cn('om-sa-mode-popover om-sa-params-popover', popoverClassName)}
          trigger={
            <Button
              variant="plain"
              type="button"
              className="om-sa-composer-top-pill"
              data-active={remainingPrimaryOverrides || activeAdvancedCount > 0 || openMenu === 'param-all' || undefined}
              data-open={openMenu === 'param-all' || undefined}
              disabled={disabled}
            >
              <RiEqualizerLine size={13} />
              <span className="om-sa-composer-top-pill-label">{allPillLabel}</span>
              {activeAdvancedCount > 0 && (
                <span className="om-sa-param-badge">+{activeAdvancedCount}</span>
              )}
              <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
            </Button>
          }
        >
          {parameterPanel}
        </Popover>
      )}
    </>
  );
}
