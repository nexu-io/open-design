import { memo, useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../../icons/RemixIcons';
import { designBriefPrompt, designScenarios, findDesignScenario, type DesignTemplateSummary } from '../../../../shared/design-project';
import { StudioToastViewport } from '../../components/StudioToastViewport';
import { useToast } from '../../hooks/useToast';
import { useI18n } from '../../i18n/I18n';
import { currentReturnToPath } from '../../motion/authRecoveryStore';
import { isCloudWebMode, openEntitlementModal, type EntitlementGateReason } from '../../motion/entitlementModalBus';
import { reportCreativeClick } from '../../motion/exploreTracking';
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
import { RiArrowRightUpLine, RiFolderOpenLine } from 'open-design-ui/icons';

/**
 * Design Studio HTML scenarios and live-preview starter template shelf embedded in Explore.
 */
export const ExploreDesignSection = memo(function ExploreDesignSection({
  active = true,
  onSelectDesignScene,
  onOpenProject,
}: {
  active?: boolean;
  onSelectDesignScene: (scene: DesignTabId) => void;
  onOpenProject: (projectId: string) => void;
}) {
  const { t, locale } = useI18n();
  const { info: integrationInfo } = useIntegrationInfo();
  const knownCloudGuest = useIsKnownCloudGuest();
  const accountEpoch = useCloudAccountEpoch();
  const toast = useToast();
  const [templates, setTemplates] = useState<DesignTemplateSummary[]>([]);
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [remixing, setRemixing] = useState(false);
  const previewTrigger = useRef<HTMLButtonElement>(null);
  const templateGridRef = useRef<HTMLDivElement>(null);
  const loadedEpochRef = useRef<number | null>(null);
  const visibleTemplates = templates.slice(0, 8);
  const visibleTemplateIdsKey = visibleTemplates.map(tpl => tpl.id).join('|');
  useTemplateImpressions(
    templateGridRef,
    visibleTemplateIdsKey,
    active && previewIdx === null && visibleTemplates.length > 0,
    visibleTemplateIdsKey,
    (id) => {
      const index = visibleTemplates.findIndex(tpl => tpl.id === id);
      const cleanId = index >= 0 ? sanitizeV2EntityId(id) : undefined;
      if (!cleanId) return true;
      const status = trackV2ElementViewed(
        {
          page: 'explore',
          area: 'explore_collection',
          element: 'card',
          template_id: cleanId,
          position: index + 1,
        },
        { studio: 'design', workType: 'design' },
      );
      return status !== 'full';
    },
  );

  useEffect(() => {
    if (loadedEpochRef.current === accountEpoch) return;
    let active = true;
    designClient.listTemplates({ limit: 8 }).then(res => {
      if (active && Array.isArray(res?.items)) {
        loadedEpochRef.current = accountEpoch;
        setTemplates(res.items);
      }
    }).catch(() => { /* optional in offline/mocked tests */ });
    return () => { active = false; };
  }, [accountEpoch]);

  const openPreview = (index: number, trigger: HTMLButtonElement) => {
    const template = templates[index];
    previewTrigger.current = trigger;
    setPreviewIdx(index);
    reportCreativeClick('explore', 'explore_collection', 'open_template', { studio: 'design', collection: 'design', scene: template.scenario, template: template.id });
  };

  const closePreview = () => {
    setPreviewIdx(null);
    requestAnimationFrame(() => previewTrigger.current?.focus({ preventScroll: true }));
  };

  const promptGuestRemix = (tpl: DesignTemplateSummary, gateReason: EntitlementGateReason) => {
    setPreviewIdx(null);
    openEntitlementModal({
      mode: 'guest',
      hookId: 'template_use',
      preferPopup: true,
      returnTo: currentReturnToPath(),
      attribution: {
        studioId: 'design',
        sceneId: tpl.scenario,
        templateId: tpl.id,
        gateReason,
      },
      onAuthSuccess: () => createProjectFromTemplate(tpl),
    });
  };

  const createProjectFromTemplate = async (tpl: DesignTemplateSummary) => {
    if (remixing) return;
    setRemixing(true);
    try {
      const { project } = await designClient.createProject({ scenario: tpl.scenario, templateId: tpl.id });
      setPreviewIdx(null);
      onOpenProject(project.id);
    } catch (err) {
      if (err instanceof DesignApiError && err.status === 401 && isCloudWebMode()) {
        promptGuestRemix(tpl, 'session_expired');
        return;
      }
      toast.showToast(t('Could not create project'), 'error', 'feedback');
    } finally {
      setRemixing(false);
    }
  };

  const remix = async (tpl: DesignTemplateSummary) => {
    if (knownCloudGuest) {
      promptGuestRemix(tpl, 'guest_signin');
      return;
    }
    await createProjectFromTemplate(tpl);
  };

  const useWithAgent = async (tpl: DesignTemplateSummary) => {
    if (onSelectDesignScene) {
      setPendingDesignRecreateTemplate(tpl);
      setPreviewIdx(null);
      onSelectDesignScene(tpl.scenario);
      return;
    }
    const prompt = designBriefPrompt({
      scenario: tpl.scenario,
      brief: tpl.examplePrompt || `Adapt the "${tpl.title}" template for my project.`,
      templateIds: [tpl.id],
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

  return (
    <div className="om-design-explore-block" data-design-explore-section="">
      <div className="om-design-section-head">
        <span className="om-design-muted">{t('HTML design scenarios · built with your MCP Agent')}</span>
        <Button type="button" size="xs" variant="ghost" icon={<RiFolderOpenLine size={14} />} onClick={() => {
          trackV2ElementClicked(
            { page: 'explore', area: 'explore_design', element: 'view_all', nav_target: 'studio' },
            { studio: 'design', workType: 'design' },
          );
          onSelectDesignScene('projects');
        }}>
          {t('All design projects')}
        </Button>
      </div>

      <div className="om-design-scenario-grid">
        {designScenarios.map((scenario, idx) => (
          <Button size="sm"
            key={scenario.id}
            type="button"
            variant="ghost"
            className="om-design-scenario-card"
            data-design-scenario={scenario.id}
            onClick={() => {
              trackV2ElementClicked(
                {
                  page: 'explore',
                  area: 'explore_design',
                  element: 'open',
                  option_value: sanitizeSnakeEnum(scenario.id),
                  position: idx + 1,
                  nav_target: 'studio',
                },
                { studio: 'design', workType: 'design' },
              );
              onSelectDesignScene(scenario.id);
            }}
          >
            <div className="om-design-scenario-inner">
              <div className="om-design-scenario-top">
                <span className="om-design-icon-well">
                  <RemixIcon name={scenario.icon} size={17} />
                </span>
                <RiArrowRightUpLine size={15} />
              </div>
              <strong className="om-design-card-title">{t(scenario.label)}</strong>
              <p className="om-design-card-desc">{t(scenario.hint)}</p>
            </div>
          </Button>
        ))}
      </div>

      {templates.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <span className="om-design-muted">{t('Design templates')}</span>
          <div ref={templateGridRef} className="om-design-grid">
            {visibleTemplates.map((tpl, idx) => {
              const scen = findDesignScenario(tpl.scenario);
              return (
                <article key={tpl.id} className="om-design-card om-design-gallery-card" data-design-template={tpl.id} data-template-id={tpl.id} onClick={event => {
                  if (event.target instanceof Element && event.target.closest('button')) return;
                  event.currentTarget.querySelector<HTMLButtonElement>('.om-design-card-open')?.click();
                }}>
                  <div className="om-design-explore-cover">
                    <ScaledPreviewThumb
                      key={tpl.previewUrl}
                      active={active && previewIdx === null}
                      brandedFallback
                      playOnHover={false}
                      src={tpl.previewUrl}
                      title={tpl.title}
                      badge={scen ? t(scen.label) : tpl.scenario}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="om-button om-design-gallery-action om-design-explore-use"
                      data-primary="media"
                      disabled={remixing}
                      onClick={() => {
                        trackV2ElementClicked(
                          {
                            page: 'explore',
                            area: 'explore_design',
                            element: 'remix',
                            template_id: sanitizeV2EntityId(tpl.id),
                            option_value: sanitizeSnakeEnum(tpl.scenario),
                            position: idx + 1,
                          },
                          { studio: 'design', workType: 'design' },
                        );
                        void remix(tpl);
                      }}
                    >
                      {t('Use')}
                    </Button>
                  </div>
                  <div className="om-design-card-body">
                    <Button type="button" variant="plain" className="om-design-card-open" onClick={event => openPreview(idx, event.currentTarget)}>
                      <strong className="om-design-card-title">{tpl.title}</strong>
                    </Button>
                    <p className="om-design-card-desc">{tpl.description}</p>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {previewIdx !== null && (
        <DesignTemplateDetailModal
          templates={templates.slice(0, 8)}
          index={previewIdx}
          remixing={remixing}
          onNavigate={setPreviewIdx}
          onClose={closePreview}
          onRemix={tpl => { void remix(tpl); }}
          onUseWithAgent={tpl => { void useWithAgent(tpl); }}
        />
      )}

      <StudioToastViewport toasts={toast.toasts} dismissToast={toast.dismissToast} />
    </div>
  );
});
