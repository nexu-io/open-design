import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Skeleton } from '../components/ui/Skeleton';
import { Popover } from '../components/ui/Popover';
import { useI18n } from '../i18n/I18n';
import { useCloudMotionEditor } from './cloudMotionEntry';
import { useStudioShellContext, useStudioPlaybackContext } from '../contexts/StudioContext';
import { captionTrackCode, captionTrackText, useCaptionWorkspace, type CaptionMode } from './captionWorkspace';
import { useCaptionTracks } from './useCaptionTracks';
import { useCaptionSurfaceActive } from './useCaptionSurfaceActive';
import { useTranscriptServiceAvailable } from './useTranscriptServiceAvailable';
import { RiArrowDownSLine, RiClosedCaptioningLine, RiEyeLine, RiEyeOffLine, RiText } from 'open-design-ui/icons';

export function TimelineCaptionsMenu() {
  if (useCloudMotionEditor()) return null;
  return <CaptionVisibilityMenu />;
}

function CaptionVisibilityMenu() {
  const { t } = useI18n();
  const visible = useCaptionSurfaceActive('timeline');
  const transcriptServiceAvailable = useTranscriptServiceAvailable();
  const { projectId, activeCompPath } = useStudioShellContext();
  const { timelineElements, refreshKey } = useStudioPlaybackContext();
  const { tracks, loading, failed, refresh, change, toggle, disabled } = useCaptionTracks(visible, refreshKey);
  const label = (track: typeof tracks[number]) => `${captionTrackCode(track, tracks, timelineElements)} · ${captionTrackText(track, timelineElements) || t(track.label)}`;
  const on = tracks.some(track => track.kind === 'caption' && track.settings.visible);
  const [open, setOpen] = useState(false);
  const go = (mode: CaptionMode, trackId?: string) => { setOpen(false); useCaptionWorkspace.getState().open(projectId, { compositionPath: activeCompPath || 'index.html', mode, trackId }); };
  return <Popover open={open} onOpenChange={setOpen} side="top" align="end" tooltip={t(tracks.length ? on ? 'Captions on' : 'Captions off' : 'Captions')} aria-label={t('Caption visibility')} trigger={<Button size="xs" variant={on ? 'secondary' : 'ghost'} aria-label={t('Caption visibility')} aria-pressed={on} className="motion-timeline-status-control shrink-0"><RiClosedCaptioningLine size={16} /><span>{t(loading ? 'Loading…' : failed ? 'Unavailable' : on ? 'On' : 'Off')}</span><RiArrowDownSLine size={12} /></Button>}>
    <div className="flex w-56 max-w-[calc(100vw-3rem)] flex-col gap-2">
      <h3 className="text-step-12 font-semibold">{t('Captions')}</h3>
      {!failed && !loading && <div role="radiogroup" aria-label={t('Caption visibility')} className="flex gap-1">
        {[true, false].map(value => <Button key={String(value)} size="xs" role="radio" aria-checked={on === value} variant={on === value ? 'secondary' : 'ghost'} className="flex-1" disabled={disabled || tracks.some(track => track.kind === 'caption' && track.locked && track.settings.visible !== value)} onClick={() => { void toggle(value); }}>{t(value ? 'On' : 'Off')}</Button>)}
      </div>}
      {failed ? <Button size="xs" onClick={() => void refresh()}>{t('Retry')}</Button> : loading ? <Skeleton className="h-8 w-full" /> : tracks.map(track => <div key={track.id} className="flex min-w-0 items-center gap-1">
        <Button size="xs" variant="ghost" className="min-w-0 flex-1 justify-start" onClick={() => go('style', track.id)}><span className="truncate">{label(track)}</span></Button>
        <Button variant="ghost" size="xs" aria-label={t(track.settings.visible ? 'Hide {track}' : 'Show {track}', { track: label(track) })} disabled={disabled || track.locked} aria-pressed={track.settings.visible} icon={(track.settings.visible ? <RiEyeLine size={14} /> : <RiEyeOffLine size={14} />)} onClick={() => void change(track.id, { visible: !track.settings.visible })} />
      </div>)}
      <div className="flex flex-col gap-1 border-t border-border pt-2">
        {transcriptServiceAvailable && <Button size="xs" variant="ghost" className="justify-start" onClick={() => go('auto')}><RiClosedCaptioningLine size={14} />{t('Auto captions')}</Button>}
        <Button size="xs" variant="ghost" className="justify-start" onClick={() => go('manual')}><RiText size={14} />{t('Add captions')}</Button>
      </div>
    </div>
  </Popover>;
}
