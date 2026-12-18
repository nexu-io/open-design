import { Button, Select } from '@open-design/components';
import type { WorkspaceCollabContext, WorkspaceDirectoryItem } from '@open-design/contracts';
import { useEffect, useRef, useState } from 'react';
import { workspaceLabel } from './workspace-label';
import { useI18n } from '../../i18n';
import { teamConsoleUrl } from '../EntryNavRail';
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
  const switching = useRef<AbortController>();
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
  return <>
    <Select aria-label={t('workspaceSwitcher.title')} value={context.workspaceId}
      style={{ maxInlineSize: 'min(20rem, 100%)' }}
      disabled={pending || disabled || items.length < 2}
      onChange={event => {
        const target = items.find(row => row.workspaceId === event.target.value);
        if (!target) return;
        setPending(true);
        const abort = new AbortController();
        switching.current = abort;
        void select(target, abort.signal).catch(() => {
          if (!abort.signal.aborted) setFailed(true);
        }).finally(() => { if (!abort.signal.aborted) setPending(false); });
      }}>
      {items.length === 0 && <option value={context.workspaceId}>{workspaceLabel(context.workspaceName ?? '')}</option>}
      {items.map(row => <option key={row.workspaceMemberId} value={row.workspaceId}>{workspaceLabel(row.workspaceName)}</option>)}
    </Select>
    {base && /^https?:\/\//.test(base) && (items.length >= 50
      ? <span>{t('workspaceSwitcher.limitReached')}</span>
      : <a href={teamConsoleUrl(base, 'create-team')} target="_blank" rel="noopener noreferrer">{t('workspaceSwitcher.createTeam')}</a>)}
    {failed && <span role="alert">{t('designs.statusRefreshFailed')} <Button variant="secondary" size="sm"
      onClick={() => retry(value => value + 1)}>{t('preview.retry')}</Button></span>}
  </>;
}
