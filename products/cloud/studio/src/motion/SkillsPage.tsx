import { useExternalAgentSetupAvailable } from '../utils/cloudFeatures';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { CategoryStrip } from './CategoryStrip';
import { SkillSubmissionLink } from './SkillSubmissionLink';
import type { TechniqueStudio } from '../../../shared/studio-catalog';
import { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import { useUnsentContent } from './unsentContent';
import { hasSkillBriefContent } from './studioDraftContent';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useToast } from '../hooks/useToast';
import { copyTextWithMethod } from '../utils/clipboard';
import { EmptyState } from '../components/ui/EmptyState';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { studioSkillDefaults, localizedSkillPrompt, skillShotPrompt, aspectRatios, durations, motionSkills, skillCategories, skillShortcut, type MotionSkill, type SkillCategory, type SkillParameters } from './skillCatalog';
import type { AssetDraft } from './AssetComposer';
import { mediaEditorDestination, studioIconTone, studioComingSoon, type StudioDestination } from './creativeStudios';
import { useOptionalWorkspaceChrome } from './WorkspaceChromeContext';
import { buildSuperAgentHandoff } from '../../../shared/capability-hub';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { SuperAgentContextTag, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import { StudioTemplateShelf } from './StudioTemplateShelf';
import { SkillMedia } from './SkillMedia';
import { ComingSoonGuide } from './ComingSoonGuide';
import { GitHubMark } from '../../../packages/design-system/react/GitHubMark';
import { motionApi } from './useWorkspace';
import { isStreamableHttpTransport, setupGuideUrl } from '../../../shared/integration-info';
import type { IntegrationInfo } from '../../../shared/integration';
import { getCachedCloudDisklessMode, isKnownCloudGuest } from '../utils/cloudRuntime';
import { hasDismissedLocalAgentHandoff, TemplateAiMediaPrepStrip, TemplateCopiedHandoffCard } from './TemplateHandoffInfo';
import { useCloudWebMode } from './entitlementModalBus';
import { getPrivateStorageEpoch, subscribePrivateStorageInvalidation } from './swrCache';
import { usePrivateDraftReady } from './useStudioDraftBoundary';
import { AssetPicker } from './AssetBrowser';
import { Popover } from '../components/ui/Popover';
import { Tooltip } from '../components/ui/Tooltip';
import { Collapsible } from '@base-ui/react/collapsible';
import * as tracking from './pageTracking';
import { rememberActiveTemplateAttribution } from './entitlementAttribution';
import { trackV2ElementClicked } from './trackingV2';
import { sanitizeV2EntityId } from '../../../tracking/v2/contract';
import { useSkillLayoutMotion } from './useSkillLayoutMotion';
import './skills.css';
import './sceneDiscovery.css';
import '../../../packages/design-system/studio/discovery.css';
import { RiAddLine, RiArrowRightLine, RiArrowRightUpLine, RiCloseLine, RiFileCopyLine, RiFilmLine, RiFlashlightLine, RiFolderOpenLine, RiPlugLine, RiSearchLine, RiSparklingLine } from 'open-design-ui/icons';

export { skillSubmissionUrl } from './SkillSubmissionLink';

/** Cards lead with the task, like the template library; the upstream project name stays verbatim as the source. */
const displayNameOf = (t: (text: string) => string) => (skill: MotionSkill) => t(skill.title);

/** Compare repository identity, ignoring file paths, query strings and anchors. */
function githubRepositoryOf(source?: string): string | null {
  if (!source) return null;
  try {
    const url = new URL(source);
    if (!['http:', 'https:'].includes(url.protocol) || !['github.com', 'www.github.com'].includes(url.hostname)) return null;
    const [owner, repository] = url.pathname.split('/').filter(Boolean);
    return owner && repository ? `${owner}/${repository.replace(/\.git$/i, '')}`.toLowerCase() : null;
  } catch { return null; }
}

/** Cloud-safe Super Agent execution context carrying selected skill options and pinned reference asset. */
function buildSkillSuperAgentInstructions(
  skill: MotionSkill,
  title: string,
  parameters: SkillParameters,
): string {
  const style = parameters.style.trim();
  const lines = [
    `Apply OpenDesign library Skill "${title}" (id="${skill.id}") via opendesign_catalog(kind="skills", action="get", studio="motion", id="${skill.id}") and present the completed deliverable in the Artifact Viewer.`,
    `Initial skill brief options: aspect="${parameters.aspect}", duration="${parameters.duration}s"${style ? `, style="${style}"` : ''} (use the structured option sources to distinguish user choices from fallbacks; later user changes take precedence).`,
  ];
  if (parameters.reference) {
    lines.push(
      `Pinned reference asset: "${parameters.reference.label}" (assetId="${parameters.reference.assetId}", versionId="${parameters.reference.versionId}"${parameters.reference.modality ? `, modality="${parameters.reference.modality}"` : ''}). Inspect and incorporate this exact asset version rather than substituting another asset.`,
    );
  }
  return lines.join('\n');
}

/** Open-source motion techniques the user can hand to an Agent through OpenMotion MCP. */
export function SkillsPage({ skillId, onSkillChange, routeCategory, onCategoryChange, studio, onExplore, onClose, onCreate, briefs, previewsEnabled = true, hasProject = false, detailOnly = false }: { routeCategory?: SkillCategory | null; onCategoryChange?: (value: SkillCategory | null) => void; detailOnly?: boolean; studio?: TechniqueStudio; previewsEnabled?: boolean; briefs?: Map<string, SkillParameters>; onCreate?: (destination: StudioDestination, draft?: AssetDraft) => void; onExplore?: () => void; onClose?: () => void; skillId: string | null; onSkillChange: (id: string | null) => void; hasProject?: boolean }) {
  const { t, locale } = useI18n(), toast = useToast(), displayName = displayNameOf(t);
  const chrome = useOptionalWorkspaceChrome();
  const externalAgentSetup = useExternalAgentSetupAvailable();
  const comingSoon = studioComingSoon(studio);
  const [query, setQuery] = useState(''), [localCategory, setLocalCategory] = useState<SkillCategory | null>(null);
  const category = routeCategory === undefined ? localCategory : routeCategory;
  const setCategory = routeCategory !== undefined && onCategoryChange ? onCategoryChange : setLocalCategory;
  const [picking, setPicking] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [instantDetail, setInstantDetail] = useState(false);
  const main = useRef<HTMLDivElement>(null);
  const captureLayout = useSkillLayoutMotion(main, instantDetail);
  const detailClose = useRef<HTMLButtonElement>(null);
  const briefInput = useRef<HTMLTextAreaElement>(null);
  const studioDefaults = useMemo<SkillParameters>(() => studioSkillDefaults(studio?.id), [studio]);
  const [parameters, setParameters] = useState<SkillParameters>(studioDefaults), [manualCopy, setManualCopy] = useState<{ text: string; surface: 'instruction' | 'command' } | null>(null);
  const epoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateStorageEpoch, () => 0);
  if (parameters.privateEpoch !== undefined && parameters.privateEpoch !== epoch) {
    setParameters(studioDefaults);
    setManualCopy(null);
  }
  // Same install guide as template instructions; cloud web points at /install.md, local falls back to the repository guide.
  const [cloudMcp, setCloudMcp] = useState(() => getCachedCloudDisklessMode());
  const [installUrl, setInstallUrl] = useState(() => (
    getCachedCloudDisklessMode() && typeof window !== 'undefined'
      ? `${window.location.origin.replace(/\/+$/, '')}/install.md`
      : setupGuideUrl(null)
  ));
  useEffect(() => {
    if (!externalAgentSetup) return;
    let cancelled = false;
    const fetchPublicConnect = async () => {
      const res = await fetch('/connect/integration');
      if (!res.ok) throw new Error('Unavailable');
      return res.json() as Promise<IntegrationInfo>;
    };
    const load = isKnownCloudGuest()
      ? fetchPublicConnect()
      : motionApi<IntegrationInfo>('/integration').catch(fetchPublicConnect);
    load
      .then(info => {
        if (cancelled) return;
        const isCloud = isStreamableHttpTransport(info.transport);
        setCloudMcp(isCloud);
        setInstallUrl(setupGuideUrl(info));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [externalAgentSetup]);
  const instruction = useRef<HTMLPreElement>(null), command = useRef<HTMLPreElement>(null), search = useRef<HTMLInputElement>(null);
  // Select the failed text in its own visible surface so one ⌘C copies the requested content.
  useEffect(() => {
    if (!manualCopy || (manualCopy.surface === 'command' && !commandOpen)) return;
    const element = manualCopy.surface === 'command' ? command.current : instruction.current;
    if (element?.isConnected) { element.focus(); window.getSelection()?.selectAllChildren(element); }
  }, [manualCopy, commandOpen]);
  const catalog = useMemo(() => studio ? studio.techniques.flatMap(id => motionSkills.filter(skill => skill.id === id)) : motionSkills, [studio]);
  const selected = catalog.find(skill => skill.id === skillId) ?? null;
  useUnsentContent(() => selected !== null && hasSkillBriefContent(parameters));
  const sourceRepository = githubRepositoryOf(selected?.repository);
  const sharedCoverRepository = sourceRepository !== null && sourceRepository === githubRepositoryOf(selected?.cover?.source);
  const matching = (group: SkillCategory | null, text: string) => {
    const byCategory = catalog.filter(skill => !group || skill.category === group);
    if (!text.trim()) return byCategory;
    return rankSearchResults(byCategory, text, skill => ({
      id: skill.id,
      title: displayName(skill),
      subtitle: t(skill.category),
      description: t(skill.useWhen),
      tags: [skill.category, skill.name],
      aliases: [
        skill.title,
        skill.tagline,
        t(skill.tagline),
        t(skill.output),
        skill.repository ?? 'OpenMotion',
      ],
    })).map(result => result.item);
  };
  const deferredQuery = useDeferredValue(query);
  const deferredCategory = useDeferredValue(category);
  const visible = useMemo(() => matching(deferredCategory, deferredQuery), [deferredQuery, deferredCategory, t, catalog]);
  const featured = studio ? catalog[0] : undefined;
  const featureInHero = featured?.cover?.poster && !deferredQuery.trim();
  const cards = featureInHero ? visible.filter(skill => skill.id !== featured.id) : visible;
  const recording = parameters.reference && parameters.reference.modality !== 'image';
  const canCreateShot = Boolean(studio && !comingSoon && onCreate && !recording);
  const startShot = () => {
    if (!studio || comingSoon || !selected || !onCreate) return;
    const reference = parameters.reference;
    if (reference && reference.modality !== 'image') return;
    const destination = mediaEditorDestination(reference ? 'image-to-video' : 'text-to-video');
    const workId = sanitizeV2EntityId(selected.id);
    trackV2ElementClicked({
      page: 'template_detail',
      area: 'skills_library',
      element: 'use_template',
      ...(workId ? { work_id: workId } : {}),
      option_value: reference ? 'image_to_video' : 'text_to_video',
    }, { studio: 'motion' });
    onCreate(destination, { privateEpoch: parameters.privateEpoch, modality: 'video', prompt: skillShotPrompt(selected, parameters, t), shotPreferences: { aspect: parameters.aspect, duration: parameters.duration },
      references: reference ? [{ reference: { assetId: reference.assetId, versionId: reference.versionId }, name: reference.label }] : [] });
  };
  const updateBrief = (next: SkillParameters, selectedOption?: 'aspect' | 'duration' | 'style') => {
    if (selectedOption && !next.explicitOptions?.includes(selectedOption)) {
      next = { ...next, explicitOptions: [...(next.explicitOptions ?? []), selectedOption] };
    }
    if (selected) briefs?.set(selected.id, next);
    setParameters(next);
  };
  // One page view per visit; one detail view per opened Skill; one search result per settled query (500 ms after typing stops).
  useEffect(() => { if (!detailOnly) tracking.reportSkillsPageView(hasProject); }, []);
  const detailView = useRef<string | undefined>(undefined), searchId = useRef<string | undefined>(undefined);
  useEffect(() => {
    detailView.current = selected ? tracking.newTrackingId() : undefined;
    if (selected && detailView.current) {
      rememberActiveTemplateAttribution({ skillId: selected.id, hookOrigin: 'skill_detail' });
      tracking.reportSkillDetailShown(selected, detailView.current);
    }
  }, [selected?.id]);
  useEffect(() => { if (selected) briefInput.current?.focus({ preventScroll: true }); }, [selected?.id]);
  // Any change to the query, category or interface language (which changes what matches) ends the previous search; a card opened before the new one settles carries no search id.
  const latestResultCount = useRef(visible.length);
  useEffect(() => { latestResultCount.current = visible.length; }, [visible.length]);
  useEffect(() => {
    searchId.current = undefined;
    if (!query.trim()) return;
    const timer = setTimeout(() => { searchId.current = tracking.newTrackingId(); tracking.reportSkillSearch(searchId.current, query, latestResultCount.current, category); }, 500);
    return () => clearTimeout(timer);
  }, [query, category, locale]);
  const pickCategory = (value: SkillCategory | null) => {
    setCategory(value);
    tracking.reportSkillCategory(value, matching(value, query).length);
  };
  // The instruction follows the interface language, including the example brief and borrowed technique.
  const prompt = selected ? localizedSkillPrompt(selected, parameters, locale, installUrl, t, cloudMcp) : '';
  const shortcut = selected ? skillShortcut({ ...selected, title: displayName(selected), example: t(selected.example) }, parameters, locale, installUrl, cloudMcp) : '';
  const latest = useRef({ instruction: prompt, command: shortcut }); latest.current = { instruction: prompt, command: shortcut };
  const open = (skill: MotionSkill, position: number) => {
    if (!selected) captureLayout();
    rememberActiveTemplateAttribution({ skillId: skill.id, hookOrigin: 'skill_open' });
    tracking.reportSkillCardOpened(skill, position, searchId.current);
    onSkillChange(skill.id);
  };
  const [copiedHandoff, setCopiedHandoff] = useState(false);
  const cloudWeb = useCloudWebMode();
  const draftReady = usePrivateDraftReady(cloudWeb, parameters.privateEpoch);
  // A failed copy keeps its exact text for manual copying only until the brief changes; then show the live text again.
  useEffect(() => { setManualCopy(null); }, [prompt, shortcut]);
  // The brief belongs to one skill; any route change (card, history, link) starts a fresh brief.
  useEffect(() => { setPicking(false); setParameters((skillId && briefs?.get(skillId)) || studioDefaults); setManualCopy(null); setCopiedHandoff(false); setCommandOpen(false); }, [skillId, studioDefaults, briefs]);
  async function copy(surface: 'instruction' | 'command' = 'instruction') {
    if (!selected) return;
    const text = surface === 'command' ? shortcut : prompt, attempt = tracking.newTrackingId(), brief = parameters, view = detailView.current;
    if (surface === 'command') tracking.reportSkillCommandCopyClicked(selected, view, attempt);
    else tracking.reportSkillDetailClick(selected, 'copy_instruction', view, attempt);
    try {
      const method = await copyTextWithMethod(text);
      if (!method) throw new Error('Clipboard copy failed');
      setManualCopy(null);
      if (surface === 'instruction' && latest.current[surface] === text) setCopiedHandoff(!hasDismissedLocalAgentHandoff());
      toast.showToast(t('Copied. Paste into your Agent.'), 'info');
      tracking.reportSkillCopyResult(selected, surface, 'clipboard_written', attempt, brief, view, method);
    }
    catch {
      // A late failure for a brief that has since changed must not restore stale text.
      if (latest.current[surface] !== text) return;
      tracking.reportSkillCopyResult(selected, surface, 'manual_fallback_shown', attempt, brief, view);
      setCopiedHandoff(false);
      setManualCopy({ text, surface }); toast.showToast(t(surface === 'command' ? 'Copy failed. Select and copy the command below.' : 'Copy failed. Select and copy the instruction below.'), 'error', 'feedback');
    }
  }
  const closeDetail = () => {
    if (!selected) return;
    captureLayout();
    tracking.reportSkillDetailClick(selected, 'close_detail', detailView.current);
    onSkillChange(null);
  };
  return <Collapsible.Root open={Boolean(selected)} className={detailOnly ? 'om-collection-skill' : 'om-gallery-surface om-skills-page om-skills-library'} data-detail={Boolean(selected)}
    onPointerDownCapture={() => setInstantDetail(false)} onKeyDownCapture={() => setInstantDetail(true)}
    onKeyDown={detailOnly ? event => {
      if (event.key !== 'Escape' || event.defaultPrevented || commandOpen) return;
      event.preventDefault();
      closeDetail();
    } : undefined}>
    <StudioToastViewport {...toast} />
    {!detailOnly && <div ref={main} className="om-skills-main">
      <main className="om-gallery-results">
        {studio ? <section className="om-specialty-intro" data-coming-soon={comingSoon || undefined}>
          <div><h1 className="om-title"><span className="om-studio-heading-icon" data-tone={studioIconTone(studio)}><RemixIcon name={studio.icon} size={24} /></span>{t(studio.title)}</h1><p className="om-muted">{t(studio.briefHint)}</p>
            {comingSoon ? <ComingSoonGuide compact /> : onCreate && <div className="om-specialty-actions">
              <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={() => onCreate(mediaEditorDestination(studio.scenes[0]))}><RiAddLine size={16} />{t(studio.createLabel)}</Button>
              {studio.id === 'marketing' && <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => onCreate(mediaEditorDestination('text-to-video'))}>{t('Create an ad clip')}</Button>}
            </div>}
          </div>{featured?.cover?.poster && <Button variant="plain" className="om-specialty-feature" onClick={() => open(featured, 1)}>
            <img src={featured.cover.poster} alt="" /><span className="om-button om-media-caption">{t(featured.title)}<RiArrowRightLine size={16} /></span>
          </Button>}
        </section> : <section className="om-gallery-intro om-gallery-page-intro om-skills-intro">
          <h1>{t('Teach your Agent new moves.')}</h1>
          <div className="om-skills-heading-actions">
            <SkillSubmissionLink />
            {onClose && <Tooltip label={t('Close')}>
              <Button size="xs" type="button" variant="ghost" className="om-button om-icon-button" onClick={onClose} aria-label={t('Close')} icon={<RiCloseLine size={16} className="motion-icon" />} />
            </Tooltip>}
          </div>
          <p>{t('Pick a skill, fill in the brief and copy the instruction. Your Agent builds an editable project in OpenMotion.')}</p>
        </section>}
        {studio && chrome && !query.trim() && <StudioTemplateShelf key={studio.id + locale} studio={studio.id} root={main} active={previewsEnabled && !selected} />}
        {studio && <header className="om-studio-skills-heading"><h2 className="om-title om-studio-techniques-title">{t(studio.id === '3d' ? '3D Creative Skills' : 'Creative Skills')}</h2>{comingSoon && <p className="om-muted">{t('While the Studio is coming soon, choose a Skill below and copy its brief to your Agent to start creating.')}</p>}</header>}
        <div className="om-gallery-sticky-header">
          <div className="om-gallery-toolbar om-skills-toolbar">
            {!studio && <CategoryStrip label="Skill category" selection={category} neutral>
              <Button variant="plain" aria-pressed={!category} onClick={() => pickCategory(null)}>{t('All')}</Button>
              {skillCategories.map(value => <Button variant="plain" key={value} aria-pressed={category === value} onClick={() => pickCategory(value)}>{t(value)}</Button>)}
            </CategoryStrip>}
            {!chrome && <Input ref={search} size="default" type="search" className="om-search-field" prefix={<RiSearchLine size={16} className="motion-icon text-text-muted" />} maxLength={200} value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Search skills...')} aria-label={t('Search skills')} />}
          </div>
        </div>
        <div className="om-gallery-masonry om-skills-grid">
          {cards.map((skill, index) => <SkillCard key={skill.id} skill={skill} name={displayName(skill)} useWhen={t(skill.useWhen)} selected={skill.id === skillId} onSelect={() => open(skill, index + (featureInHero ? 2 : 1))} />)}
        </div>
        {!visible.length && (
          <EmptyState
            icon="search-line"
            title={t('No matching skills.')}
            actions={[{
              label: t('Clear filters'),
              onClick: () => { setQuery(''); setCategory(null); tracking.reportSkillFiltersCleared(); },
            }]}
          />
        )}
      </main>
    </div>}
    <Collapsible.Panel render={<aside />} className="om-skill-detail om-surface-divider om-detail-reveal" data-instant={instantDetail}
      inert={!selected} aria-hidden={!selected || undefined} aria-label={selected ? displayName(selected) : undefined}>
      <RetainedDetailContent>{selected ? <>
      <header className="om-skill-detail-header"><h2 className="om-subtitle">{displayName(selected)}</h2><Button size="xs" variant="ghost" ref={detailClose} className="motion-icon-button" aria-label={t('Close skill')} onClick={closeDetail} icon={<RiCloseLine size={18} />} /></header>
      <SkillMedia key={selected.id} skill={selected} large />
      <div className="om-skill-summary">
        <p className="om-muted">{t(selected.useWhen)}</p>
        <p className="om-skill-output"><strong>{t('You get')}</strong><span>{t(selected.output)}</span></p>
      </div>
      <section className="om-skill-form" aria-label={t('Brief')}>
        <label><span className="om-subtitle">{t('Your brief')}</span><span className="om-field"><textarea ref={briefInput} rows={2} maxLength={500} value={parameters.subject} placeholder={t(selected.example)} onChange={event => updateBrief({ ...parameters, subject: event.target.value })} /></span></label>
        {studio && <fieldset><legend className="om-subtitle">{t('Reference asset')}</legend><div className="om-specialty-actions">
          <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => setPicking(true)}><RiFolderOpenLine size={15} />{parameters.reference?.label ?? t('Choose an asset')}</Button>
          {parameters.reference && <Button variant="plain" className="om-nav-item" aria-label={t('Remove reference: {name}', { name: parameters.reference.label })} onClick={() => updateBrief({ ...parameters, reference: undefined })}><RiCloseLine size={15} /></Button>}
        </div></fieldset>}
        <details className="om-skill-options" onToggle={event => tracking.reportSkillDetailClick(selected, 'toggle_options', detailView.current, undefined, event.currentTarget.open)}>
          <summary className="om-subtitle">{t('Customize options (optional)')}</summary>
          <div className="om-skill-options-body">
            <fieldset><legend className="om-subtitle">{t('Duration')}</legend><div className="om-segmented">{durations.map(value => <Button variant="plain" key={value} className="om-nav-item" aria-pressed={parameters.duration === value} onClick={() => updateBrief({ ...parameters, duration: value }, 'duration')}>{t('{count}s', { count: value })}</Button>)}</div></fieldset>
            <fieldset><legend className="om-subtitle">{t('Aspect ratio')}</legend><div className="om-segmented">{aspectRatios.map(value => <Button variant="plain" key={value} className="om-nav-item" aria-pressed={parameters.aspect === value} onClick={() => updateBrief({ ...parameters, aspect: value }, 'aspect')}>{value}</Button>)}</div></fieldset>
            <label><span className="om-subtitle">{t('Style (optional)')}</span><Input maxLength={200} value={parameters.style} placeholder={t('e.g. dark background, neon green accents')} onChange={event => updateBrief({ ...parameters, style: event.target.value }, 'style')} /></label>
          </div>
        </details>
      </section>
      {externalAgentSetup && <details className="om-skill-prompt" open={manualCopy?.surface === 'instruction' || undefined} aria-label={t('Agent instruction')} onToggle={event => tracking.reportSkillDetailClick(selected, 'toggle_instruction', detailView.current, undefined, event.currentTarget.open)}>
        <summary className="om-subtitle">{t('Agent instruction')}</summary>
        <pre ref={instruction} data-manual={manualCopy?.surface === 'instruction'} tabIndex={0}>{manualCopy?.surface === 'instruction' ? manualCopy.text : prompt}</pre>
      </details>}
      <div className="om-skill-provenance">
      {selected.repository ? <a className="om-skill-source" href={selected.repository} target="_blank" rel="noopener noreferrer" onClick={() => tracking.reportSkillDetailClick(selected, 'view_source', detailView.current)}><GitHubMark width={14} height={14} /><span>{selected.repository.replace(/^https?:\/\/github\.com\//, '')}</span><span className="om-skill-license">{selected.license === 'See repository' ? t('See repository') : selected.license}</span><RiArrowRightUpLine size={14} className="motion-icon" /></a>
        : <p className="om-skill-source"><RiFlashlightLine size={16} /><span>{t('OpenMotion skill')}</span></p>}
      {selected.cover?.source && !sharedCoverRepository && <p className="om-skill-credit"><span>{t('Cover source')}</span>{/^https?:\/\//.test(selected.cover.source)
        ? <a href={selected.cover.source} target="_blank" rel="noopener noreferrer">{selected.cover.source.replace(/^https?:\/\//, '')}</a>
        : selected.cover.source}</p>}
      </div>
      <footer className="om-skill-footer">
        {externalAgentSetup && copiedHandoff && <TemplateCopiedHandoffCard mode={cloudWeb ? 'cloud' : 'local'} kind="skill" onOpenConnections={chrome ? () => chrome.openConnections('home_composer') : undefined} onDismiss={() => setCopiedHandoff(false)} />}
        {studio && !comingSoon && onCreate && (recording
          ? <p className="om-muted">{t('Use the Agent brief to work with this recording. Clip generation accepts a still image as its first frame.')}</p>
          : <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={startShot}><RiFilmLine size={16} />{t('Create a shot from this brief')}</Button>)}
        <div className="om-skill-actions">
          {chrome?.openInSuperAgent && <Button disabled={!draftReady} size="sm" variant="ghost" className="om-button h-auto" onClick={() => {
            tracking.reportSkillDetailClick(selected, 'run_super_agent', detailView.current);
            const title = displayName(selected);
            const referenceAttachment: SuperAgentResourceAttachment | undefined = parameters.reference
              ? {
                  id: parameters.reference.assetId,
                  assetId: parameters.reference.assetId,
                  versionId: parameters.reference.versionId,
                  kind: 'asset',
                  title: parameters.reference.label,
                  ...(parameters.reference.modality ? { modality: parameters.reference.modality } : {}),
                  previewUrl: assetMediaUrl(parameters.reference.assetId, parameters.reference.versionId),
                }
              : undefined;
            const option = (key: 'aspect' | 'duration' | 'style', optionKey: string, label: string): SuperAgentContextTag => ({
              kind: 'param', optionKey, label, source: parameters.explicitOptions?.includes(key) ? 'explicit' : 'default',
            });
            chrome.openInSuperAgent!(buildSuperAgentHandoff(
              { kind: 'skill', id: selected.id, title, subtitle: t(selected.tagline), tags: [selected.category], ...(studio?.id === 'game' ? { studio: 'game' as const } : (studio || cloudWeb) ? { studio: 'motion' as const } : {}) },
              {
                prompt: parameters.subject.trim() || undefined,
                // The hosted Super Agent already has its tools, so it must not get the external-agent install steps.
                hiddenInstructions: cloudWeb
                  ? buildSkillSuperAgentInstructions(selected, title, parameters)
                  : (prompt || undefined),
                ...(referenceAttachment ? { attachments: [referenceAttachment] } : {}),
                contextTags: [
                  option('aspect', 'motionAspect', parameters.aspect),
                  option('duration', 'motionDuration', `${parameters.duration}s`),
                  ...(parameters.style.trim() ? [option('style', 'skillStyle', parameters.style.trim())] : []),
                ],
                motionOptions: { aspect: parameters.aspect, duration: `${parameters.duration}s` },
                locale,
              },
            ));
          }}><RiSparklingLine size={16} />{t('Run in Super Agent')}</Button>}
          {externalAgentSetup && <>
            <Button size="sm" variant="ghost" className="om-button om-skill-copy-action h-auto" data-primary={!canCreateShot || undefined} onClick={() => void copy()}><RiFileCopyLine size={16} />{t('Copy for Agent')}</Button>
            <Popover open={commandOpen} onOpenChange={open => { setCommandOpen(open); setManualCopy(null); if (open) tracking.reportSkillDetailClick(selected, 'open_command', detailView.current); }} side="top" align="end" aria-label={t('Use in another AI Agent')} className="om-skill-shortcut"
              trigger={<Button size="sm" variant="ghost" className="om-button h-auto"><RiPlugLine size={16} />{t('Connect Agent')}</Button>}>
              <strong>{t('Use in another AI Agent')}</strong>
              <p className="om-muted">{t('Copy this command into a chat with Codex, Claude or another AI Agent to run this skill.')}</p>
              <pre ref={command} data-manual={manualCopy?.surface === 'command'} tabIndex={0}>{manualCopy?.surface === 'command' ? manualCopy.text : shortcut}</pre>
              <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={() => void copy('command')}><RiFileCopyLine size={16} />{t('Copy command')}</Button>
            </Popover>
          </>}
        </div>
        {(chrome || onCreate) && <TemplateAiMediaPrepStrip pageName="skills" skillId={selected.id} onGenerate={() => {
          if (onCreate) { onCreate(mediaEditorDestination('text-to-image')); return; }
          chrome?.openAssets();
        }} />}
      </footer>
      </> : null}</RetainedDetailContent>
    </Collapsible.Panel>
    {studio && selected && picking && <AssetPicker onClose={() => setPicking(false)} onPick={(reference, asset) => {
      const number = asset.versions.findIndex(version => version.id === reference.versionId) + 1;
      const modality = asset.modality === '3d' ? undefined : asset.modality;
      updateBrief({ ...parameters, privateEpoch: epoch, reference: { ...reference, modality, label: `${asset.name} · V${number}` } });
      setPicking(false);
    }} />}
  </Collapsible.Root>;
}

/** Keep the last rendered brief intact until the panel's exit transition unmounts it. */
function RetainedDetailContent({ children }: { children: ReactElement | null }) {
  const [content, setContent] = useState(children);
  if (children && children !== content) setContent(children);
  return children ?? content;
}

export function SkillCard({ skill, name, useWhen, selected, onSelect }: { skill: MotionSkill; name: string; useWhen: string; selected: boolean; onSelect: () => void }) {
  const [hovered, setHovered] = useState(false), [visible, setVisible] = useState(false);
  const card = useRef<HTMLButtonElement>(null);
  // Autoplay while at least half the card is on screen (paused off screen, so only the visible few load).
  // Reduced-motion users keep hover-to-play.
  useEffect(() => {
    const element = card.current;
    if (!element || typeof IntersectionObserver === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.5 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const active = hovered || visible;
  const setActive = setHovered;
  return <Button variant="plain" ref={card} type="button" className="om-card om-skill-gallery-card" data-interactive data-skill-id={skill.id} data-selected={selected}
    onClick={onSelect} aria-pressed={selected} aria-labelledby={`skill-title-${skill.id}`} aria-describedby={`skill-purpose-${skill.id}`}
    onMouseEnter={() => setActive(true)} onMouseLeave={() => setActive(false)} onFocus={() => setActive(true)} onBlur={() => setActive(false)}>
    <span className="om-gallery-cover om-skill-card-demo">
      <SkillMedia skill={skill} playing={active} />
    </span>
    <span className="om-skill-card-meta">
      <span className="om-skill-card-heading"><strong id={`skill-title-${skill.id}`}>{name}</strong></span>
      <span className="om-skill-card-purpose" id={`skill-purpose-${skill.id}`} title={useWhen}>{useWhen}</span>
    </span>
  </Button>;
}
