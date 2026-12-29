import { PackagingControls, SpeakerControls } from './EditorPackaging';
import { isCloud } from '@/api/cloud';
import { useI18n } from '../../../store/useI18n';
import { useStore, type StoreApi } from 'zustand';
import React from 'react';
import RiResetLeftLine from 'open-design-ui/icons/reset-left-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiClosedCaptioningLine from 'open-design-ui/icons/closed-captioning-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiEqualizerLine from 'open-design-ui/icons/equalizer-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import RiScissorsCutLine from 'open-design-ui/icons/scissors-cut-line';
import RiVolumeMuteLine from 'open-design-ui/icons/volume-mute-line';
import RiVolumeUpLine from 'open-design-ui/icons/volume-up-line';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Input } from 'open-design-ui/input';
import { InputNumber } from 'open-design-ui/input-number';
import { Slider } from 'open-design-ui/slider';
import { cn } from 'open-design-ui/cn';
import type {
  EditorFilterPreset,
  EditorSubtitleItem,
  SubtitleStyleKind,
  EditorTimelineClip,
  EditorTimelineState,
  EditorTrackKind,
  EditorTransitionType,
} from '@shared/types';
import { SelectDropdown } from '@/components/common/SelectDropdown';
import { timelineThumbnailUrl } from '@shared/asset-urls';
import { api } from '@/api/client';
import { useAppStore } from '@/store/useAppStore';
import type { EditorSelection } from './EditorTimeline';
import {
  clampNum,
  computeActualContentEndSec,
  getPreviewCssFilter,
  MIN_CLIP_DURATION_SEC,
  roundSec,
  setTimelineKeepClipAudio,
  splitClipAtTime,
} from './timelineUtils';

export interface EditorInspectorProps {
  timeline: EditorTimelineState;
  title: string;
  onSeek: (seconds: number) => void;
  selection: EditorSelection;
  playhead: StoreApi<number>;
  isZh: boolean;
  onChangeTimeline: (next: EditorTimelineState, recordHistory?: boolean) => void;
  onApplyStyleToAll: (style: SubtitleStyleKind) => void;
  onSelect: (selection: EditorSelection) => void;
}

const PRIMARY_SPEED_PRESETS = [0.5, 1, 1.5, 2] as const;

const TRANSITION_OPTIONS: ReadonlyArray<{
  value: EditorTransitionType;
  zh: string;
  en: string;
}> = [
  { value: 'none', zh: '无', en: 'None' },
  { value: 'fade', zh: '淡入淡出', en: 'Fade' },
  { value: 'dissolve', zh: '叠化', en: 'Dissolve' },
  { value: 'wipeleft', zh: '左擦除', en: 'Wipe Left' },
  { value: 'wiperight', zh: '右擦除', en: 'Wipe Right' },
  { value: 'slideleft', zh: '左推入', en: 'Slide Left' },
];

const FILTER_TILES: ReadonlyArray<{
  id: EditorFilterPreset;
  zh: string;
  en: string;
}> = [
  { id: 'none', zh: '原色', en: 'Original' },
  { id: 'cinema', zh: '电影', en: 'Cinema' },
  { id: 'noir', zh: '黑白', en: 'Noir' },
  { id: 'warm', zh: '暖阳', en: 'Warm' },
  { id: 'cool', zh: '赛博', en: 'Cool' },
  { id: 'vivid', zh: '鲜明', en: 'Vivid' },
];

const SUBTITLE_STYLES: ReadonlyArray<{
  id: SubtitleStyleKind;
  zh: string;
  en: string;
}> = [
  { id: 'classic', zh: '经典底栏', en: 'Classic Bar' },
  { id: 'cinema', zh: '电影宽幕', en: 'Cinema Scope' },
  { id: 'vivid', zh: '醒目黄字', en: 'Vivid Yellow' },
];

export const EditorInspector: React.FC<EditorInspectorProps> = ({
  timeline,
  selection,
  title,
  onSeek,
  playhead,
  isZh,
  onChangeTimeline,
  onApplyStyleToAll,
  onSelect,
}) => {
  const { editorCaptions, editorGuardrails, editorPackaging } = useI18n();
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const selectedClip =
    selection?.kind === 'clip'
      ? timeline.clips.find((c) => c.id === selection.id) ?? null
      : null;
  const canSplitHere = useStore(playhead, seconds => selectedClip !== null &&
    seconds > selectedClip.startSec + 0.1 &&
    seconds < selectedClip.startSec + selectedClip.durationSec - 0.1);
  const selectedSubtitle =
    selection?.kind === 'subtitle'
      ? timeline.subtitles.find((s) => s.id === selection.id) ?? null
      : null;

  const updateClip = (
    clipId: string,
    patch: Partial<EditorTimelineClip>,
    recordHistory = true,
  ) => {
    const nextClips = timeline.clips.map((c) =>
      c.id === clipId ? { ...c, ...patch } : c,
    );
    onChangeTimeline({ ...timeline, clips: nextClips }, recordHistory);
  };

  const splitSelectedClip = (clipId: string) => {
    const prevIds = new Set(timeline.clips.map((c) => c.id));
    const nextClips = splitClipAtTime(timeline.clips, clipId, playhead.getState());
    if (nextClips !== timeline.clips) {
      onChangeTimeline({ ...timeline, clips: nextClips }, true);
      const rightClip = nextClips.find((c) => !prevIds.has(c.id));
      if (rightClip) {
        onSelect({ kind: 'clip', id: rightClip.id });
      }
    }
  };

  const deleteClip = (clipId: string) => {
    onChangeTimeline(
      { ...timeline, clips: timeline.clips.filter((c) => c.id !== clipId) },
      true,
    );
    onSelect(null);
  };

  const updateSubtitle = (
    subId: string,
    patch: Partial<EditorSubtitleItem>,
    recordHistory = true,
  ) => {
    const nextSubs = timeline.subtitles.map((s) =>
      s.id === subId ? { ...s, ...patch } : s,
    );
    onChangeTimeline({ ...timeline, subtitles: nextSubs }, recordHistory);
  };

  const deleteSubtitle = (subId: string) => {
    onChangeTimeline(
      { ...timeline, subtitles: timeline.subtitles.filter((s) => s.id !== subId) },
      true,
    );
    onSelect(null);
  };

  const renderBackToSettingsButton = () => isCloud() ? (
    <Button type="button" size="xs" variant="ghost" onClick={() => onSelect(null)}
      icon={<RiEqualizerLine size={13} aria-hidden="true" />}>
      {editorPackaging.settings}
    </Button>
  ) : (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      aria-label={isZh ? '返回工程设置' : 'Back to project settings'}
      title={isZh ? '工程设置' : 'Project settings'}
      icon={<RiEqualizerLine size={13} aria-hidden="true" />}
      onClick={() => onSelect(null)}
    />
  );

  // 1. Subtitle Inspector
  if (selectedSubtitle) {
    const activeStyle = selectedSubtitle.style ?? timeline.defaultSubtitleStyle ?? 'classic';
    const dur = Math.max(0.3, roundSec(selectedSubtitle.endSec - selectedSubtitle.startSec));

    return (
      <div className="otv-ve-inspector" data-testid="inspector-subtitle">
        <div className="otv-ve-inspector-head">
          <div className="otv-ve-inspector-title">
            <RiClosedCaptioningLine size={15} aria-hidden="true" />
            <span className="otv-ve-inspector-title-text">
              {isZh ? '字幕属性' : 'Subtitle Cue'}
            </span>
          </div>
          <div className="otv-ve-inspector-head-right">
            <span className="otv-ve-pill-badge is-info">{dur.toFixed(1)}s</span>
            {renderBackToSettingsButton()}
          </div>
        </div>

        <div className="otv-ve-inspector-body">
          <div className="otv-ve-field">
            <label className="otv-ve-label" htmlFor="ve-sub-text">
              {isZh ? '字幕内容' : 'Subtitle Text'}
            </label>
            <textarea
              key={selectedSubtitle.id}
              autoFocus={!selectedSubtitle.text}
              id="ve-sub-text"
              className="otv-ve-textarea"
              rows={3}
              value={selectedSubtitle.text}
              onChange={(e) =>
                updateSubtitle(selectedSubtitle.id, { text: e.target.value }, true)
              }
              placeholder={isZh ? '输入台词或旁白字幕…' : 'Enter subtitle text…'}
            />
          </div>

          {isCloud() && <SpeakerControls timeline={timeline} change={onChangeTimeline} cue={selectedSubtitle} />}

          <div className="otv-ve-field">
            <span className="otv-ve-label">{isZh ? '字幕样式' : 'Subtitle Style'}</span>
            <div className="otv-ve-pill-grid is-cols-3">
              {SUBTITLE_STYLES.map((st) => (
                <Button
                  key={st.id}
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="otv-editor-toggle"
                  aria-pressed={activeStyle === st.id}
                  onClick={() => {
                    if (activeStyle !== st.id) updateSubtitle(selectedSubtitle.id, { style: st.id }, true);
                  }}
                >
                  {isZh ? st.zh : st.en}
                </Button>
              ))}
            </div>
            <Button type="button" size="xs" variant="secondary" onClick={() => onApplyStyleToAll(activeStyle)}>
              {editorCaptions.applyAll}
            </Button>
          </div>

          <details className="otv-ve-disclosure">
            <summary className="otv-ve-disclosure-summary">
              <span className="otv-ve-disclosure-title">
                {isZh ? '起止时间' : 'Timing'}
              </span>
              <span className="otv-ve-disclosure-meta">
                <span className="otv-ve-disclosure-value">
                  {selectedSubtitle.startSec.toFixed(1)}s – {selectedSubtitle.endSec.toFixed(1)}s
                </span>
                <RiArrowRightSLine size={13} className="otv-ve-disclosure-chevron" aria-hidden="true" />
              </span>
            </summary>
            <div className="otv-ve-disclosure-body">
              <div className="otv-ve-field-grid">
                <div className="otv-ve-field">
                  <label className="otv-ve-label" htmlFor="ve-sub-start">
                    {isZh ? '开始 (s)' : 'Start (s)'}
                  </label>
                  <InputNumber
                    id="ve-sub-start"
                    size="small"
                    controls={false}
                    step={0.1}
                    precision={2}
                    min={0}
                    value={Number.isFinite(selectedSubtitle.startSec) ? selectedSubtitle.startSec : 0}
                    onValueChange={(next) => {
                      if (next === null || !Number.isFinite(next)) return;
                      const val = Math.max(0, next);
                      updateSubtitle(
                        selectedSubtitle.id,
                        {
                          startSec: roundSec(val),
                          endSec: Math.max(roundSec(val + 0.3), selectedSubtitle.endSec),
                        },
                        true,
                      );
                    }}
                  />
                </div>

                <div className="otv-ve-field">
                  <label className="otv-ve-label" htmlFor="ve-sub-end">
                    {isZh ? '结束 (s)' : 'End (s)'}
                  </label>
                  <InputNumber
                    id="ve-sub-end"
                    size="small"
                    controls={false}
                    step={0.1}
                    precision={2}
                    min={0.3}
                    value={Number.isFinite(selectedSubtitle.endSec) ? selectedSubtitle.endSec : 0.3}
                    onValueChange={(next) => {
                      if (next === null || !Number.isFinite(next)) return;
                      const val = Math.max(selectedSubtitle.startSec + 0.3, next);
                      updateSubtitle(selectedSubtitle.id, { endSec: roundSec(val) }, true);
                    }}
                  />
                </div>
              </div>
            </div>
          </details>
        </div>

        <div className="otv-ve-inspector-footer">
          <Button
            type="button"
            variant="danger"
            size="sm"
            icon={<RiDeleteBinLine size={13} aria-hidden="true" />}
            onClick={() => deleteSubtitle(selectedSubtitle.id)}
          >
            {isZh ? '删除字幕' : 'Delete Subtitle'}
          </Button>
        </div>
      </div>
    );
  }

  // 2. Audio Clip Inspector
  if (selectedClip && selectedClip.track !== 'video') {
    const trimStart = selectedClip.trimStartSec ?? 0;
    const speed = clampNum(selectedClip.speed ?? 1, 0.5, 2.0);
    const maxSource = Math.max(
      trimStart + selectedClip.durationSec * speed,
      selectedClip.sourceDurationSec ?? trimStart + selectedClip.durationSec * speed,
    );
    const trimEnd = selectedClip.trimEndSec ?? roundSec(trimStart + selectedClip.durationSec * speed);
    const maxAudioTrimStart = Math.max(
      MIN_CLIP_DURATION_SEC,
      roundSec(trimEnd - MIN_CLIP_DURATION_SEC),
    );
    const maxAudioDur = Math.max(
      MIN_CLIP_DURATION_SEC,
      roundSec((maxSource - trimStart) / speed),
    );
    const volPercent = Math.round((selectedClip.volume ?? 1) * 100);
    const audioTrackOptions: ReadonlyArray<{ id: Exclude<EditorTrackKind, 'video'>; zh: string; en: string }> = [
      { id: 'audio-vo', zh: '配音', en: 'Voiceover' },
      { id: 'audio-bgm', zh: '配乐', en: 'BGM' },
      { id: 'audio-sfx', zh: '音效', en: 'SFX' },
    ];

    return (
      <div className="otv-ve-inspector" data-testid="inspector-audio">
        <div className="otv-ve-inspector-head">
          <div className="otv-ve-inspector-title">
            <RiMusic2Line size={15} aria-hidden="true" />
            <span className="otv-ve-inspector-title-text" title={selectedClip.label}>
              {selectedClip.label || (isZh ? '音频片段' : 'Audio Clip')}
            </span>
          </div>
          <div className="otv-ve-inspector-head-right">
            <span className="otv-ve-pill-badge is-neutral">
              {selectedClip.durationSec.toFixed(1)}s
            </span>
            {renderBackToSettingsButton()}
          </div>
        </div>

        <div className="otv-ve-inspector-body">
          <div className="otv-ve-field">
            <span className="otv-ve-label">{isZh ? '所属音轨' : 'Audio Track'}</span>
            <div className="otv-ve-pill-grid is-cols-3">
              {audioTrackOptions.map((opt) => (
                <Button
                  key={opt.id}
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="otv-editor-toggle"
                  aria-pressed={selectedClip.track === opt.id}
                  onClick={() => updateClip(selectedClip.id, { track: opt.id }, true)}
                >
                  {isZh ? opt.zh : opt.en}
                </Button>
              ))}
            </div>
          </div>

          <div className="otv-ve-field">
            <div className="otv-ve-label-row">
              <span className="otv-ve-label">{isZh ? '音量增益' : 'Volume'}</span>
              <span className="otv-ve-value">
                {selectedClip.muted ? (isZh ? '静音' : 'Muted') : `${volPercent}%`}
              </span>
            </div>
            <div className="otv-ve-slider-with-btn">
              <div className="otv-ve-slider-grow">
                <Slider
                  label={isZh ? '音频音量' : 'Audio volume'}
                  value={volPercent}
                  min={0}
                  max={200}
                  step={5}
                  disabled={Boolean(selectedClip.muted)}
                  onPreview={(val) =>
                    updateClip(selectedClip.id, { volume: roundSec(val / 100) }, false)
                  }
                  onCommit={(val) =>
                    updateClip(selectedClip.id, { volume: roundSec(val / 100) }, true)
                  }
                />
              </div>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="otv-editor-toggle"
                data-active={selectedClip.muted}
                aria-label={selectedClip.muted ? (isZh ? '取消静音' : 'Unmute') : (isZh ? '静音' : 'Mute')}
                title={selectedClip.muted ? (isZh ? '取消静音' : 'Unmute') : (isZh ? '静音' : 'Mute')}
                icon={selectedClip.muted ? <RiVolumeMuteLine size={13} aria-hidden="true" /> : <RiVolumeUpLine size={13} aria-hidden="true" />}
                onClick={() =>
                  updateClip(selectedClip.id, { muted: !selectedClip.muted }, true)
                }
              />
            </div>
          </div>

          <details className="otv-ve-disclosure">
            <summary className="otv-ve-disclosure-summary">
              <span className="otv-ve-disclosure-title">
                {isZh ? '裁剪与精确时间' : 'Trim & Timing'}
              </span>
              <span className="otv-ve-disclosure-meta">
                <span className="otv-ve-disclosure-value">
                  {trimStart.toFixed(1)}s – {trimEnd.toFixed(1)}s
                </span>
                <RiArrowRightSLine size={13} className="otv-ve-disclosure-chevron" aria-hidden="true" />
              </span>
            </summary>
            <div className="otv-ve-disclosure-body">
              <div className="otv-ve-field">
                <label className="otv-ve-label" htmlFor="ve-audio-name">
                  {isZh ? '片段名称' : 'Clip Name'}
                </label>
                <Input
                  id="ve-audio-name"
                  type="text"
                  size="small"
                  value={selectedClip.label}
                  onChange={(e) => updateClip(selectedClip.id, { label: e.target.value }, true)}
                />
              </div>

              <div className="otv-ve-field-grid">
                <div className="otv-ve-field">
                  <label className="otv-ve-label" htmlFor="ve-audio-start">
                    {isZh ? '起始 (s)' : 'Start (s)'}
                  </label>
                  <InputNumber
                    id="ve-audio-start"
                    size="small"
                    controls={false}
                    step={0.1}
                    precision={2}
                    min={0}
                    value={Number.isFinite(selectedClip.startSec) ? selectedClip.startSec : 0}
                    onValueChange={(next) => {
                      if (next === null || !Number.isFinite(next)) return;
                      updateClip(
                        selectedClip.id,
                        { startSec: roundSec(Math.max(0, next)) },
                        true,
                      );
                    }}
                  />
                </div>

                <div className="otv-ve-field">
                  <label className="otv-ve-label" htmlFor="ve-audio-dur">
                    {isZh ? '时长 (s)' : 'Duration (s)'}
                  </label>
                  <InputNumber
                    id="ve-audio-dur"
                    size="small"
                    controls={false}
                    step={0.1}
                    precision={2}
                    min={MIN_CLIP_DURATION_SEC}
                    max={maxAudioDur}
                    value={Number.isFinite(selectedClip.durationSec) ? selectedClip.durationSec : MIN_CLIP_DURATION_SEC}
                    onValueChange={(next) => {
                      if (next === null || !Number.isFinite(next)) return;
                      const nextDur = clampNum(next, MIN_CLIP_DURATION_SEC, maxAudioDur);
                      updateClip(
                        selectedClip.id,
                        {
                          durationSec: roundSec(nextDur),
                          trimEndSec: roundSec(trimStart + nextDur * speed),
                        },
                        true,
                      );
                    }}
                  />
                </div>
              </div>

              <div className="otv-ve-field-grid">
                <div className="otv-ve-field">
                  <label className="otv-ve-label" htmlFor="ve-audio-trim-in">
                    {isZh ? '入点 (s)' : 'Trim In (s)'}
                  </label>
                  <InputNumber
                    id="ve-audio-trim-in"
                    size="small"
                    controls={false}
                    step={0.1}
                    precision={2}
                    min={0}
                    max={Math.max(0, roundSec(trimEnd - MIN_CLIP_DURATION_SEC))}
                    value={Number.isFinite(trimStart) ? trimStart : 0}
                    onValueChange={(next) => {
                      if (next === null || !Number.isFinite(next)) return;
                      const nextIn = clampNum(
                        next,
                        0,
                        Math.max(0, trimEnd - MIN_CLIP_DURATION_SEC),
                      );
                      const nextDur = Math.max(MIN_CLIP_DURATION_SEC, (trimEnd - nextIn) / speed);
                      updateClip(
                        selectedClip.id,
                        { trimStartSec: roundSec(nextIn), durationSec: roundSec(nextDur) },
                        true,
                      );
                    }}
                  />
                </div>
                <div className="otv-ve-field">
                  <label className="otv-ve-label" htmlFor="ve-audio-trim-out">
                    {isZh ? '出点 (s)' : 'Trim Out (s)'}
                  </label>
                  <InputNumber
                    id="ve-audio-trim-out"
                    size="small"
                    controls={false}
                    step={0.1}
                    precision={2}
                    min={roundSec(trimStart + MIN_CLIP_DURATION_SEC)}
                    max={Math.max(roundSec(trimStart + MIN_CLIP_DURATION_SEC), roundSec(maxSource))}
                    value={Number.isFinite(trimEnd) ? trimEnd : roundSec(trimStart + MIN_CLIP_DURATION_SEC)}
                    onValueChange={(next) => {
                      if (next === null || !Number.isFinite(next)) return;
                      const nextOut = clampNum(
                        next,
                        trimStart + MIN_CLIP_DURATION_SEC,
                        Math.max(trimStart + MIN_CLIP_DURATION_SEC, maxSource),
                      );
                      const nextDur = Math.max(MIN_CLIP_DURATION_SEC, (nextOut - trimStart) / speed);
                      updateClip(
                        selectedClip.id,
                        { trimEndSec: roundSec(nextOut), durationSec: roundSec(nextDur) },
                        true,
                      );
                    }}
                  />
                </div>
              </div>

              <Slider
                label={isZh ? '裁剪入点滑块' : 'Trim start slider'}
                value={Math.min(trimStart, maxAudioTrimStart)}
                min={0}
                max={maxAudioTrimStart}
                step={0.1}
                disabled={trimEnd <= MIN_CLIP_DURATION_SEC * 2 + 0.01}
                onPreview={(val) => {
                  const clampedIn = Math.min(val, Math.max(0, trimEnd - MIN_CLIP_DURATION_SEC));
                  const nextDur = Math.max(MIN_CLIP_DURATION_SEC, (trimEnd - clampedIn) / speed);
                  updateClip(
                    selectedClip.id,
                    { trimStartSec: roundSec(clampedIn), durationSec: roundSec(nextDur) },
                    false,
                  );
                }}
                onCommit={(val) => {
                  const clampedIn = Math.min(val, Math.max(0, trimEnd - MIN_CLIP_DURATION_SEC));
                  const nextDur = Math.max(MIN_CLIP_DURATION_SEC, (trimEnd - clampedIn) / speed);
                  updateClip(
                    selectedClip.id,
                    { trimStartSec: roundSec(clampedIn), durationSec: roundSec(nextDur) },
                    true,
                  );
                }}
              />
            </div>
          </details>
        </div>

        <div className="otv-ve-inspector-footer">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!canSplitHere}
            icon={<RiScissorsCutLine size={13} aria-hidden="true" />}
            onClick={() => splitSelectedClip(selectedClip.id)}
          >
            {isZh ? '分割' : 'Split'}
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            icon={<RiDeleteBinLine size={13} aria-hidden="true" />}
            onClick={() => deleteClip(selectedClip.id)}
          >
            {isZh ? '删除' : 'Delete'}
          </Button>
        </div>
      </div>
    );
  }

  // 3. Video / Image Clip Inspector
  if (selectedClip && selectedClip.track === 'video') {
    const isVideo = selectedClip.kind === 'video';
    const speed = clampNum(selectedClip.speed ?? 1, 0.5, 2.0);
    const trimStart = selectedClip.trimStartSec ?? 0;
    const maxSource = isVideo
      ? Math.max(
          trimStart + selectedClip.durationSec * speed,
          selectedClip.sourceDurationSec ?? trimStart + selectedClip.durationSec * speed,
        )
      : 60;
    const trimEnd = selectedClip.trimEndSec ?? roundSec(trimStart + selectedClip.durationSec * speed);
    const maxClipDur = Math.max(
      MIN_CLIP_DURATION_SEC,
      roundSec((maxSource - trimStart) / speed),
    );
    const isAtMinDur = maxClipDur <= MIN_CLIP_DURATION_SEC + 0.01;
    const volPercent = Math.round((selectedClip.volume ?? 1) * 100);
    const brightness = selectedClip.brightness ?? 0;
    const contrast = selectedClip.contrast ?? 1;
    const saturation = selectedClip.saturation ?? 1;
    const activeFilter = selectedClip.filterPreset ?? 'none';
    const isColorCustomized =
      activeFilter !== 'none' ||
      Math.abs(brightness) > 0.001 ||
      Math.abs(contrast - 1) > 0.001 ||
      Math.abs(saturation - 1) > 0.001;
    const activeFilterMeta = FILTER_TILES.find((f) => f.id === activeFilter);
    const colorSummary =
      activeFilter !== 'none'
        ? isZh
          ? activeFilterMeta?.zh ?? activeFilter
          : activeFilterMeta?.en ?? activeFilter
        : isColorCustomized
          ? isZh
            ? '已微调'
            : 'Adjusted'
          : isZh
            ? '原色'
            : 'Original';

    const activeTransition = selectedClip.transitionIn ?? 'none';
    const activeTransitionMeta = TRANSITION_OPTIONS.find((t) => t.value === activeTransition);
    const transitionSummary =
      activeTransition !== 'none'
        ? `${isZh ? activeTransitionMeta?.zh ?? activeTransition : activeTransitionMeta?.en ?? activeTransition} · ${(selectedClip.transitionDurationSec ?? 0.5).toFixed(1)}s`
        : isZh
          ? '无'
          : 'None';

    return (
      <div className="otv-ve-inspector" data-testid="inspector-video">
        <div className="otv-ve-inspector-head">
          <div className="otv-ve-inspector-title">
            {isVideo ? <RiFilmLine size={15} aria-hidden="true" /> : <RiImageLine size={15} aria-hidden="true" />}
            <span className="otv-ve-inspector-title-text" title={selectedClip.label}>
              {selectedClip.label || (isVideo ? (isZh ? '视频片段' : 'Video Clip') : isZh ? '图片画面' : 'Image Clip')}
            </span>
          </div>
          <div className="otv-ve-inspector-head-right">
            <span className="otv-ve-pill-badge is-neutral">
              {selectedClip.durationSec.toFixed(1)}s
            </span>
            {renderBackToSettingsButton()}
          </div>
        </div>

        <div className="otv-ve-inspector-body">
          {/* Primary: Clip Duration Slider */}
          <div className="otv-ve-field">
            <div className="otv-ve-label-row">
              <span className="otv-ve-label">{isZh ? '片段时长' : 'Clip Duration'}</span>
              <span className="otv-ve-value">
                {trimStart.toFixed(1)}s – {trimEnd.toFixed(1)}s
              </span>
            </div>
            <Slider
              label={isZh ? '片段时长滑块' : 'Clip duration slider'}
              value={clampNum(selectedClip.durationSec, MIN_CLIP_DURATION_SEC, maxClipDur)}
              min={MIN_CLIP_DURATION_SEC}
              max={maxClipDur}
              step={0.1}
              disabled={isAtMinDur}
              onPreview={(nextDur) =>
                updateClip(
                  selectedClip.id,
                  {
                    durationSec: roundSec(nextDur),
                    trimEndSec: roundSec(trimStart + nextDur * speed),
                  },
                  false,
                )
              }
              onCommit={(nextDur) =>
                updateClip(
                  selectedClip.id,
                  {
                    durationSec: roundSec(nextDur),
                    trimEndSec: roundSec(trimStart + nextDur * speed),
                  },
                  true,
                )
              }
            />
            {isAtMinDur && (
              <span className="otv-ve-field-note">
                {isZh ? '已为最短可调时长' : 'At minimum editable duration'}
              </span>
            )}
          </div>

          {/* Primary: Speed (Video only) */}
          {isVideo && (
            <div className="otv-ve-field">
              <div className="otv-ve-label-row">
                <span className="otv-ve-label">{isZh ? '播放倍速' : 'Speed'}</span>
                <span className="otv-ve-value">{speed}x</span>
              </div>
              <div className="otv-ve-pill-grid is-cols-4">
                {PRIMARY_SPEED_PRESETS.map((sp) => (
                  <Button
                    key={sp}
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="otv-editor-toggle"
                    aria-pressed={Math.abs(speed - sp) < 0.01}
                    onClick={() => {
                      const sourceSpan = Math.max(0.2, trimEnd - trimStart);
                      const nextDur = Math.max(MIN_CLIP_DURATION_SEC, roundSec(sourceSpan / sp));
                      updateClip(
                        selectedClip.id,
                        { speed: sp, durationSec: nextDur },
                        true,
                      );
                    }}
                  >
                    {sp}x
                  </Button>
                ))}
              </div>
            </div>
          )}

          {/* Primary: Volume + Mute (Video only) */}
          {isVideo && (
            <div className="otv-ve-field">
              <div className="otv-ve-label-row">
                <span className="otv-ve-label">{isZh ? '原片音量' : 'Clip Audio'}</span>
                <span className="otv-ve-value">
                  {selectedClip.muted ? (isZh ? '静音' : 'Muted') : `${volPercent}%`}
                </span>
              </div>
              <div className="otv-ve-slider-with-btn">
                <div className="otv-ve-slider-grow">
                  <Slider
                    label={isZh ? '片段音量' : 'Clip volume'}
                    value={volPercent}
                    min={0}
                    max={200}
                    step={5}
                    disabled={Boolean(selectedClip.muted)}
                    onPreview={(val) =>
                      updateClip(selectedClip.id, { volume: roundSec(val / 100) }, false)
                    }
                    onCommit={(val) =>
                      updateClip(selectedClip.id, { volume: roundSec(val / 100) }, true)
                    }
                  />
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="otv-editor-toggle"
                  data-active={selectedClip.muted}
                  aria-label={selectedClip.muted ? (isZh ? '取消静音' : 'Unmute') : (isZh ? '静音' : 'Mute')}
                  title={selectedClip.muted ? (isZh ? '取消静音' : 'Unmute') : (isZh ? '静音' : 'Mute')}
                  icon={selectedClip.muted ? <RiVolumeMuteLine size={13} aria-hidden="true" /> : <RiVolumeUpLine size={13} aria-hidden="true" />}
                  onClick={() =>
                    updateClip(selectedClip.id, { muted: !selectedClip.muted }, true)
                  }
                />
              </div>
            </div>
          )}

          {/* Progressive Disclosure 1: Color Grade */}
          <details className="otv-ve-disclosure" data-testid="disclosure-color">
            <summary className="otv-ve-disclosure-summary">
              <span className="otv-ve-disclosure-title">
                {isZh ? '画面调色' : 'Color Grade'}
              </span>
              <span className="otv-ve-disclosure-meta">
                <span className="otv-ve-disclosure-value">{colorSummary}</span>
                <RiArrowRightSLine size={13} className="otv-ve-disclosure-chevron" aria-hidden="true" />
              </span>
            </summary>
            <div className="otv-ve-disclosure-body">
              <div className="otv-ve-filter-grid">
                {FILTER_TILES.map((f) => {
                  const active = activeFilter === f.id;
                  const filterStr = getPreviewCssFilter({ filterPreset: f.id });
                  return (
                    <Button
                      key={f.id}
                      type="button"
                      variant="plain"
                      className={cn('otv-ve-filter-tile', active && 'is-active')}
                      onClick={() => updateClip(selectedClip.id, { filterPreset: f.id }, true)}
                    >
                      <span
                        className="otv-ve-filter-swatch"
                        style={{ filter: filterStr }}
                      >
                        {(() => {
                          const thumbSrc = api.getAssetFileUrl(activeProjectId, {
                            relativePath: selectedClip.assetPath,
                            url: timelineThumbnailUrl(selectedClip),
                            sourceProjectId: selectedClip.sourceProjectId,
                          });
                          return thumbSrc && selectedClip.kind === 'image' ? (
                            <img src={thumbSrc} alt="" />
                          ) : (
                            <span className="otv-ve-filter-grad" />
                          );
                        })()}
                      </span>
                      <span className="otv-ve-filter-name">{isZh ? f.zh : f.en}</span>
                    </Button>
                  );
                })}
              </div>

              <div className="otv-ve-color-sliders">
                <div className="otv-ve-slider-row">
                  <div className="otv-ve-label-row">
                    <span>{isZh ? '亮度' : 'Brightness'}</span>
                    <span>{brightness > 0 ? `+${brightness.toFixed(2)}` : brightness.toFixed(2)}</span>
                  </div>
                  <Slider
                    label={isZh ? '亮度' : 'Brightness'}
                    value={brightness}
                    min={-0.5}
                    max={0.5}
                    step={0.05}
                    onPreview={(val) => updateClip(selectedClip.id, { brightness: roundSec(val) }, false)}
                    onCommit={(val) => updateClip(selectedClip.id, { brightness: roundSec(val) }, true)}
                  />
                </div>

                <div className="otv-ve-slider-row">
                  <div className="otv-ve-label-row">
                    <span>{isZh ? '对比度' : 'Contrast'}</span>
                    <span>{contrast.toFixed(2)}</span>
                  </div>
                  <Slider
                    label={isZh ? '对比度' : 'Contrast'}
                    value={contrast}
                    min={0.5}
                    max={1.8}
                    step={0.05}
                    onPreview={(val) => updateClip(selectedClip.id, { contrast: roundSec(val) }, false)}
                    onCommit={(val) => updateClip(selectedClip.id, { contrast: roundSec(val) }, true)}
                  />
                </div>

                <div className="otv-ve-slider-row">
                  <div className="otv-ve-label-row">
                    <span>{isZh ? '饱和度' : 'Saturation'}</span>
                    <span>{saturation.toFixed(2)}</span>
                  </div>
                  <Slider
                    label={isZh ? '饱和度' : 'Saturation'}
                    value={saturation}
                    min={0}
                    max={2}
                    step={0.05}
                    onPreview={(val) => updateClip(selectedClip.id, { saturation: roundSec(val) }, false)}
                    onCommit={(val) => updateClip(selectedClip.id, { saturation: roundSec(val) }, true)}
                  />
                </div>
              </div>

              {isColorCustomized && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  icon={<RiResetLeftLine size={12} aria-hidden="true" />}
                  onClick={() =>
                    updateClip(
                      selectedClip.id,
                      {
                        filterPreset: 'none',
                        brightness: 0,
                        contrast: 1,
                        saturation: 1,
                      },
                      true,
                    )
                  }
                >
                  {isZh ? '重置调色' : 'Reset Color'}
                </Button>
              )}
            </div>
          </details>

          {/* Progressive Disclosure 2: Transition In */}
          <details className="otv-ve-disclosure" data-testid="disclosure-transition">
            <summary className="otv-ve-disclosure-summary">
              <span className="otv-ve-disclosure-title">
                {isZh ? '入场转场' : 'Transition'}
              </span>
              <span className="otv-ve-disclosure-meta">
                <span className="otv-ve-disclosure-value">{transitionSummary}</span>
                <RiArrowRightSLine size={13} className="otv-ve-disclosure-chevron" aria-hidden="true" />
              </span>
            </summary>
            <div className="otv-ve-disclosure-body">
              <SelectDropdown
                variant="ghost"
                className="otv-editor-toggle"
                value={activeTransition}
                options={TRANSITION_OPTIONS.map((t) => ({
                  value: t.value,
                  label: isZh ? t.zh : t.en,
                }))}
                onValueChange={(nextVal) =>
                  updateClip(
                    selectedClip.id,
                    {
                      transitionIn: nextVal as EditorTransitionType,
                      transitionDurationSec: selectedClip.transitionDurationSec ?? 0.5,
                    },
                    true,
                  )
                }
                ariaLabel={isZh ? '选择入场转场' : 'Select transition in'}
              />
              {activeTransition !== 'none' && (
                <div className="otv-ve-slider-row">
                  <div className="otv-ve-label-row">
                    <span>{isZh ? '转场时长' : 'Duration'}</span>
                    <span>{(selectedClip.transitionDurationSec ?? 0.5).toFixed(1)}s</span>
                  </div>
                  <Slider
                    label={isZh ? '转场时长' : 'Transition duration'}
                    value={selectedClip.transitionDurationSec ?? 0.5}
                    min={0.2}
                    max={2.0}
                    step={0.1}
                    onPreview={(val) =>
                      updateClip(selectedClip.id, { transitionDurationSec: roundSec(val) }, false)
                    }
                    onCommit={(val) =>
                      updateClip(selectedClip.id, { transitionDurationSec: roundSec(val) }, true)
                    }
                  />
                </div>
              )}
            </div>
          </details>

          {/* Progressive Disclosure 3: Timing & Label */}
          <details className="otv-ve-disclosure" data-testid="disclosure-timing">
            <summary className="otv-ve-disclosure-summary">
              <span className="otv-ve-disclosure-title">
                {isZh ? '精确时间与名称' : 'Timing & Label'}
              </span>
              <span className="otv-ve-disclosure-meta">
                <span className="otv-ve-disclosure-value">
                  {selectedClip.startSec.toFixed(1)}s {isZh ? '起' : 'start'}
                </span>
                <RiArrowRightSLine size={13} className="otv-ve-disclosure-chevron" aria-hidden="true" />
              </span>
            </summary>
            <div className="otv-ve-disclosure-body">
              <div className="otv-ve-field">
                <label className="otv-ve-label" htmlFor="ve-clip-name">
                  {isZh ? '片段名称' : 'Clip Name'}
                </label>
                <Input
                  id="ve-clip-name"
                  type="text"
                  size="small"
                  value={selectedClip.label}
                  onChange={(e) => updateClip(selectedClip.id, { label: e.target.value }, true)}
                />
              </div>

              <div className="otv-ve-field-grid">
                <div className="otv-ve-field">
                  <label className="otv-ve-label" htmlFor="ve-clip-start">
                    {isZh ? '起始 (s)' : 'Start (s)'}
                  </label>
                  <InputNumber
                    id="ve-clip-start"
                    size="small"
                    controls={false}
                    step={0.1}
                    precision={2}
                    min={0}
                    value={Number.isFinite(selectedClip.startSec) ? selectedClip.startSec : 0}
                    onValueChange={(next) => {
                      if (next === null || !Number.isFinite(next)) return;
                      updateClip(
                        selectedClip.id,
                        { startSec: roundSec(Math.max(0, next)) },
                        true,
                      );
                    }}
                  />
                </div>

                <div className="otv-ve-field">
                  <label className="otv-ve-label" htmlFor="ve-clip-dur">
                    {isZh ? '时长 (s)' : 'Duration (s)'}
                  </label>
                  <InputNumber
                    id="ve-clip-dur"
                    size="small"
                    controls={false}
                    step={0.1}
                    precision={2}
                    min={MIN_CLIP_DURATION_SEC}
                    max={maxClipDur}
                    value={Number.isFinite(selectedClip.durationSec) ? selectedClip.durationSec : MIN_CLIP_DURATION_SEC}
                    onValueChange={(next) => {
                      if (next === null || !Number.isFinite(next)) return;
                      const nextDur = clampNum(next, MIN_CLIP_DURATION_SEC, maxClipDur);
                      updateClip(
                        selectedClip.id,
                        {
                          durationSec: roundSec(nextDur),
                          trimEndSec: roundSec(trimStart + nextDur * speed),
                        },
                        true,
                      );
                    }}
                  />
                </div>
              </div>

              <div className="otv-ve-field-grid">
                <div className="otv-ve-field">
                  <label className="otv-ve-label" htmlFor="ve-clip-trim-in">
                    {isZh ? '入点 (s)' : 'Trim In (s)'}
                  </label>
                  <InputNumber
                    id="ve-clip-trim-in"
                    size="small"
                    controls={false}
                    step={0.1}
                    precision={2}
                    min={0}
                    max={Math.max(0, roundSec(trimEnd - MIN_CLIP_DURATION_SEC))}
                    value={Number.isFinite(trimStart) ? trimStart : 0}
                    onValueChange={(next) => {
                      if (next === null || !Number.isFinite(next)) return;
                      const nextIn = clampNum(
                        next,
                        0,
                        Math.max(0, trimEnd - MIN_CLIP_DURATION_SEC),
                      );
                      const nextDur = Math.max(MIN_CLIP_DURATION_SEC, (trimEnd - nextIn) / speed);
                      updateClip(
                        selectedClip.id,
                        { trimStartSec: roundSec(nextIn), durationSec: roundSec(nextDur) },
                        true,
                      );
                    }}
                  />
                </div>

                <div className="otv-ve-field">
                  <label className="otv-ve-label" htmlFor="ve-clip-trim-out">
                    {isZh ? '出点 (s)' : 'Trim Out (s)'}
                  </label>
                  <InputNumber
                    id="ve-clip-trim-out"
                    size="small"
                    controls={false}
                    step={0.1}
                    precision={2}
                    min={roundSec(trimStart + MIN_CLIP_DURATION_SEC)}
                    max={Math.max(roundSec(trimStart + MIN_CLIP_DURATION_SEC), roundSec(maxSource))}
                    value={Number.isFinite(trimEnd) ? trimEnd : roundSec(trimStart + MIN_CLIP_DURATION_SEC)}
                    onValueChange={(next) => {
                      if (next === null || !Number.isFinite(next)) return;
                      const nextOut = clampNum(
                        next,
                        trimStart + MIN_CLIP_DURATION_SEC,
                        Math.max(trimStart + MIN_CLIP_DURATION_SEC, maxSource),
                      );
                      const nextDur = Math.max(MIN_CLIP_DURATION_SEC, (nextOut - trimStart) / speed);
                      updateClip(
                        selectedClip.id,
                        { trimEndSec: roundSec(nextOut), durationSec: roundSec(nextDur) },
                        true,
                      );
                    }}
                  />
                </div>
              </div>
            </div>
          </details>
        </div>

        <div className="otv-ve-inspector-footer">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!canSplitHere}
            icon={<RiScissorsCutLine size={13} aria-hidden="true" />}
            onClick={() => splitSelectedClip(selectedClip.id)}
          >
            {isZh ? '分割片段' : 'Split'}
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            icon={<RiDeleteBinLine size={13} aria-hidden="true" />}
            onClick={() => deleteClip(selectedClip.id)}
          >
            {isZh ? '删除片段' : 'Delete'}
          </Button>
        </div>
      </div>
    );
  }

  // 4. Empty Selection: Minimal Project Settings
  const videoCount = timeline.clips.filter((c) => c.track === 'video').length;
  const audioCount = timeline.clips.filter((c) => c.track !== 'video').length;
  const subCount = timeline.subtitles.length;
  const totalSec = computeActualContentEndSec(timeline);

  const summaryParts: string[] = [];
  if (videoCount > 0) {
    summaryParts.push(isZh ? `${videoCount} 个画面` : `${videoCount} visual`);
  }
  if (audioCount > 0) {
    summaryParts.push(isZh ? `${audioCount} 音轨` : `${audioCount} audio`);
  }
  if (subCount > 0) {
    summaryParts.push(isZh ? `${subCount} 字幕` : `${subCount} subs`);
  }
  const summaryLabel =
    summaryParts.length > 0
      ? summaryParts.join(' · ')
      : isZh
        ? '暂无画面片段'
        : 'No clips yet';

  return (
    <div className="otv-ve-inspector" data-testid="inspector-project">
      <div className="otv-ve-inspector-head">
        <div className="otv-ve-inspector-title">
          <RiEqualizerLine size={15} aria-hidden="true" />
          <span className="otv-ve-inspector-title-text">
            {isZh ? '工程设置' : 'Project Settings'}
          </span>
        </div>
      </div>

      <div className="otv-ve-inspector-body">
        <div className="otv-ve-status-strip">
          <span className="otv-ve-status-text">{summaryLabel}</span>
          <span className="otv-ve-pill-badge is-neutral">{totalSec.toFixed(1)}s</span>
        </div>

        {isCloud() && <PackagingControls timeline={timeline} change={onChangeTimeline} title={title} onSeek={onSeek} />}

        <div className="otv-ve-toggle-list">
          <Checkbox
            className="otv-ve-toggle-row"
            title={
              isZh
                ? '关闭后导出成片将静音原始视频音轨，仅保留配音/配乐'
                : 'Mute source video audio and keep only voiceover/BGM'
            }
            checked={(timeline.packaging?.keepClipAudio ?? timeline.keepClipAudio) !== false}
            onChange={(e) => {
              onChangeTimeline(setTimelineKeepClipAudio(timeline, e.target.checked), true);
            }}
          >
            <span className="otv-ve-toggle-label">{isZh ? '保留原片声音' : 'Keep Clip Audio'}</span>
          </Checkbox>

          <Checkbox
            className="otv-ve-toggle-row"
            title={editorCaptions.burnHint}
            checked={timeline.burnSubtitles !== false}
            onChange={(e) =>
              onChangeTimeline({ ...timeline, burnSubtitles: e.target.checked }, true)
            }
          >
            <span className="otv-ve-toggle-label">{isZh ? '导出字幕' : 'Export Subtitles'}</span>
            {subCount > 0 && (
              <span className="otv-ve-pill-badge is-neutral otv-ve-toggle-badge">
                {isZh ? `${subCount} 条` : subCount}
              </span>
            )}
          </Checkbox>
        </div>

        {timeline.burnSubtitles !== false && (
          <div className="otv-ve-field" data-testid="ve-project-subtitle-style">
            <span className="otv-ve-label">{editorGuardrails.defaultSubtitleStyleLabel}</span>
            <div className="otv-ve-pill-grid is-cols-3">
              {(
                [
                  { id: 'classic', label: editorGuardrails.subtitleStyleClassic },
                  { id: 'cinema', label: editorGuardrails.subtitleStyleCinema },
                  { id: 'vivid', label: editorGuardrails.subtitleStyleVivid },
                ] as const
              ).map((style) => {
                const active = (timeline.defaultSubtitleStyle ?? 'classic') === style.id;
                return (
                  <Button
                    key={style.id}
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="otv-editor-toggle"
                    aria-pressed={active}
                    data-active={active}
                    data-testid={`ve-project-subtitle-style-${style.id}`}
                    onClick={() => onApplyStyleToAll(style.id)}
                  >
                    {style.label}
                  </Button>
                );
              })}
            </div>
          </div>
        )}

        <details className="otv-ve-disclosure" data-testid="disclosure-export-params">
          <summary className="otv-ve-disclosure-summary">
            <span className="otv-ve-disclosure-title">
              {isZh ? '导出参数' : 'Export Settings'}
            </span>
            <span className="otv-ve-disclosure-meta">
              <span className="otv-ve-disclosure-value">
                {timeline.fps} fps · {timeline.resolution.toUpperCase()}
              </span>
              <RiArrowRightSLine size={13} className="otv-ve-disclosure-chevron" aria-hidden="true" />
            </span>
          </summary>
          <div className="otv-ve-disclosure-body">
            <div className="otv-ve-field">
              <span className="otv-ve-label">{isZh ? '输出帧率 (FPS)' : 'Output FPS'}</span>
              <div className="otv-ve-pill-grid is-cols-3">
                {[24, 30, 60].map((fpsVal) => (
                  <Button
                    key={fpsVal}
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="otv-editor-toggle"
                    aria-pressed={timeline.fps === fpsVal}
                    onClick={() => onChangeTimeline({ ...timeline, fps: fpsVal }, true)}
                  >
                    {fpsVal} fps
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </details>

        <p className="otv-ve-inspector-hint">
          {isZh
            ? '点击时间线片段可裁剪、变速或调色。'
            : 'Click any timeline clip to trim, adjust speed, or color grade.'}
        </p>
      </div>
    </div>
  );
};
