import type { CSSProperties } from 'react';

/*
 * The project split's chat-column geometry, shared by every surface that
 * draws the `.split` grid for a project: ProjectView and the optimistic
 * creation frame that stands in for it between a Home send and the daemon's
 * create response (OPEND-2617 / 2614).
 *
 * OPEND-3207: the two surfaces used to size the column from different
 * sources. The pending frame left `.split` on its stylesheet default while
 * ProjectView resolved the saved width, or the equal split of the container,
 * only after it mounted — so the column moved once the real view arrived.
 * Everything that decides the width now lives here, and both surfaces resolve
 * it the same way from the same inputs.
 */

export const CHAT_PANEL_WIDTH_STORAGE_KEY = 'open-design.project.chatPanelWidth';
export const DEFAULT_CHAT_PANEL_WIDTH = 460;
export const MIN_CHAT_PANEL_WIDTH = 345;
export const FALLBACK_MAX_CHAT_PANEL_WIDTH = 720;
export const MIN_WORKSPACE_PANEL_WIDTH = 400;
export const SPLIT_RESIZE_HANDLE_WIDTH = 4;

/** Viewport width thresholds for smart narrow-window panel collapse (3B).
 *  AUTO_COLLAPSE sits cleanly above MIN_CHAT(345) + handle(4) + MIN_WORKSPACE(400) = 749px
 *  so dual-pane collapses before either pane gets cramped; AUTO_RESTORE adds a 48px
 *  hysteresis band to prevent rapid toggling while dragging the window edge. */
export const AUTO_COLLAPSE_SPLIT_WIDTH = 820;
export const AUTO_RESTORE_SPLIT_WIDTH = 868;

export type SplitViewMode = 'split' | 'workspace-only' | 'chat-only';
export type SplitPaneFocus = 'chat' | 'workspace';
export type WindowResizeEdge = 'left' | 'right' | 'unknown';
export type DividerSnapCollapseTarget = 'chat' | 'workspace' | null;

/** How far past a column's drag limit (in px) the pointer must push before
 *  releasing the center divider triggers a magnetic snap-collapse. */
export const DIVIDER_SNAP_COLLAPSE_OVERSHOOT = 88;

export interface DividerSnapFeedback {
  /** Which pane is being pushed past its floor (even before reaching 100% commit). */
  previewTarget: DividerSnapCollapseTarget;
  /** Non-null once overshoot reaches 100% and releasing will collapse that pane. */
  commitTarget: DividerSnapCollapseTarget;
  /** Continuous normalized tension in [0, 1] for micro-physical CSS feedback. */
  progress: number;
}

export interface ResponsiveSplitState {
  /** User's durable preference when enough horizontal room exists. */
  manualMode: SplitViewMode;
  /** Runtime auto-collapse selected by the layout arbitrator on narrow windows. */
  autoCollapsedMode: Exclude<SplitViewMode, 'split'> | null;
  /** User's explicit pane selection while constrained to a narrow window. */
  narrowOverrideMode: Exclude<SplitViewMode, 'split'> | null;
}

export interface ResponsiveSplitContext {
  /** True when the project has previewable files/artifacts or an open workspace/browser tab. */
  hasWorkspaceContent: boolean;
  /** Which pane the user interacted with most recently. */
  lastActivePane: SplitPaneFocus;
  /** Active Guard: true while typing in the composer or holding an unsent draft.
   *  Accepts a lazy getter so callers skip DOM queries on resize ticks that do
   *  not actually cross into narrow auto-collapse. */
  composerActiveGuard: boolean | (() => boolean);
  /** Which outer window edge is being dragged inward (if detectable).
   *  Matches center-divider drag intuition (drag direction == expanding pane):
   *  - 'left' (dragged rightward) expands left chat -> keeps 'chat-only'
   *  - 'right' (dragged leftward) expands right workspace -> keeps 'workspace-only' */
  resizeEdge?: WindowResizeEdge;
}

export function detectWindowShrinkEdge(
  prev: { screenX: number; width: number } | null,
  next: { screenX: number; width: number },
): WindowResizeEdge {
  if (!prev) return 'unknown';
  const deltaWidth = prev.width - next.width;
  // Require a meaningful shrink to ignore 1-2px DPI/subpixel noise.
  if (!Number.isFinite(deltaWidth) || deltaWidth < 3) return 'unknown';
  const deltaScreenX = next.screenX - prev.screenX;
  if (!Number.isFinite(deltaScreenX)) return 'unknown';
  // Right edge dragged leftward: left edge (screenX) stays anchored while width shrinks.
  if (Math.abs(deltaScreenX) <= 4) return 'right';
  // Left edge dragged rightward: screenX increases by roughly the amount width shrank.
  const rightEdgeDrift = Math.abs(deltaScreenX - deltaWidth);
  if (deltaScreenX > 0 && rightEdgeDrift <= Math.max(8, deltaWidth * 0.35)) {
    return 'left';
  }
  return 'unknown';
}

export function resolveDividerSnapFeedback(
  rawWidth: number,
  maxChatWidth: number,
  overshoot = DIVIDER_SNAP_COLLAPSE_OVERSHOOT,
): DividerSnapFeedback {
  if (!Number.isFinite(rawWidth) || !Number.isFinite(maxChatWidth) || overshoot <= 0) {
    return { previewTarget: null, commitTarget: null, progress: 0 };
  }
  const effectiveMin = Math.min(MIN_CHAT_PANEL_WIDTH, Math.max(0, Math.floor(maxChatWidth)));
  if (rawWidth < effectiveMin) {
    const distance = effectiveMin - rawWidth;
    const progress = Math.min(1, Math.max(0, distance / overshoot));
    return {
      previewTarget: 'chat',
      commitTarget: progress >= 1 ? 'chat' : null,
      progress,
    };
  }
  if (rawWidth > maxChatWidth) {
    const distance = rawWidth - maxChatWidth;
    const progress = Math.min(1, Math.max(0, distance / overshoot));
    return {
      previewTarget: 'workspace',
      commitTarget: progress >= 1 ? 'workspace' : null,
      progress,
    };
  }
  return { previewTarget: null, commitTarget: null, progress: 0 };
}

export function resolveDividerSnapCollapseTarget(
  rawWidth: number,
  maxChatWidth: number,
  overshoot = DIVIDER_SNAP_COLLAPSE_OVERSHOOT,
): DividerSnapCollapseTarget {
  return resolveDividerSnapFeedback(rawWidth, maxChatWidth, overshoot).commitTarget;
}

export const INITIAL_RESPONSIVE_SPLIT_STATE: ResponsiveSplitState = {
  manualMode: 'split',
  autoCollapsedMode: null,
  narrowOverrideMode: null,
};

export function effectiveSplitViewMode(state: ResponsiveSplitState): SplitViewMode {
  if (state.manualMode !== 'split') return state.manualMode;
  return state.narrowOverrideMode ?? state.autoCollapsedMode ?? 'split';
}

export function isNarrowSplitWidth(splitWidth: number): boolean {
  return Number.isFinite(splitWidth) && splitWidth > 0 && splitWidth <= AUTO_COLLAPSE_SPLIT_WIDTH;
}

export function reconcileResponsiveSplitState(
  prev: ResponsiveSplitState,
  splitWidth: number,
  context: ResponsiveSplitContext,
): ResponsiveSplitState {
  if (!Number.isFinite(splitWidth) || splitWidth <= 0) return prev;

  if (splitWidth >= AUTO_RESTORE_SPLIT_WIDTH) {
    if (prev.autoCollapsedMode === null && prev.narrowOverrideMode === null) return prev;
    return {
      ...prev,
      autoCollapsedMode: null,
      narrowOverrideMode: null,
    };
  }

  if (splitWidth <= AUTO_COLLAPSE_SPLIT_WIDTH) {
    if (prev.manualMode !== 'split') return prev;
    if (prev.narrowOverrideMode !== null) return prev;
    if (prev.autoCollapsedMode !== null) return prev;

    let preferred: Exclude<SplitViewMode, 'split'>;
    if (context.resizeEdge === 'left') {
      preferred = 'chat-only';
    } else if (context.resizeEdge === 'right') {
      preferred = 'workspace-only';
    } else {
      const guardActive =
        typeof context.composerActiveGuard === 'function'
          ? context.composerActiveGuard()
          : context.composerActiveGuard;
      preferred =
        guardActive || !context.hasWorkspaceContent
          ? 'chat-only'
          : context.lastActivePane === 'chat'
            ? 'chat-only'
            : 'workspace-only';
    }
    return {
      ...prev,
      autoCollapsedMode: preferred,
    };
  }

  // Inside the hysteresis band (AUTO_COLLAPSE_SPLIT_WIDTH, AUTO_RESTORE_SPLIT_WIDTH):
  // keep the current state steady to avoid jitter while dragging the window edge.
  return prev;
}

/** Toggle left chat pane visibility (triggered by workspace top-left button). */
export function toggleChatPaneVisibility(
  state: ResponsiveSplitState,
  splitWidth: number,
): ResponsiveSplitState {
  const current = effectiveSplitViewMode(state);
  if (isNarrowSplitWidth(splitWidth)) {
    const nextSide: Exclude<SplitViewMode, 'split'> =
      current === 'workspace-only' ? 'chat-only' : 'workspace-only';
    return {
      manualMode: 'split',
      autoCollapsedMode: state.autoCollapsedMode ?? nextSide,
      narrowOverrideMode: nextSide,
    };
  }
  return current === 'workspace-only'
    ? INITIAL_RESPONSIVE_SPLIT_STATE
    : { manualMode: 'workspace-only', autoCollapsedMode: null, narrowOverrideMode: null };
}

/** Toggle right workspace pane visibility (triggered by chat top-right button). */
export function toggleWorkspacePaneVisibility(
  state: ResponsiveSplitState,
  splitWidth: number,
): ResponsiveSplitState {
  const current = effectiveSplitViewMode(state);
  if (isNarrowSplitWidth(splitWidth)) {
    const nextSide: Exclude<SplitViewMode, 'split'> =
      current === 'chat-only' ? 'workspace-only' : 'chat-only';
    return {
      manualMode: 'split',
      autoCollapsedMode: state.autoCollapsedMode ?? nextSide,
      narrowOverrideMode: nextSide,
    };
  }
  return current === 'chat-only'
    ? INITIAL_RESPONSIVE_SPLIT_STATE
    : { manualMode: 'chat-only', autoCollapsedMode: null, narrowOverrideMode: null };
}

const MIN_NORMAL_SPLIT_WIDTH =
  MIN_CHAT_PANEL_WIDTH + SPLIT_RESIZE_HANDLE_WIDTH + MIN_WORKSPACE_PANEL_WIDTH;

/**
 * The stylesheet's own fallback for a `.split` that carries no inline width
 * (see the `@property` registration in shell.css). Kept in one place so a
 * surface that has not measured yet still starts from the same number the
 * stylesheet would paint.
 */
export const STYLESHEET_SPLIT_CHAT_PANEL_WIDTH = DEFAULT_CHAT_PANEL_WIDTH;

export interface SavedChatPanelWidth {
  width: number;
  /** True when the user dragged the handle at some point: their width wins
   * over the equal-split default at every container size. */
  customized: boolean;
}

export function workspacePanelMinWidthForSplit(splitWidth: number): number {
  if (!Number.isFinite(splitWidth) || splitWidth <= 0) return MIN_WORKSPACE_PANEL_WIDTH;
  return splitWidth < MIN_NORMAL_SPLIT_WIDTH ? 0 : MIN_WORKSPACE_PANEL_WIDTH;
}

export function maxChatPanelWidthForSplit(splitWidth: number): number {
  if (!Number.isFinite(splitWidth) || splitWidth <= 0) return FALLBACK_MAX_CHAT_PANEL_WIDTH;
  const workspaceMinWidth = workspacePanelMinWidthForSplit(splitWidth);
  const viewportAwareMax = splitWidth - SPLIT_RESIZE_HANDLE_WIDTH - workspaceMinWidth;
  // Keep the established 720px drag ceiling on ordinary windows, widening it
  // only as far as the equal split on larger project workspaces. That makes
  // 1:1 reachable without letting the chat drag past and dominate preview.
  const equalSplitWidth = Math.floor((splitWidth - SPLIT_RESIZE_HANDLE_WIDTH) / 2);
  const responsiveMax = Math.max(FALLBACK_MAX_CHAT_PANEL_WIDTH, equalSplitWidth);
  return Math.max(0, Math.min(responsiveMax, Math.floor(viewportAwareMax)));
}

export function clampPreferredChatPanelWidth(width: number): number {
  return Math.max(MIN_CHAT_PANEL_WIDTH, Math.round(width));
}

export function clampChatPanelWidth(
  width: number,
  maxWidth = FALLBACK_MAX_CHAT_PANEL_WIDTH,
): number {
  const effectiveMax = Math.max(0, Math.floor(maxWidth));
  const effectiveMin = Math.min(MIN_CHAT_PANEL_WIDTH, effectiveMax);
  return Math.min(effectiveMax, Math.max(effectiveMin, Math.round(width)));
}

export function defaultChatPanelWidthForSplit(splitWidth: number): number {
  if (!Number.isFinite(splitWidth) || splitWidth <= 0) return DEFAULT_CHAT_PANEL_WIDTH;
  const equalHalf = (splitWidth - SPLIT_RESIZE_HANDLE_WIDTH) / 2;
  return clampChatPanelWidth(equalHalf, maxChatPanelWidthForSplit(splitWidth));
}

export function workspacePanelTrackForMinWidth(workspacePanelMinWidth: number): string {
  return workspacePanelMinWidth === 0
    ? 'minmax(0, 1fr)'
    : `minmax(${workspacePanelMinWidth}px, 1fr)`;
}

export function readSavedChatPanelWidth(): SavedChatPanelWidth {
  if (typeof window === 'undefined') {
    return { width: DEFAULT_CHAT_PANEL_WIDTH, customized: false };
  }
  try {
    const raw = window.localStorage.getItem(CHAT_PANEL_WIDTH_STORAGE_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
    return Number.isFinite(parsed)
      ? { width: clampPreferredChatPanelWidth(parsed), customized: true }
      : { width: DEFAULT_CHAT_PANEL_WIDTH, customized: false };
  } catch {
    return { width: DEFAULT_CHAT_PANEL_WIDTH, customized: false };
  }
}

export function saveChatPanelWidth(width: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      CHAT_PANEL_WIDTH_STORAGE_KEY,
      String(clampPreferredChatPanelWidth(width)),
    );
  } catch {
    // localStorage can be unavailable in hardened browser contexts.
  }
}

export interface ProjectSplitLayout {
  chatPanelWidth: number;
  chatPanelMaxWidth: number;
  workspacePanelMinWidth: number;
  workspacePanelTrack: string;
}

/**
 * The chat-column width a project split shows for a container of
 * `splitWidth` pixels, given the user's saved preference.
 *
 * Invariant: every surface that paints a project's `.split` — ProjectView and
 * the creation frame that precedes it — must resolve its first-paint width
 * through this function with the same inputs, so the column does not move
 * when one surface hands over to the other (OPEND-3207). A saved width wins
 * at every container size; otherwise the column takes the equal split,
 * clamped to what the container allows.
 */
export function resolveProjectSplitLayout(
  splitWidth: number,
  saved: SavedChatPanelWidth,
): ProjectSplitLayout {
  const workspacePanelMinWidth = workspacePanelMinWidthForSplit(splitWidth);
  const chatPanelMaxWidth = maxChatPanelWidthForSplit(splitWidth);
  const preferredWidth = saved.customized
    ? saved.width
    : defaultChatPanelWidthForSplit(splitWidth);
  return {
    chatPanelWidth: clampChatPanelWidth(preferredWidth, chatPanelMaxWidth),
    chatPanelMaxWidth,
    workspacePanelMinWidth,
    workspacePanelTrack: workspacePanelTrackForMinWidth(workspacePanelMinWidth),
  };
}

export type ProjectSplitStyle = CSSProperties & {
  '--project-chat-panel-width': string;
  '--project-chat-handle-width': string;
  '--project-workspace-panel-track': string;
};

export function projectSplitClassName(
  workspaceFocused: boolean,
  chatFocused = false,
): string {
  if (workspaceFocused) return 'split split-focus';
  if (chatFocused) return 'split split-chat-focus';
  return 'split';
}

export function projectSplitStyle(
  workspaceFocused: boolean,
  chatPanelWidth: number,
  workspacePanelTrack: string,
  chatFocused = false,
): ProjectSplitStyle | undefined {
  if (workspaceFocused || chatFocused) return undefined;
  return {
    '--project-chat-panel-width': `${chatPanelWidth}px`,
    '--project-chat-handle-width': `${SPLIT_RESIZE_HANDLE_WIDTH}px`,
    '--project-workspace-panel-track': workspacePanelTrack,
  };
}

/**
 * Write the split's three grid custom properties directly on the element.
 *
 * The grid is always driven by
 * `var(--project-chat-panel-width) var(--project-chat-handle-width) var(--project-workspace-panel-track)`
 * declared once on `.split` (shell.css), and the two width properties are
 * registered as animatable, so a plain property write is all a live resize
 * or a collapse/expand needs to animate.
 *
 * `animate: false` is for a surface's FIRST measured write. The measurement
 * that feeds it (`clientWidth`) has already forced a style pass with the
 * element's provisional width, so a bare write afterwards would start the
 * 200ms `.split` transition from that provisional value — the column would be
 * seen sliding into place on mount. The write is committed under
 * `.split-settling` (transition: none), flushed, and the class removed, so the
 * next style pass sees the final width with nothing to animate from.
 */
export function writeProjectSplitLayout(
  split: HTMLElement,
  chatPanelWidth: number,
  workspacePanelTrack: string,
  options: { animate?: boolean } = {},
): void {
  const settle = options.animate === false;
  if (settle) split.classList.add('split-settling');
  split.style.setProperty('--project-chat-panel-width', `${chatPanelWidth}px`);
  split.style.setProperty('--project-chat-handle-width', `${SPLIT_RESIZE_HANDLE_WIDTH}px`);
  split.style.setProperty('--project-workspace-panel-track', workspacePanelTrack);
  // Where the workspace column starts, in viewport terms. On the project route
  // the chrome row is narrowed to the chat column so the preview panel can run
  // to the window top — and the chrome is a SIBLING of `.split`, not a
  // descendant. Custom properties inherit down, never sideways, so the value
  // also has to be published on the shell root for the chrome to read it.
  const workspaceStart = `calc(${chatPanelWidth}px + ${SPLIT_RESIZE_HANDLE_WIDTH}px)`;
  split.style.setProperty('--project-workspace-start', workspaceStart);
  split.closest<HTMLElement>('.workspace-shell')
    ?.style.setProperty('--project-workspace-start', workspaceStart);
  if (settle) {
    // Flush the settled style pass before the class comes off; without the
    // read the add + remove collapse into one pass and the transition runs.
    void split.offsetWidth;
    split.classList.remove('split-settling');
  }
}
