import { CategoryStrip } from '../../motion/CategoryStrip';
import { stageFilterBar } from '../../utils/stageFilterBar';
import { SectionErrorBoundary } from '../../components/SectionErrorBoundary';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../../icons/RemixIcons';
import {
  designBriefPrompt, findDesignScenario,
  type DesignSkillSummary, type DesignTemplateSummary,
} from '../../../../shared/design-project';
import { Input } from 'open-design-ui/input';
import { rankSearchResults } from '../../../../shared/fuzzy-search';
import { StudioToastViewport } from '../../components/StudioToastViewport';
import { useToast } from '../../hooks/useToast';
import { useUnsentContent } from '../../motion/unsentContent';
import { useI18n } from '../../i18n/I18n';
import { Skeleton } from '../../components/ui/Skeleton';
import { GallerySearchField } from '../../motion/GalleryFilters';
import { reportCreativeClick } from '../../motion/exploreTracking';
import { discardDeferredGuestDraft } from '../../motion/guestAction';
import { newTrackingId } from '../../motion/reporting';
import { trackV2ElementClicked, trackV2SearchFinished } from '../../motion/trackingV2';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../../tracking/v2/contract.ts';
import designArtwork from '../../motion/scene-art/studio-glass-sculpture.avif';
import { useIntegrationInfo } from '../../motion/useIntegrationInfo';
import { isDeferredP2Error } from '../../motion/p2Deferred';
import { BrandKitPicker } from '../BrandKitPicker';
import { consumePendingDesignRecreateTemplate, designClient, peekCachedDesignSkills, peekCachedDesignTemplates } from '../designClient';
import { DesignProjectList } from '../DesignProjectList';
import { DesignTemplateDetailModal } from '../DesignTemplateDetailModal';
import { ScaledPreviewThumb } from '../ScaledPreviewThumb';
import designMentionTitlesZh from '../../../../shared/design-mention-titles.zh-CN.json';
import { useDesignBrief } from './useDesignBrief';
import { DesignSceneTabs, type DesignTabId } from './DesignSceneTabs';
import '../../motion/sceneDiscovery.css';
import '../../motion/assets.css';
import '../../../../packages/design-system/studio/discovery.css';
import '../design.css';
import { RiAddLine, RiArrowRightLine, RiBookOpenLine, RiCloseLine, RiFileCopyLine, RiLayoutLine, RiPlugLine, RiSparklingLine, RiTimeLine } from 'open-design-ui/icons';

const mentionTitlesZh = {
  templates: new Map(Object.entries(designMentionTitlesZh.templates)),
  skills: new Map(Object.entries(designMentionTitlesZh.skills)),
};
const mentionKindLabels = { template: 'Template', skill: 'Skill', prompt: 'Prompt' } as const;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasMentionToken(text: string, token: string): boolean {
  return new RegExp(`(^|[ \\t\\r\\n])${escapeRegExp(token)}(?=[ \\t\\r\\n]|$)`).test(text);
}

function stripBriefMentionTokens(text: string, tokens: readonly string[]): string {
  let next = text;
  for (const token of tokens) {
    if (!token) continue;
    const escaped = escapeRegExp(token);
    const lineOnly = new RegExp(`^[ \\t]*${escaped}[ \\t]*(?:\\r?\\n|$)`, 'gm');
    next = next.replace(lineOnly, '');
    const inline = new RegExp(`(^|[ \\t])${escaped}(?=[ \\t\\r\\n]|$)`, 'g');
    next = next.replace(inline, (_match, leading: string) => leading);
  }
  return next
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^[ \t]+|[ \t]+$/gm, '')
    .replace(/^\n+|\n+$/g, '');
}
/** Matches the initial template catalog count (`limit: 24`) per scene so the Design brief below does not shift on cold loads. */
const DESIGN_LOADING_PLACEHOLDER_COUNTS: Partial<Record<DesignTabId, number>> = {
  prototype: 24,
  deck: 24,
  document: 12,
  webgl: 11,
  'mobile-app': 9,
  'live-artifact': 4,
  poster: 2,
  'web-clone': 1,
};

export function DesignScenePage({
  scene,
  onSelectDesignScene,
  onOpenProject,
  onExplore,
  onOpenMcp,
  onStartScenario,
}: {
  scene: DesignTabId;
  onSelectDesignScene: (scene: DesignTabId) => void;
  onOpenProject: (projectId: string) => void;
  onExplore: () => void;
  onOpenMcp: () => void;
  onStartScenario?: () => void;
}) {
  const { t, locale } = useI18n();
  const { info: integrationInfo } = useIntegrationInfo();
  const toast = useToast();
  const showToast = toast.showToast;
  const scenario = scene === 'projects' ? null : findDesignScenario(scene) ?? null;

  const {
    kitEpoch, kitReady, brief, setBrief, selectedBrandKit, setSelectedBrandKit, selectedSkills, setSelectedSkills,
    selectedTemplates, setSelectedTemplates, manualPrompt, setManualPrompt, mention, setMention, resetBrief,
  } = useDesignBrief(scenario?.id);
  const [placeholderIndex, setPlaceholderIndex] = useState(0);

  const initialTemplates = scenario ? peekCachedDesignTemplates({ scenario: scenario.id, limit: 24 })?.items : undefined;
  const [skills, setSkills] = useState<DesignSkillSummary[]>(() => peekCachedDesignSkills() ?? []);
  const [skillQuery, setSkillQuery] = useState('');
  const [skillOpen, setSkillOpen] = useState(false);

  useEffect(() => {
    if (!scenario) return;
    const pending = consumePendingDesignRecreateTemplate();
    if (!pending) return;
    setSelectedTemplates(prev => (prev.some(x => x.id === pending.id) ? prev : [...prev, pending]));
    const token = `@template:${pending.id}`;
    const seed = pending.examplePrompt || `Adapt the "${pending.title}" template for my project.`;
    setBrief(prev => {
      const trimmed = prev.trim();
      if (!trimmed) return `${token} ${seed}`;
      return trimmed.includes(token) ? trimmed : `${trimmed} ${token}`;
    });
  }, [scenario?.id]);
  const [templates, setTemplates] = useState<DesignTemplateSummary[]>(() => initialTemplates ?? []);
  const [templateQuery, setTemplateQuery] = useState('');
  const [templatesLoading, setTemplatesLoading] = useState(() => Boolean(scenario && !initialTemplates));
  const [templatesFailed, setTemplatesFailed] = useState(false);
  const [templateRetry, setTemplateRetry] = useState(0);
  const [deferred, setDeferred] = useState(false);
  const [creating, setCreating] = useState(false);
  const [remixingId, setRemixingId] = useState<string | null>(null);
  const [previewTemplate, setPreviewTemplate] = useState<DesignTemplateSummary | null>(null);
  const templateTrigger = useRef<HTMLButtonElement>(null);
  const openPreview = (template: DesignTemplateSummary, trigger: HTMLButtonElement) => {
    templateTrigger.current = trigger;
    setPreviewTemplate(template);
    reportCreativeClick('creative_studio', 'studio_bar', 'open_template', {
      studio: 'design', scene: template.scenario, template: template.id,
    });
  };
  const closePreview = () => {
    setPreviewTemplate(null);
    requestAnimationFrame(() => templateTrigger.current?.focus());
  };

  // @ mention autocomplete state
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mentionMenuRef = useRef<HTMLDivElement>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const mentionActive = mention !== null;
  useUnsentContent(() => Boolean(selectedBrandKit || selectedTemplates.length || selectedSkills.length)
    || brief.trim().split('\n').some(line => line.trim() && !scenario?.examples.some(example => line.trim() === t(example))));

  useEffect(() => {
    if (!mentionActive) return;
    const dismissOutside = (event: PointerEvent) => {
      const menu = mentionMenuRef.current;
      if (menu && event.composedPath().includes(menu)) return;
      setMention(null);
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, [mentionActive]);

  useEffect(() => {
    setPlaceholderIndex(0);
    setPreviewTemplate(null);
  }, [scenario]);

  const shouldRotatePlaceholder = Boolean(scenario && scenario.examples.length > 1 && !brief.trim() && !previewTemplate);
  useEffect(() => {
    if (!shouldRotatePlaceholder || !scenario) return;
    const id = window.setInterval(() => {
      if (!document.hidden) setPlaceholderIndex(i => (i + 1) % scenario.examples.length);
    }, 6000);
    return () => window.clearInterval(id);
  }, [shouldRotatePlaceholder, scenario]);

  useEffect(() => {
    designClient.listSkills().then(res => { if (Array.isArray(res?.skills)) setSkills(res.skills); }).catch(() => setSkills([]));
  }, []);

  const [debouncedTemplateQuery, setDebouncedTemplateQuery] = useState(templateQuery);
  useEffect(() => {
    if (!templateQuery.trim()) { setDebouncedTemplateQuery(''); return; }
    const timer = window.setTimeout(() => setDebouncedTemplateQuery(templateQuery), 150);
    return () => window.clearTimeout(timer);
  }, [templateQuery]);

  useEffect(() => {
    if (!scenario) return;
    let cancelled = false;
    const trimmedQuery = debouncedTemplateQuery.trim() || undefined;
    const cached = !trimmedQuery && templateRetry === 0
      ? peekCachedDesignTemplates({ scenario: scenario.id, limit: 24 })
      : undefined;
    if (cached) {
      setTemplates(cached.items);
      setTemplatesLoading(false);
    } else {
      setTemplatesLoading(true);
    }
    setTemplatesFailed(false);
    const startedAt = Date.now();
    designClient.listTemplates({ scenario: scenario.id, q: trimmedQuery, limit: 24 })
      .then(res => {
        if (cancelled) return;
        const nextItems = Array.isArray(res?.items) ? res.items : [];
        setTemplates(nextItems);
        if (trimmedQuery) {
          trackV2SearchFinished(
            {
              search_id: newTrackingId(),
              search_scope: 'template',
              query_text: trimmedQuery,
              result_count: nextItems.length,
              filter_category: 'design',
              duration_ms: Math.max(0, Date.now() - startedAt),
            },
            { studio: 'design', workType: 'design' },
          );
        }
      })
      .catch(err => {
        if (cancelled || cached) return;
        setTemplates([]);
        if (isDeferredP2Error(err)) setDeferred(true);
        else setTemplatesFailed(true);
      })
      .finally(() => { if (!cancelled) setTemplatesLoading(false); });
    return () => { cancelled = true; };
  }, [scenario?.id, debouncedTemplateQuery, templateRetry]);

  const filteredSkills = useMemo(() => {
    const q = skillQuery.trim();
    const list = q
      ? rankSearchResults(skills, q, s => ({
          id: s.id,
          title: mentionTitlesZh.skills.get(s.id) ?? s.title,
          subtitle: s.category,
          description: s.description,
          tags: s.scenario ? [s.scenario] : undefined,
          aliases: [s.title, t(s.title), t(s.description)],
        })).map(r => r.item)
      : [...skills].sort((a, b) => Number(b.scenario === scenario?.id) - Number(a.scenario === scenario?.id));
    return list.slice(0, 48);
  }, [skills, skillQuery, scenario?.id, t]);

  type MentionOption =
    | { kind: 'template'; id: string; label: string; item: DesignTemplateSummary }
    | { kind: 'skill'; id: string; label: string; item: DesignSkillSummary }
    | { kind: 'prompt'; id: string; label: string; text: string };

  const mentionOptions = useMemo<MentionOption[]>(() => {
    if (!mention) return [];
    const q = mention.query.trim();
    const localizedTitles = locale === 'zh-CN' ? mentionTitlesZh : undefined;
    const out: MentionOption[] = [];
    const matchedTemplates = q
      ? rankSearchResults(templates, q, tpl => ({
          id: tpl.id,
          title: localizedTitles?.templates.get(tpl.id) ?? tpl.title,
          subtitle: tpl.category,
          description: tpl.description,
          tags: tpl.tags,
          aliases: [tpl.title, mentionTitlesZh.templates.get(tpl.id) ?? ''],
        })).map(r => r.item)
      : templates;
    for (const tpl of matchedTemplates.slice(0, 6)) {
      const label = localizedTitles?.templates.get(tpl.id) ?? tpl.title;
      out.push({ kind: 'template', id: `tpl:${tpl.id}`, label, item: tpl });
    }
    const matchedSkills = q
      ? rankSearchResults(skills, q, sk => ({
          id: sk.id,
          title: localizedTitles?.skills.get(sk.id) ?? sk.title,
          subtitle: sk.category,
          description: sk.description,
          aliases: [sk.title, mentionTitlesZh.skills.get(sk.id) ?? ''],
        })).map(r => r.item)
      : skills;
    for (const sk of matchedSkills.slice(0, 6)) {
      const label = localizedTitles?.skills.get(sk.id) ?? sk.title;
      out.push({ kind: 'skill', id: `sk:${sk.id}`, label, item: sk });
    }
    const examples = (scenario?.examples ?? []).map((ex, i) => ({ ex, i, text: t(ex) }));
    const matchedExamples = q
      ? rankSearchResults(examples, q, item => ({
          id: `pr:${item.i}`,
          title: item.text,
          aliases: [item.ex],
        })).map(r => r.item)
      : examples;
    for (const item of matchedExamples) {
      out.push({ kind: 'prompt', id: `pr:${item.i}`, label: item.text, text: item.text });
    }
    return out;
  }, [mention, templates, skills, scenario?.examples, locale, t]);

  const syncMention = (value: string, cursor: number) => {
    const before = value.slice(0, cursor);
    const match = /(^|\s)@([^\s@]*)$/.exec(before);
    if (match) {
      const start = cursor - match[2].length - 1;
      setMention({ start, end: cursor, query: match[2] });
      setMentionIndex(0);
    } else {
      setMention(null);
    }
  };

  const applyMention = (opt: MentionOption) => {
    if (!mention) return;
    let insert = '';
    if (opt.kind === 'template') {
      insert = `@template:${opt.item.id} `;
      setSelectedTemplates(prev => prev.some(x => x.id === opt.item.id) ? prev : [...prev, opt.item]);
    } else if (opt.kind === 'skill') {
      insert = `@skill:${opt.item.id} `;
      setSelectedSkills(prev => prev.some(x => x.id === opt.item.id) ? prev : [...prev, opt.item]);
    } else {
      insert = `${opt.text} `;
    }
    const next = brief.slice(0, mention.start) + insert + brief.slice(mention.end);
    setBrief(next);
    setMention(null);
    const pos = mention.start + insert.length;
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(pos, pos);
    });
  };

  const triggerAtMention = () => {
    const el = textareaRef.current;
    const pos = el?.selectionStart ?? brief.length;
    const prefix = pos > 0 && !/\s$/.test(brief.slice(0, pos)) ? ' @' : '@';
    const next = brief.slice(0, pos) + prefix + brief.slice(pos);
    const nextPos = pos + prefix.length;
    setBrief(next);
    setMention({ start: nextPos - 1, end: nextPos, query: '' });
    setMentionIndex(0);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(nextPos, nextPos);
    });
  };

  const removeTemplate = (templateId: string) => {
    setSelectedTemplates(prev => prev.filter(x => x.id !== templateId));
    setBrief(prev => stripBriefMentionTokens(prev, [`@template:${templateId}`]));
  };

  const removeSkill = (skillId: string) => {
    setSelectedSkills(prev => prev.filter(x => x.id !== skillId));
    setBrief(prev => stripBriefMentionTokens(prev, [`@skill:${skillId}`]));
  };

  const clearSelectedSkills = () => {
    const tokens = selectedSkills.map(sk => `@skill:${sk.id}`);
    setSelectedSkills([]);
    setBrief(prev => stripBriefMentionTokens(prev, tokens));
  };

  const toggleSkill = (sk: DesignSkillSummary) => {
    trackV2ElementClicked(
      {
        page: 'studio',
        scene: 'design',
        area: 'design_studio',
        element: 'filter',
        option_value: sanitizeSnakeEnum(sk.id),
      },
      { studio: 'design', workType: 'design' },
    );
    const exists = selectedSkills.some(x => x.id === sk.id);
    if (exists) {
      removeSkill(sk.id);
      return;
    }
    const token = `@skill:${sk.id}`;
    setSelectedSkills(prev => prev.some(x => x.id === sk.id) ? prev : [...prev, sk]);
    setBrief(b => hasMentionToken(b, token) ? b : (b.trim() ? `${b.trim()} ${token}` : token));
  };

  const appendExample = (example: string) => {
    setBrief(prev => {
      const trimmed = prev.trim();
      if (!trimmed) return example;
      if (trimmed.includes(example)) return prev;
      return `${trimmed}\n${example}`;
    });
    textareaRef.current?.focus();
  };

  const copyInstruction = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('Copied. Paste into your Agent.'), 'info', 'feedback');
      return null;
    } catch {
      showToast(t('Could not copy. Select and copy the text manually.'), 'error', 'feedback');
      return text;
    }
  }, [showToast, t]);

  const handleCopyBrief = () => {
    if (!scenario) return;
    trackV2ElementClicked(
      {
        page: 'studio',
        scene: 'design',
        area: 'design_studio',
        element: 'copy_brief',
        option_value: sanitizeSnakeEnum(scenario.id),
      },
      { studio: 'design', workType: 'design' },
    );
    const fallbackExample = scenario.examples[placeholderIndex];
    const text = brief.trim() || (fallbackExample ? t(fallbackExample) : t(scenario.hint));
    const prompt = designBriefPrompt({
      scenario: scenario.id,
      brief: text,
      designSystemId: selectedBrandKit?.catalogId ?? selectedBrandKit?.id ?? null,
      skillIds: selectedSkills.map(s => s.id),
      templateIds: selectedTemplates.map(tpl => tpl.id),
      language: locale !== 'en' ? locale : null,
      integration: integrationInfo,
    });
    void copyInstruction(prompt).then(setManualPrompt);
  };

  const openCreatedProject = (id: unknown) => {
    if (typeof id !== 'string' || !id.trim()) throw new Error(t('Could not create project'));
    resetBrief();
    discardDeferredGuestDraft('design');
    onOpenProject(id.trim());
  };

  const handleCreateBlank = async () => {
    if (!scenario) return;
    trackV2ElementClicked(
      {
        page: 'studio',
        scene: 'design',
        area: 'design_studio',
        element: 'create',
        option_value: sanitizeSnakeEnum(scenario.id),
      },
      { studio: 'design', workType: 'design' },
    );
    setCreating(true);
    try {
      const { project } = await designClient.createProject({
        scenario: scenario.id,
        templateId: selectedTemplates[0]?.id ?? null,
        designSystemId: selectedBrandKit?.catalogId ?? selectedBrandKit?.id ?? null,
      });
      openCreatedProject(project?.id);
    } catch (err) {
      if (isDeferredP2Error(err)) {
        setDeferred(true);
        showToast(t('Design Studio is coming in Phase 2.'), 'info', 'feedback');
      } else {
        showToast(err instanceof Error ? err.message : t('Could not create project'), 'error', 'feedback');
      }
    } finally {
      setCreating(false);
    }
  };

  const handleRemixTemplate = async (template: DesignTemplateSummary) => {
    setRemixingId(template.id);
    try {
      const { project } = await designClient.createProject({
        scenario: template.scenario,
        templateId: template.id,
        designSystemId: selectedBrandKit?.catalogId ?? selectedBrandKit?.id ?? null,
      });
      openCreatedProject(project?.id);
    } catch (err) {
      if (isDeferredP2Error(err)) {
        setDeferred(true);
        showToast(t('Design Studio is coming in Phase 2.'), 'info', 'feedback');
      } else {
        showToast(err instanceof Error ? err.message : t('Could not remix template'), 'error', 'feedback');
      }
    } finally {
      setRemixingId(null);
    }
  };

  const handleUseTemplateWithAgent = (template: DesignTemplateSummary) => {
    const nextTemplates = selectedTemplates.some(x => x.id === template.id) ? selectedTemplates : [...selectedTemplates, template];
    setSelectedTemplates(nextTemplates);
    const token = `@template:${template.id}`;
    const seed = template.examplePrompt || `Adapt the "${template.title}" template for my project.`;
    const nextBrief = brief.trim()
      ? (brief.includes(token) ? brief.trim() : `${brief.trim()} ${token}`)
      : `${token} ${seed}`;
    setBrief(nextBrief);
    const prompt = designBriefPrompt({
      scenario: template.scenario,
      brief: nextBrief,
      designSystemId: selectedBrandKit?.catalogId ?? selectedBrandKit?.id ?? null,
      skillIds: selectedSkills.map(s => s.id),
      templateIds: nextTemplates.map(tpl => tpl.id),
      language: locale !== 'en' ? locale : null,
      integration: integrationInfo,
    });
    return copyInstruction(prompt);
  };

  return (
    <div className="om-assets-host om-creative-workspace om-design-workspace-shell">
      {!scenario ? (
        <>
          <header className="om-studio-bar">
            <h1 className="om-subtitle">{t('Design Studio')}</h1>
            <nav className="om-asset-tabs" aria-label={t('Scenes')}>
              <DesignSceneTabs activeTab={scene} onSelectDesignScene={onSelectDesignScene} />
            </nav>
          </header>
          <div className="om-design-scroll-body">
            <div className="om-design-page">
              <div className="om-design-section-head">
                <div>
                  <h2 className="om-design-hero-title" style={{ fontSize: 28 }}>{t('Design projects')}</h2>
                  <p className="om-design-hero-sub" style={{ marginTop: 4 }}>{t('Preview responsive HTML designs, annotate elements, inspect versions and hand off edits to your MCP Agent.')}</p>
                </div>
                <Button type="button" size="xs" variant="secondary" icon={<RiPlugLine size={14} />} onClick={onOpenMcp}>
                  {t('Connect an Agent')}
                </Button>
              </div>
              <SectionErrorBoundary section="design-project-list"><DesignProjectList onOpen={onOpenProject} /></SectionErrorBoundary>
            </div>
          </div>
        </>
      ) : (
        <main className="om-explore om-design-template-page" aria-labelledby="design-studio-title">
          <div className="om-discovery-page">
            <header className="om-discovery-hero om-studio-landing-hero">
              <img src={designArtwork} alt="" loading="eager" fetchPriority="high" decoding="async" />
              <div className="om-discovery-hero-copy">
                <h1 id="design-studio-title">{t('Design Studio')}</h1>
                <p>{t('Start with a template to create editable web prototypes, presentations, and documents.')}</p>
                {onStartScenario && (
                  <div className="om-hero-actions">
                    <Button size="sm"
                      variant="ghost"
                      type="button"
                      className="om-button h-auto"
                      data-primary="media"
                      onClick={() => {
                        reportCreativeClick('creative_studio', 'studio_bar', 'select_scene', { studio: 'design', navTarget: 'workflows' });
                        onStartScenario();
                      }}
                    >
                      {t('Start workflow')}
                      <RiArrowRightLine size={16} />
                    </Button>
                  </div>
                )}
              </div>
            </header>

            <section className="om-studio-template-shelf om-design-template-section" data-studio="design" aria-labelledby="design-templates-title">
              <div className="om-design-section-head">
                <h2 id="design-templates-title" className="om-design-section-title">{t('Design templates')}</h2>
                <GallerySearchField
                  className="om-design-template-search"
                  label={t('Filter templates…')}
                  value={templateQuery}
                  onChange={setTemplateQuery}
                />
              </div>
              <nav ref={stageFilterBar} aria-label={t('Scenes')}>
                <CategoryStrip label="Scenes" selection={scene} plainArrows>
                  <DesignSceneTabs activeTab={scene} showProjects={false} onSelectDesignScene={next => {
                    if (next === scene) return;
                    reportCreativeClick('creative_studio', 'studio_bar', 'scene_tab', { studio: 'design', scene: next });
                    onSelectDesignScene(next);
                  }} />
                </CategoryStrip>
              </nav>

              {templatesLoading ? (
                <div className="om-studio-template-grid om-design-template-grid-loading" role="status" aria-label={t('Loading templates…')}>
                  {Array.from({ length: DESIGN_LOADING_PLACEHOLDER_COUNTS[scene] ?? 12 }, (_, item) => (
                    <div key={item} className="om-design-card om-design-gallery-card om-design-template-placeholder" aria-hidden="true">
                      <Skeleton className="om-design-card-thumb" />
                      <div className="om-design-card-body om-design-gallery-body">
                        <div className="om-design-gallery-copy">
                          <Skeleton className="om-design-template-placeholder-title" />
                          <Skeleton className="om-design-template-placeholder-desc" />
                        </div>
                        <Skeleton className="om-design-template-placeholder-action" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : deferred ? (
                <div className="om-design-item-card" role="status" data-deferred-p2="true" style={{ padding: 24, alignItems: 'center', textAlign: 'center', gap: 8 }}>
                  <RiTimeLine size={22} />
                  <strong>{t('Design Studio is coming in Phase 2')}</strong>
                  <p className="om-design-muted" style={{ margin: 0, maxWidth: 460 }}>
                    {t('Cloud HTML Design Studio templates and project creation are scheduled for Phase 2.')}
                  </p>
                </div>
              ) : templatesFailed ? (
                <div className="om-discovery-empty">
                  <span>{t('Templates could not be loaded.')}</span>
                  <Button size="sm" type="button" variant="ghost" onClick={() => setTemplateRetry(value => value + 1)}>{t('Retry')}</Button>
                </div>
              ) : templates.length === 0 ? (
                <div className="om-design-muted">{t('No matching templates.')}</div>
              ) : (
                <SectionErrorBoundary section="design-template-grid" resetKey={scene}>
                  <div className="om-studio-template-grid">
                    {templates.map((tpl, idx) => (
                      <article key={tpl.id} className="om-design-card om-design-gallery-card" onClick={event => {
                        if (event.target instanceof Element && event.target.closest('button')) return;
                        event.currentTarget.querySelector<HTMLButtonElement>('.om-design-card-open')?.click();
                      }}>
                        <ScaledPreviewThumb
                          active={previewTemplate === null}
                          src={tpl.previewUrl}
                          title={tpl.title}
                          badge={tpl.category !== tpl.scenario ? tpl.category : undefined}
                        />
                        <div className="om-design-card-body om-design-gallery-body">
                          <div className="om-design-gallery-copy">
                            <Button type="button" variant="plain" className="om-design-card-open" onClick={event => openPreview(tpl, event.currentTarget)}>
                              <strong className="om-design-card-title">{tpl.title}</strong>
                            </Button>
                            <p className="om-design-card-desc">{tpl.description}</p>
                          </div>
                          <Button type="button" size="xs" variant="primary" className="om-design-gallery-action rounded-full" onClick={() => {
                            const templateId = sanitizeV2EntityId(tpl.id);
                            trackV2ElementClicked(
                              {
                                page: 'studio',
                                scene: 'design',
                                area: 'design_studio',
                                element: 'use_in_chat',
                                ...(templateId ? { template_id: templateId } : {}),
                                option_value: sanitizeSnakeEnum(tpl.scenario),
                                position: idx + 1,
                              },
                              { studio: 'design', workType: 'design' },
                            );
                            void handleUseTemplateWithAgent(tpl).then(setManualPrompt);
                          }}>
                            {t('Recreate this template')}
                            <RiFileCopyLine size={14} />
                          </Button>
                        </div>
                      </article>
                    ))}
                  </div>
                </SectionErrorBoundary>
              )}
            </section>

            <section className="om-design-template-section" aria-label={t('Design brief')}>
              <div className="om-design-section-head">
                <h2 className="om-design-section-title">{t('Design brief')}</h2>
                <Button type="button" size="sm" variant="secondary" loading={creating} disabled={!kitReady} icon={<RiAddLine size={15} />} onClick={() => void handleCreateBlank()}>
                  {t('Create blank project')}
                </Button>
              </div>
              <div className="om-design-example-chips">
                {scenario.examples.map(example => {
                  const localizedExample = t(example);
                  return (
                    <Button
                      key={example}
                      type="button"
                      size="xs"
                      variant="secondary"
                      className="om-design-example-chip"
                      title={localizedExample}
                      icon={<RiSparklingLine size={13} />}
                      onClick={() => appendExample(localizedExample)}
                    >
                      <span className="om-design-example-chip-label">{localizedExample}</span>
                    </Button>
                  );
                })}
              </div>
              <div className="om-design-bottom-dock-wrap">
                <div className="om-design-composer om-design-bottom-composer" style={{ position: 'relative', overflow: 'visible' }}>
                  {mention && mentionOptions.length > 0 && (
                    <div ref={mentionMenuRef} className="om-design-popover om-design-mention-menu om-design-mention-up" role="listbox" aria-label={t('Mention template or skill')}>
                      {mentionOptions.map((opt, idx) => (
                        <Button
                          key={opt.id}
                          type="button"
                          size="xs"
                          variant={idx === mentionIndex ? 'secondary' : 'ghost'}
                          className="om-design-mention-item"
                          data-kind={opt.kind}
                          icon={<RemixIcon name={opt.kind === 'template' ? 'layout-line' : opt.kind === 'skill' ? 'book-open-line' : 'sparkling-line'} size={14} />}
                          onMouseEnter={() => setMentionIndex(idx)}
                          onClick={() => applyMention(opt)}
                        >
                          <span className="om-design-mention-label">{opt.label}</span>
                          <span className="om-design-mention-type">{t(mentionKindLabels[opt.kind])}</span>
                        </Button>
                      ))}
                    </div>
                  )}

                  {(selectedTemplates.length > 0 || selectedSkills.length > 0) && (
                    <div className="om-design-attached-chips" style={{ paddingTop: 10 }}>
                      {selectedTemplates.map(tpl => (
                        <span key={tpl.id} className="om-design-badge">
                          <RiLayoutLine size={12} />
                          <span>@template:{tpl.id}</span>
                          <Button variant="ghost" size="xs" aria-label={t('Clear template')} icon={<RiCloseLine size={12} />} onClick={() => removeTemplate(tpl.id)} />
                        </span>
                      ))}
                      {selectedSkills.map(sk => (
                        <span key={sk.id} className="om-design-badge">
                          <RiBookOpenLine size={12} />
                          <span>@skill:{sk.id}</span>
                          <Button variant="ghost" size="xs" aria-label={t('Clear design skill')} icon={<RiCloseLine size={12} />} onClick={() => removeSkill(sk.id)} />
                        </span>
                      ))}
                    </div>
                  )}

                  <textarea
                    ref={textareaRef}
                    className="om-design-composer-input om-design-bottom-input"
                    aria-label={t('Design brief')}
                    placeholder={`${scenario.examples[placeholderIndex] ? t(scenario.examples[placeholderIndex]) : t(scenario.hint)}  (${t('Type @ to mention templates or skills')})`}
                    value={brief}
                    onChange={e => {
                      setBrief(e.target.value);
                      syncMention(e.target.value, e.target.selectionStart ?? e.target.value.length);
                    }}
                    onKeyDown={e => {
                      if (!mention || mentionOptions.length === 0) return;
                      if (e.key === 'ArrowDown') { e.preventDefault(); setMentionIndex(i => (i + 1) % mentionOptions.length); }
                      else if (e.key === 'ArrowUp') { e.preventDefault(); setMentionIndex(i => (i - 1 + mentionOptions.length) % mentionOptions.length); }
                      else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyMention(mentionOptions[mentionIndex] ?? mentionOptions[0]); }
                      else if (e.key === 'Escape') { e.preventDefault(); setMention(null); }
                    }}
                  />

                  <div className="om-design-composer-dock">
                    <div className="om-design-header-group">
                      <Button type="button" size="xs" variant="ghost" onClick={triggerAtMention} title={t('Type @ to mention templates or skills')}>
                        @
                      </Button>

                      <span className="om-design-badge">
                        <RemixIcon name={scenario.icon} size={12} />
                        {t(scenario.label)}
                      </span>

                      {/* Brand Kit picker backed by Motion Brand Kits */}
                      <BrandKitPicker key={kitEpoch} selected={selectedBrandKit}
                        onSelect={kit => setSelectedBrandKit(kit?.isCustom ? { ...kit, privateEpoch: kitEpoch } : kit)} />

                      {/* Multi-select Design Skill picker */}
                      <Popover.Root modal={false} open={skillOpen} onOpenChange={setSkillOpen}>
                        <Popover.Trigger render={
                          <Button type="button" size="xs" variant={selectedSkills.length > 0 ? 'secondary' : 'ghost'} icon={<RiBookOpenLine size={14} />}>
                            {selectedSkills.length > 0 ? `${t('Design skill')} (${selectedSkills.length})` : t('Design skill')}
                          </Button>
                        } />
                        <Popover.Portal>
                          <Popover.Positioner side="top" align="start" sideOffset={6} className="z-150">
                            <Popover.Popup className="om-design-popover" style={{ width: 340, maxHeight: 340 }}>
                              <Input
                                type="search"
                                size="default"
                                className="om-design-input"
                                inputClassName="px-0"
                                aria-label={t('Search design skills…')}
                                placeholder={t('Search design skills…')}
                                value={skillQuery}
                                onChange={e => setSkillQuery(e.target.value)}
                              />
                              <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
                                {selectedSkills.length > 0 && (
                                  <Button type="button" size="xs" variant="ghost" onClick={clearSelectedSkills}>
                                    {t('Clear design skill')}
                                  </Button>
                                )}
                                {filteredSkills.map(sk => {
                                  const active = selectedSkills.some(x => x.id === sk.id);
                                  return (
                                    <Button
                                      key={sk.id}
                                      type="button"
                                      size="xs"
                                      variant={active ? 'secondary' : 'ghost'}
                                      style={{ justifyContent: 'space-between' }}
                                      onClick={() => toggleSkill(sk)}
                                    >
                                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{active ? '✓ ' : ''}{sk.title}</span>
                                      {sk.scenario && <span className="om-design-badge">{sk.scenario}</span>}
                                    </Button>
                                  );
                                })}
                              </div>
                            </Popover.Popup>
                          </Popover.Positioner>
                        </Popover.Portal>
                      </Popover.Root>
                    </div>

                    <div className="om-design-header-group">
                      <Button type="button" size="xs" variant="primary" icon={<RiFileCopyLine size={14} />} onClick={handleCopyBrief}>
                        {t('Copy to Agent')}
                      </Button>
                    </div>
                  </div>
                </div>

                {manualPrompt && (
                  <div style={{ width: '100%', maxWidth: 820, marginTop: 8 }}>
                    <textarea className="om-design-textarea" readOnly value={manualPrompt} onFocus={e => e.currentTarget.select()} />
                  </div>
                )}
              </div>
            </section>
          </div>
        </main>
      )}

      {/* Motion-aligned full template detail view */}
      {previewTemplate && (
        <SectionErrorBoundary section="design-template-detail" resetKey={previewTemplate.id}>
          <DesignTemplateDetailModal
            key={kitEpoch}
            templates={templates}
            index={Math.max(0, templates.findIndex(tItem => tItem.id === previewTemplate.id))}
            remixing={!kitReady || remixingId === previewTemplate.id}
            studioActions
            onNavigate={nextIdx => { const next = templates[nextIdx]; if (next) setPreviewTemplate(next); }}
            onClose={closePreview}
            onRemix={tpl => void handleRemixTemplate(tpl)}
            onUseWithAgent={handleUseTemplateWithAgent}
          />
        </SectionErrorBoundary>
      )}

      <StudioToastViewport {...toast} />
    </div>
  );
}
