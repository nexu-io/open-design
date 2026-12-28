/**
 * Single-source-of-truth state transitions for mutually exclusive composer popovers
 * (HomeView & AgentPanel). Guarantees at most one toolbar popover/menu is open at a time,
 * prevents late close callbacks from portaled menus from clobbering newly opened siblings,
 * and separates inline popovers (dismissed on outside container mousedown) from portaled
 * Base UI popovers/menus (which manage their own outside-press dismissal).
 */

export type HomeComposerPopover =
  | 'attach'
  | 'mention'
  | 'slash'
  | 'settings-chip'
  | 'settings-button';

export const HOME_INLINE_COMPOSER_POPOVERS = [
  'mention',
  'slash',
  'settings-chip',
  'settings-button',
] as const satisfies readonly HomeComposerPopover[];

export const HOME_SETTINGS_POPOVERS = [
  'settings-chip',
  'settings-button',
] as const satisfies readonly HomeComposerPopover[];

export type AgentComposerPopover = 'attach' | 'mention' | 'slash' | 'settings';

export const AGENT_INLINE_COMPOSER_POPOVERS = [
  'attach',
  'mention',
  'slash',
] as const satisfies readonly AgentComposerPopover[];

export function toggleComposerPopover<K extends string>(
  current: K | null,
  target: K,
): K | null {
  return current === target ? null : target;
}

export function setComposerPopoverOpen<K extends string>(
  current: K | null,
  target: K,
  open: boolean,
): K | null {
  if (open) return target;
  return current === target ? null : current;
}

export function dismissComposerPopovers<K extends string>(
  current: K | null,
  targets: readonly K[],
): K | null {
  return current !== null && targets.includes(current) ? null : current;
}

export function isAnyComposerPopoverOpen<K extends string>(
  current: K | null,
  targets: readonly K[],
): boolean {
  return current !== null && targets.includes(current);
}
