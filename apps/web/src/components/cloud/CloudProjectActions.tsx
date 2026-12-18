import { Dialog, DialogDescription, DialogFooter, DialogTitle, Input, Select } from '@open-design/components';
import type { WorkspaceDirectoryItem, WorkspaceType } from '@open-design/contracts';
import { ArrowRightLeft, Ellipsis, Pencil, Trash2 } from 'lucide-react';
import { Button, Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from 'open-design-ui';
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
  const [action, setAction] = useState<'rename' | 'move' | 'delete'>();
  const [name, setName] = useState('');
  const [targets, setTargets] = useState<WorkspaceDirectoryItem[]>();
  const [targetId, setTargetId] = useState('');
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const moveRequestId = useRef('');
  const label = useId();
  const description = useId();
  const selectId = useId();

  useEffect(() => {
    if (action !== 'move') return;
    const controller = new AbortController();
    setLoadingTargets(true);
    setTargets(undefined);
    setTargetId('');
    setFailed(false);
    moveRequestId.current = crypto.randomUUID();
    void cloudDirectory(controller.signal).then(rows => {
      if (controller.signal.aborted) return;
      const eligible = rows.filter(row =>
        row.workspaceId !== workspaceId
        && row.workspaceType !== workspaceType
        && row.lifecycleState === 'active',
      );
      setTargets(eligible);
      setTargetId(eligible[0]?.workspaceId ?? '');
      setLoadingTargets(false);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setTargets([]);
      setLoadingTargets(false);
      setFailed(true);
    });
    return () => controller.abort();
  }, [action, workspaceId, workspaceType]);

  if (!project.isOwner || !project.capabilities.canManageProject) return null;

  const rename = project.projectMode === 'editable' && project.capabilities.canWrite && !workspaceReadOnly;
  const canMove = oidc && !!workspaceId && !!workspaceType && rename;
  const imported = canDeleteImportedCopy(project);
  // Only the browser session carries the verified membership required by /trash.
  const canDelete = imported || !!client.workspaceMemberId;
  if (!rename && !canMove && !canDelete) return null;
  const copy = migrationCopy[locale];
  const moveCopy = projectMoveCopy(locale);
  const editing = action === 'rename';
  const moving = action === 'move';
  const title = name.trim();
  const invalid = editing
    ? !rename || !title || title === project.title || title.length > 200
    : moving
      ? !canMove || loadingTargets || !targetId
      : !canDelete;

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
      else if (imported) await client.deleteImportedCloudProject(project.projectId);
      else await client.trashProject(project.projectId);
      close();
      onChanged();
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
        {canMove && <DropdownItem icon={<ArrowRightLeft />} onClick={() => setAction('move')}>
          {workspaceType === 'personal' ? moveCopy.moveToTeam : moveCopy.moveToPersonal}
        </DropdownItem>}
        {canDelete && <DropdownItem tone="danger" icon={<Trash2 />} onClick={() => setAction('delete')}>
          {imported ? copy.remove : t('common.delete')}
        </DropdownItem>}
      </DropdownContent>
    </Dropdown>
    {action && <Dialog as="form" role={editing || moving ? 'dialog' : 'alertdialog'} className={styles.dialog}
      ariaLabelledBy={label} ariaDescribedBy={editing ? undefined : description}
      inertBackground closeOnEscape onClose={pending ? undefined : close}
      onSubmit={event => { event.preventDefault(); void submit(); }}>
      <DialogTitle id={label}>
        {editing ? t('designs.renameTitle') : moving ? moveCopy.moveTitle : t('designs.deleteTitle')}
      </DialogTitle>
      {editing && <Input autoFocus dir="auto" aria-labelledby={label} value={name} maxLength={200}
        disabled={pending} onFocus={event => event.target.select()} onChange={event => setName(event.target.value)} />}
      {moving && <>
        <DialogDescription id={description}>
          <bdi>{project.title}</bdi>
          <span>{moveCopy.moveHint}</span>
        </DialogDescription>
        {loadingTargets ? <p className={styles.moveEmpty} role="status">{t('common.loading')}</p>
          : targets && targets.length > 0 ? <label className={styles.moveField} htmlFor={selectId}>
            <span>{moveCopy.selectDestination}</span>
            <Select id={selectId} value={targetId} disabled={pending}
              onChange={event => setTargetId(event.target.value)}>
              {targets.map(row => <option key={row.workspaceId} value={row.workspaceId}>
                {workspaceLabel(row.workspaceName || row.workspaceId)}
              </option>)}
            </Select>
          </label>
          : !failed && <p className={styles.moveEmpty}>{moveCopy.noDestination}</p>}
      </>}
      {!editing && !moving && <DialogDescription id={description}>
        <bdi>{project.title}</bdi>{imported && <span>{copy.preserved}</span>}
      </DialogDescription>}
      {failed && <span role="alert">{t('designs.status.failed')}</span>}
      <DialogFooter>
        <Button type="button" disabled={pending} onClick={close}>{t('common.cancel')}</Button>
        <Button type="submit" loading={pending} disabled={invalid} variant={editing || moving ? 'primary' : 'danger'}>
          {editing ? t('common.save') : moving ? moveCopy.confirmMove : imported ? copy.remove : t('common.delete')}
        </Button>
      </DialogFooter>
    </Dialog>}
  </>;
}
