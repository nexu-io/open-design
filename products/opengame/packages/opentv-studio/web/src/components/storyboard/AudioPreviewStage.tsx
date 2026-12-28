import React, { useEffect, useMemo, useRef, useState } from 'react';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiPauseLine from 'open-design-ui/icons/pause-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiTimeLine from 'open-design-ui/icons/time-line';
import RiVolumeUpLine from 'open-design-ui/icons/volume-up-line';
import { Button } from 'open-design-ui/button';
import { Slider } from 'open-design-ui/slider';
import type { NodeStatus } from '@shared/types';
import { getQueueCopy } from '@/i18n/video-orders';
import { useMediaScrubber } from '@/components/common/useMediaScrubber';
import { formatAudioClock } from './storyboardItems';

const WAVEFORM_BARS = [
  16, 28, 22, 40, 26, 56, 38, 64, 30, 52, 70, 44,
  34, 62, 78, 50, 36, 72, 86, 58, 42, 68, 82, 54,
  48, 76, 88, 60, 40, 66, 74, 46, 32, 58, 64, 38,
  28, 48, 56, 34, 24, 42, 36, 26, 20, 30, 22, 16,
];

interface AudioPreviewStageProps {
  audioUrl: string;
  title: string;
  durationHint?: number;
  status?: NodeStatus;
  audioRole?: 'voiceover' | 'bgm' | 'sfx' | 'audio';
  isZh: boolean;
}

export const AudioPreviewStage: React.FC<AudioPreviewStageProps> = ({
  audioUrl,
  title,
  durationHint,
  status,
  isZh,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [duration, setDuration] = useState<number>(durationHint ?? 0);

  useEffect(() => {
    setDuration(durationHint ?? 0);
  }, [audioUrl, durationHint]);

  const effectiveDuration = useMemo(() => {
    if (duration > 0) return duration;
    if (typeof durationHint === 'number' && durationHint > 0) return durationHint;
    return 0;
  }, [duration, durationHint]);

  const { playing, currentTime, scrubberStep, onSeekPreview, onSeekCommit, onSeekEnd } =
    useMediaScrubber({
      mediaRef: audioRef,
      mediaKey: audioUrl,
      duration: effectiveDuration,
    });

  const progressRatio = effectiveDuration > 0 ? Math.min(1, Math.max(0, currentTime / effectiveDuration)) : 0;
  const isQueued = status === 'queued';
  const isActive = status === 'running';
  const qCopy = getQueueCopy(isZh);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  if (!audioUrl) {
    return (
      <div className="otv-sb-audio-stage" aria-label={title}>
        <div className="otv-sb-audio-empty">
          {isActive ? (
            <>
              <RiLoader4Line size={22} className="otv-spin" aria-hidden="true" />
              <span>{isZh ? '正在生成音频…' : 'Generating audio…'}</span>
            </>
          ) : isQueued ? (
            <>
              <RiTimeLine size={22} className="otv-subtle" aria-hidden="true" />
              <span>{qCopy.audioQueued}</span>
            </>
          ) : (
            <>
              <RiVolumeUpLine size={22} className="otv-subtle" aria-hidden="true" />
              <span>
                {isZh
                  ? '暂无音频波形，可在下方编辑台词或描述后点击生成'
                  : 'No audio yet — edit the prompt below and click Generate'}
              </span>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="otv-sb-audio-stage" aria-label={title}>
      <audio
        key={audioUrl}
        ref={audioRef}
        src={audioUrl}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
      />

      <div className="otv-sb-waveform-box">
        <div className="otv-sb-waveform" aria-hidden="true">
          {WAVEFORM_BARS.map((heightPct, idx) => {
            const barRatio = (idx + 0.5) / WAVEFORM_BARS.length;
            const active = barRatio <= progressRatio;
            return (
              <span
                key={idx}
                className={`otv-sb-waveform-bar${active ? ' active' : ''}`}
                style={{ height: `${heightPct}%` }}
              />
            );
          })}
        </div>
        <div
          className="otv-sb-waveform-playhead"
          style={{ left: `${progressRatio * 100}%` }}
          aria-hidden="true"
        />
        <Slider
          label={isZh ? '拖动音频进度' : 'Seek audio'}
          className="otv-sb-waveform-slider"
          min={0}
          max={effectiveDuration || 1}
          step={scrubberStep}
          value={Math.min(currentTime, effectiveDuration || 1)}
          onPreview={onSeekPreview}
          onCommit={onSeekCommit}
          onTrack={onSeekEnd}
        />
      </div>

      <div className="otv-sb-audio-controls">
        <span className="otv-sb-audio-time">
          {formatAudioClock(currentTime)} / {formatAudioClock(effectiveDuration > 0 ? effectiveDuration : undefined)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="md"
          className="otv-sb-audio-play-btn"
          onClick={togglePlay}
          aria-label={playing ? (isZh ? '暂停音频' : 'Pause audio') : isZh ? '播放音频' : 'Play audio'}
          icon={playing ? <RiPauseLine size={16} aria-hidden="true" /> : <RiPlayLine size={16} aria-hidden="true" />}
        />
        <span className="otv-sb-audio-controls-spacer" aria-hidden="true" />
      </div>
    </div>
  );
};
