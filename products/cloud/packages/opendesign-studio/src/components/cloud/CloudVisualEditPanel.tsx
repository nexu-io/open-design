import { Textarea } from '../../shims/components';
import { Button } from 'open-design-ui/button';
import {
  RiAlignCenter, RiAlignLeft, RiAlignRight,
  RiCloseLine, RiDeleteBinLine, RiDraggable, RiUploadLine,
} from 'open-design-ui/icons';
import { Slider } from 'open-design-ui/slider';
import { useEffect, useId, useRef, useState } from 'react';
import {
  isCssPropertyValueAccepted,
  sanitizeVisualHref,
  sanitizeVisualImageSrc,
  type CloudVisualPatch,
  type CloudVisualSelectedElement,
} from '../../edit-mode/cloud-visual-engine';
import { useI18n } from '../../i18n';
import { CloudFieldInput, CloudToolbarButton, useCloudToolbar } from './CloudToolbarButton';
import { VisualSpacingField } from './VisualSpacingField';
import { CloudVisualQuickBar, type QuickProperties } from './CloudVisualQuickBar';
import { useVisualPanelPosition } from './useVisualPanelPosition';
import {
  CloudVisualBorderFields,
  CloudVisualFontFamilyField,
  CloudVisualTypographyExtras,
} from './CloudVisualExtraFields';
import { getCloudVisualEditCopy } from './visual-edit-copy';
import styles from './CloudEditor.module.css';

export interface CloudVisualApplyOptions {
  coalesceKey?: string;
  target?: { selector: string; elementId?: string };
  skipLiveDom?: boolean;
}

export interface CloudVisualEditPanelProps {
  quick?: QuickProperties;
  selected: CloudVisualSelectedElement | null;
  syncVersion: number;
  focusTextSeq?: number;
  writable: boolean;
  dirty: boolean;
  saving: boolean;
  conflict: boolean;
  saveFailed: boolean;
  agentBusy?: boolean;
  onPreviewColor?: (patch: Pick<CloudVisualPatch, 'color' | 'backgroundColor' | 'borderColor'>) => void;
  onApplyPatch: (patch: CloudVisualPatch, options?: CloudVisualApplyOptions) => void;
  onUploadImage: (file: File) => Promise<string | null>;
  onSave: (overwrite?: boolean) => void;
  onDiscard: () => void;
  onClose: () => void;
}

type EditableCssDraftProp =
  | 'color'
  | 'backgroundColor'
  | 'fontSize'
  | 'lineHeight'
  | 'borderRadius';

type StyleDraftMap = Record<EditableCssDraftProp, string>;

function buildStyleDrafts(el: CloudVisualSelectedElement | null): StyleDraftMap {
  if (!el) return { color: '', backgroundColor: '', fontSize: '', lineHeight: '', borderRadius: '' };
  return {
    color: el.styles.color, backgroundColor: el.styles.backgroundColor,
    fontSize: el.styles.fontSize, lineHeight: el.styles.lineHeight, borderRadius: el.styles.borderRadius,
  };
}

function opacityPercent(raw = '') {
  const value = raw.trim();
  const percent = value.endsWith('%') ? Number(value.slice(0, -1)) : Number(value || '1') * 100;
  return Number.isFinite(percent) ? Number(Math.min(100, Math.max(0, percent)).toFixed(2)) : 100;
}

export function CloudVisualEditPanel({
  quick, selected, syncVersion, focusTextSeq = 0, writable, dirty, saving, conflict, saveFailed,
  agentBusy = false, onPreviewColor, onApplyPatch, onUploadImage, onSave, onDiscard, onClose,
}: CloudVisualEditPanelProps) {
  const { locale, t } = useI18n();
  const { panelRef, scrollRef, handleProps } = useVisualPanelPosition(selected, !quick);
  const copy = getCloudVisualEditCopy(locale);
  const idPrefix = useId();
  const imgSrcId = `${idPrefix}-img-src`;
  const imgAltId = `${idPrefix}-img-alt`;
  const hrefId = `${idPrefix}-href`;
  const { ColorField, Select, FieldTextarea = Textarea } = useCloudToolbar() ?? {};

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  useEffect(() => {
    if (focusTextSeq > 0) textAreaRef.current?.focus();
  }, [focusTextSeq]);

  const [uploadingImage, setUploadingImage] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState(selected?.text ?? '');
  const [imageAltDraft, setImageAltDraft] = useState(selected?.imageAlt ?? '');
  const [hrefDraft, setHrefDraft] = useState(selected?.href ?? '');
  const [imageSrcDraft, setImageSrcDraft] = useState(selected?.imageSrc ?? '');
  const [styleDrafts, setStyleDrafts] = useState<StyleDraftMap>(() => buildStyleDrafts(selected));
  const [opacityDraft, setOpacityDraft] = useState<string | null>(null);

  // Sync all local input drafts whenever selection changes or an external state transition
  // (Undo / Redo / Discard / Save / iframe computed-style hydration) increments `syncVersion`.
  useEffect(() => {
    setTextDraft(selected?.text ?? '');
    setImageAltDraft(selected?.imageAlt ?? '');
    setHrefDraft(selected?.href ?? '');
    setImageSrcDraft(selected?.imageSrc ?? '');
    setStyleDrafts(buildStyleDrafts(selected));
    setOpacityDraft(null);
    setUrlError(null);
    // Intentionally keyed on element identity + explicit syncVersion so typing invalid/intermediate
    // CSS values or whitespace never snaps back on keystrokes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.selector, selected?.elementId, syncVersion]);

  const percent = opacityPercent(selected?.styles.opacity);
  const disabled = !writable || agentBusy;

  function coalesceFor(field: string): string | undefined {
    return selected ? `${selected.selector}:${field}` : undefined;
  }

  function applyOpacity(value: number) {
    const bounded = Math.max(0, Math.min(100, value));
    onApplyPatch({ opacity: String(Number((bounded / 100).toFixed(6))) }, { coalesceKey: coalesceFor('opacity') });
  }

  function handleCssTextChange(prop: EditableCssDraftProp, rawValue: string) {
    setStyleDrafts(prev => ({ ...prev, [prop]: rawValue }));
    const value = rawValue.trim();
    if (isCssPropertyValueAccepted(prop, value)) {
      onApplyPatch({ [prop]: value }, { coalesceKey: coalesceFor(prop) });
    }
  }

  function handleCssTextBlur(prop: EditableCssDraftProp) {
    if (!selected || styleDrafts[prop] === selected.styles[prop]) return;
    const value = styleDrafts[prop].trim();
    const display = isCssPropertyValueAccepted(prop, value) ? value : selected.styles[prop];
    setStyleDrafts(prev => ({ ...prev, [prop]: display }));
  }

  async function handleImageFile(file: File) {
    const targetSelector = selectedRef.current?.selector;
    const targetElementId = selectedRef.current?.elementId;
    if (!targetSelector) return;
    setUrlError(null);
    setUploadingImage(true);
    try {
      const stagedPath = await onUploadImage(file);
      if (stagedPath) {
        onApplyPatch(
          { imageSrc: stagedPath },
          { target: { selector: targetSelector, elementId: targetElementId } },
        );
        if (
          selectedRef.current?.selector === targetSelector
          && selectedRef.current?.elementId === targetElementId
        ) {
          setImageSrcDraft(stagedPath);
        }
      }
    } catch (cause) {
      setUrlError(cause instanceof Error ? cause.message : copy.badImageUrl);
    } finally {
      setUploadingImage(false);
    }
  }

  function renderPixelField(prop: 'fontSize' | 'lineHeight' | 'borderRadius', placeholder: string) {
    const raw = styleDrafts[prop];
    const quickSize = !!quick && prop === 'fontSize';
    // Keep authored relative units intact until the user replaces them.
    const pixels = /^(\d*\.?\d*)px$/.exec(raw);
    return (
      <span className={styles.pixelField}>
        <CloudFieldInput type="text" inputMode="decimal" aria-label={copy[prop]}
          autoFocus={quickSize} disabled={disabled} placeholder={placeholder} value={pixels?.[1] ?? raw}
          onFocus={event => {
            if (quickSize || (!pixels && raw)) event.currentTarget.select();
          }}
          onChange={event => {
            const digits = event.currentTarget.value;
            if (!/^\d*\.?\d*$/.test(digits)) return;
            setStyleDrafts(prev => ({ ...prev, [prop]: digits ? `${digits}px` : '' }));
            if (digits === '.') return;
            const value = digits ? `${digits.replace(/\.$/, '')}px` : '';
            if (isCssPropertyValueAccepted(prop, value)) {
              onApplyPatch({ [prop]: value }, { coalesceKey: coalesceFor(prop) });
            }
          }}
          onBlur={() => {
            if (!pixels) return;
            const value = raw.replace(/^\./, '0.').replace(/\.px$/, 'px');
            if (raw === '.px' || !isCssPropertyValueAccepted(prop, value)) {
              setStyleDrafts(prev => ({ ...prev, [prop]: selected?.styles[prop] ?? '' }));
            } else if (value !== raw) {
              setStyleDrafts(prev => ({ ...prev, [prop]: value }));
            }
          }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
          }}
        />
        {(!raw || pixels) && <span aria-hidden="true">px</span>}
      </span>
    );
  }

  function renderColorField(prop: 'color' | 'backgroundColor') {
    if (!selected) return null;
    const label = prop === 'color' ? copy.textColor : copy.bgColor;
    return ColorField ? (
      <ColorField key={`${selected.selector}:${prop}`} label={label} layout={quick ? 'trigger' : undefined}
        value={selected.styles[prop] || (prop === 'color' ? '#000000' : 'transparent')}
        disabled={disabled} allowCssValue
        onPreview={value => onPreviewColor?.({ [prop]: value })}
        onCommit={async value => {
          // Keep the preview until React supplies the committed color.
          if (isCssPropertyValueAccepted(prop, value)) onApplyPatch({ [prop]: value.trim() });
        }}
      />
    ) : (
      <label key={prop} className={styles.visualField}>
        <span>{label}</span>
        <CloudFieldInput type="text" disabled={disabled} value={styleDrafts[prop]}
          onChange={e => handleCssTextChange(prop, e.target.value)}
          onBlur={() => handleCssTextBlur(prop)} />
      </label>
    );
  }

  const upload = selected?.isImage && writable && (
    <div className={styles.row}>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
        data-testid="cloud-visual-image-upload"
        style={{ display: 'none' }}
        onChange={e => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void handleImageFile(f);
        }}
      />
      <Button variant="secondary" size="xs" icon={<RiUploadLine />}
        type="button"
        disabled={disabled || uploadingImage}
        onClick={() => fileInputRef.current?.click()}
      >
        {uploadingImage ? copy.uploading : copy.uploadImage}
      </Button>
    </div>
  );

  const link = selected?.isLinkOrButton && (
    <div className={styles.visualField}>
      <label htmlFor={hrefId}>{copy.linkUrl}</label>
      <CloudFieldInput
        id={hrefId}
        type="text"
        disabled={disabled}
        value={hrefDraft}
        placeholder="https://example.com"
        onChange={e => {
          const nextVal = e.target.value;
          setHrefDraft(nextVal);
          if (!nextVal.trim()) {
            setUrlError(null);
            onApplyPatch({ href: '' }, { coalesceKey: coalesceFor('href') });
            return;
          }
          const safe = sanitizeVisualHref(nextVal);
          if (safe === null) {
            setUrlError(copy.badLinkUrl);
            return;
          }
          setUrlError(null);
          onApplyPatch({ href: safe }, { coalesceKey: coalesceFor('href') });
        }}
      />
    </div>
  );

  const opacity = (
    <div className={styles.visualFull}>
      <span>{copy.opacity}</span>
      <div className={styles.opacity}>
        <Slider label={copy.opacity} min={0} max={100} value={percent} disabled={disabled}
          onPreview={value => setOpacityDraft(String(value))}
          onCommit={value => { setOpacityDraft(null); applyOpacity(value); }} />
        <label className={styles.opacityValue}>
          <CloudFieldInput aria-label={copy.opacity} type="text" inputMode="decimal" disabled={disabled}
            style={{ paddingInline: 'var(--motion-space-6) var(--motion-space-24)', textAlign: 'end' }}
            value={opacityDraft ?? String(percent)}
            onChange={e => {
              const text = e.target.value.trim().replace(/%$/, '');
              if (!/^\d*\.?\d*$/.test(text)) return;
              setOpacityDraft(text);
              if (text && text !== '.') applyOpacity(Number(text));
            }}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            onBlur={() => setOpacityDraft(null)} />
          <span>%</span>
        </label>
      </div>
    </div>
  );

  const radius = (
    <label className={`${styles.visualField} ${styles.radiusField}`}>
      <span>{copy.borderRadius}</span>
      {renderPixelField('borderRadius', '8')}
    </label>
  );

  const border = selected && (
    <CloudVisualBorderFields
      selected={selected} syncVersion={syncVersion} copy={copy} disabled={disabled}
      coalesceFor={coalesceFor} onApplyPatch={onApplyPatch} onPreviewColor={onPreviewColor}
      radiusField={quick ? undefined : radius}
    />
  );

  function renderSpacing(prop: 'padding' | 'margin') {
    return selected && (
      <VisualSpacingField
        key={`${selected.selector}:${syncVersion}:${prop}`}
        property={prop}
        value={selected.styles[prop]}
        copy={copy}
        disabled={disabled}
        onChange={(value, side) => onApplyPatch(
          { [prop]: value }, { coalesceKey: coalesceFor(side ? `${prop}-${side}` : prop) },
        )}
      />
    );
  }

  const notices = (
    <>
      {!writable && (
        <span className={styles.badge} role="status">{copy.readOnlyNotice}</span>
      )}

      {agentBusy && (
        <p className={styles.notice} role="status">{copy.agentBusyNotice}</p>
      )}

      {conflict && writable && (
        <div className={styles.conflictBox} role="alert">
          <p>{copy.conflictNotice}</p>
          <div className={styles.row}>
            <Button variant="primary" size="sm"
              type="button"
              disabled={disabled || saving}
              onClick={() => onSave(true)}
            >
              {copy.overwrite}
            </Button>
            <Button variant="ghost" size="xs"
              type="button"
              disabled={saving}
              onClick={onDiscard}
            >
              {copy.discardAndReload}
            </Button>
          </div>
        </div>
      )}
    </>
  );

  const deleteBlocked = selected?.canDelete === false;
  const showRetry = dirty && saveFailed && !conflict;
  const actions = writable && ((!quick && selected) || showRetry) && (
    <div className={styles.visualPanelActions}>
      {!quick && selected && (
        <CloudToolbarButton label={deleteBlocked ? copy.cannotDeleteLastEl : copy.deleteEl}
          icon={<RiDeleteBinLine />} data-testid="cloud-visual-delete-button"
          disabled={disabled || deleteBlocked} onClick={() => onApplyPatch({ delete: true })} />
      )}
      {showRetry && (
        <Button variant="secondary" size="sm" type="button" disabled={disabled || saving} onClick={() => onSave(false)}>
          {copy.retrySave}
        </Button>
      )}
    </div>
  );

  if (quick) {
    return (
      <CloudVisualQuickBar
        quick={quick} selected={selected} copy={copy} disabled={disabled} onApplyPatch={onApplyPatch}
        textColor={renderColorField('color')} background={renderColorField('backgroundColor')}
        fontSize={{
          value: styleDrafts.fontSize,
          input: renderPixelField('fontSize', '16'),
          onPick: size => handleCssTextChange('fontSize', `${size}px`),
        }}
        radius={radius} border={border}
        upload={upload} link={link} opacity={opacity} padding={renderSpacing('padding')}
      >
        {notices}
        {urlError && <p className={styles.visualError} role="alert">{urlError}</p>}
        {quick.showSelectionHint && !selected && !actions && writable && !agentBusy && !conflict && (
          <span className={styles.visualEmpty}>{copy.empty}</span>
        )}
        {actions}
      </CloudVisualQuickBar>
    );
  }

  const fields = (
    <div className={styles.visualScroll} ref={scrollRef}>
      {notices}

      {!selected ? (
        <p className={styles.visualEmpty}>{copy.empty}</p>
      ) : (
        <div className={styles.visualBody}>
          {writable && selected.canDelete === false && (
            <p className={styles.notice} role="status" data-testid="cloud-visual-last-element-notice">
              {copy.cannotDeleteLastEl}
            </p>
          )}

          {selected.isTextEditable && !selected.isImage && (
            <label className={styles.visualField}>
              <span>{copy.text}</span>
              <FieldTextarea
                ref={textAreaRef}
                aria-label={copy.text}
                placeholder={copy.dblClickHint}
                rows={3}
                disabled={disabled}
                value={textDraft}
                onChange={e => {
                  const nextVal = e.target.value;
                  setTextDraft(nextVal);
                  // Keep sole direct text node alive on mixed icon+text controls while user clears to retype.
                  if (selected.hasElementChildren && !nextVal.trim()) return;
                  onApplyPatch({ text: nextVal }, { coalesceKey: coalesceFor('text') });
                }}
                onBlur={() => {
                  if (selected.hasElementChildren && !textDraft.trim()) setTextDraft(selected.text);
                }}
              />
            </label>
          )}

          {selected.isImage && (
            <div className={styles.visualField}>
              <label htmlFor={imgSrcId}>{copy.imageUrl}</label>
              <CloudFieldInput
                id={imgSrcId}
                type="text"
                disabled={disabled || uploadingImage}
                value={imageSrcDraft}
                placeholder={copy.imagePlaceholder}
                onChange={e => {
                  const nextVal = e.target.value;
                  setImageSrcDraft(nextVal);
                  if (!nextVal.trim()) {
                    setUrlError(null);
                    onApplyPatch({ imageSrc: '' }, { coalesceKey: coalesceFor('imageSrc') });
                    return;
                  }
                  const safe = sanitizeVisualImageSrc(nextVal);
                  if (safe === null) {
                    setUrlError(copy.badImageUrl);
                    return;
                  }
                  setUrlError(null);
                  onApplyPatch({ imageSrc: safe }, { coalesceKey: coalesceFor('imageSrc') });
                }}
              />
              {upload}
              <label htmlFor={imgAltId}>{copy.altText}</label>
              <CloudFieldInput
                id={imgAltId}
                type="text"
                disabled={disabled}
                value={imageAltDraft}
                onChange={e => {
                  const nextVal = e.target.value;
                  setImageAltDraft(nextVal);
                  onApplyPatch({ imageAlt: nextVal }, { coalesceKey: coalesceFor('imageAlt') });
                }}
              />
            </div>
          )}

          {link}

          {urlError && <p className={styles.visualError} role="alert">{urlError}</p>}

          <div className={styles.visualGrid}>
            <CloudVisualFontFamilyField selected={selected} copy={copy} disabled={disabled} onApplyPatch={onApplyPatch} />
            <div className={styles.visualColors}>{renderColorField('color')}</div>
            <label className={styles.visualField}>
              <span>{copy.fontSize}</span>
              {renderPixelField('fontSize', '16')}
            </label>

            <div className={styles.visualField}>
              <span>{copy.fontWeight}</span>
              {Select ? (
                <Select label={copy.fontWeight} appearance="boxed" disabled={disabled}
                  value={selected.styles.fontWeight}
                  options={[
                    { value: '', label: copy.defaultWeight },
                    ...['400', '500', '600', '700', '800'].map(value => ({ value, label: value })),
                  ]}
                  onCommit={fontWeight => onApplyPatch({ fontWeight })}
                />
              ) : <span>{selected.styles.fontWeight || copy.defaultWeight}</span>}
            </div>

            <label className={styles.visualField}>
              <span>{copy.lineHeight}</span>
              {renderPixelField('lineHeight', '24')}
            </label>

            <CloudVisualTypographyExtras
              selected={selected} syncVersion={syncVersion} copy={copy} disabled={disabled}
              coalesceFor={coalesceFor} onApplyPatch={onApplyPatch}
            />

            <div className={styles.visualField}>
              <span>{copy.textAlign}</span>
              <div className={styles.alignment} role="group" aria-label={copy.textAlign}>
                {([
                  ['left', copy.alignLeft, RiAlignLeft],
                  ['center', copy.alignCenter, RiAlignCenter],
                  ['right', copy.alignRight, RiAlignRight],
                ] as const).map(([align, label, Icon]) => (
                  <CloudToolbarButton
                    key={align} icon={<Icon />} label={label}
                    type="button"
                    aria-pressed={selected.styles.textAlign === align}
                    disabled={disabled}
                    onClick={() => onApplyPatch({ textAlign: align })}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className={styles.visualGrid}>
            <div className={styles.visualColors}>{renderColorField('backgroundColor')}</div>
            {border}
            {opacity}
          </div>
          <div className={styles.visualGrid}>
            {renderSpacing('padding')}
            {renderSpacing('margin')}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <aside ref={panelRef} className={styles.visualPanel} data-testid="cloud-visual-edit-panel" aria-label={copy.title}>
      <div className={styles.visualPanelHeader}>
        <div {...handleProps} className={styles.visualHandle} role="group" tabIndex={0}
          aria-label={copy.movePanel} aria-keyshortcuts="ArrowUp ArrowRight ArrowDown ArrowLeft"
          data-testid="cloud-visual-panel-handle">
          <RiDraggable size={16} aria-hidden="true" />
          <strong className={styles.visualElLabel} dir="auto">{selected?.label || copy.title}</strong>
          {dirty && <span className={styles.badge} data-testid="cloud-visual-dirty-badge">{copy.unsaved}</span>}
        </div>
        <CloudToolbarButton data-visual-collapse="" label={t('common.close')} icon={<RiCloseLine />} onClick={onClose} />
      </div>
      {fields}
      {actions}
    </aside>
  );
}
