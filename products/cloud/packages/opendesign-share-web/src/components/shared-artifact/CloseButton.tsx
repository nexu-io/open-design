import type * as React from "react";
import { Button } from "open-design-ui/button";
import RiCloseLine from "open-design-ui/icons/close-line";
import styles from "./CloseButton.module.css";

/**
 * Inline style plus the two CSS custom properties this component sets.
 * `CSSProperties` has no slot for custom properties, so this is the one
 * narrow, documented cast rather than a blanket `any`.
 */
type CloseButtonStyle = React.CSSProperties &
  Partial<Record<"--close-outline-color" | "--close-outline-offset", string>>;

/**
 * Single owning component for the viewer's dismiss control (V3), backed by
 * `open-design-ui/button` (`variant="plain"`) and `RiCloseLine` from
 * `open-design-ui/icons`. Positioning stays owned by each caller's CSS module.
 */
export interface CloseButtonProps {
  onClick: () => void;
  ariaLabel: string;
  /** Omit for a non-square button that sizes to its glyph. */
  width?: number;
  height?: number;
  radius?: "circle" | "none";
  color?: string;
  /** Omit to keep the default 14px close glyph size. */
  fontSize?: number;
  focusOutlineColor?: string;
  focusOutlineOffset?: string;
  className?: string;
}

export function CloseButton({
  onClick,
  ariaLabel,
  width,
  height,
  radius = "circle",
  color,
  fontSize,
  focusOutlineColor,
  focusOutlineOffset,
  className,
}: CloseButtonProps) {
  return (
    <Button
      type="button"
      variant="plain"
      className={className ? `${styles.close} ${className}` : styles.close}
      style={
        {
          width: width !== undefined ? `${width}px` : undefined,
          height: height !== undefined ? `${height}px` : undefined,
          borderRadius: radius === "circle" ? "50%" : undefined,
          color,
          fontSize: fontSize !== undefined ? `${fontSize}px` : undefined,
          "--close-outline-color": focusOutlineColor,
          "--close-outline-offset": focusOutlineOffset,
        } as CloseButtonStyle
      }
      onClick={onClick}
      aria-label={ariaLabel}
    >
      <RiCloseLine size={fontSize ?? 14} aria-hidden="true" />
    </Button>
  );
}
