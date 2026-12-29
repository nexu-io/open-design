import {
  CommentPresentation,
  type CommentPresentationProps,
} from "./CommentPresentation";

import styles from "./CommentList.module.css";

/** Display-only list; selection, counts and transport are owned by the caller. */
export function CommentList({
  comments,
  selectedId,
  onSelect,
}: {
  comments: readonly (CommentPresentationProps & { id: string })[];
  selectedId?: string;
  onSelect?: (id: string) => void;
}) {
  return (
    <div className={styles.list}>
      {comments.map(({ id, ...comment }) => (
        <CommentPresentation
          key={id}
          {...comment}
          selected={id === selectedId}
          onSelect={onSelect ? () => onSelect(id) : undefined}
        />
      ))}
    </div>
  );
}
