import { Textarea } from '@open-design/components';
import { Badge } from 'open-design-ui/badge';
import { Button } from 'open-design-ui/button';
import { RiChat3Line } from 'open-design-ui/icons';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import type { CloudCommentController } from './useCloudComments';
import { cloudLabels } from '../collab/cloud-labels';
import { getCloudVisualEditCopy } from '../components/cloud/visual-edit-copy';
import styles from '../collab/CloudActions.module.css';

export interface CloudCommentsProps extends CloudCommentController {
  /**
   * When provided by the cloud workspace host, clicking the Comments trigger
   * opens the container-scoped right comment stream panel instead of a modal dialog.
   */
  onOpenStream?: () => void;
  streamOpen?: boolean;
}

// Cloud comments belong to the project, independently of any local chat thread.
// The server signs authorship and decides management rights for each row.
// Rendered inside the application container (never portaled to document.body)
// to stay compliant with micro-frontend shell mounting constraints.
export function CloudComments(props: CloudCommentsProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const openCount = props.comments?.filter(row => row.status !== 'resolved').length ?? 0;

  if (props.onOpenStream) {
    return (
      <>
        <Button size="xs" variant="ghost" icon={<RiChat3Line />}
          title={t('chat.tabComments')} aria-label={t('chat.tabComments')}
          aria-pressed={Boolean(props.streamOpen)} onClick={props.onOpenStream}>
          {openCount > 0 && <Badge size="sm" count={openCount} />}
        </Button>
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

function CommentsDialog({ comments, pending, error, refresh, mutate, canComment, close }: CloudCommentController & { close: () => void }) {
  const { locale, t } = useI18n();
  const [, , resolve, resolved] = cloudLabels[locale];
  const pendingReviewLabel = getCloudVisualEditCopy(locale).pendingReview;
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<string>();
  const [draft, setDraft] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const selected = comments?.find(row => row.commentId === editing);
  const writable = editing === undefined ? canComment : selected?.canManage === true;

  // Recover cleanly if the comment being edited was deleted or lost permissions during refresh.
  useEffect(() => {
    if (editing !== undefined && (!selected || selected.canManage !== true)) {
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
    <dialog ref={dialog} className={styles.dialog} aria-label={t('chat.tabComments')} onClose={close}>
      <h2>{t('chat.tabComments')}</h2>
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
              <Button type="button" variant="ghost" size="xs"
                disabled={pending || !!draft}
                onClick={() => {
                  setEditing(row.commentId);
                  setDraft(row.body);
                }}
              >
                {t('common.edit')}
              </Button>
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
      <Button type="button" variant="ghost" size="xs" onClick={close}>{t('common.close')}</Button>
    </dialog>
  );
}
