import { useContext, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { InputNumber } from 'open-design-ui/input-number';
import { useI18n } from '../i18n/I18n';
import { usePlayerStore } from '../player/store/playerStore';
import { useStudioShellContext } from '../contexts/StudioContext';
import { RouteBriefsContext } from './unsentContent';
import { useNativeCaptionWrite } from './useNativeCaptionWrite';

export function ManualTextPanel({ kind = 'text', draftKey, allowSubtitleImport = false }: { kind?: 'text' | 'caption'; draftKey?: string; allowSubtitleImport?: boolean }) {
  const { t } = useI18n(), shell = useStudioShellContext(), { write, disabled } = useNativeCaptionWrite();
  const briefs = useContext(RouteBriefsContext);
  const [draft, setDraft] = useState(() => (draftKey && briefs?.captions?.get(draftKey)) || { text: '', duration: 3 });
  const { text, duration } = draft;
  const update = (text: string, duration: number) => {
    const next = { text, duration };
    setDraft(next);
    if (!briefs || !draftKey) return;
    if (text) (briefs.captions ??= new Map()).set(draftKey, next);
    else briefs.captions?.delete(draftKey);
  };
  const input = useRef<HTMLTextAreaElement>(null), subtitleInput = useRef<HTMLInputElement>(null);
  const add = async () => {
    const content = text.trim() || t('Default text');
    const lines = kind === 'caption' ? content.split(/\n+/).filter(Boolean) : [content];
    const ok = await write({ command: 'caption_add', textKind: kind, timelineStart: usePlayerStore.getState().currentTime,
      segments: lines.map((text, index) => ({ id: `cue-${index + 1}`, text, start: index * duration, end: (index + 1) * duration })) }, () => {
      // Projection opens Style and unmounts this field before the receipt arrives.
      if (draftKey && briefs?.captions?.get(draftKey) === draft) briefs.captions.delete(draftKey);
    });
    if (ok && kind === 'caption') setDraft(current => current === draft ? { ...current, text: '' } : current);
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
  return <section aria-label={t(kind === 'text' ? 'Text' : 'Manual captions')} className="flex min-h-0 flex-1 flex-col" onKeyDown={event => event.stopPropagation()}>
    {allowSubtitleImport && kind === 'caption' && <input ref={subtitleInput} hidden type="file" accept=".srt,.vtt" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importSubtitles(file); }} />}
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
      <label className="flex flex-col gap-2 text-step-11 text-text-2">{t(kind === 'text' ? 'Text' : 'Caption text')}
        <span className="om-field"><textarea ref={input} aria-label={t(kind === 'text' ? 'Text content' : 'Caption text')} rows={5} maxLength={20000} value={text} placeholder={t('Default text')} disabled={disabled} onChange={event => update(event.target.value, duration)} /></span>
      </label>
      {kind === 'caption' && <p className="text-step-11 text-text-3">{t('Each line becomes a caption. Adjust its timing on the timeline.')}</p>}
      <label className="flex items-center justify-between gap-3 text-step-11 text-text-2">{t(kind === 'text' ? 'Duration (seconds)' : 'Seconds per caption')}
        <InputNumber size="small" controls={false} className="w-24" aria-label={t('Duration (seconds)')} min={0.1} max={3600} step={0.1} precision={1} disabled={disabled} value={Number.isFinite(duration) ? duration : null} onValueChange={next => update(text, next ?? NaN)} />
      </label>
      <p className="text-step-11 leading-relaxed text-text-3">{t('Added at the playhead. Select the clip to edit its text, font and position.')}</p>
    </div>
    <div className="flex shrink-0 flex-col gap-2 border-t border-border p-3">
      <Button size="sm" variant="primary" className="w-full" disabled={disabled || !Number.isFinite(duration) || duration < 0.1 || duration > 3600 || (kind === 'caption' && !text.trim())} onClick={() => void add()}>{t(kind === 'text' ? 'Add text' : 'Add captions')}</Button>
      {allowSubtitleImport && kind === 'caption' && <Button size="xs" variant="ghost" disabled={disabled || Boolean(shell.writeBlockedReason)} onClick={() => subtitleInput.current?.click()}>{t('Import SRT / VTT')}</Button>}
    </div>
  </section>;
}
