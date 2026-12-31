import { Textarea } from '../shims/components';
import { Badge } from 'open-design-ui/badge';
import { Button } from 'open-design-ui/button';
import { RiMessage3Line } from 'open-design-ui/icons';
import { Modal } from 'open-design-ui/modal';
import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { canEditComment, type CloudCommentController } from './useCloudComments';
import { getCloudCommentStreamCopy } from './cloud-comments-copy';
import { cloudLabels } from '../collab/cloud-labels';
import { getCloudVisualEditCopy } from '../components/cloud/visual-edit-copy';
import { CloudToolbarButton } from '../components/cloud/CloudToolbarButton';
import styles from '../collab/CloudActions.module.css';

export interface CloudCommentsProps extends CloudCommentController {
  /**
   * When provided by the cloud workspace host, clicking the Comments trigger
   * opens the container-scoped right comment stream panel instead of a modal dialog.
   */
  onOpenStream?: () => void;
  streamOpen?: boolean;
  viewerMemberId?: string;
}

// Cloud comments belong to the project, independently of any local chat thread.
// The server signs authorship and decides management rights for each row.
// Rendered inside the application container (never portaled to document.body)
// to stay compliant with micro-frontend shell mounting constraints.
export function CloudComments(props: CloudCommentsProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { workspaceId, projectId, viewerMemberId } = props;
  const readKey = workspaceId && projectId && viewerMemberId
    ? `opendesign:comments:seen:${JSON.stringify([workspaceId, projectId, viewerMemberId])}`
    : undefined;

  if (props.onOpenStream) {
    return (
      <>
        <CommentTrigger key={readKey} readKey={readKey} comments={props.comments}
          viewerMemberId={viewerMemberId} streamOpen={props.streamOpen} onOpenStream={props.onOpenStream} />
        {!props.streamOpen && props.error && <span className={styles.error} role="alert">{props.error}</span>}
      </>
    );
  }

  return (
    <>
      <Button type="button" variant="ghost" size="xs" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {t('chat.tabComments')}
      </Button>
      {!open && props.error && <span className={styles.error} role="alert">{props.error}</span>}
      {open && <CommentsDialog {...props} close={() => setOpen(false)} />}
    </>
  );
}

// Only store IDs, scoped to this browser, workspace, member and project.
// A missing record means the first successful list is the baseline, including an empty list.
function readSeen(key?: string): Set<string> | null {
  if (!key) return null;
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return Array.isArray(ids) && ids.every(id => typeof id === 'string') ? new Set(ids) : null;
  } catch {
    return null;
  }
}

function CommentTrigger({ readKey, comments, viewerMemberId, streamOpen, onOpenStream }:
  Pick<CloudCommentsProps, 'comments' | 'viewerMemberId' | 'streamOpen' | 'onOpenStream'> & { readKey?: string }) {
  const { t, locale } = useI18n();
  const [seen, setSeen] = useState(() => readSeen(readKey));
  const [visible, setVisible] = useState(() => typeof document !== 'undefined' && document.visibilityState !== 'hidden');
  const reading = streamOpen && visible;

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState !== 'hidden');
    const onStorage = (event: StorageEvent) => {
      if (event.key === readKey) setSeen(readSeen(readKey));
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('storage', onStorage);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('storage', onStorage);
    };
  }, [readKey]);

  useEffect(() => {
    if (!readKey || !comments || (seen && !reading)) return;
    const ids = comments.filter(row => row.authorMemberId !== viewerMemberId).map(row => row.commentId);
    if (seen && ids.every(id => seen.has(id))) return;
    // A second tab can have an older list. Never roll back its peer's read progress.
    const next = new Set([...(seen ?? []), ...ids]);
    setSeen(next);
    try {
      localStorage.setItem(readKey, JSON.stringify([...next]));
    } catch {
      // Keep the in-memory read state when browser storage is unavailable.
    }
  }, [comments, readKey, reading, seen, viewerMemberId]);

  const unread = !seen || reading ? 0 : comments?.filter(row =>
    row.authorMemberId !== viewerMemberId && !seen.has(row.commentId),
  ).length ?? 0;
  return (
    <CloudToolbarButton label={t('chat.tabComments')} aria-pressed={Boolean(streamOpen)} onClick={onOpenStream}
      aria-description={unread ? getCloudCommentStreamCopy(locale).unread(unread) : undefined}
      icon={
        <Badge size="sm" variant="danger" count={unread} badgeClassName={styles.unreadBadge}>
          <RiMessage3Line />
        </Badge>
      } />
  );
}

function CommentsDialog({ comments, pending, error, refresh, mutate, canComment, close }: CloudCommentController & { close: () => void }) {
  const { locale, t } = useI18n();
  const [, , resolve, resolved] = cloudLabels[locale];
  const pendingReviewLabel = getCloudVisualEditCopy(locale).pendingReview;
  const [editing, setEditing] = useState<string>();
  const [draft, setDraft] = useState('');
  const selected = comments?.find(row => row.commentId === editing);
  const writable = editing === undefined ? canComment : canEditComment(selected);

  // Recover cleanly if the comment being edited was deleted or lost permissions during refresh.
  useEffect(() => {
    if (editing !== undefined && !canEditComment(selected)) {
      setEditing(undefined);
      setDraft('');
    }
  }, [editing, selected]);

  async function save() {
    if (writable && await mutate(editing, 'save', draft)) {
      setEditing(undefined);
      setDraft('');
    }
  }

  return (
    <Modal
      open
      size="md"
      className={`od-cloud-modal ${styles.dialog}`}
      title={t('chat.tabComments')}
      labels={{ close: t('common.close') }}
      onOpenChange={next => {
        if (!next) close();
      }}
      footer={
        <Button type="button" variant="ghost" size="xs" onClick={close}>{t('common.close')}</Button>
      }
    >
      {!comments && (error
        ? <Button size="xs" variant="secondary" type="button" onClick={() => refresh()}>{t('preview.retry')}</Button>
        : t('common.loading'))}
      {comments?.length === 0 && <p>{t('chat.comments.emptySaved')}</p>}
      {comments?.map(row => (
        <article key={row.commentId}>
          <strong dir="auto">{row.authorDisplayName}</strong>
          {row.filePath && <small> · <bdi>{row.filePath}</bdi></small>}
          {row.status === 'pending_review' && <span> · {pendingReviewLabel}</span>}
          {row.status === 'resolved' && <span> · {resolved}</span>}
          <p dir="auto">{row.body}</p>
          {row.canManage === true && !editing && (
            <>
              {canEditComment(row) && (
                <Button type="button" variant="ghost" size="xs"
                  disabled={pending || !!draft}
                  onClick={() => {
                    setEditing(row.commentId);
                    setDraft(row.body);
                  }}
                >
                  {t('common.edit')}
                </Button>
              )}
              {row.status !== 'resolved' && (
                <Button type="button" variant="ghost" size="xs"
                  disabled={pending}
                  onClick={() => mutate(row.commentId, 'resolve')}
                >
                  {resolve}
                </Button>
              )}
              <Button type="button" variant="ghost" size="xs"
                disabled={pending}
                onClick={() => mutate(row.commentId, 'delete')}
              >
                {t('common.delete')}
              </Button>
            </>
          )}
        </article>
      ))}
      {comments && writable && (
        <form
          onSubmit={event => {
            event.preventDefault();
            void save();
          }}
        >
          <Textarea
            aria-label={t('chat.tabComments')}
            dir="auto"
            disabled={pending}
            value={draft}
            onChange={event => setDraft(event.target.value)}
          />
          <Button type="submit" size="xs" variant="primary" disabled={pending || !draft.trim()}>{t('common.save')}</Button>
          {editing && (
            <Button type="button" variant="ghost" size="xs"
              disabled={pending}
              onClick={() => {
                setEditing(undefined);
                setDraft('');
              }}
            >
              {t('common.cancel')}
            </Button>
          )}
        </form>
      )}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </Modal>
  );
}
