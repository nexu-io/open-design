import { CloudTooltip } from '../components/cloud/CloudTooltip';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Popover, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import {
  resolveUserAvatarFontSize,
  resolveUserAvatarGlyph,
  resolveUserAvatarMesh,
} from '../../../../shared/user-avatar-mesh';
import type { CollabCloudMemberDirectoryEntry } from '../shims/contracts';
import type { CollabPresenceMember } from './collab-client';
import styles from './PresenceBar.module.css';
import { useT } from '../i18n';

export interface PresenceBarProps {
  members: CollabPresenceMember[];
  /** Max avatars before collapsing into a "+N" chip. */
  max?: number;
  /** The viewer's own member id. Used to keep self first and add online state. */
  selfMemberId?: string;
  /** Current viewer identity. Lets the bar render self before the first heartbeat returns. */
  selfMember?: CollabPresenceMember | null;
  /** Resolve sparse heartbeat member ids through the Workspace directory. */
  resolveMember?: (
    memberId: string,
  ) => CollabCloudMemberDirectoryEntry | null;
}

function PresenceOrb({
  seed,
  label,
  src,
  size,
  isSelf = false,
}: {
  seed: string;
  label?: string;
  src?: string | null;
  size: number;
  isSelf?: boolean;
}) {
  const trimmedSrc = typeof src === 'string' && src.trim() ? src.trim() : null;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  useEffect(() => {
    setFailedSrc(null);
  }, [trimmedSrc]);
  const showImg = Boolean(trimmedSrc && failedSrc !== trimmedSrc);
  const mesh = useMemo(
    () => resolveUserAvatarMesh(seed, { tone: isSelf ? 'self' : 'peer' }),
    [seed, isSelf],
  );
  const glyph = useMemo(() => resolveUserAvatarGlyph(label || seed), [label, seed]);
  const glyphFontSize = resolveUserAvatarFontSize(size, glyph.script);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  if (showImg) {
    return (
      <img
        src={trimmedSrc!}
        alt=""
        className={styles.avatarImg}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        draggable={false}
        onError={() => setFailedSrc(trimmedSrc)}
      />
    );
  }
  return (
    <>
      <svg className={styles.avatarSvg} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
        {mesh.tone === 'self' ? (
          <>
            <defs>
              <linearGradient id={`${uid}-bg`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={mesh.from} />
                <stop offset="100%" stopColor={mesh.to} />
              </linearGradient>
            </defs>
            <rect width="64" height="64" fill={`url(#${uid}-bg)`} />
          </>
        ) : (
          <>
            <defs>
              <linearGradient id={`${uid}-bg`} gradientTransform={`rotate(${mesh.angle} 0.5 0.5)`}>
                <stop offset="0%" stopColor={mesh.from} />
                <stop offset="56%" stopColor={mesh.mid} />
                <stop offset="100%" stopColor={mesh.to} />
              </linearGradient>
              <radialGradient id={`${uid}-m1`} cx={mesh.cx1} cy={mesh.cy1} r="82%">
                <stop offset="0%" stopColor={mesh.to} stopOpacity="0.9" />
                <stop offset="55%" stopColor={mesh.mid} stopOpacity="0.32" />
                <stop offset="100%" stopColor={mesh.mid} stopOpacity="0" />
              </radialGradient>
              <radialGradient id={`${uid}-m2`} cx={mesh.cx2} cy={mesh.cy2} r="76%">
                <stop offset="0%" stopColor={mesh.from} stopOpacity="0.92" />
                <stop offset="100%" stopColor={mesh.from} stopOpacity="0" />
              </radialGradient>
            </defs>
            <rect width="64" height="64" fill={`url(#${uid}-bg)`} />
            <rect width="64" height="64" fill={`url(#${uid}-m1)`} />
            <rect width="64" height="64" fill={`url(#${uid}-m2)`} />
          </>
        )}
      </svg>
      <span
        className={styles.avatarGlyph}
        data-slot="avatar-fallback"
        data-script={glyph.script}
        style={{ fontSize: `${glyphFontSize}px` }}
      >
        {glyph.text}
      </span>
    </>
  );
}

function displayName(
  member: CollabPresenceMember,
): string {
  return member.name?.trim() ?? '';
}

function roleLabel(member: CollabPresenceMember, t: ReturnType<typeof useT>): string {
  switch (member.role) {
    case 'owner':
      return t('collabPresence.roleOwner');
    case 'admin':
      return t('collabPresence.roleAdmin');
    default:
      return t('collabPresence.roleMember');
  }
}

function activityLabel(member: CollabPresenceMember, isSelf: boolean, t: ReturnType<typeof useT>): string {
  const activity = member.activity;
  if (typeof activity === 'string' && activity.trim()) return activity.trim();
  if (
    activity &&
    typeof activity === 'object' &&
    'label' in activity &&
    typeof activity.label === 'string' &&
    activity.label.trim()
  ) {
    return activity.label.trim();
  }
  if (member.filePath?.trim()) {
    return t(isSelf ? 'collabPresence.viewingFileSelf' : 'collabPresence.viewingFileOther', {
      file: member.filePath.trim(),
    });
  }
  return t(isSelf ? 'collabPresence.viewingProjectSelf' : 'collabPresence.viewingProjectOther');
}

/**
 * Presence overlay (presence, the spec): a compact avatar stack of the members
 * currently viewing the shared project. Poll-driven — the set comes from
 * {@link useCollab}; there are no live cursors.
 */
export function PresenceBar({
  members,
  max = 5,
  selfMemberId,
  selfMember = null,
  resolveMember,
}: PresenceBarProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const popoverId = useId();
  const enrich = (member: CollabPresenceMember): CollabPresenceMember => {
    const directoryEntry = resolveMember?.(member.memberId);
    const memberName = member.name?.trim();
    const directoryName = directoryEntry?.displayName.trim();
    const resolvedName = directoryName && directoryName !== member.memberId
      ? directoryName
      : memberName && memberName !== member.memberId
        ? memberName
        : undefined;
    const next = { ...member };
    if (resolvedName) next.name = resolvedName;
    else delete next.name;
    if (directoryEntry) {
      next.role = directoryEntry.role;
      if (!next.avatarUrl && directoryEntry.avatarUrl) next.avatarUrl = directoryEntry.avatarUrl;
    }
    return next;
  };
  const resolvedSelf =
    (selfMember ? enrich(selfMember) : null) ??
    (selfMemberId
      ? enrich(
          members.find((m) => m.memberId === selfMemberId)
          ?? { memberId: selfMemberId },
        )
      : null);
  const enrichedMembers = members.map(enrich);
  const others = resolvedSelf
    ? enrichedMembers.filter((m) => m.memberId !== resolvedSelf.memberId)
    : enrichedMembers;
  // A Team presence id has already passed membership authorization, so a
  // missing directory entry is a transient convergence problem, not a license
  // to expose the transport id or invent a fake "Member" identity. Keep that
  // avatar hidden until the shared directory store resolves it; the store's
  // last-good snapshot keeps already resolved identities visible on failures.
  const ordered = (resolvedSelf ? [resolvedSelf, ...others] : others)
    .filter((member) => Boolean(displayName(member)));

  const shown = ordered.slice(0, max);
  const overflow = ordered.length - shown.length;
  const total = ordered.length;
  const label = t(
    total === 1
      ? (resolvedSelf ? 'collabPresence.ariaWithSelfOne' : 'collabPresence.ariaOne')
      : (resolvedSelf ? 'collabPresence.ariaWithSelf' : 'collabPresence.aria'),
    { count: total },
  );

  // Presence answers "who ELSE is in here". A roster of one, where that one is
  // you, answers nothing — it rendered your own avatar over your own project
  // and captioned it "你正在查看此项目" (acceptance #19). Self still leads the
  // stack the moment anybody else shows up.
  const selfIsAlone = ordered.length === 1 && resolvedSelf?.memberId === ordered[0]?.memberId;
  if (ordered.length === 0 || selfIsAlone) return null;

  return (
    <div
      ref={containerRef}
      className={styles.container}
      role="group"
      aria-label={label}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          aria-controls={popoverId}
          render={
            <Button
              type="button"
              variant="plain"
              data-variant="plain"
              className={styles.bar}
              aria-label={label}
            />
          }
        >
          {shown.map((member, index) => {
            const isSelf = resolvedSelf?.memberId === member.memberId;
            return (
              <CloudTooltip key={member.memberId} label={displayName(member)}>
                <span
                  data-first={index === 0 || undefined}
                  className={styles.avatar}
                  data-role={member.role ?? 'member'}
                  data-self={isSelf ? 'true' : undefined}
                >
                  <PresenceOrb
                    seed={displayName(member) || member.memberId}
                    label={displayName(member)}
                    src={member.avatarUrl}
                    size={24}
                    isSelf={isSelf}
                  />
                </span>
              </CloudTooltip>
            );
          })}
          {overflow > 0 && (
            <CloudTooltip label={t('collabPresence.moreOnline', { count: overflow })}>
              <span className={styles.overflow}>
                +{overflow}
              </span>
            </CloudTooltip>
          )}
        </PopoverTrigger>
        <PopoverContent
          id={popoverId}
          container={containerRef}
          positionMethod="fixed"
          side="bottom"
          align="end"
          sideOffset={10}
          positionerClassName={styles.popoverPositioner}
          className={styles.popover}
          aria-label={t('collabPresence.dialogTitle')}
        >
          <div className={styles.popoverHeader}>
            <strong>{t('collabPresence.dialogTitle')}</strong>
            <span>{t('collabPresence.onlineCount', { count: total })}</span>
          </div>
          <ul className={styles.memberList}>
            {ordered.map((member) => {
              const isSelf = resolvedSelf?.memberId === member.memberId;
              return (
                <li key={member.memberId} className={styles.memberRow}>
                  <span
                    className={styles.rowAvatar}
                    data-role={member.role ?? 'member'}
                    aria-hidden="true"
                  >
                    <PresenceOrb
                      seed={displayName(member) || member.memberId}
                      label={displayName(member)}
                      src={member.avatarUrl}
                      size={30}
                      isSelf={isSelf}
                    />
                    <span className={styles.onlineDot} />
                  </span>
                  <span className={styles.memberText}>
                    <span className={styles.memberName}>
                      {displayName(member)}
                      {isSelf ? <span className={styles.selfBadge}>{t('collabPresence.selfBadge')}</span> : null}
                    </span>
                    <span className={styles.memberMeta}>
                      {roleLabel(member, t)} · {activityLabel(member, isSelf, t)}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </PopoverContent>
      </Popover>
    </div>
  );
}
