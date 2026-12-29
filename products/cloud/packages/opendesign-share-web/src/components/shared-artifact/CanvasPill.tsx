import type * as React from "react";
import styles from "./CanvasPill.module.css";

export type CanvasPillProps = React.OutputHTMLAttributes<HTMLOutputElement>;

/**
 * Shared shell for the two canvas-anchored, centered pills (V5's deployment
 * notice and Chain-3's comment-mode select-hint). Both were independent
 * `<output>` implementations that duplicated the same position/z-index/
 * centering/pill-radius declarations; this owns exactly that overlap and
 * nothing else, so each call site's background/shadow/padding/anchor edge
 * stay theirs via `className`.
 */
export function CanvasPill({ className, children, ...rest }: CanvasPillProps) {
  return (
    <output
      className={className ? `${styles.pill} ${className}` : styles.pill}
      {...rest}
    >
      {children}
    </output>
  );
}
