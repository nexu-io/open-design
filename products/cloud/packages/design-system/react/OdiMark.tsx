import { useEffect, useRef, useState } from 'react';
import { eyes, outline } from './odiMarkFrames';

type OdiMarkProps = { selected: boolean; playing: boolean; paused: boolean };

export function OdiMark({ selected, playing, paused }: OdiMarkProps) {
  const svg = useRef<SVGSVGElement>(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!preference) return;
    const sync = () => setReducedMotion(preference.matches);
    sync();
    preference.addEventListener('change', sync);
    return () => preference.removeEventListener('change', sync);
  }, []);

  const animate = playing && !paused && !reducedMotion;
  const bodyColor = selected ? 'light-dark(var(--color-black), var(--motion-brand-surface))' : 'currentColor';
  const eyeColor = selected
    ? 'light-dark(var(--motion-brand-surface), var(--motion-chrome-active))'
    : 'light-dark(var(--motion-asset-logo-ink), currentColor)';

  useEffect(() => {
    if (animate) svg.current?.querySelectorAll('animate').forEach(track => track.beginElement?.());
  }, [animate]);

  return (
    <svg
      ref={svg}
      width="18"
      height="18"
      viewBox="-120 -130 240 240"
      pointerEvents="none"
      fill="currentColor"
      opacity={paused ? 0.72 : 1}
      aria-hidden="true"
      focusable="false"
    >
      <path d={outline.d} fill={selected ? bodyColor : 'none'} stroke={bodyColor} strokeWidth="20" strokeLinejoin="round">
        {animate && <animate attributeName="d" begin="indefinite" dur="8s" repeatCount="indefinite" keyTimes={outline.keyTimes} values={outline.values} />}
      </path>
      <path d={eyes.d} fill={eyeColor}>
        {animate && <animate attributeName="d" begin="indefinite" dur="8s" repeatCount="indefinite" keyTimes={eyes.keyTimes} values={eyes.values} />}
      </path>
    </svg>
  );
}
