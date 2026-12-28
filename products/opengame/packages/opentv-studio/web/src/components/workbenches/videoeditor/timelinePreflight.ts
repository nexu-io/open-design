import type { EditorTimelineClip, EditorTimelineState } from '@shared/types';
import { api } from '@/api/client';
import { buildExportTimeline, formatTimecode } from './timelineUtils';

export function timelineStitchOptions(nodeId: string, state?: EditorTimelineState) {
  if (!state) return { nodeId };
  const timeline = buildExportTimeline(state);
  const { aspectRatio, resolution, fps, keepClipAudio, burnSubtitles } = timeline;
  return { nodeId, timeline, aspectRatio, resolution, fps, keepClipAudio, burnSubtitles };
}

export function timelineSourceKey(projectId: string | null, clip: EditorTimelineClip) {
  return JSON.stringify([clip.sourceProjectId || projectId, clip.assetPath]);
}

export async function checkTimelineSources(
  projectId: string | null,
  timeline: EditorTimelineState,
  signal: AbortSignal,
) {
  const sourceKey = (clip: EditorTimelineClip) => timelineSourceKey(projectId, clip);
  const missing = new Set<string>();
  const sources = [...new Map(timeline.clips.map(clip => [sourceKey(clip), clip]))];
  // Bound simultaneous HEAD requests even on long timelines.
  for (let i = 0; i < sources.length; i += 8) {
    await Promise.all(sources.slice(i, i + 8).map(async ([key, clip]) => {
      const owner = clip.sourceProjectId || projectId;
      if (!owner || !await api.assetFileExists(owner, clip.assetPath, signal)) missing.add(key);
    }));
  }
  signal.throwIfAborted();
  const affected = timeline.clips
    .filter(c => (c.track === 'video' || !c.muted) && missing.has(sourceKey(c)))
    .sort((a, b) => a.startSec - b.startSec);
  return { missing, affected };
}

export function missingClipMessage(affected: EditorTimelineClip[], fps: number, isZh: boolean) {
  const first = affected[0];
  const time = formatTimecode(first.startSec, fps);
  return isZh
    ? `${affected.length} 个片段缺少素材，首个是 ${time} 的「${first.label}」（${first.assetPath}）`
    : `Missing media for ${affected.length} ${affected.length === 1 ? 'clip' : 'clips'}. First at ${time} · “${first.label}” (${first.assetPath}).`;
}
