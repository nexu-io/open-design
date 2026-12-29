import { createContext, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import {
  resolveUserAvatarFontSize,
  resolveUserAvatarGlyph,
  resolveUserAvatarMesh,
} from '../../../../shared/user-avatar-mesh';
import type { DesignCommentRecord } from '../providers/design-cloud-client';
import type { DesignActiveViewer, WorkspaceCollabContext } from '../shims/contracts';
import styles from './CommentAvatar.module.css';

interface CommentAvatarContextValue {
  urls: ReadonlyMap<string, string>;
  selfMemberId: string | null;
}

const CommentAvatarContext = createContext<CommentAvatarContextValue>({
  urls: new Map(),
  selfMemberId: null,
});

// Keep profile URLs and self identity local to the current project, separate from saved annotations.
export function CommentAvatarProvider({ context, viewers, children }: {
  context: Pick<WorkspaceCollabContext, 'workspaceMemberId' | 'selfAvatarUrl'>;
  viewers?: readonly DesignActiveViewer[];
  children: ReactNode;
}) {
  const { workspaceMemberId, selfAvatarUrl } = context;
  const value = useMemo<CommentAvatarContextValue>(() => {
    const members = new Map<string, string>();
    for (const viewer of viewers ?? []) {
      if (viewer.memberId && viewer.avatarUrl) members.set(viewer.memberId, viewer.avatarUrl);
    }
    if (workspaceMemberId && selfAvatarUrl) members.set(workspaceMemberId, selfAvatarUrl);
    return {
      urls: members,
      selfMemberId: workspaceMemberId?.trim() || null,
    };
  }, [workspaceMemberId, selfAvatarUrl, viewers]);

  return <CommentAvatarContext.Provider value={value}>{children}</CommentAvatarContext.Provider>;
}

export function CommentAvatar({ author, size = 24 }: {
  author: Pick<DesignCommentRecord, 'authorMemberId' | 'authorDisplayName'>;
  size?: number;
}) {
  const { authorMemberId, authorDisplayName } = author;
  const { urls, selfMemberId } = useContext(CommentAvatarContext);
  const src = urls.get(authorMemberId);
  const trimmedSrc = typeof src === 'string' && src.trim() ? src.trim() : null;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  useEffect(() => {
    setFailedSrc(null);
  }, [trimmedSrc]);

  const showImg = Boolean(trimmedSrc && failedSrc !== trimmedSrc);
  const isSelf = Boolean(selfMemberId && authorMemberId === selfMemberId);
  const seed = authorDisplayName.trim() || authorMemberId;
  const mesh = useMemo(
    () => resolveUserAvatarMesh(seed, { tone: isSelf ? 'self' : 'peer' }),
    [seed, isSelf],
  );
  const glyph = useMemo(() => resolveUserAvatarGlyph(authorDisplayName || authorMemberId), [authorDisplayName, authorMemberId]);
  const glyphFontSize = resolveUserAvatarFontSize(size, glyph.script);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  return (
    <span
      data-slot="avatar"
      data-avatar-kind={showImg ? 'image' : 'silk-mesh'}
      data-avatar-tone={showImg ? undefined : mesh.tone}
      data-avatar-palette={showImg ? undefined : mesh.paletteName}
      className={styles.orb}
      style={{ width: `${size}px`, height: `${size}px` }}
      aria-hidden="true"
    >
      {showImg ? (
        <img
          src={trimmedSrc!}
          alt=""
          className={styles.img}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailedSrc(trimmedSrc)}
        />
      ) : (
        <>
          <svg className={styles.svg} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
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
            className={styles.glyph}
            data-slot="avatar-fallback"
            data-script={glyph.script}
            style={{ fontSize: `${glyphFontSize}px` }}
          >
            {glyph.text}
          </span>
        </>
      )}
    </span>
  );
}
