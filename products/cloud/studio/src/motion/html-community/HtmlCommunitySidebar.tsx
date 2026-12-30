import { Button } from 'open-design-ui/button';
import { useState } from 'react';
import type {
  HtmlCommunityCategory,
  HtmlCommunityHotBoardItem,
  HtmlCommunityHotTopic,
  HtmlCommunityItem,
  HtmlCommunitySuggestedAuthor,
} from '../../../../shared/html-community';
import { localizedHtmlAuthorPath } from '../../../../shared/localized-html-community';
import { Skeleton } from '../../components/ui/Skeleton';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { htmlCoverFit, resolveHtmlCoverSrc } from './HtmlItemThumb';
import {
  CreatorAvatar,
  formatCompactMetric,
  type PixelAvatarSpec,
} from './htmlCommunityVisuals';
import { useHtmlCommunityLayout } from './htmlCommunityLayout';

function LeaderboardRowThumb({
  id,
  title,
  category,
  coverUrl,
  sourceKind,
}: {
  id: string;
  title: string;
  category: HtmlCommunityCategory;
  coverUrl?: string | null;
  sourceKind?: HtmlCommunityItem['sourceKind'];
}) {
  const [broken, setBroken] = useState(false);
  const src = resolveHtmlCoverSrc({ coverUrl: coverUrl ?? null });
  return (
    <span className="om-html-hot-thumb" data-category={category}>
      {src && !broken ? (
        <img src={src} alt={title} loading="lazy" data-fit={htmlCoverFit(sourceKind)} onError={() => setBroken(true)} />
      ) : (
        <CreatorAvatar authorId={id} authorName={title} size="md" />
      )}
    </span>
  );
}

type HtmlCommunitySidebarProps = {
  loadingInitial: boolean;
  hotItems7d: readonly HtmlCommunityHotBoardItem[];
  hotItems30d: readonly HtmlCommunityHotBoardItem[];
  hotTopics: readonly HtmlCommunityHotTopic[];
  suggestedAuthors: readonly HtmlCommunitySuggestedAuthor[];
  activeTopic: string;
  followedTopics: ReadonlySet<string>;
  followedAuthors: ReadonlySet<string>;
  avatarMap: ReadonlyMap<string, PixelAvatarSpec>;
  onSelectItem: (id: string) => void;
  onToggleTopic: (tag: string) => void;
  onToggleFollowAuthor: (authorId: string) => void;
};

export function HtmlCommunitySidebar({
  loadingInitial,
  hotItems7d,
  hotItems30d,
  hotTopics,
  suggestedAuthors,
  activeTopic,
  followedTopics,
  followedAuthors,
  avatarMap,
  onSelectItem,
  onToggleTopic,
  onToggleFollowAuthor,
}: HtmlCommunitySidebarProps) {
  const layout = useHtmlCommunityLayout();
  const { t, locale } = useI18n();
  const [hotWindow, setHotWindow] = useState<'7d' | '30d'>('7d');
  const hotBoard = hotWindow === '7d' ? hotItems7d : hotItems30d;

  return (
    <aside className="om-html-rail" aria-label={t('Discovery sidebar')}>
      <section className="om-html-rail-card">
        <div className="om-html-rail-head">
          <h2 className="om-html-rail-title">
            <RemixIcon name="fire-line" size={15} className="om-html-rail-head-icon" />
            <span>{t('Trending Leaderboard')}</span>
          </h2>
          <div className="om-html-sort-tabs" data-active-window={hotWindow}>
            <span className="om-html-sort-thumb" aria-hidden="true" />
            <Button
              type="button"
              variant="plain"
              className="om-html-sort-tab"
              data-active={hotWindow === '7d' || undefined}
              onClick={() => setHotWindow('7d')}
            >
              7d
            </Button>
            <Button
              type="button"
              variant="plain"
              className="om-html-sort-tab"
              data-active={hotWindow === '30d' || undefined}
              onClick={() => setHotWindow('30d')}
            >
              30d
            </Button>
          </div>
        </div>
        <ul
          key={loadingInitial ? 'loading' : hotWindow}
          className="om-html-hot-list"
          aria-busy={loadingInitial ? true : undefined}
        >
          {loadingInitial
            ? Array.from({ length: 5 }, (_, idx) => (
                <li key={`sk-hot-${idx}`} className="om-html-skeleton-hot-row" aria-hidden="true">
                  <Skeleton className="om-html-skeleton-rank" />
                  <Skeleton className="om-html-skeleton-hot-thumb" />
                  <div className="om-html-skeleton-hot-copy">
                    <Skeleton className="om-html-skeleton-hot-title" />
                    <Skeleton className="om-html-skeleton-hot-sub" />
                  </div>
                  <Skeleton className="om-html-skeleton-metric" />
                </li>
              ))
            : hotBoard.map((entry, idx) => (
                <li key={entry.id}>
                  <Button
                    type="button"
                    variant="plain"
                    className="om-html-hot-row"
                    onClick={() => onSelectItem(entry.id)}
                  >
                    <span className="om-html-hot-rank" data-rank={idx + 1}>{idx + 1}</span>
                    <LeaderboardRowThumb
                      id={entry.id}
                      title={entry.i18n?.[locale]?.title || entry.title}
                      category={entry.category}
                      coverUrl={entry.coverUrl}
                      sourceKind={entry.sourceKind}
                    />
                    <span className="om-html-hot-copy">
                      <span className="om-html-hot-title">{entry.i18n?.[locale]?.title || entry.title}</span>
                      <span className="om-html-hot-sub">
                        <span className="om-html-cat-dot" data-category={entry.category} aria-hidden="true" />
                        <span className="truncate">{entry.authorName}</span>
                      </span>
                    </span>
                    <span className="om-html-hot-metric" data-rank={idx + 1}>
                      <RemixIcon name="fire-line" size={11} className="om-html-hot-metric-icon" />
                      <span>{formatCompactMetric(entry.likes)}</span>
                    </span>
                  </Button>
                </li>
              ))}
        </ul>
      </section>

      {layout === 'standalone' && (
        <section className="om-html-rail-card">
          <div className="om-html-rail-head">
            <h2 className="om-html-rail-title">
              <RemixIcon name="sparkling-line" size={15} className="om-html-rail-head-icon" />
              <span>{t('Topics to Follow')}</span>
            </h2>
          </div>
          <div className="om-html-topic-wrap" aria-busy={loadingInitial ? true : undefined}>
            {loadingInitial
              ? Array.from({ length: 10 }, (_, idx) => (
                  <Skeleton key={`sk-topic-${idx}`} className="om-html-skeleton-topic-pill" />
                ))
              : hotTopics.map(tp => {
                  const followed = followedTopics.has(tp.tag);
                  const active = activeTopic === tp.tag;
                  return (
                    <Button
                      key={tp.tag}
                      type="button"
                      variant="plain"
                      className="om-html-topic-pill"
                      data-followed={followed || undefined}
                      data-active={active || undefined}
                      aria-pressed={active}
                      onClick={() => onToggleTopic(tp.tag)}
                    >
                      {followed && <RemixIcon name="check-line" size={11} />}
                      <span>#{tp.tag}</span>
                      {active && <RemixIcon name="close-line" size={11} />}
                    </Button>
                  );
                })}
          </div>
        </section>
      )}

      <section className="om-html-rail-card">
        <div className="om-html-rail-head">
          <h2 className="om-html-rail-title">
            <RemixIcon name="group-line" size={15} className="om-html-rail-head-icon" />
            <span>{t('Creators')}</span>
          </h2>
        </div>
        <div className={layout === 'workspace' ? 'om-html-author-list' : 'grid gap-2'} aria-busy={loadingInitial ? true : undefined}>
          {loadingInitial
            ? Array.from({ length: 5 }, (_, idx) => (
                <div key={`sk-author-${idx}`} className="om-html-skeleton-author-row" aria-hidden="true">
                  <div className="om-html-author-left">
                    <Skeleton className="om-html-skeleton-avatar-md" />
                    <div className="om-html-skeleton-hot-copy">
                      <Skeleton className="om-html-skeleton-hot-title" />
                      <Skeleton className="om-html-skeleton-hot-sub" />
                    </div>
                  </div>
                  <Skeleton className="om-html-skeleton-follow-pill" />
                </div>
              ))
            : suggestedAuthors.map(author => {
                const isFollowing = followedAuthors.has(author.authorId);
                return (
                  <div key={author.authorId} className="om-html-author-row">
                    <a
                      className="om-html-author-left group"
                      href={localizedHtmlAuthorPath(locale, author.authorId)}
                      aria-label={author.authorName}
                    >
                      <CreatorAvatar
                        authorId={author.authorId}
                        authorName={author.authorName}
                        avatarUrl={author.authorAvatar}
                        avatarSpec={avatarMap.get(author.authorId)}
                        size="md"
                      />
                      <div className="grid min-w-0">
                        <span className="truncate text-xs font-semibold text-text-0 group-hover:underline">{author.authorName}</span>
                        <span className="om-html-author-meta">
                          <span className="om-html-cat-dot" data-category={author.primaryCategory} aria-hidden="true" />
                          <span className="truncate">
                            {t('{count} works', { count: author.itemCount })} · {formatCompactMetric(author.totalLikes)} {t('likes')}
                          </span>
                        </span>
                      </div>
                    </a>
                    <Button
                      type="button"
                      size="sm"
                      variant="plain"
                      className="om-html-follow-btn"
                      data-following={isFollowing || undefined}
                      onClick={() => onToggleFollowAuthor(author.authorId)}
                    >
                      {isFollowing ? t('Following') : t('Follow')}
                    </Button>
                  </div>
                );
              })}
        </div>
      </section>
    </aside>
  );
}
