import { Button } from 'open-design-ui/button';
import { Slider } from 'open-design-ui/slider';
import { Popover } from '@base-ui/react/popover';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/I18n';
import { useTimelineEditContextOptional } from '../../contexts/TimelineEditContext';
import { useStudioShellContextOptional } from '../../contexts/StudioContext';
import type { TimelineElement } from '../store/timelineElement';
import { usePlayerStore } from '../store/playerStore';
import { probeMediaUrl } from '../lib/mediaProbe';
import { resolveProjectMediaUrl } from './thumbnailUtils';
import { useTimelineReadOnlyPress } from './timelineReadOnly';
import { RiVolumeMuteLine, RiVolumeUpLine } from 'open-design-ui/icons';

const buttonClass = 'flex h-6 w-6 shrink-0 items-center justify-center rounded text-text-3 hover:bg-hover hover:text-text-0 disabled:opacity-40';

/** Track-level controls write each audible clip through the native batch/undo path. */
export function TimelineTrackAudioControls({ elements, trackLabel, isAudioOnly, hidden, onUnhide }: {
  elements: readonly TimelineElement[];
  trackLabel: string;
  isAudioOnly: boolean;
  hidden: boolean;
  onUnhide: () => void;
}) {
  const { t } = useI18n();
  const { onSetElementsAttributeQuiet } = useTimelineEditContextOptional();
  const shell = useStudioShellContextOptional();
  const readOnly = useTimelineReadOnlyPress();
  const projectId = usePlayerStore(state => state.timelineProjectId);
  const sourceUrl = (el: TimelineElement) =>
    resolveProjectMediaUrl(el.src, projectId, window.location.origin) ?? undefined;
  const sources = JSON.stringify([...new Set(elements.filter(el => el.tag === 'video').map(sourceUrl).filter((src): src is string => !!src))]);
  const [sourceAudio, setSourceAudio] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let active = true;
    void Promise.all((JSON.parse(sources) as string[]).map(async src => {
      const metadata = await probeMediaUrl(src);
      return metadata ? [src, metadata.hasAudio] as const : null;
    })).then(results => {
      if (active) setSourceAudio(Object.fromEntries(results.filter(result => result !== null)));
    });
    return () => { active = false; };
  }, [sources]);
  // Source audio capability is independent of current mute/gain. Runtime manifests
  // can omit hasAudio after unmuting; keep unknown video controls until a probe
  // positively identifies a silent source. Reuse the shared bounded probe cache.
  const clips = elements.filter(el => el.tag === 'audio' ||
    (el.tag === 'video' && (sourceAudio[sourceUrl(el) ?? ''] ?? el.hasAudio) !== false));
  const signature = clips.map(el => `${el.key ?? el.id}:${el.volume ?? 1}:${!!el.muted}`).join('|');
  const volume = Math.round((clips[0]?.volume ?? 1) * 100);
  const sliderVolume = Math.min(100, Math.max(0, volume));
  const mixed = clips.some(el => Math.round((el.volume ?? 1) * 100) !== volume);
  const muted = clips.length > 0 && clips.every(el => el.muted === true);
  const silent = muted || (isAudioOnly && hidden);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(sliderVolume);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const draftRef = useRef(sliderVolume);
  const dirtyRef = useRef(false);
  useEffect(() => {
    draftRef.current = sliderVolume;
    dirtyRef.current = false;
    setDraft(sliderVolume);
    setDirty(false);
  }, [signature, open]);
  const disabled = busy || !!readOnly || !onSetElementsAttributeQuiet || !!shell?.writeBlockedReason || !!shell?.renderQueue?.isRendering;
  if (!clips.length) return null;

  const save = async (attr: string, value: string | null, label: string) => {
    if (disabled || running.current || !onSetElementsAttributeQuiet) return;
    const exclusive = attr !== 'muted';
    if (exclusive) { running.current = true; setBusy(true); }
    try {
      const result = await onSetElementsAttributeQuiet(clips.map(element => ({ element, value })), attr, label);
      return !result || result.status === 'saved';
    } catch (error) {
      shell?.showToast(error instanceof Error ? error.message : 'Changes could not be saved.', 'error');
      return false;
    } finally { if (exclusive) { running.current = false; setBusy(false); } }
  };
  const shownVolume = silent && !dirty ? 0 : draft;
  const commitVolume = async (next: number) => {
    const saved = await save('data-volume', String(next / 100), 'Change volume');
    if (saved && next > 0 && silent) {
      const unmuted = !muted || await save('muted', null, 'Unmute audio');
      if (unmuted && isAudioOnly && hidden) onUnhide();
    }
    if (!saved) setDraft(sliderVolume);
    setDirty(false);
  };
  const muteLabel = t(silent ? 'Unmute audio' : 'Mute audio');
  return <div className="ml-2 flex shrink-0 items-center" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
    <Popover.Root open={open} onOpenChange={(nextOpen, details) => {
      // Pressing the speaker changes mute only; hover/focus owns the slider.
      if (details.reason === 'trigger-press') { details.cancel(); return; }
      setOpen(nextOpen);
    }}>
      <Popover.Trigger openOnHover delay={150} closeDelay={250}
        className={buttonClass} aria-pressed={silent} disabled={disabled}
        onFocus={() => setOpen(true)}
        onClick={() => void (async () => {
          const saved = await save('muted', silent ? null : 'true', silent ? 'Unmute audio' : 'Mute audio');
          if (saved && silent && isAudioOnly && hidden) onUnhide();
        })()}
        render={<Button variant="plain" aria-label={`${muteLabel} · ${trackLabel}`}>
          {silent ? <RiVolumeMuteLine size={16} /> : <RiVolumeUpLine size={16} />}
        </Button>}
      />
      <Popover.Portal><Popover.Positioner side="top" align="center" sideOffset={6} collisionPadding={12} className="z-150">
        <Popover.Popup
          initialFocus={false}
          finalFocus={false}
          aria-label={t('Volume')}
          className="hf-floating-motion flex items-center gap-2 rounded-lg bg-surface px-3 py-2 text-text-1 shadow-menu outline-none"
          onKeyDown={event => {
            if (event.key === 'Escape' && dirtyRef.current) {
              draftRef.current = sliderVolume;
              dirtyRef.current = false;
              setDraft(sliderVolume);
              setDirty(false);
            }
          }}
          onContextMenu={() => {
            if (dirtyRef.current) {
              draftRef.current = sliderVolume;
              dirtyRef.current = false;
              setDraft(sliderVolume);
              setDirty(false);
            }
          }}
        >
          <Slider
            label={t('Volume')}
            min={0}
            max={100}
            step={1}
            value={shownVolume}
            disabled={disabled}
            onPreview={next => {
              draftRef.current = next;
              dirtyRef.current = true;
              setDraft(next);
              setDirty(true);
            }}
            onCommit={next => {
              draftRef.current = next;
              dirtyRef.current = false;
              setDraft(next);
              setDirty(true);
              void commitVolume(next);
            }}
            onTrack={() => {
              if (!dirtyRef.current) return;
              dirtyRef.current = false;
              if (mixed) {
                void commitVolume(draftRef.current);
              } else {
                setDirty(false);
              }
            }}
            className="w-24 data-disabled:cursor-not-allowed data-disabled:opacity-30"
          />
          <span className="min-w-8 text-right font-mono text-step-11 tabular-nums">{mixed && !dirty && !silent ? t('Mixed') : `${shownVolume}%`}</span>
        </Popover.Popup>
      </Popover.Positioner></Popover.Portal>
    </Popover.Root>
  </div>;
}
