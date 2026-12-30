import { Button } from 'open-design-ui/button';
import { useCloudMotionEditor } from '../../motion/cloudMotionEntry';
import { inspectCaptionTrack } from '../../motion/captionWorkspace';
import { Tooltip } from "../../components/ui/Tooltip";
import { useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../../i18n/I18n';
import { useTimelineEditContextOptional } from '../../contexts/TimelineEditContext';
import { useStudioShellContextOptional } from '../../contexts/StudioContext';
import { useTimelineReadOnlyPress } from './timelineReadOnly';
import { VisibilityButton } from './TimelineTrackPlainHeader';
import { TimelineTrackAudioControls } from './TimelineTrackAudioControls';
import type { TimelineEditCallbacks } from './timelineCallbacks';
import type { TimelineElement } from '../store/timelineElement';
import { trackKind, type TrackIdentity } from './timelineTrackIdentity';
import { RiDeleteBinLine, RiLockLine, RiLockUnlockLine } from "open-design-ui/icons";

export function TimelineTrackControls({ elements, track, number, label, hidden, audioOnly, toggleHidden, children, identity }: {
  elements: readonly TimelineElement[]; track: number; number: number | null; label: string;
  hidden: boolean; audioOnly: boolean; toggleHidden: TimelineEditCallbacks['onToggleTrackHidden'];
  children?: ReactNode;
  identity?: TrackIdentity;
}) {
  const { t } = useI18n();
  const edits = useTimelineEditContextOptional();
  const shell = useStudioShellContextOptional();
  const cloud = useCloudMotionEditor();
  const readOnly = useTimelineReadOnlyPress();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const locked = elements.some(el => el.timelineLocked);
  const disabled = busy || !!readOnly || !!shell?.writeBlockedReason || !!shell?.renderQueue?.isRendering;
  const run = async (action: () => Promise<unknown> | unknown, exclusive = false) => {
    if (disabled || running.current) return;
    if (exclusive) { running.current = true; setBusy(true); }
    try { await action(); }
    catch (error) { shell?.showToast(error instanceof Error ? error.message : 'Changes could not be saved.', 'error'); }
    finally { if (exclusive) { running.current = false; setBusy(false); } }
  };
  const kind = identity?.kind || trackKind(elements), code = identity?.code || `${kind}${number || 1}`;
  const name = t('Track {number}' , { number: number ?? '' });
  const badgeDescription = t(identity?.label || 'Track');
  const compositionPath = shell?.activeCompPath || 'index.html';
  const caption = cloud && kind === 'C' && shell && elements.find(el =>
    el.timelineRole !== 'caption-empty' && (!el.sourceFile || el.sourceFile === compositionPath));
  const lockLabel = t(locked ? 'Unlock track' : 'Lock track');
  return <div className="motion-track-controls" aria-label={name}
    onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <Tooltip label={`${code} · ${caption ? t('Track style') : badgeDescription} · ${label}`} wrap>
      {caption && shell ? <Button variant="plain" className="motion-track-kind motion-track-badge"
        data-track-kind={kind} aria-label={`${code} · ${t('Track style')}`} onClick={() => {
          inspectCaptionTrack({ projectId: shell.projectId, compositionPath, trackClipId: caption.key || caption.id });
        }}>{code}</Button>
        : <span className="motion-track-kind motion-track-badge" data-track-kind={kind}
            data-main-track={identity?.isMain || undefined} aria-label={`${code} · ${badgeDescription}`}>{code}</span>}
    </Tooltip>
    <Tooltip label={lockLabel} wrap><Button variant="plain" type="button" aria-label={`${lockLabel} · ${name}`}
      aria-pressed={locked} disabled={disabled || !edits.onSetElementsAttributeQuiet}
      onClick={() => void run(() => edits.onSetElementsAttributeQuiet?.(elements.map(element => ({ element, value: locked ? null : '' })), 'data-timeline-locked', locked ? 'Unlock track' : 'Lock track'))}>{locked ? <RiLockLine size={16} /> : <RiLockUnlockLine size={16} />}</Button></Tooltip>
    {!audioOnly && <VisibilityButton hidden={hidden} trackNumber={track} trackDisplayNumber={number} asMute={false} onToggle={toggleHidden} disabled={disabled || !toggleHidden} />}
    <TimelineTrackAudioControls elements={elements} trackLabel={name} isAudioOnly={audioOnly} hidden={hidden}
      onUnhide={() => { void toggleHidden?.(track, false, number); }} />
    {children}
    <Tooltip label={t('Delete track')} wrap><Button variant="plain" type="button" aria-label={`${t('Delete track')} · ${name}`}
      disabled={disabled || locked || !edits.onDeleteTrack} onClick={() => void run(() => edits.onDeleteTrack?.(track), true)}><RiDeleteBinLine size={16} /></Button></Tooltip>
  </div>;
}
