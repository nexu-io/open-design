import { Input, Select } from '../../shims/components';
import type { WorkspaceDirectoryItem, WorkspaceType } from '../../shims/contracts';
import { ArrowRightLeft, Copy, Ellipsis, Pencil, Trash2 } from '../../shims/lucide-icons';
import { Button } from 'open-design-ui/button';
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from 'open-design-ui/dropdown';
import { Modal } from 'open-design-ui/modal';
import { useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import type { DesignCloudClient, DesignProjectSummary } from '../../providers/design-cloud-client';
import { canDeleteImportedCopy } from './DeleteImportedCopy';
import { migrationCopy } from './migration-copy';
import { projectMoveCopy } from './project-move-copy';
import { cloudDirectory } from './useCloudWorkspaceSession';
import { workspaceLabel } from './workspace-label';
import styles from './CloudProjectsHome.module.css';

interface Props {
  client: DesignCloudClient;
  project: DesignProjectSummary;
  workspaceId?: string;
  workspaceType?: WorkspaceType;
  oidc?: boolean;
  workspaceReadOnly?: boolean;
  onChanged(): void;
}

export function CloudProjectActions({
  client, project, workspaceId, workspaceType, oidc = false, workspaceReadOnly = false, onChanged,
}: Props) {
  const { t, locale } = useI18n();
  const [action, setAction] = useState<'rename' | 'move' | 'fork' | 'delete'>();
  const [forking, setForking] = useState(false);
  const [forkMessage, setForkMessage] = useState('');
  const [name, setName] = useState('');
  const [targets, setTargets] = useState<WorkspaceDirectoryItem[]>();
  const [targetId, setTargetId] = useState('');
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const moveRequestId = useRef('');
  const forkRequestId = useRef('');
  const label = useId();
  const description = useId();
  const selectId = useId();

  useEffect(() => {
    if (action !== 'move' && action !== 'fork') return;
    const controller = new AbortController();
    setLoadingTargets(true);
    setTargets(undefined);
    setTargetId('');
    setFailed(false);
    if (action === 'move') moveRequestId.current = crypto.randomUUID();
    else forkRequestId.current = crypto.randomUUID();
    void cloudDirectory(controller.signal).then(rows => {
      if (controller.signal.aborted) return;
      const eligible = action === 'move'
        ? rows.filter(row =>
            row.workspaceId !== workspaceId
            && row.workspaceType !== workspaceType
            && row.lifecycleState === 'active'
            && row.effectiveWriteAccess === 'writable',
          )
        : rows.filter(row =>
            row.lifecycleState === 'active'
            && row.effectiveWriteAccess === 'writable',
          );
      setTargets(eligible);
      setTargetId(
        action === 'fork' && workspaceId && eligible.some(row => row.workspaceId === workspaceId)
          ? workspaceId
          : (eligible[0]?.workspaceId ?? ''),
      );
      setLoadingTargets(false);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setTargets([]);
      setLoadingTargets(false);
      setFailed(true);
    });
    return () => controller.abort();
  }, [action, workspaceId, workspaceType]);

  const isOwner = Boolean(project.isOwner && project.capabilities.canManageProject);
  const rename = isOwner && project.projectMode === 'editable' && project.capabilities.canWrite && !workspaceReadOnly;
  const canFork = !workspaceReadOnly && (project.capabilities.canFork || rename);
  const canMove = oidc && !!workspaceId && !!workspaceType && rename;
  const imported = isOwner && canDeleteImportedCopy(project);
  // Only the browser session carries the verified membership required by /trash.
  const canDelete = isOwner && (imported || !!client.workspaceMemberId);
  if (!rename && !canFork && !canMove && !canDelete) return null;
  const isZh = locale === 'zh-CN';
  const copy = migrationCopy[locale];
  const moveCopy = projectMoveCopy(locale);
  const editing = action === 'rename';
  const moving = action === 'move';
  const forkingDialog = action === 'fork';
  const title = name.trim();
  const invalid = editing
    ? !rename || !title || title === project.title || title.length > 200
    : moving
      ? !canMove || loadingTargets || !targetId
      : forkingDialog
        ? !canFork || loadingTargets || !targetId
        : !canDelete;

  async function runFork(destinationWorkspaceId?: string) {
    if (forking || pending || !canFork) return;
    setForking(true);
    setForkMessage('');
    try {
      await client.forkProject(project.projectId, {
        sourceVersionId: project.currentVersionId ?? undefined,
        title: `${project.title} (${isZh ? '副本' : 'Copy'})`,
        ...(destinationWorkspaceId && destinationWorkspaceId !== workspaceId ? { destinationWorkspaceId } : {}),
        requestId: forkRequestId.current || crypto.randomUUID(),
      });
      setForkMessage(
        destinationWorkspaceId && destinationWorkspaceId !== workspaceId
          ? (isZh ? '已复制到目标空间' : 'Duplicated to target workspace')
          : (isZh ? '已复制到当前空间' : 'Duplicated to workspace'),
      );
      onChanged();
      window.setTimeout(() => setForkMessage(''), 2600);
    } catch {
      setForkMessage(t('designs.status.failed'));
      window.setTimeout(() => setForkMessage(''), 3000);
      throw new Error('fork_failed');
    } finally {
      setForking(false);
    }
  }

  async function handleForkClick() {
    if (forking || pending || !canFork) return;
    if (!oidc || !workspaceId) {
      await runFork().catch(() => {});
      return;
    }
    try {
      const rows = await cloudDirectory();
      const writable = rows.filter(row => row.lifecycleState === 'active' && row.effectiveWriteAccess === 'writable');
      if (writable.length >= 2) {
        setAction('fork');
        return;
      }
    } catch {
      // Fall back to direct fork in current workspace if directory lookup is unavailable.
    }
    await runFork().catch(() => {});
  }

  function close() {
    setAction(undefined);
    setFailed(false);
  }

  async function submit() {
    if (pending || invalid || !action) return;
    setPending(true);
    setFailed(false);
    try {
      if (editing) await client.renameProject(project.projectId, title);
      else if (moving) await client.moveProject(project.projectId, {
        destinationWorkspaceId: targetId,
        requestId: moveRequestId.current || crypto.randomUUID(),
      });
      else if (forkingDialog) await runFork(targetId);
      else if (imported) await client.deleteImportedCloudProject(project.projectId);
      else await client.trashProject(project.projectId);
      close();
      if (!forkingDialog) onChanged();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return <>
    <Dropdown>
      <DropdownTrigger className={styles.more} aria-label={t('designs.menuMore') + ' · ' + project.title}>
        <Ellipsis size={18} />
      </DropdownTrigger>
      <DropdownContent placement="bottom-end" finalFocus={!action}>
        {rename && <DropdownItem icon={<Pencil />} onClick={() => {
          setName(project.title);
          setAction('rename');
        }}>{t('common.rename')}</DropdownItem>}
        {canFork && <DropdownItem icon={<Copy />} disabled={forking} onClick={() => void handleForkClick()}>
          {isZh ? '复制到空间…' : 'Duplicate to workspace…'}
        </DropdownItem>}
        {canMove && <DropdownItem icon={<ArrowRightLeft />} onClick={() => setAction('move')}>
          {workspaceType === 'personal' ? moveCopy.moveToTeam : moveCopy.moveToPersonal}
        </DropdownItem>}
        {canDelete && <DropdownItem tone="danger" icon={<Trash2 />} onClick={() => setAction('delete')}>
          {imported ? copy.remove : t('common.delete')}
        </DropdownItem>}
      </DropdownContent>
    </Dropdown>
    {forkMessage && <span role="status" className={styles.moveEmpty}>{forkMessage}</span>}
    {action && (
      <Modal
        open
        size="md"
        className="od-cloud-modal"
        confirmLoading={pending}
        labels={{ close: t('common.close') }}
        onOpenChange={next => {
          if (!next && !pending) close();
        }}
        title={
          <span id={label}>
            {editing
              ? t('designs.renameTitle')
              : moving
                ? moveCopy.moveTitle
                : forkingDialog
                  ? (isZh ? '复制项目到空间' : 'Duplicate project to workspace')
                  : t('designs.deleteTitle')}
          </span>
        }
        footer={null}
      >
        <form
          onSubmit={event => {
            event.preventDefault();
            void submit();
          }}
        >
          {editing && (
            <Input
              autoFocus
              dir="auto"
              aria-labelledby={label}
              value={name}
              maxLength={200}
              disabled={pending}
              onFocus={event => event.target.select()}
              onChange={event => setName(event.target.value)}
            />
          )}
          {(moving || forkingDialog) && (
            <>
              <p id={description} className="od-cloud-dialog-desc">
                <bdi>{project.title}</bdi>
                <span>
                  {moving
                    ? moveCopy.moveHint
                    : (isZh
                      ? '复制到当前空间将保留原可见性；复制到其他空间将按目标空间默认可见性创建，且不继承原分享链接。'
                      : 'Copying to the current workspace preserves visibility; copying to another workspace uses the target workspace default visibility and does not carry over share links.')}
                </span>
              </p>
              {loadingTargets ? <p className={styles.moveEmpty} role="status">{t('common.loading')}</p>
                : targets && targets.length > 0 ? <label className={styles.moveField} htmlFor={selectId}>
                  <span>{moveCopy.selectDestination}</span>
                  <Select id={selectId} value={targetId} disabled={pending}
                    onChange={event => setTargetId(event.target.value)}>
                    {targets.map(row => <option key={row.workspaceId} value={row.workspaceId}>
                      {workspaceLabel(row.workspaceName || row.workspaceId)}
                      {row.workspaceId === workspaceId ? (isZh ? '（当前空间）' : ' (Current)') : ''}
                    </option>)}
                  </Select>
                </label>
                : !failed && <p className={styles.moveEmpty}>{moveCopy.noDestination}</p>}
            </>
          )}
          {!editing && !moving && !forkingDialog && (
            <p id={description} className="od-cloud-dialog-desc">
              <bdi>{project.title}</bdi>{imported && <span>{copy.preserved}</span>}
            </p>
          )}
          {failed && <span role="alert">{t('designs.status.failed')}</span>}
          <div className="od-cloud-dialog-footer">
            <Button type="button" disabled={pending} onClick={close}>{t('common.cancel')}</Button>
            <Button type="submit" loading={pending} disabled={invalid} variant={editing || moving || forkingDialog ? 'primary' : 'danger'}>
              {editing
                ? t('common.save')
                : moving
                  ? moveCopy.confirmMove
                  : forkingDialog
                    ? (isZh ? '确认复制' : 'Duplicate')
                    : imported ? copy.remove : t('common.delete')}
            </Button>
          </div>
        </form>
      </Modal>
    )}
  </>;
}
