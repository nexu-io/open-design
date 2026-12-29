import { Input } from '../../shims/components';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Modal } from 'open-design-ui/modal';
import { useEffect, useRef, useState } from 'react';
import { workspaceLabel } from './workspace-label';
import { useI18n } from '../../i18n';
import {
  createCloudMigrationAdapter, createHttpDesktopMigrationBridge, type AccountMatchResult,
  type CloudMigrationAdapter, type LocalScanResult, type MigratedCloudItem,
} from '../../providers/cloud-migration-adapter';
import { selectDesignWorkspace } from '../../providers/design-cloud-client';
import { navigate } from '../../router';
import { migrationCopy } from './migration-copy';
import styles from './CloudProjectsHome.module.css';

function formatSize(sizeMb: number) {
  const bytes = Math.round(sizeMb * 1024 ** 2);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
}

function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter(value => value !== id) : [...list, id];
}

interface Props {
  adapter?: CloudMigrationAdapter;
  workspaceId: string;
  onClose(): void;
  onCompleted(): void;
  onOpenTarget?: (workspaceId: string, projectId: string) => Promise<void>;
}

export function DesktopMigrationModal({ adapter, workspaceId, onClose, onCompleted, onOpenTarget }: Props) {
  const { t, locale } = useI18n();
  const copy = migrationCopy[locale];
  const service = useRef<CloudMigrationAdapter | undefined>(undefined);
  const [step, setStep] = useState(1);
  const portInput = useRef<HTMLInputElement>(null);
  const [portError, setPortError] = useState('');
  const [attempt, retry] = useState<{ port?: number }>({});
  const [account, setAccount] = useState<AccountMatchResult>();
  const [confirmed, confirmAccount] = useState(false);
  const [scan, setScan] = useState<LocalScanResult>();
  const [selected, select] = useState<string[]>([]);
  const [files, setFiles] = useState<Record<string, string[]>>({});
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  const [progress, setProgress] = useState({ percent: 0, message: '' });
  const [imports, setImports] = useState<MigratedCloudItem[]>([]);
  const [hidden, setHidden] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const lockedReason = t('critiqueTheater.readOnly');

  useEffect(() => {
    let live = true;
    async function connect() {
      setError(false);
      setBusy(true);
      const api = adapter ?? createCloudMigrationAdapter({
        bridge: attempt.port ? createHttpDesktopMigrationBridge('http://127.0.0.1:' + attempt.port) : undefined, lockedReason,
      });
      service.current = api;
      const match = await api.checkAccountMatch();
      if (live) {
        setAccount(match);
        setBusy(false);
      }
    }
    void connect().catch(() => { if (live) { setError(true); setBusy(false); } });
    return () => { live = false; };
    // Port edits only take effect on explicit retry.
  }, [adapter, attempt]);

  async function run(action: (api: CloudMigrationAdapter) => Promise<void>) {
    if (!service.current || busy) return;
    setBusy(true);
    setError(false);
    try { await action(service.current); }
    catch { setError(true); }
    finally { setBusy(false); }
  }

  async function scanProjects(api: CloudMigrationAdapter) {
    const result = await api.scanLocalProjects();
    setScan(result);
    setHidden(api.getSoftHideState?.() ?? false);
    select(result.items.filter(i => i.defaultSelected).map(i => i.id));
    setFiles(Object.fromEntries(result.items.map(i => [i.id, i.externalFiles?.filter(f => f.included).map(f => f.name) ?? []])));
    const available = result.workspaces.filter(w => w.kind !== 'enterprise_locked');
    setTarget((available.find(w => w.id === workspaceId) ?? available[0])?.id ?? '');
    setStep(2);
  }

  async function upload(api: CloudMigrationAdapter) {
    setProgress({ percent: 0, message: '' });
    setRevoked(false);
    const result = await api.startMigrationUpload({
      targetAccount: account!.cloudEmail, workspaceId: target, selectedIds: failed.length ? failed : selected,
      externalFileSelections: files, onProgress: (percent, message) => setProgress({ percent, message }),
    });
    const added = result.migratedItems ?? api.getMigratedItems?.().filter(item =>
      item.workspaceId === target && item.sourceProjectId && result.uploadedIds.includes(item.sourceProjectId)) ?? [];
    setImports(previous => [...previous, ...added]);
    setFailed(result.failedIds);
    if (result.uploadedIds.length) onCompleted();
    if (result.ok) setStep(4);
  }

  async function open(item: MigratedCloudItem) {
    const destination = item.workspaceId ?? target;
    if (destination !== workspaceId && onOpenTarget) return onOpenTarget(destination, item.id);
    if (destination !== workspaceId) await selectDesignWorkspace(destination);
    navigate({ kind: 'project', projectId: item.id, fileName: null }, {
      onCommit: () => { if (destination !== workspaceId) location.reload(); },
    });
  }

  const invalid = !selected.length || scan?.items.some(item =>
    selected.includes(item.id) && item.bucket === 'external_dir' && !files[item.id]?.length);
  const remove = copy.remove + ' · ' + copy.preserved;
  return (
    <Modal
      open
      size="lg"
      className={`od-cloud-modal ${styles.migration}`}
      confirmLoading={busy && step !== 1}
      labels={{ close: t('common.close') }}
      onOpenChange={next => {
        if (!next && (!busy || step === 1)) onClose();
      }}
      title={<span id="migration-title">{copy.start} <small>{step}/4</small></span>}
      footer={null}
    >
      <div data-testid="desktop-migration-modal">
        {error && <div role="alert" data-testid="migration-error">
          {step === 1 && !account ? (locale === 'zh-CN' ? '请先打开桌面端' : copy.offline) : t('designs.status.failed')}
        </div>}
        <section data-testid={`migration-step-${step}`}>
          {step === 1 && <>
            {busy && <p role="status">{t('common.loading')}</p>}
            {account && <div data-testid="migration-account">
              <p dir="ltr">Open Design Desktop · <bdi>{account.desktopEmail}</bdi></p>
              <p dir="ltr">Open Design Cloud · <bdi>{account.cloudEmail || '—'}</bdi></p>
              <p>{t('entry.navProjects')} · {account.localProjectCount}</p>
              {account.matched ? copy.match : (
                <Checkbox data-testid="migration-confirm-account" checked={confirmed}
                  onChange={e => confirmAccount(e.target.checked)}>
                  {copy.mismatch}
                </Checkbox>
              )}
            </div>}
            {error && <div className={styles.row}>
              <details>
                <summary>{t('settings.advanced')}</summary>
                <label dir="ltr" className={styles.portLabel}>
                  <span>127.0.0.1:</span>
                  <Input key={attempt.port ?? 'default'} ref={portInput} aria-label={copy.offline} data-testid="migration-port" type="number" min="1" max="65535" step="1"
                    placeholder="43110" defaultValue={attempt.port} aria-invalid={!!portError} aria-describedby={portError ? 'migration-port-error' : undefined}
                    onChange={() => setPortError('')} />
                </label>
              </details>
              <Button size="sm" variant="primary" data-testid="migration-retry" onClick={() => {
                const input = portInput.current!;
                if (!input.checkValidity()) {
                  setPortError(input.validationMessage);
                  input.focus();
                  return;
                }
                setAccount(undefined);
                confirmAccount(false);
                retry({ port: input.value ? input.valueAsNumber : undefined });
              }}>{t('preview.retry')}</Button>
              {portError && <span id="migration-port-error" role="alert">{portError}</span>}
            </div>}
          </>}
          {step === 2 && scan && <>
            <div className={styles.notice} data-testid="migration-exclusions">
              {copy.secrets} · {scan.excludedSecretsCount} <bdi>{scan.excludedSecretExamples.join(', ')}</bdi>
              <br />{copy.oversized} · {scan.oversizedSkippedCount}
            </div>
            {scan.items.map(item => <div className={styles.item} key={item.id}>
              <Checkbox data-testid={`migration-project-${item.id}`} checked={selected.includes(item.id)}
                onChange={() => select(toggle(selected, item.id))}>
                <span><bdi>{item.title}</bdi> · {item.formatLabel} · {formatSize(item.sizeMb)}
                · {item.bucket === 'external_dir' ? copy.external : item.bucket === 'archived' ? copy.archive : copy.editable}</span>
              </Checkbox>
              {item.bucket === 'external_dir' && selected.includes(item.id) && <fieldset>
                <legend dir="auto">{item.externalPath ?? copy.external}</legend>
                {item.externalFiles?.map(file => (
                  <Checkbox key={file.name} data-testid={`migration-file-${item.id}-${file.name}`}
                    checked={Boolean(files[item.id]?.includes(file.name))}
                    onChange={() => setFiles({ ...files, [item.id]: toggle(files[item.id] ?? [], file.name) })}>
                    <span><bdi>{file.name}</bdi> · {formatSize(file.sizeMb)}</span>
                  </Checkbox>
                ))}
              </fieldset>}
            </div>)}
          </>}
          {step === 3 && scan && <>
            {scan.workspaces.map(w => <label key={w.id} className={styles.item}>
              <input type="radio" name="workspace" data-testid={`migration-workspace-${w.id}`}
                disabled={busy || !!imports.length || w.kind === 'enterprise_locked'} checked={target === w.id}
                onChange={() => setTarget(w.id)} /> <span><bdi>{workspaceLabel(w.name)}</bdi> {w.lockedReason}</span>
            </label>)}
            <div role="status" data-testid="migration-progress">
              <progress max="100" value={progress.percent} /> {progress.percent}% <bdi>{progress.message}</bdi>
            </div>
            {!!failed.length && <p role="alert" data-testid="migration-failed">{t('designs.status.failed')} · {
              scan.items.filter(i => failed.includes(i.id)).map(i => i.title).join(', ')}</p>}
          </>}
          {step === 4 && <>
            <h3 role="status" data-testid="migration-completed">{t('tasks.filter.done')} · {imports.length}</h3>
            {imports.map(item => <div key={item.id} className={styles.item}>
              <Button size="sm" variant="ghost" disabled={busy} data-testid={`migration-open-${item.id}`} onClick={() => void run(() => open(item))}>
                {t('fileViewer.open')} · <bdi>{item.title}</bdi> · <bdi>{workspaceLabel(item.workspaceName)}</bdi>
              </Button>
            </div>)}
            <Checkbox data-testid="migration-hide" checked={hidden} disabled={busy || (!imports.length && !hidden)}
              onChange={() => void run(async api => { await api.setLocalSoftHide(!hidden); setHidden(!hidden); })}>
              {locale === 'zh-CN' ? '在桌面端隐藏已导入项目' : copy.hide}
            </Checkbox>
            <p>{copy.preserved}</p>
          </>}
        </section>
        <div className={styles.row}>
          {step > 1 && step < 4 && !imports.length && <Button size="sm" variant="ghost" disabled={busy} data-testid="migration-back"
            onClick={() => { setFailed([]); setError(false); setStep(step - 1); }}>{t('settings.onboardingBack')}</Button>}
          {step <= 2 && !(step === 1 && error && !account) && <Button size="sm" variant="primary" data-testid="migration-next"
            disabled={busy || (step === 1 ? !account || (!account.matched && !confirmed) : invalid)}
            onClick={() => step === 1 ? void run(scanProjects) : setStep(3)}>{t('qf.submitDefault')}</Button>}
          {step === 3 && <Button size="sm" variant="primary" disabled={busy || !target}
            data-testid={failed.length ? 'migration-retry-failed' : 'migration-upload'} onClick={() => void run(upload)}>
            {failed.length ? copy.retry : t('pluginsHome.facet.import')}</Button>}
          {step === 3 && !!imports.length && <Button size="sm" variant="ghost" disabled={busy} data-testid="migration-finish"
            onClick={() => setStep(4)}>{t('tasks.filter.done')}</Button>}
          {(step === 4 || (step === 3 && (busy || !!failed.length))) &&
            <Button size="sm" variant="ghost" data-testid="migration-revoke" disabled={revoked} onClick={() => {
              void service.current!.revokeUploadAuth().then(() => setRevoked(true), () => setError(true));
            }}>{copy.revoke}{revoked && ' ✓'}</Button>}
          {step === 4 && <Button size="sm" variant="ghost" className={styles.remove} data-testid="migration-delete" disabled={busy || !imports.length}
            onClick={() => { if (window.confirm(remove + ' (' + imports.length + ')?')) void run(async api => {
              try { await api.deleteCloudCopies(imports.map(i => i.id)); setImports([]); }
              finally { onCompleted(); }
            }); }}>{copy.remove}</Button>}
        </div>
      </div>
    </Modal>
  );
}
