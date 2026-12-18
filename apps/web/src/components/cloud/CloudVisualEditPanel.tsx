import { Input, Select, Textarea } from '@open-design/components';
import { Breadcrumb, BreadcrumbList, BreadcrumbItem, BreadcrumbPage, BreadcrumbSeparator } from 'open-design-ui/breadcrumb';
import { Button } from 'open-design-ui/button';
import {
  RiAlignCenter, RiAlignLeft, RiAlignRight, RiArrowGoBackLine, RiArrowGoForwardLine,
  RiArrowUpLine, RiDeleteBinLine, RiUploadLine,
} from 'open-design-ui/icons';
import { Slider } from 'open-design-ui/slider';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import {
  cssColorToHex,
  formatVisualColorInput,
  isCssPropertyValueAccepted,
  sanitizeVisualHref,
  sanitizeVisualImageSrc,
  type CloudVisualPatch,
  type CloudVisualSelectedElement,
  type CloudVisualStyleProp,
} from '../../edit-mode/cloud-visual-engine';
import { useI18n } from '../../i18n';
import { getCloudVisualEditCopy } from './visual-edit-copy';
import styles from './CloudEditor.module.css';

export interface CloudVisualApplyOptions {
  coalesceKey?: string;
  target?: { selector: string; elementId?: string };
}

export interface CloudVisualEditPanelProps {
  selected: CloudVisualSelectedElement | null;
  syncVersion: number;
  writable: boolean;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  saving: boolean;
  conflict: boolean;
  busy: boolean;
  agentBusy?: boolean;
  onApplyPatch: (patch: CloudVisualPatch, options?: CloudVisualApplyOptions) => void;
  onSelectAncestor: (selector: string, elementId?: string) => void;
  onUploadImage: (file: File) => Promise<string | null>;
  onUndo: () => void;
  onRedo: () => void;
  onSave: (overwrite?: boolean) => void;
  onDiscard: () => void;
  children?: React.ReactNode;
}

type EditableCssDraftProp =
  | 'color'
  | 'backgroundColor'
  | 'fontSize'
  | 'lineHeight'
  | 'borderRadius'
  | 'opacity'
  | 'padding'
  | 'margin';

type StyleDraftMap = Record<EditableCssDraftProp, string>;

function buildStyleDrafts(el: CloudVisualSelectedElement | null): StyleDraftMap {
  if (!el) {
    return {
      color: '',
      backgroundColor: '',
      fontSize: '',
      lineHeight: '',
      borderRadius: '',
      opacity: '',
      padding: '',
      margin: '',
    };
  }
  return {
    color: formatVisualColorInput(el.styles.color),
    backgroundColor: formatVisualColorInput(el.styles.backgroundColor),
    fontSize: el.styles.fontSize,
    lineHeight: el.styles.lineHeight,
    borderRadius: el.styles.borderRadius,
    opacity: el.styles.opacity,
    padding: el.styles.padding,
    margin: el.styles.margin,
  };
}

export function CloudVisualEditPanel({
  selected,
  syncVersion,
  writable,
  dirty,
  canUndo,
  canRedo,
  saving,
  conflict,
  busy,
  agentBusy = false,
  onApplyPatch,
  onSelectAncestor,
  onUploadImage,
  onUndo,
  onRedo,
  onSave,
  onDiscard,
  children,
}: CloudVisualEditPanelProps) {
  const { locale } = useI18n();
  const copy = getCloudVisualEditCopy(locale);
  const idPrefix = useId();
  const imgSrcId = `${idPrefix}-img-src`;
  const imgAltId = `${idPrefix}-img-alt`;
  const hrefId = `${idPrefix}-href`;
  const colorId = `${idPrefix}-color`;
  const bgId = `${idPrefix}-bg`;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const [uploadingImage, setUploadingImage] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState(selected?.text ?? '');
  const [imageAltDraft, setImageAltDraft] = useState(selected?.imageAlt ?? '');
  const [hrefDraft, setHrefDraft] = useState(selected?.href ?? '');
  const [imageSrcDraft, setImageSrcDraft] = useState(selected?.imageSrc ?? '');
  const [styleDrafts, setStyleDrafts] = useState<StyleDraftMap>(() => buildStyleDrafts(selected));

  // Sync all local input drafts whenever selection changes or an external state transition
  // (Undo / Redo / Discard / Save / iframe computed-style hydration) increments `syncVersion`.
  useEffect(() => {
    setTextDraft(selected?.text ?? '');
    setImageAltDraft(selected?.imageAlt ?? '');
    setHrefDraft(selected?.href ?? '');
    setImageSrcDraft(selected?.imageSrc ?? '');
    setStyleDrafts(buildStyleDrafts(selected));
    setUrlError(null);
    // Intentionally keyed on element identity + explicit syncVersion so typing invalid/intermediate
    // CSS values or whitespace never snaps back on keystrokes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.selector, selected?.elementId, syncVersion]);

  const opacity = styleDrafts.opacity.trim();
  const alpha = opacity.endsWith('%') ? Number(opacity.slice(0, -1)) / 100 : Number(opacity || '1');
  const disabled = !writable || saving || agentBusy;

  function coalesceFor(field: string): string | undefined {
    return selected ? `${selected.selector}:${field}` : undefined;
  }

  function handleCssTextChange(prop: EditableCssDraftProp, rawValue: string) {
    setStyleDrafts(prev => ({ ...prev, [prop]: rawValue }));
    const trimmed = rawValue.trim();
    if (!trimmed) {
      onApplyPatch({ [prop]: '' }, { coalesceKey: coalesceFor(prop) });
      return;
    }
    if (isCssPropertyValueAccepted(prop as CloudVisualStyleProp, trimmed)) {
      onApplyPatch({ [prop]: trimmed }, { coalesceKey: coalesceFor(prop) });
    }
  }

  function handleCssTextBlur(prop: EditableCssDraftProp) {
    if (!selected) return;
    const trimmed = styleDrafts[prop].trim();
    if (!trimmed) {
      onApplyPatch({ [prop]: '' }, { coalesceKey: coalesceFor(prop) });
      return;
    }
    if (isCssPropertyValueAccepted(prop as CloudVisualStyleProp, trimmed)) {
      onApplyPatch({ [prop]: trimmed }, { coalesceKey: coalesceFor(prop) });
      return;
    }
    const fallback = prop === 'color' || prop === 'backgroundColor'
      ? formatVisualColorInput(selected.styles[prop])
      : selected.styles[prop];
    setStyleDrafts(prev => ({ ...prev, [prop]: fallback }));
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

  return (
    <div className={styles.visualPanel} data-testid="cloud-visual-edit-panel">
      <div className={styles.visualHeader}>
        <div className={styles.row}>
          <strong>{copy.title}</strong>
          {dirty && <span className={styles.badge} data-testid="cloud-visual-dirty-badge">{copy.unsaved}</span>}
        </div>
        {writable && (
          <div className={styles.row}>
            <Button variant="ghost" size="xs"
              type="button"
              aria-label={copy.undo}
              title={copy.undo} icon={<RiArrowGoBackLine />}
              disabled={!canUndo || disabled}
              onClick={onUndo}
            />
            <Button variant="ghost" size="xs"
              type="button"
              aria-label={copy.redo}
              title={copy.redo} icon={<RiArrowGoForwardLine />}
              disabled={!canRedo || disabled}
              onClick={onRedo}
            />
          </div>
        )}
      </div>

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
              disabled={disabled}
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

      {!selected ? (
        <p className={styles.visualEmpty}>{copy.empty}</p>
      ) : (
        <div className={styles.visualBody}>
          <div className={styles.visualElHeader}>
            <div className={styles.row}>
              <span className={styles.badge}>&lt;{selected.tagName}&gt;</span>
              <span className={styles.visualElLabel} title={selected.label}>{selected.label}</span>
            </div>
            {writable && (
              <Button variant="ghost" size="xs" icon={<RiDeleteBinLine />}
                aria-label={copy.deleteEl} title={copy.deleteEl} disabled={disabled}
                onClick={() => onApplyPatch({ delete: true })} />
            )}
          </div>

          {selected.ancestors.length > 0 && (
            <Breadcrumb className={styles.visualBreadcrumb} aria-label={copy.hierarchy}>
              <BreadcrumbList>
                {selected.ancestors.map((anc, idx) => (
                  <Fragment key={`${anc.selector}-${idx}`}>
                    <BreadcrumbItem>
                      <Button variant="ghost" size="xs" disabled={saving || agentBusy}
                        title={anc.label} onClick={() => onSelectAncestor(anc.selector, anc.elementId)}>
                        <span>{anc.label}</span>
                      </Button>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator />
                  </Fragment>
                ))}
                <BreadcrumbItem><BreadcrumbPage>{selected.tagName}</BreadcrumbPage></BreadcrumbItem>
              </BreadcrumbList>
              <Button size="xs" variant="ghost" icon={<RiArrowUpLine />} aria-label={copy.selectParent}
                title={copy.selectParent} disabled={saving || agentBusy}
                onClick={() => {
                  const parent = selected.ancestors[selected.ancestors.length - 1]!;
                  onSelectAncestor(parent.selector, parent.elementId);
                }} />
            </Breadcrumb>
          )}

          {selected.isTextEditable && !selected.isImage && (
            <label className={styles.visualField}>
              <span>{copy.text}</span>
              <Textarea
                aria-label={copy.text}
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
                  if (selected.hasElementChildren && !textDraft.trim()) {
                    setTextDraft(selected.text);
                  }
                }}
              />
            </label>
          )}

          {selected.isImage && (
            <div className={styles.visualField}>
              <label htmlFor={imgSrcId}>{copy.imageUrl}</label>
              <Input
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
              {writable && (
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
              )}
              <label htmlFor={imgAltId}>{copy.altText}</label>
              <Input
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

          {selected.isLinkOrButton && (
            <div className={styles.visualField}>
              <label htmlFor={hrefId}>{copy.linkUrl}</label>
              <Input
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
          )}

          {urlError && <p className={styles.visualError} role="alert">{urlError}</p>}

          <div className={styles.visualGrid}>
            <div className={styles.visualField}>
              <label htmlFor={colorId}>{copy.textColor}</label>
              <div className={styles.colorRow}>
                <input
                  type="color"
                  aria-label={copy.textColor}
                  disabled={disabled}
                  value={cssColorToHex(styleDrafts.color || selected.styles.color, '#111111')}
                  onChange={e => {
                    const nextVal = e.target.value;
                    setStyleDrafts(prev => ({ ...prev, color: nextVal }));
                    onApplyPatch({ color: nextVal }, { coalesceKey: coalesceFor('color') });
                  }}
                />
                <Input
                  id={colorId}
                  type="text"
                  disabled={disabled}
                  value={styleDrafts.color}
                  onChange={e => handleCssTextChange('color', e.target.value)}
                  onBlur={() => handleCssTextBlur('color')}
                />
              </div>
            </div>

            <div className={styles.visualField}>
              <label htmlFor={bgId}>{copy.bgColor}</label>
              <div className={styles.colorRow}>
                <input
                  type="color"
                  aria-label={copy.bgColor}
                  disabled={disabled}
                  value={cssColorToHex(styleDrafts.backgroundColor || selected.styles.backgroundColor, '#ffffff')}
                  onChange={e => {
                    const nextVal = e.target.value;
                    setStyleDrafts(prev => ({ ...prev, backgroundColor: nextVal }));
                    onApplyPatch({ backgroundColor: nextVal }, { coalesceKey: coalesceFor('backgroundColor') });
                  }}
                />
                <Input
                  id={bgId}
                  type="text"
                  disabled={disabled}
                  value={styleDrafts.backgroundColor}
                  onChange={e => handleCssTextChange('backgroundColor', e.target.value)}
                  onBlur={() => handleCssTextBlur('backgroundColor')}
                />
              </div>
            </div>

          </div>
          <div className={styles.visualGrid}>
            <label className={styles.visualField}>
              <span>{copy.fontSize}</span>
              <Input
                type="text"
                disabled={disabled}
                placeholder="16px"
                value={styleDrafts.fontSize}
                onChange={e => handleCssTextChange('fontSize', e.target.value)}
                onBlur={() => handleCssTextBlur('fontSize')}
              />
            </label>

            <label className={styles.visualField}>
              <span>{copy.fontWeight}</span>
              <Select
                disabled={disabled}
                value={selected.styles.fontWeight}
                onChange={e => onApplyPatch({ fontWeight: e.target.value })}
              >
                <option value="">{copy.defaultWeight}</option>
                <option value="400">400</option>
                <option value="500">500</option>
                <option value="600">600</option>
                <option value="700">700</option>
                <option value="800">800</option>
              </Select>
            </label>

            <div className={`${styles.visualField} ${styles.visualFull}`}>
              <span>{copy.textAlign}</span>
              <div className={styles.row} role="group" aria-label={copy.textAlign}>
                {([
                  ['left', copy.alignLeft, RiAlignLeft],
                  ['center', copy.alignCenter, RiAlignCenter],
                  ['right', copy.alignRight, RiAlignRight],
                ] as const).map(([align, label, Icon]) => (
                  <Button variant="ghost" size="xs"
                    key={align} icon={<Icon />} aria-label={label} title={label}
                    type="button"
                    aria-pressed={selected.styles.textAlign === align}
                    disabled={disabled}
                    onClick={() => onApplyPatch({ textAlign: align })}
                  />
                ))}
              </div>
            </div>

            <label className={styles.visualField}>
              <span>{copy.lineHeight}</span>
              <Input
                type="text"
                disabled={disabled}
                placeholder="1.5"
                value={styleDrafts.lineHeight}
                onChange={e => handleCssTextChange('lineHeight', e.target.value)}
                onBlur={() => handleCssTextBlur('lineHeight')}
              />
            </label>

            <label className={styles.visualField}>
              <span>{copy.borderRadius}</span>
              <Input
                type="text"
                disabled={disabled}
                placeholder="8px"
                value={styleDrafts.borderRadius}
                onChange={e => handleCssTextChange('borderRadius', e.target.value)}
                onBlur={() => handleCssTextBlur('borderRadius')}
              />
            </label>
          </div>
          <div className={styles.visualGrid}>
            <label className={styles.visualField}>
              <span>{copy.padding}</span>
              <Input
                type="text"
                disabled={disabled}
                placeholder="12px 16px"
                value={styleDrafts.padding}
                onChange={e => handleCssTextChange('padding', e.target.value)}
                onBlur={() => handleCssTextBlur('padding')}
              />
            </label>

            <label className={styles.visualField}>
              <span>{copy.margin}</span>
              <Input
                type="text"
                disabled={disabled}
                placeholder="0px"
                value={styleDrafts.margin}
                onChange={e => handleCssTextChange('margin', e.target.value)}
                onBlur={() => handleCssTextBlur('margin')}
              />
            </label>

            <div className={styles.visualFull}>
              <span>{copy.opacity}</span>
              <div className={styles.opacity}>
                <Slider label={copy.opacity} min={0} max={100}
                  value={Number.isFinite(alpha) ? Math.round(Math.min(1, Math.max(0, alpha)) * 100) : 100}
                  disabled={disabled} onCommit={value => handleCssTextChange('opacity', String(value / 100))} />
                <Input aria-label={copy.opacity} type="text" disabled={disabled} placeholder="1"
                  value={styleDrafts.opacity} onChange={e => handleCssTextChange('opacity', e.target.value)}
                  onBlur={() => handleCssTextBlur('opacity')} />
              </div>
            </div>
          </div>
        </div>
      )}

      {children}
      {writable && (
        <div className={styles.visualFooter}>
          <Button variant="ghost" size="xs"
            type="button"
            disabled={!dirty || saving}
            onClick={onDiscard}
          >
            {copy.discard}
          </Button>
          <Button variant="primary" size="sm"
            type="button"
            disabled={!dirty || disabled || conflict}
            onClick={() => onSave(false)}
          >
            {busy ? copy.retrySave : copy.saveVersion}
          </Button>
        </div>
      )}
    </div>
  );
}
