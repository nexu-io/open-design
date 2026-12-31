import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiPauseLine from 'open-design-ui/icons/pause-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiRhythmLine from 'open-design-ui/icons/rhythm-line';
import RiVolumeMuteLine from 'open-design-ui/icons/volume-mute-line';
import RiVolumeUpLine from 'open-design-ui/icons/volume-up-line';
import { Button } from 'open-design-ui/button';
import { Slider } from 'open-design-ui/slider';
import { computeQuickSpawnPosition } from '@shared/canvas-graph';
import { normalizeAudioMode } from '@shared/node-validation';
import type { CanvasNodeData } from '@shared/types';
import { api } from '@/api/client';
import { speechVoiceState, speechVoiceLabel } from '@shared/model-capabilities';
import { useMediaScrubber } from '@/components/common/useMediaScrubber';
import { GenerationModeIcon } from '../GenerationModeIcon';
import { resolveNodeModeSwitchPatch } from '@/components/canvas/nodeModeSelection';
import { audioEditorPrompt } from '@shared/node-validation';
import { selectAudioNodeModel, useAppStore } from '@/store/useAppStore';
import { formatMediaTime } from '@/utils/mediaPlayback';
import { getUploadPreviewUrl } from '@/utils/uploadPreviewCache';
import { usePreviewRetry } from './RecoverableMedia';
import { NodeFrame } from './NodeFrame';

const WAVE_BARS = [9, 17, 13, 22, 16, 25, 14, 19, 11, 21, 15, 18, 10, 16, 12, 20];

interface AudioNodePlayerProps {
  previewKey: string;
  audioUrl: string;
  durationHint?: number;
  isZh: boolean;
  onSelect: () => void;
}

const AudioNodePlayer: React.FC<AudioNodePlayerProps> = ({
  previewKey,
  audioUrl,
  durationHint,
  isZh,
  onSelect,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fallbackDurationRef = useRef(durationHint ?? 0);
  fallbackDurationRef.current = durationHint ?? 0;
  const [duration, setDuration] = useState(durationHint ?? 0);
  const [muted, setMuted] = useState(false);
  const [ready, setReady] = useState(false);

  const attachAudio = useCallback((el: HTMLAudioElement | null) => {
    if (!el) return;
    audioRef.current = el;
    setReady(false);
    setMuted(false);
    const stopWhenHidden = () => {
      if (document.hidden) el.pause();
    };
    document.addEventListener('visibilitychange', stopWhenHidden);
    return () => {
      document.removeEventListener('visibilitychange', stopWhenHidden);
      el.pause();
      audioRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    setDuration(fallbackDurationRef.current);
    const el = audioRef.current;
    if (el && audioUrl && el.readyState >= 1) {
      setReady(true);
      if (Number.isFinite(el.duration) && el.duration > 0) {
        setDuration(el.duration);
      }
    }
  }, [previewKey, audioUrl]);

  const { playing, currentTime, scrubberStep, onSeekPreview, onSeekCommit, onSeekEnd } =
    useMediaScrubber({
      mediaRef: audioRef,
      mediaKey: previewKey,
      duration,
    });

  const maxDuration = duration > 0 ? duration : 1;
  const progressRatio = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const muteLabel = muted
    ? (isZh ? '恢复试听声音' : 'Unmute preview')
    : (isZh ? '静音试听' : 'Mute preview');

  const togglePlay = (e: React.MouseEvent) => {
    onSelect();
    e.stopPropagation();
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  };

  return (
    <div className="otv-audio-player nodrag">
      <audio
        key={previewKey}
        ref={attachAudio}
        muted={muted}
        src={audioUrl}
        preload="metadata"
        onError={() => {
          setReady(false);
        }}
        onLoadedMetadata={(e) => {
          setReady(true);
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
      />
      <Button
        type="button"
        variant="plain"
        className="otv-audio-play-btn"
        onClick={togglePlay}
        aria-label={playing ? (isZh ? '暂停音频' : 'Pause audio') : (isZh ? '播放音频' : 'Play audio')}
      >
        {playing ? <RiPauseLine size={13} aria-hidden="true" /> : <RiPlayLine size={13} aria-hidden="true" />}
      </Button>

      <div className="otv-audio-wave-wrap">
        <div className="otv-audio-wave-bars">
          {WAVE_BARS.map((h, idx) => {
            const active = idx / WAVE_BARS.length <= progressRatio;
            return (
              <span
                key={idx}
                className={`otv-audio-bar ${active ? 'active' : ''}`}
                style={{ height: h }}
              />
            );
          })}
        </div>
        <Slider
          label={isZh ? '试听进度' : 'Seek audio'}
          className="otv-audio-scrubber"
          min={0}
          max={maxDuration}
          step={scrubberStep}
          value={Math.min(currentTime, maxDuration)}
          onPreview={onSeekPreview}
          onCommit={onSeekCommit}
          onTrack={onSeekEnd}
        />
      </div>

      <span className="otv-audio-time">
        {formatMediaTime(playing ? currentTime : duration, duration)}
      </span>
      {ready && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="otv-audio-mute-btn"
          icon={muted ? <RiVolumeMuteLine size={16} /> : <RiVolumeUpLine size={16} />}
          aria-label={muteLabel}
          title={muteLabel}
          onClick={(event) => {
            onSelect();
            event.stopPropagation();
            setMuted((value) => !value);
          }}
        />
      )}
    </div>
  );
};

function formatVoiceDisplay(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (trimmed.includes('_') || trimmed.length > 18) return undefined;
  return trimmed;
}

export const AudioNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as CanvasNodeData;
  const locale = useAppStore((s) => s.locale);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const models = useAppStore((s) => s.models);
  const providers = useAppStore((s) => s.providers);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const defaultModels = useAppStore((s) => s.userSettings.defaultModels);
  const updateNode = useAppStore((s) => s.updateNode);
  const selectNode = useAppStore((s) => s.selectNode);
  const addNode = useAppStore((s) => s.addNode);
  const isZh = locale === 'zh-CN';

  const output = nodeData.outputAssets?.[0];
  const src = output
    ? api.getAssetFileUrl(activeProjectId, output)
    : nodeData.uploadState === 'uploading'
      ? (getUploadPreviewUrl(id) ?? '')
      : '';
  const { url: audioUrl, retryPreview } = usePreviewRetry(src);

  // A take can reuse the same file, and different canvases can reuse a node id.
  const take = nodeData.takeHistory?.at(nodeData.activeTakeIndex ?? -1);
  const previewKey = JSON.stringify([activeProjectId, activeCanvasId, output?.id, take?.id, audioUrl]);

  const model = useAppStore(state => selectAudioNodeModel(state, nodeData.model, nodeData.providerId));
  const mode = model?.supportedModes?.length === 1 ? model.supportedModes[0] : nodeData.mode;
  const modeLabel =
    !nodeData.model && output
      ? isZh
        ? '音频素材'
        : 'Audio'
      : mode === 'text-to-music'
        ? isZh
          ? '背景配乐'
          : 'Music'
        : mode === 'text-to-sfx' || mode === 'text-to-sound-effects'
          ? isZh
            ? '环境音效'
            : 'Sound Effect'
          : isZh
            ? '角色配音'
            : 'Voiceover';
  const isTts = Boolean(nodeData.model || !output) && mode !== 'text-to-music' && mode !== 'text-to-sfx' && mode !== 'text-to-sound-effects';
  const { voice } = speechVoiceState(model, nodeData);
  const voiceDisplay = voice ? speechVoiceLabel(voice, isZh, model) : formatVoiceDisplay(nodeData.voiceId || nodeData.speakerVoice);
  const eyebrowRight = [modeLabel, isTts ? voiceDisplay : ''].filter(Boolean).join(' · ');

  const ensureSelected = useCallback(() => {
    const { selectedNodeIds } = useAppStore.getState();
    if (!selected || selectedNodeIds.length !== 1 || selectedNodeIds[0] !== id) {
      selectNode(id);
    }
  }, [id, selectNode, selected]);

  const applyQuickAudioMode = (mode: 'text-to-speech' | 'text-to-music' | 'text-to-sfx') => {
    const patch = resolveNodeModeSwitchPatch({
      nodeType: 'audio',
      nodeData,
      modeId: mode,
      models,
      providers,
      accountStatus,
      defaultModels,
    });
    updateNode(id, patch);
    selectNode(id);
  };

  const quickTryItems: Array<{
    mode: 'text-to-speech' | 'text-to-music' | 'text-to-sfx';
    label: string;
  }> = [
    {
      mode: 'text-to-speech',
      label: isZh ? '配音旁白' : 'Voiceover TTS',
    },
    {
      mode: 'text-to-music',
      label: isZh ? '音乐配乐' : 'Background Music',
    },
    {
      mode: 'text-to-sfx',
      label: isZh ? '场景音效' : 'Scene SFX',
    },
  ];

  const activeAudioMode = normalizeAudioMode(
    nodeData.mode,
    nodeData.audioTrackKind,
    nodeData.model,
  );

  const spawnAudioToVideo = () => {
    const activeCanvas = useAppStore.getState().getActiveCanvas();
    const anchor = activeCanvas?.nodes.find((n) => n.id === id);
    const position = anchor
      ? computeQuickSpawnPosition(activeCanvas?.nodes ?? [], anchor, 'downstream', 'video')
      : undefined;
    addNode('video', {
      position,
      data: { mode: 'lipsync' },
      connectFromId: id,
      sourceHandle: 'out_audio',
      targetHandle: 'audio',
    });
  };

  return (
    <NodeFrame
      id={id}
      nodeType="audio"
      retryPreview={retryPreview}
      data={nodeData}
      selected={selected}
      mediaFrameless={!audioUrl}
      widthOverride={audioUrl ? 400 : 292}
      layoutSignature={audioUrl ? 'player' : 'empty'}
      eyebrowRight={eyebrowRight}
    >
      {audioUrl ? (
        <AudioNodePlayer
          previewKey={previewKey}
          audioUrl={audioUrl}
          durationHint={output?.durationSec ?? nodeData.durationSec}
          isZh={isZh}
          onSelect={ensureSelected}
        />
      ) : (
        <div className="otv-media-empty otv-media-empty-rich otv-audio-empty-rich" style={{ minHeight: 244 }}>
          <div className="otv-empty-stage-center">
            <span className="otv-empty-stage-glyph" aria-hidden="true">
              <RiRhythmLine size={46} />
            </span>
            {audioEditorPrompt(nodeData) && (
              <div className="otv-media-empty-prompt" data-has-prompt="true">
                {audioEditorPrompt(nodeData)}
              </div>
            )}
          </div>

          <div className="otv-empty-try-section nodrag">
            <span className="otv-empty-try-kicker">{isZh ? '尝试：' : 'Try:'}</span>
            <div className="otv-empty-try-list">
              {quickTryItems.map((item) => (
                <Button
                  key={item.mode}
                  type="button"
                  variant="plain"
                  size="xs"
                  className="otv-empty-try-row"
                  data-active={activeAudioMode === item.mode ? 'true' : 'false'}
                  onClick={(e) => {
                    e.stopPropagation();
                    applyQuickAudioMode(item.mode);
                  }}
                >
                  <GenerationModeIcon mode={item.mode} />
                  <span className="otv-empty-try-label">{item.label}</span>
                  <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
                </Button>
              ))}
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-empty-try-row"
                onClick={(e) => {
                  e.stopPropagation();
                  spawnAudioToVideo();
                }}
              >
                <RiFilmLine size={13} aria-hidden="true" />
                <span className="otv-empty-try-label">
                  {isZh ? '音频生视频' : 'Audio to Video'}
                </span>
                <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>
      )}
    </NodeFrame>
  );
};
