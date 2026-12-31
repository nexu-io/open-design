import { useEffect, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { CAPTION_STYLES, type CaptionSettings } from '../../../shared/caption-style';
import { useDockLayoutStore } from '../components/dock/dockLayoutStore';
import { isTextEditableSelection } from '../components/editor/domEditing';
import { PropertyLabel } from '../components/editor/PropertyLabel';
import type { PropertyPanelProps } from '../components/editor/propertyPanelTypes';
import { useStudioPlaybackContext, useStudioShellContext } from '../contexts/StudioContext';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { usePlayerStore } from '../player/store/playerStore';
import { resolveTimelineIdForSelection } from '../utils/studioHelpers';
import { belongsToCaptionTrack, captionTrackCode, useCaptionWorkspace } from './captionWorkspace';
import { useCloudMotionEditor } from './cloudMotionEntry';
import { useCaptionSurfaceActive } from './useCaptionSurfaceActive';
import { useCaptionTracks } from './useCaptionTracks';
import './cloudCaptionPanel.css';

type AppearanceProps = {
  settings: CaptionSettings;
  disabled: boolean;
  onChange: (patch: Partial<CaptionSettings>) => void;
};

function CaptionPresets({ settings, disabled, onChange, title, code }: AppearanceProps & { title: string; code?: string }) {
  const { t } = useI18n();
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between">
        <PropertyLabel label={title} className="text-panel-text-2" />
        {code && <span className="text-step-11 text-panel-text-3">{code}</span>}
      </div>
      <div className="om-caption-presets grid grid-cols-2 gap-2" role="group" aria-label={t('Caption style')}>
        {CAPTION_STYLES.map(style => {
          const pressed = settings.preset === style.id;
          return <Button className="om-caption-preset" key={style.id} variant="ghost" disabled={disabled}
            aria-label={t(style.label)} aria-pressed={pressed} onClick={() => onChange({ preset: style.id })}>
            <span className="min-w-0 rounded-sm px-1.5 py-0.5 text-center text-step-13" style={{
              background: style.background, color: style.color, textShadow: style.shadow,
              fontWeight: style.weight, fontFamily: style.id === 'cinema' ? 'Georgia,serif' : 'Arial,sans-serif',
            }}>{t(style.label)}</span>
            {pressed && <RemixIcon name="check-line" size={12} />}
          </Button>;
        })}
      </div>
    </div>
  );
}

function CaptionPlacement({ settings, disabled, showScale, onChange }: AppearanceProps & { showScale: boolean }) {
  const { t } = useI18n();
  const sizes = [...new Set([0.75, 1, 1.25, 1.5, settings.scale])].sort((a, b) => a - b);
  const index = sizes.indexOf(settings.scale);
  return (
    <div className="om-caption-settings grid items-center gap-2.5">
      {showScale && <>
        <PropertyLabel label={t('Font size')} className="text-panel-text-2" />
        <div className="om-caption-setting" role="group" aria-label={t('Caption size')}>
          <IconButton variant="ghost" size="sm" aria-label={t('Decrease font size')} disabled={disabled || index === 0}
            icon={<RemixIcon name="subtract-line" size={15} />} onClick={() => onChange({ scale: sizes[index - 1] })} />
          <span className="tabular-nums" aria-live="polite">{Math.round(settings.scale * 100)}%</span>
          <IconButton variant="ghost" size="sm" aria-label={t('Increase font size')} disabled={disabled || index === sizes.length - 1}
            icon={<RemixIcon name="add-line" size={15} />} onClick={() => onChange({ scale: sizes[index + 1] })} />
        </div>
      </>}
      <PropertyLabel label={t('Position')} className="text-panel-text-2" />
      <div className="om-caption-setting" role="group" aria-label={t('Caption position')}>
        {(['top', 'center', 'bottom'] as const).map(position =>
          <Button variant="ghost" size="sm" className="min-w-0 flex-auto" key={position}
            disabled={disabled} aria-pressed={settings.position === position} onClick={() => onChange({ position })}>
            {t(position === 'top' ? 'Top' : position === 'center' ? 'Center' : 'Bottom')}
          </Button>)}
      </div>
    </div>
  );
}

// Keep selection focus outside the dock slot: a closed Properties tab has no mounted content.
export function useCloudCaptionInspector(enabled: boolean) {
  const cloud = useCloudMotionEditor();
  const { projectId, activeCompPath } = useStudioShellContext();
  const compositionPath = activeCompPath || 'index.html';
  const { timelineElements } = useStudioPlaybackContext();
  const active = enabled && cloud;
  const selected = usePlayerStore(s => active ? s.selectedElementId : null);
  const multiple = usePlayerStore(s => active && s.selectedElementIds.size > 1);
  const inspection = useCaptionWorkspace(s => cloud ? s.inspection : undefined);
  const created = useCaptionWorkspace(s => cloud ? s.requests[projectId] : undefined);
  // Wait for the new timeline elements, then consume the request once. Returning to
  // the creation panel must not reselect an old caption or replace a draft.
  useEffect(() => {
    if (!created?.selectClip || !created.trackId || created.compositionPath !== compositionPath) return;
    const target = timelineElements.find(el => (!el.sourceFile || el.sourceFile === compositionPath)
      && belongsToCaptionTrack(el, created.trackId!));
    if (!target || useCaptionWorkspace.getState().requests[projectId] !== created) return;
    useCaptionWorkspace.setState(state => {
      const requests = { ...state.requests };
      delete requests[projectId];
      return { requests };
    });
    usePlayerStore.getState().setSelectedElementId(target.key || target.id);
  }, [created, timelineElements, projectId, compositionPath]);
  useEffect(() => {
    if (inspection && (selected || multiple || inspection.projectId !== projectId || inspection.compositionPath !== compositionPath)) {
      useCaptionWorkspace.setState({ inspection: undefined });
    }
  }, [inspection, selected, multiple, projectId, compositionPath]);
  const element = selected && !multiple ? timelineElements.find(el => (el.key || el.id) === selected) : undefined;
  const clip = element && (!element.sourceFile || element.sourceFile === compositionPath)
    && (element.timelineRole === 'caption' || element.timelineRole === 'caption-empty'
        || (element.domId || element.id).startsWith('transcript-')) ? element : undefined;
  const focus = clip && selected;
  useEffect(() => {
    if (focus) useDockLayoutStore.getState().activatePanel('design');
  }, [focus]);
  if (!active || multiple) return null;
  if (clip) return { clip };
  if (selected || inspection?.projectId !== projectId || inspection.compositionPath !== compositionPath) return null;
  return { inspection };
}

type InspectorProps = NonNullable<ReturnType<typeof useCloudCaptionInspector>> & {
  selection: PropertyPanelProps['element'];
  children: (controls?: PropertyPanelProps['captionControls']) => ReactNode;
};

export function CloudCaptionProperties({ clip, inspection, selection, children }: InspectorProps) {
  const { t } = useI18n();
  const { projectId, activeCompPath } = useStudioShellContext();
  const { refreshKey, timelineElements } = useStudioPlaybackContext();
  const active = useCaptionSurfaceActive('design');
  const local = useCaptionTracks(active, refreshKey, true);
  const { tracks } = local;
  const reference = clip ?? (inspection
    ? timelineElements.find(el => (el.key || el.id) === inspection.trackClipId) : undefined);
  const track = reference && tracks.find(item => belongsToCaptionTrack(reference, item.id));
  const cueId = clip && clip.timelineRole !== 'caption-empty' ? clip.hfId || clip.domId || clip.id : undefined;
  const [trackScope, setTrackScope] = useState<string>();
  useEffect(() => { setTrackScope(undefined); }, [cueId, projectId, activeCompPath, track?.id]);

  // Keep the native editor mounted while caption metadata loads.
  const renderProperties = (controls?: PropertyPanelProps['captionControls']) =>
    <div className="om-cloud-captions h-full min-h-0">{children(controls)}</div>;
  if (!active || !track || track.kind !== 'caption' || track.cueCount === 0 || local.failed) return renderProperties();
  const single = !!cueId && trackScope !== cueId;
  const laneCueId = reference && (reference.hfId || reference.domId || reference.id);
  const settings = single ? track.cueSettings?.[cueId]
    : laneCueId && (track.cueSettings?.[laneCueId] ?? (reference.track === track.track ? track.settings : undefined));
  // An unresolved selection must never fall back to a write to every cue.
  if (!settings || !laneCueId) return renderProperties();
  const disabled = local.disabled || track.locked || Boolean(clip?.timelineLocked);
  const subtitles = tracks.filter(item => item.kind === 'caption' && item.cueCount > 0);
  const apply = (patch: Partial<CaptionSettings>, applyToAll = false) => {
    if (disabled) return;
    const laneCueIds = timelineElements
      .filter(item => item.track === reference.track && belongsToCaptionTrack(item, track.id) && item.timelineRole !== 'caption-empty')
      .map(item => item.hfId || item.domId || item.id);
    void local.mutate({
      command: 'caption_update', transcriptId: track.id, captionSettings: patch,
      appearanceTarget: { ...(single ? { cueId } : { laneCueId, laneCueIds }), ...(applyToAll && { applyToAll }) },
    });
  };
  const code = captionTrackCode(track, tracks, timelineElements, reference);
  const scope = (cueId || !track.settings.visible || track.locked) && <div className="flex flex-col gap-2">
    {cueId && <div role="group" aria-label={t('Captions')} className="om-caption-setting">
      <Button variant="ghost" size="sm" className="min-w-0 flex-auto" aria-pressed={single}
        onClick={() => setTrackScope(undefined)}>{t('Current caption')}</Button>
      <Button variant="ghost" size="sm" className="min-w-0 flex-auto" aria-pressed={!single}
        onClick={() => setTrackScope(cueId)}>{t('Track style')}</Button>
    </div>}
    {!track.settings.visible && <span className="text-step-11 text-panel-text-3">{t('Captions hidden')}</span>}
    {track.locked && <span className="text-step-11 text-panel-text-3">{t('Unlock the caption track before changing it')}</span>}
  </div>;
  // Timeline selection can lead the preview by a frame. Never pair another cue's
  // text, font or opacity bindings with the selected cue's appearance commands.
  const editingCue = single && clip && selection && isTextEditableSelection(selection)
    && (selection.sourceFile || 'index.html') === (clip.sourceFile || activeCompPath || 'index.html')
    && (selection.id === (clip.domId || clip.id)
      || resolveTimelineIdForSelection(selection, timelineElements, activeCompPath) === (clip.key || clip.id));
  const presets = <CaptionPresets settings={settings} disabled={disabled} onChange={apply}
    title={t(cueId ? 'Style' : 'Track style')} code={editingCue ? undefined : code} />;
  const placement = <div className="mt-2.5 flex flex-col gap-3">
    <CaptionPlacement settings={settings} showScale={!single} disabled={disabled} onChange={apply} />
    <Button variant="secondary" disabled={disabled || subtitles.some(item => item.locked)
      || (subtitles.length === 1 && track.cueCount < 2)} onClick={() => apply({}, true)}>
      {t('Apply to all captions')}
    </Button>
  </div>;

  if (editingCue) return renderProperties({ scope, code, presets, placement });

  return <section data-motion-inspector="true" aria-label={t('Caption style')}
    className="om-cloud-captions h-full min-h-0 overflow-y-auto overscroll-contain text-step-12 text-panel-text-1">
    <div className="flex flex-col gap-2.5 px-4 pb-4 pt-3">
      {scope}
      <div>
        {presets}
        {placement}
      </div>
    </div>
  </section>;
}
