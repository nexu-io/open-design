// Project search palette — opened from the nav rail's search box. A blurred
// full-screen backdrop over a centered card: type to filter every project by
// name in real time, click a result to open it. Portaled to <body> so the
// blur covers the whole app and the card isn't clipped by the rail.
//
// Ported from #5517; the project list and the open handler come from
// EntryShell's REAL merged catalog (own projects + team-shared cards), so a
// not-yet-pulled shared project opens through the same pull-first path as the
// All Projects grid.
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { Project } from '../types';
import { Icon } from './Icon';
import { useT } from '../i18n';
import { relativeTimeLong } from '../utils/chatTime';
import { projectCover, projectCategory, ProjectTag } from './RecentProjectsStrip';
import type { WorkspaceCollabContext } from '@open-design/contracts';
import {
  PROJECT_GROUP_COLOR_SWATCH,
  type ProjectOrganizationController,
} from '../state/project-organization';

interface Props {
  projects: Project[];
  workspaceContext?: WorkspaceCollabContext | null;
  projectOrg?: ProjectOrganizationController;
  onOpenProject: (id: string) => Promise<boolean> | Promise<void> | boolean | void;
  onClose: () => void;
}

/**
 * Search spans both personal drafts and the shared workspace catalog. Shared
 * cards win if a project temporarily appears in both lists because they carry
 * the authoritative workspace-facing title and metadata.
 */
export function buildProjectSearchCatalog(
  draftProjects: readonly Project[],
  sharedProjects: readonly Project[],
): Project[] {
  const projectsById = new Map<string, Project>();
  for (const project of draftProjects) projectsById.set(project.id, project);
  for (const project of sharedProjects) projectsById.set(project.id, project);
  return [...projectsById.values()];
}

export function ProjectSearchModal({
  projects,
  workspaceContext = null,
  projectOrg,
  onOpenProject,
  onClose,
}: Props) {
  const t = useT();
  const [query, setQuery] = useState('');
  // Keyboard-driven selection: the palette is opened by ⌘K and typed into, so
  // the hands are already on the keys — ↑/↓ move the highlight and Enter opens
  // it, without ever leaving the input (which keeps typing responsive).
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const filtered = useMemo(() => {
    const sorted = [...projects].sort((a, b) => {
      const archivedA = projectOrg?.itemsById.get(a.id)?.archivedAt != null ? 1 : 0;
      const archivedB = projectOrg?.itemsById.get(b.id)?.archivedAt != null ? 1 : 0;
      if (archivedA !== archivedB) return archivedA - archivedB;
      return b.updatedAt - a.updatedAt;
    });
    const q = query.trim().toLowerCase();
    if (q.length === 0) return sorted;
    return sorted.filter((p) => {
      if ((p.name || '').toLowerCase().includes(q)) return true;
      const groupId = projectOrg?.itemsById.get(p.id)?.groupId;
      const groupName = groupId ? projectOrg?.groupsById.get(groupId)?.name : undefined;
      return Boolean(groupName && groupName.toLowerCase().includes(q));
    });
  }, [projects, projectOrg, query]);

  // A new query re-ranks the list, so the old index would point at an
  // unrelated row (or past the end) — always restart at the top match.
  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  // Follow the highlight when it walks past the visible window.
  useEffect(() => {
    const container = resultsRef.current;
    const active = container?.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, filtered.length]);

  const openProject = (id: string) => {
    void onOpenProject(id);
    onClose();
  };

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (filtered.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % filtered.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + filtered.length) % filtered.length);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const target = filtered[Math.min(activeIndex, filtered.length - 1)];
      if (target) openProject(target.id);
    }
  };

  return createPortal(
    <div
      className="project-search-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="project-search-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('common.search')}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="project-search-input-row">
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            type="text"
            className="project-search-input"
            value={query}
            placeholder={t('common.search')}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            data-testid="project-search-input"
          />
        </div>
        <div className="project-search-results" role="listbox" ref={resultsRef}>
          {filtered.length === 0 ? (
            <div className="project-search-empty">{t('quickSwitcher.noMatches')}</div>
          ) : (
            filtered.map((project, index) => {
              const cover = projectCover(project, null, workspaceContext);
              const showImage =
                (cover.kind === 'image' || cover.kind === 'logo') && Boolean(cover.src);
              const active = index === activeIndex;
              const orgItem = projectOrg?.itemsById.get(project.id);
              const group = orgItem?.groupId ? projectOrg?.groupsById.get(orgItem.groupId) : undefined;
              const isArchived = orgItem?.archivedAt != null;
              return (
                <button
                  key={project.id}
                  type="button"
                  className={`project-search-item${active ? ' is-active' : ''}`}
                  role="option"
                  aria-selected={active}
                  data-active={active ? 'true' : undefined}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => openProject(project.id)}
                  data-testid={`project-search-item-${project.id}`}
                >
                  <span
                    className="project-search-item-thumb"
                    style={cover.style}
                    aria-hidden
                  >
                    {showImage ? (
                      <img src={cover.src} alt="" loading="lazy" />
                    ) : (
                      <span className="project-search-item-glyph">{cover.initial}</span>
                    )}
                  </span>
                  <span className="project-search-item-name">
                    {project.name || t('chat.untitledConversation')}
                  </span>
                  {group ? (
                    <span
                      className="project-search-item-tag"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, opacity: 0.85 }}
                      data-testid={`project-search-group-${project.id}`}
                    >
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 999,
                          backgroundColor: PROJECT_GROUP_COLOR_SWATCH[group.color],
                          display: 'inline-block',
                        }}
                        aria-hidden
                      />
                      <span>{group.name}</span>
                    </span>
                  ) : null}
                  {isArchived ? (
                    <span
                      className="project-search-item-tag"
                      style={{
                        fontSize: 11,
                        padding: '1px 6px',
                        borderRadius: 999,
                        border: '1px solid currentColor',
                        opacity: 0.72,
                      }}
                      data-testid={`project-search-archived-${project.id}`}
                    >
                      {t('projectOrg.archivedBadge')}
                    </span>
                  ) : null}
                  <span className="project-search-item-tag">
                    <ProjectTag category={projectCategory(project)} />
                  </span>
                  <span className="project-search-item-meta">
                    {relativeTimeLong(project.updatedAt, t)}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
