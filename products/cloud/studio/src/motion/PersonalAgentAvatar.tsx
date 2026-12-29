import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { IconButton } from 'open-design-ui/icon-button';
import { useI18n } from '../i18n/I18n';
import './personalAgentAvatar.css';

export type AgentExpression =
  | 'idle' | 'listening' | 'typing' | 'working' | 'waiting' | 'happy' | 'concerned' | 'resting';

type Props = { expression: AgentExpression } & (
  | { decorative: true }
  | { decorative?: false; name: string; onActivate: () => void }
);

// Change targets, not frames. Interrupted gestures ease out from the current
// position instead of snapping back when an animation is removed.
const gestures: Partial<Record<AgentExpression, [pose: string, durationMs: number][]>> = {
  idle: [
    ['still', 1800], ['peek', 1750], ['still', 3600],
    ['tilt', 2100], ['still', 4100], ['stretch', 1450],
  ],
  typing: [['read-left', 480], ['middle', 480], ['read-right', 480], ['middle', 480]],
  happy: [['raise', 520], ['wave', 420], ['settle', 560]],
};

const odiBody = 'M40 18C58 18 71 31 71 49C71 59 66 67 58 67C53 67 51 64 48 66C43 70 37 70 32 66C29 64 27 67 22 67C14 67 9 59 9 49C9 31 22 18 40 18Z';

function OdiPaint({ id }: { id: string }) {
  return (
    <defs>
      <radialGradient id={`${id}-body`} cx="44%" cy="36%" r="69%">
        <stop stopColor="var(--motion-brand-surface)" />
        <stop offset=".5" stopColor="color-mix(in srgb, var(--motion-creative-image) 21%, var(--motion-brand-surface))" />
        <stop offset=".8" stopColor="color-mix(in srgb, var(--motion-creative-image) 56%, var(--motion-brand-surface))" />
        <stop offset="1" stopColor="var(--motion-creative-agent)" />
      </radialGradient>
      <linearGradient id={`${id}-leaf`} x2=".4" y2="1">
        <stop stopColor="var(--motion-creation-home-accent)" />
        <stop offset=".54" stopColor="color-mix(in srgb, var(--motion-creation-home-accent) 60%, var(--motion-success))" />
        <stop offset="1" stopColor="var(--motion-success)" />
      </linearGradient>
      <radialGradient id={`${id}-blush`}>
        <stop stopColor="var(--motion-creative-video)" stopOpacity=".52" />
        <stop offset="1" stopColor="var(--motion-creative-video)" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-dew`} cx="38%" cy="26%" r="78%">
        <stop stopColor="var(--motion-brand-surface)" />
        <stop offset=".55" stopColor="var(--motion-creative-image)" />
        <stop offset="1" stopColor="var(--motion-game-hero-blue)" />
      </radialGradient>
    </defs>
  );
}

// The dot over the i rides the tip of the right leaf. Keep it legible at 18px.
function OdiSprout({ id, compact = false }: { id: string; compact?: boolean }) {
  return (
    <g className={compact ? undefined : 'om-pa-sprout'} fill={`url(#${id}-leaf)`}>
      <path d="M40 22C39 12 29 6 21 10C21 19 31 23 40 22Z" />
      <g>
        <path d="M38 22C37 12 45 6 56 7C56 17 48 22 38 22Z" />
        <path d="M39 22Q43 14 53 10Q45 16 43 22Z" fill="var(--motion-success)" opacity=".45" />
        <g className="om-pa-dew">
          <circle cx="55" cy="6.5" r={compact ? 6.5 : 5.3} fill={`url(#${id}-dew)`} />
          <circle cx="53.3" cy="4.8" r="1.65" fill="var(--motion-brand-surface)" />
        </g>
      </g>
    </g>
  );
}

export function PersonalAgentAvatar(props: Props) {
  const { t } = useI18n();
  const { expression } = props;
  const id = useId();
  const gaze = useRef<SVGGElement>(null);
  const [paused, setPaused] = useState(false);
  const [pose, setPose] = useState('still');
  const curious = expression === 'idle' || expression === 'listening';

  function centerGaze() {
    gaze.current?.removeAttribute('transform');
  }

  useEffect(() => {
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const sync = () => {
      const pause = document.hidden || !!reducedMotion?.matches;
      if (pause) centerGaze();
      setPaused(pause);
    };
    sync();
    reducedMotion?.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      reducedMotion?.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  useEffect(() => {
    const sequence = gestures[expression];
    if (paused || !sequence) {
      setPose('still');
      return;
    }
    let timer: number;
    let step = 0;
    const advance = () => {
      const [target, duration] = sequence[step];
      setPose(target);
      step = (step + 1) % sequence.length;
      if (step || expression !== 'happy') timer = window.setTimeout(advance, duration);
    };
    advance();
    return () => window.clearTimeout(timer);
  }, [expression, paused]);

  // Track only inside the button, without updating the conversation on every move.
  function lookAt(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerType === 'touch' || !gaze.current) return;
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    if (!width || !height) return;
    const x = ((event.clientX - left) / width - 0.5) * 10;
    const y = ((event.clientY - top) / height - 0.5) * 7;
    gaze.current.setAttribute('transform', `translate(${x} ${y})`);
  }

  const portrait = (
    <svg className="om-pa-sprig" viewBox="0 0 80 76" data-pose={pose} aria-hidden="true" focusable="false">
      <OdiPaint id={id} />
      <g className="om-pa-float">
        <g className="om-pa-pose" fill={`url(#${id}-body)`}>
          <OdiSprout id={id} />
          {[false, true].map(left => (
            <g key={String(left)} transform={left ? 'translate(80 0) scale(-1 1)' : undefined}>
              <g className={left ? 'om-pa-hand om-pa-left' : 'om-pa-hand om-pa-right'}>
                <g className="om-pa-wrist">
                  <ellipse cx="69" cy="49" rx="8" ry="6" transform="rotate(38 69 49)" />
                </g>
              </g>
            </g>
          ))}
          <path d={odiBody} />
          <path d="M20 33Q23 28 29 26" stroke="var(--motion-brand-surface)" strokeWidth="3.2"
            strokeLinecap="round" opacity=".8" fill="none" />
          <g className="om-pa-face" color="var(--motion-asset-logo-ink)" fill="currentColor">
            <g className="om-pa-gaze" ref={gaze}>
              <g className="om-pa-scan">
                <ellipse className="om-pa-oh" cx="40" cy="49" rx="2.1" ry="2.6" />
                <path className="om-pa-grin" d="M36 48Q40 49.5 44 48C43 55 37 55 36 48Z" />
                {[29, 51].map((x, index) => (
                  <g key={x} transform={`translate(${x} 43)`}>
                    <ellipse className="om-pa-cheek" cx={index ? 6 : -6} cy="7" rx="7" ry="4.5" fill={`url(#${id}-blush)`} />
                    <g className="om-pa-eye">
                      <g className="om-pa-lid">
                        <ellipse rx="4.6" ry="6.8" />
                        <circle cx="-1.3" cy="-2.6" r="1.6" fill="var(--motion-brand-surface)" />
                        <circle cx="1.4" cy="2.4" r=".85" fill="var(--motion-brand-surface)" opacity=".72" />
                      </g>
                    </g>
                    <g fill="none" stroke="currentColor" strokeLinecap="round">
                      <path className="om-pa-smile" d="M-4 1Q0 -6 4 1" strokeWidth="3.6" />
                      <path className="om-pa-brow" d={index ? 'M-3 -10Q-1 -7 3 -7' : 'M3 -10Q1 -7 -3 -7'} strokeWidth="2.5" />
                    </g>
                  </g>
                ))}
              </g>
            </g>
          </g>
        </g>
      </g>
      <g className="om-pa-thinking" fill="var(--motion-muted)">
        <circle cx="63" cy="22" r="1.6" />
        <circle cx="69" cy="18" r="1.9" />
        <circle cx="76" cy="17" r="2.3" />
      </g>
      <path className="om-pa-question" d="M66 13C66 6 77 6 76 13C75 16 70 16 70 20M70 25h.1"
        fill="none" stroke="var(--motion-text)" strokeWidth="3" strokeLinecap="round" />
      <path className="om-pa-sleep" d="M60 21H66L60 28H66M69 8H78L69 18H78"
        fill="none" stroke="var(--motion-muted)" strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  );

  if (props.decorative) {
    return <span className="om-pa-drawer-orb" data-expression={expression} data-paused={paused || undefined} aria-hidden="true">{portrait}</span>;
  }
  return (
    <IconButton
      type="button"
      variant="plain"
      className="om-pa-dot-orb"
      aria-label={t('Write to {name}', { name: props.name })}
      data-expression={expression}
      data-paused={paused || undefined}
      data-curious={curious || undefined}
      onPointerMove={!paused && curious ? lookAt : undefined}
      onPointerLeave={centerGaze}
      onPointerCancel={centerGaze}
      onClick={() => {
        centerGaze();
        props.onActivate();
      }}
      icon={portrait}
    />
  );
}

/**
 * Compact static companion emblem matching Odi's sprout silhouette.
 * Uses only verified design-system CSS tokens with unique gradient IDs so
 * multiple instances (e.g. sidebar + drawer) never collide in the DOM.
 */
export function OdiMiniIcon({
  size = 18,
  paused = false,
  mood,
}: {
  size?: number;
  paused?: boolean;
  mood?: 'idle' | 'working' | 'waiting' | 'paused';
}) {
  const id = useId();
  const effectiveMood = mood ?? (paused ? 'paused' : 'idle');
  return (
    <svg
      className="om-pa-mini-icon"
      width={size}
      height={size}
      viewBox="0 0 80 76"
      data-paused={effectiveMood === 'paused' || undefined}
      data-mood={effectiveMood}
      aria-hidden="true"
      focusable="false"
    >
      <OdiPaint id={id} />
      <OdiSprout id={id} compact />
      <path
        d={odiBody}
        fill={`url(#${id}-body)`}
        stroke="color-mix(in srgb, var(--motion-creative-agent) 45%, transparent)"
        strokeWidth="2.4"
      />
      {effectiveMood === 'paused' ? (
        <g
          fill="none"
          stroke="var(--motion-asset-logo-ink)"
          strokeWidth="4.2"
          strokeLinecap="round"
        >
          <path d="M23 45Q29 50 35 45" />
          <path d="M45 45Q51 50 57 45" />
        </g>
      ) : effectiveMood === 'working' ? (
        <g fill="var(--motion-asset-logo-ink)" transform="translate(1.5 -1.5)">
          <ellipse cx="29" cy="44" rx="5.2" ry="7.2" />
          <circle cx="27.5" cy="41.4" r="1.6" fill="var(--motion-brand-surface)" />
          <ellipse cx="51" cy="44" rx="5.2" ry="7.2" />
          <circle cx="49.5" cy="41.4" r="1.6" fill="var(--motion-brand-surface)" />
        </g>
      ) : effectiveMood === 'waiting' ? (
        <g fill="var(--motion-asset-logo-ink)">
          <path d="M23 32Q29 29 35 32" fill="none" stroke="var(--motion-asset-logo-ink)" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M45 32Q51 29 57 32" fill="none" stroke="var(--motion-asset-logo-ink)" strokeWidth="2.8" strokeLinecap="round" />
          <ellipse cx="29" cy="44" rx="5.4" ry="7.6" />
          <circle cx="27.5" cy="41.2" r="1.8" fill="var(--motion-brand-surface)" />
          <ellipse cx="51" cy="44" rx="5.4" ry="7.6" />
          <circle cx="49.5" cy="41.2" r="1.8" fill="var(--motion-brand-surface)" />
        </g>
      ) : (
        <g fill="var(--motion-asset-logo-ink)">
          <ellipse cx="29" cy="44" rx="5.2" ry="7.2" />
          <circle cx="27.5" cy="41.4" r="1.6" fill="var(--motion-brand-surface)" />
          <ellipse cx="51" cy="44" rx="5.2" ry="7.2" />
          <circle cx="49.5" cy="41.4" r="1.6" fill="var(--motion-brand-surface)" />
        </g>
      )}
    </svg>
  );
}
