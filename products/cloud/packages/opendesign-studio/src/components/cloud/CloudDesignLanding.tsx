import { ArrowUp, Brush, ChevronDown, ChevronLeft, ChevronRight, Plus, Search, Sparkles, X } from '../../shims/lucide-icons';
import { Button } from 'open-design-ui/button';
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from 'open-design-ui/dropdown';
import { Input } from 'open-design-ui/input';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../../i18n';
import { workbenchHost } from '../../platform/hosted-runtime';
import type {
  DesignCloudClient, DesignProjectSummary, DesignSystemSummary, DesignTemplate, DesignTemplateProjectInput,
  DesignTrashedProjectSummary,
} from '../../providers/design-cloud-client';
import { CloudDesignSystemsModal, CloudTemplateGalleryModal } from './CloudCatalogGallery';
import { CloudDesignSystemPopover } from './CloudDesignSystemPopover';
import { catalogCopy } from './catalog-copy';
import { categories, category, sceneCopy, scenes, type Scene } from './design-landing-catalog';
import { DesignDeckArtwork } from './DesignDeckArtwork';
import { DesignProjectCover } from './DesignProjectCover';
import styles from './CloudDesignLanding.module.css';

const RECENT_LIMIT = 6;

type Tab = typeof categories[number] | 'all' | 'projects' | 'trash' | 'systems';
type Gallery = { kind: 'templates' | 'systems'; id?: string };

export interface CloudCatalogFilterItem {
  id: string;
  label: string;
  count?: number;
}

export interface CloudCatalogFilterRailProps {
  items: readonly CloudCatalogFilterItem[];
  activeId: string;
  onSelect(id: string): void;
  query: string;
  onQueryChange(value: string): void;
  searchPlaceholder: string;
  headerTools?: ReactNode;
}

interface Props {
  client: DesignCloudClient;
  templates: DesignTemplate[];
  systems: DesignSystemSummary[];
  projects?: DesignProjectSummary[];
  trashedProjects?: DesignTrashedProjectSummary[];
  creating?: string;
  hosted: boolean;
  pilotEnabled: boolean;
  workspaceReadOnly: boolean;
  isGuest?: boolean;
  catalogOnly?: boolean;
  activeScenario?: string;
  headerTools?: ReactNode;
  renderCatalogFilterRail?(props: CloudCatalogFilterRailProps): ReactNode;
  onAttachTemplate?(item: DesignTemplate): void;
  onAttachSystem?(item: DesignSystemSummary): void;
  onSelectImageCategory?(): void;
  onSelectScenarioCategory?(scenario: string): void;
  create(input: Omit<DesignTemplateProjectInput, 'requestId'>, prompt?: string): Promise<void>;
  onOpenProject(project: DesignProjectSummary): void;
  renderProject(project: DesignProjectSummary): ReactNode;
  renderTrashedProject?(project: DesignTrashedProjectSummary): ReactNode;
}

function Preview({
  template, fallbackSrc, hovering,
}: {
  template: DesignTemplate;
  fallbackSrc: string;
  hovering: boolean;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(false);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);

  const posterUrl = template.previewPosterUrl;
  const videoUrl = template.previewVideoUrl;
  const holdMs = template.previewHoldMs;
  const useBaked = !mediaFailed && Boolean(posterUrl || videoUrl);
  const idlePlays = Boolean(videoUrl && holdMs != null && holdMs > 0);
  const showVideo = visible && useBaked && Boolean(videoUrl) && (idlePlays || hovering);

  useEffect(() => {
    setMediaFailed(false);
    setVideoReady(false);
  }, [posterUrl, videoUrl]);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(!!entry?.isIntersecting),
      { rootMargin: '200px' },
    );
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !showVideo || holdMs == null || holdMs <= 0) return;
    const holdSec = holdMs / 1000;
    const clamp = (t: number) => {
      if (hovering) {
        if (t < holdSec) v.currentTime = holdSec;
      } else if (t >= holdSec) {
        v.currentTime = 0;
      }
    };
    type RVFCVideo = HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
      cancelVideoFrameCallback?: (id: number) => void;
    };
    const vv = v as RVFCVideo;
    clamp(v.currentTime);
    if (typeof vv.requestVideoFrameCallback === 'function') {
      let id = 0;
      const tick = (_now: number, meta: { mediaTime: number }) => {
        clamp(meta?.mediaTime ?? v.currentTime);
        id = vv.requestVideoFrameCallback!(tick);
      };
      id = vv.requestVideoFrameCallback(tick);
      return () => vv.cancelVideoFrameCallback?.(id);
    }
    const onTime = () => clamp(v.currentTime);
    v.addEventListener('timeupdate', onTime);
    return () => v.removeEventListener('timeupdate', onTime);
  }, [showVideo, hovering, holdMs]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !showVideo) return;
    const tryPlay = () => {
      const p = v.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    };
    tryPlay();
    v.addEventListener('canplay', tryPlay);
    return () => {
      v.removeEventListener('canplay', tryPlay);
      v.pause();
    };
  }, [showVideo]);

  return <span ref={host} className={styles.thumb}>
    {useBaked ? <>
      {posterUrl && (
        <img src={posterUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onError={() => setMediaFailed(true)} />
      )}
      {showVideo && videoUrl && (
        <video ref={videoRef} src={videoUrl} poster={posterUrl} muted playsInline loop preload="metadata"
          data-ready={videoReady ? 'true' : undefined}
          onLoadedData={() => setVideoReady(true)}
          onError={() => { if (!posterUrl) setMediaFailed(true); }} />
      )}
    </> : (
      visible && <iframe src={fallbackSrc} title={template.title} sandbox="" loading="lazy" tabIndex={-1} aria-hidden="true" />
    )}
  </span>;
}

const ZH_SUBTITLE_MAP: Record<string, string> = {
  marketing: '营销推广',
  presentation: '演示文稿',
  'design-craft': '精研设计',
  design: '视觉设计',
  general: '通用',
  'themed & unique': '主题风格',
  'themed and unique': '主题风格',
  saas: 'SaaS 产品',
  editorial: '编辑排版',
  portfolio: '作品集',
  ecommerce: '电商零售',
  'e-commerce': '电商零售',
  finance: '金融数据',
  developer: '开发者工具',
  education: '教育培训',
  healthcare: '医疗健康',
  lifestyle: '生活方式',
  agency: '创意机构',
  creative: '创意视觉',
  minimal: '极简风',
  corporate: '企业商务',
  enterprise: '企业级',
  brand: '品牌视觉',
  product: '产品展示',
  dashboard: '数据看板',
  prototype: '交互原型',
  document: '排印文档',
  poster: '海报平面',
  deck: '演示文稿',
  webgl: 'WebGL',
  'mobile-app': '移动应用',
  'live-artifact': '数据看板',
  'web-clone': '网页复刻',
};

function localizeMetaTag(raw: string | undefined, zh: boolean): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (!zh) return trimmed;
  return ZH_SUBTITLE_MAP[trimmed.toLowerCase()] ?? trimmed;
}

function TemplateTile({
  item, fallbackSrc, categoryLabel, subtitleTag, attachLabel, useLabel, attachDisabled, useDisabled, isCreating, onOpen, onAttach, onUse,
}: {
  item: DesignTemplate;
  fallbackSrc: string;
  categoryLabel: string;
  subtitleTag?: string;
  attachLabel: string;
  useLabel: string;
  attachDisabled: boolean;
  useDisabled: boolean;
  isCreating?: boolean;
  onOpen(): void;
  onAttach(): void;
  onUse(): void;
}) {
  const [hovering, setHovering] = useState(false);
  const meta = subtitleTag && subtitleTag !== categoryLabel ? `${categoryLabel} · ${subtitleTag}` : categoryLabel;
  return <article className={styles.tile}
    data-creating={isCreating ? 'true' : undefined}
    onMouseEnter={() => setHovering(true)}
    onMouseLeave={() => setHovering(false)}>
    <Button type="button" variant="plain" data-variant="plain" className={styles.view} onClick={onOpen}>
      <Preview template={item} fallbackSrc={fallbackSrc} hovering={hovering} />
      <strong>{item.title}</strong><small>{meta}</small>
    </Button>
    <div className={styles.actions}>
      <Button type="button" variant="plain" data-variant="plain" disabled={attachDisabled} onClick={onAttach}>{attachLabel}</Button>
      <Button type="button" variant="plain" data-variant="plain" disabled={useDisabled} onClick={onUse}>{useLabel}</Button>
    </div>
  </article>;
}

function CategoryRail({ children, active }: { children: ReactNode; active: Tab }) {
  const rail = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(false);
  const [right, setRight] = useState(false);
  const { locale } = useI18n();
  useEffect(() => {
    const node = rail.current!;
    const measure = () => {
      setLeft(node.scrollLeft > 1);
      setRight(node.scrollWidth - node.clientWidth - node.scrollLeft > 1);
    };
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    resize?.observe(node);
    node.addEventListener('scroll', measure);
    measure();
    return () => { resize?.disconnect(); node.removeEventListener('scroll', measure); };
  }, [children]);
  useEffect(() => {
    const node = rail.current!;
    const selected = node.querySelector<HTMLElement>('[aria-pressed=true]');
    if (!selected) return;
    const offset = selected.getBoundingClientRect().left - node.getBoundingClientRect().left;
    if (offset < 0 || offset + selected.offsetWidth > node.clientWidth) node.scrollLeft += offset;
  }, [active]);
  const zh = locale.startsWith('zh');
  return <>
    {left && <Button type="button" variant="plain" data-variant="plain" aria-label={zh ? '向左滚动' : 'Scroll left'} onClick={() => rail.current?.scrollBy({ left: -300 })}><ChevronLeft size={16} /></Button>}
    <div ref={rail} className={styles.rail} dir="ltr">{children}</div>
    {right && <Button type="button" variant="plain" data-variant="plain" aria-label={zh ? '向右滚动' : 'Scroll right'} onClick={() => rail.current?.scrollBy({ left: 300 })}><ChevronRight size={16} /></Button>}
  </>;
}

const featured = ['saas-landing', 'web-prototype-taste-soft', 'web-prototype-taste-editorial', 'web-prototype-taste-brutalist', 'kami-landing'];
function rank(item: DesignTemplate) {
  const index = featured.indexOf(item.templateId);
  return index < 0 ? (['blank', 'portfolio'].includes(item.templateId) ? 100 : 50) : index;
}

export function CloudDesignLanding({
  client,
  templates,
  systems,
  projects,
  trashedProjects,
  creating,
  hosted,
  pilotEnabled,
  workspaceReadOnly,
  isGuest = false,
  catalogOnly = false,
  activeScenario,
  headerTools,
  renderCatalogFilterRail,
  onAttachTemplate,
  onAttachSystem,
  onSelectImageCategory,
  onSelectScenarioCategory,
  create,
  onOpenProject,
  renderProject,
  renderTrashedProject,
}: Props) {
  const { locale, t } = useI18n();
  const zh = locale.startsWith('zh');
  const copy = catalogCopy(locale);
  const labels = sceneCopy(zh);
  const hasTrashTab = !catalogOnly && !isGuest && Boolean(renderTrashedProject);
  const [scene, setScene] = useState<Scene>(() => (
    activeScenario && (categories as readonly string[]).includes(activeScenario)
      ? (activeScenario as Scene)
      : 'prototype'
  ));
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window !== 'undefined') {
      const requestedTab = new URLSearchParams(window.location.search).get('tab');
      if (requestedTab === 'trash' && hasTrashTab) return 'trash';
      if (requestedTab === 'projects' && !catalogOnly) return 'projects';
    }
    if (activeScenario === 'all') return 'all';
    if (activeScenario && (categories as readonly string[]).includes(activeScenario)) {
      return activeScenario as typeof categories[number];
    }
    return 'prototype';
  });
  const lastTemplateTab = useRef<Tab>(tab);
  const lastActiveScenarioRef = useRef(activeScenario);
  const [query, setQuery] = useState('');
  const [gallery, setGallery] = useState<Gallery>();
  const [template, attachTemplate] = useState<DesignTemplate>();
  const [system, attachSystem] = useState<DesignSystemSummary>();
  const [prompt, setPrompt] = useState('');
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setPlaceholderIndex(0);
  }, [scene]);

  useEffect(() => {
    if (catalogOnly) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const timer = window.setInterval(() => setPlaceholderIndex(n => n + 1), 7000);
    return () => window.clearInterval(timer);
  }, [catalogOnly, scene]);

  function trackClick(area: string, element: string, extra?: Record<string, string>) {
    workbenchHost()?.track('element_clicked', { area, element, ...extra });
  }

  function triggerGuestSignIn(area: string, element: string, workId?: string) {
    trackClick(area, element, {
      hook_id: 'header_signin',
      ...(workId ? { work_id: workId } : {}),
    });
    workbenchHost()?.signIn();
  }

  useEffect(() => {
    if (activeScenario === lastActiveScenarioRef.current) return;
    lastActiveScenarioRef.current = activeScenario;
    if (!activeScenario) return;
    if (activeScenario === 'all') {
      setTab('all');
      setQuery('');
      return;
    }
    if ((categories as readonly string[]).includes(activeScenario)) {
      const next = activeScenario as typeof categories[number];
      setScene(next);
      setTab(next);
      setQuery('');
    }
  }, [activeScenario]);

  useEffect(() => {
    if (tab === 'trash' && !hasTrashTab) {
      setTab('all');
    }
  }, [tab, hasTrashTab]);

  function handleAttachTemplate(item: DesignTemplate, sourceArea: 'template_library' | 'template_detail' = 'template_library') {
    trackClick(sourceArea, 'use_template', {
      page: sourceArea === 'template_detail' ? 'template_detail' : 'studio',
      work_id: item.templateId,
      option_value: 'attach_to_composer',
    });
    if (onAttachTemplate) {
      setGallery(undefined);
      onAttachTemplate(item);
      return;
    }
    attachTemplate(item);
    if (!prompt.trim()) {
      const desc = item.description?.trim();
      setPrompt(
        zh
          ? (desc ? `基于「${item.title}」模板进行创作：${desc}` : `基于「${item.title}」模板进行创作。`)
          : (desc ? `Adapt the "${item.title}" template: ${desc}` : `Adapt the "${item.title}" template for my project.`),
      );
    }
    focusPrompt();
  }

  function handleAttachSystem(item: DesignSystemSummary, sourceArea: 'template_library' | 'template_detail' = 'template_library') {
    trackClick(sourceArea, 'use_template', {
      page: sourceArea === 'template_detail' ? 'template_detail' : 'studio',
      work_id: item.id,
      option_value: 'attach_system',
    });
    if (onAttachSystem) {
      setGallery(undefined);
      onAttachSystem(item);
      return;
    }
    attachSystem(item);
    focusPrompt();
  }

  function handleCreateOrSignIn(
    inputData: Omit<DesignTemplateProjectInput, 'requestId'>,
    sourceArea: 'template_library' | 'template_detail' | 'design_studio',
    element: string,
    workId?: string,
  ) {
    if (isGuest) {
      triggerGuestSignIn(sourceArea, element, workId);
      return;
    }
    trackClick(sourceArea, element, {
      page: sourceArea === 'template_detail' ? 'template_detail' : 'studio',
      ...(workId ? { work_id: workId } : {}),
    });
    void create(inputData);
  }

  const writeBlocked = workspaceReadOnly && !isGuest;
  const disabled = writeBlocked || !!creating;
  const composerDisabled = workspaceReadOnly || !!creating;
  const [label, basePlaceholder, ...ideas] = labels[scene];
  const rotatingPlaceholders = [basePlaceholder, ...ideas.map(idea => (
    scene === 'web-clone'
      ? idea + (zh ? '，参考网址为 https://…' : ' using https://…')
      : (zh ? `请设计「${idea}」，突出核心内容和视觉层次。` : `Design "${idea}" with a clear visual hierarchy.`)
  ))];
  const placeholder = rotatingPlaceholders[placeholderIndex % rotatingPlaceholders.length] ?? basePlaceholder;
  const blank = zh ? '空白页' : 'Blank page';
  const useLabel = t('pluginCard.use');
  const remixLabel = t('pluginCard.duplicate');
  const filter = tab === 'projects' ? t('chat.referenceProject.search')
    : tab === 'trash' ? (zh ? '搜索回收站项目…' : 'Search trash…')
    : tab === 'systems' ? copy.searchSystems : copy.searchTemplates;
  const needle = query.toLowerCase().trim();
  const matches = (...values: (string | undefined)[]) => !needle || values.join(' ').toLowerCase().includes(needle);
  const catalog = useMemo(() => {
    const sorted = [...templates].sort((a, b) => rank(a) - rank(b));
    const groups: Partial<Record<typeof categories[number], DesignTemplate[]>> = {};
    for (const item of sorted) (groups[category(item)] ??= []).push(item);
    return { all: sorted, ...groups };
  }, [templates]);
  const recentProjects = useMemo(() => {
    if (isGuest || tab === 'projects') return [];
    return (projects ?? [])
      .filter(project => project.projectMode === 'editable')
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, RECENT_LIMIT + 1);
  }, [isGuest, projects, tab]);
  const visibleProjects = projects?.filter(item => matches(item.title));
  const visibleTrashed = trashedProjects?.filter(item => matches(item.title));
  const visibleSystems = systems.filter(item => matches(item.name, item.category, item.description));
  const visibleTemplates = tab === 'projects' || tab === 'trash' || tab === 'systems' ? [] : (catalog[tab] ?? []).filter(item =>
    matches(item.title, item.category, item.scenario, item.templateId, item.description, ...(item.tags ?? [])));
  function select(next: Tab) {
    setTab(next);
    setQuery('');
    if (next !== 'all' && next !== 'projects' && next !== 'trash' && next !== 'systems') {
      setScene(next);
      onSelectScenarioCategory?.(next);
    } else if (next === 'all') {
      onSelectScenarioCategory?.('all');
    }
  }
  function tabButton(id: Tab, name: string, count: number) {
    return <Button key={id} type="button" variant="plain" data-variant="plain" aria-pressed={tab === id} onClick={() => select(id)}>{name} <small>{count}</small></Button>;
  }
  function focusPrompt() {
    setGallery(undefined);
    requestAnimationFrame(() => input.current?.focus());
  }
  function useIdea(idea: string) {
    if (scene === 'web-clone') setPrompt(idea + (zh ? '，参考网址为 ' : ' using this URL '));
    else setPrompt(zh ? '请设计「' + idea + '」，突出核心内容和视觉层次。' : 'Design “' + idea + '” with a clear visual hierarchy.');
    focusPrompt();
  }
  const text = prompt.trim();
  const canSend = !composerDisabled && !!text && !text.includes('\0');
  function submit() {
    if (!canSend) return;
    // A workspace can default to team visibility. Keep private briefs out of shared titles.
    const title = [template?.title ?? label, system?.name].filter(Boolean).join(' · ');
    const project = { templateId: template?.templateId ?? 'blank', designSystemId: system?.id,
      title: Array.from(title).slice(0, 48).join('') };
    if (hosted) {
      const handled = workbenchHost()?.onCompanionEvent?.({
        type: 'prompt', prompt: text, scenario: scene, templateId: template?.templateId, designSystemId: system?.id,
      });
      // The hosted API disables Pilot. An unclaimed prompt can only create the project.
      if (handled === true) setPrompt('');
      else void create(project);
      return;
    }
    void create(project, text);
  }
  const useUnifiedCatalogRail = Boolean(catalogOnly && renderCatalogFilterRail);
  const catalogFilterItems = useMemo<CloudCatalogFilterItem[]>(() => {
    if (!useUnifiedCatalogRail) return [];
    const items: CloudCatalogFilterItem[] = [
      { id: 'all', label: t('pluginsHome.allCategory', { label: t('entry.tabTemplates') }), count: templates.length },
    ];
    for (const id of scenes) {
      if (id === 'image') {
        if (onSelectImageCategory) items.push({ id: 'image', label: labels.image[0]! });
        continue;
      }
      const count = catalog[id]?.length ?? 0;
      if (count === 0 && tab !== id) continue;
      items.push({ id, label: labels[id][0]!, count });
    }
    items.push({ id: 'systems', label: t('entry.tabDesignSystems'), count: systems.length });
    return items;
  }, [useUnifiedCatalogRail, t, templates.length, onSelectImageCategory, labels, catalog, tab, systems.length]);

  function handleCatalogFilterSelect(id: string) {
    if (id === 'image') {
      onSelectImageCategory?.();
      return;
    }
    if (id === 'systems') {
      if (tab === 'systems') return;
      lastTemplateTab.current = tab;
      select('systems');
      return;
    }
    select(id as Tab);
  }

  const modal = { client, workspaceReadOnly, isGuest, creating, onClose: () => setGallery(undefined) };
  return <div className={styles.landing} data-catalog-only={catalogOnly ? 'true' : undefined}>
    {!catalogOnly && <section className={styles.hero}>
      <h1>{zh ? '从视觉大片到交互 HTML，一站式设计' : 'Design anything, from visuals to live HTML'}</h1>
      <div className={styles.dock} role="group" aria-label={zh ? '设计场景' : 'Design scenarios'}>
        {scenes.map(id => <Button key={id} type="button" variant="plain" data-variant="plain" aria-pressed={scene === id} onClick={() => {
          setScene(id);
          setTab(id === 'image' ? 'poster' : id);
          setQuery('');
        }}><DesignDeckArtwork id={id} /><span>{labels[id][0]}</span></Button>)}
      </div>
      <div className={styles.composer}>
        {template && <Button type="button" variant="plain" data-variant="plain" className={styles.chip} onClick={() => attachTemplate(undefined)}>{template.title}<X size={14} /></Button>}
        {system && <Button type="button" variant="plain" data-variant="plain" className={styles.chip} onClick={() => attachSystem(undefined)}>{system.name}<X size={14} /></Button>}
        <textarea ref={input} disabled={composerDisabled} maxLength={32768} value={prompt} placeholder={placeholder} aria-label={label}
          onChange={event => setPrompt(event.target.value)} onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            submit();
          }} />
        <div className={styles.toolbar}>
          <Dropdown>
            <DropdownTrigger disabled={disabled} aria-label={t('entry.navNewProject')} className={styles.plus}><Plus size={16} /></DropdownTrigger>
            <DropdownContent>
              <DropdownItem onClick={() => handleCreateOrSignIn({ templateId: 'blank' }, 'design_studio', 'create', 'blank')}>{blank}</DropdownItem>
              <DropdownItem onClick={() => handleCreateOrSignIn({ templateId: 'portfolio' }, 'design_studio', 'create', 'portfolio')}>{zh ? '作品集' : 'Portfolio'}</DropdownItem>
              <DropdownItem onClick={() => setGallery({ kind: 'templates' })}>{copy.browseAllTemplates}</DropdownItem>
            </DropdownContent>
          </Dropdown>
          <CloudDesignSystemPopover
            systems={systems}
            selected={system}
            disabled={disabled}
            onSelect={next => attachSystem(next)}
            onPreviewAll={initialId => setGallery({ kind: 'systems', id: initialId })}
          />
          <Button type="button" variant="plain" data-variant="plain" disabled={composerDisabled || !ideas.length} onClick={() => {
            trackClick('prompt_starters', 'random_inspiration', { option_value: scene });
            useIdea(ideas[Math.floor(Math.random() * ideas.length)]!);
          }}>
            <Sparkles size={14} />{zh ? '随机灵感' : 'Surprise me'}
          </Button>
          <span className={styles.agent}>{hosted || pilotEnabled
            ? <><Sparkles size={14} />{hosted ? 'Super Agent' : 'Pilot'}</>
            : (zh ? '仅创建项目' : 'Create only')}</span>
          <Button type="button" variant="plain" data-variant="plain" className={styles.send} aria-label={t('chat.send')} disabled={!canSend} onClick={submit}><ArrowUp size={18} /></Button>
        </div>
      </div>
      {scene === 'image' && <p role="status">{zh ? '云端目前支持 HTML 视觉页面和模板，暂不支持直接生成图片。' : 'Cloud creates visual HTML pages and templates. Image generation is unavailable.'}</p>}
      <div className={styles.ideas}>
        {ideas.map((idea, i) => <Button key={idea} type="button" variant="plain" data-variant="plain" disabled={disabled} onClick={() => useIdea(idea)}>
          <span aria-hidden="true" data-art={i} />{idea}
        </Button>)}
      </div>
    </section>}
    {recentProjects.length > 0 && (
      <section className={styles.panel} aria-label={zh ? '最近项目' : 'Recent projects'}>
        <div className={styles.panelHeader}>
          <h2>{zh ? '最近项目' : 'Recent projects'}</h2>
          {recentProjects.length > RECENT_LIMIT && (
            <a className={styles.viewAll} href="/assets?tab=design">{zh ? '全部' : 'View all'}</a>
          )}
        </div>
        <div className={styles.recentRow}>
          {recentProjects.slice(0, RECENT_LIMIT).map(project => (
            <Button key={project.projectId} type="button" variant="plain" className={styles.recentCard}
              title={project.title} onClick={() => onOpenProject(project)}>
              <DesignProjectCover client={client} project={project}
                key={JSON.stringify([client.workspaceId, project.projectId, project.currentVersionId, project.headRevision, project.updatedAt])} />
              <span className={styles.recentTitle} dir="auto">{project.title}</span>
            </Button>
          ))}
        </div>
      </section>
    )}
    <section className={styles.panel}>
      {useUnifiedCatalogRail && renderCatalogFilterRail ? (
        <>
          <h2 className={styles.srOnly}>{zh ? '探索模板' : 'Discover templates'}</h2>
          {renderCatalogFilterRail({
            items: catalogFilterItems,
            activeId: tab,
            onSelect: handleCatalogFilterSelect,
            query,
            onQueryChange: setQuery,
            searchPlaceholder: filter,
            headerTools,
          })}
        </>
      ) : (
        <>
          <div className={styles.panelHeader}>
            {catalogOnly ? (
              <div className={styles.resourceSwitch}>
                <h2>
                  <Button variant="plain" type="button" aria-pressed={tab !== 'systems'}
                    onClick={() => { if (tab === 'systems') select(lastTemplateTab.current); }}>
                    {zh ? '探索模板' : 'Discover templates'}
                  </Button>
                </h2>
                <Button variant="plain" type="button" aria-pressed={tab === 'systems'}
                  onClick={() => {
                    if (tab === 'systems') return;
                    lastTemplateTab.current = tab;
                    select('systems');
                  }}>
                  {t('entry.tabDesignSystems')}
                </Button>
              </div>
            ) : <h2>{zh ? '探索模板' : 'Discover templates'}</h2>}
            <Input
              type="search"
              size="default"
              className={styles.search}
              prefix={<Search size={14} />}
              placeholder={filter}
              aria-label={filter}
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            {headerTools && <div className={styles.panelHeaderTools}>{headerTools}</div>}
          </div>
          {(!catalogOnly || tab !== 'systems') && <div className={styles.bar}>
            <CategoryRail active={tab}>
              {tabButton('all', zh ? '全部' : t('pluginsHome.allCategory', { label: t('entry.tabTemplates') }), templates.length)}
              {scenes.map(id => {
                if (id === 'image') {
                  return onSelectImageCategory ? (
                    <Button key="image" type="button" variant="plain" data-variant="plain" aria-pressed={false} onClick={onSelectImageCategory}>
                      {labels.image[0]}
                    </Button>
                  ) : null;
                }
                if ((catalog[id]?.length ?? 0) === 0 && tab !== id) return null;
                return tabButton(id, labels[id][0]!, catalog[id]?.length ?? 0);
              })}
            </CategoryRail>
            {!catalogOnly && tabButton('projects', t('entry.tabDesigns'), projects?.length ?? 0)}
            {hasTrashTab && tabButton('trash', zh ? '回收站' : 'Trash', trashedProjects?.length ?? 0)}
            {!catalogOnly && tabButton('systems', t('entry.tabDesignSystems'), systems.length)}
          </div>}
        </>
      )}
      <div className={styles.grid} data-unified-rail={useUnifiedCatalogRail ? 'true' : undefined}>
        {tab === 'projects' ? visibleProjects?.map(renderProject) : tab === 'trash' ? visibleTrashed?.map(item => renderTrashedProject?.(item)) : tab === 'systems' ? visibleSystems.map(item =>
          <Button key={item.id} type="button" variant="plain" data-variant="plain" className={styles.tile} onClick={() => setGallery({ kind: 'systems', id: item.id })}>
            <span className={styles.thumb}>{item.swatches.map((color, i) => <i key={i} style={{ backgroundColor: color }} />)}</span>
            <strong>{item.name}</strong>
            {item.category && <small>{localizeMetaTag(item.category, zh)}</small>}
          </Button>) : visibleTemplates.map(item =>
          <TemplateTile
            key={item.templateId}
            item={item}
            fallbackSrc={client.buildTemplatePreviewUrl(item.templateId)}
            categoryLabel={labels[category(item)][0]!}
            subtitleTag={localizeMetaTag(item.scenario ?? item.category ?? 'HTML', zh)}
            attachLabel={useLabel}
            useLabel={creating === item.templateId ? (zh ? '创建中…' : 'Creating…') : remixLabel}
            attachDisabled={!!creating || (writeBlocked && !onAttachTemplate)}
            useDisabled={disabled}
            isCreating={creating === item.templateId}
            onOpen={() => {
              trackClick('template_library', 'open_template', { work_id: item.templateId });
              setGallery({ kind: 'templates', id: item.templateId });
            }}
            onAttach={() => handleAttachTemplate(item, 'template_library')}
            onUse={() => handleCreateOrSignIn({ templateId: item.templateId }, 'template_library', 'create', item.templateId)}
          />)}
      </div>
      {tab === 'projects' && !projects && <p role="status">{t('common.loading')}</p>}
      {tab === 'trash' && !trashedProjects && <p role="status">{t('common.loading')}</p>}
      {tab === 'projects' && !projects?.length && projects ? <div className={styles.empty}>
        <span>{t('designs.emptyNoProjects')}</span>
        <Button type="button" variant="plain" data-variant="plain" disabled={disabled} onClick={() => handleCreateOrSignIn({ templateId: 'blank' }, 'design_studio', 'create', 'blank')}><Plus size={16} />{blank}</Button>
      </div> : tab === 'trash' && !trashedProjects?.length && trashedProjects ? (
        <p className={styles.empty} data-testid="cloud-trash-empty">{zh ? '回收站为空' : 'Trash is empty'}</p>
      ) : (tab === 'projects' ? visibleProjects : tab === 'trash' ? visibleTrashed : tab === 'systems' ? visibleSystems : visibleTemplates)?.length === 0 &&
        <p className={styles.empty}>{copy.noMatches}</p>}
    </section>
    {gallery?.kind === 'templates' && <CloudTemplateGalleryModal {...modal} templates={templates} initialTemplateId={gallery.id}
      onAttachTemplate={item => handleAttachTemplate(item, 'template_detail')}
      onSelectTemplate={templateId => handleCreateOrSignIn({ templateId }, 'template_detail', 'create', templateId)} />}
    {gallery?.kind === 'systems' && <CloudDesignSystemsModal {...modal} systems={systems} initialSystemId={gallery.id}
      onAttachSystem={item => handleAttachSystem(item, 'template_detail')}
      onCreateWithSystem={item => handleCreateOrSignIn({ templateId: 'blank', title: item.name, designSystemId: item.id }, 'template_detail', 'create', item.id)} />}
    {creating && (
      <div className={styles.creatingOverlay} role="status" aria-live="polite">
        <div className={styles.creatingCard}>
          <span className={styles.creatingSpinner} aria-hidden="true" />
          <div className={styles.creatingCopy}>
            <strong>
              {creating === 'blank'
                ? (zh ? '正在创建空白设计项目…' : 'Creating blank design project…')
                : (zh ? '正在复制模板并创建项目…' : 'Creating project from template…')}
            </strong>
            <span>{zh ? '完成后自动打开编辑器' : 'Opening the editor automatically once ready'}</span>
          </div>
        </div>
      </div>
    )}
  </div>;
}
