import { useEffect, useRef, useState, type RefObject } from 'react';
import { Button } from 'open-design-ui/button';
import { designBriefPrompt, findDesignScenario, type DesignScenarioId, type DesignTemplateSummary } from '../../../../shared/design-project';
import { StudioToastViewport } from '../../components/StudioToastViewport';
import { Skeleton } from '../../components/ui/Skeleton';
import { useToast } from '../../hooks/useToast';
import { useI18n } from '../../i18n/I18n';
import { currentReturnToPath } from '../../motion/authRecoveryStore';
import { isCloudWebMode, openEntitlementModal, type EntitlementGateReason } from '../../motion/entitlementModalBus';
import { ExploreShelf } from '../../motion/ExploreShelf';
import { useExploreViewField, type ExploreViewState } from '../../motion/exploreViewState';
import { TemplateUsageBadge } from '../../motion/TemplateUsageBadge';
import { recordTemplateUsage } from '../../motion/templateUsageCount';
import { reportCreativeClick } from '../../motion/exploreTracking';
import { optionId, send } from '../../motion/reporting';
import { trackV2ElementClicked, trackV2ElementViewed } from '../../motion/trackingV2';
import { useTemplateImpressions } from '../../motion/useTemplateImpressions';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../../tracking/v2/contract.ts';
import { useIntegrationInfo } from '../../motion/useIntegrationInfo';
import { useCloudAccountEpoch, useIsKnownCloudGuest } from '../../utils/cloudRuntime';
import { DesignApiError, designClient, setPendingDesignRecreateTemplate } from '../designClient';
import { DesignTemplateDetailModal } from '../DesignTemplateDetailModal';
import { ScaledPreviewThumb } from '../ScaledPreviewThumb';
import type { DesignTabId } from './DesignSceneTabs';
import '../design.css';

/** One screen on home: two rows of the four-column template grid (CSS trims to two rows on narrower grids). */
const HOME_LIMIT = 8;
/** Scenarios the starter catalogue has templates for, in the Design Studio order. */
const SCENARIOS: readonly DesignScenarioId[] = ['prototype', 'mobile-app', 'deck', 'document'];

/**
 * Design templates on home, in the same shelf as the game and Motion templates: scenario chips, a live preview
 * card per template, the template detail on click ("Use" creates a Design project from it).
 */
export function HomeDesignShelf({ active, viewStateRef, onSelectDesignScene, onOpenProject }: {
  active: boolean;
  viewStateRef?: RefObject<ExploreViewState>;
  onSelectDesignScene: (scene: DesignTabId) => void;
  onOpenProject: (projectId: string) => void;
}) {
  const { t } = useI18n();
  const accountEpoch = useCloudAccountEpoch();
  const [scenario, setScenario] = useExploreViewField(viewStateRef, 'designScenario', 'all');
  const [templates, setTemplates] = useState<DesignTemplateSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const sectionRef = useRef<HTMLElement | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [nearView, setNearView] = useState(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    if (nearView) return;
    const node = sectionRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setNearView(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setNearView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [nearView]);

  useEffect(() => {
    if (!nearView) return;
    let live = true;
    setTemplates(null);
    setFailed(false);
    designClient.listTemplates({ limit: HOME_LIMIT, ...(scenario === 'all' ? {} : { scenario }) })
      .then(res => { if (live) setTemplates(Array.isArray(res?.items) ? res.items.slice(0, HOME_LIMIT) : []); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [scenario, nearView, accountEpoch]);

  const openAll = () => {
    reportCreativeClick('explore', 'explore_feed', 'view_all_templates', { studio: 'design' });
    // Design Studio has no all-scenario view: "All" lands on its default first tab (Prototype), as the top nav does.
    onSelectDesignScene(scenario === 'all' ? 'prototype' : scenario);
  };
  const categories: readonly (readonly [DesignScenarioId | 'all', string])[] = [['all', 'All'],
    ...SCENARIOS.map(id => [id, findDesignScenario(id)?.label ?? id] as const)];
  const items = templates ?? [];
  const itemIdsKey = items.map(item => item.id).join('|');
  useTemplateImpressions(
    gridRef,
    itemIdsKey,
    active && items.length > 0,
    `${scenario}:${itemIdsKey}`,
    (id) => {
      const index = items.findIndex(item => item.id === id);
      const cleanId = index >= 0 ? sanitizeV2EntityId(id) : undefined;
      if (!cleanId) return true;
      const status = trackV2ElementViewed(
        {
          page: 'explore',
          area: 'explore_feed',
          element: 'card',
          template_id: cleanId,
          position: index + 1,
        },
        { studio: 'design', workType: 'design' },
      );
      return status !== 'full';
    },
  );

  return <ExploreShelf<DesignScenarioId | 'all'> sectionRef={sectionRef} title="Design templates" categoriesLabel="Design scenarios" categories={categories} selected={scenario}
    onCategory={next => {
      if (next === scenario) return;
      setScenario(next);
      trackV2ElementClicked(
        {
          page: 'explore',
          area: 'home_design_shelf',
          element: 'filter',
          option_value: sanitizeSnakeEnum(next),
        },
        { studio: 'design', workType: 'design' },
      );
      send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'category_select', studio_id: 'design', filter_group: 'uses', ...optionId(next) });
    }}
    action="View all" onOpen={openAll}>
    <div ref={gridRef} className="om-studio-template-grid">
      {!templates && !failed && Array.from({ length: HOME_LIMIT }, (_, index) => <Skeleton key={index} />)}
      <HomeDesignCards active={active} items={items} onOpenProject={onOpenProject} onSelectDesignScene={onSelectDesignScene}
        onPreview={(template, index) => reportCreativeClick('explore', 'explore_feed', 'open_template',
          { studio: 'design', scene: template.scenario, template: template.id, position: index + 1 })} />
    </div>
    {templates && !items.length && <p className="om-muted">{t('No matching templates.')}</p>}
    {failed && <p className="om-muted" role="alert">{t('Templates could not be loaded.')}</p>}
  </ExploreShelf>;
}

export function HomeDesignCards({ active, items, onOpenProject, onSelectDesignScene, onPreview }: {
  active: boolean;
  items: DesignTemplateSummary[];
  onOpenProject: (projectId: string, template: DesignTemplateSummary) => void;
  onSelectDesignScene?: (scene: DesignTabId) => void;
  onPreview?: (template: DesignTemplateSummary, index: number) => void;
}) {
  const { t, locale } = useI18n();
  const { info: integrationInfo } = useIntegrationInfo();
  const knownCloudGuest = useIsKnownCloudGuest();
  const toast = useToast();
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [remixing, setRemixing] = useState(false);
  const previewTrigger = useRef<HTMLButtonElement | null>(null);
  const openPreview = (index: number, trigger: HTMLButtonElement, template: DesignTemplateSummary) => {
    recordTemplateUsage(template.id);
    previewTrigger.current = trigger;
    setPreviewIdx(index);
    onPreview?.(template, index);
  };
  const closePreview = () => {
    setPreviewIdx(null);
    requestAnimationFrame(() => previewTrigger.current?.focus({ preventScroll: true }));
  };
  const promptGuestRemix = (template: DesignTemplateSummary, gateReason: EntitlementGateReason) => {
    // Close the Base UI detail dialog without returning focus to the card trigger so it never
    // fights or steals focus from the native sign-in modal.
    setPreviewIdx(null);
    openEntitlementModal({
      mode: 'guest',
      hookId: 'template_use',
      preferPopup: true,
      returnTo: currentReturnToPath(),
      attribution: {
        studioId: 'design',
        sceneId: template.scenario,
        templateId: template.id,
        gateReason,
      },
      onAuthSuccess: () => createProjectFromTemplate(template),
    });
  };
  const createProjectFromTemplate = async (template: DesignTemplateSummary) => {
    if (remixing) return;
    setRemixing(true);
    try {
      const { project } = await designClient.createProject({ scenario: template.scenario, templateId: template.id });
      setPreviewIdx(null);
      onOpenProject(project.id, template);
    } catch (err) {
      if (err instanceof DesignApiError && err.status === 401 && isCloudWebMode()) {
        promptGuestRemix(template, 'session_expired');
        return;
      }
      toast.showToast(t('Could not create project'), 'error', 'feedback');
    } finally {
      setRemixing(false);
    }
  };
  const remix = async (template: DesignTemplateSummary) => {
    if (knownCloudGuest) {
      promptGuestRemix(template, 'guest_signin');
      return;
    }
    await createProjectFromTemplate(template);
  };
  const useWithAgent = async (template: DesignTemplateSummary) => {
    if (onSelectDesignScene) {
      setPendingDesignRecreateTemplate(template);
      setPreviewIdx(null);
      onSelectDesignScene(template.scenario);
      return;
    }
    const prompt = designBriefPrompt({
      scenario: template.scenario,
      brief: template.examplePrompt || `Adapt the "${template.title}" template for my project.`,
      templateIds: [template.id],
      language: locale !== 'en' ? locale : null,
      integration: integrationInfo,
    });
    try {
      await navigator.clipboard.writeText(prompt);
      toast.showToast(t('Copied. Paste into your Agent.'), 'info', 'feedback');
      closePreview();
    } catch {
      toast.showToast(t('Copy failed'), 'error', 'feedback');
    }
  };

  return <>
    {items.map((template, index) => {
      const scene = findDesignScenario(template.scenario);
      return <article key={template.id} className="om-gallery-card" data-design-template={template.id} data-template-id={template.id}>
        <div className="om-gallery-card-media om-home-design-cover">
          <ScaledPreviewThumb key={template.previewUrl} active={active && previewIdx === null} brandedFallback playOnHover={false}
            src={template.previewUrl} title={template.title} />
          <Button variant="plain" type="button" className="om-home-design-open" aria-label={template.title}
            onClick={event => openPreview(index, event.currentTarget, template)} />
        </div>
        <div className="om-template-card-meta">
          <strong className="om-home-design-title om-template-card-meta-title" title={template.title}>{template.title}</strong>
          <TemplateUsageBadge templateId={template.id} />
        </div>
        {scene && <div className="om-motion-template-tags"><span className="om-badge">{t(scene.label)}</span></div>}
      </article>;
    })}
    {previewIdx !== null && <DesignTemplateDetailModal templates={items} index={previewIdx} remixing={remixing}
      onNavigate={setPreviewIdx} onClose={closePreview} onRemix={template => { void remix(template); }}
      onUseWithAgent={template => { void useWithAgent(template); }} />}
    <StudioToastViewport toasts={toast.toasts} dismissToast={toast.dismissToast} />
  </>;
}
