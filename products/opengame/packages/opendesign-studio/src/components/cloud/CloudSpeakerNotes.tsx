import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../../i18n';
import { extractSpeakerNotesFromHtml, upsertSpeakerNotesInHtml } from '../../runtime/speaker-notes';
import styles from './CloudEditor.module.css';

export type DirtySpeakerNotesMap = Record<number, string>;

export interface CloudNotesState {
  slideIndex: number;
  dirtyDrafts: DirtySpeakerNotesMap;
  onDirtyDraftsChange: (update: (prev: DirtySpeakerNotesMap) => DirtySpeakerNotesMap) => void;
}

interface Props extends CloudNotesState {
  html: string;
  slideCount: number;
  readOnly: boolean;
  onSave: (html: string) => Promise<boolean>;
}

export function CloudSpeakerNotes({
  html, slideCount, slideIndex, dirtyDrafts, onDirtyDraftsChange, readOnly, onSave,
}: Props) {
  const { t } = useI18n();
  const notes = useMemo(() => extractSpeakerNotesFromHtml(html, slideCount), [html, slideCount]);
  const [editing, setEditing] = useState<number | null>(null);
  const [status, setStatus] = useState<'saved' | 'error' | null>(null);
  // Keep the edit associated with the original page if the deck advances automatically.
  const index = editing ?? slideIndex;
  const saved = notes[index] ?? '';
  const value = dirtyDrafts[index] ?? saved;
  const label = t('fileViewer.speakerNotes');

  useEffect(() => {
    if (status !== 'saved') return;
    const timer = window.setTimeout(() => setStatus(null), 4200);
    return () => window.clearTimeout(timer);
  }, [status]);

  function startEditing() {
    if (readOnly) return;
    setStatus(null);
    setEditing(slideIndex);
  }

  async function finishEditing() {
    setEditing(null);
    if (readOnly || !Object.keys(dirtyDrafts).length) return;
    const next = [...notes];
    for (const [page, draft] of Object.entries(dirtyDrafts)) next[Number(page)] = draft;
    if (!await onSave(upsertSpeakerNotesInHtml(html, next))) {
      setStatus('error');
      return;
    }
    // A newer draft must survive an older save completing.
    onDirtyDraftsChange(prev => {
      const remaining = { ...prev };
      for (const [page, draft] of Object.entries(dirtyDrafts)) {
        if (remaining[Number(page)] === draft) delete remaining[Number(page)];
      }
      return remaining;
    });
    setStatus('saved');
  }

  return (
    <section className={styles.speakerNotes} aria-label={label} data-testid="cloud-speaker-notes-panel">
      <div className={styles.notesHeader}>
        <strong>{label}</strong>
        <span>{t('fileViewer.speakerNotesSlide', { current: index + 1, total: slideCount })}</span>
        {status === 'saved' && <span role="status">{t('fileViewer.speakerNotesSaved')}</span>}
        {status === 'error' && <span role="alert">{t('fileViewer.speakerNotesSaveFailed')}</span>}
      </div>
      {editing !== null && !readOnly ? (
        <textarea
          autoFocus
          className={styles.notesText}
          aria-label={label}
          rows={4}
          value={value}
          placeholder={t('fileViewer.speakerNotesPlaceholder')}
          onChange={event => {
            const draft = event.currentTarget.value;
            onDirtyDraftsChange(prev => {
              const next = { ...prev, [index]: draft };
              if (draft === saved) delete next[index];
              return next;
            });
          }}
          onBlur={() => void finishEditing()}
        />
      ) : (
        <div
          key={index}
          className={styles.notesText}
          role="textbox"
          aria-label={label}
          aria-readonly="true"
          tabIndex={0}
          onClick={startEditing}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              startEditing();
            }
          }}
        >
          {value.trim() ? value : <span>{t('fileViewer.speakerNotesEmpty')}</span>}
        </div>
      )}
    </section>
  );
}
