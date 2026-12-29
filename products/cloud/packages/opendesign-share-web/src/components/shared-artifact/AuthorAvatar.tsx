import type * as React from "react";

/**
 * Single owning component for the viewer's author-avatar glyph (V1): a
 * round initial swatch colored by the shared author-key palette. Size and
 * font weight stay per call site via `className` (`CommentPresentation`'s
 * 20px/500 vs. the route's own 24px/600 self avatar — CODE-011 tracks
 * unifying that self-avatar color rule separately; this component does not
 * change it), matching each existing screenshot exactly.
 */
export interface AuthorAvatarProps
  extends Omit<React.HTMLAttributes<HTMLSpanElement>, "style" | "children"> {
  initial: string;
  bg: string;
  fg: string;
}

export function AuthorAvatar({
  initial,
  bg,
  fg,
  "aria-hidden": ariaHidden = true,
  ...props
}: AuthorAvatarProps) {
  return (
    <span
      {...props}
      aria-hidden={ariaHidden}
      style={{ background: bg, color: fg }}
    >
      {initial}
    </span>
  );
}
