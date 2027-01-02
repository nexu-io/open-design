import { RiItalic, RiUnderline } from 'open-design-ui/icons';
import { useState, type ReactNode } from 'react';
import {
  isCssPropertyValueAccepted,
  type CloudVisualPatch,
  type CloudVisualSelectedElement,
} from '../../edit-mode/cloud-visual-engine';
import { isNonZeroCssLength, resolveFontFamilySelection } from '../../edit-mode/cloud-visual-styles';
import { CloudFieldInput, CloudToolbarButton, useCloudToolbar } from './CloudToolbarButton';
import type { CloudVisualEditStrings } from './visual-edit-copy';
import styles from './CloudEditor.module.css';

interface ExtraFieldsProps {
  selected: CloudVisualSelectedElement;
  syncVersion: number;
  copy: CloudVisualEditStrings;
  disabled: boolean;
  coalesceFor: (field: string) => string | undefined;
  onApplyPatch: (patch: CloudVisualPatch, options?: { coalesceKey?: string }) => void;
  onPreviewColor?: (patch: Pick<CloudVisualPatch, 'color' | 'backgroundColor' | 'borderColor'>) => void;
}

export function CloudVisualFontFamilyField({
  selected,
  copy,
  disabled,
  onApplyPatch,
}: Pick<ExtraFieldsProps, 'selected' | 'copy' | 'disabled' | 'onApplyPatch'>) {
  const Select = useCloudToolbar()?.Select;
  const resolved = resolveFontFamilySelection(selected.styles.fontFamily, copy.defaultFont);
  return (
    <div className={styles.visualFull}>
      <span>{copy.fontFamily}</span>
      {Select ? (
        <Select
          label={copy.fontFamily}
          appearance="boxed"
          disabled={disabled}
          value={resolved.value}
          options={resolved.options}
          onCommit={fontFamily => onApplyPatch({ fontFamily })}
        />
      ) : (
        <span>{resolved.options.find(opt => opt.value === resolved.value)?.label ?? copy.defaultFont}</span>
      )}
    </div>
  );
}

export function CloudVisualTextStyleButtons({
  selected, copy, disabled, onApplyPatch,
}: Pick<ExtraFieldsProps, 'selected' | 'copy' | 'disabled' | 'onApplyPatch'>) {
  const isItalic = selected.styles.fontStyle === 'italic' || selected.styles.fontStyle === 'oblique';
  const isUnderline = selected.styles.textDecoration.includes('underline');

  return (
    <>
      <CloudToolbarButton
        icon={<RiItalic />}
        label={copy.italic}
        type="button"
        aria-pressed={isItalic}
        disabled={disabled}
        onClick={() => onApplyPatch({ fontStyle: isItalic ? 'normal' : 'italic' })}
      />
      <CloudToolbarButton
        icon={<RiUnderline />}
        label={copy.underline}
        type="button"
        aria-pressed={isUnderline}
        disabled={disabled}
        onClick={() => onApplyPatch({ textDecoration: isUnderline ? 'none' : 'underline' })}
      />
    </>
  );
}

export function CloudVisualTypographyExtras({
  selected,
  syncVersion,
  copy,
  disabled,
  coalesceFor,
  onApplyPatch,
}: Omit<ExtraFieldsProps, 'onPreviewColor'>) {
  const [spacingDraft, setSpacingDraft] = useState(selected.styles.letterSpacing);
  const latestSpacing = selected.styles.letterSpacing;
  const resetKey = `${selected.selector}:${selected.elementId ?? ''}:${syncVersion}`;
  const [lastResetKey, setLastResetKey] = useState(resetKey);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setSpacingDraft(latestSpacing);
  }

  const signedPixels = /^(-?\d*\.?\d*)px$/.exec(spacingDraft);
  return (
    <>
      <label className={styles.visualField}>
        <span>{copy.letterSpacing}</span>
        <span className={styles.pixelField}>
          <CloudFieldInput
            type="text"
            inputMode="decimal"
            aria-label={copy.letterSpacing}
            disabled={disabled}
            placeholder="0"
            value={signedPixels?.[1] ?? spacingDraft}
            onFocus={event => {
              if (!signedPixels && spacingDraft) event.currentTarget.select();
            }}
            onChange={event => {
              const raw = event.currentTarget.value;
              if (!/^-?\d*\.?\d*$/.test(raw)) return;
              setSpacingDraft(raw ? `${raw}px` : '');
              if (raw === '-' || raw === '.' || raw === '-.') return;
              const value = raw ? `${raw.replace(/\.$/, '')}px` : '';
              if (isCssPropertyValueAccepted('letterSpacing', value)) {
                onApplyPatch({ letterSpacing: value }, { coalesceKey: coalesceFor('letterSpacing') });
              }
            }}
            onBlur={() => {
              if (!signedPixels) return;
              const value = spacingDraft.replace(/^(-?)\./, '$10.').replace(/\.px$/, 'px');
              if (spacingDraft === '-px' || spacingDraft === '.px' || spacingDraft === '-.px'
                || !isCssPropertyValueAccepted('letterSpacing', value)) {
                setSpacingDraft(selected.styles.letterSpacing);
              } else if (value !== spacingDraft) {
                setSpacingDraft(value);
              }
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
            }}
          />
          {(!spacingDraft || signedPixels) && <span aria-hidden="true">px</span>}
        </span>
      </label>

      <div className={styles.visualField}>
        <span>{copy.textStyle}</span>
        <div className={styles.alignment} role="group" aria-label={copy.textStyle}>
          <CloudVisualTextStyleButtons selected={selected} copy={copy} disabled={disabled} onApplyPatch={onApplyPatch} />
        </div>
      </div>
    </>
  );
}

export function CloudVisualBorderFields({
  selected,
  syncVersion,
  copy,
  disabled,
  coalesceFor,
  onApplyPatch,
  onPreviewColor,
  radiusField,
}: ExtraFieldsProps & { radiusField?: ReactNode }) {
  const ColorField = useCloudToolbar()?.ColorField;
  const [widthDraft, setWidthDraft] = useState(selected.styles.borderWidth);
  const [colorDraft, setColorDraft] = useState(selected.styles.borderColor);
  const resetKey = `${selected.selector}:${selected.elementId ?? ''}:${syncVersion}`;
  const [lastResetKey, setLastResetKey] = useState(resetKey);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setWidthDraft(selected.styles.borderWidth);
    setColorDraft(selected.styles.borderColor);
  }

  const widthPixels = /^(\d*\.?\d*)px$/.exec(widthDraft);
  const hasBorderStyle = Boolean(selected.styles.borderStyle && selected.styles.borderStyle !== 'none');

  const commitBorderColor = (rawValue: string) => {
    const trimmed = rawValue.trim();
    if (!isCssPropertyValueAccepted('borderColor', trimmed)) return;
    const needsWidth = Boolean(trimmed && trimmed.toLowerCase() !== 'transparent'
      && !isNonZeroCssLength(selected.styles.borderWidth));
    onApplyPatch(
      needsWidth
        ? { borderColor: trimmed, borderWidth: '1px', borderStyle: 'solid' }
        : { borderColor: trimmed },
    );
  };

  return (
    <>
      <div className={styles.visualColors}>
        {ColorField ? (
          <ColorField
            key={`${selected.selector}:borderColor`}
            label={copy.borderColor}
            value={selected.styles.borderColor || 'transparent'}
            disabled={disabled}
            allowCssValue
            onPreview={value => onPreviewColor?.({ borderColor: value })}
            onCommit={async value => { commitBorderColor(value); }}
          />
        ) : (
          <label className={styles.visualField}>
            <span>{copy.borderColor}</span>
            <CloudFieldInput
              type="text"
              aria-label={copy.borderColor}
              disabled={disabled}
              value={colorDraft}
              onChange={event => {
                setColorDraft(event.target.value);
                commitBorderColor(event.target.value);
              }}
              onBlur={() => {
                if (!isCssPropertyValueAccepted('borderColor', colorDraft.trim())) {
                  setColorDraft(selected.styles.borderColor);
                }
              }}
            />
          </label>
        )}
      </div>

      {radiusField}

      <label className={`${styles.visualField} ${styles.radiusField}`}>
        <span>{copy.borderWidth}</span>
        <span className={styles.pixelField}>
          <CloudFieldInput
            type="text"
            inputMode="decimal"
            aria-label={copy.borderWidth}
            disabled={disabled}
            placeholder="0"
            value={widthPixels?.[1] ?? widthDraft}
            onFocus={event => {
              if (!widthPixels && widthDraft) event.currentTarget.select();
            }}
            onChange={event => {
              const digits = event.currentTarget.value;
              if (!/^\d*\.?\d*$/.test(digits)) return;
              setWidthDraft(digits ? `${digits}px` : '');
              if (digits === '.') return;
              const value = digits ? `${digits.replace(/\.$/, '')}px` : '';
              if (!isCssPropertyValueAccepted('borderWidth', value)) return;
              const patch: CloudVisualPatch = isNonZeroCssLength(value) && !hasBorderStyle
                ? { borderWidth: value, borderStyle: 'solid' }
                : !value
                  ? { borderWidth: '', borderStyle: '' }
                  : { borderWidth: value };
              onApplyPatch(patch, { coalesceKey: coalesceFor('borderWidth') });
            }}
            onBlur={() => {
              if (!widthPixels) return;
              const value = widthDraft.replace(/^\./, '0.').replace(/\.px$/, 'px');
              if (widthDraft === '.px' || !isCssPropertyValueAccepted('borderWidth', value)) {
                setWidthDraft(selected.styles.borderWidth);
              } else if (value !== widthDraft) {
                setWidthDraft(value);
              }
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
            }}
          />
          {(!widthDraft || widthPixels) && <span aria-hidden="true">px</span>}
        </span>
      </label>
    </>
  );
}
