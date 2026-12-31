// Image / video / audio detail surface for the home plugin gallery.
//
// Visually this variant now matches the html-example and design-system
// modals — it reuses PreviewModal so every plugin variant shares the
// same chrome (title + subtitle, primary `Use plugin` CTA, sidebar
// toggle, fullscreen, plugin actions, close). The stage hosts the
// type-specific media (image / video / audio) via PreviewModal's
// `custom` view kind, and the right-side sidebar carries the prompt
// body + PluginMetaSections so users can read the prompt and inspect
// the manifest from the same column.

import { useEffect, useMemo, useState } from 'react';
import type {
  InstalledPluginRecord,
  PluginManifest,
} from '@open-design/contracts';
import { useI18n } from '../../i18n';
import { localizePluginChrome } from '../../i18n/plugin-content';
import { resolvePluginQueryFallback } from '../../state/projects';
import { Icon } from '../Icon';
import { localizePluginDescription, localizePluginTitle } from '../plugins-home/localization';
import {
  PreviewModal,
  type PreviewSharePopoverItem,
  type PreviewView,
} from '../PreviewModal';
import { PluginMetaSections } from './PluginMetaSections';
import { buildPluginShareUrl, PluginShareMenu } from './PluginShareMenu';
import { buildPluginUseMenu, pluginUsePrimaryAction } from './pluginUseMenu';
import type { PluginUseAction } from '../plugins-home/useActions';

interface Props {
  record: InstalledPluginRecord;
  onClose: () => void;
  onUse: (record: InstalledPluginRecord, action: PluginUseAction) => void;
  onDuplicate?: (record: InstalledPluginRecord) => void;
  isApplying?: boolean;
  hideUseAction?: boolean;
  // Analytics — forwarded to PreviewModal's share popover. Does NOT cover
  // the headerExtras PluginShareMenu (copy install command), which is a
  // separate menu.
  onSharePopoverItemClick?: (item: PreviewSharePopoverItem) => void;
}

interface MediaPreview {
  poster: string | null;
  videoUrl: string | null;
  audioUrl: string | null;
  isVideo: boolean;
  isAudio: boolean;
}

function readMedia(record: InstalledPluginRecord): MediaPreview {
  const preview = record.manifest?.od?.preview as
    | {
        type?: unknown;
        poster?: unknown;
        video?: unknown;
        gif?: unknown;
        audio?: unknown;
      }
    | undefined;
  if (!preview) {
    return {
      poster: null,
      videoUrl: null,
      audioUrl: null,
      isVideo: false,
      isAudio: false,
    };
  }
  const poster = typeof preview.poster === 'string' ? preview.poster : null;
  const video = typeof preview.video === 'string' ? preview.video : null;
  const gif = typeof preview.gif === 'string' ? preview.gif : null;
  const audio = typeof preview.audio === 'string' ? preview.audio : null;
  const t = typeof preview.type === 'string' ? preview.type.toLowerCase() : '';
  const isVideo = t === 'video' || Boolean(video);
  const isAudio = t === 'audio' || Boolean(audio);
  return {
    poster: poster ?? gif,
    videoUrl: video,
    audioUrl: audio,
    isVideo,
    isAudio,
  };
}

export function PluginMediaDetail({
  record,
  onClose,
  onUse,
  onDuplicate,
  isApplying,
  hideUseAction,
  onSharePopoverItemClick,
}: Props) {
  const { t, locale } = useI18n();
  const [copied, setCopied] = useState(false);

  const manifest: PluginManifest = record.manifest ?? ({} as PluginManifest);
  const od = manifest.od ?? {};
  const localizedTitle = localizePluginTitle(locale, record);
  const description = localizePluginDescription(locale, record);
  const pluginInfoLabel = localizePluginChrome(locale, 'pluginInfo');
  const query = resolvePluginQueryFallback(od.useCase?.query);
  const media = useMemo(() => readMedia(record), [record]);

  // Remember WHICH poster the browser reported as failed (record + URL)
  // rather than a bare flag: a dead host, a hotlink block or a decode error
  // then swaps in the unavailable / glyph states below instead of leaving the
  // browser's broken-image glyph — with the plugin title as alt text — in the
  // middle of the preview pane (#3894). The gallery card has degraded this way
  // since #2955; the detail stage never did.
  //
  // Keying on the pair means the failure clears itself the moment the stage
  // shows something else — another plugin, or a preview the daemon
  // repopulated after an offline flip — so a record never inherits the
  // previous failure, and a modal that swaps records in place never paints a
  // stale "unavailable" frame while a reset effect catches up. A failed image
  // is removed from the DOM, so the same pair can't re-report the error.
  const [failedPoster, setFailedPoster] = useState<{
    id: string;
    url: string;
  } | null>(null);
  const poster = media.poster !== null
    && !(
      failedPoster
      && failedPoster.id === record.id
      && failedPoster.url === media.poster
    )
    ? media.poster
    : null;
  // A poster that failed to load is not an asset the stage can show: an
  // image-only plugin degrades to the same state a poster-less one gets.
  const hasAsset = Boolean(poster || media.videoUrl || media.audioUrl);

  // Reset transient state when the active record swaps so the next
  // open never inherits the previous plugin's copied flag.
  useEffect(() => {
    setCopied(false);
  }, [record.id]);

  function handleCopy() {
    if (!query) return;
    void navigator.clipboard.writeText(query).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    });
  }

  // Stage content — image / video / audio renderer placed in a
  // centered scrollable container so portrait and landscape assets
  // both look good on a wide modal stage.
  const stage = (
    <div
      className="plugin-media-stage"
      data-detail-variant="media"
      data-testid="plugin-details-modal"
      data-plugin-id={record.id}
    >
      {!hasAsset ? (
        <div className="plugin-media-stage__empty">
          {t('fileViewer.previewUnavailable')}
        </div>
      ) : media.isVideo && media.videoUrl ? (
        <video
          className="plugin-media-stage__video"
          src={media.videoUrl}
          poster={media.poster ?? undefined}
          controls
          preload="none"
          playsInline
        />
      ) : media.isAudio && media.audioUrl ? (
        <div className="plugin-media-stage__audio">
          {poster ? (
            <img
              className="plugin-media-stage__audio-poster"
              src={poster}
              alt={localizedTitle}
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() => setFailedPoster({ id: record.id, url: poster })}
            />
          ) : (
            <div
              className="plugin-media-stage__audio-glyph"
              aria-hidden="true"
            >
              <Icon name="play" size={48} />
            </div>
          )}
          <audio
            className="plugin-media-stage__audio-player"
            src={media.audioUrl}
            controls
            preload="none"
          />
        </div>
      ) : poster ? (
        <img
          className="plugin-media-stage__image"
          src={poster}
          alt={localizedTitle}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedPoster({ id: record.id, url: poster })}
        />
      ) : null}
    </div>
  );

  const views: PreviewView[] = [
    {
      id: 'media',
      label: media.isVideo
        ? localizePluginChrome(locale, 'video')
        : media.isAudio
          ? localizePluginChrome(locale, 'audio')
          : localizePluginChrome(locale, 'image'),
      custom: stage,
    },
  ];

  // Sidebar — prompt body sits at the top so users see the example
  // prompt as soon as the panel opens; the manifest inspector
  // (PluginMetaSections) stacks underneath so workflow / capabilities
  // / source provenance are part of the same scroll column.
  const sidebar = (
    <div className="plugin-info-pane plugin-media-sidebar">
      {query ? (
        <section className="plugin-media-sidebar__prompt">
          <header className="plugin-media-sidebar__prompt-head">
            <span className="plugin-media-sidebar__prompt-label">
              {t('promptTemplates.promptLabel')}
            </span>
            <button
              type="button"
              className="plugin-media-sidebar__prompt-copy"
              onClick={handleCopy}
            >
              <Icon name={copied ? 'check' : 'copy'} size={14} />
              {copied
                ? t('promptTemplates.copyDone')
                : t('promptTemplates.copyPrompt')}
            </button>
          </header>
          <pre className="plugin-media-sidebar__prompt-body">{query}</pre>
        </section>
      ) : null}
      <PluginMetaSections
        record={record}
        omit={{ description: true, query: true }}
        compact
        heading={pluginInfoLabel}
      />
    </div>
  );

  return (
    <PreviewModal
      title={localizedTitle}
      subtitle={description || undefined}
      views={views}
      exportTitleFor={() => localizedTitle}
      shareTarget={{
        title: localizedTitle,
        description: description || undefined,
        url: buildPluginShareUrl(record),
      }}
      onClose={onClose}
      sidebar={{
        label: pluginInfoLabel,
        defaultOpen: true,
        contentKey: record.id,
        content: sidebar,
      }}
      primaryAction={hideUseAction
        ? undefined
        : {
            label: pluginUsePrimaryAction(record, t).label,
            onClick: () => onUse(record, pluginUsePrimaryAction(record, t).action),
            busy: !!isApplying,
            busyLabel: localizePluginChrome(locale, 'applying'),
            testId: `plugin-details-use-${record.id}`,
            menu: buildPluginUseMenu(record, onUse, t, onDuplicate),
          }}
      headerExtras={<PluginShareMenu record={record} variant="inline" />}
      onSharePopoverItemClick={onSharePopoverItemClick}
    />
  );
}
