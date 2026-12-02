import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  PROJECT_GROUP_COLORS,
  type ProjectDisplayStatus,
  type ProjectGroup,
  type ProjectGroupColor,
  type WorkspaceCollabContext,
} from '@open-design/contracts';
import { useT } from '../../i18n';
import type { Project } from '../../types';
import type { SharedProjectPredicate } from '../../collab/all-projects-list';
import type { ProjectMoveErrorKind } from '../project-actions/useWorkspaceProjectMove';
import { Icon } from '../Icon';
import { ProjectFolderGlyph } from '../ProjectRunStatusIcon';
import {
  PROJECT_GROUP_COLOR_SWATCH,
  partitionProjectsByOrg,
  type ProjectOrganizationController,
} from '../../state/project-organization';
import {
  DeleteMark,
  MoreDotsMark,
  PinMark,
  RailRecentRow,
  RenameMark,
  dismissRailRecentPopups,
  type RailOrgRowVariant,
} from './RailRecentRow';
import styles from './ProjectOrgRail.module.css';

/** Folder-with-plus outline mark matching the top-right "New group" control. */
function FolderPlusMark({ size = 15 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      <path d="M12 19H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 2.5h9a2 2 0 0 1 2 2V12" />
      <path d="M19 15v6" />
      <path d="M16 18h6" />
    </svg>
  );
}

const DROP_FOCUS_ID = 'drop:focus';
const DROP_ARCHIVE_ID = 'drop:archive';
const DROP_UNGROUPED_ID = 'drop:ungrouped';

function groupDragId(groupId: string): string {
  return `group:${groupId}`;
}
function projectDragId(projectId: string): string {
  return `project:${projectId}`;
}

function parseGroupId(dndId: string): string | null {
  if (dndId.startsWith('group:')) return dndId.slice('group:'.length);
  return null;
}

/** Prefer exact pointer-within hit for nested groups / focus / archive zones;
 *  fall back to closestCenter for keyboard drag and inter-row gaps. */
const treeCollisionDetection: CollisionDetection = (args) => {
  const pointerHits = pointerWithin(args);
  if (pointerHits.length > 0) return pointerHits;
  return closestCenter(args);
};

function parseProjectId(dndId: string): string | null {
  if (dndId.startsWith('project:')) return dndId.slice('project:'.length);
  return null;
}

interface RowCallbacks {
  workspaceContext?: WorkspaceCollabContext | null;
  runStatusByProjectId: ReadonlyMap<string, ProjectDisplayStatus>;
  ownedBySelf: (projectId: string) => boolean;
  isShared: SharedProjectPredicate;
  moveToTeamAvailable: boolean;
  sharingId: string | null;
  shareError: { projectId: string; kind: ProjectMoveErrorKind } | null;
  onOpen: (id: string) => void | Promise<unknown>;
  onRename?: (id: string, name: string) => void;
  onDuplicate?: (project: Project) => void;
  onMoveToTeam?: (project: Project) => void;
  onDelete?: (project: Project) => void;
  onCreateProjectInGroup?: (groupId: string) => void;
  onCreateUngroupedProject?: () => void;
  onArchiveWithUndo: (project: Project) => void;
  projectOrg: ProjectOrganizationController;
  suppressHoverPreview: boolean;
  nowMs: number;
}

function SortableProjectRow({
  project,
  callbacks,
  popupRowKey,
  orgRowVariant,
  trackVisibility = true,
}: {
  project: Project;
  callbacks: RowCallbacks;
  popupRowKey?: string;
  orgRowVariant: RailOrgRowVariant;
  trackVisibility?: boolean;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: projectDragId(project.id),
    data: { type: 'project', projectId: project.id },
  });

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={`${styles.sortableRow}${isDragging ? ` ${styles.sortableRowDragging}` : ''}`}
      data-project-id={trackVisibility ? project.id : undefined}
      {...attributes}
      {...listeners}
    >
      <RailRecentRow
        project={project}
        workspaceContext={callbacks.workspaceContext}
        runStatus={callbacks.runStatusByProjectId.get(project.id)}
        ownedBySelf={callbacks.ownedBySelf(project.id)}
        shared={callbacks.isShared(project.id)}
        moveToTeamAvailable={callbacks.moveToTeamAvailable}
        sharing={callbacks.sharingId === project.id}
        shareError={
          callbacks.shareError?.projectId === project.id ? callbacks.shareError.kind : null
        }
        runId={project.status?.runId}
        onOpen={callbacks.onOpen}
        onRename={callbacks.onRename}
        onDuplicate={callbacks.onDuplicate}
        onMoveToTeam={callbacks.onMoveToTeam}
        onDelete={callbacks.onDelete}
        orgItem={callbacks.projectOrg.itemsById.get(project.id)}
        groups={callbacks.projectOrg.groups}
        popupRowKey={popupRowKey}
        suppressHoverPreview={callbacks.suppressHoverPreview || isDragging}
        orgRowVariant={orgRowVariant}
        nowMs={callbacks.nowMs}
        onTogglePin={(id, pinned) => {
          void callbacks.projectOrg.setProjectPinned(id, pinned);
        }}
        onSetTaskState={(id, state) => {
          void callbacks.projectOrg.setProjectTaskState(id, state);
        }}
        onMoveToGroup={(id, gid) => {
          void callbacks.projectOrg.moveProjectToGroup(id, gid);
        }}
        onArchive={callbacks.onArchiveWithUndo}
        onUnarchive={(id) => {
          void callbacks.projectOrg.unarchiveProject(id);
        }}
      />
    </li>
  );
}

function SortableGroupBlock({
  group,
  projects,
  liveActiveCount,
  isProjectDragOver,
  callbacks,
}: {
  group: ProjectGroup;
  projects: readonly Project[];
  liveActiveCount: number;
  isProjectDragOver: boolean;
  callbacks: RowCallbacks;
}) {
  const t = useT();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
    isOver,
  } = useSortable({
    id: groupDragId(group.id),
    data: { type: 'group', groupId: group.id },
  });

  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(group.name);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{ top: number; left: number } | null>(null);
  const [addTooltip, setAddTooltip] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!renaming) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renaming]);

  useEffect(() => {
    if (!menuAnchor) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (moreBtnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setMenuAnchor(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuAnchor(null);
    };
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      setMenuAnchor(null);
    };
    const onResize = () => setMenuAnchor(null);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [menuAnchor]);

  function commitRename() {
    const trimmed = draftName.trim();
    setRenaming(false);
    if (!trimmed || trimmed === group.name) return;
    void callbacks.projectOrg.renameGroup(group.id, trimmed);
  }

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const highlightDrop = isOver || isProjectDragOver;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`${styles.groupBlock}${highlightDrop ? ` ${styles.groupBlockOver}` : ''}${isDragging ? ` ${styles.groupBlockDragging}` : ''}`}
      data-testid={`entry-nav-group-${group.id}`}
    >
      <div
        className={`${styles.groupHeader}${group.collapsed ? ` ${styles.groupHeaderCollapsed}` : ''}`}
        {...attributes}
        {...listeners}
      >
        {renaming ? (
          <input
            ref={renameInputRef}
            className={styles.groupRenameInput}
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={commitRename}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                commitRename();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setDraftName(group.name);
                setRenaming(false);
              }
            }}
            aria-label={t('projectOrg.renameGroup')}
          />
        ) : (
          <button
            type="button"
            className={styles.groupToggleBtn}
            aria-expanded={!group.collapsed}
            data-testid={`entry-nav-group-toggle-${group.id}`}
            onClick={() => {
              void callbacks.projectOrg.toggleGroupCollapsed(group.id);
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setDraftName(group.name);
              setRenaming(true);
            }}
          >
            <span
              className={styles.groupFolderIcon}
              style={{ color: PROJECT_GROUP_COLOR_SWATCH[group.color] }}
              aria-hidden
            >
              <Icon name="folder" size={15} />
            </span>
            <span className={styles.groupName}>{group.name}</span>
            {group.collapsed && liveActiveCount > 0 ? (
              <span className={styles.groupLiveDot} aria-hidden />
            ) : null}
          </button>
        )}
        <div className={styles.groupHeaderActions}>
          <button
            ref={moreBtnRef}
            type="button"
            className={styles.groupMoreBtn}
            aria-label={t('designs.menuMore')}
            aria-haspopup="menu"
            aria-expanded={menuAnchor != null}
            data-testid={`entry-nav-group-more-${group.id}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (menuAnchor) {
                setMenuAnchor(null);
                return;
              }
              const rect = e.currentTarget.getBoundingClientRect();
              const estimatedHeight = 164;
              const top =
                rect.bottom + 6 + estimatedHeight > window.innerHeight - 16
                  ? Math.max(16, rect.top - estimatedHeight - 6)
                  : rect.bottom + 6;
              const left = Math.max(12, Math.min(rect.left, window.innerWidth - 220));
              setMenuAnchor({ top, left });
            }}
          >
            <MoreDotsMark />
          </button>
          {callbacks.onCreateProjectInGroup ? (
            <button
              type="button"
              className={styles.groupAddBtn}
              aria-label={t('projectOrg.newSessionInGroup')}
              data-testid={`entry-nav-group-new-session-${group.id}`}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseEnter={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setAddTooltip({ top: rect.top - 8, left: rect.left + rect.width / 2 });
              }}
              onMouseLeave={() => setAddTooltip(null)}
              onFocus={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setAddTooltip({ top: rect.top - 8, left: rect.left + rect.width / 2 });
              }}
              onBlur={() => setAddTooltip(null)}
              onClick={(e) => {
                e.stopPropagation();
                setAddTooltip(null);
                setMenuAnchor(null);
                callbacks.onCreateProjectInGroup?.(group.id);
              }}
            >
              <Icon name="plus" size={14} />
            </button>
          ) : null}
        </div>
      </div>

      {!group.collapsed ? (
        <SortableContext
          items={projects.map((p) => projectDragId(p.id))}
          strategy={verticalListSortingStrategy}
        >
          <ul className={styles.groupChildren}>
            {projects.length === 0 ? (
              <li className={styles.groupEmptyHint}>{t('projectOrg.emptyGroupHint')}</li>
            ) : (
              projects.map((project) => (
                <SortableProjectRow
                  key={project.id}
                  project={project}
                  callbacks={callbacks}
                  orgRowVariant="grouped"
                />
              ))
            )}
          </ul>
        </SortableContext>
      ) : null}

      {menuAnchor && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuRef}
              className={styles.groupMenu}
              role="menu"
              style={{ top: menuAnchor.top, left: menuAnchor.left }}
              data-testid={`entry-nav-group-menu-${group.id}`}
            >
              <button
                type="button"
                role="menuitem"
                className={styles.groupMenuBtn}
                onClick={() => {
                  setMenuAnchor(null);
                  setDraftName(group.name);
                  setRenaming(true);
                }}
              >
                <span className={styles.groupMenuIcon} aria-hidden>
                  <RenameMark />
                </span>
                <span>{t('projectOrg.renameGroup')}</span>
              </button>
              <div className={styles.groupMenuColorBlock}>
                <div className={styles.groupMenuColorRow}>
                  <span className={styles.groupMenuIcon} aria-hidden>
                    <Icon name="palette" size={15} />
                  </span>
                  <span>{t('projectOrg.groupColor')}</span>
                </div>
                <div className={styles.groupMenuSwatches}>
                  {PROJECT_GROUP_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={`${styles.swatchBtn}${group.color === color ? ` ${styles.swatchBtnActive}` : ''}`}
                      style={{ backgroundColor: PROJECT_GROUP_COLOR_SWATCH[color] }}
                      aria-label={color}
                      onClick={() => {
                        setMenuAnchor(null);
                        void callbacks.projectOrg.setGroupColor(group.id, color);
                      }}
                    />
                  ))}
                </div>
              </div>
              <button
                type="button"
                role="menuitem"
                className={`${styles.groupMenuBtn} ${styles.groupMenuBtnDanger}`}
                data-testid={`entry-nav-group-delete-${group.id}`}
                onClick={() => {
                  setMenuAnchor(null);
                  void callbacks.projectOrg.deleteGroup(group.id);
                }}
              >
                <span className={styles.groupMenuIcon} aria-hidden>
                  <DeleteMark />
                </span>
                <span>{t('projectOrg.deleteGroup')}</span>
              </button>
            </div>,
            document.body,
          )
        : null}
      {addTooltip && typeof document !== 'undefined'
        ? createPortal(
            <div
              className={styles.quickTooltip}
              role="tooltip"
              style={{ top: addTooltip.top, left: addTooltip.left }}
            >
              {t('projectOrg.newSessionInGroup')}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function FocusDropZone({
  projects,
  isDraggingProject,
  callbacks,
}: {
  projects: readonly Project[];
  isDraggingProject: boolean;
  callbacks: RowCallbacks;
}) {
  const t = useT();
  const { setNodeRef, isOver } = useDroppable({ id: DROP_FOCUS_ID });

  if (projects.length === 0 && !isDraggingProject) return null;

  return (
    <div
      ref={setNodeRef}
      className={`${styles.focusZone}${isOver ? ` ${styles.focusZoneOver}` : ''}`}
      data-testid="entry-nav-focus-section"
    >
      <div className={styles.sectionMiniHead}>
        <span className={styles.sectionMiniHeadLeft}>
          <PinMark size={12} />
          <span>{t('projectOrg.focusSection')}</span>
        </span>
      </div>
      {isDraggingProject && projects.length === 0 ? (
        <div className={styles.dropHint}>{t('projectOrg.dropToFocus')}</div>
      ) : (
        <ul className={styles.groupChildren} style={{ paddingLeft: 0 }}>
          {projects.map((project) => {
            const orgItem = callbacks.projectOrg.itemsById.get(project.id);
            const originGroup = orgItem?.groupId
              ? callbacks.projectOrg.groupsById.get(orgItem.groupId)
              : undefined;
            return (
              <li
                key={`focus:${project.id}`}
                className={styles.sortableRow}
                data-project-id={project.id}
              >
                <RailRecentRow
                  project={project}
                  workspaceContext={callbacks.workspaceContext}
                  runStatus={callbacks.runStatusByProjectId.get(project.id)}
                  ownedBySelf={callbacks.ownedBySelf(project.id)}
                  shared={callbacks.isShared(project.id)}
                  moveToTeamAvailable={callbacks.moveToTeamAvailable}
                  sharing={callbacks.sharingId === project.id}
                  shareError={
                    callbacks.shareError?.projectId === project.id
                      ? callbacks.shareError.kind
                      : null
                  }
                  runId={project.status?.runId}
                  onOpen={callbacks.onOpen}
                  onRename={callbacks.onRename}
                  onDuplicate={callbacks.onDuplicate}
                  onMoveToTeam={callbacks.onMoveToTeam}
                  onDelete={callbacks.onDelete}
                  orgItem={orgItem}
                  groups={callbacks.projectOrg.groups}
                  popupRowKey={`focus:${project.id}`}
                  suppressHoverPreview={callbacks.suppressHoverPreview}
                  originGroupLabel={originGroup?.name ?? t('projectOrg.ungrouped')}
                  originGroupColor={originGroup?.color ?? null}
                  orgRowVariant="pinned"
                  nowMs={callbacks.nowMs}
                  onTogglePin={(id, pinned) => {
                    void callbacks.projectOrg.setProjectPinned(id, pinned);
                  }}
                  onSetTaskState={(id, state) => {
                    void callbacks.projectOrg.setProjectTaskState(id, state);
                  }}
                  onMoveToGroup={(id, gid) => {
                    void callbacks.projectOrg.moveProjectToGroup(id, gid);
                  }}
                  onArchive={callbacks.onArchiveWithUndo}
                  onUnarchive={(id) => {
                    void callbacks.projectOrg.unarchiveProject(id);
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function UngroupedDropZone({
  projects,
  hasAnyGroups,
  callbacks,
}: {
  projects: readonly Project[];
  hasAnyGroups: boolean;
  callbacks: RowCallbacks;
}) {
  const t = useT();
  const { setNodeRef, isOver } = useDroppable({ id: DROP_UNGROUPED_ID });

  return (
    <div
      ref={setNodeRef}
      className={`${styles.ungroupedZone}${isOver ? ` ${styles.ungroupedZoneOver}` : ''}`}
      data-testid="entry-nav-ungrouped-section"
    >
      {hasAnyGroups ? (
        <div className={styles.sectionMiniHead}>
          <span>{t('projectOrg.ungrouped')}</span>
          {callbacks.onCreateUngroupedProject ? (
            <button
              type="button"
              className={styles.sectionAddBtn}
              aria-label={t('projectOrg.newSessionInGroup')}
              title={t('projectOrg.newSessionInGroup')}
              data-testid="entry-nav-ungrouped-new-session"
              onClick={(e) => {
                e.stopPropagation();
                callbacks.onCreateUngroupedProject?.();
              }}
            >
              <Icon name="plus" size={14} />
            </button>
          ) : null}
        </div>
      ) : null}
      <SortableContext
        items={projects.map((p) => projectDragId(p.id))}
        strategy={verticalListSortingStrategy}
      >
        <ul className={styles.groupChildren} style={{ paddingLeft: 0 }}>
          {projects.map((project) => (
            <SortableProjectRow
              key={project.id}
              project={project}
              callbacks={callbacks}
              orgRowVariant="ungrouped"
            />
          ))}
        </ul>
      </SortableContext>
    </div>
  );
}

function ArchiveDropZone({
  projects,
  isDraggingProject,
  callbacks,
}: {
  projects: readonly Project[];
  isDraggingProject: boolean;
  callbacks: RowCallbacks;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const { setNodeRef, isOver } = useDroppable({ id: DROP_ARCHIVE_ID });

  if (projects.length === 0 && !isDraggingProject) return null;

  return (
    <div
      ref={setNodeRef}
      className={`${styles.archiveZone}${isOver ? ` ${styles.archiveZoneOver}` : ''}`}
      data-testid="entry-nav-archive-section"
    >
      <button
        type="button"
        className={styles.archiveToggle}
        aria-expanded={expanded}
        data-testid="entry-nav-archive-toggle"
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className={styles.archiveToggleLeft}>
          <Icon name="inbox-archive" size={14} />
          <span>
            {isDraggingProject && isOver
              ? t('projectOrg.dropToArchive')
              : t('projectOrg.archivedSection')}
          </span>
        </span>
      </button>
      {isDraggingProject && !expanded ? (
        <div className={styles.dropHint}>{t('projectOrg.dropToArchive')}</div>
      ) : null}
      {expanded && projects.length > 0 ? (
        <ul className={styles.archiveList}>
          {projects.map((project) => (
            <li key={`archived:${project.id}`} className={styles.sortableRow}>
              <RailRecentRow
                project={project}
                workspaceContext={callbacks.workspaceContext}
                ownedBySelf={callbacks.ownedBySelf(project.id)}
                shared={callbacks.isShared(project.id)}
                moveToTeamAvailable={false}
                onOpen={callbacks.onOpen}
                onRename={callbacks.onRename}
                onDelete={callbacks.onDelete}
                orgItem={callbacks.projectOrg.itemsById.get(project.id)}
                groups={callbacks.projectOrg.groups}
                popupRowKey={`archived:${project.id}`}
                suppressHoverPreview={callbacks.suppressHoverPreview}
                orgRowVariant="archived"
                nowMs={callbacks.nowMs}
                onMoveToGroup={(id, gid) => {
                  void callbacks.projectOrg.moveProjectToGroup(id, gid);
                }}
                onUnarchive={(id) => {
                  void callbacks.projectOrg.unarchiveProject(id);
                }}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export interface ProjectOrgRailProps {
  open: boolean;
  onToggleOpen: () => void;
  label: string;
  projects: readonly Project[];
  projectOrg: ProjectOrganizationController;
  onCreateProjectInGroup?: (groupId: string) => void;
  onCreateUngroupedProject?: () => void;
  listRef: RefObject<HTMLDivElement>;
  workspaceContext?: WorkspaceCollabContext | null;
  runStatusByProjectId: ReadonlyMap<string, ProjectDisplayStatus>;
  ownedBySelf: (projectId: string) => boolean;
  isShared: SharedProjectPredicate;
  moveToTeamAvailable: boolean;
  sharingId: string | null;
  shareError: { projectId: string; kind: ProjectMoveErrorKind } | null;
  onOpen: (id: string) => void | Promise<unknown>;
  onRename?: (id: string, name: string) => void;
  onDuplicate?: (project: Project) => void;
  onMoveToTeam?: (project: Project) => void;
  onDelete?: (project: Project) => void;
}

export function ProjectOrgRail({
  open,
  onToggleOpen,
  label,
  projects,
  projectOrg,
  onCreateProjectInGroup,
  onCreateUngroupedProject,
  listRef,
  workspaceContext,
  runStatusByProjectId,
  ownedBySelf,
  isShared,
  moveToTeamAvailable,
  sharingId,
  shareError,
  onOpen,
  onRename,
  onDuplicate,
  onMoveToTeam,
  onDelete,
}: ProjectOrgRailProps) {
  const t = useT();
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState<ProjectGroupColor>('blue');
  const newGroupInputRef = useRef<HTMLInputElement | null>(null);

  const [activeDrag, setActiveDrag] = useState<
    | { kind: 'project'; project: Project }
    | { kind: 'group'; group: ProjectGroup }
    | null
  >(null);
  const [overGroupId, setOverGroupId] = useState<string | null>(null);
  const hoverExpandTimerRef = useRef<number | null>(null);

  const [undoToast, setUndoToast] = useState<{ projectId: string; name: string } | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!creatingGroup) return;
    newGroupInputRef.current?.focus();
  }, [creatingGroup]);

  useEffect(() => {
    return () => {
      if (hoverExpandTimerRef.current != null) window.clearTimeout(hoverExpandTimerRef.current);
      if (undoTimerRef.current != null) window.clearTimeout(undoTimerRef.current);
    };
  }, []);

  const partition = useMemo(
    () =>
      partitionProjectsByOrg({
        projects,
        groups: projectOrg.groups,
        itemsById: projectOrg.itemsById,
        runStatusByProjectId,
      }),
    [projects, projectOrg.groups, projectOrg.itemsById, runStatusByProjectId],
  );

  const projectsById = useMemo(
    () => new Map(projects.map((p) => [p.id, p] as const)),
    [projects],
  );

  const clearHoverExpandTimer = useCallback(() => {
    if (hoverExpandTimerRef.current != null) {
      window.clearTimeout(hoverExpandTimerRef.current);
      hoverExpandTimerRef.current = null;
    }
  }, []);

  const archiveWithUndo = useCallback(
    (project: Project) => {
      void projectOrg.archiveProject(project.id);
      setUndoToast({ projectId: project.id, name: project.name });
      if (undoTimerRef.current != null) window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = window.setTimeout(() => {
        setUndoToast(null);
      }, 4500);
    },
    [projectOrg],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const containerIdsFor = useCallback(
    (groupId: string | null): string[] => {
      if (groupId === null) return partition.ungrouped.map((p) => p.id);
      const bucket = partition.groupBuckets.find((b) => b.group.id === groupId);
      return bucket ? bucket.projects.map((p) => p.id) : [];
    },
    [partition.groupBuckets, partition.ungrouped],
  );

  const findContainerOfProject = useCallback(
    (projectId: string): string | null | undefined => {
      for (const bucket of partition.groupBuckets) {
        if (bucket.projects.some((p) => p.id === projectId)) return bucket.group.id;
      }
      if (partition.ungrouped.some((p) => p.id === projectId)) return null;
      return undefined;
    },
    [partition.groupBuckets, partition.ungrouped],
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      dismissRailRecentPopups();
      const id = String(event.active.id);
      const pid = parseProjectId(id);
      if (pid) {
        const project = projectsById.get(pid);
        if (project) setActiveDrag({ kind: 'project', project });
        return;
      }
      const gid = parseGroupId(id);
      if (gid) {
        const group = projectOrg.groupsById.get(gid);
        if (group) setActiveDrag({ kind: 'group', group });
      }
    },
    [projectOrg.groupsById, projectsById],
  );

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      clearHoverExpandTimer();
      if (!activeDrag || activeDrag.kind !== 'project' || !event.over) {
        setOverGroupId(null);
        return;
      }
      const overId = String(event.over.id);
      const targetGroupId = parseGroupId(overId);
      if (targetGroupId) {
        setOverGroupId(targetGroupId);
        const group = projectOrg.groupsById.get(targetGroupId);
        if (group?.collapsed) {
          hoverExpandTimerRef.current = window.setTimeout(() => {
            void projectOrg.setGroupCollapsed(targetGroupId, false);
          }, 450);
        }
        return;
      }
      const overProjectId = parseProjectId(overId);
      if (overProjectId) {
        const container = findContainerOfProject(overProjectId);
        setOverGroupId(container ?? null);
        return;
      }
      setOverGroupId(null);
    },
    [activeDrag, clearHoverExpandTimer, findContainerOfProject, projectOrg],
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      clearHoverExpandTimer();
      setOverGroupId(null);
      const currentDrag = activeDrag;
      setActiveDrag(null);
      if (!currentDrag || !event.over) return;

      const activeId = String(event.active.id);
      const overId = String(event.over.id);
      if (activeId === overId) return;

      // 1. Reorder groups
      if (currentDrag.kind === 'group') {
        const targetGroupId = parseGroupId(overId);
        if (!targetGroupId || targetGroupId === currentDrag.group.id) return;
        const orderedIds = partition.groupBuckets.map((b) => b.group.id);
        const fromIndex = orderedIds.indexOf(currentDrag.group.id);
        const toIndex = orderedIds.indexOf(targetGroupId);
        if (fromIndex === -1 || toIndex === -1) return;
        const nextIds = arrayMove(orderedIds, fromIndex, toIndex);
        void projectOrg.reorderGroups(nextIds);
        return;
      }

      // 2. Dragging a project
      const draggedProject = currentDrag.project;
      const draggedId = draggedProject.id;

      // 2a. Dropped on Focus zone -> pin
      if (overId === DROP_FOCUS_ID) {
        void projectOrg.setProjectPinned(draggedId, true);
        return;
      }

      // 2b. Dropped on Archive zone -> archive with undo
      if (overId === DROP_ARCHIVE_ID) {
        archiveWithUndo(draggedProject);
        return;
      }

      // 2c. Dropped on Ungrouped container
      if (overId === DROP_UNGROUPED_ID) {
        const sourceContainer = findContainerOfProject(draggedId);
        if (sourceContainer === null) return;
        const targetIds = containerIdsFor(null).filter((id) => id !== draggedId);
        void projectOrg.reorderProjectsInContainer(null, [draggedId, ...targetIds]);
        return;
      }

      // 2d. Dropped on a Group header / dropzone
      const targetGroupId = parseGroupId(overId);
      if (targetGroupId) {
        const sourceContainer = findContainerOfProject(draggedId);
        if (sourceContainer === targetGroupId) return;
        const targetIds = containerIdsFor(targetGroupId).filter((id) => id !== draggedId);
        void projectOrg.reorderProjectsInContainer(targetGroupId, [...targetIds, draggedId]);
        return;
      }

      // 2e. Dropped onto another project row (same-container reorder OR cross-container move)
      const overProjectId = parseProjectId(overId);
      if (overProjectId && overProjectId !== draggedId) {
        const sourceContainer = findContainerOfProject(draggedId);
        const targetContainer = findContainerOfProject(overProjectId);
        if (targetContainer === undefined) return;
        const targetIds = containerIdsFor(targetContainer);
        if (sourceContainer === targetContainer) {
          const fromIdx = targetIds.indexOf(draggedId);
          const toIdx = targetIds.indexOf(overProjectId);
          if (fromIdx === -1 || toIdx === -1) return;
          void projectOrg.reorderProjectsInContainer(
            targetContainer,
            arrayMove(targetIds, fromIdx, toIdx),
          );
        } else {
          const filtered = targetIds.filter((id) => id !== draggedId);
          const insertIdx = filtered.indexOf(overProjectId);
          const nextIds =
            insertIdx >= 0
              ? [...filtered.slice(0, insertIdx), draggedId, ...filtered.slice(insertIdx)]
              : [...filtered, draggedId];
          void projectOrg.reorderProjectsInContainer(targetContainer, nextIds);
        }
      }
    },
    [
      activeDrag,
      archiveWithUndo,
      clearHoverExpandTimer,
      containerIdsFor,
      findContainerOfProject,
      partition.groupBuckets,
      projectOrg,
    ],
  );

  async function handleCreateGroupSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newGroupName.trim();
    if (!trimmed) return;
    const created = await projectOrg.createGroup(trimmed, newGroupColor);
    if (created) {
      setNewGroupName('');
      setCreatingGroup(false);
    }
  }

  const callbacks: RowCallbacks = {
    workspaceContext,
    runStatusByProjectId,
    ownedBySelf,
    isShared,
    moveToTeamAvailable,
    sharingId,
    shareError,
    onOpen,
    onRename,
    onDuplicate,
    onMoveToTeam,
    onDelete,
    onCreateProjectInGroup,
    onCreateUngroupedProject,
    onArchiveWithUndo: archiveWithUndo,
    projectOrg,
    suppressHoverPreview: activeDrag != null,
    nowMs,
  };

  const isDraggingProject = activeDrag?.kind === 'project';
  const hasAnyGroups = partition.groupBuckets.length > 0;

  return (
    <div className="entry-nav-rail__recent">
      <div className={styles.headRow}>
        <button
          type="button"
          className="entry-nav-rail__recent-head"
          onClick={onToggleOpen}
          aria-expanded={open}
          data-testid="entry-nav-recent-toggle"
        >
          <span className="entry-nav-rail__recent-title">{label}</span>
          <span className="entry-nav-rail__recent-chevron" aria-hidden>
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
          </span>
        </button>
        <button
          type="button"
          className={styles.newGroupBtn}
          aria-label={t('projectOrg.newGroup')}
          title={t('projectOrg.newGroup')}
          data-testid="entry-nav-new-group"
          onClick={() => {
            if (!open) onToggleOpen();
            setCreatingGroup((prev) => !prev);
          }}
        >
          <FolderPlusMark size={15} />
        </button>
      </div>

      {creatingGroup && open ? (
        <form className={styles.createForm} onSubmit={(e) => void handleCreateGroupSubmit(e)} data-testid="entry-nav-new-group-form">
          <input
            ref={newGroupInputRef}
            className={styles.createInput}
            placeholder={t('projectOrg.groupNamePlaceholder')}
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setCreatingGroup(false);
                setNewGroupName('');
              }
            }}
            data-testid="entry-nav-new-group-input"
          />
          <div className={styles.swatchRow}>
            {PROJECT_GROUP_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className={`${styles.swatchBtn}${newGroupColor === color ? ` ${styles.swatchBtnActive}` : ''}`}
                style={{ backgroundColor: PROJECT_GROUP_COLOR_SWATCH[color] }}
                aria-label={color}
                onClick={() => setNewGroupColor(color)}
              />
            ))}
          </div>
          <div className={styles.createActions}>
            <button
              type="button"
              className={styles.createCancelBtn}
              onClick={() => {
                setCreatingGroup(false);
                setNewGroupName('');
              }}
            >
              {t('projectOrg.cancel')}
            </button>
            <button
              type="submit"
              className={styles.createSubmitBtn}
              disabled={!newGroupName.trim()}
              data-testid="entry-nav-new-group-submit"
            >
              {t('projectOrg.create')}
            </button>
          </div>
        </form>
      ) : null}

      <div className={`accordion-collapsible${open ? ' open' : ''}`}>
        <div className="accordion-collapsible-inner">
          <div ref={listRef} className="entry-nav-rail__recent-list od-scroll-fade-y od-scroll-fade--md">
            <DndContext
              sensors={sensors}
              collisionDetection={treeCollisionDetection}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDragEnd={handleDragEnd}
              onDragCancel={() => {
                clearHoverExpandTimer();
                setOverGroupId(null);
                setActiveDrag(null);
              }}
            >
              <FocusDropZone
                projects={partition.focused}
                isDraggingProject={isDraggingProject}
                callbacks={callbacks}
              />

              {hasAnyGroups ? (
                <SortableContext
                  items={partition.groupBuckets.map((b) => groupDragId(b.group.id))}
                  strategy={verticalListSortingStrategy}
                >
                  {partition.groupBuckets.map((bucket) => (
                    <SortableGroupBlock
                      key={bucket.group.id}
                      group={bucket.group}
                      projects={bucket.projects}
                      liveActiveCount={bucket.liveActiveCount}
                      isProjectDragOver={isDraggingProject && overGroupId === bucket.group.id}
                      callbacks={callbacks}
                    />
                  ))}
                </SortableContext>
              ) : null}

              <UngroupedDropZone
                projects={partition.ungrouped}
                hasAnyGroups={hasAnyGroups}
                callbacks={callbacks}
              />

              <ArchiveDropZone
                projects={partition.archived}
                isDraggingProject={isDraggingProject}
                callbacks={callbacks}
              />

              {typeof document !== 'undefined'
                ? createPortal(
                    <DragOverlay dropAnimation={null}>
                      {activeDrag?.kind === 'project' ? (
                        <div className={styles.dragOverlay}>
                          <ProjectFolderGlyph size={14} />
                          <span>{activeDrag.project.name}</span>
                        </div>
                      ) : activeDrag?.kind === 'group' ? (
                        <div className={styles.dragOverlay}>
                          <span
                            className={styles.groupFolderIcon}
                            style={{
                              color: PROJECT_GROUP_COLOR_SWATCH[activeDrag.group.color],
                            }}
                            aria-hidden
                          >
                            <Icon name="folder" size={14} />
                          </span>
                          <span>{activeDrag.group.name}</span>
                        </div>
                      ) : null}
                    </DragOverlay>,
                    document.body,
                  )
                : null}
            </DndContext>
          </div>
        </div>
      </div>

      {projectOrg.lastError ? (
        <div className={styles.errorBanner} role="alert" data-testid="entry-nav-org-error">
          <span>{projectOrg.lastError}</span>
          <button
            type="button"
            className={styles.errorDismissBtn}
            aria-label={t('projectOrg.cancel')}
            onClick={projectOrg.clearError}
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      ) : null}

      {undoToast ? (
        <div className={styles.undoToast} role="status" data-testid="entry-nav-archive-undo-toast">
          <span className={styles.undoToastText}>
            {t('projectOrg.archivedToast', { name: undoToast.name })}
          </span>
          <button
            type="button"
            className={styles.undoToastBtn}
            data-testid="entry-nav-archive-undo-btn"
            onClick={() => {
              const id = undoToast.projectId;
              setUndoToast(null);
              void projectOrg.unarchiveProject(id);
            }}
          >
            {t('projectOrg.undo')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
