import { ChevronDown, Plus } from '../../shims/lucide-icons';
import { Button } from 'open-design-ui/button';
import {
  Dropdown, DropdownContent, DropdownItem, DropdownRadioGroup, DropdownRadioItem,
  DropdownSeparator, DropdownTrigger,
} from 'open-design-ui/dropdown';
import styles from './CloudProjectsHome.module.css';
import type { WorkspaceCollabContext, WorkspaceDirectoryItem } from '../../shims/contracts';
import { useEffect, useRef, useState } from 'react';
import { workspaceLabel } from './workspace-label';
import { useI18n } from '../../i18n';
import { teamCreateConsoleUrl } from '../EntryNavRail';
import { cloudDirectory, type useCloudWorkspaceSession } from './useCloudWorkspaceSession';

export function CloudWorkspaceSwitcher({ context, select, disabled }: {
  context: WorkspaceCollabContext;
  select: ReturnType<typeof useCloudWorkspaceSession>['select'];
  disabled: boolean;
}) {
  const { t } = useI18n();
  const [items, setItems] = useState<WorkspaceDirectoryItem[]>([]);
  const [attempt, retry] = useState(0);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const switching = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => switching.current?.abort(), []);
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    void cloudDirectory(abort.signal).then(rows => {
      if (abort.signal.aborted) return;
      if (!rows.some(row => row.workspaceId === context.workspaceId && row.workspaceMemberId === context.workspaceMemberId)) {
        setItems([]);
        setFailed(true);
        return;
      }
      setItems(rows);
    }, () => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [context, attempt]);

  const base = context.workspaceSettingsUrl;
  const current = items.find(row => row.workspaceId === context.workspaceId);
  const name = workspaceLabel(current?.workspaceName || context.workspaceName || '') || t('workspaceSwitcher.title');

  function switchTo(value: string) {
    const target = items.find(row => row.workspaceId === value);
    if (!target || target === current || pending || disabled) return;
    setPending(true);
    const abort = new AbortController();
    switching.current = abort;
    void select(target, abort.signal).catch(() => {
      if (!abort.signal.aborted) setFailed(true);
    }).finally(() => { if (!abort.signal.aborted) setPending(false); });
  }

  return <>
    <Dropdown>
      <DropdownTrigger className={styles.switcher} aria-label={t('workspaceSwitcher.title') + ' · ' + name}
        disabled={pending || disabled || !current}>
        <bdi>{name}</bdi><ChevronDown size={14} />
      </DropdownTrigger>
      <DropdownContent className={styles.directory}>
        <DropdownRadioGroup value={context.workspaceId} onValueChange={switchTo}>
          {items.map(row => <DropdownRadioItem key={row.workspaceId} value={row.workspaceId}>
            <bdi>{workspaceLabel(row.workspaceName)}</bdi>
          </DropdownRadioItem>)}
        </DropdownRadioGroup>
        {base && /^https?:\/\//.test(base) && <>
          <DropdownSeparator />
          {items.length >= 50 ? <DropdownItem disabled>{t('workspaceSwitcher.limitReached')}</DropdownItem>
            : <DropdownItem icon={<Plus />} render={<a href={teamCreateConsoleUrl(base) ?? undefined} target="_blank" rel="noopener noreferrer" />}>
              {t('workspaceSwitcher.createTeam')}
            </DropdownItem>}
        </>}
      </DropdownContent>
    </Dropdown>
    {failed && <span role="alert">{t('designs.statusRefreshFailed')} <Button variant="secondary" size="sm"
      onClick={() => retry(value => value + 1)}>{t('preview.retry')}</Button></span>}
  </>;
}
