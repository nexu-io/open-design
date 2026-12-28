import { useCallback, useState } from 'react';
import { useI18n } from '@/store/useI18n';

export function ReviewCaptions({ src, inline }: { src: string; inline?: boolean }) {
  const t = useI18n();
  const [empty, setEmpty] = useState('');
  const attach = useCallback((element: HTMLTrackElement | null) => {
    if (!element) return;
    const track = element.track;
    const loaded = () => {
      if (!track.cues?.length) return setEmpty(src);
      if (inline) {
        // Position even the first active cue above the play bar before Chromium paints it.
        for (const cue of Array.from(track.cues)) (cue as VTTCue).line = -4;
        track.mode = 'showing';
      }
    };
    if (inline) track.mode = 'hidden';
    if (element.readyState === element.LOADED) loaded();
    else element.addEventListener('load', loaded);
    return () => element.removeEventListener('load', loaded);
  }, [src, inline]);

  // Keep the API mount and owning project. Never rewrite external or blob URLs.
  if (empty === src || !/^\/(?:[^/?#]+\/)*projects\/[^/?#]+\/assets\/file\?path=[^&]+\.mp4(?:&|$)/i.test(src)) return null;
  return <track key={src} ref={attach} kind="captions" default={!inline} label={t.review.captions}
    src={src.replace('/assets/file?', '/assets/captions.vtt?')} />;
}
