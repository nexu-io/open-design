import { Dialog, DialogDescription, DialogFooter, DialogTitle, Input } from '@open-design/components';
import { Ellipsis, Pencil, Trash2 } from 'lucide-react';
import { Button, Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from 'open-design-ui';
import { useId, useState } from 'react';
import { useI18n } from '../../i18n';
import type { Locale } from '../../i18n/types';
import type { DesignCloudClient, DesignProjectSummary } from '../../providers/design-cloud-client';
import { canDeleteImportedCopy } from './DeleteImportedCopy';
import { migrationCopy } from './migration-copy';
import styles from './CloudProjectsHome.module.css';

const trashLabel: Record<Locale, string> = {
  en: 'Move to trash', 'zh-CN': '移入回收站', 'zh-TW': '移到垃圾桶', id: 'Pindahkan ke sampah',
  de: 'In den Papierkorb', 'pt-BR': 'Mover para a lixeira', 'es-ES': 'Mover a la papelera',
  ru: 'В корзину', fa: 'انتقال به سطل زباله', ar: 'نقل إلى المهملات', ja: 'ゴミ箱に移動', ko: '휴지통으로 이동',
  pl: 'Przenieś do kosza', hu: 'Áthelyezés a kukába', fr: 'Mettre à la corbeille', uk: 'У кошик',
  tr: 'Çöp kutusuna taşı', th: 'ย้ายไปถังขยะ', it: 'Sposta nel cestino',
};

interface Props {
  client: DesignCloudClient;
  project: DesignProjectSummary;
  onChanged(): void;
}

export function CloudProjectActions({ client, project, onChanged }: Props) {
  const { t, locale } = useI18n();
  const [action, setAction] = useState<'rename' | 'delete'>();
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = useId();
  const description = useId();
  if (!project.isOwner || !project.capabilities.canManageProject) return null;

  const rename = project.projectMode === 'editable' && project.capabilities.canWrite;
  const imported = canDeleteImportedCopy(project);
  // Only the browser session carries the verified membership required by /trash.
  const canDelete = imported || !!client.workspaceMemberId;
  if (!rename && !canDelete) return null;
  const copy = migrationCopy[locale];
  const editing = action === 'rename';
  const title = name.trim();
  const invalid = editing ? !rename || !title || title === project.title || title.length > 200 : !canDelete;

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
        {canDelete && <DropdownItem tone="danger" icon={<Trash2 />} onClick={() => setAction('delete')}>
          {imported ? copy.remove : t('common.delete')}
        </DropdownItem>}
      </DropdownContent>
    </Dropdown>
    {action && <Dialog as="form" role={editing ? 'dialog' : 'alertdialog'} className={styles.dialog}
      ariaLabelledBy={label} ariaDescribedBy={editing ? undefined : description}
      inertBackground closeOnEscape onClose={pending ? undefined : close}
      onSubmit={event => { event.preventDefault(); void submit(); }}>
      <DialogTitle id={label}>{editing ? t('designs.renameTitle') : t('designs.deleteTitle')}</DialogTitle>
      {editing ? <Input autoFocus dir="auto" aria-labelledby={label} value={name} maxLength={200}
        disabled={pending} onFocus={event => event.target.select()} onChange={event => setName(event.target.value)} />
        : <DialogDescription id={description}><bdi>{project.title}</bdi>{imported && <span>{copy.preserved}</span>}</DialogDescription>}
      {failed && <span role="alert">{t('designs.status.failed')}</span>}
      <DialogFooter>
        <Button type="button" disabled={pending} onClick={close}>{t('common.cancel')}</Button>
        <Button type="submit" loading={pending} disabled={invalid} variant={editing ? 'primary' : 'danger'}>
          {editing ? t('common.save') : imported ? copy.remove : trashLabel[locale]}
        </Button>
      </DialogFooter>
    </Dialog>}
  </>;
}
