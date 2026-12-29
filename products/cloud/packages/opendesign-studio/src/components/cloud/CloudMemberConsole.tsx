import { Users, UserPlus } from '../../shims/lucide-icons';
import { Button } from 'open-design-ui/button';
import type { WorkspaceCollabContext } from '../../shims/contracts';
import { useEffect, useRef, useState } from 'react';
import { canOpenBrowserConsole, openBrowserMembersConsole } from '../../collab/browser-workspace';
import { useI18n } from '../../i18n';

export function CloudMemberConsole({ context }: { context: WorkspaceCollabContext | null }) {
  const { t } = useI18n();
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const members = !!context && canOpenBrowserConsole(context, 'members');
  const invite = !!context && canOpenBrowserConsole(context, 'invite');
  // Focus refreshes the same membership with a new object while the handoff can be in flight.
  useEffect(() => {
    setPending(false);
    setFailed(false);
    return () => { active.current?.abort(); active.current = null; };
  }, [context?.workspaceId, context?.workspaceMemberId, context?.workspaceSettingsUrl,
    context?.workspaceType, context?.lifecycleState, context?.role, members, invite]);

  if (!context) return null;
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
    {members && <Button type="button" variant="ghost" size="sm" icon={<Users />} disabled={pending} onClick={() => void open('members')}>{t('entry.navMembers')}</Button>}
    {invite && <Button type="button" variant="ghost" size="sm" icon={<UserPlus />} title={t('recentProjects.inviteTeammates')} aria-label={t('recentProjects.inviteTeammates')} disabled={pending} onClick={() => void open('invite')} />}
    {failed && <span role="alert">{t('account.openFailed')}</span>}
  </>;
}
