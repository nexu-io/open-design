import { Button } from "@/components/ui/button";
import type * as React from "react";
import styles from "./RailNotice.module.css";

export interface RailNoticeAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** Test/automation hooks on the action button itself. */
  dataAttributes?: Record<`data-${string}`, string>;
}

export interface RailNoticeProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "role" | "className"> {
  text: string;
  action?: RailNoticeAction;
  /** A quieter second choice (e.g. dismiss), rendered as a text link. */
  secondaryAction?: RailNoticeAction;
  tone?: "default" | "alert";
  className?: string;
}

/**
 * vela-2: single owning component for the comments rail's transient text +
 * optional action notices (generation-advanced, viewer-unavailable,
 * session-changed / sign-in-required, continuation-failed, retry). Before
 * this, those four were bare `<p>`/`<output>` + unstyled `<button>`, and two
 * of them borrowed the security banner's `.notice` class (a real defect,
 * not a design choice) — see `shared-artifact.module.css`'s `.notice`.
 * Style intentionally follows the existing comment-load-failure block
 * (`.empty`/`.emptyFailed` in `shared-artifact.module.css`): compact text
 * plus a dark-pill action, not the security banner's plain strip.
 */
export function RailNotice({
  text,
  action,
  secondaryAction,
  tone = "default",
  className,
  ...rest
}: RailNoticeProps) {
  return (
    <div
      {...rest}
      className={className ? `${styles.notice} ${className}` : styles.notice}
      data-tone={tone === "alert" ? "alert" : undefined}
      // The pre-refactor "probing" notice was a bare `<output>`, which
      // carries an implicit `status` role; keep that live-region contract
      // for the default tone instead of silently dropping it.
      role={tone === "alert" ? "alert" : "status"}
    >
      <span className={styles.text}>{text}</span>
      {action ? (
        <Button
          {...action.dataAttributes}
          type="button"
          variant="dark-pill"
          className={styles.action}
          disabled={action.disabled}
          onClick={action.onClick}
        >
          {action.label}
        </Button>
      ) : null}
      {secondaryAction ? (
        <Button
          {...secondaryAction.dataAttributes}
          type="button"
          variant="text-link"
          className={styles.secondaryAction}
          disabled={secondaryAction.disabled}
          onClick={secondaryAction.onClick}
        >
          {secondaryAction.label}
        </Button>
      ) : null}
    </div>
  );
}
