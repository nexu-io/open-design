import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { odiMaterials, type OdiMaterial } from '../brand/odi-knit/materials';
import motion from '../brand/odi-knit/paths.json';
import { followOdiPointer, frontPose } from './odiGaze';

export type OdiState = keyof typeof motion;

export function odiClipDuration(state: OdiState) {
  return motion[state].ms;
}

type Props = {
  state: OdiState;
  material?: OdiMaterial;
  size?: number;
  className?: string;
  paused?: boolean;
  /** Optional hit area. Interactive idle turns only on mouse leave. */
  target?: RefObject<HTMLElement | null>;
};

type Track = { times: string; values: string; poster?: number; discrete?: boolean };

function pose(track: Track, paused: boolean) {
  return track.values.split(';', paused && track.poster ? track.poster + 1 : 1).at(-1)!;
}

function useMotionPaused(ref: RefObject<SVGSVGElement | null>, disabled: boolean) {
  const [paused, setPaused] = useState(() => typeof document !== 'undefined'
    && (document.hidden || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches));
  useEffect(() => {
    if (disabled || !ref.current) return;
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let visible = true;
    const sync = () => setPaused(!visible || document.hidden || !!media?.matches);
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      visible = entries[entries.length - 1].isIntersecting;
      sync();
    });
    observer?.observe(ref.current);
    sync();
    media?.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      observer?.disconnect();
      media?.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [disabled, ref]);
  return disabled || paused;
}

/** The original 30 fps artwork is fitted to path keyframes. Play contours
 * with incompatible point counts discretely, including eyes turning away. */
export function OdiAvatar({ state, material = 'original', size, className, paused = false, target }: Props) {
  const id = useId();
  const ref = useRef<SVGSVGElement>(null);
  const stopped = useMotionPaused(ref, paused);
  const clip = motion[state];
  const wave = state === 'greeting';
  const { texture, base } = odiMaterials[material];
  const metallic = material === 'foil' || material === 'liquid';
  const linear = material === 'original' && (wave || state === 'happy' || state === 'waiting');
  const interactiveIdle = !!target && state === 'idle';
  const head = interactiveIdle ? frontPose.head : pose(clip.head, stopped);
  const eyes = interactiveIdle ? frontPose.eyes : pose(clip.eyes, stopped);

  useEffect(() => {
    const svg = ref.current!;
    if (stopped) return;
    // Each state starts at time zero, even on a long-lived SVG timeline.
    const tracks = svg.querySelectorAll('animate');
    const play = () => tracks.forEach(animation => animation.beginElement?.());
    play();
    const button = target?.current;
    if (!button) return;
    if (state === 'idle' || state === 'listening') {
      return followOdiPointer(button, svg, state === 'listening');
    }
    if (state === 'greeting') {
      const replay = (event: PointerEvent) => { if (event.pointerType === 'mouse') play(); };
      button.addEventListener('pointerenter', replay);
      return () => button.removeEventListener('pointerenter', replay);
    }
  }, [state, stopped, target]);

  function animation(track: Track) {
    if (stopped || interactiveIdle) return null;
    return (
      <animate
        key={state}
        attributeName="d"
        begin="indefinite"
        dur={clip.ms + 'ms'}
        repeatCount={wave ? 1 : 'indefinite'}
        calcMode={track.discrete ? 'discrete' : 'linear'}
        keyTimes={track.times}
        values={track.values}
      />
    );
  }

  return (
    <svg
      ref={ref}
      xmlns="http://www.w3.org/2000/svg"
      viewBox="-128 -128 256 256"
      width={size ?? '100%'}
      height={size ?? '100%'}
      className={className}
      data-state={state}
      data-material={material}
      data-paused={stopped || undefined}
      aria-hidden="true"
      focusable="false"
      pointerEvents="none"
    >
      <defs>
        {linear && (
          <linearGradient id={id + '-light'} x1=".7" x2=".25" y1="0" y2="1">
            <stop stopColor="#fcfff5" stopOpacity=".85" />
            <stop offset=".32" stopColor="#c0ff89" stopOpacity=".45" />
            <stop offset=".55" stopColor="#c3ef12" stopOpacity=".54" />
            <stop offset=".84" stopColor="#3dd314" stopOpacity=".34" />
            <stop offset="1" stopColor="#23bc25" stopOpacity=".12" />
          </linearGradient>
        )}
        <pattern id={id + '-surface'} width="1" height="1" patternContentUnits="objectBoundingBox">
          <rect width="1" height="1" fill={base} />
          <image href={texture} width="1" height="1" preserveAspectRatio="none" />
          {linear && <rect width="1" height="1" fill={`url(#${id}-light)`} />}
        </pattern>
        <linearGradient id={id + '-rim'} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#fff" stopOpacity=".84" />
          <stop offset=".6" stopColor="#fff" stopOpacity=".22" />
          <stop offset="1" stopColor={base} stopOpacity=".12" />
        </linearGradient>
        {wave && (
          <linearGradient id={id + '-hand'} x1=".3" x2=".7" y1="0" y2="1">
            <stop stopColor="#fbffee" />
            <stop offset=".45" stopColor="#b0ee30" />
            <stop offset="1" stopColor="#23c22d" />
          </linearGradient>
        )}
      </defs>
      <path
        data-part="head"
        d={head}
        fill={`url(#${id}-surface)`}
        stroke={`url(#${id}-rim)`}
        strokeWidth={material === 'original' ? 3.5 : 1.5}
        strokeLinejoin="round"
      >
        {animation(clip.head)}
      </path>
      {/* A soft edge keeps the white eyes visible across specular highlights. */}
      <path
        data-part="eyes"
        d={eyes}
        fill="#f9f9f9"
        stroke={metallic ? '#161616' : 'none'}
        strokeWidth="5"
        strokeOpacity=".32"
        strokeLinejoin="round"
        paintOrder="stroke"
      >
        {animation(clip.eyes)}
      </path>
      {wave && (
        <g fill={`url(#${id}-hand)`}>
          <path d={pose(motion.greeting.left, stopped)}>{animation(motion.greeting.left)}</path>
          <path d={pose(motion.greeting.right, stopped)}>{animation(motion.greeting.right)}</path>
        </g>
      )}
    </svg>
  );
}
