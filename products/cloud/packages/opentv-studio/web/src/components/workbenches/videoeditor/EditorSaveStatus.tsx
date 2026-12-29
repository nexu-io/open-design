import { useCallback, useEffect, useState } from 'react';
import { Button } from 'open-design-ui/button';
import Check from 'open-design-ui/icons/check-line';
import Loader from 'open-design-ui/icons/loader-4-line';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { canvasKey, canvasSaveStatus, retryCanvasSave, useAppStore, useCanvasSaveStatus, type AppState } from '@/store/useAppStore';
import { useI18n } from '@/store/useI18n';

export function useEditorSave(projectId: string | null, canvasId: string | undefined, modal: AppState['modal'], close: () => void) {
  const key = canvasKey(projectId ?? '', canvasId ?? '');
  const status = useCanvasSaveStatus(key);
  const [closing, setClosing] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const retry = useCallback(() => { void retryCanvasSave(key); }, [key]);
  const requestClose = useCallback(() => {
    setClosing(true);
    if (canvasSaveStatus(useAppStore.getState(), key) === 'error') setRecovery(true);
    else retry();
  }, [key, retry]);
  useEffect(() => {
    if (!closing || useAppStore.getState().modal !== modal) return;
    const current = canvasSaveStatus(useAppStore.getState(), key);
    if (current === 'synced') close();
    else if (current === 'error') setRecovery(true);
  }, [closing, close, key, modal, status]);
  function resume() {
    setClosing(false);
    setRecovery(false);
  }
  return { status, retry, requestClose, showRecovery: recovery && closing, resume };
}

export function EditorSaveStatus({ save }: { save: ReturnType<typeof useEditorSave> }) {
  const { editorSave: t, app } = useI18n();
  const saving = save.status === 'syncing';
  return <>
    {save.status === 'error' ? (
      <Button data-testid="editor-save-retry" size="xs" variant="secondary" onClick={save.retry}>{t.retryStatus}</Button>
    ) : (
      <span role="status" className="otv-ve-save-pill" data-saving={saving}>
        {saving ? <Loader size={12} className="otv-spin" aria-hidden="true" /> : <Check size={12} aria-hidden="true" />}
        {saving ? t.saving : t.saved}
      </span>
    )}
    <ConfirmDialog open={save.showRecovery} title={t.failed} description={t.description}
      confirmLabel={t.retry} cancelLabel={t.resume} closeLabel={app.close} confirmVariant="primary"
      loading={saving} loadingLabel={t.saving} onConfirm={save.retry} onCancel={save.resume}
      testId="editor-save-recovery" />
  </>;
}
