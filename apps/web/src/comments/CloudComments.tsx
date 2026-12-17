import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n';
import type { CloudCommentController } from './useCloudComments';
import { cloudLabels } from '../collab/cloud-labels';
import { getCloudVisualEditCopy } from '../components/cloud/visual-edit-copy';
import styles from '../collab/CloudActions.module.css';

// Cloud comments belong to the project, independently of any local chat thread.
// The server signs authorship and decides management rights for each row.
export function CloudComments(props: CloudCommentController) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={styles.action} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {t('chat.tabComments')}
    </button>
    {!open && props.error && <span className={styles.error} role="alert">{props.error}</span>}
    {open && createPortal(<CommentsDialog {...props} close={() => setOpen(false)} />, document.body)}
  </>;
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

  async function save() {
    if (writable && await mutate(editing, 'save', draft)) {
      setEditing(undefined);
      setDraft('');
    }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-label={t('chat.tabComments')} onClose={close}>
    <h2>{t('chat.tabComments')}</h2>
    {!comments && (error
      ? <button type="button" onClick={() => refresh()}>{t('preview.retry')}</button>
      : t('common.loading'))}
    {comments?.length === 0 && <p>{t('chat.comments.emptySaved')}</p>}
    {comments?.map(row => <article key={row.commentId}>
      <strong dir="auto">{row.authorDisplayName}</strong>
      {row.filePath && <small> · <bdi>{row.filePath}</bdi></small>}
      {row.status === 'pending_review' && <span> · {pendingReviewLabel}</span>}
      {row.status === 'resolved' && <span> · {resolved}</span>}
      <p dir="auto">{row.body}</p>
      {row.canManage === true && !editing && <>
        <button type="button" className={styles.action} disabled={pending || !!draft} onClick={() => {
          setEditing(row.commentId);
          setDraft(row.body);
        }}>{t('common.edit')}</button>
        {row.status !== 'resolved' && <button type="button" className={styles.action} disabled={pending}
          onClick={() => mutate(row.commentId, 'resolve')}>{resolve}</button>}
        <button type="button" className={styles.action} disabled={pending}
          onClick={() => mutate(row.commentId, 'delete')}>{t('common.delete')}</button>
      </>}
    </article>)}
    {comments && writable && <form onSubmit={event => {
      event.preventDefault();
      void save();
    }}>
      <textarea aria-label={t('chat.tabComments')} dir="auto" disabled={pending} value={draft}
        onChange={event => setDraft(event.target.value)} />
      <button className={styles.action} disabled={pending || !draft.trim()}>{t('common.save')}</button>
      {editing && <button type="button" className={styles.action} disabled={pending} onClick={() => {
        setEditing(undefined);
        setDraft('');
      }}>{t('common.cancel')}</button>}
    </form>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <button type="button" className={styles.action} onClick={close}>{t('common.close')}</button>
  </dialog>;
}
