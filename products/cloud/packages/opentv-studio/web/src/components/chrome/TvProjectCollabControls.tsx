import { use, useEffect, useState } from 'react';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiGroupLine from 'open-design-ui/icons/group-line';
import RiLockLine from 'open-design-ui/icons/lock-line';
import { Button } from 'open-design-ui/button';
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from 'open-design-ui/dropdown';
import { Popover, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import type { ProjectMetadata } from '@shared/types';
import { api } from '../../api/client';
import { isCloud } from '../../api/cloud';
import { PortalContainer } from '../../productRoot';
import { useAppStore } from '../../store/useAppStore';
import { TvUserAvatar } from './TvUserAvatar';

export interface TvActiveViewer {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  role?: 'owner' | 'admin' | 'editor' | 'member' | 'viewer';
}

const HEARTBEAT_INTERVAL_MS = 10_000;

function viewerTone(viewer: TvActiveViewer): 'owner' | 'admin' | 'editor' | 'member' {
  if (viewer.role === 'owner') return 'owner';
  if (viewer.role === 'admin') return 'admin';
  if (viewer.role === 'editor') return 'editor';
  return 'member';
}

function roleLabel(role: TvActiveViewer['role'], isZh: boolean): string {
  switch (role) {
    case 'owner':
      return isZh ? '所有者' : 'Owner';
    case 'admin':
      return isZh ? '管理员' : 'Admin';
    case 'viewer':
      return isZh ? '查看者' : 'Viewer';
    case 'editor':
      return isZh ? '编辑者' : 'Editor';
    default:
      return isZh ? '成员' : 'Member';
  }
}

function TvPresenceAvatar({
  viewer,
  isSelf,
  size = 'sm',
}: {
  viewer: TvActiveViewer;
  isSelf: boolean;
  size?: 'sm' | 'md';
}) {
  const px = size === 'md' ? 30 : 26;
  return (
    <span
      className={size === 'md' ? 'otv-presence-row-avatar' : 'otv-presence-avatar'}
      data-role={viewerTone(viewer)}
      data-self={isSelf ? 'true' : undefined}
      title={viewer.displayName}
      aria-hidden={size === 'md' ? 'true' : undefined}
    >
      <TvUserAvatar
        size={px}
        tone={isSelf ? 'self' : 'peer'}
        seed={viewer.displayName || viewer.userId}
        src={viewer.avatarUrl}
        aria-hidden="true"
      />
      {size === 'md' && <span className="otv-presence-online-dot" aria-hidden="true" />}
    </span>
  );
}

export function TvProjectCollabControls({
  project,
  isZh,
}: {
  project: ProjectMetadata;
  isZh: boolean;
}) {
  const accountStatus = useAppStore((s) => s.accountStatus);
  const portalContainer = use(PortalContainer);
  const [serverSelfUserId, setServerSelfUserId] = useState<string | null>(null);
  const [viewers, setViewers] = useState<TvActiveViewer[]>([]);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const cloudMode = isCloud();
  const isTeamWorkspace =
    accountStatus?.workspaceType === 'team' ||
    project.visibility === 'team' ||
    Boolean(
      accountStatus?.workspaces?.some(
        (ws) => ws.workspaceId === accountStatus.workspaceId && ws.workspaceType === 'team',
      ),
    );
  const selfUserId = serverSelfUserId ?? accountStatus?.userId ?? null;
  const selfName =
    (accountStatus as { displayName?: string } | null)?.displayName?.trim() ||
    accountStatus?.email?.split('@')[0] ||
    '';
  const selfAvatar = (accountStatus as { avatarUrl?: string } | null)?.avatarUrl ?? null;

  const isTeamProject = project.visibility === 'team';
  const presenceActive = Boolean(cloudMode && project.id && isTeamWorkspace && isTeamProject);

  useEffect(() => {
    if (!presenceActive) {
      setViewers([]);
      setPopoverOpen(false);
      return;
    }
    let cancelled = false;
    let inflight = false;

    const beat = async () => {
      if (cancelled || inflight) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      inflight = true;
      try {
        const res = await api.heartbeatProjectPresence(project.id);
        if (!cancelled && typeof res?.selfUserId === 'string' && res.selfUserId) {
          setServerSelfUserId(res.selfUserId);
        }
        if (!cancelled && Array.isArray(res?.viewers)) {
          setViewers(res.viewers);
        }
      } catch {
        // Presence is best-effort.
      } finally {
        inflight = false;
      }
    };

    void beat();
    const timer = window.setInterval(() => void beat(), HEARTBEAT_INTERVAL_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void beat();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [presenceActive, project.id]);

  if (!cloudMode || !isTeamWorkspace) return null;

  const normalized = viewers
    .map((viewer) => {
      const isSelf = Boolean(selfUserId && viewer.userId === selfUserId);
      return {
        ...viewer,
        displayName: viewer.displayName?.trim() || (isSelf ? selfName : ''),
        avatarUrl: viewer.avatarUrl || (isSelf ? selfAvatar : null),
      };
    })
    .filter((viewer) => Boolean(viewer.displayName));

  const selfEntry = selfUserId ? normalized.find((v) => v.userId === selfUserId) ?? null : null;
  const others = selfEntry ? normalized.filter((v) => v.userId !== selfEntry.userId) : normalized;
  const ordered = selfEntry ? [selfEntry, ...others] : others;
  const selfIsAlone = ordered.length === 1 && Boolean(selfEntry && ordered[0]?.userId === selfEntry.userId);
  const showPresence = presenceActive && ordered.length > 0 && !selfIsAlone;
  const shown = ordered.slice(0, 4);
  const overflow = ordered.length - shown.length;

  const isOwner = project.isOwner !== false;
  const visibilityLabel = isTeamProject
    ? isZh ? '团队' : 'Team'
    : isZh ? '仅自己可见' : 'Private';

  const handleChangeVisibility = async (next: 'private' | 'team') => {
    if (busy || (next === 'team') === isTeamProject) return;
    setBusy(true);
    try {
      const updated = await api.updateProjectVisibility(project.id, next);
      const nextVis = updated.visibility ?? next;
      useAppStore.setState((state) => ({
        projects: state.projects.map((item) =>
          item.id === project.id ? { ...item, visibility: nextVis } : item,
        ),
      }));
      if (nextVis === 'private') {
        setViewers([]);
        setPopoverOpen(false);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="otv-collab-group">
      {showPresence && (
        <div
          className="otv-presence-container"
          role="group"
          aria-label={isZh ? `${ordered.length} 人正在查看此项目` : `${ordered.length} people viewing this project`}
        >
          <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="plain"
                  className="otv-presence-trigger"
                  data-testid="tv-presence-trigger"
                >
                  {shown.map((viewer) => (
                    <TvPresenceAvatar
                      key={viewer.userId}
                      viewer={viewer}
                      isSelf={Boolean(selfUserId && viewer.userId === selfUserId)}
                    />
                  ))}
                  {overflow > 0 && (
                    <span className="otv-presence-overflow">+{overflow}</span>
                  )}
                </Button>
              }
            />
            <PopoverContent
              placement="bottom-end"
              arrow={false}
              sideOffset={8}
              container={portalContainer}
              positionerClassName="otv-od-positioner"
              className="otv-presence-popover"
              data-testid="tv-presence-popover"
            >
              <div className="otv-presence-popover-header">
                <strong>{isZh ? '正在查看' : 'Viewing now'}</strong>
                <span>{isZh ? `${ordered.length} 人在线` : `${ordered.length} online`}</span>
              </div>
              <ul className="otv-presence-list">
                {ordered.map((viewer) => {
                  const isSelf = Boolean(selfUserId && viewer.userId === selfUserId);
                  return (
                    <li key={viewer.userId} className="otv-presence-row">
                      <TvPresenceAvatar viewer={viewer} isSelf={isSelf} size="md" />
                      <div className="otv-presence-row-text">
                        <span className="otv-presence-row-name">
                          <span className="otv-presence-row-title">{viewer.displayName}</span>
                          {isSelf && <span className="otv-presence-self-tag">{isZh ? '我' : 'You'}</span>}
                          <span className="otv-presence-role-tag">{roleLabel(viewer.role, isZh)}</span>
                        </span>
                        <span className="otv-presence-row-activity">
                          {isZh
                            ? isSelf
                              ? '你正在查看此项目'
                              : '正在查看此项目'
                            : isSelf
                              ? 'You are viewing this project'
                              : 'Viewing this project'}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </PopoverContent>
          </Popover>
        </div>
      )}

      {isOwner ? (
        <Dropdown>
          <DropdownTrigger
            render={
              <Button
                type="button"
                variant="plain"
                className="otv-visibility-pill"
                data-visibility={isTeamProject ? 'team' : 'private'}
                disabled={busy}
                data-testid="tv-visibility-control"
              >
                {isTeamProject ? <RiGroupLine size={13} aria-hidden="true" /> : <RiLockLine size={13} aria-hidden="true" />}
                <span>{visibilityLabel}</span>
              </Button>
            }
          />
          <DropdownContent
            container={portalContainer}
            placement="bottom-end"
            positionerClassName="otv-od-positioner"
            className="otv-visibility-menu"
          >
            <DropdownItem
              icon={<RiGroupLine size={14} aria-hidden="true" />}
              disabled={busy}
              onClick={() => void handleChangeVisibility('team')}
            >
              <span className="otv-visibility-item-row">
                <span>{isZh ? '团队可见' : 'Team'}</span>
                {isTeamProject && <RiCheckLine size={14} aria-hidden="true" />}
              </span>
            </DropdownItem>
            <DropdownItem
              icon={<RiLockLine size={14} aria-hidden="true" />}
              disabled={busy}
              onClick={() => void handleChangeVisibility('private')}
            >
              <span className="otv-visibility-item-row">
                <span>{isZh ? '仅自己可见' : 'Private'}</span>
                {!isTeamProject && <RiCheckLine size={14} aria-hidden="true" />}
              </span>
            </DropdownItem>
          </DropdownContent>
        </Dropdown>
      ) : (
        <span
          className="otv-visibility-pill"
          data-visibility={isTeamProject ? 'team' : 'private'}
          data-readonly="true"
          title={isZh ? '仅项目创建者可修改可见范围' : 'Only the owner can change visibility'}
          data-testid="tv-visibility-control"
        >
          {isTeamProject ? <RiGroupLine size={13} aria-hidden="true" /> : <RiLockLine size={13} aria-hidden="true" />}
          <span>{visibilityLabel}</span>
        </span>
      )}
    </div>
  );
}
