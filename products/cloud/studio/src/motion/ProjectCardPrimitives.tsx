import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import { useEffect, useState, type ReactNode } from 'react';
import { Menu, MenuItem, MenuSeparator } from '../components/ui/Menu';
import { ensureLocaleNamespaces, useI18n } from '../i18n/I18n';
import { useAccountSummary } from './AccountSettings';
import { canInviteToWorkspace, openTeamInvitePage } from './teamInvite';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { SettingsDialog } from './settingsPrimitives';
import { UserAvatar } from './UserAvatar';
import './studioProjects.css';
import { RiAddLine, RiCheckLine, RiDeleteBinLine, RiEditLine, RiExternalLinkLine, RiGroupLine, RiLink, RiLockLine, RiMoreLine, RiSparklingLine } from 'open-design-ui/icons';

export type ProjectOwnerFallback = {
  name?: string | null;
  avatarUrl?: string | null;
};

export type ProjectCardMenuCallbacks = {
  onOpenInNewTab?: () => void;
  onCopyLink?: () => void;
  onCreateWithProject?: () => void;
  onToggleVisibility?: (nextVisibility: 'private' | 'team') => void;
  onEdit?: () => void;
  onRename?: () => void;
  onDelete?: () => void;
  deleteKind?: 'trash' | 'delete';
  busy?: boolean;
};

export type ProjectCardActionHandlers<T> = {
  onOpenInNewTab?: (project: T) => void;
  onCopyLink?: (project: T) => void;
  onCreateWithProject?: (project: T) => void;
  onToggleVisibility?: (project: T, nextVisibility: 'private' | 'team') => void;
  onEdit?: (project: T) => void;
  onRename?: (project: T) => void;
  onDelete?: (project: T) => void;
  busyId?: string | null;
};

export function buildProjectMenuCallbacks<T extends { id: string }>(
  project: T,
  actions: ProjectCardActionHandlers<T> | undefined,
  deleteKind: 'trash' | 'delete',
): ProjectCardMenuCallbacks | undefined {
  if (!actions) return undefined;
  return {
    busy: actions.busyId === project.id,
    deleteKind,
    onOpenInNewTab: actions.onOpenInNewTab ? () => actions.onOpenInNewTab!(project) : undefined,
    onCopyLink: actions.onCopyLink ? () => actions.onCopyLink!(project) : undefined,
    onCreateWithProject: actions.onCreateWithProject ? () => actions.onCreateWithProject!(project) : undefined,
    onToggleVisibility: actions.onToggleVisibility ? next => actions.onToggleVisibility!(project, next) : undefined,
    onEdit: actions.onEdit ? () => actions.onEdit!(project) : undefined,
    onRename: actions.onRename ? () => actions.onRename!(project) : undefined,
    onDelete: actions.onDelete ? () => actions.onDelete!(project) : undefined,
  };
}

export function ProjectSelectableTileShell({
  selecting,
  canManage,
  canSelect: canSelectProp,
  isSelected,
  onOpen,
  onToggle,
  onQuickToggle,
  onQuickCreate,
  preview,
  caption,
  menu,
}: {
  selecting: boolean;
  canManage: boolean;
  canSelect?: boolean;
  isSelected: boolean;
  onOpen: () => void;
  onToggle?: () => void;
  onQuickToggle?: () => void;
  onQuickCreate?: () => void;
  preview: ReactNode;
  caption: ReactNode;
  menu?: ReactNode;
}) {
  const { locale, t } = useI18n();
  useEffect(() => {
    if (locale && locale !== 'en') void ensureLocaleNamespaces(locale, ['assets']);
  }, [locale]);
  const selectable = canSelectProp ?? canManage;
  const canSelect = selecting && selectable;
  const showHoverCheck = selectable && (selecting || Boolean(onQuickToggle));
  return (
    <div
      className="om-asset-tile om-card"
      data-project-card=""
      data-selectable={selecting ? 'true' : undefined}
      data-selected={isSelected ? 'true' : undefined}
      data-select-disabled={selecting && !selectable ? 'true' : undefined}
    >
      <Button
        variant="plain"
        className="om-nav-item om-asset-open"
        disabled={selecting && !selectable}
        aria-pressed={canSelect ? isSelected : undefined}
        onClick={() => {
          if (selecting) {
            if (canSelect) onToggle?.();
            return;
          }
          onOpen();
        }}
      >
        {preview}
        {caption}
      </Button>
      {showHoverCheck && (
        <Button
          variant="plain"
          type="button"
          className="om-asset-hover-check"
          data-checked={isSelected ? 'true' : undefined}
          data-always-visible={selecting || isSelected ? 'true' : undefined}
          aria-label={isSelected ? t('Deselect asset') : t('Select asset')}
          aria-pressed={isSelected}
          onClick={event => {
            event.stopPropagation();
            if (selecting) onToggle?.();
            else onQuickToggle?.();
          }}
        >
          {isSelected && <RiCheckLine size={13} />}
        </Button>
      )}
      {!selecting && onQuickCreate && (
        <div className="om-asset-cover-cta-frame">
          <div className="om-asset-cover-cta-bar">
            <Button
              size="xs"
              variant="plain"
              type="button"
              className="om-asset-cover-cta-btn"
              data-testid="project-card-quick-create"
              aria-label={t('Create from asset')}
              title={t('Create from asset')}
              onClick={event => {
                event.stopPropagation();
                onQuickCreate();
              }}
            >
              <RiSparklingLine size={12} />
              <span>{t('Create', undefined, 'asset card quick action')}</span>
            </Button>
          </div>
        </div>
      )}
      {!selecting && menu}
    </div>
  );
}

export function ProjectListRowShell({
  title,
  thumb,
  ownerName,
  ownerAvatarUrl,
  isOwner,
  currentUser,
  fallbackLabel,
  timeLabel = '',
  visibility,
  isTeamWorkspace,
  typePill,
  selecting = false,
  canManage = true,
  canSelect: canSelectProp,
  isSelected = false,
  onToggle,
  onOpen,
  menu,
}: {
  title: string;
  thumb: ReactNode;
  ownerName?: string | null;
  ownerAvatarUrl?: string | null;
  isOwner?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  fallbackLabel: string;
  timeLabel?: string;
  visibility?: 'private' | 'team';
  isTeamWorkspace: boolean;
  typePill: string;
  selecting?: boolean;
  canManage?: boolean;
  canSelect?: boolean;
  isSelected?: boolean;
  onToggle?: () => void;
  onOpen: () => void;
  menu?: ReactNode;
}) {
  const { t } = useI18n();
  const isTeamItem = visibility === 'team';
  const selectable = canSelectProp ?? canManage;
  const canSelect = selecting && selectable;
  return (
    <div className="om-asset-list-row om-card" role="listitem" data-selected={canSelect && isSelected ? 'true' : undefined}>
      <Button
        variant="plain"
        className="om-nav-item om-asset-list-open"
        disabled={selecting && !selectable}
        aria-pressed={canSelect ? isSelected : undefined}
        onClick={() => {
          if (selecting) {
            if (canSelect) onToggle?.();
            return;
          }
          onOpen();
        }}
      >
        {canSelect && (
          <span className="om-asset-list-check" data-checked={isSelected || undefined} aria-hidden="true">
            {isSelected && <RiCheckLine size={13} />}
          </span>
        )}
        <span className="om-asset-list-thumb om-media-surface">{thumb}</span>
        <span className="om-asset-list-main">
          <strong title={title}>{title}</strong>
          <ProjectCreatorMeta
            ownerName={ownerName}
            ownerAvatarUrl={ownerAvatarUrl}
            isOwner={isOwner}
            currentUser={currentUser}
            fallbackLabel={fallbackLabel}
            timeLabel={timeLabel}
          />
        </span>
        {isTeamWorkspace && (
          <span className="om-asset-visibility-pill">
            {isTeamItem ? <RiGroupLine size={12} /> : <RiLockLine size={12} />}
            {isTeamItem ? t('Team') : t('Private')}
          </span>
        )}
        <span className="om-asset-type-pill">{typePill}</span>
      </Button>
      {!selecting && menu}
    </div>
  );
}

export function resolveProjectOwner(
  project: { ownerName?: string | null; ownerAvatarUrl?: string | null; isOwner?: boolean },
  currentUser?: ProjectOwnerFallback | null,
): { name: string | null; avatarUrl: string | null; isSelf: boolean } {
  const explicitName = typeof project.ownerName === 'string' && project.ownerName.trim() ? project.ownerName.trim() : null;
  const explicitAvatar =
    typeof project.ownerAvatarUrl === 'string' && project.ownerAvatarUrl.trim() ? project.ownerAvatarUrl.trim() : null;
  const currentName = currentUser?.name?.trim() || null;
  const matchesCurrentUser = Boolean(
    explicitName && currentName && explicitName.toLowerCase() === currentName.toLowerCase(),
  );
  if (explicitName) {
    const isSelf = project.isOwner === true || (project.isOwner !== false && matchesCurrentUser);
    return {
      name: explicitName,
      avatarUrl: explicitAvatar ?? (project.isOwner !== false ? currentUser?.avatarUrl?.trim() || null : null),
      isSelf,
    };
  }
  if (project.isOwner !== false && currentName) {
    return {
      name: currentName,
      avatarUrl: explicitAvatar ?? (currentUser?.avatarUrl?.trim() || null),
      isSelf: true,
    };
  }
  return { name: null, avatarUrl: explicitAvatar, isSelf: false };
}

export function ProjectOwnerAvatar({
  name,
  avatarUrl,
  isSelf = false,
}: {
  name: string;
  avatarUrl?: string | null;
  isSelf?: boolean;
}) {
  return (
    <UserAvatar
      size={18}
      tone={isSelf ? 'self' : 'peer'}
      seed={name}
      src={avatarUrl}
      className="om-project-owner-avatar"
      aria-hidden="true"
    />
  );
}

export function ProjectCreatorMeta({
  ownerName,
  ownerAvatarUrl,
  isOwner,
  currentUser,
  fallbackLabel,
  timeLabel,
}: {
  ownerName?: string | null;
  ownerAvatarUrl?: string | null;
  isOwner?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  fallbackLabel: string;
  timeLabel: string;
}) {
  const owner = resolveProjectOwner({ ownerName, ownerAvatarUrl, isOwner }, currentUser);
  if (!owner.name) {
    return (
      <span className="om-muted om-project-owner-row">
        <span className="om-project-owner-name">{fallbackLabel}</span>
        {timeLabel && <span className="om-project-owner-time">{`· ${timeLabel}`}</span>}
      </span>
    );
  }
  return (
    <span className="om-muted om-project-owner-row" title={owner.name}>
      <ProjectOwnerAvatar name={owner.name} avatarUrl={owner.avatarUrl} isSelf={owner.isSelf} />
      <span className="om-project-owner-name">{owner.name}</span>
      {timeLabel && <span className="om-project-owner-time">{`· ${timeLabel}`}</span>}
    </span>
  );
}

export function ProjectCardCaption({
  title,
  ownerName,
  ownerAvatarUrl,
  isOwner,
  currentUser,
  fallbackLabel,
  timeLabel,
  typePill,
}: {
  title: string;
  ownerName?: string | null;
  ownerAvatarUrl?: string | null;
  isOwner?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  fallbackLabel: string;
  timeLabel: string;
  typePill: string;
}) {
  return (
    <span className="om-asset-tile-caption">
      <strong title={title}>{title}</strong>
      <ProjectCreatorMeta
        ownerName={ownerName}
        ownerAvatarUrl={ownerAvatarUrl}
        isOwner={isOwner}
        currentUser={currentUser}
        fallbackLabel={fallbackLabel}
        timeLabel={timeLabel}
      />
      <span className="om-asset-tile-meta">
        <span className="om-asset-type-pill">{typePill}</span>
      </span>
    </span>
  );
}

export function ProjectCoverVisibilityBadge({
  visibility,
  isTeamWorkspace,
}: {
  visibility?: 'private' | 'team';
  isTeamWorkspace: boolean;
}) {
  const { locale, t } = useI18n();
  if (!isTeamWorkspace) return null;
  const isZh = (locale ?? '').toLowerCase().startsWith('zh');
  const isTeam = visibility === 'team';
  const label = isTeam
    ? (isZh ? '团队' : t('Team'))
    : (isZh ? '仅自己可见' : t('Private'));
  return (
    <span className="om-project-cover-badges" aria-hidden="true">
      <span className="om-project-cover-visibility" data-visibility={isTeam ? 'team' : 'private'}>
        {isTeam ? <RiGroupLine size={11} /> : <RiLockLine size={11} />}
        {label}
      </span>
    </span>
  );
}

export function ProjectCardMoreMenu({
  visibility,
  isTeamWorkspace,
  canToggleVisibility,
  canRename,
  canDelete,
  callbacks,
  variant = 'cover',
}: {
  visibility?: 'private' | 'team';
  isTeamWorkspace: boolean;
  canToggleVisibility: boolean;
  canRename: boolean;
  canDelete: boolean;
  callbacks?: ProjectCardMenuCallbacks;
  variant?: 'cover' | 'list';
}) {
  const { locale, t } = useI18n();
  const isZh = (locale ?? '').toLowerCase().startsWith('zh');
  const cloudMode = useCloudDisklessMode();
  const { account } = useAccountSummary({ eager: false, enabled: false });
  const showInvite = Boolean(cloudMode && canInviteToWorkspace(account));
  const showOpenNewTab = Boolean(callbacks?.onOpenInNewTab);
  const showCopyLink = Boolean(callbacks?.onCopyLink);
  const showCreateWithProject = Boolean(callbacks?.onCreateWithProject);
  const showToggle = Boolean(isTeamWorkspace && canToggleVisibility && callbacks?.onToggleVisibility);
  const editHandler = callbacks?.onEdit ?? callbacks?.onRename;
  const showEdit = Boolean(canRename && editHandler);
  const showDelete = Boolean(canDelete && callbacks?.onDelete);
  if (!showInvite && !showOpenNewTab && !showCopyLink && !showCreateWithProject && !showToggle && !showEdit && !showDelete) return null;

  const isTeam = visibility === 'team';
  const nextVisibility: 'private' | 'team' = isTeam ? 'private' : 'team';
  const visibilityLabel = isTeam
    ? (isZh ? '设为仅自己可见' : 'Make private')
    : (isZh ? '设为团队可见' : 'Share with team');
  const deleteLabel = callbacks?.deleteKind === 'trash'
    ? (isZh ? '移入回收站' : t('Move to trash'))
    : (isZh ? '删除' : t('Delete'));

  return (
    <Menu
      modal={false}
      side="bottom"
      align="end"
      aria-label={t('More actions')}
      className="om-selection-panel om-menu-panel"
      trigger={
        <Button
          size="sm"
          variant="plain"
          type="button"
          disabled={callbacks?.busy}
          className={variant === 'list' ? 'om-asset-list-menu-btn' : 'om-project-card-more'}
          aria-label={t('More actions')}
          onClick={event => event.stopPropagation()}
        ><RiMoreLine size={16} /></Button>
      }
    >
      {showInvite && (
        <MenuItem
          data-testid="project-card-invite-item"
          onClick={() => {
            openTeamInvitePage(account, {
              page: 'home',
              scene: 'my_works',
              area: 'assets_library',
              optionValue: 'invite_teammates_card',
              source: 'project_card',
            });
          }}
        >
          <span className="om-menu-label">
            <RiAddLine size={15} />
            {isZh ? '邀请同事协作' : t('Invite teammates')}
          </span>
        </MenuItem>
      )}
      {showOpenNewTab && (
        <MenuItem onClick={() => callbacks!.onOpenInNewTab!()}>
          <span className="om-menu-label">
            <RiExternalLinkLine size={15} />
            {t('Open in new tab')}
          </span>
        </MenuItem>
      )}
      {showCopyLink && (
        <MenuItem onClick={() => callbacks!.onCopyLink!()}>
          <span className="om-menu-label">
            <RiLink size={15} />
            {t('Copy link')}
          </span>
        </MenuItem>
      )}
      {showCreateWithProject && (
        <MenuItem onClick={() => callbacks!.onCreateWithProject!()}>
          <span className="om-menu-label">
            <RiSparklingLine size={15} />
            {t('Create from asset')}
          </span>
        </MenuItem>
      )}
      {(showInvite || showOpenNewTab || showCopyLink || showCreateWithProject) && (showToggle || showEdit) && <MenuSeparator />}
      {showEdit && (
        <MenuItem onClick={() => editHandler!()}>
          <span className="om-menu-label">
            <RiEditLine size={15} />
            {callbacks?.onEdit ? t('Edit project') : (isZh ? '重命名' : t('Rename'))}
          </span>
        </MenuItem>
      )}
      {showToggle && (
        <MenuItem onClick={() => callbacks!.onToggleVisibility!(nextVisibility)}>
          <span className="om-menu-label">
            {nextVisibility === 'team' ? <RiGroupLine size={15} /> : <RiLockLine size={15} />}
            {visibilityLabel}
          </span>
        </MenuItem>
      )}
      {showDelete && (
        <>
          {(showInvite || showOpenNewTab || showCopyLink || showCreateWithProject || showToggle || showEdit) && <MenuSeparator />}
          <MenuItem tone="danger" onClick={() => callbacks!.onDelete!()}>
            <span className="om-menu-label">
              <RiDeleteBinLine size={15} />
              {deleteLabel}
            </span>
          </MenuItem>
        </>
      )}
    </Menu>
  );
}

export function ProjectEditDialog({
  title,
  initialValue,
  initialVisibility = 'private',
  isTeamWorkspace = false,
  canToggleVisibility = false,
  onInviteTeammates,
  busy = false,
  error = null,
  onClose,
  onSubmit,
}: {
  title: string;
  initialValue: string;
  initialVisibility?: 'private' | 'team';
  isTeamWorkspace?: boolean;
  canToggleVisibility?: boolean;
  onInviteTeammates?: () => void;
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
  onSubmit: (nextTitle: string, nextVisibility?: 'private' | 'team') => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(initialValue);
  const [visibility, setVisibility] = useState<'private' | 'team'>(initialVisibility);
  useEffect(() => {
    setDraft(initialValue);
    setVisibility(initialVisibility);
  }, [initialValue, initialVisibility]);
  const showTeamSwitch = isTeamWorkspace && canToggleVisibility;
  return (
    <SettingsDialog onClose={() => { if (!busy) onClose(); }} title={title}>
      <form
        className="om-asset-action-dialog"
        onSubmit={event => {
          event.preventDefault();
          const trimmed = draft.trim();
          if (trimmed && !busy) {
            onSubmit(trimmed, showTeamSwitch ? visibility : undefined);
          }
        }}
      >
        <label className="om-label">
          <span>{t('Project name')}</span>
          <Input
            autoFocus
            type="text"
            value={draft}
            maxLength={120}
            aria-label={t('Project name')}
            onChange={event => setDraft(event.currentTarget.value)}
          />
        </label>
        <div className="om-project-edit-visibility">
          <span className="om-label-text">{t('Visibility')}</span>
          {showTeamSwitch ? (
            <div className="om-project-visibility-cards" role="radiogroup" aria-label={t('Visibility')}>
              <Button
                variant="plain"
                type="button"
                role="radio"
                aria-checked={visibility === 'private'}
                className="om-project-visibility-option"
                data-selected={visibility === 'private' ? 'true' : undefined}
                disabled={busy}
                onClick={() => setVisibility('private')}
              >
                <span className="om-project-visibility-option-icon"><RiLockLine size={15} /></span>
                <span className="om-project-visibility-option-copy">
                  <strong>{t('Private')}</strong>
                  <span>{t('Only you can view and edit this project.')}</span>
                </span>
                {visibility === 'private' && <RiCheckLine size={15} className="om-visibility-menu-check" />}
              </Button>
              <Button
                variant="plain"
                type="button"
                role="radio"
                aria-checked={visibility === 'team'}
                className="om-project-visibility-option"
                data-selected={visibility === 'team' ? 'true' : undefined}
                disabled={busy}
                onClick={() => setVisibility('team')}
              >
                <span className="om-project-visibility-option-icon"><RiGroupLine size={15} /></span>
                <span className="om-project-visibility-option-copy">
                  <strong>{t('Team shared')}</strong>
                  <span>{t('Visible to members in this team workspace.')}</span>
                </span>
                {visibility === 'team' && <RiCheckLine size={15} className="om-visibility-menu-check" />}
              </Button>
            </div>
          ) : (
            <div className="om-project-private-banner">
              <div className="om-project-private-banner-copy">
                <span className="om-project-private-banner-title">
                  <RiLockLine size={14} />
                  {t('Private project')}
                </span>
                <span className="om-muted">
                  {isTeamWorkspace
                    ? t('Only the project owner can change visibility.')
                    : t('Personal workspace projects are private. Invite teammates to collaborate in a team workspace.')}
                </span>
              </div>
              {!isTeamWorkspace && onInviteTeammates && (
                <Button
                  size="xs"
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    onClose();
                    onInviteTeammates();
                  }}
                >
                  <RiGroupLine size={14} />
                  {t('Invite teammates')}
                </Button>
              )}
            </div>
          )}
        </div>
        {error && <p className="om-asset-action-dialog-error" role="alert">{error}</p>}
        <div className="om-asset-action-dialog-foot">
          <Button size="sm" type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button size="sm" type="submit" variant="primary" loading={busy} disabled={!draft.trim() || busy}>
            {t('Save')}
          </Button>
        </div>
      </form>
    </SettingsDialog>
  );
}

export function ProjectDeleteDialog({
  title,
  description,
  confirmLabel,
  busy = false,
  error = null,
  onClose,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  return (
    <Modal
      open
      size="sm"
      title={title}
      confirmVariant="danger"
      confirmLoading={busy}
      labels={{ cancel: t('Cancel'), confirm: confirmLabel, close: t('Close') }}
      onOpenChange={next => { if (!next && !busy) onClose(); }}
      onConfirm={() => {
        onConfirm();
        return false;
      }}
    >
      <div className="flex flex-col gap-2">
        <p className="m-0 text-text-muted">{description}</p>
        {error && <p className="m-0 text-step-12 text-danger-ink" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
