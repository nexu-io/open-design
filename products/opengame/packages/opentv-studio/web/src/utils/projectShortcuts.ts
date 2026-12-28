type ShortcutKey = Pick<KeyboardEvent,
  'key' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'repeat' | 'isComposing' | 'defaultPrevented'
>;

export const shortcutModalSelector = [
  'dialog[open]', '[aria-modal="true"]', '[role="dialog"]', '[role="alertdialog"]',
].join(', ');

export const shortcutPopoverSelector = [
  '[role="menu"]', '[role="listbox"]', '.otv-od-positioner', '.otv-picker-popover', '.otv-dock-popover',
  '.otv-mention-popover', '.otv-spawn-picker',
].join(', ');

const shortcutOverlaySelector = [shortcutModalSelector, shortcutPopoverSelector].join(', ');

export function isShortcutOverlayVisible(el: Pick<Element, 'checkVisibility'>) {
  const visible = el.checkVisibility?.({ visibilityProperty: true });
  if (visible !== undefined) return visible;
  if (typeof Element === 'undefined' || !(el instanceof Element)) return true;
  const style = getComputedStyle(el);
  if (style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  // display is not inherited, so an ancestor can hide an otherwise visible overlay.
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (getComputedStyle(node).display === 'none') return false;
  }
  return true;
}

export function projectShortcut(
  event: ShortcutKey,
  target: Pick<HTMLElement, 'tagName' | 'isContentEditable'> | null,
  state: { modal: unknown; filePreview: unknown },
  root: { querySelectorAll(selector: string): ArrayLike<Pick<Element, 'checkVisibility'>> },
): 'new-project' | 'link-folder' | null {
  if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey ||
      event.defaultPrevented || event.repeat || event.isComposing || state.modal || state.filePreview) return null;
  if (target?.isContentEditable || (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return null;
  const key = event.key.toLowerCase();
  if (key !== 'n' && key !== 'o') return null;
  // Some popovers stay mounted while hidden.
  const overlays = Array.from(root.querySelectorAll(shortcutOverlaySelector));
  if (overlays.some(isShortcutOverlayVisible)) return null;
  return key === 'n' ? 'new-project' : 'link-folder';
}
