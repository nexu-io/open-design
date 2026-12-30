import { useEffect, useId, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import type {
  HtmlCommunityCategory,
  HtmlCommunityItem,
  HtmlCommunitySortMode,
  HtmlRecommendReason,
} from '../../../../shared/html-community';
import { localizedHtmlAuthorPath, localizedHtmlCommunityPath } from '../../../../shared/localized-html-community';
import { Menu, MenuItem, MenuSeparator } from '../../components/ui/Menu';
import { Skeleton } from '../../components/ui/Skeleton';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import {
  claimHtmlCardAudio,
  hasRichHtmlVisual,
  HtmlItemThumb,
  releaseHtmlCardAudio,
  resolveHtmlVideoSrc,
} from './HtmlItemThumb';
import { localizeHtmlItem } from './htmlCommunityClient';
import {
  CATEGORY_VISUAL_META,
  CreatorAvatar,
  formatCompactMetric,
  formatRelativeTime,
  type PixelAvatarSpec,
} from './htmlCommunityVisuals';
import { useHtmlCommunityLayout } from './htmlCommunityLayout';

const REASON_META: Partial<Record<HtmlRecommendReason, { label: string; icon: string }>> = {
  followed_category: { label: 'Followed category', icon: 'apps-2-line' },
  followed_topic: { label: 'Topic match', icon: 'fire-line' },
  followed_author: { label: 'Followed creator', icon: 'user-3-line' },
  similar_to_remixed: { label: 'Similar to your remixes', icon: 'sparkling-fill' },
  similar_to_liked: { label: 'Based on your likes', icon: 'thumb-up-line' },
  similar_to_viewed: { label: 'Based on your recent views', icon: 'eye-line' },
};

export function partitionSpotlightItems(
  items: HtmlCommunityItem[],
  enabled: boolean,
  firstPageSize: number,
): { spotlightItems: HtmlCommunityItem[]; feedItems: HtmlCommunityItem[] } {
  if (!enabled) return { spotlightItems: [], feedItems: items };
  const picked: HtmlCommunityItem[] = [];
  const pickedIds = new Set<string>();
  const usedCats = new Set<HtmlCommunityCategory>();
  const usedAuthors = new Set<string>();
  const firstPage = items.slice(0, firstPageSize);
  const rich = firstPage.filter(hasRichHtmlVisual);
  const pool = rich.length >= 3 ? rich : firstPage;
  const pickPass = (allow: (c: HtmlCommunityItem) => boolean) => {
    for (const c of pool) {
      if (picked.length >= 3) break;
      if (pickedIds.has(c.id) || !allow(c)) continue;
      picked.push(c);
      pickedIds.add(c.id);
      usedCats.add(c.category);
      usedAuthors.add(c.authorId);
    }
  };
  pickPass(c => (c.moderationStatus === 'featured' || rich.length < 3) && !usedCats.has(c.category) && !usedAuthors.has(c.authorId));
  pickPass(c => !usedAuthors.has(c.authorId));
  pickPass(() => true);
  return { spotlightItems: picked, feedItems: items.filter(item => !pickedIds.has(item.id)) };
}

export function HtmlCardSkeleton() {
  const layout = useHtmlCommunityLayout();
  return (
    <article className="om-html-card om-html-card-skeleton" aria-hidden="true">
      <div className="om-html-thumb-stage"><Skeleton className="om-html-skeleton-thumb" /></div>
      <div className="om-html-card-body">
        <Skeleton className="om-html-skeleton-title" />
        <Skeleton className="om-html-skeleton-desc" />
        {layout === 'standalone' && (
          <div className="om-html-skeleton-chips">
            <Skeleton className="om-html-skeleton-chip" />
            <Skeleton className="om-html-skeleton-chip" />
          </div>
        )}
        <div className="om-html-skeleton-actions">
          <div className="om-html-skeleton-meta-author">
            <Skeleton className="om-html-skeleton-avatar" />
            <Skeleton className="om-html-skeleton-author" />
          </div>
          <Skeleton className="om-html-skeleton-btn" />
        </div>
      </div>
    </article>
  );
}

export function HtmlFeedLoadingSkeleton({
  showSpotlight,
  hideSpotlightHeading = false,
  gridCount,
}: {
  showSpotlight: boolean;
  hideSpotlightHeading?: boolean;
  gridCount: number;
}) {
  const { t } = useI18n();
  return (
    <div className="grid gap-6" role="status" aria-busy="true" aria-label={t('Personalizing your HTML feed…')}>
      {showSpotlight && (
        <section className="om-html-spotlight" aria-hidden="true">
          {!hideSpotlightHeading && (
            <div className="om-html-section-head"><Skeleton className="om-html-skeleton-section-title" /></div>
          )}
          <div className="om-html-spotlight-grid">
            {Array.from({ length: 3 }, (_, idx) => <HtmlCardSkeleton key={`sk-spot-${idx}`} />)}
          </div>
        </section>
      )}
      <div className="om-html-grid">
        {Array.from({ length: gridCount }, (_, idx) => <HtmlCardSkeleton key={`sk-init-${idx}`} />)}
      </div>
    </div>
  );
}

type HtmlCommunityCardProps = {
  item: HtmlCommunityItem;
  variant: 'spotlight' | 'feed';
  liked: boolean;
  saved: boolean;
  followedAuthor: boolean;
  activeTopic: string;
  sort: HtmlCommunitySortMode;
  avatarSpec?: PixelAvatarSpec;
  onOpenDetail: (id: string, comments?: boolean) => void;
  onToggleTopic: (tag: string) => void;
  onQuickLike: (item: HtmlCommunityItem) => void;
  onQuickBookmark: (item: HtmlCommunityItem) => void;
  onRemix: (item: HtmlCommunityItem) => void;
  onCopyLink: (item: HtmlCommunityItem) => void;
  onToggleFollowAuthor: (authorId: string) => void;
  onNotInterested: (item: HtmlCommunityItem) => void;
};

export function HtmlCommunityCard({
  item,
  variant,
  liked,
  saved,
  followedAuthor,
  activeTopic,
  sort,
  avatarSpec,
  onOpenDetail,
  onToggleTopic,
  onQuickLike,
  onQuickBookmark,
  onRemix,
  onCopyLink,
  onToggleFollowAuthor,
  onNotInterested,
}: HtmlCommunityCardProps) {
  const { t, locale } = useI18n();
  const localized = localizeHtmlItem(item, locale);
  const reasonMeta = sort === 'for_you' && item.recommendReason ? REASON_META[item.recommendReason] : undefined;
  const catMeta = CATEGORY_VISUAL_META[item.category];
  const relTime = formatRelativeTime(item.publishedAt || item.createdAt, locale);

  return (
    <article className={variant === 'spotlight' ? 'om-html-spotlight-card' : 'om-html-card'}>
      <div className="om-html-thumb-stage">
        <Button
          type="button"
          variant="plain"
          className="om-html-card-thumb"
          aria-label={t('Preview {title}', { title: localized.title })}
          onClick={() => onOpenDetail(item.slug || item.id)}
        >
          <HtmlItemThumb item={item} title={localized.title} />
        </Button>
        <div className="om-html-card-thumb-overlay">
          <span className="om-html-cat-badge" data-category={item.category}>
            <span className="om-html-cat-badge-icon" aria-hidden="true"><RemixIcon name={catMeta.fillIcon} size={12} /></span>
            <span>{t(catMeta.label)}</span>
          </span>
          {item.moderationStatus === 'featured' && (
            <span className="om-html-featured-badge">
              <RemixIcon name="sparkling-fill" size={11} />
              <span>{t('Featured')}</span>
            </span>
          )}
        </div>
      </div>

      <div className="om-html-card-body">
        <a
          href={localizedHtmlCommunityPath(locale, item.slug || item.id)}
          className="om-html-card-head-btn"
          onClick={e => {
            if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
              e.preventDefault();
              onOpenDetail(item.slug || item.id);
            }
          }}
        >
          <div className="om-html-card-head">
            <h3 className="om-html-card-title" title={localized.title}>
              {localized.title}
            </h3>
            {localized.description && <p className="om-html-card-desc">{localized.description}</p>}
          </div>
        </a>

        <div className="om-html-card-subline">
          <span className="om-html-card-cat-text">{t(catMeta.label)}</span>
          {reasonMeta && (
            <>
              <span className="om-html-card-subline-dot" aria-hidden="true">·</span>
              <span className="om-html-card-reason-note">{t(reasonMeta.label)}</span>
            </>
          )}
        </div>

        {item.tags.length > 0 && (
          <div className="om-html-card-tags">
            {item.tags.slice(0, 3).map(tag => (
              <Button
                key={tag}
                type="button"
                variant="plain"
                className="om-html-card-tag"
                data-active={activeTopic === tag || undefined}
                aria-pressed={activeTopic === tag}
                onClick={() => onToggleTopic(tag)}
              >
                #{tag}
              </Button>
            ))}
          </div>
        )}

        <div className="om-html-card-meta">
          <a className="om-html-card-author" href={localizedHtmlAuthorPath(locale, item.authorId)}>
            <CreatorAvatar
              authorId={item.authorId}
              authorName={item.authorName}
              avatarUrl={item.authorAvatar}
              avatarSpec={avatarSpec}
              size="xs"
            />
            <span className="om-html-author-name" title={item.authorHandle || item.authorName}>
              {item.authorName}
            </span>
          </a>
          <span className="om-html-card-meta-right">
            <span className="om-html-view-stat" title={t('Total Views & Plays')}>
              <RemixIcon name="eye-line" size={12} />
              <span>{formatCompactMetric(item.stats.views + item.stats.plays)}</span>
            </span>
            {relTime && <span className="om-html-card-date">{relTime}</span>}
          </span>
        </div>

        <div className="om-html-card-actions">
          <div className="om-html-card-metrics">
            <Button
              type="button"
              variant="plain"
              className="om-html-stat-btn"
              data-kind="like"
              data-active={liked || undefined}
              aria-label={t('Like')}
              onClick={() => onQuickLike(item)}
            >
              <RemixIcon name={liked ? 'thumb-up-fill' : 'thumb-up-line'} size={13} />
              <span>{formatCompactMetric(item.stats.likes)}</span>
            </Button>
            <Button
              type="button"
              variant="plain"
              className="om-html-stat-btn"
              data-kind="comment"
              aria-label={t('Comments ({count})', { count: item.stats.comments })}
              onClick={() => onOpenDetail(item.slug || item.id, true)}
            >
              <RemixIcon name="chat-1-line" size={13} />
              <span>{formatCompactMetric(item.stats.comments)}</span>
            </Button>
          </div>

          <span className="om-html-card-action-spacer" />

          <IconButton
            type="button"
            size="sm"
            variant="plain"
            className="om-html-bookmark-btn"
            data-active={saved || undefined}
            aria-label={t(saved ? 'Saved' : 'Save')}
            onClick={() => onQuickBookmark(item)}
            icon={<RemixIcon name={saved ? 'bookmark-fill' : 'bookmark-line'} size={14} />}
          />

          {item.allowRemix ? (
            <Button type="button" size="sm" variant="plain" className="om-html-card-remix-btn" onClick={() => onRemix(item)}>
              <RemixIcon name="sparkling-line" size={13} />
              <span>{t('Remix')}</span>
              {item.stats.remixes > 0 && (
                <span className="om-html-remix-count">{formatCompactMetric(item.stats.remixes)}</span>
              )}
            </Button>
          ) : (
            <Button type="button" size="sm" variant="plain" className="om-html-card-primary-btn" onClick={() => onOpenDetail(item.slug || item.id)}>
              <RemixIcon name="play-circle-line" size={13} />
              <span>{t('Open')}</span>
            </Button>
          )}

          <Menu
            align="end"
            aria-label={t('More actions')}
            trigger={
              <IconButton
                type="button"
                size="sm"
                variant="plain"
                className="om-html-card-more-btn"
                aria-label={t('More actions')}
                icon={<RemixIcon name="more-line" size={14} />}
              />
            }
          >
            <MenuItem icon={<RemixIcon name="play-circle-line" size={14} />} onClick={() => onOpenDetail(item.slug || item.id)}>
              {t('Open')}
            </MenuItem>
            <MenuItem
              icon={<RemixIcon name={saved ? 'bookmark-fill' : 'bookmark-line'} size={14} />}
              onClick={() => onQuickBookmark(item)}
            >
              {t(saved ? 'Saved' : 'Save')}
            </MenuItem>
            <MenuItem icon={<RemixIcon name="link" size={14} />} onClick={() => onCopyLink(item)}>
              {t('Copy share link')}
            </MenuItem>
            <MenuItem icon={<RemixIcon name="user-3-line" size={14} />} onClick={() => onToggleFollowAuthor(item.authorId)}>
              {followedAuthor ? t('Unfollow creator') : t('Follow creator')}
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={<RemixIcon name="eye-off-line" size={14} />} onClick={() => onNotInterested(item)}>
              {t('Not interested')}
            </MenuItem>
          </Menu>
        </div>
      </div>
    </article>
  );
}

export function HtmlWorkspaceCard({
  item,
  variant,
  liked,
  saved,
  followedAuthor,
  sort,
  avatarSpec,
  onOpenDetail,
  onQuickLike,
  onQuickBookmark,
  onRemix,
  onCopyLink,
  onToggleFollowAuthor,
  onNotInterested,
}: HtmlCommunityCardProps) {
  const { t, locale } = useI18n();
  const audioOwnerId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const [muted, setMuted] = useState(true);
  const videoSrc = resolveHtmlVideoSrc(item);
  const [videoAvailable, setVideoAvailable] = useState(Boolean(videoSrc));
  const hasVideoSound = videoAvailable && Boolean(videoSrc);
  const localized = localizeHtmlItem(item, locale);
  const reasonMeta = sort === 'for_you' && item.recommendReason ? REASON_META[item.recommendReason] : undefined;
  const catMeta = CATEGORY_VISUAL_META[item.category];
  const relTime = formatRelativeTime(item.publishedAt || item.createdAt, locale);

  useEffect(() => {
    setVideoAvailable(Boolean(videoSrc));
    setMuted(true);
  }, [item.id, videoSrc]);

  useEffect(() => () => {
    releaseHtmlCardAudio(audioOwnerId);
  }, [audioOwnerId]);

  const handleOpenDetail = (id: string, comments?: boolean) => {
    if (!muted) {
      setMuted(true);
      releaseHtmlCardAudio(audioOwnerId);
    }
    onOpenDetail(id, comments);
  };

  const handleToggleSound = () => {
    setMuted(prev => {
      const next = !prev;
      if (!next) {
        claimHtmlCardAudio(audioOwnerId, () => setMuted(true));
      } else {
        releaseHtmlCardAudio(audioOwnerId);
      }
      return next;
    });
  };

  return (
    <article
      className={variant === 'spotlight' ? 'om-html-spotlight-card' : 'om-html-card'}
      data-menu-open={menuOpen || undefined}
    >
      <div className="om-html-thumb-stage">
        <Button
          type="button"
          variant="plain"
          className="om-html-card-thumb"
          aria-label={t('Preview {title}', { title: localized.title })}
          onClick={() => handleOpenDetail(item.slug || item.id)}
        >
          <HtmlItemThumb
            item={item}
            title={localized.title}
            muted={muted}
            onVideoUnavailable={() => setVideoAvailable(false)}
          />
        </Button>
        <div className="om-html-card-thumb-overlay">
          <span className="om-html-cat-badge" data-category={item.category}>
            <span className="om-html-cat-badge-icon" aria-hidden="true"><RemixIcon name={catMeta.fillIcon} size={12} /></span>
            <span>{t(catMeta.label)}</span>
          </span>
          <div className="om-html-card-thumb-overlay-end">
            {item.moderationStatus === 'featured' && (
              <span className="om-html-featured-badge">
                <RemixIcon name="sparkling-fill" size={11} />
                <span>{t('Featured')}</span>
              </span>
            )}
            <IconButton
              type="button"
              size="sm"
              variant="plain"
              className="om-html-bookmark-btn"
              data-active={saved || undefined}
              aria-label={t(saved ? 'Saved' : 'Save')}
              onClick={() => onQuickBookmark(item)}
              icon={<RemixIcon name={saved ? 'bookmark-fill' : 'bookmark-line'} size={14} />}
            />
          </div>
        </div>
        <div className="om-html-card-actions" data-menu-open={menuOpen || undefined}>
          <div className="om-html-card-metrics">
            {hasVideoSound && (
              <IconButton
                type="button"
                size="sm"
                variant="plain"
                className="om-html-sound-btn"
                data-active={!muted || undefined}
                aria-label={t(muted ? 'Unmute' : 'Mute')}
                aria-pressed={!muted}
                title={t(muted ? 'Unmute' : 'Mute')}
                onClick={handleToggleSound}
                icon={<RemixIcon name={muted ? 'volume-mute-line' : 'volume-up-line'} size={14} />}
              />
            )}
            <Button
              type="button"
              variant="plain"
              className="om-html-stat-btn"
              data-kind="like"
              data-active={liked || undefined}
              aria-label={t('Like')}
              onClick={() => onQuickLike(item)}
            >
              <RemixIcon name={liked ? 'thumb-up-fill' : 'thumb-up-line'} size={13} />
              <span>{formatCompactMetric(item.stats.likes)}</span>
            </Button>
            <Button
              type="button"
              variant="plain"
              className="om-html-stat-btn"
              data-kind="comment"
              aria-label={t('Comments ({count})', { count: item.stats.comments })}
              onClick={() => handleOpenDetail(item.slug || item.id, true)}
            >
              <RemixIcon name="chat-1-line" size={13} />
              <span>{formatCompactMetric(item.stats.comments)}</span>
            </Button>
          </div>

          <span className="om-html-card-action-spacer" />

          {item.allowRemix ? (
            <Button type="button" size="sm" variant="plain" className="om-html-card-remix-btn" onClick={() => onRemix(item)}>
              <RemixIcon name="sparkling-line" size={13} />
              <span>{t('Remix')}</span>
              {item.stats.remixes > 0 && (
                <span className="om-html-remix-count">{formatCompactMetric(item.stats.remixes)}</span>
              )}
            </Button>
          ) : (
            <Button type="button" size="sm" variant="plain" className="om-html-card-primary-btn" onClick={() => handleOpenDetail(item.slug || item.id)}>
              <RemixIcon name="play-circle-line" size={13} />
              <span>{t('Open')}</span>
            </Button>
          )}

          <Menu
            open={menuOpen}
            onOpenChange={setMenuOpen}
            align="end"
            aria-label={t('More actions')}
            trigger={
              <IconButton
                type="button"
                size="sm"
                variant="plain"
                className="om-html-card-more-btn"
                aria-label={t('More actions')}
                icon={<RemixIcon name="more-line" size={14} />}
              />
            }
          >
            <MenuItem icon={<RemixIcon name="play-circle-line" size={14} />} onClick={() => handleOpenDetail(item.slug || item.id)}>
              {t('Open')}
            </MenuItem>
            <MenuItem
              icon={<RemixIcon name={saved ? 'bookmark-fill' : 'bookmark-line'} size={14} />}
              onClick={() => onQuickBookmark(item)}
            >
              {t(saved ? 'Saved' : 'Save')}
            </MenuItem>
            <MenuItem icon={<RemixIcon name="link" size={14} />} onClick={() => onCopyLink(item)}>
              {t('Copy share link')}
            </MenuItem>
            <MenuItem icon={<RemixIcon name="user-3-line" size={14} />} onClick={() => onToggleFollowAuthor(item.authorId)}>
              {followedAuthor ? t('Unfollow creator') : t('Follow creator')}
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={<RemixIcon name="eye-off-line" size={14} />} onClick={() => onNotInterested(item)}>
              {t('Not interested')}
            </MenuItem>
          </Menu>
        </div>
      </div>

      <div className="om-html-card-body">
        <a
          href={localizedHtmlCommunityPath(locale, item.slug || item.id)}
          className="om-html-card-head-btn"
          onClick={e => {
            if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
              e.preventDefault();
              handleOpenDetail(item.slug || item.id);
            }
          }}
        >
          <div className="om-html-card-head">
            <h3 className="om-html-card-title" title={localized.title}>
              {localized.title}
            </h3>
            {localized.description && <p className="om-html-card-desc">{localized.description}</p>}
          </div>
        </a>

        {reasonMeta && (
          <div className="om-html-card-subline">
            <span className="om-html-card-reason-note">{t(reasonMeta.label)}</span>
          </div>
        )}

        <div className="om-html-card-meta">
          <a className="om-html-card-author" href={`${localizedHtmlCommunityPath(locale)}?author=${encodeURIComponent(item.authorId)}`}>
            <CreatorAvatar
              authorId={item.authorId}
              authorName={item.authorName}
              avatarUrl={item.authorAvatar}
              avatarSpec={avatarSpec}
              size="xs"
            />
            <span className="om-html-author-name" title={item.authorHandle || item.authorName}>
              {item.authorName}
            </span>
          </a>
          <span className="om-html-card-meta-right">
            <span className="om-html-view-stat" title={t('Total Views & Plays')}>
              <RemixIcon name="eye-line" size={12} />
              <span>{formatCompactMetric(item.stats.views + item.stats.plays)}</span>
            </span>
            {relTime && <span className="om-html-card-date">{relTime}</span>}
          </span>
        </div>
      </div>
    </article>
  );
}
