import { reportProjectFailure } from '../../observability/experience-diagnostics';
// One row of the nav rail's 最近项目 list: the project name, a hover preview
// that floats out to the right of the rail, and a ⋮ menu.
//
// The preview card and the cover decision behind it live in
// `ProjectHoverPreview.tsx`, shared with the chat project switcher so both
// surfaces show one and the same card for a project (OPEND-2694).

import { useEffect, useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';

import type {
  ProjectDisplayStatus,
  ProjectGroup,
  ProjectGroupColor,
  ProjectOrgItem,
  ProjectTaskState,
  WorkspaceCollabContext,
} from '@open-design/contracts';

import { useI18n } from '../../i18n';
import {
  PROJECT_GROUP_COLOR_SWATCH,
  PROJECT_TASK_STATE_COLOR,
} from '../../state/project-organization';
import orgStyles from './ProjectOrgRail.module.css';
import { Icon } from '../Icon';
import {
  hasAwaitingReplyTag,
  hasCompletionNotice,
  ProjectAwaitingReplyTag,
  hasRunStatusGlyph,
  ProjectCompletionDot,
  ProjectFolderGlyph,
  ProjectRunStatusIcon,
  STATUS_BALL_SIZE,
} from '../ProjectRunStatusIcon';
import { STATUS_LABEL_KEYS } from '../../state/projectRunStatus';
import type { Project } from '../../types';
import type { ProjectMoveErrorKind } from '../project-actions/useWorkspaceProjectMove';
import { ProjectHoverPreviewCard, useProjectHoverCover } from './ProjectHoverPreview';

/**
 * Which row currently owns a popup, and which one (per product: 两个弹窗互斥
 * 原则 — one at a time).
 *
 * It has to be module-level rather than per-row state: the preview and the menu
 * are both PORTALLED to <body>, and a menu opened on row A stayed on screen
 * while row B painted its preview beside it, because neither row could see the
 * other's state. One claim arbitrates both kinds across every row, so opening
 * anything closes whatever was open.
 */
type PopupClaim = { rowId: string; kind: 'preview' | 'menu' } | null;
let popupClaim: PopupClaim = null;
const popupClaimListeners = new Set<() => void>();

function claimPopup(next: PopupClaim) {
  popupClaim = next;
  for (const listener of popupClaimListeners) listener();
}

/** Release only if this row still holds it — a later claim must not be undone
 *  by an earlier row's pointer-leave arriving afterwards. */
function releasePopup(rowId: string, kind: 'preview' | 'menu') {
  if (popupClaim?.rowId === rowId && popupClaim.kind === kind) claimPopup(null);
}

/**
 * Open (or close) one row's ⋮ menu from outside the row. The menu is where a
 * row reports the progress and the failure of a move to the team space — the
 * same readout the project cards keep in THEIR menu — but the confirm dialog
 * that precedes the move has already dismissed it, so the section re-opens it
 * once the request is on its way. The row measures its own anchor when the
 * claim lands (see `useLayoutEffect` in `RailRecentRow`).
 */
export function openRailRecentRowMenu(rowId: string) {
  claimPopup({ rowId, kind: 'menu' });
}
export function closeRailRecentRowMenu(rowId: string) {
  releasePopup(rowId, 'menu');
}
/** Dismiss whichever preview card or ⋮ menu is currently open (e.g. when a drag starts). */
export function dismissRailRecentPopups() {
  claimPopup(null);
}

/** Gap between the rail's right edge and the popup that hangs off it (per
 *  product: 预览的卡片左边的间距大一点). The rows are full-bleed inside the rail
 *  panel, so this is measured from the ROW's right edge — which is the panel's —
 *  and the content column starts 12px past it. 24 therefore clears the rail by a
 *  visible margin and still reads as attached to the row rather than floating
 *  loose over the page. */
const POPUP_GAP_PX = 24;

/**
 * The ⋮ mark (supplied artwork; Remix's `more-2-line`). Inlined rather than
 * added to the shared icon set: no `IconName` maps to that glyph today. Shared
 * with the project switcher's row menu (WorkspaceTabsBar), which is the same
 * menu on another surface.
 */
export function MoreDotsMark() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={16}
      height={16}
      fill="currentColor"
      aria-hidden
      focusable="false"
    >
      <path d="M12 3C11.175 3 10.5 3.675 10.5 4.5C10.5 5.325 11.175 6 12 6C12.825 6 13.5 5.325 13.5 4.5C13.5 3.675 12.825 3 12 3ZM12 18C11.175 18 10.5 18.675 10.5 19.5C10.5 20.325 11.175 21 12 21C12.825 21 13.5 20.325 13.5 19.5C13.5 18.675 12.825 18 12 18ZM12 10.5C11.175 10.5 10.5 11.175 10.5 12C10.5 12.825 11.175 13.5 12 13.5C12.825 13.5 13.5 12.825 13.5 12C13.5 11.175 12.825 10.5 12 10.5Z" />
    </svg>
  );
}

/**
 * Menu marks (supplied artwork). Inlined for the same reason as the ⋮ above:
 * neither glyph exists in the shared icon set — `pencil`/`trash` are close but
 * not these drawings, and product asked for these. Shared with the switcher's
 * row menu too.
 */
export function RenameMark() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={14}
      height={14}
      fill="currentColor"
      aria-hidden
      focusable="false"
    >
      <path d="M18.5293 15.3193C18.7058 14.8934 19.2942 14.8934 19.4707 15.3193L19.7236 15.9307C20.1556 16.9735 20.9615 17.8062 21.9746 18.2568L22.6914 18.5762C23.1022 18.7589 23.1022 19.3564 22.6914 19.5391L21.9326 19.877C20.9449 20.3163 20.1534 21.1194 19.7139 22.1279L19.4668 22.6934C19.2863 23.1075 18.7136 23.1075 18.5332 22.6934L18.2861 22.1279C17.8466 21.1194 17.0551 20.3163 16.0674 19.877L15.3076 19.5391C14.8974 19.3562 14.8974 18.759 15.3076 18.5762L16.0254 18.2568C17.0385 17.8062 17.8444 16.9735 18.2764 15.9307L18.5293 15.3193ZM16.4346 3.21193C16.8251 2.82141 17.4591 2.82141 17.8496 3.21193L20.6777 6.04103C21.0681 6.43157 21.0682 7.06464 20.6777 7.45509L7.24219 20.8897H3V16.6475L16.4346 3.21193ZM5 17.4756V18.8897H6.41406L15.7275 9.57618L14.3135 8.16212L5 17.4756ZM15.7275 6.74806L17.1426 8.16212L18.5566 6.74806L17.1426 5.334L15.7275 6.74806Z" />
    </svg>
  );
}

export function DeleteMark() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={14}
      height={14}
      fill="currentColor"
      aria-hidden
      focusable="false"
    >
      <path d="M20 7V20C20 21.1046 19.1046 22 18 22H6C4.89543 22 4 21.1046 4 20V7H2V5H22V7H20ZM6 7V20H18V7H6ZM11 9H13V11H11V9ZM11 12H13V14H11V12ZM11 15H13V17H11V15ZM7 2H17V4H7V2Z" />
    </svg>
  );
}

/** Upright pushpin mark — crisp outline by default, filled body when pinned. */
export function PinMark({ size = 14, filled = false }: { size?: number; filled?: boolean }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      <path
        d="M8.5 4h7M9.5 4v5.2L7 12.5v1.5h10v-1.5l-2.5-3.3V4"
        fill={filled ? 'currentColor' : 'none'}
      />
      <path d="M12 14v6" />
    </svg>
  );
}

/** Unpin mark — upright pushpin crossed with a crisp diagonal slash. */
export function PinOffMark({ size = 14 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      <path d="M9 4h6.5" />
      <path d="M14.5 4v5.2l2.5 3.3v1.5h-2" />
      <path d="M9.5 9.5L7 12.5v1.5h5" />
      <path d="M12 14v6" />
      <path d="M3.5 3.5l17 17" />
    </svg>
  );
}

/** Compact relative timestamp matching the sidebar order (`刚刚` / `5m` / `1h` / `13h` / `2d` / `2w` / `M/D`). */
export function formatCompactRelativeTime(
  timestampMs: number,
  nowMs: number,
  locale: string,
): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
  const diffMs = Math.max(0, nowMs - timestampMs);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const week = 7 * day;

  if (diffMs < minute) {
    return locale.startsWith('zh') ? '刚刚' : 'now';
  }
  if (diffMs < hour) {
    return `${Math.floor(diffMs / minute)}m`;
  }
  if (diffMs < day) {
    return `${Math.floor(diffMs / hour)}h`;
  }
  if (diffMs < week) {
    return `${Math.floor(diffMs / day)}d`;
  }
  if (diffMs < 30 * day) {
    return `${Math.floor(diffMs / week)}w`;
  }
  const date = new Date(timestampMs);
  const nowDate = new Date(nowMs);
  if (date.getFullYear() === nowDate.getFullYear()) {
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }
  return `${String(date.getFullYear()).slice(-2)}/${date.getMonth() + 1}`;
}

export type RailOrgRowVariant = 'grouped' | 'ungrouped' | 'pinned' | 'archived';

function isLiveRunningStatus(status: ProjectDisplayStatus | undefined): boolean {
  return status === 'running' || status === 'queued' || status === 'awaiting_input';
}

function isFailedStatus(status: ProjectDisplayStatus | undefined): boolean {
  return status === 'failed' || status === 'canceled' || status === 'incomplete';
}

export function RailRecentRow({
  project,
  workspaceContext,
  runStatus,
  runId,
  ownedBySelf = true,
  shared = false,
  moveToTeamAvailable = false,
  sharing = false,
  shareError = null,
  onOpen,
  onRename,
  onDuplicate,
  onMoveToTeam,
  onDelete,
  orgItem,
  groups,
  popupRowKey,
  suppressHoverPreview = false,
  originGroupLabel,
  originGroupColor,
  orgRowVariant,
  nowMs,
  onTogglePin,
  onSetTaskState,
  onMoveToGroup,
  onArchive,
  onUnarchive,
}: {
  project: Project;
  workspaceContext?: WorkspaceCollabContext | null;
  /** This project's run status, when it has one (per product: 如果有项目在
   *  进行，这个 icon 换成状态). Drives the leading glyph — and, for a finished
   *  run the user has not opened since, the unread dot at the row's end
   *  (OPEND-3133) — and nothing else. */
  runStatus?: ProjectDisplayStatus;
  runId?: string;
  /** The daemon's canMutate is privileged-or-self-created and 403s the rest,
   *  so a row someone else shared keeps its mutations disabled with the same
   *  explanation the project cards give (`recentProjects.ownOnlyMutation`). */
  ownedBySelf?: boolean;
  /** Already in the team space: 转入团队空间 reads 已在团队空间 and is inert. */
  shared?: boolean;
  /** Whether the workspace has a team plane to move into at all; a personal
   *  workspace hides the item entirely rather than offering a 403. */
  moveToTeamAvailable?: boolean;
  /** A move for THIS row is in flight: the item reads 分享中… and is inert. */
  sharing?: boolean;
  /** The last move for THIS row failed; shown under the items until the menu
   *  closes. */
  shareError?: ProjectMoveErrorKind | null;
  onOpen?: (id: string) => void | Promise<unknown>;
  onRename?: (id: string, name: string) => void;
  onDuplicate?: (project: Project) => void;
  onMoveToTeam?: (project: Project) => void;
  /** Asks the SECTION to confirm (OPEND-2797): the row never deletes on its
   *  own — the confirmation is the shared project delete dialog, the same one
   *  the project cards open. */
  onDelete?: (project: Project) => void;
  /** Personal organization state for this project (optional; omitted in legacy flat mode). */
  orgItem?: ProjectOrgItem;
  groups?: readonly ProjectGroup[];
  /** Override the popup claim key when needed. */
  popupRowKey?: string;
  suppressHoverPreview?: boolean;
  /** Shown as a subtle 2nd-line origin directory label on Pinned rows. */
  originGroupLabel?: string | null;
  originGroupColor?: ProjectGroupColor | null;
  /** Organized sidebar layout mode: removes leading task icon and moves
   *  status/relative-time into a unified right-edge column. */
  orgRowVariant?: RailOrgRowVariant;
  /** Reference epoch ms for compact relative time rendering. */
  nowMs?: number;
  onTogglePin?: (projectId: string, pinned: boolean) => void;
  onSetTaskState?: (projectId: string, taskState: ProjectTaskState) => void;
  onMoveToGroup?: (projectId: string, groupId: string | null) => void;
  onArchive?: (project: Project) => void;
  onUnarchive?: (projectId: string) => void;
}) {
  const { t, locale } = useI18n();
  const effectiveRowKey = popupRowKey ?? project.id;
  useEffect(() => {
    if (runStatus) reportProjectFailure({ id: project.id,
      status: { value: runStatus, runId, updatedAt: project.status?.updatedAt } }, 'recent_rail');
  }, [project.id, project.status?.updatedAt, runStatus, runId]);
  const hoverCover = useProjectHoverCover(project, workspaceContext);
  const { resolveCover } = hoverCover;
  // Where the portalled preview should sit, measured off the row at hover time.
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);
  // This row's view of the shared claim (see `claimPopup`). Both popups render
  // off it, so "one at a time" holds across rows rather than only within one.
  const [claim, setClaim] = useState<PopupClaim>(popupClaim);
  useEffect(() => {
    const listener = () => setClaim(popupClaim);
    popupClaimListeners.add(listener);
    return () => { popupClaimListeners.delete(listener); };
  }, []);
  const ownsPreview = claim?.rowId === effectiveRowKey && claim.kind === 'preview';
  const menuOpen = claim?.rowId === effectiveRowKey && claim.kind === 'menu';
  const rootRef = useRef<HTMLDivElement | null>(null);
  // The menu opens where the preview would have been (per product), which puts
  // it outside the rail — so it needs its own anchor, frozen when the menu
  // claim lands. `anchor` cannot serve: it is cleared the moment the pointer
  // leaves the row, which happens on the way to the menu itself. Measured in
  // an effect rather than in the ⋮ click so a menu the SECTION opens (to show
  // a move's progress, see `openRailRecentRowMenu`) lands on the row too.
  const [menuAnchor, setMenuAnchor] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    if (!menuOpen) {
      setMenuAnchor(null);
      return;
    }
    const rect = rootRef.current?.getBoundingClientRect();
    if (rect) {
      const clampedTop = Math.min(
        Math.max(rect.top + rect.height / 2, 160),
        Math.max(160, window.innerHeight - 180),
      );
      setMenuAnchor({ top: clampedTop, left: rect.right + POPUP_GAP_PX });
    }
  }, [menuOpen]);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(project.name);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    return () => {
      // A row that leaves (the list re-sorts, the rail closes) must not leave
      // its popup claimed, or nothing else could ever open one.
      if (popupClaim?.rowId === effectiveRowKey) claimPopup(null);
    };
  }, [effectiveRowKey]);

  // Close the menu on an outside click, the way every other rail popover does.
  useEffect(() => {
    if (!menuOpen) return undefined;
    function close() {
      releasePopup(effectiveRowKey, 'menu');
    }
    function onDocPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      close();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') close();
    }
    function onScroll(event: Event) {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      close();
    }
    document.addEventListener('pointerdown', onDocPointerDown);
    document.addEventListener('keydown', onKeyDown);
    // Its anchor is a snapshot of the row's position, so anything that moves
    // the row (the rail list scrolling, the page behind it) would leave the
    // menu stranded. Dismiss instead of chasing.
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onDocPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [menuOpen, effectiveRowKey]);

  useEffect(() => {
    if (!renaming) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renaming]);

  function commitRename() {
    const next = draftName.trim();
    setRenaming(false);
    if (!next || next === project.name) return;
    onRename?.(project.id, next);
  }

  const hasOrgMenu = Boolean(
    onTogglePin || onSetTaskState || onMoveToGroup || onArchive || onUnarchive,
  );
  const hasMenu = Boolean(
    onRename || onDuplicate || onDelete || (moveToTeamAvailable && onMoveToTeam) || hasOrgMenu,
  );
  const foreignTitle = ownedBySelf ? undefined : t('recentProjects.ownOnlyMutation');
  const isArchived = orgItem?.archivedAt != null;
  const isPinned = orgItem?.pinned === true;
  const taskState: ProjectTaskState = orgItem?.taskState ?? 'none';
  const showQuickArchive = !isArchived && Boolean(onArchive);
  const showQuickUnarchive = isArchived && Boolean(onUnarchive);
  const showQuickPin = !isArchived && Boolean(onTogglePin);
  const quickActionCount =
    (showQuickArchive || showQuickUnarchive ? 1 : 0) + (showQuickPin ? 1 : 0);
  const [quickTooltip, setQuickTooltip] = useState<{
    label: string;
    top: number;
    left: number;
  } | null>(null);

  useEffect(() => {
    if (suppressHoverPreview || renaming) setQuickTooltip(null);
  }, [suppressHoverPreview, renaming]);

  function showActionTooltip(event: SyntheticEvent<HTMLButtonElement>, label: string) {
    const rect = event.currentTarget.getBoundingClientRect();
    setQuickTooltip({
      label,
      top: rect.top - 8,
      left: rect.left + rect.width / 2,
    });
  }

  const isOrgMode = orgRowVariant != null;
  const lastActiveMs = Math.max(project.updatedAt || 0, project.status?.updatedAt || 0);
  const relativeTimeLabel = isOrgMode
    ? formatCompactRelativeTime(lastActiveMs, nowMs ?? Date.now(), locale)
    : '';

  return (
    <div
      ref={rootRef}
      className={[
        'entry-nav-rail__recent-row',
        isOrgMode ? orgStyles.orgRow : '',
        orgRowVariant === 'grouped' ? orgStyles.orgRowGrouped : '',
        orgRowVariant && orgRowVariant !== 'grouped' ? orgStyles.orgRowFlush : '',
        menuOpen ? orgStyles.orgRowMenuOpen : '',
        originGroupLabel ? orgStyles.pinnedRow : '',
        quickActionCount >= 2
          ? orgStyles.rowWithTwoQuickActions
          : quickActionCount === 1
            ? orgStyles.rowWithOneQuickAction
            : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onPointerEnter={(event) => {
        if (suppressHoverPreview) return;
        // Touch has no hover to leave; the panel would stick until the next tap.
        if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
        // An OPEN MENU OUTRANKS A HOVER (per product: 弹窗和 hover 的预览互斥,
        // and the menu is the one the user asked for by clicking). Without this
        // the two fought: the menu is portalled clear of the rail, so the trip
        // to it re-crossed rows, each of which claimed the slot back for its
        // preview and closed the menu out from under the pointer. A menu now
        // ends only when it is dismissed.
        if (popupClaim?.kind === 'menu') return;
        const rect = event.currentTarget.getBoundingClientRect();
        setAnchor({ top: rect.top + rect.height / 2, left: rect.right + POPUP_GAP_PX });
        claimPopup({ rowId: effectiveRowKey, kind: 'preview' });
        void resolveCover();
      }}
      onPointerLeave={() => {
        setAnchor(null);
        releasePopup(effectiveRowKey, 'preview');
      }}
    >
      {renaming ? (
        <input
          ref={renameInputRef}
          className="entry-nav-rail__recent-rename"
          value={draftName}
          onChange={(event) => setDraftName(event.target.value)}
          onBlur={commitRename}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Enter') {
              event.preventDefault();
              commitRename();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              setDraftName(project.name);
              setRenaming(false);
            }
          }}
          aria-label={t('designs.menuRename')}
        />
      ) : (
        <button
          type="button"
          className="entry-nav-rail__recent-item"
          onClick={() => { void onOpen?.(project.id); }}
          /* No `title`: the OS tooltip it produced opened right where the hover
             preview does and covered it (per product: hover 这的文本的气泡去掉).
             The full name lives in that preview now — a surface we control,
             which can also wrap it instead of ellipsizing. */
          data-testid="entry-nav-recent-item"
        >
          {!isOrgMode ? (
            <span className="entry-nav-rail__recent-icon">
              {runStatus && hasRunStatusGlyph(runStatus) ? (
                <ProjectRunStatusIcon
                  status={runStatus}
                  size={STATUS_BALL_SIZE}
                  label={t(STATUS_LABEL_KEYS[runStatus])}
                />
              ) : (
                <ProjectFolderGlyph size={16} />
              )}
            </span>
          ) : null}
          {originGroupLabel ? (
            <span className={orgStyles.pinnedTextCol}>
              <span className="entry-nav-rail__recent-name">{project.name}</span>
              <span className={orgStyles.originGroupLine} data-testid="entry-nav-pinned-origin">
                <Icon
                  name="folder"
                  size={11}
                  style={
                    originGroupColor
                      ? { color: PROJECT_GROUP_COLOR_SWATCH[originGroupColor] }
                      : undefined
                  }
                />
                <span className={orgStyles.originGroupName}>{originGroupLabel}</span>
              </span>
            </span>
          ) : (
            <span className="entry-nav-rail__recent-name">{project.name}</span>
          )}
          {!isOrgMode && runStatus && hasAwaitingReplyTag(runStatus) ? (
            <ProjectAwaitingReplyTag
              className="entry-nav-rail__recent-reply-tag"
              label={t(STATUS_LABEL_KEYS[runStatus])}
              testId="entry-nav-recent-reply-tag"
            />
          ) : null}
          {!isArchived && taskState !== 'none' ? (
            <span
              className={orgStyles.taskDot}
              style={{ backgroundColor: PROJECT_TASK_STATE_COLOR[taskState] }}
              aria-hidden
              data-testid={`entry-nav-task-dot-${taskState}`}
            />
          ) : null}
          {isOrgMode ? (
            <span className={orgStyles.trailingMeta} data-testid="entry-nav-row-trailing">
              {isLiveRunningStatus(runStatus) && runStatus ? (
                <ProjectRunStatusIcon
                  status={runStatus}
                  size={STATUS_BALL_SIZE}
                  label={t(STATUS_LABEL_KEYS[runStatus])}
                />
              ) : runStatus === 'succeeded' ? (
                <span
                  className={orgStyles.statusDotUnread}
                  role="img"
                  aria-label={t(STATUS_LABEL_KEYS[runStatus])}
                  data-testid="entry-nav-trailing-unread"
                />
              ) : isFailedStatus(runStatus) && runStatus ? (
                <span
                  className={orgStyles.statusDotFailed}
                  role="img"
                  aria-label={t(STATUS_LABEL_KEYS[runStatus])}
                  data-testid="entry-nav-trailing-failed"
                />
              ) : relativeTimeLabel ? (
                <span className={orgStyles.relativeTime} data-testid="entry-nav-row-time">
                  {relativeTimeLabel}
                </span>
              ) : null}
            </span>
          ) : null}
          {/* Completed, unread: the dot at the row's end in legacy flat mode. */}
          {!isOrgMode && runStatus && hasCompletionNotice(runStatus) ? (
            <ProjectCompletionDot
              className="entry-nav-rail__recent-unread"
              label={t(STATUS_LABEL_KEYS[runStatus])}
              testId="entry-nav-recent-unread"
            />
          ) : null}
        </button>
      )}
      {!renaming && !suppressHoverPreview && quickActionCount > 0 ? (
        <div
          className={orgStyles.quickActions}
          onPointerEnter={() => {
            setAnchor(null);
            releasePopup(effectiveRowKey, 'preview');
          }}
        >
          {showQuickArchive && onArchive ? (
            <button
              type="button"
              className={orgStyles.quickActionBtn}
              aria-label={t('projectOrg.archive')}
              data-testid="entry-nav-quick-archive"
              onPointerDown={(event) => event.stopPropagation()}
              onMouseEnter={(event) => showActionTooltip(event, t('projectOrg.archive'))}
              onMouseLeave={() => setQuickTooltip(null)}
              onFocus={(event) => showActionTooltip(event, t('projectOrg.archive'))}
              onBlur={() => setQuickTooltip(null)}
              onClick={(event) => {
                event.stopPropagation();
                setQuickTooltip(null);
                releasePopup(effectiveRowKey, 'menu');
                onArchive(project);
              }}
            >
              <Icon name="inbox-archive" size={14} />
            </button>
          ) : null}
          {showQuickUnarchive && onUnarchive ? (
            <button
              type="button"
              className={orgStyles.quickActionBtn}
              aria-label={t('projectOrg.unarchive')}
              data-testid="entry-nav-quick-unarchive"
              onPointerDown={(event) => event.stopPropagation()}
              onMouseEnter={(event) => showActionTooltip(event, t('projectOrg.unarchive'))}
              onMouseLeave={() => setQuickTooltip(null)}
              onFocus={(event) => showActionTooltip(event, t('projectOrg.unarchive'))}
              onBlur={() => setQuickTooltip(null)}
              onClick={(event) => {
                event.stopPropagation();
                setQuickTooltip(null);
                releasePopup(effectiveRowKey, 'menu');
                onUnarchive(project.id);
              }}
            >
              <Icon name="inbox-unarchive" size={14} />
            </button>
          ) : null}
          {showQuickPin && onTogglePin ? (
            <button
              type="button"
              className={`${orgStyles.quickActionBtn}${isPinned ? ` ${orgStyles.quickActionBtnPinned}` : ''}`}
              aria-label={isPinned ? t('projectOrg.unpin') : t('projectOrg.pin')}
              aria-pressed={isPinned}
              data-testid="entry-nav-quick-pin"
              onPointerDown={(event) => event.stopPropagation()}
              onMouseEnter={(event) =>
                showActionTooltip(event, isPinned ? t('projectOrg.unpin') : t('projectOrg.pin'))
              }
              onMouseLeave={() => setQuickTooltip(null)}
              onFocus={(event) =>
                showActionTooltip(event, isPinned ? t('projectOrg.unpin') : t('projectOrg.pin'))
              }
              onBlur={() => setQuickTooltip(null)}
              onClick={(event) => {
                event.stopPropagation();
                setQuickTooltip(null);
                releasePopup(effectiveRowKey, 'menu');
                onTogglePin(project.id, !isPinned);
              }}
            >
              {isPinned ? <PinOffMark size={14} /> : <PinMark size={14} />}
            </button>
          ) : null}
        </div>
      ) : null}
      {hasMenu ? (
        <button
          type="button"
          className="entry-nav-rail__recent-more"
          aria-label={t('designs.menuMore')}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-testid="entry-nav-recent-more"
          /* Click only (per product: 点击那三个小点之后才展开弹窗). Opening on
             hover put the menu one stray pointer-move away from closing, which
             is what made it impossible to click through to. */
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            if (menuOpen) releasePopup(effectiveRowKey, 'menu');
            else claimPopup({ rowId: effectiveRowKey, kind: 'menu' });
          }}
        >
          <MoreDotsMark />
        </button>
      ) : null}
      {/* Same slot as the hover preview — beside the row, clear of the rail
          (per product: 弹窗的位置就是预览图的位置). Portalled for the same
          reason the preview is: inside the rail it would sit behind the content
          column whatever its z-index.

          Items, in order: 重命名 / 复制 / 转入团队空间 (team workspaces only) /
          删除 — the product's list for this menu (OPEND-2686, OPEND-2794). No
          导出: a list row has no rendered file to export, and the whole-project
          archive the old item offered is not what this menu is for. */}
      {menuOpen && menuAnchor && typeof document !== 'undefined' ? createPortal(
        <div
          ref={menuRef}
          className="entry-nav-rail__recent-menu"
          role="menu"
          data-testid="entry-nav-recent-menu"
          style={{
            top: menuAnchor.top,
            left: menuAnchor.left,
            maxHeight: 'calc(100vh - 32px)',
            overflowY: 'auto',
          }}
        >
          {onRename ? (
            <button
              type="button"
              role="menuitem"
              disabled={!ownedBySelf}
              title={foreignTitle}
              onClick={() => {
                releasePopup(effectiveRowKey, 'menu');
                setDraftName(project.name);
                setRenaming(true);
              }}
            >
              <RenameMark />
              <span>{t('designs.menuRename')}</span>
            </button>
          ) : null}
          {onDuplicate ? (
            <button
              type="button"
              role="menuitem"
              disabled={!ownedBySelf}
              title={foreignTitle}
              onClick={() => {
                releasePopup(effectiveRowKey, 'menu');
                onDuplicate(project);
              }}
            >
              <Icon name="copy" size={14} />
              <span>{t('designs.menuDuplicate')}</span>
            </button>
          ) : null}
          {/* Hidden, not disabled, in a workspace with no team plane: there is
              nowhere to move to, and a disabled 转入团队空间 would name a place
              the workspace cannot have (OPEND-2794: 无可用团队空间时按产品规则
              隐藏). A shared row and a foreign row keep the item and explain
              themselves instead. */}
          {moveToTeamAvailable && onMoveToTeam ? (
            <button
              type="button"
              role="menuitem"
              disabled={sharing || shared || !ownedBySelf}
              title={foreignTitle}
              data-testid="entry-nav-recent-move-to-team"
              onClick={() => {
                releasePopup(effectiveRowKey, 'menu');
                onMoveToTeam(project);
              }}
            >
              <Icon name="share" size={14} />
              <span>
                {sharing
                  ? t('recentProjects.shareInProgress')
                  : shared
                    ? t('recentProjects.sharedInTeam')
                    : t('recentProjects.moveToTeam')}
              </span>
            </button>
          ) : null}
          {shareError ? (
            <div className="entry-nav-rail__recent-menu-error" role="alert">
              {t(
                shareError === 'unshare'
                  ? 'recentProjects.unshareFailed'
                  : shareError === 'owner-conflict'
                    ? 'recentProjects.shareOwnerConflict'
                    : 'recentProjects.shareFailed',
              )}
            </div>
          ) : null}
          {hasOrgMenu ? (
            <>
              <div className={orgStyles.rowMenuDivider} role="separator" />
              {!isArchived && onTogglePin ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="entry-nav-recent-toggle-pin"
                  onClick={() => {
                    releasePopup(effectiveRowKey, 'menu');
                    onTogglePin(project.id, !isPinned);
                  }}
                >
                  {isPinned ? <PinOffMark size={14} /> : <PinMark size={14} />}
                  <span>{isPinned ? t('projectOrg.unpin') : t('projectOrg.pin')}</span>
                </button>
              ) : null}
              {!isArchived && onSetTaskState ? (
                <>
                  <div className={orgStyles.rowMenuSubLabel}>{t('projectOrg.taskState')}</div>
                  <div className={orgStyles.taskChipRow} role="group" aria-label={t('projectOrg.taskState')}>
                    {(
                      [
                        ['none', 'projectOrg.taskNone'],
                        ['todo', 'projectOrg.taskTodo'],
                        ['doing', 'projectOrg.taskDoing'],
                        ['done', 'projectOrg.taskDone'],
                      ] as const
                    ).map(([value, labelKey]) => (
                      <button
                        key={value}
                        type="button"
                        className={`${orgStyles.taskChipBtn}${taskState === value ? ` ${orgStyles.taskChipBtnActive}` : ''}`}
                        data-testid={`entry-nav-task-state-${value}`}
                        onClick={() => {
                          releasePopup(effectiveRowKey, 'menu');
                          onSetTaskState(project.id, value);
                        }}
                      >
                        {t(labelKey)}
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
              {onMoveToGroup && groups && groups.length > 0 ? (
                <>
                  <div className={orgStyles.rowMenuSubLabel}>{t('projectOrg.moveToGroup')}</div>
                  <div className={orgStyles.moveGroupList}>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="entry-nav-move-group-none"
                      onClick={() => {
                        releasePopup(effectiveRowKey, 'menu');
                        onMoveToGroup(project.id, null);
                      }}
                    >
                      <Icon name="folder" size={13} />
                      <span>{t('projectOrg.ungrouped')}</span>
                      {!isArchived && !orgItem?.groupId ? (
                        <span className={orgStyles.moveGroupCheck} aria-hidden>✓</span>
                      ) : null}
                    </button>
                    {groups.map((group) => (
                      <button
                        key={group.id}
                        type="button"
                        role="menuitem"
                        data-testid={`entry-nav-move-group-${group.id}`}
                        onClick={() => {
                          releasePopup(effectiveRowKey, 'menu');
                          onMoveToGroup(project.id, group.id);
                        }}
                      >
                        <span
                          className={orgStyles.groupFolderIcon}
                          style={{ color: PROJECT_GROUP_COLOR_SWATCH[group.color] }}
                          aria-hidden
                        >
                          <Icon name="folder" size={13} />
                        </span>
                        <span>{group.name}</span>
                        {!isArchived && orgItem?.groupId === group.id ? (
                          <span className={orgStyles.moveGroupCheck} aria-hidden>✓</span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
              {isArchived && onUnarchive ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="entry-nav-recent-unarchive"
                  onClick={() => {
                    releasePopup(effectiveRowKey, 'menu');
                    onUnarchive(project.id);
                  }}
                >
                  <Icon name="inbox-unarchive" size={14} />
                  <span>{t('projectOrg.unarchive')}</span>
                </button>
              ) : !isArchived && onArchive ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="entry-nav-recent-archive"
                  onClick={() => {
                    releasePopup(effectiveRowKey, 'menu');
                    onArchive(project);
                  }}
                >
                  <Icon name="inbox-archive" size={14} />
                  <span>{t('projectOrg.archive')}</span>
                </button>
              ) : null}
              <div className={orgStyles.rowMenuDivider} role="separator" />
            </>
          ) : null}
          {onDelete ? (
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              disabled={!ownedBySelf}
              title={foreignTitle}
              onClick={() => {
                releasePopup(effectiveRowKey, 'menu');
                onDelete(project);
              }}
            >
              <DeleteMark />
              <span>{t('designs.menuDelete')}</span>
            </button>
          ) : null}
        </div>,
        document.body,
      ) : null}
      {/* The preview hangs OUTSIDE the rail, over the content column — and is
          portalled to <body> to get there. Inside the rail it stayed BEHIND the
          content column no matter its z-index: the column is a positioned,
          backdrop-filtered box and the rail's own z-index traps its children in
          a local stacking context (the same reason the community preview modal
          portals out). Rendered only while hovered, so a rail full of rows never
          holds a dozen idle <img> elements alive. */}
      {!suppressHoverPreview && anchor && ownsPreview && typeof document !== 'undefined' ? createPortal(
        <ProjectHoverPreviewCard
          project={project}
          cover={hoverCover}
          style={{ top: anchor.top, left: anchor.left }}
        />,
        document.body,
      ) : null}
      {quickTooltip && typeof document !== 'undefined' ? createPortal(
        <div
          className={orgStyles.quickTooltip}
          role="tooltip"
          style={{ top: quickTooltip.top, left: quickTooltip.left }}
        >
          {quickTooltip.label}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
