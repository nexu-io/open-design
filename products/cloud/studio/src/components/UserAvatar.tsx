import { useEffect, useId, useMemo, useState } from 'react';
import {
  resolveUserAvatarFontSize,
  resolveUserAvatarGlyph,
  resolveUserAvatarMesh,
  type UserAvatarTone,
} from '../../../shared/user-avatar-mesh.ts';
import styles from './UserAvatar.module.css';

export interface UserAvatarProps {
  /** Stable identifier (`displayName`, `email`, or `userId`) for deterministic mesh generation. */
  seed?: string | null;
  /** Optional display text used for the centered initial glyph (defaults to `seed`). */
  label?: string | null;
  /** Optional real profile picture URL; falls back cleanly to the gradient orb + initial on failure. */
  src?: string | null;
  /** `'self'` matches the OpenDesign Desktop Client brand-green gradient; `'peer'` uses deterministic 8-color silk-mesh. */
  tone?: UserAvatarTone;
  /** Pixel diameter of the circular avatar. Omit when controlled externally via CSS `className`. */
  size?: number;
  alt?: string;
  title?: string;
  className?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
  'data-testid'?: string;
}

/**
 * Unified signed-in user avatar for OpenDesign Cloud:
 * 1) Renders the user's real profile image (`src`) when available and loadable.
 * 2) Otherwise renders the Desktop Client brand-green gradient (for `'self'`) or a
 *    contrast-calibrated editorial silk-mesh orb (for `'peer'`) with an optically centered initial.
 */
export function UserAvatar({
  seed,
  label,
  src,
  tone = 'peer',
  size,
  alt = '',
  title,
  className,
  'aria-hidden': ariaHidden = true,
  'data-testid': dataTestId,
}: UserAvatarProps) {
  const trimmedSrc = typeof src === 'string' && src.trim() ? src.trim() : null;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  useEffect(() => {
    setFailedSrc(null);
  }, [trimmedSrc]);

  const showImg = Boolean(trimmedSrc && failedSrc !== trimmedSrc);
  const mesh = useMemo(() => resolveUserAvatarMesh(seed || label, { tone }), [seed, label, tone]);
  const glyph = useMemo(() => resolveUserAvatarGlyph(label ?? seed), [label, seed]);
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');

  const sizeStyle = typeof size === 'number' ? { width: `${size}px`, height: `${size}px` } : undefined;
  const glyphStyle = typeof size === 'number'
    ? { fontSize: `${resolveUserAvatarFontSize(size, glyph.script)}px` }
    : undefined;
  const mergedClass = className ? `${styles.orb} ${className}` : styles.orb;

  return (
    <span
      className={mergedClass}
      style={sizeStyle}
      title={title}
      aria-hidden={ariaHidden}
      data-testid={dataTestId}
      data-avatar-kind={showImg ? 'image' : 'silk-mesh'}
      data-avatar-tone={showImg ? undefined : mesh.tone}
      data-avatar-palette={showImg ? undefined : mesh.paletteName}
    >
      {showImg ? (
        <img
          src={trimmedSrc!}
          alt={alt}
          className={styles.img}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailedSrc(trimmedSrc)}
        />
      ) : (
        <>
          <svg
            className={styles.svg}
            viewBox="0 0 64 64"
            aria-hidden="true"
            focusable="false"
          >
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
            style={glyphStyle}
          >
            {glyph.text}
          </span>
        </>
      )}
    </span>
  );
}
