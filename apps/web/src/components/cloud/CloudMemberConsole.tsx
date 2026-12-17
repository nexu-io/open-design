import { Button } from '@open-design/components';
import type { WorkspaceCollabContext } from '@open-design/contracts';
import { useEffect, useRef, useState } from 'react';
import { canOpenBrowserConsole, openBrowserMembersConsole } from '../../collab/browser-workspace';
import { useI18n } from '../../i18n';

export function CloudMemberConsole({ context }: { context: WorkspaceCollabContext | null }) {
  const { t } = useI18n();
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setPending(false);
    setFailed(false);
    return () => { active.current?.abort(); active.current = null; };
  }, [context]);

  if (!context) return null;
  const members = canOpenBrowserConsole(context, 'members');
  const invite = canOpenBrowserConsole(context, 'invite');
  if (!members && !invite) return null;

  async function open(intent: 'members' | 'invite') {
    if (!context || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setFailed(false);
    const opened = await openBrowserMembersConsole(context, intent, controller.signal);
    if (controller.signal.aborted) return;
    active.current = null;
    setPending(false);
    setFailed(!opened);
  }

  return <>
    {members && <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={() => void open('members')}>{t('entry.navMembers')}</Button>}
    {invite && <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={() => void open('invite')}>{t('recentProjects.inviteTeammates')}</Button>}
    {failed && <span role="alert">{t('account.openFailed')}</span>}
  </>;
}
