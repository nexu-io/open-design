import { isPrivateUpload } from './useAuthorPreview';
import { toPublic } from '../../../../shared/public-base';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { Fragment, useEffect, useMemo, useState, type RefObject } from 'react';
import {
  HTML_COMMUNITY_REACTIONS,
  isVisibleInPublicHtmlCommunity,
  type HtmlCommunityComment,
  type HtmlCommunityItem,
  type HtmlCommunityReactionId,
} from '../../../../shared/html-community';
import {
  getHtmlCommunityLocaleCopy,
  getLocalizedHtmlDetailFaqs,
  localizeHtmlItemSeo,
  localizedHtmlCommunityPath,
  type HtmlCommunityLocale,
} from '../../../../shared/localized-html-community';
import { Popover } from '../../components/ui/Popover';
import { Skeleton } from '../../components/ui/Skeleton';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { studioApiFetch } from '../../utils/studioApiFetch';
import { buildDetailShareOnXUrl, HtmlDetailSharePopover, type DetailPinContext } from './HtmlDetailStage';
import { buildShareOnXUrl } from './htmlDropHelpers';
import { HtmlRelatedThumb, isLocalHtmlPreviewUrl, orderRelatedByVisual } from './HtmlItemThumb';
import { localizeHtmlItem } from './htmlCommunityClient';
import { CATEGORY_VISUAL_META, CreatorAvatar, type PixelAvatarSpec } from './htmlCommunityVisuals';
import { useHtmlCommunityLayout } from './htmlCommunityLayout';

const REACTION_EMOJI: Record<HtmlCommunityReactionId, string> = {
  love: '❤️',
  unicorn: '🦄',
  mindblown: '🤯',
  hands: '🙌',
  fire: '🔥',
  money: '💎',
};

type HtmlDetailCommentsProps = {
  activeItem: HtmlCommunityItem | null;
  localizedTitle: string;
  localizedDescription: string;
  communityLocale: HtmlCommunityLocale;
  shareUrl: string;
  loading: boolean;
  comments: readonly HtmlCommunityComment[];
  relatedItems: readonly HtmlCommunityItem[];
  commentAvatarMap: ReadonlyMap<string, PixelAvatarSpec>;
  viewer: { liked: boolean; bookmarked: boolean; reactions: HtmlCommunityReactionId[] };
  copied: boolean;
  commentInputRef: RefObject<HTMLInputElement | null>;
  pin: DetailPinContext & {
    onClearPendingAnchor: () => void;
    onHighlightComment: (commentId: string | null) => void;
  };
  onCloseAside: () => void;
  onCloseModal: () => void;
  onRemix: (item: HtmlCommunityItem) => void;
  onToggleLike: () => void;
  onToggleBookmark: () => void;
  onToggleReaction: (reaction: HtmlCommunityReactionId) => void;
  onCopyShareUrl: () => void;
  onRecordShare: () => void;
  onSubmitComment: (body: string, parentId: string | null) => Promise<boolean>;
  onSelectTopic: (topic: string) => void;
  onNavigateItem: (nextId: string) => void;
};

export function HtmlDetailComments(props: HtmlDetailCommentsProps) {
  const {
    activeItem, localizedTitle, localizedDescription, communityLocale, shareUrl,
    loading, comments, relatedItems, commentAvatarMap, viewer, copied, commentInputRef, pin,
    onCloseAside, onCloseModal, onRemix, onToggleLike, onToggleBookmark, onToggleReaction,
    onCopyShareUrl, onRecordShare, onSubmitComment, onSelectTopic, onNavigateItem,
  } = props;
  const layout = useHtmlCommunityLayout();
  const { t, locale } = useI18n();
  const [descExpanded, setDescExpanded] = useState(false);
  const [tagsExpanded, setTagsExpanded] = useState(false);
  const [commentBody, setCommentBody] = useState('');
  const [replyTo, setReplyTo] = useState<HtmlCommunityComment | null>(null);
  const [posting, setPosting] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [downloadingHtml, setDownloadingHtml] = useState(false);

  useEffect(() => {
    setDescExpanded(false);
    setTagsExpanded(false);
    setCommentBody('');
    setReplyTo(null);
    setShareOpen(false);
    setDownloadingHtml(false);
  }, [activeItem?.id]);

  const { topComments, repliesByParent } = useMemo(() => {
    const byId = new Map(comments.map(comment => [comment.id, comment]));
    const tops: HtmlCommunityComment[] = [];
    const byParent = new Map<string, HtmlCommunityComment[]>();
    for (const comment of comments) {
      if (!comment.parentId) {
        tops.push(comment);
        continue;
      }
      // Keep the reply target intact while displaying descendants under the thread root.
      let root = byId.get(comment.parentId);
      const visited = new Set([comment.id]);
      while (root?.parentId && !visited.has(root.id)) {
        visited.add(root.id);
        root = byId.get(root.parentId);
      }
      if (!root || root.parentId) continue;
      const list = byParent.get(root.id) ?? [];
      list.push(comment);
      byParent.set(root.id, list);
    }
    return { topComments: tops, repliesByParent: byParent };
  }, [comments]);

  // A published work shares its own Explore page, not the external site or preview it embeds.
  const shareOnXTarget = activeItem && isVisibleInPublicHtmlCommunity(activeItem)
    ? `${window.location.origin}${toPublic(localizedHtmlCommunityPath(communityLocale, activeItem.slug || activeItem.id))}`
    : shareUrl;
  const shareOnXHref = layout === 'standalone' && !isPrivateUpload(activeItem) && activeItem && /^https?:\/\//i.test(shareOnXTarget)
    ? `https://x.com/intent/tweet?${new URLSearchParams({
        text: t('Check out "{title}" on OpenDesign Explore', { title: localizedTitle }),
        url: shareOnXTarget,
      }).toString()}`
    : null;
  const canDownloadHtml = Boolean(
    activeItem?.allowRemix
    && activeItem.previewUrl
    && isLocalHtmlPreviewUrl(activeItem.previewUrl)
    && /(?:^|\/)html-community\/preview\//i.test(activeItem.previewUrl),
  );

  const visibleReactions = activeItem
    ? HTML_COMMUNITY_REACTIONS.filter(
        reaction => (activeItem.stats.reactions[reaction] ?? 0) > 0 || viewer.reactions.includes(reaction),
      )
    : [];
  const allTags = activeItem ? activeItem.tags.slice(0, 8) : [];
  const visibleTags = tagsExpanded ? allTags : allTags.slice(0, 3);

  const handleSubmit = async () => {
    const trimmed = commentBody.trim();
    if (!activeItem || !trimmed || posting) return;
    setPosting(true);
    try {
      const ok = await onSubmitComment(trimmed, replyTo?.id ?? null);
      if (ok) {
        setCommentBody('');
        setReplyTo(null);
      }
    } finally {
      setPosting(false);
    }
  };

  const downloadHtmlSource = async () => {
    if (!canDownloadHtml || !activeItem?.previewUrl || downloadingHtml) return;
    setDownloadingHtml(true);
    try {
      const response = await studioApiFetch(activeItem.previewUrl);
      if (!response.ok) return;
      const htmlText = await response.text();
      const blob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = `${(activeItem.slug || activeItem.id).replace(/[^a-z0-9_-]/gi, '-')}.html`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(blobUrl);
    } finally {
      setDownloadingHtml(false);
    }
  };

  return (
    <>
      <aside className="om-html-detail-aside" aria-label={t('Details & Comments')}>
        <div className="om-html-detail-aside-head">
          <div className="om-html-detail-aside-title-wrap">
            {loading && !activeItem ? (
              <Skeleton className="om-html-detail-skeleton-title" />
            ) : (
              <h2 className="om-html-detail-aside-title">{localizedTitle}</h2>
            )}
            {activeItem && (
              <span className="om-html-detail-aside-meta">
                <CreatorAvatar
                  authorId={activeItem.authorId} authorName={activeItem.authorName}
                  avatarUrl={activeItem.authorAvatar} avatarSpec={commentAvatarMap.get(activeItem.authorId)} size="xs"
                />
                <span className="om-html-detail-aside-meta-text">
                  {activeItem.authorName} · {t(CATEGORY_VISUAL_META[activeItem.category].label)}
                  {activeItem.webPublish?.version ? ` · v${activeItem.webPublish.version}` : ''}
                </span>
              </span>
            )}
          </div>
          <IconButton
            type="button" size="sm" variant="plain" className="om-html-detail-bar-btn"
            aria-label={t('Close')} onClick={onCloseAside} icon={<RemixIcon name="close-line" size={16} />}
          />
        </div>

        {loading && !activeItem && (
          <div className="om-html-detail-aside-skeleton" role="status" aria-busy="true" aria-label={t('Loading…')}>
            <div className="om-html-detail-skeleton-meta">
              <Skeleton className="om-html-detail-skeleton-avatar" />
              <Skeleton className="om-html-detail-skeleton-sub" />
            </div>
            <Skeleton className="om-html-detail-skeleton-line" />
            <Skeleton className="om-html-detail-skeleton-line-short" />
            <div className="om-html-detail-skeleton-actions">
              <Skeleton className="om-html-detail-skeleton-cta" />
              <Skeleton className="om-html-detail-skeleton-cta" />
            </div>
            <div className="om-html-detail-skeleton-reactions">
              <Skeleton className="om-html-detail-skeleton-pill" />
              <Skeleton className="om-html-detail-skeleton-pill" />
              <Skeleton className="om-html-detail-skeleton-pill" />
              <Skeleton className="om-html-detail-skeleton-pill" />
            </div>
            <div className="om-html-detail-skeleton-comment">
              <Skeleton className="om-html-detail-skeleton-sub" />
              <Skeleton className="om-html-detail-skeleton-line" />
            </div>
            <div className="om-html-detail-skeleton-comment">
              <Skeleton className="om-html-detail-skeleton-sub" />
              <Skeleton className="om-html-detail-skeleton-line-short" />
            </div>
          </div>
        )}

        {localizedDescription && (
          <div className="om-html-detail-desc-wrap">
            <p className="om-html-detail-desc" data-expanded={descExpanded || undefined}>{localizedDescription}</p>
            {localizedDescription.length > 110 && (
              <Button type="button" variant="plain" className="om-html-detail-more-link" onClick={() => setDescExpanded(prev => !prev)}>
                {t(descExpanded ? 'Show less' : 'Show more')}
              </Button>
            )}
          </div>
        )}

        {activeItem && (
          <>
            <div className="om-html-detail-action-row">
              {activeItem.allowRemix && (
                <Button type="button" variant="plain" className={layout === 'workspace' ? 'om-html-detail-primary-cta hf-od-primary' : 'om-html-detail-primary-cta'} onClick={() => onRemix(activeItem)}>
                  <RemixIcon name="sparkling-line" size={15} />
                  <span>{t('Remix')}</span>
                </Button>
              )}
              <Tooltip label={t(viewer.liked ? 'Liked' : 'Like')}>
                <IconButton
                  type="button" size="sm" variant="plain" className="om-html-detail-icon-action"
                  data-liked={viewer.liked || undefined} aria-label={t(viewer.liked ? 'Liked' : 'Like')}
                  aria-pressed={viewer.liked} onClick={onToggleLike}
                  icon={<RemixIcon name={viewer.liked ? 'thumb-up-fill' : 'thumb-up-line'} size={15} />}
                />
              </Tooltip>
              <Tooltip label={t(viewer.bookmarked ? 'Saved' : 'Save')}>
                <IconButton
                  type="button" size="sm" variant="plain" className="om-html-detail-icon-action"
                  data-active={viewer.bookmarked || undefined} aria-label={t(viewer.bookmarked ? 'Saved' : 'Save')}
                  aria-pressed={viewer.bookmarked} onClick={onToggleBookmark}
                  icon={<RemixIcon name={viewer.bookmarked ? 'bookmark-fill' : 'bookmark-line'} size={15} />}
                />
              </Tooltip>
              <Tooltip label={t(pin.pinMode ? 'Cancel pin review' : 'Pin comment on preview')}>
                <IconButton
                  type="button" size="sm" variant="plain" className="om-html-detail-icon-action"
                  data-active={pin.pinMode || Boolean(pin.pendingAnchor) || undefined}
                  aria-label={t('Pin comment on preview')} aria-pressed={pin.pinMode}
                  onClick={pin.onTogglePinMode} icon={<RemixIcon name="chat-1-line" size={15} />}
                />
              </Tooltip>
              {!isPrivateUpload(activeItem) && (layout === 'workspace' ? (
                <HtmlDetailSharePopover
                  open={shareOpen}
                  onOpenChange={setShareOpen}
                  disabled={!shareUrl}
                  shareUrl={shareUrl}
                  shareOnXUrl={shareOnXTarget}
                  embedUrl={activeItem.sourceKind === 'user-published' ? undefined : shareUrl}
                  localizedTitle={localizedTitle}
                  copied={copied}
                  side="bottom"
                  align="end"
                  sideOffset={8}
                  onCopyShareUrl={onCopyShareUrl}
                  onRecordShare={onRecordShare}
                  trigger={
                    <IconButton
                      type="button" size="sm" variant="plain" className="om-html-detail-icon-action"
                      aria-label={t('Share')}
                      aria-expanded={shareOpen} disabled={!shareUrl}
                      icon={<RemixIcon name={copied ? 'check-line' : 'share-forward-line'} size={15} />}
                    />
                  }
                />
              ) : (
                <Tooltip label={t(copied ? 'Copied' : 'Copy link')}>
                  <IconButton
                    type="button" size="sm" variant="plain" className="om-html-detail-icon-action"
                    data-active={copied || undefined} aria-label={t(copied ? 'Copied' : 'Copy link')}
                    onClick={onCopyShareUrl} icon={<RemixIcon name={copied ? 'check-line' : 'link'} size={15} />}
                  />
                </Tooltip>
              ))}
            </div>

            {(shareOnXHref || canDownloadHtml || activeItem.sourceRepoUrl) && (
              <div className="om-html-detail-share-row">
                {activeItem.sourceRepoUrl && (
                  <a href={activeItem.sourceRepoUrl} target="_blank" rel="noopener noreferrer" className="om-html-detail-tool-btn">
                    <RemixIcon name="code-s-slash-line" size={13} />
                    <span>{t('Source')}{activeItem.sourceLicense ? ` · ${activeItem.sourceLicense}` : ''}</span>
                  </a>
                )}
                {shareOnXHref && (
                  <a
                    href={shareOnXHref} target="_blank" rel="noopener noreferrer"
                    className="om-html-detail-tool-btn om-html-link-anchor" onClick={onRecordShare}
                  >
                    <RemixIcon name="share-forward-line" size={13} />
                    <span>{t('Share on X')}</span>
                  </a>
                )}
                {canDownloadHtml && (
                  <Button
                    type="button" size="sm" variant="plain" className="om-html-detail-tool-btn"
                    disabled={downloadingHtml} onClick={() => void downloadHtmlSource()}
                  >
                    <RemixIcon name="download-2-line" size={13} />
                    <span>{t('Download HTML')}</span>
                  </Button>
                )}
              </div>
            )}

            <div className="om-html-detail-reactions">
              {visibleReactions.map(reaction => {
                const active = viewer.reactions.includes(reaction);
                const count = activeItem.stats.reactions[reaction] ?? 0;
                return (
                  <Button
                    key={reaction} type="button" size="sm" variant="plain" className="om-html-detail-react-pill"
                    data-active={active || undefined} aria-pressed={active} onClick={() => onToggleReaction(reaction)}
                  >
                    <span>{REACTION_EMOJI[reaction]}</span>
                    {count > 0 && <span>{count}</span>}
                  </Button>
                );
              })}
              <Popover
                side="top" align="start" initialFocus={false}
                aria-label={t('Add reaction')} className="om-html-detail-react-popover"
                trigger={
                  <Button type="button" size="sm" variant="plain" className="om-html-detail-react-add" aria-label={t('Add reaction')}>
                    <RemixIcon name="add-line" size={13} />
                    {visibleReactions.length === 0 && <span>{t('Add reaction')}</span>}
                  </Button>
                }
              >
                <div className="om-html-detail-react-grid">
                  {HTML_COMMUNITY_REACTIONS.map(reaction => {
                    const active = viewer.reactions.includes(reaction);
                    return (
                      <Button
                        key={reaction} type="button" size="sm" variant="plain" className="om-html-detail-react-option"
                        data-active={active || undefined} aria-pressed={active} onClick={() => onToggleReaction(reaction)}
                      >
                        <span>{REACTION_EMOJI[reaction]}</span>
                      </Button>
                    );
                  })}
                </div>
              </Popover>
            </div>

            {allTags.length > 0 && (
              <div className="om-html-detail-tags">
                {visibleTags.map(tag => (
                  <Button
                    key={tag} type="button" size="sm" variant="plain" className="om-html-topic-pill"
                    onClick={() => { onSelectTopic(tag); onCloseModal(); }}
                  >
                    #{tag}
                  </Button>
                ))}
                {allTags.length > 3 && (
                  <Button type="button" size="sm" variant="plain" className="om-html-detail-tag-toggle" onClick={() => setTagsExpanded(prev => !prev)}>
                    {tagsExpanded ? t('Show less') : `+${allTags.length - 3}`}
                  </Button>
                )}
              </div>
            )}

            <div className="om-html-detail-comments">
              <h3 className="om-html-detail-comments-title">
                {comments.length > 0 ? t('Comments ({count})', { count: comments.length }) : t('Comments')}
              </h3>
              {replyTo && (
                <div className="om-html-detail-reply-banner">
                  <span>{t('Replying to {name}', { name: replyTo.authorName })}</span>
                  <Button type="button" size="sm" variant="plain" className="om-html-detail-reply-cancel" onClick={() => setReplyTo(null)}>
                    {t('Cancel')}
                  </Button>
                </div>
              )}
              {pin.pendingAnchor && (
                <div className="om-html-detail-reply-banner">
                  <span>{t('Pinned at ({x}%, {y}%)', { x: pin.pendingAnchor.x, y: pin.pendingAnchor.y })}</span>
                  <Button type="button" size="sm" variant="plain" className="om-html-detail-reply-cancel" onClick={pin.onClearPendingAnchor}>
                    {t('Clear pin')}
                  </Button>
                </div>
              )}
              <div className="om-html-detail-comment-box">
                <input
                  ref={commentInputRef} data-panel-search-input className="om-html-detail-comment-input"
                  value={commentBody} onChange={e => setCommentBody(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void handleSubmit();
                    }
                  }}
                  placeholder={
                    replyTo
                      ? t('Replying to {name}', { name: replyTo.authorName })
                      : pin.pendingAnchor
                        ? t('Write a pinned review comment…')
                        : t('Write a comment…')
                  }
                />
                <Button
                  type="button" size="sm" variant="plain" className="om-html-detail-comment-post"
                  disabled={posting || !commentBody.trim()} onClick={() => void handleSubmit()}
                >
                  {t('Post')}
                </Button>
              </div>
              {topComments.length > 0 && (
                <div className="om-html-comment-list">
                  {topComments.map(comment => {
                    const pinIdx = comment.anchor ? pin.pinnedComments.findIndex(p => p.id === comment.id) + 1 : 0;
                    const beginReply = (target: HtmlCommunityComment) => {
                      setReplyTo(target);
                      window.requestAnimationFrame(() => {
                        commentInputRef.current?.focus();
                        commentInputRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                      });
                    };
                    return (
                      <div key={comment.id} className="om-html-detail-comment-thread">
                        <div
                          className="om-html-comment-item"
                          data-highlighted={pin.highlightedCommentId === comment.id || undefined}
                          onMouseEnter={pinIdx > 0 ? () => pin.onHighlightComment(comment.id) : undefined}
                          onMouseLeave={pinIdx > 0 ? () => pin.onHighlightComment(null) : undefined}
                        >
                          <div className="om-html-detail-comment-row">
                            <span className="om-html-detail-comment-author">
                              <CreatorAvatar
                                authorId={comment.authorId || comment.authorName} authorName={comment.authorName}
                                avatarSpec={commentAvatarMap.get(comment.authorId || comment.authorName)} size="xs"
                              />
                              <strong className="om-html-detail-comment-name">{comment.authorName}</strong>
                              {comment.anchor && pinIdx > 0 && (
                                <span className="om-html-comment-pin-tag">
                                  #{pinIdx} · {comment.anchor.x}%, {comment.anchor.y}%
                                </span>
                              )}
                            </span>
                            <Button type="button" size="sm" variant="plain" className="om-html-detail-reply-btn" onClick={() => beginReply(comment)}>
                              {t('Reply')}
                            </Button>
                          </div>
                          <p className="om-html-detail-comment-body">{comment.body}</p>
                        </div>
                        {(repliesByParent.get(comment.id) ?? []).map(reply => (
                          <div key={reply.id} className="om-html-comment-item om-html-comment-reply">
                            <div className="om-html-detail-comment-row">
                              <span className="om-html-detail-comment-author">
                                <CreatorAvatar
                                  authorId={reply.authorId || reply.authorName} authorName={reply.authorName}
                                  avatarSpec={commentAvatarMap.get(reply.authorId || reply.authorName)} size="xs"
                                />
                                <strong className="om-html-detail-comment-name">{reply.authorName}</strong>
                              </span>
                              <Button type="button" size="sm" variant="plain" className="om-html-detail-reply-btn" onClick={() => beginReply(reply)}>
                                {t('Reply')}
                              </Button>
                            </div>
                            <p className="om-html-detail-comment-body">{reply.body}</p>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {activeItem && isVisibleInPublicHtmlCommunity(activeItem) && (
              <HtmlSeoDetails communityLocale={communityLocale} item={activeItem} title={localizedTitle} description={localizedDescription} />
            )}

            {relatedItems.length > 0 && (
              <div className="om-html-detail-related">
                <h3 className="om-html-detail-comments-title">{t('Related HTML works')}</h3>
                <div className="om-html-detail-related-list">
                  {orderRelatedByVisual(relatedItems).slice(0, 4).map(rel => {
                    const relLoc = localizeHtmlItem(rel, locale);
                    const relKey = rel.slug || rel.id;
                    return (
                      <a
                        key={rel.id}
                        href={localizedHtmlCommunityPath(communityLocale, relKey)}
                        className="om-html-detail-related-item"
                        onClick={ev => {
                          if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
                            ev.preventDefault();
                            onNavigateItem(relKey);
                          }
                        }}
                      >
                        <HtmlRelatedThumb item={rel} />
                        <span className="om-html-detail-related-copy">
                          <span className="om-html-detail-related-title">{relLoc.title}</span>
                          <span className="om-html-detail-related-meta">
                            {rel.authorName} · {t(CATEGORY_VISUAL_META[rel.category].label)}
                          </span>
                        </span>
                        <RemixIcon name="arrow-right-up-line" size={14} className="om-html-detail-related-arrow" />
                      </a>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </aside>
    </>
  );
}

export function HtmlSeoDetails({ item, title, description, communityLocale = 'en' }: {
  communityLocale?: HtmlCommunityLocale;
  item: Pick<HtmlCommunityItem, 'authorName' | 'category' | 'seoDisplay' | 'i18n'>;
  title: string;
  description: string;
}) {
  const { t, locale } = useI18n();
  const display = localizeHtmlItemSeo(item, communityLocale);
  return (
    <details className="om-html-detail-seo-fold">
      <summary className="om-html-detail-seo-fold-summary">
        <span>{t('About this HTML work & FAQ')}</span>
        <RemixIcon name="arrow-down-s-line" size={15} className="om-html-detail-seo-fold-chevron" />
      </summary>
      <div className="om-html-detail-seo-fold-body">
        <p>
          {display?.overview || description || t('Interactive HTML creation hosted for instant browser preview on OpenDesign.')}
        </p>
        <p>
          {getHtmlCommunityLocaleCopy(communityLocale).seo.about.replace(
            /\{(title|author|category)\}/g,
            (_, key) => key === 'title' ? title : key === 'author' ? item.authorName : t(CATEGORY_VISUAL_META[item.category].label),
          )}
        </p>
        <dl className="om-html-detail-seo-faq">
          {display?.faqs?.length ? display.faqs.map((faq, index) => (
            <Fragment key={index}>
              <dt>{faq.question}</dt>
              <dd>{faq.answer}</dd>
            </Fragment>
          )) : getLocalizedHtmlDetailFaqs(locale, title).map(faq => (
            <Fragment key={faq.q}>
              <dt>{faq.q}</dt>
              <dd>{faq.a}</dd>
            </Fragment>
          ))}
        </dl>
      </div>
    </details>
  );
}
