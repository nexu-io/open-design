import { Button } from 'open-design-ui/button';
import { RiSparklingLine, RiArrowUpLine } from 'open-design-ui/icons';
import { Textarea } from '@open-design/components';
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cloudProjectAccess } from '../../collab/cloud-project';
import { useI18n } from '../../i18n';
import {
  DesignCloudApiError, type DesignCloudClient, type DesignPilotRun, type DesignProjectSummary,
} from '../../providers/design-cloud-client';
import styles from './CloudPilot.module.css';

const PilotPanel = createContext<ReactNode>(null);
export function CloudPilotSlot() { return useContext(PilotPanel); }

const statuses = {
  queued: 'designs.status.queued', running: 'designs.status.running',
  completed: 'designs.status.succeeded', cancelled: 'designs.status.canceled', failed: 'designs.status.failed',
} as const;

function remember(key: string, id?: string) {
  try {
    if (id) sessionStorage.setItem(key, id);
    else sessionStorage.removeItem(key);
  } catch { /* Storage may be disabled. The current editor can still follow the run. */ }
}

function restore(key: string) {
  try {
    const id = sessionStorage.getItem(key);
    return id && /^[a-f0-9-]{36}$/i.test(id) ? id : null;
  } catch { return null; }
}

type PilotClient = Pick<DesignCloudClient,
  'workspaceId' | 'workspaceMemberId' | 'startPilotRun' | 'getPilotRun' | 'cancelPilotRun'>;
interface Props {
  enabled: boolean;
  client: PilotClient;
  project: Pick<DesignProjectSummary, 'projectId' | 'workspaceId' | 'projectMode' | 'capabilities'>;
  children: ReactNode;
}

// The enclosing ProjectSession is keyed by workspace, member and project. File
// and revision changes remount the document slot, never the request owner.
export function CloudPilotSession({ client, project, enabled, children }: Props) {
  const { projectId, workspaceId } = project;
  const key = enabled && client.workspaceMemberId && workspaceId === client.workspaceId && !cloudProjectAccess(project).viewerOnly
    ? 'od.pilot.v1:' + JSON.stringify([workspaceId, client.workspaceMemberId, projectId]) : null;
  const { t } = useI18n();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [run, setRun] = useState<DesignPilotRun>();
  const [pending, setPending] = useState<'start' | 'cancel'>();
  const [error, setError] = useState<'refresh' | 'denied' | 'failed' | 'quota'>();
  const operation = useRef<AbortController>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const active = run?.state === 'queued' || run?.state === 'running';

  useEffect(() => {
    setDraft('');
    setRun(undefined);
    setError(undefined);
    setPending(undefined);
    const saved = key && restore(key);
    setOpen(Boolean(saved));
    if (saved) {
      setRun({ requestId: saved, state: 'queued' });
      void request('read', saved);
    }
    return () => {
      clearTimeout(timer.current);
      operation.current?.abort();
    };
  }, [key, client]);

  async function request(action: 'start' | 'read' | 'cancel', requestId: string, busyRetries = 0) {
    if (!key) return;
    clearTimeout(timer.current);
    // A cancel supersedes an in-flight poll. Leaving the editor only stops
    // browser work; cancellation on the service requires an explicit action.
    operation.current?.abort();
    const abort = new AbortController();
    operation.current = abort;
    const { signal } = abort;
    setPending(action === 'read' ? undefined : action);
    setError(undefined);
    if (action === 'start') remember(key, requestId);
    try {
      const next = await (action === 'start'
        ? client.startPilotRun(projectId, { requestId, text: draft.trim() }, signal)
        : action === 'cancel' ? client.cancelPilotRun(projectId, requestId, signal)
        : client.getPilotRun(projectId, requestId, signal));
      if (signal.aborted) return;
      setRun(next);
      if (action === 'start') setDraft('');
      if (next.state === 'queued' || next.state === 'running') {
        timer.current = setTimeout(() => void request('read', requestId), 1500);
      } else remember(key);
    } catch (cause) {
      if (signal.aborted) return;
      const status = cause instanceof DesignCloudApiError ? cause.status : 0;
      if (status === 423 && busyRetries < 3) {
        // A busy start might already have dispatched. Read it back. A busy cancellation
        // must keep the same stop intent and id until the server can accept it.
        setRun(previous => previous ?? { requestId, state: 'queued' });
        timer.current = setTimeout(() => void request(action === 'cancel' ? 'cancel' : 'read', requestId, busyRetries + 1), 1500 * 2 ** busyRetries);
      } else if ([401, 402, 403, 404, 410].includes(status) || (action === 'start' && status >= 400 && status < 500)) {
        remember(key);
        setRun(undefined);
        setError(status === 402 ? 'quota' : status === 401 || status === 403 ? 'denied' : 'failed');
      } else {
        // A dropped POST response does not prove failure. Resolve the same id
        // before allowing a second potentially billable operation.
        setRun(previous => previous?.requestId === requestId ? previous : { requestId, state: 'queued' });
        setError('refresh');
      }
    } finally {
      if (!signal.aborted) setPending(undefined);
    }
  }

  const disabled = pending !== undefined || active || error === 'denied';
  const text = draft.trim();
  const canSend = !disabled && !!text && !text.includes('\0');
  const status = pending ? t('common.loading') : run && !error
    ? run.state === 'failed' && run.reason === 'quota_exceeded' ? t('chat.amrBalanceGate.modelFunding') : t(statuses[run.state])
    : null;
  const content = key && <section className={styles.pilot}>
    <div className={styles.row}>
      <Button type="button" variant="ghost" icon={<RiSparklingLine />} size="xs" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        AI · {t('chat.mode.chat.label')}
      </Button>
      <span role="status">{status}</span>
      {active && <Button type="button" variant="secondary" size="xs" disabled={!!pending} onClick={() => void request('cancel', run.requestId)}>
        {t('common.cancel')}
      </Button>}
    </div>
    <div id={panelId} hidden={!open}>
      {run?.text && <div className={styles.reply} dir="auto">{run.text}</div>}
      {error && <div role="alert" className={styles.row}>
        {error === 'denied' ? t('chat.runError.title.readOnlyAccess')
          : error === 'quota' ? t('chat.amrBalanceGate.modelFunding')
          : error === 'refresh' ? t('designs.statusRefreshFailed') : t('designs.status.failed')}
        {error === 'refresh' && run && <Button type="button" variant="secondary" size="xs" onClick={() => void request('read', run.requestId)}>
          {t('preview.retry')}
        </Button>}
      </div>}
      <form className={styles.prompt} onSubmit={event => {
        event.preventDefault();
        if (!canSend) return;
        setRun(undefined);
        void request('start', crypto.randomUUID());
      }}>
        <Textarea rows={2} dir="auto" maxLength={32768} value={draft} disabled={disabled}
          aria-label={t('chat.mode.chat.title')} placeholder={t('chat.mode.chat.label') + '…'}
          onChange={event => setDraft(event.target.value)} />
        <Button type="submit" variant="primary" size="xs" disabled={!canSend} icon={<RiArrowUpLine />}
          title={t('chat.send')} aria-label={t('chat.send')} />
      </form>
    </div>
  </section>;
  return <PilotPanel.Provider value={content}>{children}</PilotPanel.Provider>;
}
