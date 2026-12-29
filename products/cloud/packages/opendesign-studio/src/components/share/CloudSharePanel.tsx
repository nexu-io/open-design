import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Button } from 'open-design-ui/button';
import { RiCloseLine, RiFileCopyLine, RiLink, RiMoreLine, RiRefreshLine, RiUpload2Line } from 'open-design-ui/icons';
import { cloudLabels } from '../../collab/cloud-labels';
import { cloudProjectAccess, type CloudProjectContext } from '../../collab/cloud-project';
import { useI18n } from '../../i18n';
import type { DesignPublicationRecord } from '../../providers/design-cloud-client';
import { CloudToolbarButton, CloudToolbarMenu, useCloudToolbar } from '../cloud/CloudToolbarButton';
import { cloudShareCopy } from './cloud-share-copy';
import styles from './ShareTab.module.css';

type Command = 'publishProject' | 'updatePublication' | 'rotatePublication' | 'stopPublication' | 'resumePublication';

export function CloudSharePanel({ cloud, revoked, trigger, tooltip }: {
  cloud: CloudProjectContext;
  revoked: boolean;
  trigger: ReactElement;
  tooltip?: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const PanelPopover = useCloudToolbar()?.PanelPopover;
  if (!PanelPopover || revoked) return trigger;
  return (
    <PanelPopover trigger={trigger} label={t('common.share')} tooltip={tooltip} className={styles.popover}
      open={open} onOpenChange={setOpen}>
      <ShareSettings cloud={cloud} onClose={() => setOpen(false)} />
    </PanelPopover>
  );
}

function WorkspaceVisibility({ cloud }: { cloud: CloudProjectContext }) {
  const { client, project, onVisibilityChange, workspaceType } = cloud;
  const { locale, t } = useI18n();
  const labels = cloudShareCopy(locale);
  const [visibility, setVisibility] = useState(project.visibility);
  const [pending, setPending] = useState(false);
  const controls = useCloudToolbar();
  const Select = controls?.Select;
  useEffect(() => setVisibility(project.visibility), [project.visibility]);
  if (!Select || workspaceType !== 'team' || !cloudProjectAccess(project).canChangeVisibility) return null;

  async function changeVisibility(next: string) {
    if (pending || visibility === next || (next !== 'private' && next !== 'team')) return;
    setPending(true);
    try {
      const updated = await client.updateProjectVisibility(project.projectId, next);
      setVisibility(updated.visibility);
      onVisibilityChange?.(updated);
    } catch (cause) {
      controls?.showToast(cause instanceof Error ? cause.message : String(cause), 'error');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={styles.scope}>
      <div className={styles.row}>
        <strong>{labels.scope}</strong>
        <Select label={labels.scope} appearance="boxed" disabled={pending || cloud.workspaceReadOnly}
          value={visibility} onCommit={changeVisibility}
          options={[
            { value: 'private', label: cloudLabels[locale][1] },
            { value: 'team', label: t('pluginsView.tab.team') },
          ]} />
      </div>
      <p>{visibility === 'team' ? labels.teamHint : labels.privateHint}</p>
    </div>
  );
}

function ShareSettings({ cloud, onClose }: { cloud: CloudProjectContext; onClose: () => void }) {
  const { client, project, workspaceReadOnly } = cloud;
  const { projectId, currentVersionId, headRevision } = project;
  const { canPublish, canStopShare } = cloudProjectAccess(project);
  const { locale, t } = useI18n();
  const labels = cloudShareCopy(locale);
  const controls = useCloudToolbar();
  const [publication, setPublication] = useState<DesignPublicationRecord | null>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<Error | null>(null);
  const [pending, setPending] = useState<Command | null>(null);
  const [prepareLink, setPrepareLink] = useState(true);
  const [copying, setCopying] = useState(false);
  const sequence = useRef(0);

  useEffect(() => {
    const id = ++sequence.current;
    setPublication(undefined);
    setError(null);
    setPending(null);
    setCopying(false);
    void client.getPublication(projectId).then(
      result => {
        if (sequence.current === id) setPublication(result);
      },
      reason => {
        if (sequence.current === id) setError(reason instanceof Error ? reason : new Error());
      },
    );
    return () => { sequence.current++; };
  }, [client, projectId, retry]);

  async function copy(url: string) {
    const id = sequence.current;
    setCopying(true);
    try {
      await navigator.clipboard.writeText(url);
      if (sequence.current === id) controls?.showToast(t('preview.shareCopied'), 'info');
    } catch {
      if (sequence.current === id) controls?.showToast(t('fileViewer.copyLinkManually'), 'error', 'feedback');
    } finally {
      if (sequence.current === id) setCopying(false);
    }
  }

  async function run(command: Command) {
    if (pending || copying) return;
    const id = ++sequence.current;
    setPending(command);
    setError(null);
    try {
      const requestId = crypto.randomUUID();
      const input =
        command === 'publishProject' || command === 'updatePublication'
          ? { requestId, versionId: currentVersionId ?? undefined }
          : { requestId };
      const result = await client[command](projectId, input);
      if (sequence.current !== id) return;
      setPublication(result);
      if (command === 'publishProject' && result?.status === 'active') await copy(result.url);
    } catch (reason) {
      if (sequence.current === id) {
        controls?.showToast(reason instanceof Error ? reason.message : t('fileViewer.publishFileConnectionFailed'), 'error');
      }
    } finally {
      if (sequence.current === id) setPending(null);
    }
  }

  if (!controls) return null;
  const { MenuItem, Toggle } = controls;
  const active = publication?.status === 'active';
  const outdated = active && headRevision !== publication.sourceRevision;
  const busy = Boolean(pending) || copying;
  const allowPublish = canPublish && !workspaceReadOnly;
  const canToggle = active ? canStopShare : allowPublish;
  return (
    <div className={styles.panel}>
      <div className={styles.heading}>
        <strong>{t('common.share')}</strong>
        {publication && allowPublish && (
          <CloudToolbarMenu label={t('designs.menuMore')} trigger={
            <Button size="xs" variant="ghost" icon={<RiMoreLine />} disabled={busy} aria-label={t('designs.menuMore')} />
          }>
            {active && <MenuItem icon={<RiRefreshLine />} onClick={() => void run('updatePublication')}>
              {labels.update}
            </MenuItem>}
            <MenuItem icon={<RiLink />} onClick={() => void run('rotatePublication')}>
              {active ? labels.reset : labels.replace}
            </MenuItem>
          </CloudToolbarMenu>
        )}
        <CloudToolbarButton label={t('common.close')} icon={<RiCloseLine />} onClick={onClose} />
      </div>
      <div className={styles.row}>
        <strong>{labels.linkAccess}</strong>
        {publication !== undefined && canToggle && (
          <Toggle label={labels.linkAccess} checked={publication ? active : prepareLink} disabled={busy}
            onCommit={enabled => {
              // A new link is published only by the explicit generate-and-copy action.
              if (!publication) setPrepareLink(enabled);
              else void run(enabled ? 'resumePublication' : 'stopPublication');
            }} />
        )}
      </div>
      {error && <p role="alert">{error.message || t('fileViewer.publishFileConnectionFailed')}</p>}
      {publication === undefined ? (
        error ? <Button size="sm" variant="secondary" onClick={() => setRetry(value => value + 1)}>
          {t('fileViewer.shareUpdateRetry')}
        </Button> : <p role="status">{t('common.loading')}</p>
      ) : publication === null && !allowPublish ? (
        <p>{workspaceReadOnly ? labels.workspaceReadOnly : labels.restricted}</p>
      ) : publication?.status === 'stopped' ? (
        <p role="status">{labels.paused}</p>
      ) : (
        <>
          <p>{labels.linkAccessHint}</p>
          {publication && (
            <div className={styles.link}>
              <RiLink size={14} />
              <a href={publication.url} target="_blank" rel="noopener noreferrer">{publication.url}</a>
              <span>{labels.revision} <bdi>{publication.sourceRevision}</bdi></span>
            </div>
          )}
          <Button size="sm" variant="primary" className={styles.copy} aria-busy={busy}
            disabled={busy || (!publication && !prepareLink)} icon={publication ? <RiFileCopyLine /> : <RiUpload2Line />}
            onClick={() => publication ? void copy(publication.url) : void run('publishProject')}>
            {copying ? t('fileViewer.copyingLink')
              : publication ? t('fileViewer.copyShareLink') : labels.generate}
          </Button>
          {allowPublish && outdated && (
            <>
              <p>{t('fileViewer.shareUpdateHint')}</p>
              <Button size="sm" variant="secondary" disabled={busy}
                onClick={() => void run('updatePublication')}>{labels.update}</Button>
            </>
          )}
        </>
      )}
      <WorkspaceVisibility cloud={cloud} />
    </div>
  );
}
