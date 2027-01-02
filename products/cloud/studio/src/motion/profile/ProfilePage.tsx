import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import {
  HTML_COMMUNITY_CATEGORY_META,
  type HtmlCommunityCategory,
  type HtmlCommunityItem,
  type HtmlUserProfile,
  type HtmlUserProfileResponse,
} from '../../../../shared/html-community';
import '../../design/design.css';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { RiCheckLine, RiCloseLine, RiFileCopyLine } from 'open-design-ui/icons';
import { HtmlCommunityDetailModal } from '../html-community/HtmlCommunityDetailModal';
import { HtmlCommunityUploadDialog } from '../html-community/HtmlCommunityUploadDialog';
import { resolveHtmlCoverSrc } from '../html-community/HtmlItemThumb';
import { htmlCommunityClient, htmlPublicationError } from '../html-community/htmlCommunityClient';
import { CATEGORY_VISUAL_META, CreatorAvatar } from '../html-community/htmlCommunityVisuals';
import '../html-community/htmlCommunity.css';
import './profile.css';
import { ProfileHeader, type ProfileFieldPatch } from './ProfileHeader';
import { formatShareShellLabel, isLiveCloudPublication, ProfilePublicationList, type PublicationLinkFilter } from './ProfilePublicationList';

export type ProfileTabId = 'links' | 'saved' | 'following';

type FollowPatch = {
  category?: HtmlCommunityCategory;
  topic?: string;
  authorId?: string;
  resetRecommendations?: boolean;
};

const MAX_CLIENT_IMAGE_BYTES = 4 * 1024 * 1024;
const ALLOWED_IMAGE_MIME_RE = /^image\/(?:png|jpeg|jpg|webp|gif)$/i;

const LINK_FILTER_OPTIONS: ReadonlyArray<readonly [PublicationLinkFilter, string]> = [
  ['all', 'All'],
  ['cloud', 'Live Cloud'],
  ['pending', 'Pending review'],
  ['approved', 'In Community'],
  ['local', 'Local Preview'],
];

function readImageAsBase64(file: File): Promise<{ dataBase64: string; mime: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (!result || commaIdx < 0) {
        reject(new Error('Could not read image file.'));
        return;
      }
      resolve({ dataBase64: result.slice(commaIdx + 1), mime: file.type || 'image/png' });
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

function FollowingCard({ icon, title, emptyText, hasItems, children }: {
  icon: string;
  title: string;
  emptyText: string;
  hasItems: boolean;
  children: ReactNode;
}) {
  return (
    <div className="om-profile-following-card">
      <h3 className="om-profile-following-title">
        <RemixIcon name={icon} size={14} />
        <span>{title}</span>
      </h3>
      <div className="om-html-topic-wrap">
        {hasItems ? children : <span className="text-xs text-text-muted">{emptyText}</span>}
      </div>
    </div>
  );
}

function ProfileFollowingPanel({ data, onUnfollow }: { data: HtmlUserProfileResponse | null; onUnfollow: (patch: FollowPatch) => void }) {
  const { t } = useI18n();
  const categories = data?.profile.follows.categories ?? [];
  const topics = data?.profile.follows.topics ?? [];
  const resolvedAuthors =
    data?.followedAuthors
    ?? (data?.profile.follows.authors ?? []).map(authorId => ({ authorId, authorName: authorId, authorAvatar: null }));

  return (
    <div className="om-profile-following-panel">
      <div className="om-profile-following-grid">
        <FollowingCard icon="apps-2-fill" title={t('Followed Categories')} emptyText={t('No followed categories yet.')} hasItems={categories.length > 0}>
          {categories.map(cat => {
            const catMeta = CATEGORY_VISUAL_META[cat];
            const label = HTML_COMMUNITY_CATEGORY_META.find(c => c.id === cat)?.label ?? cat;
            return (
              <Button key={cat} type="button" size="sm" variant="plain" className="om-profile-action-btn" onClick={() => onUnfollow({ category: cat })}>
                <RemixIcon name={catMeta.fillIcon} size={12} />
                <span>{t(label)}</span>
                <RiCloseLine size={12} />
              </Button>
            );
          })}
        </FollowingCard>

        <FollowingCard icon="flashlight-fill" title={t('Followed Topics')} emptyText={t('No followed topics yet.')} hasItems={topics.length > 0}>
          {topics.map(tp => (
            <Button key={tp} type="button" size="sm" variant="plain" className="om-profile-action-btn" onClick={() => onUnfollow({ topic: tp })}>
              <span>#{tp}</span>
              <RiCloseLine size={12} />
            </Button>
          ))}
        </FollowingCard>

        <FollowingCard icon="group-line" title={t('Followed Creators')} emptyText={t('No followed creators yet.')} hasItems={resolvedAuthors.length > 0}>
          {resolvedAuthors.map(author => (
            <Button key={author.authorId} type="button" size="sm" variant="plain" className="om-profile-action-btn" onClick={() => onUnfollow({ authorId: author.authorId })}>
              <CreatorAvatar authorId={author.authorId} authorName={author.authorName} avatarUrl={author.authorAvatar} size="xs" />
              <span>{author.authorName}</span>
              <RiCloseLine size={12} />
            </Button>
          ))}
        </FollowingCard>
      </div>

      <div className="om-profile-reset-bar">
        <span className="text-xs text-text-muted">{t('Personalized ranking adapts automatically from your views, likes, and remixes.')}</span>
        <Button type="button" size="sm" variant="plain" className="om-profile-action-btn" onClick={() => onUnfollow({ resetRecommendations: true })}>
          {t('Reset recommendations')}
        </Button>
      </div>
    </div>
  );
}

export function ProfilePage({
  initialTab,
  onTabChange,
  onOpenHtmlCommunity,
  onRemixItem,
  onNotify,
}: {
  initialTab?: ProfileTabId | null;
  onTabChange?: (tab: ProfileTabId) => void;
  onOpenHtmlCommunity: (topic?: string) => void;
  onRemixItem: (item: HtmlCommunityItem) => void;
  onNotify?: (message: string, variant?: 'info' | 'error') => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<ProfileTabId>(initialTab ?? 'links');
  const [linkFilter, setLinkFilter] = useState<PublicationLinkFilter>('all');
  const [data, setData] = useState<HtmlUserProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [updatingItem, setUpdatingItem] = useState<HtmlCommunityItem | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [qrItem, setQrItem] = useState<{ title: string; url: string; qrUrl: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [mediaBusy, setMediaBusy] = useState<'avatar' | 'cover' | null>(null);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      setData(await htmlCommunityClient.fetchProfile());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const selectTab = (next: ProfileTabId) => {
    setTab(next);
    onTabChange?.(next);
  };

  const openFreshUpload = () => {
    setUpdatingItem(null);
    setUploadOpen(true);
  };

  const patchPublication = (id: string, patch: Partial<HtmlCommunityItem>) => {
    setData(prev => (prev ? { ...prev, publications: prev.publications.map(pub => (pub.id === id ? { ...pub, ...patch } : pub)) } : prev));
  };

  const saveProfileFields = async (patch: ProfileFieldPatch, notifyText?: string) => {
    const prevProfile = data?.profile;
    setData(prev => (prev ? { ...prev, profile: { ...prev.profile, ...patch } } : prev));
    try {
      const res = await htmlCommunityClient.updateProfile(patch);
      setData(prev => {
        if (!prev) return prev;
        const mergedProfile: HtmlUserProfile = {
          ...prev.profile,
          ...res.profile,
          ...(patch.coverPreset !== undefined && !res.profile.coverPreset ? { coverPreset: patch.coverPreset } : {}),
          ...(patch.coverUrl !== undefined && !('coverUrl' in res.profile) ? { coverUrl: patch.coverUrl } : {}),
        };
        return { ...prev, profile: mergedProfile };
      });
      onNotify?.(notifyText ?? t('Profile updated'), 'info');
    } catch (err) {
      if (prevProfile) setData(prev => (prev ? { ...prev, profile: prevProfile } : prev));
      onNotify?.(err instanceof Error ? err.message : t('Failed to update profile'), 'error');
    }
  };

  const handleMediaUpload = async (kind: 'avatar' | 'cover', event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!ALLOWED_IMAGE_MIME_RE.test(file.type) || file.size > MAX_CLIENT_IMAGE_BYTES) {
      onNotify?.(t('Image must be PNG, JPEG, WebP, or GIF under 4 MB.'), 'error');
      return;
    }
    setMediaBusy(kind);
    try {
      const payload = await readImageAsBase64(file);
      const res = await htmlCommunityClient.uploadProfileMedia({ kind, ...payload });
      setData(prev => (prev ? { ...prev, profile: res.profile } : prev));
      onNotify?.(t(kind === 'avatar' ? 'Avatar updated' : 'Cover updated'), 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : t('Image must be PNG, JPEG, WebP, or GIF under 4 MB.'), 'error');
    } finally {
      setMediaBusy(null);
    }
  };

  const savedAndLikedItems = useMemo(() => {
    const merged = [...(data?.savedItems ?? []), ...(data?.likedItems ?? [])];
    return merged.filter((item, index, arr) => arr.findIndex(x => x.id === item.id) === index);
  }, [data?.likedItems, data?.savedItems]);

  const filteredPublications = useMemo(() => {
    const list = data?.publications ?? [];
    if (linkFilter === 'all') return list;
    if (linkFilter === 'cloud') return list.filter(isLiveCloudPublication);
    if (linkFilter === 'pending') return list.filter(p => p.moderationStatus === 'pending');
    if (linkFilter === 'approved') return list.filter(p => p.moderationStatus === 'approved' || p.moderationStatus === 'featured');
    if (linkFilter === 'local') return list.filter(p => p.deploymentMode === 'local_preview');
    return list;
  }, [data?.publications, linkFilter]);

  const coverPickCandidates = useMemo(() => {
    const out: Array<{ id: string; title: string; src: string }> = [];
    const seen = new Set<string>();
    for (const item of data?.publications ?? []) {
      const src = resolveHtmlCoverSrc(item);
      if (!src || seen.has(src)) continue;
      seen.add(src);
      out.push({ id: item.id, title: item.title, src });
      if (out.length >= 3) break;
    }
    return out;
  }, [data?.publications]);

  const copyShareUrl = async (rawUrl: string | undefined, keyId: string) => {
    if (!rawUrl) return;
    const full = rawUrl.startsWith('/') ? `${window.location.origin}${rawUrl}` : rawUrl;
    // fail-open: clipboard write may be denied outside secure context
    await navigator.clipboard.writeText(full).catch(() => {});
    setCopiedId(keyId);
    setTimeout(() => setCopiedId(prev => (prev === keyId ? null : prev)), 2000);
    onNotify?.(t('Share link copied'), 'info');
  };

  const runSubmissionAction = async (itemId: string, action: () => Promise<unknown>, successMessage: string, fallbackError: string) => {
    setBusyId(itemId);
    try {
      await action();
      await loadProfile();
      onNotify?.(successMessage, 'info');
    } catch (err) {
      onNotify?.(htmlPublicationError(err, t, fallbackError), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleShareShell = async (item: HtmlCommunityItem) => {
    const nextShareShell = !item.showShareShell;
    setBusyId(item.id);
    patchPublication(item.id, { showShareShell: nextShareShell });
    try {
      const res = await htmlCommunityClient.updateSettings(item.id, { showShareShell: nextShareShell });
      patchPublication(item.id, res.submission);
      onNotify?.(formatShareShellLabel(nextShareShell, t), 'info');
    } catch (err) {
      patchPublication(item.id, { showShareShell: item.showShareShell });
      onNotify?.(err instanceof Error ? err.message : t('Failed to update profile'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleUnfollow = async (patch: FollowPatch) => {
    try {
      const res = await htmlCommunityClient.updateFollows({ ...patch, on: false });
      const resWithAuthors = res as typeof res & { followedAuthors?: HtmlUserProfileResponse['followedAuthors'] };
      setData(prev => {
        if (!prev) return prev;
        const nextAuthors = patch.authorId
          ? (prev.followedAuthors ?? []).filter(a => a.authorId !== patch.authorId)
          : resWithAuthors.followedAuthors ?? prev.followedAuthors;
        return { ...prev, profile: { ...prev.profile, follows: res.follows }, ...(nextAuthors ? { followedAuthors: nextAuthors } : {}) };
      });
      if (patch.resetRecommendations) onNotify?.(t('Recommendation history reset'), 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : t('Failed to update profile'), 'error');
    }
  };

  if (loadFailed) {
    return (
      <div className="om-profile-shell">
        <div className="om-profile-page">
          <div className="om-html-feed-error" role="alert">
            <span>{t('Could not load your profile.')}</span>
            <Button type="button" variant="primary" disabled={loading} onClick={() => void loadProfile()}>{t('Retry')}</Button>
          </div>
        </div>
      </div>
    );
  }

  const tabItems: ReadonlyArray<{ id: ProfileTabId; icon: string; label: string }> = [
    { id: 'links', icon: 'global-line', label: `${t('Published & Shared Links')} (${data?.publications.length ?? 0})` },
    { id: 'saved', icon: 'bookmark-line', label: `${t('Saved & Liked')} (${savedAndLikedItems.length})` },
    { id: 'following', icon: 'sparkling-line', label: t('Following & Interests') },
  ];

  return (
    <div className="om-profile-shell">
      <div className="om-profile-backdrop" aria-hidden="true" />
      <input ref={avatarInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={e => void handleMediaUpload('avatar', e)} />
      <input ref={coverInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={e => void handleMediaUpload('cover', e)} />

      <div className="om-profile-page">
        <ProfileHeader
          data={data}
          loading={loading}
          mediaBusy={mediaBusy}
          coverPickCandidates={coverPickCandidates}
          onPickAvatarFile={() => avatarInputRef.current?.click()}
          onPickCoverFile={() => coverInputRef.current?.click()}
          onSaveFields={(patch, notifyText) => { void saveProfileFields(patch, notifyText); }}
          onOpenUpload={openFreshUpload}
          onOpenHtmlCommunity={() => onOpenHtmlCommunity()}
        />

        <div className="om-profile-toolbar">
          <Tabs
            variant="text"
            size="sm"
            value={tab}
            onValueChange={value => selectTab(value as ProfileTabId)}
            className="gap-0"
          >
            <TabsList className="om-profile-tabs" aria-label={t('Profile sections')}>
              {tabItems.map(entry => (
                <TabsTrigger
                  key={entry.id}
                  value={entry.id}
                  className="om-profile-tab"
                  data-active={tab === entry.id ? 'true' : undefined}
                >
                  <RemixIcon name={entry.icon} size={14} />
                  <span>{entry.label}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          {tab === 'links' && (
            <Tabs
              variant="text"
              size="sm"
              value={linkFilter}
              onValueChange={value => setLinkFilter(value as PublicationLinkFilter)}
              className="gap-0"
            >
              <TabsList className="om-profile-filters" aria-label={t('Publication filters')}>
                {LINK_FILTER_OPTIONS.map(([key, label]) => (
                  <TabsTrigger
                    key={key}
                    value={key}
                    className="om-profile-filter-chip"
                    data-active={linkFilter === key ? 'true' : undefined}
                  >
                    {t(label)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
        </div>

        {loading || tab === 'links' || tab === 'saved' ? (
          <ProfilePublicationList
            tab={tab === 'saved' ? 'saved' : 'links'}
            loading={loading}
            items={tab === 'saved' ? savedAndLikedItems : filteredPublications}
            busyId={busyId}
            copiedId={copiedId}
            onOpenUpload={openFreshUpload}
            onOpenHtmlCommunity={() => onOpenHtmlCommunity()}
            onOpenDetail={setDetailId}
            onCopyShareUrl={(rawUrl, keyId) => { void copyShareUrl(rawUrl, keyId); }}
            onShowQr={setQrItem}
            onUpdateVersion={item => { setUpdatingItem(item); setUploadOpen(true); }}
            onToggleShareShell={item => { void handleToggleShareShell(item); }}
            onSubmitCommunity={item => {
              void runSubmissionAction(
                item.id,
                () => htmlCommunityClient.submitExisting({
                  visibility: 'public',
                  snapshotRevision: item.snapshotRevision ?? undefined,
                  updatedAt: item.updatedAt,
                  submissionId: item.id.startsWith('sub-') ? item.id : undefined,
                  targetKind: item.webPublish?.targetKind,
                  targetId: item.webPublish?.targetId,
                  shareUrl: item.shareUrl || undefined,
                  title: item.title,
                  category: item.category,
                  tags: item.tags,
                }),
                t('Submitted to HTML Community for review.'),
                t('Could not submit to community.'),
              );
            }}
            onWithdraw={item => {
              void runSubmissionAction(
                item.id,
                () => htmlCommunityClient.withdrawSubmission(item.id),
                t('Withdrawn from public community feed.'),
                t('Could not withdraw submission.'),
              );
            }}
            onDelete={item => {
              void runSubmissionAction(
                item.id,
                () => htmlCommunityClient.deleteSubmission(item.id, true),
                t('Publication removed'),
                t('Could not delete publication.'),
              );
            }}
            onRemixItem={onRemixItem}
          />
        ) : (
          <ProfileFollowingPanel data={data} onUnfollow={patch => { void handleUnfollow(patch); }} />
        )}

        <HtmlCommunityUploadDialog
          open={uploadOpen}
          updatingItem={updatingItem}
          onShareAnother={() => setUpdatingItem(null)}
          onClose={() => { setUploadOpen(false); setUpdatingItem(null); }}
          onUploaded={() => { void loadProfile(); }}
          onOpenProfile={() => selectTab('links')}
          onNotify={onNotify}
        />

        <HtmlCommunityDetailModal
          itemId={detailId}
          onClose={() => setDetailId(null)}
          onRemix={onRemixItem}
          onItemUpdated={() => { void loadProfile(); }}
          onSelectTopic={tag => { setDetailId(null); onOpenHtmlCommunity(tag); }}
          onNotify={onNotify}
        />

        {qrItem && (
          <Modal
            open
            size="sm"
            className="translate-none om-profile-qr-dialog"
            title={qrItem.title}
            labels={{ close: t('Close') }}
            onOpenChange={next => { if (!next) setQrItem(null); }}
            footer={
              <>
                <Button type="button" size="md" variant="plain" className="om-profile-action-btn" onClick={() => void copyShareUrl(qrItem.url, 'qr-dialog')}>
                  {copiedId === 'qr-dialog' ? <RiCheckLine size={13} /> : <RiFileCopyLine size={13} />}
                  <span>{t(copiedId === 'qr-dialog' ? 'Copied' : 'Copy')}</span>
                </Button>
                <Button type="button" size="md" variant="primary" onClick={() => setQrItem(null)}>{t('Done')}</Button>
              </>
            }
          >
            <div className="grid gap-3.5" aria-label={t('QR Code')}>
              <div className="om-profile-qr-frame">
                <img src={qrItem.qrUrl} alt={t('Share QR code')} width={160} height={160} />
              </div>
              <div className="grid gap-1 text-center">
                <span className="text-xs font-medium text-text-0">{t('Scan to open on mobile')}</span>
                <span className="truncate font-mono text-xs text-text-muted" title={qrItem.url}>{qrItem.url}</span>
              </div>
            </div>
          </Modal>
        )}
      </div>
    </div>
  );
}
