import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiFolderFill from 'open-design-ui/icons/folder-fill';
import RiArrowLeftSLine from 'open-design-ui/icons/arrow-left-s-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import { toPublic } from '../../../shared/public-base';
import type { SuperAgentChatSummary } from '../../../shared/super-agent';
import { readValidTvWorkspaceId } from '../../../shared/tv-studio-host';
import { useI18n } from '../i18n/I18n';
import { useAccountSummary } from '../motion/AccountSettings';
import { buildLoginUrl, navigateToHostedLogin } from '../motion/accountLogin';
import { buildProjectCoversMap, openTvProject, useMyTvWorkspace } from '../motion/tv/useMyTvWorkspace';
import { useIsKnownCloudGuest } from '../utils/cloudRuntime';

export type CanvasActions = {
  recent: SuperAgentChatSummary[];
  create: () => Promise<void>;
  open: (id: string) => void;
};

type CanvasProject = { id: string; chatId?: string; title: string; updatedAt?: string; createdAt?: string; activeCanvasId?: string | null };

// A conversation and its editor share a single card, even after editing in Studio.
export function recentCanvases(projects: readonly CanvasProject[]) {
  const timestamp = (p: CanvasProject) => Date.parse(p.updatedAt ?? p.createdAt ?? '') || 0;
  const ordered = [...projects].sort((a, b) => timestamp(b) - timestamp(a));
  const seen = new Set<string>();
  return ordered.filter(project => {
    if (seen.has(project.id)) return false;
    seen.add(project.id);
    return true;
  });
}

export function CanvasProjects({ active, onUpload, actions }: { active: boolean; onUpload: () => void; actions?: CanvasActions }) {
  const { t, locale } = useI18n();
  const date = useMemo(() => new Intl.DateTimeFormat(locale, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }), [locale]);
  const { account } = useAccountSummary();
  const guest = useIsKnownCloudGuest() || account?.state === 'signed-out';
  const workspace = account?.activeWorkspace;
  const workspaceId = readValidTvWorkspaceId(workspace?.externalWorkspaceId ?? workspace?.id);
  const data = useMyTvWorkspace(active && !guest, workspaceId, workspaceId, 'all');
  const projects = useMemo(() => {
    if (guest) return [];
    const byId = new Map((data.projects ?? []).map(p => [p.id, p]));
    const combined: CanvasProject[] = (actions?.recent ?? []).map(chat => {
      const project = chat.canvasProjectId ? byId.get(chat.canvasProjectId) : undefined;
      if (project) byId.delete(project.id);
      const updated = Date.parse(project?.updatedAt ?? project?.createdAt ?? '') || 0;
      return {
        id: chat.canvasProjectId ?? 'agent:' + chat.id, chatId: chat.id, title: chat.title,
        updatedAt: new Date(Math.max(updated, chat.updatedAt)).toISOString(),
      };
    });
    return recentCanvases([...combined, ...byId.values()]);
  }, [guest, data.projects, actions?.recent]);
  const covers = useMemo(() => buildProjectCoversMap(data.assets), [data.assets]);
  const [expanded, setExpanded] = useState(false);
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); setExpanded(false); }, [active, workspaceId, guest]);

  async function createCanvas() {
    if (guest) {
      const returnTo = location.pathname + location.search;
      const hookId = 'studio_generate';
      void navigateToHostedLogin(buildLoginUrl(returnTo, { hookId }), { returnTo, hookId, entryType: 'studio_generate' });
      return;
    }
    if (!actions || creating || !active) return;
    setCreating(true);
    setFailed(false);
    try {
      await actions.create();
    } catch {
      setFailed(true);
    } finally {
      setCreating(false);
    }
  }

  const disabled = creating || workspace?.effectiveWriteAccess === 'read_only';
  const visible = expanded ? projects : projects.slice(0, 8);
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const el = track.current;
    if (!el || expanded) return;
    const update = () => setEdges({
      left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
    });
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(el);
    el.addEventListener('scroll', update, { passive: true });
    return () => {
      observer?.disconnect();
      el.removeEventListener('scroll', update);
    };
  }, [visible.length, expanded, workspaceId]);

  function scroll(direction: number) {
    const el = track.current;
    if (!el || el.children.length < 2) return;
    const [first, second] = el.children;
    el.scrollBy({ left: direction * (second.getBoundingClientRect().left - first.getBoundingClientRect().left) });
  }

  let placeholder = 0;
  return (
    <section className="om-sa-home-projects" aria-label={t('Recent projects')}>
      <header>
        <h2>{t('Recent projects')}</h2>
        {projects.length > 0 && (
          <Button variant="plain" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? t('Show less') : t('View all')} <span aria-hidden="true">{expanded ? '⌃' : '›'}</span>
          </Button>
        )}
      </header>
      <div className="om-sa-canvas-grid" data-count={Math.min(3, projects.length)}>
        <Button type="button" variant="plain" className="om-sa-canvas-card" disabled={disabled} onClick={createCanvas}>
          <span className="om-sa-canvas-plus"><RiAddLine size={22} aria-hidden="true" /></span>
          {t('New canvas')}
        </Button>
        <Button type="button" variant="plain" className="om-sa-canvas-card" disabled={disabled} onClick={onUpload}>
          <RiFolderFill size={32} aria-hidden="true" />
          {t('Upload assets')}
        </Button>
        {visible.length > 0 && (
          <div className="om-sa-recent" data-expanded={expanded || undefined}>
            <div ref={track} className="om-sa-recent-track" data-fade={!expanded && edges.right || undefined}>
              {visible.map(project => {
                const image = covers.get(project.id)?.find(item => item.kind === 'image');
                const src = image?.previewUrl || image?.url;
                const still = ['studio', 'film', 'storyboard'][placeholder % 3];
                if (!src) placeholder++;
                const fallback = toPublic('/opentv-app/stills/project-' + still + '.webp');
                const updated = project.updatedAt ?? project.createdAt;
                const timestamp = Date.parse(updated ?? '');
                return (
                  <Button type="button" variant="plain" key={project.id} className="om-sa-canvas-project"
                    onClick={() => project.chatId ? actions?.open(project.chatId) : openTvProject(project.id, project.activeCanvasId)}
                    title={project.title}>
                    <img src={src || fallback} alt="" loading="lazy" onError={event => {
                      if (event.currentTarget.getAttribute('src') !== fallback) event.currentTarget.src = fallback;
                    }} />
                    <span className="om-sa-recent-copy">
                      <strong>{project.title}</strong>
                      {Number.isFinite(timestamp) && <time dateTime={updated}>{date.format(timestamp)}</time>}
                    </span>
                  </Button>
                );
              })}
            </div>
            {!expanded && edges.left && (
              <Button type="button" variant="plain" className="om-sa-recent-arrow is-left"
                aria-label={t('Scroll left')} onClick={() => scroll(-1)}><RiArrowLeftSLine size={16} /></Button>
            )}
            {!expanded && edges.right && (
              <Button type="button" variant="plain" className="om-sa-recent-arrow is-right"
                aria-label={t('Scroll right')} onClick={() => scroll(1)}><RiArrowRightSLine size={16} /></Button>
            )}
          </div>
        )}
      </div>
      {(failed || data.error) && <div role="alert">{t('Something went wrong')} <Button type="button" variant="plain" onClick={failed ? createCanvas : data.retry}>{t('Retry')}</Button></div>}
    </section>
  );
}
