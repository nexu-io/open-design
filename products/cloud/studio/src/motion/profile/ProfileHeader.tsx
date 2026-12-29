import { Button } from 'open-design-ui/button';
import { useEffect, useState } from 'react';
import {
  HTML_PROFILE_COVER_PRESETS,
  type HtmlProfileCoverPreset,
  type HtmlUserProfileResponse,
} from '../../../../shared/html-community';
import { Menu, MenuItem, MenuSeparator } from '../../components/ui/Menu';
import { Skeleton } from '../../components/ui/Skeleton';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { startDirectAccountSignIn } from '../directSignIn';
import { avatarToneFor, CreatorAvatar, formatCompactMetric } from '../html-community/htmlCommunityVisuals';

export type ProfileFieldPatch = {
  displayName?: string;
  handle?: string;
  bio?: string;
  website?: string | null;
  avatarUrl?: string | null;
  coverUrl?: string | null;
  coverPreset?: HtmlProfileCoverPreset;
};

type CoverPickCandidate = { id: string; title: string; src: string };

const COVER_PRESET_LABELS: Record<HtmlProfileCoverPreset, string> = {
  aurora: 'Aurora',
  cosmos: 'Cosmos',
  sunset: 'Sunset',
  emerald: 'Emerald',
  prism: 'Prism',
};

const COVER_RAY_ENDS = [600, 220, 980, 410, 790] as const;
const COVER_STARS: ReadonlyArray<readonly [number, number, number, number]> = [
  [142, 46, 1.6, 0.7],
  [268, 88, 1.1, 0.45],
  [384, 36, 1.4, 0.6],
  [512, 64, 1, 0.4],
  [718, 44, 1.5, 0.65],
  [846, 96, 1.1, 0.45],
  [960, 72, 2.2, 0.85],
  [1074, 48, 1.4, 0.6],
  [1132, 112, 1.2, 0.5],
];

function normalizeWebsiteInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  if (/^http:\/\//i.test(trimmed)) return `https://${trimmed.slice(7)}`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !trimmed.startsWith('/')) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

function CoverMeshArt() {
  return (
    <div className="om-profile-cover-mesh" aria-hidden="true">
      <svg className="om-profile-cover-svg" viewBox="0 0 1200 220" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <g fill="none" stroke="var(--motion-yearend-arcade-white)" strokeOpacity="0.16" strokeWidth="1">
          <path d="M 0 185 Q 600 95 1200 185" />
          <path d="M 90 220 Q 600 122 1110 220" />
          <path d="M 220 220 Q 600 148 980 220" />
          {COVER_RAY_ENDS.map(x2 => (
            <line key={x2} x1="600" y1="108" x2={x2} y2="220" />
          ))}
        </g>
        <g fill="none" stroke="var(--motion-yearend-arcade-orchid-bright)" strokeOpacity="0.24" strokeWidth="1.2">
          <circle cx="960" cy="72" r="54" />
          <circle cx="960" cy="72" r="96" strokeOpacity="0.12" />
          <circle cx="240" cy="148" r="78" strokeOpacity="0.12" />
        </g>
        <g fill="var(--motion-yearend-arcade-white)">
          {COVER_STARS.map(([cx, cy, r, fillOpacity]) => (
            <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} fillOpacity={fillOpacity} />
          ))}
        </g>
      </svg>
      <span className="om-profile-cover-orb-a" />
      <span className="om-profile-cover-orb-b" />
      <span className="om-profile-cover-orb-c" />
    </div>
  );
}

export function ProfileHeader({
  data,
  loading,
  mediaBusy,
  coverPickCandidates,
  onPickAvatarFile,
  onPickCoverFile,
  onSaveFields,
  onOpenUpload,
  onOpenHtmlCommunity,
}: {
  data: HtmlUserProfileResponse | null;
  loading: boolean;
  mediaBusy: 'avatar' | 'cover' | null;
  coverPickCandidates: readonly CoverPickCandidate[];
  onPickAvatarFile: () => void;
  onPickCoverFile: () => void;
  onSaveFields: (patch: ProfileFieldPatch, notifyText?: string) => void;
  onOpenUpload: () => void;
  onOpenHtmlCommunity: () => void;
}) {
  const { t } = useI18n();
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [bio, setBio] = useState('');
  const [website, setWebsite] = useState('');
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);

  const effectiveAvatarUrl = data?.profile.avatarUrl || data?.account.avatarUrl || null;
  const effectiveCoverUrl = data?.profile.coverUrl || null;
  const coverPreset: HtmlProfileCoverPreset = data?.profile.coverPreset ?? 'aurora';
  const avatarTone = avatarToneFor(data?.profile.viewerId || displayName || 'creator');

  useEffect(() => {
    if (!data?.profile) return;
    setDisplayName(data.profile.displayName);
    setHandle(data.profile.handle);
    setBio(data.profile.bio);
    setWebsite(data.profile.website ?? '');
  }, [data?.profile]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [effectiveAvatarUrl]);

  useEffect(() => {
    setCoverFailed(false);
  }, [effectiveCoverUrl]);

  const commitWebsite = () => {
    if (!data) return;
    const nextWebsite = normalizeWebsiteInput(website);
    if (nextWebsite !== (data.profile.website ?? null)) {
      setWebsite(nextWebsite ?? '');
      onSaveFields({ website: nextWebsite });
    }
  };

  const metricCards = [
    { tone: 'cyan', icon: 'global-fill', label: t('Published Links'), value: data?.metrics.publishedCount ?? 0 },
    { tone: 'emerald', icon: 'sparkling-fill', label: t('In Community'), value: data?.metrics.approvedCommunityCount ?? 0 },
    { tone: 'violet', icon: 'eye-fill', label: t('Total Views & Plays'), value: data?.metrics.totalViews ?? 0 },
    { tone: 'amber', icon: 'thumb-up-fill', label: t('Likes & Remixes'), value: (data?.metrics.totalLikes ?? 0) + (data?.metrics.totalRemixes ?? 0) },
  ] as const;

  return (
    <section className="om-profile-hero" aria-label={t('Creator Profile')}>
      <div className="om-profile-cover" data-preset={coverPreset}>
        {effectiveCoverUrl && !coverFailed ? (
          <img src={effectiveCoverUrl} alt="" className="om-profile-cover-img" onError={() => setCoverFailed(true)} />
        ) : (
          <CoverMeshArt />
        )}

        <div className="om-profile-cover-actions">
          <Menu
            align="end"
            aria-label={t('Customize cover')}
            trigger={
              <Button type="button" size="sm" variant="plain" className="om-profile-cover-btn" disabled={mediaBusy === 'cover'}>
                <RemixIcon name="palette-fill" size={13} />
                <span>{t('Customize cover')}</span>
              </Button>
            }
          >
            <MenuItem icon={<RemixIcon name="image-line" size={14} />} onClick={onPickCoverFile}>
              {t('Upload cover image')}
            </MenuItem>
            <MenuSeparator />
            {HTML_PROFILE_COVER_PRESETS.map(preset => (
              <MenuItem
                key={preset}
                icon={<span className="om-profile-preset-swatch" data-preset={preset} aria-hidden="true" />}
                onClick={() => onSaveFields({ coverPreset: preset, coverUrl: null }, t('Cover updated'))}
              >
                <span className="flex items-center justify-between gap-3">
                  <span>{t(COVER_PRESET_LABELS[preset])}</span>
                  {!effectiveCoverUrl && coverPreset === preset && <RemixIcon name="check-line" size={14} />}
                </span>
              </MenuItem>
            ))}
            {coverPickCandidates.length > 0 && (
              <>
                <MenuSeparator />
                {coverPickCandidates.map(candidate => (
                  <MenuItem
                    key={candidate.id}
                    icon={<RemixIcon name={effectiveCoverUrl === candidate.src ? 'check-line' : 'image-fill'} size={14} />}
                    onClick={() => onSaveFields({ coverUrl: candidate.src }, t('Cover updated'))}
                  >
                    {t('Use cover: {title}', { title: candidate.title })}
                  </MenuItem>
                ))}
              </>
            )}
            {effectiveCoverUrl && (
              <>
                <MenuSeparator />
                <MenuItem
                  icon={<RemixIcon name="refresh-line" size={14} />}
                  onClick={() => onSaveFields({ coverUrl: null, coverPreset: 'aurora' }, t('Cover updated'))}
                >
                  {t('Reset cover')}
                </MenuItem>
              </>
            )}
          </Menu>
        </div>
      </div>

      <div className="om-profile-hero-body">
        <div className="om-profile-hero-top">
          <div className="om-profile-identity">
            <Menu
              align="start"
              aria-label={t('Upload avatar')}
              trigger={
                <Button type="button" variant="plain" className="om-profile-avatar-btn" aria-label={t('Upload avatar')} disabled={mediaBusy === 'avatar'}>
                  <div className="om-profile-avatar-wrap">
                    <div className="om-profile-avatar" data-tone={avatarTone}>
                      {effectiveAvatarUrl && !avatarFailed ? (
                        <img
                          src={effectiveAvatarUrl}
                          alt={displayName || t('Creator Profile')}
                          className="om-profile-avatar-img"
                          referrerPolicy="no-referrer"
                          onError={() => setAvatarFailed(true)}
                        />
                      ) : (
                        <CreatorAvatar
                          authorId={data?.profile.viewerId || displayName || 'creator'}
                          authorName={displayName || data?.account.name || 'Creator'}
                          size="lg"
                        />
                      )}
                    </div>
                    <span className="om-profile-avatar-cam" aria-hidden="true">
                      <RemixIcon name="camera-fill" size={12} />
                    </span>
                    {data?.account.signedIn && <span className="om-profile-avatar-dot" aria-hidden="true" />}
                  </div>
                </Button>
              }
            >
              <MenuItem icon={<RemixIcon name="image-line" size={14} />} onClick={onPickAvatarFile}>
                {t('Upload avatar')}
              </MenuItem>
              {data?.profile.avatarUrl && (
                <MenuItem
                  icon={<RemixIcon name="refresh-line" size={14} />}
                  onClick={() => onSaveFields({ avatarUrl: null }, t('Avatar updated'))}
                >
                  {t('Remove custom avatar')}
                </MenuItem>
              )}
            </Menu>

            <div className="om-profile-meta">
              <div className="om-profile-name-row">
                <input
                  className="om-profile-inline-input om-profile-name-input"
                  aria-label={t('Display name')}
                  size={Math.max(4, Math.min(28, displayName.length + 1))}
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                  onBlur={() => {
                    if (data && displayName.trim() && displayName.trim() !== data.profile.displayName) {
                      onSaveFields({ displayName: displayName.trim() });
                    }
                  }}
                  onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                />

                {data?.account.signedIn ? (
                  <span className="om-html-status-pill" data-tone="success">
                    <RemixIcon name="shield-check-fill" size={12} />
                    <span>{data.account.plan ? `${t('Signed in')} · ${data.account.plan}` : t('Signed in')}</span>
                  </span>
                ) : (
                  <Button type="button" size="md" variant="plain" className="om-profile-action-btn" onClick={() => void startDirectAccountSignIn('header_signin')}>
                    {t('Sign in for Cloud Share')}
                  </Button>
                )}
              </div>

              <div className="om-profile-name-row">
                <input
                  className="om-profile-inline-input om-profile-handle-input"
                  aria-label={t('Handle')}
                  size={Math.max(4, Math.min(26, handle.length + 1))}
                  value={handle}
                  onChange={e => setHandle(e.target.value)}
                  onBlur={() => {
                    if (data && handle.trim() && handle.trim() !== data.profile.handle) {
                      onSaveFields({ handle: handle.trim() });
                    }
                  }}
                  onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                />
                <span className="om-profile-link-url-row">
                  <span className="om-profile-link-icon" aria-hidden="true">
                    <RemixIcon name="link" size={12} />
                  </span>
                  <input
                    type="url"
                    className="om-profile-inline-input om-profile-handle-input"
                    aria-label={t('Website')}
                    placeholder="https://example.com"
                    size={Math.max(12, Math.min(34, website.length + 1))}
                    value={website}
                    onChange={e => setWebsite(e.target.value)}
                    onBlur={commitWebsite}
                    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                  />
                </span>
              </div>

              <textarea
                rows={1}
                className="om-profile-inline-input om-profile-bio-input resize-none"
                aria-label={t('Bio')}
                value={bio}
                onChange={e => setBio(e.target.value)}
                onBlur={() => {
                  if (data && bio.trim() !== data.profile.bio) {
                    onSaveFields({ bio: bio.trim() });
                  }
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
              />
            </div>
          </div>

          <div className="om-profile-hero-actions">
            <Button type="button" size="lg" variant="primary" onClick={onOpenUpload}>
              <RemixIcon name="upload-2-fill" size={15} />
              <span>{t('Upload & Publish HTML')}</span>
              <span className="om-html-free-badge">{t('FREE')}</span>
            </Button>
            <Button type="button" size="lg" variant="plain" className="om-profile-tonal-btn" onClick={onOpenHtmlCommunity}>
              <RemixIcon name="apps-2-fill" size={15} />
              <span>{t('Community', undefined, 'home nav')}</span>
            </Button>
          </div>
        </div>

        <div className="om-profile-metrics" aria-label={t('Publishing Metrics')}>
          {metricCards.map(metric => (
            <div key={metric.tone} className="om-profile-metric-card" data-tone={metric.tone}>
              <span className="om-profile-metric-icon" data-tone={metric.tone}>
                <RemixIcon name={metric.icon} size={16} />
              </span>
              <div className="om-profile-metric-copy">
                <span className="om-profile-metric-value">
                  {loading && !data ? <Skeleton className="om-profile-metric-skeleton" /> : formatCompactMetric(metric.value)}
                </span>
                <span className="om-profile-metric-label">{metric.label}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
