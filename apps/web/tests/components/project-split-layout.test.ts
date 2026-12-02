// @vitest-environment jsdom

// OPEND-3207 · one resolver for the project split's first-paint chat width.
// ProjectView and the creation frame that precedes it both ask this module,
// so the column cannot move when one hands over to the other.

import { afterEach, describe, expect, it } from 'vitest';

import {
  AUTO_COLLAPSE_SPLIT_WIDTH,
  AUTO_RESTORE_SPLIT_WIDTH,
  CHAT_PANEL_WIDTH_STORAGE_KEY,
  DEFAULT_CHAT_PANEL_WIDTH,
  DIVIDER_SNAP_COLLAPSE_OVERSHOOT,
  FALLBACK_MAX_CHAT_PANEL_WIDTH,
  INITIAL_RESPONSIVE_SPLIT_STATE,
  MIN_CHAT_PANEL_WIDTH,
  detectWindowShrinkEdge,
  effectiveSplitViewMode,
  projectSplitClassName,
  projectSplitStyle,
  readSavedChatPanelWidth,
  reconcileResponsiveSplitState,
  resolveDividerSnapCollapseTarget,
  resolveDividerSnapFeedback,
  resolveProjectSplitLayout,
  toggleChatPaneVisibility,
  toggleWorkspacePaneVisibility,
  writeProjectSplitLayout,
} from '../../src/components/project-split-layout';

afterEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = '';
});

describe('resolveProjectSplitLayout', () => {
  it('takes the equal split when nothing was saved', () => {
    const layout = resolveProjectSplitLayout(1280, { width: DEFAULT_CHAT_PANEL_WIDTH, customized: false });
    expect(layout.chatPanelWidth).toBe(638);
    expect(layout.workspacePanelTrack).toBe('minmax(400px, 1fr)');
  });

  it('keeps the saved width at every container size', () => {
    const saved = { width: 380, customized: true };
    expect(resolveProjectSplitLayout(1280, saved).chatPanelWidth).toBe(380);
    expect(resolveProjectSplitLayout(1900, saved).chatPanelWidth).toBe(380);
  });

  it('clamps a saved width the container cannot fit', () => {
    const layout = resolveProjectSplitLayout(900, { width: 700, customized: true });
    // 900 - 4 handle - 400 workspace floor = 496.
    expect(layout.chatPanelWidth).toBe(496);
    expect(layout.chatPanelMaxWidth).toBe(496);
  });

  it('falls back to the stylesheet default before the container is measured', () => {
    const layout = resolveProjectSplitLayout(0, { width: DEFAULT_CHAT_PANEL_WIDTH, customized: false });
    expect(layout.chatPanelWidth).toBe(DEFAULT_CHAT_PANEL_WIDTH);
    expect(layout.chatPanelMaxWidth).toBe(FALLBACK_MAX_CHAT_PANEL_WIDTH);
  });
});

describe('readSavedChatPanelWidth', () => {
  it('reports a saved width as customized and floors it at the minimum', () => {
    window.localStorage.setItem(CHAT_PANEL_WIDTH_STORAGE_KEY, '200');
    expect(readSavedChatPanelWidth()).toEqual({ width: MIN_CHAT_PANEL_WIDTH, customized: true });
  });

  it('reports the default as not customized when nothing was saved', () => {
    expect(readSavedChatPanelWidth()).toEqual({ width: DEFAULT_CHAT_PANEL_WIDTH, customized: false });
  });
});

describe('writeProjectSplitLayout', () => {
  it('writes the three grid properties and leaves no settling class behind', () => {
    const split = document.createElement('div');
    split.className = 'split';
    document.body.append(split);
    writeProjectSplitLayout(split, 512, 'minmax(400px, 1fr)', { animate: false });
    expect(split.style.getPropertyValue('--project-chat-panel-width')).toBe('512px');
    expect(split.style.getPropertyValue('--project-chat-handle-width')).toBe('4px');
    expect(split.style.getPropertyValue('--project-workspace-panel-track')).toBe('minmax(400px, 1fr)');
    expect(split.classList.contains('split-settling')).toBe(false);
  });
});

describe('responsive split arbitrator (3B)', () => {
  it('auto-collapses to chat-only on narrow windows when no workspace content exists yet', () => {
    const next = reconcileResponsiveSplitState(
      INITIAL_RESPONSIVE_SPLIT_STATE,
      AUTO_COLLAPSE_SPLIT_WIDTH,
      { hasWorkspaceContent: false, lastActivePane: 'workspace', composerActiveGuard: false },
    );
    expect(effectiveSplitViewMode(next)).toBe('chat-only');
  });

  it('auto-collapses to the last active pane when workspace content exists', () => {
    const keepWorkspace = reconcileResponsiveSplitState(
      INITIAL_RESPONSIVE_SPLIT_STATE,
      720,
      { hasWorkspaceContent: true, lastActivePane: 'workspace', composerActiveGuard: false },
    );
    expect(effectiveSplitViewMode(keepWorkspace)).toBe('workspace-only');

    const keepChat = reconcileResponsiveSplitState(
      INITIAL_RESPONSIVE_SPLIT_STATE,
      720,
      { hasWorkspaceContent: true, lastActivePane: 'chat', composerActiveGuard: false },
    );
    expect(effectiveSplitViewMode(keepChat)).toBe('chat-only');
  });

  it('protects chat when composer active guard is true and evaluates lazy guards only on narrow collapse', () => {
    let calls = 0;
    const lazyGuard = () => {
      calls += 1;
      return true;
    };
    // Wide resize must not invoke the lazy DOM guard at all.
    reconcileResponsiveSplitState(
      INITIAL_RESPONSIVE_SPLIT_STATE,
      1280,
      { hasWorkspaceContent: true, lastActivePane: 'workspace', composerActiveGuard: lazyGuard },
    );
    expect(calls).toBe(0);

    const next = reconcileResponsiveSplitState(
      INITIAL_RESPONSIVE_SPLIT_STATE,
      720,
      { hasWorkspaceContent: true, lastActivePane: 'workspace', composerActiveGuard: lazyGuard },
    );
    expect(calls).toBe(1);
    expect(effectiveSplitViewMode(next)).toBe('chat-only');
  });

  it('holds steady inside the hysteresis band and restores split above restore width', () => {
    const collapsed = reconcileResponsiveSplitState(
      INITIAL_RESPONSIVE_SPLIT_STATE,
      AUTO_COLLAPSE_SPLIT_WIDTH,
      { hasWorkspaceContent: false, lastActivePane: 'chat', composerActiveGuard: false },
    );
    const inHysteresis = reconcileResponsiveSplitState(
      collapsed,
      AUTO_RESTORE_SPLIT_WIDTH - 1,
      { hasWorkspaceContent: true, lastActivePane: 'workspace', composerActiveGuard: false },
    );
    expect(effectiveSplitViewMode(inHysteresis)).toBe('chat-only');

    const restored = reconcileResponsiveSplitState(
      inHysteresis,
      AUTO_RESTORE_SPLIT_WIDTH,
      { hasWorkspaceContent: true, lastActivePane: 'workspace', composerActiveGuard: false },
    );
    expect(effectiveSplitViewMode(restored)).toBe('split');
  });

  it('preserves explicit wide-mode manual collapse across narrow/wide resizes', () => {
    const manuallyCollapsedWorkspace = toggleWorkspacePaneVisibility(
      INITIAL_RESPONSIVE_SPLIT_STATE,
      1280,
    );
    expect(effectiveSplitViewMode(manuallyCollapsedWorkspace)).toBe('chat-only');

    const afterNarrow = reconcileResponsiveSplitState(
      manuallyCollapsedWorkspace,
      700,
      { hasWorkspaceContent: true, lastActivePane: 'workspace', composerActiveGuard: false },
    );
    expect(effectiveSplitViewMode(afterNarrow)).toBe('chat-only');

    const afterWide = reconcileResponsiveSplitState(
      afterNarrow,
      1280,
      { hasWorkspaceContent: true, lastActivePane: 'workspace', composerActiveGuard: false },
    );
    expect(effectiveSplitViewMode(afterWide)).toBe('chat-only');
  });

  it('flips sides in narrow mode and restores split once widened', () => {
    const autoChat = reconcileResponsiveSplitState(
      INITIAL_RESPONSIVE_SPLIT_STATE,
      720,
      { hasWorkspaceContent: false, lastActivePane: 'chat', composerActiveGuard: false },
    );
    const flippedToWorkspace = toggleWorkspacePaneVisibility(autoChat, 720);
    expect(effectiveSplitViewMode(flippedToWorkspace)).toBe('workspace-only');

    // Staying narrow keeps the user's explicit flip.
    const stillNarrow = reconcileResponsiveSplitState(
      flippedToWorkspace,
      700,
      { hasWorkspaceContent: false, lastActivePane: 'chat', composerActiveGuard: true },
    );
    expect(effectiveSplitViewMode(stillNarrow)).toBe('workspace-only');

    const flippedBackToChat = toggleChatPaneVisibility(stillNarrow, 700);
    expect(effectiveSplitViewMode(flippedBackToChat)).toBe('chat-only');

    const widened = reconcileResponsiveSplitState(
      flippedBackToChat,
      1200,
      { hasWorkspaceContent: true, lastActivePane: 'chat', composerActiveGuard: false },
    );
    expect(effectiveSplitViewMode(widened)).toBe('split');
  });

  it('emits symmetric split classes and clears inline tracks in single-pane focus modes', () => {
    expect(projectSplitClassName(false, false)).toBe('split');
    expect(projectSplitClassName(true, false)).toBe('split split-focus');
    expect(projectSplitClassName(false, true)).toBe('split split-chat-focus');
    expect(projectSplitStyle(false, 460, 'minmax(400px, 1fr)', true)).toBeUndefined();
    expect(projectSplitStyle(true, 460, 'minmax(400px, 1fr)', false)).toBeUndefined();
  });

  it('detects outer window shrink edge and expands the pushed-from side (Gesture A)', () => {
    // Dragging right edge leftward: screenX stays fixed, width decreases -> 'right' -> keeps workspace.
    expect(
      detectWindowShrinkEdge({ screenX: 100, width: 900 }, { screenX: 100, width: 860 }),
    ).toBe('right');
    // Dragging left edge rightward: screenX increases by deltaWidth -> 'left' -> keeps chat.
    expect(
      detectWindowShrinkEdge({ screenX: 100, width: 900 }, { screenX: 140, width: 860 }),
    ).toBe('left');
    // Widening or pure window move is ambiguous -> 'unknown'.
    expect(
      detectWindowShrinkEdge({ screenX: 100, width: 900 }, { screenX: 140, width: 900 }),
    ).toBe('unknown');
    expect(
      detectWindowShrinkEdge({ screenX: 100, width: 860 }, { screenX: 100, width: 900 }),
    ).toBe('unknown');

    const draggedLeftRightward = reconcileResponsiveSplitState(
      INITIAL_RESPONSIVE_SPLIT_STATE,
      740,
      {
        hasWorkspaceContent: true,
        lastActivePane: 'workspace',
        composerActiveGuard: false,
        resizeEdge: 'left',
      },
    );
    expect(effectiveSplitViewMode(draggedLeftRightward)).toBe('chat-only');

    const draggedRightLeftward = reconcileResponsiveSplitState(
      INITIAL_RESPONSIVE_SPLIT_STATE,
      740,
      {
        hasWorkspaceContent: false,
        lastActivePane: 'chat',
        composerActiveGuard: true,
        resizeEdge: 'right',
      },
    );
    expect(effectiveSplitViewMode(draggedRightLeftward)).toBe('workspace-only');
  });

  it('computes continuous divider snap tension and commits past overshoot (Gesture B)', () => {
    expect(resolveDividerSnapFeedback(MIN_CHAT_PANEL_WIDTH, 720)).toEqual({
      previewTarget: null,
      commitTarget: null,
      progress: 0,
    });
    const halfChat = resolveDividerSnapFeedback(
      MIN_CHAT_PANEL_WIDTH - DIVIDER_SNAP_COLLAPSE_OVERSHOOT / 2,
      720,
    );
    expect(halfChat.previewTarget).toBe('chat');
    expect(halfChat.commitTarget).toBeNull();
    expect(halfChat.progress).toBeCloseTo(0.5, 2);

    expect(
      resolveDividerSnapCollapseTarget(MIN_CHAT_PANEL_WIDTH - DIVIDER_SNAP_COLLAPSE_OVERSHOOT, 720),
    ).toBe('chat');

    const halfWorkspace = resolveDividerSnapFeedback(
      720 + DIVIDER_SNAP_COLLAPSE_OVERSHOOT / 2,
      720,
    );
    expect(halfWorkspace.previewTarget).toBe('workspace');
    expect(halfWorkspace.commitTarget).toBeNull();
    expect(halfWorkspace.progress).toBeCloseTo(0.5, 2);

    expect(resolveDividerSnapCollapseTarget(720 + DIVIDER_SNAP_COLLAPSE_OVERSHOOT, 720)).toBe('workspace');
  });
});
