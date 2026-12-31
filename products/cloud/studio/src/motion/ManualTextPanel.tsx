import { useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { InputNumber } from 'open-design-ui/input-number';
import { useI18n } from '../i18n/I18n';
import { usePlayerStore } from '../player/store/playerStore';
import { useStudioShellContext } from '../contexts/StudioContext';
import { RemixIcon } from '../icons/RemixIcons';
import { useNativeCaptionWrite } from './useNativeCaptionWrite';

export function ManualTextPanel({ kind = 'text', allowSubtitleImport = false, compact = false }: {
  kind?: 'text' | 'caption';
  allowSubtitleImport?: boolean;
  compact?: boolean;
}) {
  const { t } = useI18n(), shell = useStudioShellContext(), { write, disabled } = useNativeCaptionWrite();
  const [text, setText] = useState(''), [duration, setDuration] = useState(3);
  const input = useRef<HTMLTextAreaElement>(null), subtitleInput = useRef<HTMLInputElement>(null);
  const add = async () => {
    const content = text.trim() || t('Default text');
    const lines = kind === 'caption' ? content.split(/\n+/).filter(Boolean) : [content];
    const ok = await write({ command: 'caption_add', textKind: kind, timelineStart: usePlayerStore.getState().currentTime,
      segments: lines.map((text, index) => ({ id: `cue-${index + 1}`, text, start: index * duration, end: (index + 1) * duration })) });
    if (ok && kind === 'caption') setText(current => current === text ? '' : current);
  };
  const importSubtitles = async (file: File) => {
    try {
      if (file.size > 2_000_000) throw new Error('Subtitle file exceeds 2 MB');
      const subtitles = await file.text();
      await write({ command: 'caption_add', subtitles, timelineStart: usePlayerStore.getState().currentTime });
    } catch (error) {
      shell.showToast(t(error instanceof Error ? error.message : 'Caption update failed'), 'error');
    }
  };
  const durationLabel = t(kind === 'text' ? 'Duration (seconds)' : compact ? 'Caption duration (seconds)' : 'Seconds per caption');
  const canAdd = !disabled && Number.isFinite(duration) && duration >= 0.1 && duration <= 3600 && (kind !== 'caption' || Boolean(text.trim()));
  return <section aria-label={t(kind === 'text' ? 'Text' : 'Manual captions')}
    className={compact ? 'flex flex-col gap-4' : 'flex min-h-0 flex-1 flex-col'} onKeyDown={event => event.stopPropagation()}>
    {allowSubtitleImport && kind === 'caption' && <input ref={subtitleInput} hidden type="file" accept=".srt,.vtt" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importSubtitles(file); }} />}
    {compact && <h2 className="text-step-14 font-semibold">{t('Add subtitles')}</h2>}
    <div className={compact ? 'flex flex-col gap-3' : 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3'}>
      <label className="flex flex-col gap-2 text-step-11 text-text-2">
        {t(kind === 'text' ? 'Text' : 'Caption text')}
        <span className="om-field"><textarea ref={input} aria-label={t(kind === 'text' ? 'Text content' : 'Caption text')} rows={5} maxLength={20000}
          value={text} placeholder={t(compact ? 'Type or paste captions, one per line' : 'Default text')}
          disabled={disabled} onChange={event => setText(event.target.value)} /></span>
      </label>
      {!compact && kind === 'caption' && <p className="text-step-11 text-text-3">{t('Each line becomes a caption. Adjust its timing on the timeline.')}</p>}
      <label className="flex items-center justify-between gap-3 text-step-11 text-text-2">
        {durationLabel}
        <span className="om-field w-24"><input aria-label={compact ? durationLabel : t('Duration (seconds)')} type="number" min={0.1} max={3600} step={0.1} disabled={disabled} value={Number.isFinite(duration) ? duration : ''} onChange={event => setDuration(event.target.value === '' ? NaN : Number(event.target.value))} /></span>
      </label>
      {!compact && <p className="text-step-11 leading-relaxed text-text-3">{t('Added at the playhead. Select the clip to edit its text, font and position.')}</p>}
    </div>
    <div className={compact ? 'flex flex-col gap-2' : 'flex shrink-0 flex-col gap-2 border-t border-border p-3'}>
      <Button variant="primary" className={compact ? "om-caption-submit w-full" : "w-full"} disabled={!canAdd} onClick={() => void add()}>
        {t(compact ? 'Add to timeline' : kind === 'text' ? 'Add text' : 'Add captions')}
      </Button>
      {allowSubtitleImport && kind === 'caption' &&
        <Button size={compact ? 'md' : 'sm'} variant="ghost" disabled={disabled || Boolean(shell.writeBlockedReason)} onClick={() => subtitleInput.current?.click()}>
          {compact && <RemixIcon name="upload-2-line" size={15} />}{t('Import SRT / VTT')}
        </Button>}
    </div>
  </section>;
}
