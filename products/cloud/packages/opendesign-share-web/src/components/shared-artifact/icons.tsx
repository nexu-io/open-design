import RiArrowUpLine from 'open-design-ui/icons/arrow-up-line';
import RiCursorLine from 'open-design-ui/icons/cursor-line';
import RiLayoutRightLine from 'open-design-ui/icons/layout-right-line';
import RiLinkUnlinkM from 'open-design-ui/icons/link-unlink-m';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiMessage3Line from 'open-design-ui/icons/message-3-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiShareForwardLine from 'open-design-ui/icons/share-forward-line';

/**
 * Shared icon set for the public shared-artifact viewer chrome (dock, sidebar
 * header, share modal, composer, and status screens), backed by open-design-ui/icons.
 */
type IconProps = { className?: string };

/** Outline cursor/arrow used for the dock's browse mode segment. */
export function BrowseIcon({ className }: IconProps) {
  return <RiCursorLine aria-hidden="true" className={className} />;
}

/**
 * Comment-bubble icon reused across the dock's comment segment and comments
 * rail header title.
 */
export function CommentIcon({ className }: IconProps) {
  return <RiMessage3Line aria-hidden="true" className={className} />;
}

/** Forward-arrow used for the rail header and game bar share controls. */
export function ShareIcon({ className }: IconProps) {
  return <RiShareForwardLine aria-hidden="true" className={className} />;
}

/**
 * Panel-divider icon used for the collapse/expand sidebar control.
 * Pressed/expanded state is conveyed through `aria-expanded`.
 */
export function PanelToggleIcon({ className }: IconProps) {
  return <RiLayoutRightLine aria-hidden="true" className={className} />;
}

/** Up-arrow used by the comment composer's idle send button. */
export function SendArrowIcon({ className }: IconProps) {
  return <RiArrowUpLine aria-hidden="true" className={className} />;
}

/** Open-arc spinner glyph used by the comment composer's sending state. */
export function SendingArcIcon({ className }: IconProps) {
  return <RiLoader4Line aria-hidden="true" className={className} />;
}

/** Broken-link glyph for the status screen's E1/E3 (stopped/invalid) states. */
export function BrokenLinkIcon({ className }: IconProps) {
  return <RiLinkUnlinkM aria-hidden="true" className={className} />;
}

/** Retry glyph for the status screen's E2 (unavailable) state. */
export function StatusRefreshIcon({ className }: IconProps) {
  return <RiRefreshLine aria-hidden="true" className={className} />;
}
