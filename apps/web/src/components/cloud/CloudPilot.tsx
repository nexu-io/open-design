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

export interface CloudPilotActions {
  enabled: boolean;
  busy: boolean;
  sendPrompt(promptText: string): Promise<boolean>;
}

const PilotActionsContext = createContext<CloudPilotActions>({
  enabled: false,
  busy: false,
  sendPrompt: async () => false,
});
export function useCloudPilotActions() { return useContext(PilotActionsContext); }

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

function initialKey(client: PilotClient, projectId: string) {
  return 'od.pilot.init.v1:' + JSON.stringify([client.workspaceId, client.workspaceMemberId, projectId]);
}

export function setInitialPrompt(client: PilotClient, projectId: string, prompt?: string) {
  if (client.workspaceMemberId) remember(initialKey(client, projectId), prompt);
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
  hasUnsavedChanges?: boolean;
  onDiscardUnsaved?: () => void;
  onRunCompleted?: (run: DesignPilotRun) => void;
  children: ReactNode;
}

// The enclosing ProjectSession is keyed by workspace, member and project. File
// and revision changes remount the document slot, never the request owner.
export function CloudPilotSession({
  client, project, enabled, hasUnsavedChanges = false, onDiscardUnsaved, onRunCompleted, children,
}: Props) {
  const { projectId, workspaceId } = project;
  const key = enabled && client.workspaceMemberId && workspaceId === client.workspaceId && !cloudProjectAccess(project).viewerOnly
    ? 'od.pilot.v1:' + JSON.stringify([workspaceId, client.workspaceMemberId, projectId]) : null;
  const { t, locale } = useI18n();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [pendingPrompt, setPendingPrompt] = useState<{ text: string; fromComposer: boolean } | null>(null);
  const [run, setRun] = useState<DesignPilotRun>();
  const [pending, setPending] = useState<'start' | 'cancel'>();
  const [error, setError] = useState<'refresh' | 'denied' | 'failed' | 'quota'>();
  const operation = useRef<AbortController>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const onRunCompletedRef = useRef(onRunCompleted);
  onRunCompletedRef.current = onRunCompleted;
  const active = run?.state === 'queued' || run?.state === 'running';

  useEffect(() => {
    if (!hasUnsavedChanges) setPendingPrompt(null);
  }, [hasUnsavedChanges]);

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
    // Consume only on the committed mount. StrictMode replays and immediately
    // cleans up the first effect, which would otherwise abort the initial POST.
    let live = true;
    queueMicrotask(() => {
      if (!live || !client.workspaceMemberId || workspaceId !== client.workspaceId) return;
      const slot = initialKey(client, projectId);
      let prompt;
      try {
        prompt = sessionStorage.getItem(slot);
        if (prompt) sessionStorage.removeItem(slot);
      } catch { return; }
      // A tab duplicated during load inherits sessionStorage. Both copies must
      // claim the same first run in the server's workspace/project/request key.
      if (prompt && key && !saved) void sendPrompt(prompt, projectId);
    });
    return () => {
      live = false;
      clearTimeout(timer.current);
      operation.current?.abort();
    };
  }, [key, client, projectId, workspaceId]);

  async function request(action: 'start' | 'read' | 'cancel', requestId: string, busyRetries = 0, overrideText?: string): Promise<boolean> {
    if (!key) return false;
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
    const promptText = (overrideText ?? draft).trim();
    try {
      const next = await (action === 'start'
        ? client.startPilotRun(projectId, { requestId, text: promptText }, signal)
        : action === 'cancel' ? client.cancelPilotRun(projectId, requestId, signal)
        : client.getPilotRun(projectId, requestId, signal));
      if (signal.aborted) return false;
      setRun(next);
      if (action === 'start' && overrideText === undefined) setDraft('');
      if (next.state === 'queued' || next.state === 'running') {
        timer.current = setTimeout(() => void request('read', requestId), 1500);
      } else {
        remember(key);
        if (next.state === 'completed') onRunCompletedRef.current?.(next);
      }
      return true;
    } catch (cause) {
      if (signal.aborted) return false;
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
      return false;
    } finally {
      if (!signal.aborted) setPending(undefined);
    }
  }

  const disabled = pending !== undefined || active || error === 'denied';
  async function sendPrompt(promptText: string, initialRequestId?: string): Promise<boolean> {
    const trimmed = promptText.trim();
    if (!key || disabled || !trimmed || trimmed.includes('\0') || trimmed.length > 32768) return false;
    setOpen(true);
    if (hasUnsavedChanges) {
      setPendingPrompt({ text: trimmed, fromComposer: false });
      return false;
    }
    setRun(undefined);
    return request('start', initialRequestId ?? crypto.randomUUID(), 0, trimmed);
  }
  function submitComposer() {
    if (!canSend) return;
    if (hasUnsavedChanges) {
      setPendingPrompt({ text, fromComposer: true });
      return;
    }
    setRun(undefined);
    void request('start', crypto.randomUUID());
  }
  function confirmDiscardAndSend() {
    if (!pendingPrompt) return;
    const queued = pendingPrompt;
    setPendingPrompt(null);
    onDiscardUnsaved?.();
    setRun(undefined);
    if (queued.fromComposer) {
      void request('start', crypto.randomUUID());
    } else {
      void request('start', crypto.randomUUID(), 0, queued.text);
    }
  }
  const pilotActions: CloudPilotActions = {
    enabled: Boolean(key),
    busy: Boolean(key) && (pending !== undefined || active),
    sendPrompt,
  };
  const isZh = locale === 'zh-CN' || locale === 'zh-TW';
  const text = draft.trim();
  const canSend = !disabled && !!text && !text.includes('\0');
  const status = pending ? t('common.loading') : run && !error
    ? run.state === 'failed' && run.reason === 'quota_exceeded' ? t('chat.amrBalanceGate.modelFunding')
      : run.state === 'completed' && run.revision ? `${t(statuses[run.state])} · v${run.revision}`
      : t(statuses[run.state])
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
      {pendingPrompt && <div role="alert" className={styles.unsavedGuard} data-testid="pilot-unsaved-guard">
        <p>{isZh
          ? '画布有未保存的修改，直接发给 AI 可能会覆盖这些修改。请先保存，或放弃修改后继续。'
          : 'You have unsaved edits. Sending to AI may overwrite them. Save first, or discard and continue.'}</p>
        <div className={styles.row}>
          <Button type="button" size="xs" variant="secondary" onClick={() => setPendingPrompt(null)}>
            {isZh ? '取消（先去保存）' : 'Cancel (save first)'}
          </Button>
          <Button type="button" size="xs" variant="primary" onClick={confirmDiscardAndSend}>
            {isZh ? '放弃修改并发送' : 'Discard & send'}
          </Button>
        </div>
      </div>}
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
        submitComposer();
      }}>
        <Textarea rows={2} dir="auto" maxLength={32768} value={draft} disabled={disabled}
          aria-label={t('chat.mode.chat.title')} placeholder={t('chat.mode.chat.label') + '…'}
          onChange={event => setDraft(event.target.value)} />
        <Button type="submit" variant="primary" size="xs" disabled={!canSend} icon={<RiArrowUpLine />}
          title={t('chat.send')} aria-label={t('chat.send')} />
      </form>
    </div>
  </section>;
  return <PilotActionsContext.Provider value={pilotActions}>
    <PilotPanel.Provider value={content}>{children}</PilotPanel.Provider>
  </PilotActionsContext.Provider>;
}
