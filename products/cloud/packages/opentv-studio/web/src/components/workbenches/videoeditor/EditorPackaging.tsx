import { useContext } from 'react';
import { PortalContainer } from '@/productRoot';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { ColorPicker } from 'open-design-ui/color-picker';
import type { EditorCardStyle, EditorSubtitleItem, EditorTimelineState } from '@shared/types';
import { subtitleInk } from '@shared/editor-subtitle';
import { useI18n } from '../../../store/useI18n';
import { cardWindows, speakerAppearance } from './packagingPreview';

type Props = {
  timeline: EditorTimelineState;
  change: (timeline: EditorTimelineState) => void;
};

export function PackagingControls({ timeline, change, title, onSeek }: Props & {
  title: string;
  onSeek: (seconds: number) => void;
}) {
  const { editorPackaging: t } = useI18n();
  const packaging = timeline.packaging ?? {};
  const { titleCard, endingCard } = packaging;
  const setCard = (key: 'titleCard' | 'endingCard', style: EditorCardStyle | null) => {
    const next = { ...packaging };
    if (key === 'titleCard') {
      next.titleCard = style ? { title: title.slice(0, 240), ...titleCard, style } : null;
    } else {
      next.endingCard = style ? { text: t.endText, ...endingCard, style } : null;
    }
    const updated = { ...timeline, packaging: next };
    const windows = cardWindows(updated);
    // Split a short cut between defaults. A re-enabled card gets the remaining time.
    if (next.titleCard && next.endingCard && windows.title.end > windows.ending.start) {
      const cutEnd = windows.ending.end;
      const split = next.titleCard.durationSec ? windows.title.end
        : next.endingCard.durationSec ? windows.ending.start
        : (windows.title.start + cutEnd) / 2;
      // The renderer enforces a minimum of half a second per card.
      if (split - windows.title.start >= 0.5 && cutEnd - split >= 0.5) {
        if (!next.titleCard.durationSec) next.titleCard = { ...next.titleCard, durationSec: split - windows.title.start };
        if (!next.endingCard.durationSec) next.endingCard = { ...next.endingCard, durationSec: cutEnd - split };
      }
    }
    change(updated);
    const timing = cardWindows(updated);
    const { start, end } = key === 'titleCard' ? timing.title : timing.ending;
    if (style && end > start) onSeek((start + end) / 2);
  };

  const presets = (key: 'titleCard' | 'endingCard', label: string) => {
    const active = packaging[key] ? packaging[key].style ?? 'modern' : null;
    return (
      <div className="otv-ve-field">
        <span className="otv-ve-label">{label}</span>
        <div className="otv-ve-pill-grid is-cols-3" role="group" aria-label={label}>
          {([null, 'modern', 'guofeng'] as const).map(style => (
            <Button key={style ?? 'off'} type="button" size="xs" variant="ghost"
              className="otv-editor-toggle" aria-pressed={active === style}
              data-active={active === style} onClick={() => setCard(key, style)}>
              {style ? t[style] : t.off}
            </Button>
          ))}
        </div>
      </div>
    );
  };
  const field = (key: 'titleCard' | 'endingCard', name: 'title' | 'episode' | 'subtitle' | 'text', label: string, value = '') => (
    <Input size="small" aria-label={label} placeholder={label} value={value}
      maxLength={name === 'episode' ? 80 : 240}
      onValueChange={next => change({ ...timeline, packaging: {
        ...packaging, [key]: { ...packaging[key], [name]: next },
      } })} />
  );

  return (
    <section className="otv-ve-field" aria-label={t.presets}>
      <strong className="otv-ve-label">{t.presets}</strong>
      {presets('titleCard', t.opening)}
      {titleCard && <>
        <div className="otv-ve-field-grid">
          {field('titleCard', 'title', t.title, titleCard.title)}
          {field('titleCard', 'episode', t.episode, titleCard.episode)}
        </div>
        {field('titleCard', 'subtitle', t.subtitle, titleCard.subtitle)}
      </>}
      {presets('endingCard', t.ending)}
      {endingCard && <>
        {field('endingCard', 'text', t.endingTitle, endingCard.text)}
        {field('endingCard', 'subtitle', t.next, endingCard.subtitle)}
      </>}
    </section>
  );
}

export function SpeakerControls({ timeline, change, cue }: Props & { cue: EditorSubtitleItem }) {
  const { editorPackaging: t } = useI18n();
  const portal = useContext(PortalContainer);
  const speaker = cue.speaker?.trim() ?? '';
  const styles = timeline.packaging?.speakerStyles;
  const { color, tag } = speakerAppearance(cue, timeline.packaging);
  const setStyle = (patch: { color?: string; tag?: string }) => {
    // Clear only the edited per-cue override, which otherwise wins over the speaker.
    change({
      ...timeline,
      packaging: { ...timeline.packaging, speakerStyles: {
        ...styles, [speaker]: { ...styles?.[speaker], ...patch },
      } },
      subtitles: timeline.subtitles.map(item => item.speaker?.trim() === speaker
        ? { ...item, ...('tag' in patch ? { tag: undefined } : { color: undefined }) } : item),
    });
  };
  return (
    <div className="otv-ve-field">
      <span className="otv-ve-label">{t.speaker}</span>
      <Input size="small" value={cue.speaker ?? ''} aria-label={t.speaker} maxLength={64}
        placeholder={t.speakerName} onValueChange={name => change({ ...timeline,
          subtitles: timeline.subtitles.map(item => item.id === cue.id ? { ...item, speaker: name } : item),
        })} />
      {speaker && <div className="otv-ve-label-row">
        <Input size="small" value={tag} maxLength={64} aria-label={t.tag} placeholder={t.tag}
          onValueChange={value => setStyle({ tag: value })} />
        <ColorPicker container={portal} side="left" opaque value={color ?? subtitleInk.white} labels={{ trigger: t.color }}
          onCommit={value => setStyle({ color: value })} />
      </div>}
    </div>
  );
}
