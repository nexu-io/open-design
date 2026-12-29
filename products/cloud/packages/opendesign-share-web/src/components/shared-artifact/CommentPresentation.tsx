import { commentRowAccessibleName } from "@/lib/comment-row-accessibility";
import { Button } from "open-design-ui/button";
import { AuthorAvatar } from "./AuthorAvatar";
import { ClampedText } from "./ClampedText";
import styles from "./CommentPresentation.module.css";
import {
  commentAuthorAvatarColor,
  commentAuthorInitial,
} from "./comment-author-avatar";

/** Local display inputs only; API/DTO adaptation belongs to the route owner. */
export interface CommentPresentationProps {
  name: string;
  /** Avatar color seed carried by the comment; never a directory lookup. */
  seed: string;

  text: string;
  timestamp: string;
  dateTime: string;
  onSelect?: () => void;
  selected?: boolean;
  detail?: boolean;
  locationNotice?: string;
}

export function CommentPresentation({
  name,
  seed,
  text,
  timestamp,
  dateTime,
  onSelect,
  selected = false,
  detail = false,
}: CommentPresentationProps) {
  const swatch = commentAuthorAvatarColor(seed);
  return (
    <article
      className={`${styles.comment} ${detail ? styles.detail : ""}`}
      data-selected={selected ? "" : undefined}
    >
      {onSelect ? (
        <Button
          type="button"
          variant="plain"
          className={styles.rowAction}
          aria-label={commentRowAccessibleName(name, text, timestamp)}
          aria-pressed={selected}
          onClick={onSelect}
        />
      ) : null}
      <header className={styles.header}>
        <AuthorAvatar
          className={styles.avatar}
          initial={commentAuthorInitial(name)}
          bg={swatch.bg}
          fg={swatch.fg}
        />
        <span className={styles.name} title={name}>
          {name}
        </span>
        <time className={styles.timestamp} dateTime={dateTime}>
          {timestamp}
        </time>
      </header>
      <div className={styles.body}>
        <ClampedText text={text} />
      </div>
    </article>
  );
}
