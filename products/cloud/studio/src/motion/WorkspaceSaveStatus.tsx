import { useCallback, useSyncExternalStore } from 'react';
import { RiCheckboxCircleLine, RiErrorWarningLine, RiLoader4Line } from 'open-design-ui/icons';
import { useI18n } from '../i18n/I18n';
import { Tooltip } from '../components/ui/Tooltip';
import { getStudioSaveSnapshot, subscribeStudioSaves } from '../utils/studioSaveState';
import { useWorkspaceChrome } from './WorkspaceFrame';

export function WorkspaceSaveStatus() {
  const { t, locale } = useI18n();
  const { workspace, saveState } = useWorkspaceChrome();
  const projectId = workspace.status?.projectId ?? null;
  const read = useCallback(() => getStudioSaveSnapshot(projectId), [projectId]);
  const snapshot = useSyncExternalStore(subscribeStudioSaves, read, read);
  const disconnected = Boolean(workspace.error && workspace.errorSource === 'connection');
  const failed = snapshot.failed || saveState === t('Needs attention');
  const saving = snapshot.pending > 0 || saveState === t('Saving…');
  const state = failed || disconnected ? 'error' : saving ? 'saving' : saveState ? 'busy' : 'saved';
  const time = state === 'saved' && snapshot.savedAt
    ? new Date(snapshot.savedAt).toLocaleTimeString(locale, { hour12: false })
    : '';
  const label = failed ? t('Not saved') : disconnected ? t('Connection lost.') : saving ? t('Saving…') : saveState || t('Auto save');
  const tooltip = failed ? t('Changes could not be saved. Resolve the error before continuing.')
    : disconnected ? t('Reconnecting…')
    : state === 'saved' ? time || t('Auto save on') : label;
  return <Tooltip label={tooltip} side="bottom" wrap={failed}>
    <span className="motion-autosave-status" role="status" aria-label={time ? t('Auto saved: {time}', { time }) : label}
      aria-live="polite" aria-atomic="true" data-state={state}>
      {failed || disconnected ? <RiErrorWarningLine size={14} /> : saving ? <RiLoader4Line size={14} /> : <RiCheckboxCircleLine size={14} />}
      <span>{label}</span>
    </span>
  </Tooltip>;
}
