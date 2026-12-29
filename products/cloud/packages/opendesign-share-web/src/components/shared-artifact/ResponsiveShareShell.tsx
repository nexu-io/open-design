import { useShareDesktop } from "@/lib/use-share-desktop";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import styles from "./ResponsiveShareShell.module.css";

/**
 * Viewer desktop rail and mobile overlay layout, not an artifact loader or security boundary.
 * The owner supplies artifact content; share interaction UI belongs in
 * desktopControls or desktopOverlay, never in children.
 * Keep this shell and its content unkeyed by viewport to preserve the artifact.
 */
export function ResponsiveShareShell({
  children,
  desktopControls,
  desktopOverlay,
  sidebarOpen = true,
  desktopFloatingControls,
  artifactLocked = false,
  desktopDock,
  desktopFloatingCard,
  canvasUpdate,
  previewOverlay,
  mobileControls,
  canvasFooter,
}: {
  children: ReactNode;
  desktopControls?: ReactNode;
  desktopOverlay?: ReactNode;
  sidebarOpen?: boolean;
  desktopFloatingControls?: ReactNode;
  /** Blocks artifact gestures while leaving the input and comments rail usable. */
  artifactLocked?: boolean;
  /** Viewer V1 mode dock; canvas-anchored so it survives the rail collapsing. */
  desktopDock?: ReactNode;
  /** Board C3/C7 floating composer/detail card; canvas-anchored like the dock. */
  desktopFloatingCard?: ReactNode;
  /** Refresh notice belongs to the visible canvas on desktop and mobile. */
  canvasUpdate?: ReactNode;
  previewOverlay?: ReactNode;
  mobileControls?: ReactNode;
  /** Presentation bar shown on desktop and mobile, e.g. OpenMotion game Remix. */
  canvasFooter?: ReactNode;
}) {
  const desktop = useShareDesktop();
  const shield = useRef<HTMLDivElement>(null);
  const locked = desktop && artifactLocked;
  useLayoutEffect(() => {
    const node = shield.current;
    if (!locked || !node) return;
    const block = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    // React wheel listeners are passive; intercept locally before the opaque frame.
    const events = ["wheel", "touchmove", "pointerdown", "mousedown", "click"];
    for (const type of events)
      node.addEventListener(type, block, { capture: true, passive: false });
    return () => {
      for (const type of events) node.removeEventListener(type, block, true);
    };
  }, [locked]);

  return (
    <div className={styles.shell} data-sidebar-open={sidebarOpen}>
      <div className={styles.canvas}>
        <div className={styles.content} inert={locked}>
          {children}
        </div>
        {locked ? (
          <div
            ref={shield}
            className={styles.inputShield}
            data-share-input-lock=""
            aria-hidden="true"
          />
        ) : null}
        {!desktop ? mobileControls : null}
        {previewOverlay}
        {canvasUpdate}
        {desktop ? desktopFloatingCard : null}
        {desktop ? desktopDock : null}
        {desktop && !sidebarOpen ? desktopFloatingControls : null}
        {canvasFooter}
        {desktopOverlay ? (
          <div className={styles.overlay}>{desktopOverlay}</div>
        ) : null}
      </div>
      {desktop && sidebarOpen ? (
        <div className={styles.rail} data-share-comments-rail="">
          {desktopControls}
        </div>
      ) : null}
    </div>
  );
}
