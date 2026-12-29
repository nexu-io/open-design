import type { AppState } from '@/store/useAppStore';
import { isShortcutOverlayVisible, shortcutModalSelector, shortcutPopoverSelector } from '../../utils/projectShortcuts.ts';

const popovers = shortcutPopoverSelector + ', .otv-dock-expanded-backdrop';
const controls = [
  'button', 'a[href]', 'input', 'select', 'textarea', 'video', 'audio',
  '[role="button"]', '[role="menuitem"]', '[role="option"]', '[role="textbox"]',
  '[role="combobox"]', '[role="slider"]', '[role="tab"]', shortcutModalSelector, popovers,
].join(', ');

function isCanvasControl(target: EventTarget | null, root: HTMLElement) {
  if (!(target instanceof Element) || !root.contains(target)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return root.contains(target.closest(controls));
}

// React Flow listens on document, including key presses outside the canvas and in portals.
export function canDeleteCanvasSelection(
  stage: HTMLElement | null,
  state: Pick<AppState, 'modal' | 'confirmation' | 'runReview' | 'filePreview'>,
  productRoot?: HTMLElement | null,
) {
  if (!stage || state.modal || state.confirmation || state.runReview || state.filePreview) return false;
  const doc = stage.ownerDocument;
  const root = productRoot ?? doc.body;
  const active = doc.activeElement;
  if (!active || isCanvasControl(active, root)) return false;
  if (active !== doc.body && active !== doc.documentElement && !stage.contains(active.closest('.react-flow'))) {
    return false;
  }
  // Shell dialogs cover the whole document, but the shell can keep its own menus open.
  return !Array.from(doc.querySelectorAll(shortcutModalSelector)).some(isShortcutOverlayVisible) &&
    !Array.from(root.querySelectorAll(popovers)).some(isShortcutOverlayVisible);
}

export function guardCanvasDeletion(stage: HTMLElement | null, getState: () => AppState, productRoot?: HTMLElement | null) {
  if (!stage) return;
  // React Flow clears box selection on document even if onBeforeDelete vetoes deletion.
  const doc = stage.ownerDocument;
  const root = productRoot ?? doc.body;
  const onKeyDown = (event: KeyboardEvent) => {
    const deleteCode = event.code === 'Delete' || event.code === 'Backspace';
    if (event.key !== 'Delete' && event.key !== 'Backspace' && !deleteCode) return;
    // Virtual keyboards can omit code, and WebKit may only report the legacy IME keyCode.
    const imeDelete = event.isComposing || event.keyCode === 229 ||
      event.key === 'Process' || event.key === 'Unidentified';
    const state = getState();
    if (!state.selectedNodeIds.length && !state.selectedEdgeIds.length &&
        !stage.querySelector('.react-flow__nodesselection-rect')) return;

    const active = doc.activeElement;
    if (active !== doc.body && active !== doc.documentElement && !root.contains(active) &&
        !(event.target instanceof Node && root.contains(event.target))) return;

    if (imeDelete || (event.target !== active && isCanvasControl(event.target, root)) ||
        !canDeleteCanvasSelection(stage, state, root)) {
      event.stopPropagation();
    }
  };
  doc.documentElement.addEventListener('keydown', onKeyDown);
  return () => doc.documentElement.removeEventListener('keydown', onKeyDown);
}
