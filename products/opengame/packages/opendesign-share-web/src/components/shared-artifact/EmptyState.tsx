import type * as React from "react";
import styles from "./EmptyState.module.css";

export interface EmptyStateProps {
  as?: "div" | "output";
  variant: "comments" | "failed";
  icon?: React.ReactNode;
  title: React.ReactNode;
  description: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

/**
 * Single owning component for the comments rail's two empty/failure blocks
 * (V3 "no comments yet" and U4 "comments failed to load"). Both previously
 * shared one base class whose own `margin: 200px auto 0` was dead — every
 * caller overrode it — so this component never declares a margin itself;
 * each variant below supplies its own.
 */
export function EmptyState({
  as = "div",
  variant,
  icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  const Tag = as;
  const classes = [styles.root, styles[variant], className]
    .filter(Boolean)
    .join(" ");
  return (
    <Tag className={classes}>
      {icon}
      <b>{title}</b>
      <span>{description}</span>
      {action}
    </Tag>
  );
}
