import { isCloud } from '@/api/cloud';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import RiArrowLeftSLine from 'open-design-ui/icons/arrow-left-s-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import { Button } from 'open-design-ui/button';
import type { ProjectMetadata } from '@shared/types';
import { buildWorkspacePath } from '../../router/paths';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { ProjectCover, useProjectCovers } from './CardCover';

export function RecentProjects({ projects }: { projects: ProjectMetadata[] }) {
  const recent = useMemo(() => [...projects]
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
    .slice(0, 8), [projects]);
  const covers = useProjectCovers(projects, recent);
  return (
    <RecentProjectTrack items={recent.map(project => ({
      id: project.id,
      name: project.name,
      updatedAt: project.updatedAt,
      sources: covers.get(project.id)!,
      to: isCloud()
        ? buildWorkspacePath(project.id, 'canvas')
        : buildWorkspacePath(project.id, 'canvas', project.activeCanvasId ?? project.canvases?.[0]?.id),
    }))} />
  );
}

type RecentItem = {
  id: string;
  name: string;
  updatedAt: string;
  sources: string[];
  actions?: React.ReactNode;
} & (
  | { to: string }
  | { onOpen: () => void; details: string; disabled: boolean; loading: boolean; testId: string }
);

export function RecentProjectTrack({ items, expanded, label }: {
  items: RecentItem[];
  expanded?: boolean;
  label?: string;
}) {
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const date = useMemo(() => new Intl.DateTimeFormat(locale, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }), [locale]);
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const el = track.current!;
    if (expanded) return;
    const update = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges(prev => prev.left === left && prev.right === right ? prev : { left, right });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    if (!observer) update();
    observer?.observe(el);
    if (el.firstElementChild) observer?.observe(el.firstElementChild);
    el.addEventListener('scroll', update, { passive: true });
    return () => {
      observer?.disconnect();
      el.removeEventListener('scroll', update);
    };
  }, [items.length, expanded]);

  function scroll(direction: number) {
    const el = track.current!;
    const [first, second] = el.children;
    if (second) {
      const step = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
      const index = direction > 0 ? Math.floor((el.scrollLeft + 1) / step) + 1 : Math.ceil((el.scrollLeft - 1) / step) - 1;
      el.scrollTo({ left: index * step });
    }
  }

  return (
    <div className="otv-recent-projects" role="group" aria-label={label ?? t.home.recentProjects} data-expanded={expanded || undefined}>
      <div className="otv-recent-track" ref={track} data-fade-right={!expanded && edges.right || undefined}>
        {items.map((item, idx) => {
          const updated = Date.parse(item.updatedAt);
          const timestamp = Number.isFinite(updated) ? date.format(updated) : '';
          const label = `${t.app.open} ${item.name} ${timestamp}`;
          const content = (
            <>
              <ProjectCover sources={item.sources} loading={idx < 8 ? 'eager' : 'lazy'} />
              <span className="otv-recent-copy">
                <strong className="otv-truncate">{item.name}</strong>
                {timestamp && <time dateTime={item.updatedAt}>{timestamp}</time>}
              </span>
            </>
          );
          const card = 'to' in item ? (
            <Link key={item.id} className="otv-recent-project" to={item.to} title={item.name} aria-label={label}>
              {content}
            </Link>
          ) : (
            <Button
              key={item.id}
              type="button"
              variant="plain"
              className="otv-recent-project"
              title={`${item.name}\n${item.details}`}
              aria-label={`${label} · ${item.details}`}
              disabled={item.disabled}
              loading={item.loading}
              data-testid={item.testId}
              onClick={item.onOpen}
            >
              {content}
            </Button>
          );
          return item.actions ? (
            <div key={item.id} className="otv-recent-with-actions">
              {card}
              {item.actions}
            </div>
          ) : card;
        })}
      </div>
      {!expanded && edges.left && (
        <Button type="button" variant="plain" className="otv-recent-arrow is-left"
          aria-label={t.home.scrollLeft} onClick={() => scroll(-1)}><RiArrowLeftSLine size={16} /></Button>
      )}
      {!expanded && edges.right && (
        <Button type="button" variant="plain" className="otv-recent-arrow is-right"
          aria-label={t.home.scrollRight} onClick={() => scroll(1)}><RiArrowRightSLine size={16} /></Button>
      )}
    </div>
  );
}
