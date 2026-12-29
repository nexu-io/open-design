import { memo, useEffect, useState } from 'react';
import {
  GAME_AVATAR_BACKDROPS,
  PIXEL_AVATAR_LABELS,
  PLAYFUL_CHARACTER_AVATAR_IDS,
  pixelSpriteRects,
  pixelSpriteViewBox,
  type GameAvatarBackdrop,
  type GamePixelAvatarId,
} from '../../../../shared/game-pixel-sprites';
import type { HtmlCommunityCategory } from '../../../../shared/html-community';
import { RemixIcon } from '../../icons/RemixIcons';

export type AvatarTone = 'violet' | 'cyan' | 'amber' | 'emerald' | 'rose' | 'blue';
const AVATAR_TONES: readonly AvatarTone[] = ['violet', 'cyan', 'amber', 'emerald', 'rose', 'blue'];

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export type PixelAvatarSpec = {
  avatarId: GamePixelAvatarId;
  backdrop: GameAvatarBackdrop;
};

export function pixelAvatarForSeed(seed: string): PixelAvatarSpec {
  const positive = hashSeed(seed || 'creator');
  return {
    avatarId: PLAYFUL_CHARACTER_AVATAR_IDS[positive % PLAYFUL_CHARACTER_AVATAR_IDS.length]!,
    backdrop: GAME_AVATAR_BACKDROPS[(positive >>> 4) % GAME_AVATAR_BACKDROPS.length]!,
  };
}

/**
 * Assign collision-free playful pixel characters and backdrop tones to unique authors in priority order.
 * Cycles smoothly once all 22 characters / 6 backdrops have been used, ensuring Hero stacks,
 * Creators lists, and top feed cards never display duplicate sprites side-by-side.
 */
export function assignUniquePixelAvatars(authorIds: readonly string[]): Map<string, PixelAvatarSpec> {
  const assigned = new Map<string, PixelAvatarSpec>();
  const usedSprites = new Set<GamePixelAvatarId>();
  const usedBackdrops = new Set<GameAvatarBackdrop>();

  for (const rawId of authorIds) {
    const id = rawId.trim();
    if (!id || assigned.has(id)) continue;

    if (usedSprites.size >= PLAYFUL_CHARACTER_AVATAR_IDS.length) usedSprites.clear();
    if (usedBackdrops.size >= GAME_AVATAR_BACKDROPS.length) usedBackdrops.clear();

    const h = hashSeed(id);
    const startSprite = h % PLAYFUL_CHARACTER_AVATAR_IDS.length;
    let avatarId = PLAYFUL_CHARACTER_AVATAR_IDS[startSprite]!;
    for (let offset = 0; offset < PLAYFUL_CHARACTER_AVATAR_IDS.length; offset += 1) {
      const candidate = PLAYFUL_CHARACTER_AVATAR_IDS[(startSprite + offset) % PLAYFUL_CHARACTER_AVATAR_IDS.length]!;
      if (!usedSprites.has(candidate)) {
        avatarId = candidate;
        break;
      }
    }

    const startBackdrop = (h >>> 4) % GAME_AVATAR_BACKDROPS.length;
    let backdrop = GAME_AVATAR_BACKDROPS[startBackdrop]!;
    for (let offset = 0; offset < GAME_AVATAR_BACKDROPS.length; offset += 1) {
      const candidate = GAME_AVATAR_BACKDROPS[(startBackdrop + offset) % GAME_AVATAR_BACKDROPS.length]!;
      if (!usedBackdrops.has(candidate)) {
        backdrop = candidate;
        break;
      }
    }

    usedSprites.add(avatarId);
    usedBackdrops.add(backdrop);
    assigned.set(id, { avatarId, backdrop });
  }

  return assigned;
}

export const CATEGORY_VISUAL_META: Record<
  HtmlCommunityCategory,
  { label: string; fillIcon: string; lineIcon: string }
> = {
  games: { label: 'Games & Playables', fillIcon: 'gamepad-fill', lineIcon: 'gamepad-line' },
  'web-apps': { label: 'Web & Mobile Apps', fillIcon: 'layout-2-fill', lineIcon: 'layout-2-line' },
  'decks-reports': { label: 'Decks & Reports', fillIcon: 'slideshow-fill', lineIcon: 'slideshow-line' },
  'tools-dashboards': { label: 'Tools & Dashboards', fillIcon: 'bar-chart-fill', lineIcon: 'bar-chart-box-line' },
  'motion-3d': { label: 'Motion & 3D', fillIcon: 'sparkling-fill', lineIcon: 'sparkling-line' },
  other: { label: 'Other HTML', fillIcon: 'code-s-slash-fill', lineIcon: 'code-s-slash-line' },
};

export function formatCompactMetric(value: number): string {
  const n = Math.max(0, Math.round(value));
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return m >= 10 ? `${Math.round(m)}M` : `${m.toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (n >= 10_000) {
    return `${Math.round(n / 1000)}k`;
  }
  if (n >= 1000) {
    return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(n);
}

export function formatRelativeTime(ts: number, locale: string): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diffDays = Math.floor((Date.now() - ts) / 86_400_000);
  try {
    if (diffDays >= 0 && diffDays <= 14 && typeof Intl.RelativeTimeFormat === 'function') {
      return new Intl.RelativeTimeFormat(locale || 'en', { numeric: 'auto', style: 'short' }).format(-diffDays, 'day');
    }
    return new Intl.DateTimeFormat(locale || 'en', { month: 'short', day: 'numeric' }).format(new Date(ts));
  } catch {
    // fail-open: invalid locale tags degrade to empty relative timestamp
    return '';
  }
}

export function avatarToneFor(seed: string): AvatarTone {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return AVATAR_TONES[(h >>> 0) % AVATAR_TONES.length]!;
}

function isOfficialStudioAuthor(authorId: string): boolean {
  return authorId === 'opendesign-library' || authorId === 'opendesign-explore';
}

function isSafeAvatarUrl(value?: string | null): value is string {
  return Boolean(value && /^(?:\/|https?:\/\/|data:image\/)/i.test(value.trim()));
}

export const CreatorAvatar = memo(function CreatorAvatar({
  authorId,
  authorName,
  avatarUrl,
  avatarSpec,
  size = 'sm',
  stacked = false,
}: {
  authorId: string;
  authorName: string;
  avatarUrl?: string | null;
  avatarSpec?: PixelAvatarSpec | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  stacked?: boolean;
}) {
  const normalizedUrl = isSafeAvatarUrl(avatarUrl) ? avatarUrl.trim() : null;
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [normalizedUrl]);

  const { avatarId, backdrop } = avatarSpec ?? pixelAvatarForSeed(authorId || authorName || 'creator');
  const rects = pixelSpriteRects(avatarId);
  const viewBox = pixelSpriteViewBox(avatarId);
  const official = isOfficialStudioAuthor(authorId);
  const showImage = Boolean(normalizedUrl && !imgFailed);

  return (
    <span
      className="om-html-avatar-wrap"
      data-size={size}
      data-stacked={stacked || undefined}
      aria-hidden="true"
    >
      <span
        className="om-html-avatar"
        data-backdrop={backdrop}
        data-size={size}
        data-avatar-id={showImage ? undefined : avatarId}
        title={showImage ? authorName : PIXEL_AVATAR_LABELS[avatarId]}
      >
        {showImage ? (
          <img
            src={normalizedUrl!}
            alt=""
            className="om-html-avatar-img"
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <svg
            className="om-html-avatar-svg"
            viewBox={viewBox}
            preserveAspectRatio="xMidYMid meet"
            shapeRendering="crispEdges"
          >
            {rects.map(rect => (
              <rect
                key={`${rect.y}-${rect.x}`}
                x={rect.x}
                y={rect.y}
                width={rect.w}
                height={1}
                fill={rect.fill}
              />
            ))}
          </svg>
        )}
      </span>
      {official && !stacked && size !== 'lg' && (
        <span className="om-html-avatar-verified">
          <RemixIcon name="shield-check-fill" size={size === 'md' ? 11 : 9} />
        </span>
      )}
    </span>
  );
});
