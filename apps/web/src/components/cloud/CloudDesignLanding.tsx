import { ArrowUp, ArrowUpFromLine, Brush, ChevronDown, ChevronLeft, ChevronRight, Plus, Search, Sparkles, X } from 'lucide-react';
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from 'open-design-ui';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../../i18n';
import { workbenchHost } from '../../platform/hosted-runtime';
import { navigate } from '../../router';
import type {
  DesignCloudClient, DesignProjectSummary, DesignSystemSummary, DesignTemplate, DesignTemplateProjectInput,
} from '../../providers/design-cloud-client';
import { CloudDesignSystemsModal, CloudTemplateGalleryModal } from './CloudCatalogGallery';
import { catalogCopy } from './catalog-copy';
import { categories, category, sceneCopy, scenes, type Scene } from './design-landing-catalog';
import { DesignDeckArtwork } from './DesignDeckArtwork';
import styles from './CloudDesignLanding.module.css';

type Tab = typeof categories[number] | 'all' | 'projects' | 'systems';
type Section = 'home' | 'projects' | 'systems';
type Gallery = { kind: 'templates' | 'systems'; id?: string };

interface Props {
  client: DesignCloudClient;
  templates: DesignTemplate[];
  systems: DesignSystemSummary[];
  projects?: DesignProjectSummary[];
  creating?: string;
  hosted: boolean;
  section?: Section;
  pilotEnabled: boolean;
  workspaceReadOnly: boolean;
  importLabel?: string;
  onImportDesktop?: () => void;
  create(input: Omit<DesignTemplateProjectInput, 'requestId'>, prompt?: string): Promise<void>;
  renderProject(project: DesignProjectSummary): ReactNode;
}

function Preview({ src, title }: { src: string; title: string }) {
  const host = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting));
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  return <span ref={host} className={styles.thumb}>
    {visible && <iframe src={src} title={title} sandbox="" loading="lazy" tabIndex={-1} aria-hidden="true" />}
  </span>;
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
    {left && <button aria-label={zh ? '向左滚动' : 'Scroll left'} onClick={() => rail.current?.scrollBy({ left: -300 })}><ChevronLeft size={16} /></button>}
    <div ref={rail} className={styles.rail} dir="ltr">{children}</div>
    {right && <button aria-label={zh ? '向右滚动' : 'Scroll right'} onClick={() => rail.current?.scrollBy({ left: 300 })}><ChevronRight size={16} /></button>}
  </>;
}

const featured = ['saas-landing', 'web-prototype-taste-soft', 'web-prototype-taste-editorial', 'web-prototype-taste-brutalist', 'kami-landing'];
function rank(item: DesignTemplate) {
  const index = featured.indexOf(item.templateId);
  return index < 0 ? (['blank', 'portfolio'].includes(item.templateId) ? 100 : 50) : index;
}

export function CloudDesignLanding({
  client, templates, systems, projects, creating, hosted, section = 'home', pilotEnabled, workspaceReadOnly,
  importLabel, onImportDesktop, create, renderProject,
}: Props) {
  const { locale, t } = useI18n();
  const zh = locale.startsWith('zh');
  const copy = catalogCopy(locale);
  const labels = sceneCopy(zh);
  const dedicated = hosted && section !== 'home';
  const defaultTab: Tab = section === 'projects' ? 'projects' : section === 'systems' ? 'systems' : 'prototype';
  const [scene, setScene] = useState<Scene>('prototype');
  const [tab, setTab] = useState<Tab>(defaultTab);
  const [query, setQuery] = useState('');
  const [gallery, setGallery] = useState<Gallery>();
  const [template, attachTemplate] = useState<DesignTemplate>();
  const [system, attachSystem] = useState<DesignSystemSummary>();
  const [prompt, setPrompt] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const prevSection = useRef<Section>(section);
  useEffect(() => {
    if (prevSection.current === section) return;
    prevSection.current = section;
    setTab(defaultTab);
    setQuery('');
    setGallery(undefined);
  }, [section, defaultTab]);
  const disabled = workspaceReadOnly || !!creating;
  const [label, placeholder, ...ideas] = labels[scene];
  const blank = zh ? '空白页' : 'Blank page';
  const attach = zh ? '附加到输入框' : 'Attach to prompt';
  const filter = tab === 'projects' ? (zh ? '筛选项目…' : 'Filter projects…')
    : tab === 'systems' ? (zh ? '筛选品牌套件…' : 'Filter brand kits…') : (zh ? '筛选模板…' : 'Filter templates…');
  const needle = query.toLowerCase().trim();
  const matches = (...values: (string | undefined)[]) => !needle || values.join(' ').toLowerCase().includes(needle);
  const catalog = useMemo(() => {
    const sorted = [...templates].sort((a, b) => rank(a) - rank(b));
    const groups: Partial<Record<typeof categories[number], DesignTemplate[]>> = {};
    for (const item of sorted) (groups[category(item)] ??= []).push(item);
    return { all: sorted, ...groups };
  }, [templates]);
  const visibleProjects = projects?.filter(item => matches(item.title));
  const visibleSystems = systems.filter(item => matches(item.name, item.category, item.description));
  const visibleTemplates = tab === 'projects' || tab === 'systems' ? [] : (catalog[tab] ?? []).filter(item =>
    matches(item.title, item.category, item.scenario, item.templateId, item.description, ...(item.tags ?? [])));
  function select(next: Tab) {
    setTab(next);
    setQuery('');
    if (next !== 'all' && next !== 'projects' && next !== 'systems') setScene(next);
  }
  function tabButton(id: Tab, name: string, count: number) {
    return <button key={id} aria-pressed={tab === id} onClick={() => select(id)}>{name} <small>{count}</small></button>;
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
  const canSend = !disabled && !!text && !text.includes('\0');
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
  const modal = { client, workspaceReadOnly, creating, onClose: () => setGallery(undefined) };
  const importButton = onImportDesktop && importLabel ? (
    <button type="button" className={styles.actionBtn} data-testid="open-desktop-migration-button"
      disabled={disabled} onClick={onImportDesktop}>
      <ArrowUpFromLine size={14} />{importLabel}
    </button>
  ) : null;
  return <div className={styles.landing} data-section={dedicated ? section : 'home'}>
    {!dedicated && <section className={styles.hero}>
      <h1>{zh ? '从视觉大片到交互 HTML，一站式设计' : 'Design anything, from visuals to live HTML'}</h1>
      <div className={styles.dock} role="group" aria-label={zh ? '设计场景' : 'Design scenarios'}>
        {scenes.map(id => <button key={id} aria-pressed={scene === id} onClick={() => {
          setScene(id);
          setTab(id === 'image' ? 'poster' : id);
          setQuery('');
        }}><DesignDeckArtwork id={id} /><span>{labels[id][0]}</span></button>)}
      </div>
      <div className={styles.composer}>
        {template && <button className={styles.chip} onClick={() => attachTemplate(undefined)}>{template.title}<X size={14} /></button>}
        {system && <button className={styles.chip} onClick={() => attachSystem(undefined)}>{system.name}<X size={14} /></button>}
        <textarea ref={input} disabled={disabled} maxLength={32768} value={prompt} placeholder={placeholder} aria-label={label}
          onChange={event => setPrompt(event.target.value)} onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            submit();
          }} />
        <div className={styles.toolbar}>
          <Dropdown>
            <DropdownTrigger disabled={disabled} aria-label={zh ? '快速开始' : 'Quick start'} className={styles.plus}><Plus size={16} /></DropdownTrigger>
            <DropdownContent>
              <DropdownItem onClick={() => void create({ templateId: 'blank' })}>{blank}</DropdownItem>
              <DropdownItem onClick={() => void create({ templateId: 'portfolio' })}>{zh ? '作品集' : 'Portfolio'}</DropdownItem>
              <DropdownItem onClick={() => setGallery({ kind: 'templates' })}>{zh ? '选择模板' : 'Pick template'}</DropdownItem>
            </DropdownContent>
          </Dropdown>
          <button disabled={disabled || !systems.length} onClick={() => setGallery({ kind: 'systems' })}>
            <Brush size={14} />{zh ? '风格与主题' : 'Style & Theme'}<ChevronDown size={14} />
          </button>
          <span className={styles.agent}>{hosted || pilotEnabled
            ? <><Sparkles size={14} />{hosted ? 'Super Agent' : 'Pilot'}</>
            : (zh ? '仅创建项目' : 'Create only')}</span>
          <button className={styles.send} aria-label={t('chat.send')} disabled={!canSend} onClick={submit}><ArrowUp size={18} /></button>
        </div>
      </div>
      {scene === 'image' && <p role="status">{zh ? '云端目前支持 HTML 视觉页面和模板，暂不支持直接生成图片。' : 'Cloud creates visual HTML pages and templates. Image generation is unavailable.'}</p>}
      <div className={styles.ideas}>
        {ideas.map((idea, i) => <button key={idea} disabled={disabled} onClick={() => useIdea(idea)}>
          <span aria-hidden="true" data-art={i} />{idea}
        </button>)}
        <button disabled={disabled} onClick={() => useIdea(ideas[Math.floor(Math.random() * ideas.length)]!)}>
          <Sparkles size={14} />{zh ? '随机灵感' : 'Surprise me'}
        </button>
      </div>
    </section>}
    <section className={styles.panel}>
      {dedicated ? <div className={styles.sectionHead}>
        <div className={styles.sectionTitle}>
          <h1>{section === 'projects' ? (zh ? '我的设计' : 'My designs') : (zh ? '品牌套件' : 'Brand kits')}</h1>
          <small>{section === 'projects' ? (projects?.length ?? 0) : systems.length}</small>
        </div>
        <div className={styles.sectionActions}>
          <label className={styles.search}><Search size={14} /><input type="search" placeholder={filter} aria-label={filter}
            value={query} onChange={e => setQuery(e.target.value)} /></label>
          {section === 'projects' && <>
            <button type="button" className={styles.actionBtn} data-tone="primary" disabled={disabled}
              onClick={() => void create({ templateId: 'blank' })}><Plus size={14} />{blank}</button>
            {importButton}
          </>}
        </div>
      </div> : <>
        <h2>{zh ? '探索模板' : 'Discover templates'}</h2>
        <div className={styles.bar}>
          <CategoryRail active={tab}>
            {tabButton('all', zh ? '全部模板' : 'All templates', templates.length)}
            {categories.map(id => tabButton(id, labels[id][0]!, catalog[id]?.length ?? 0))}
          </CategoryRail>
          {tabButton('projects', zh ? '我的设计' : 'My designs', projects?.length ?? 0)}
          {tabButton('systems', zh ? '品牌套件' : 'Brand kits', systems.length)}
          {hosted && tab === 'projects' && importButton}
          <label className={styles.search}><Search size={14} /><input type="search" placeholder={filter} aria-label={filter}
            value={query} onChange={e => setQuery(e.target.value)} /></label>
        </div>
      </>}
      <div className={styles.grid}>
        {tab === 'projects' ? visibleProjects?.map(renderProject) : tab === 'systems' ? visibleSystems.map(item =>
          <button key={item.id} className={styles.tile} onClick={() => setGallery({ kind: 'systems', id: item.id })}>
            <span className={styles.thumb}>{item.swatches.map((color, i) => <i key={i} style={{ backgroundColor: color }} />)}</span>
            <strong>{item.name}</strong><small>{item.category} · {copy.readOnlyBadge}</small>
          </button>) : visibleTemplates.map(item =>
          <article key={item.templateId} className={styles.tile}>
            <button className={styles.view} onClick={() => setGallery({ kind: 'templates', id: item.templateId })}>
              <Preview src={client.buildTemplatePreviewUrl(item.templateId)} title={item.title} />
              <strong>{item.title}</strong><small>{labels[category(item)][0]} · {item.scenario ?? item.category ?? 'HTML'}</small>
            </button>
            <div className={styles.actions}>
              <button disabled={disabled} onClick={() => { attachTemplate(item); focusPrompt(); }}>{attach}</button>
              <button disabled={disabled} onClick={() => void create({ templateId: item.templateId })}>{copy.useTemplate}</button>
            </div>
          </article>)}
      </div>
      {tab === 'projects' && !projects && <p role="status">{t('common.loading')}</p>}
      {tab === 'projects' && !projects?.length && projects ? <div className={styles.empty}>
        <span>{t('designs.emptyNoProjects')}</span>
        <button disabled={disabled} onClick={() => void create({ templateId: 'blank' })}><Plus size={16} />{blank}</button>
      </div> : (tab === 'projects' ? visibleProjects : tab === 'systems' ? visibleSystems : visibleTemplates)?.length === 0 &&
        <p className={styles.empty}>{copy.noMatches}</p>}
    </section>
    {gallery?.kind === 'templates' && <CloudTemplateGalleryModal {...modal} templates={templates} initialTemplateId={gallery.id}
      onAttachTemplate={item => { attachTemplate(item); focusPrompt(); }} onSelectTemplate={templateId => void create({ templateId })} />}
    {gallery?.kind === 'systems' && <CloudDesignSystemsModal {...modal} systems={systems} initialSystemId={gallery.id}
      onAttachSystem={item => {
        attachSystem(item);
        if (dedicated) navigate({ kind: 'home', view: 'home' });
        focusPrompt();
      }}
      onCreateWithSystem={item => void create({ templateId: 'blank', title: item.name, designSystemId: item.id })} />}
  </div>;
}
