import { Button } from 'open-design-ui/button';
import {
  RiAlignCenter, RiAlignLeft, RiAlignRight, RiArrowDownSLine, RiBold, RiCheckLine, RiContrastDropLine,
  RiEqualizerLine, RiLayoutLine, RiLink, RiMessage3Line, RiRectangleLine, RiRoundedCorner,
} from 'open-design-ui/icons';
import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { resolveVisualTarget, type CloudVisualPatch, type CloudVisualSelectedElement } from '../../edit-mode/cloud-visual-engine';
import { CloudTooltip } from './CloudTooltip';
import { CloudToolbarButton, CloudToolbarMenu, useCloudToolbar } from './CloudToolbarButton';
import { CloudVisualFontFamilyField, CloudVisualTextStyleButtons } from './CloudVisualExtraFields';
import { visiblePreviewRect } from './preview-screenshot';
import type { CloudVisualEditStrings } from './visual-edit-copy';
import styles from './CloudEditor.module.css';

export interface QuickProperties {
  previewRef: RefObject<{ getIframe(): HTMLIFrameElement | null } | null>;
  surfaceRef: RefObject<HTMLElement | null>;
  scale: number;
  showSelectionHint: boolean;
  comment?: { label: string; onClick: () => void };
  onExpand: () => void;
}

// The iframe scrolls independently of the zoomed stage. Keep editor controls at UI scale
// and follow the live selection without refreshing the inspector's input drafts on scroll.
function useQuickPosition({ previewRef, surfaceRef, scale }: QuickProperties, selected: CloudVisualSelectedElement | null) {
  const layerRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const layer = layerRef.current;
    const bar = barRef.current;
    const footer = footerRef.current;
    const surface = surfaceRef.current;
    const frame = previewRef.current?.getIframe();
    if (!layer || !surface || !frame) return;
    const doc = frame.contentDocument;
    const target = doc && selected && resolveVisualTarget(doc, selected.selector, selected.elementId);
    const win = doc?.defaultView;
    const fit = () => {
      const clip = visiblePreviewRect(frame, surface);
      if (!clip) return;
      const gap = 8;
      const width = clip.width * scale;
      const height = clip.height * scale;
      Object.assign(layer.style, {
        left: clip.x + 'px', top: clip.y + 'px', width: width + 'px', height: height + 'px',
      });
      if (!bar || !selected) return;
      const rect = target?.getBoundingClientRect() ?? selected.rect;
      const x = (rect.x - clip.x) * scale;
      const y = (rect.y - clip.y) * scale;
      const right = x + rect.width * scale;
      const bottom = y + rect.height * scale;
      bar.style.visibility = bottom < 0 || right < 0 || y > height || x > width ? 'hidden' : '';
      const above = y - gap - bar.offsetHeight;
      const below = bottom + gap;
      const limit = height - bar.offsetHeight - gap - (footer?.offsetHeight ?? 0) - gap;
      const top = above >= gap ? above : below <= limit ? below : gap;
      bar.style.left = Math.max(gap, Math.min((x + right - bar.offsetWidth) / 2, width - bar.offsetWidth - gap)) + 'px';
      bar.style.top = Math.max(gap, Math.min(top, limit)) + 'px';
    };
    fit();
    const observer = new ResizeObserver(fit);
    for (const element of [frame, surface, target, bar, footer]) if (element) observer.observe(element);
    surface.addEventListener('scroll', fit, { passive: true });
    win?.addEventListener('scroll', fit, { passive: true, capture: true });
    return () => {
      observer.disconnect();
      surface.removeEventListener('scroll', fit);
      win?.removeEventListener('scroll', fit, true);
    };
  }, [previewRef, surfaceRef, scale, selected]);
  return { layerRef, barRef, footerRef };
}

function QuickField({ label, icon, disabled, children }: {
  label: string; icon: ReactElement; disabled: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const PanelPopover = useCloudToolbar()?.PanelPopover;
  if (!PanelPopover) return null;
  return (
    <PanelPopover label={label} tooltip={label} open={open} onOpenChange={setOpen}
      trigger={<Button variant="ghost" size="xs" type="button" aria-label={label} disabled={disabled} icon={icon} />}>
      <div className={styles.quickField}>{children}</div>
    </PanelPopover>
  );
}

const fontSizes = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 96, 112, 128];

interface FontSizeField {
  value: string;
  input: ReactNode;
  onPick: (size: number) => void;
}

// The host mounts the portaled list after the trigger has opened.
function revealCurrentSize(list: HTMLDivElement | null) {
  list?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
}

function QuickFontSize({ label, disabled, value, input, onPick }: FontSizeField & {
  label: string; disabled: boolean;
}) {
  const PanelPopover = useCloudToolbar()?.PanelPopover;
  const [open, setOpen] = useState(false);
  const display = value.replace(/px$/, '');
  const current = value.endsWith('px') ? Number(display) : null;
  if (!PanelPopover) return input;
  return (
    <PanelPopover label={label} open={open} onOpenChange={setOpen} trigger={
      <Button variant="ghost" size="xs" type="button" className={styles.quickSizeTrigger}
        aria-label={label} aria-description={value} disabled={disabled}>
        <span className="truncate">{display || '16'}</span>
      </Button>
    }>
      <div className={styles.quickSizePicker} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) setOpen(false);
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, button'));
        const index = controls.indexOf(event.target as HTMLElement);
        controls[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
      }}>
        {input}
        <div ref={revealCurrentSize} className={styles.quickSizeList}>
          {fontSizes.map(size => (
            <Button key={size} variant="plain" type="button" data-menu-row="" disabled={disabled}
              aria-current={current === size} onClick={() => {
                onPick(size);
                setOpen(false);
              }}>
              {size}
              {current === size && <RiCheckLine size={16} aria-hidden="true" />}
            </Button>
          ))}
        </div>
      </div>
    </PanelPopover>
  );
}

interface QuickBarProps {
  quick: QuickProperties;
  selected: CloudVisualSelectedElement | null;
  copy: CloudVisualEditStrings;
  disabled: boolean;
  onApplyPatch: (patch: CloudVisualPatch) => void;
  fontSize: FontSizeField;
  textColor: ReactNode;
  background: ReactNode;
  radius: ReactNode;
  upload: ReactNode;
  link: ReactNode;
  opacity: ReactNode;
  border: ReactNode;
  padding: ReactNode;
  children: ReactNode;
}

export function CloudVisualQuickBar({
  quick, selected, copy, disabled, onApplyPatch, fontSize, textColor, background, radius, upload,
  link, opacity, border, padding, children,
}: QuickBarProps) {
  const { layerRef, barRef, footerRef } = useQuickPosition(quick, selected);
  const MenuItem = useCloudToolbar()?.MenuItem;
  const swatch = (label: string, field: ReactNode) => (
    <CloudTooltip label={label}><span className={styles.quickSwatch}>{field}</span></CloudTooltip>
  );
  // A heading split by <br> or styled spans can still be formatted as a whole,
  // even when the editor cannot safely replace its text with one string.
  const text = selected && !selected.isLinkOrButton && !selected.isImage && (
    (selected.isTextEditable && !!selected.text.trim()) || /^(h[1-6]|p|blockquote|li|label|strong|em|small|code|pre)$/.test(selected.tagName)
  );
  const weight = selected?.styles.fontWeight;
  const bold = weight === 'bold' || Number(weight) >= 600;
  const alignments = [
    ['left', copy.alignLeft, RiAlignLeft],
    ['center', copy.alignCenter, RiAlignCenter],
    ['right', copy.alignRight, RiAlignRight],
  ] as const;
  const Align = alignments.find(([value]) => value === selected?.styles.textAlign)?.[2] ?? RiAlignLeft;

  return (
    <div ref={layerRef} className={styles.quickViewport}>
      {selected && (
        <div ref={barRef} className={styles.quickBar} role="group" aria-label={copy.title}
          data-testid="cloud-visual-quick-bar" key={selected.selector}>
          {selected.isImage ? (
            <>
              {upload}
              <QuickField label={copy.opacity} icon={<RiContrastDropLine />} disabled={disabled}>{opacity}</QuickField>
            </>
          ) : selected.isLinkOrButton ? (
            <>
              {swatch(copy.textColor, textColor)}
              {swatch(copy.bgColor, background)}
              <QuickField label={copy.linkUrl} icon={<RiLink />} disabled={disabled}>{link}</QuickField>
            </>
          ) : text ? (
            <>
              <CloudVisualFontFamilyField selected={selected} copy={copy} disabled={disabled} onApplyPatch={onApplyPatch} />
              <QuickFontSize label={copy.fontSize} disabled={disabled} {...fontSize} />
              <span className={styles.quickDivider} />
              <CloudToolbarButton label={copy.bold} icon={<RiBold />} disabled={disabled} aria-pressed={bold}
                onClick={() => onApplyPatch({ fontWeight: bold ? '400' : '700' })} />
              <div className={styles.quickStyles}>
                <CloudVisualTextStyleButtons selected={selected} copy={copy} disabled={disabled} onApplyPatch={onApplyPatch} />
              </div>
              {swatch(copy.textColor, textColor)}
              {MenuItem && (
                <CloudToolbarMenu label={copy.textAlign} trigger={
                  <Button size="xs" type="button" variant="ghost" disabled={disabled} aria-label={copy.textAlign}>
                    <Align size={16} /><RiArrowDownSLine size={14} />
                  </Button>
                }>
                  {alignments.map(([align, label, Icon]) => (
                    <MenuItem key={align} icon={<Icon />} aria-current={selected.styles.textAlign === align}
                      onClick={() => onApplyPatch({ textAlign: align })}>{label}</MenuItem>
                  ))}
                </CloudToolbarMenu>
              )}
            </>
          ) : (
            <>
              {swatch(copy.bgColor, background)}
              <QuickField label={copy.borderWidth} icon={<RiRectangleLine />} disabled={disabled}>{border}</QuickField>
              <QuickField label={copy.padding} icon={<RiLayoutLine />} disabled={disabled}>{padding}</QuickField>
            </>
          )}
          {!text && (
            <QuickField label={copy.borderRadius} icon={<RiRoundedCorner />} disabled={disabled}>{radius}</QuickField>
          )}
          <span className={styles.quickDivider} />
          {quick.comment && (
            <CloudToolbarButton label={quick.comment.label} icon={<RiMessage3Line />}
              data-testid="cloud-visual-comment" onClick={quick.comment.onClick} />
          )}
          <CloudToolbarButton label={copy.moreProperties} icon={<RiEqualizerLine />}
            data-testid="cloud-visual-more" onClick={quick.onExpand} />
        </div>
      )}
      <div ref={footerRef} className={styles.quickFooter} data-testid="cloud-visual-quick-footer">{children}</div>
    </div>
  );
}
