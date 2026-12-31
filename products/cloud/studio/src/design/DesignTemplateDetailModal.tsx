import '../../../packages/design-system/studio/media-detail.css';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { RemixIcon } from '../icons/RemixIcons';
import {
  designViewports, findDesignScenario,
  type DesignTemplateSummary, type DesignViewportId,
} from '../../../shared/design-project';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import { useV2RouteContext } from '../router/V2RouteContext';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract';
import type { V2WorkType } from '../../../tracking/v2/enums';
import './design.css';
import './designTemplateOverlay.css';
import { RiArrowLeftLine, RiArrowRightLine, RiArrowRightUpLine, RiCloseLine, RiExternalLinkLine, RiFolderAddLine, RiLoader4Line, RiSparkling2Line, RiSparklingLine } from 'open-design-ui/icons';

function designScenarioToWorkType(scenario: string | undefined): V2WorkType {
  switch (scenario) {
    case 'mobile-app':
    case 'prototype':
      return 'prototype';
    case 'web-clone':
      return 'website';
    case 'deck':
      return 'ppt';
    default:
      return 'design';
  }
}

/**
 * Full-screen Design template detail view aligned with Motion's Template Detail layout:
 * large interactive live HTML preview stage on the left, structured metadata and
 * Remix / Copy-to-Agent actions on the right, plus Previous / Next template navigation.
 */
export function DesignTemplateDetailModal({
  templates,
  index,
  remixing,
  studioActions = false,
  onNavigate,
  onClose,
  onRemix,
  onUseWithAgent,
}: {
  templates: DesignTemplateSummary[];
  index: number;
  remixing?: boolean;
  studioActions?: boolean;
  onNavigate: (nextIndex: number) => void;
  onClose: () => void;
  onRemix: (template: DesignTemplateSummary) => void;
  onUseWithAgent: (template: DesignTemplateSummary) => Promise<string | null> | void;
}) {
  const { t } = useI18n();
  const routeCtx = useV2RouteContext({ page: 'template_detail', studio: 'design', workType: 'design' });
  const template = templates[index] ?? null;
  const total = templates.length;
  const popupRef = useRef<HTMLDivElement>(null);
  const [viewportId, setViewportId] = useState<DesignViewportId>('desktop');
  const closedByButtonRef = useRef(false);
  const closedByEscapeRef = useRef(false);

  useEffect(() => {
    if (!template) return;
    closedByButtonRef.current = false;
    closedByEscapeRef.current = false;
    setViewportId(template.scenario === 'mobile-app' ? 'mobile' : 'desktop');
    if (routeCtx.suppressed) return;
    const templateId = sanitizeV2EntityId(template.id);
    trackV2ElementViewed({
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'template_detail',
      element: 'detail',
      ...(templateId ? { template_id: templateId } : {}),
    }, {
      viewKey: `design_template_detail:${routeCtx.page}:${templateId ?? template.id}`,
      studio: routeCtx.studio === 'none' ? 'design' : routeCtx.studio,
      workType: designScenarioToWorkType(template.scenario),
    });
  }, [template?.id, template?.scenario, routeCtx.page, routeCtx.scene, routeCtx.studio, routeCtx.suppressed]);

  useEffect(() => {
    if (!template) return;
    let escapeResetTimer: number | null = null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closedByEscapeRef.current = true;
        if (escapeResetTimer !== null) window.clearTimeout(escapeResetTimer);
        escapeResetTimer = window.setTimeout(() => {
          closedByEscapeRef.current = false;
          escapeResetTimer = null;
        }, 0);
        return;
      }
      if (e.defaultPrevented || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowLeft' && total > 1) onNavigate((index - 1 + total) % total);
      else if (e.key === 'ArrowRight' && total > 1) onNavigate((index + 1) % total);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (escapeResetTimer !== null) window.clearTimeout(escapeResetTimer);
    };
  }, [template, index, total, onNavigate]);

  const dialogRef = useRef<HTMLElement | null>(null);
  const syncPopupRef = useCallback((node: HTMLDivElement | null) => {
    popupRef.current = node;
    if (node && template) {
      const dialog = node.closest<HTMLElement>('[role="dialog"]');
      dialogRef.current = dialog;
      if (dialog) {
        dialog.setAttribute('aria-label', template.title);
        if (studioActions) dialog.setAttribute('data-feedback-modal', '');
        else dialog.removeAttribute('data-feedback-modal');
      }
    } else if (dialogRef.current) {
      dialogRef.current.removeAttribute('aria-label');
      dialogRef.current.removeAttribute('data-feedback-modal');
      dialogRef.current = null;
    }
  }, [template, studioActions]);

  if (!template) return null;

  const templateId = sanitizeV2EntityId(template.id);
  const workType = designScenarioToWorkType(template.scenario);
  const trackClick = (element: string, optionValue?: string) => {
    trackV2ElementClicked({
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'template_detail',
      element,
      ...(templateId ? { template_id: templateId } : {}),
      ...(optionValue ? { option_value: sanitizeSnakeEnum(optionValue) ?? 'other' } : {}),
    }, {
      studio: routeCtx.studio === 'none' ? 'design' : routeCtx.studio,
      workType,
    });
  };
  const scen = findDesignScenario(template.scenario);
  const vp = designViewports.find(v => v.id === viewportId) ?? designViewports[0];

  return (
    <Modal
      open
      title={template.title}
      labels={{ close: t('Dismiss') }}
      footer={null}
      className="om-od-modal-shell om-design-tpl-detail-popup inset-0! top-0! left-0! translate-none! w-screen! h-dvh! max-w-none! max-h-none!"
      onOpenChange={(open) => {
        if (!open) {
          const viaEscape = closedByEscapeRef.current;
          closedByEscapeRef.current = false;
          if (!closedByButtonRef.current) {
            trackClick('dismiss', viaEscape ? 'escape_key' : 'backdrop');
          }
          onClose();
        }
      }}
    >
      <div ref={syncPopupRef} className="om-media-detail-surface om-media-detail-popup" data-feedback-modal={studioActions || undefined}>
          <div className="om-media-detail-grid">
            {/* Left interactive preview stage */}
            <div className="om-media-detail-stage om-design-tpl-stage">
              <div className="om-design-tpl-stage-bar">
                <div className="om-design-segmented">
                  {designViewports.map(item => (
                    <Button
                      key={item.id}
                      type="button"
                      size="xs"
                      variant={viewportId === item.id ? 'secondary' : 'ghost'}
                      icon={<RemixIcon name={item.icon} size={13} />}
                      onClick={() => {
                        trackClick('filter', item.id);
                        setViewportId(item.id);
                      }}
                    >
                      {t(item.label)}
                    </Button>
                  ))}
                </div>
                <Button variant="ghost" size="xs"
                  aria-label={t('Open preview in new tab')}
                  icon={<RiExternalLinkLine size={14} />}
                  onClick={() => {
                    trackClick('open', 'preview_new_tab');
                    window.open(template.previewUrl, '_blank', 'noopener,noreferrer');
                  }}
                />
              </div>

              <div className="om-design-tpl-stage-frame-host">
                <div
                  className="om-design-tpl-stage-frame"
                  style={vp.width ? { width: vp.width, height: vp.height!, maxWidth: '100%', maxHeight: '100%' } : { width: '100%', height: '100%' }}
                >
                  <iframe
                    key={template.id}
                    title={template.title}
                    src={template.previewUrl}
                    sandbox="allow-scripts allow-forms allow-popups"
                    className="om-design-iframe"
                  />
                </div>
                {remixing && (
                  <div className="om-design-tpl-remix-overlay" role="status" aria-live="polite">
                    <div className="om-design-tpl-remix-card">
                      <RiLoader4Line size={20} className="om-busy-icon" />
                      <div className="om-design-tpl-remix-copy">
                        <strong>{t('Creating project from template…')}</strong>
                        <span>{t('Opening the editor automatically once ready')}</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right metadata & actions sidebar */}
            <aside className="om-media-detail-info">
              <div className="om-media-detail-nav">
                <Button variant="ghost" size="xs"
                  aria-label={t('Close')}
                  icon={<RiCloseLine size={18} />}
                  onClick={() => {
                    closedByButtonRef.current = true;
                    trackClick('dismiss', 'close_button');
                    onClose();
                  }}
                />
                <span className="om-design-muted" style={{ marginLeft: 'auto' }}>{index + 1} / {total}</span>
                <Button variant="ghost" size="xs" aria-label={t('Previous template')} disabled={total < 2} icon={<RiArrowLeftLine size={16} />} onClick={() => { trackClick('nav_item', 'prev'); onNavigate((index - 1 + total) % total); }} />
                <Button variant="ghost" size="xs" aria-label={t('Next template')} disabled={total < 2} icon={<RiArrowRightLine size={16} />} onClick={() => { trackClick('nav_item', 'next'); onNavigate((index + 1) % total); }} />
              </div>

              <div className="om-media-detail-body flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <h2 className="om-media-detail-title m-0">{template.title}</h2>
                  {template.description && (
                    <p className="m-0 text-step-13/relaxed text-text-muted">{template.description}</p>
                  )}
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    <span className="om-design-badge">{scen ? t(scen.label) : template.scenario}</span>
                    {template.category && <span className="om-design-badge">{template.category}</span>}
                  </div>
                </div>

                <div className="om-design-tpl-meta-list">
                  <div className="om-design-tpl-meta-row">
                    <span className="om-design-muted">{t('Scenario')}</span>
                    <span>{scen ? t(scen.label) : template.scenario}</span>
                  </div>
                  <div className="om-design-tpl-meta-row">
                    <span className="om-design-muted">{t('Entry file')}</span>
                    <code>{template.entry}</code>
                  </div>
                  {template.tags.length > 0 && (
                    <div className="om-design-tpl-meta-row items-start">
                      <span className="om-design-muted">{t('Tags')}</span>
                      <div className="flex flex-wrap justify-end gap-1">
                        {template.tags.slice(0, 6).map(tag => <span key={tag} className="om-design-badge">{tag}</span>)}
                      </div>
                    </div>
                  )}
                </div>

                {template.examplePrompt && (
                  <div className="om-design-item-card">
                    <span className="om-design-muted text-step-11">{t('Example brief')}</span>
                    <p className="m-0 text-step-12/normal">{template.examplePrompt}</p>
                  </div>
                )}

                {!studioActions && <div className="mt-auto flex flex-col gap-2 border-t border-border pt-3">
                  <Button size="sm" type="button" variant="primary" loading={remixing} disabled={remixing} icon={<RiArrowRightUpLine size={15} />} onClick={() => { trackClick('remix'); onRemix(template); }}>
                    {remixing ? t('Creating project…') : t('Remix')}
                  </Button>
                  <Button size="sm" type="button" variant="secondary" disabled={remixing} icon={<RiSparkling2Line size={15} />} onClick={() => { trackClick('copy_instruction', 'recreate'); void onUseWithAgent(template); }}>
                    {t('Recreate this template')}
                  </Button>
                </div>}
              </div>
              {studioActions && <DesignTemplateActions
                key={template.id}
                popupRef={popupRef}
                remixing={remixing}
                onRecreate={() => { trackClick('copy_instruction', 'recreate'); return onUseWithAgent(template); }}
                onRemix={() => { trackClick('remix'); onRemix(template); }}
              />}
        </aside>
      </div>
    </div>
    </Modal>
  );
}

function DesignTemplateActions({ popupRef, remixing, onRecreate, onRemix }: {
  popupRef: RefObject<HTMLDivElement | null>;
  remixing?: boolean;
  onRecreate: () => Promise<string | null> | void;
  onRemix: () => void;
}) {
  const { t } = useI18n();
  const [copying, setCopying] = useState(false);
  const [manualCopy, setManualCopy] = useState<string | null>(null);
  const copyField = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (manualCopy) copyField.current?.focus();
  }, [manualCopy]);

  const recreate = async () => {
    setCopying(true);
    try {
      setManualCopy(await onRecreate() ?? null);
    } finally {
      setCopying(false);
    }
  };

  return <div className="om-media-detail-footer" role="group" aria-label={t('Template actions')}>
    {manualCopy && <textarea
      ref={copyField}
      className="om-design-textarea mb-2"
      aria-label={t('Content to copy')}
      readOnly
      rows={3}
      value={manualCopy}
      onFocus={event => event.currentTarget.select()}
    />}
    <div className="om-media-detail-action-row">
      <Button size="sm" type="button" variant="ghost" className="om-button h-auto" data-primary disabled={copying} onClick={() => void recreate()}>
        {t('Recreate this template')}<RiSparklingLine size={16} className="motion-icon" />
      </Button>
      <Tooltip label={t('Remix')} wrap portalContainer={popupRef}>
        <Button
          type="button"
          variant="plain"
          className="om-button om-media-detail-icon-action"
          aria-label={t('Remix')}
          disabled={remixing}
          aria-busy={remixing}
          onClick={onRemix}
        >
          {remixing ? <RiLoader4Line size={17} className={remixing ? 'om-busy-icon' : undefined} /> : <RiFolderAddLine size={17} className={remixing ? 'om-busy-icon' : undefined} />}
        </Button>
      </Tooltip>
    </div>
  </div>;
}
