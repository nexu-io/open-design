import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from 'react';
import { Button } from 'open-design-ui/button';
import RiArrowDownLine from 'open-design-ui/icons/arrow-down-line';
import RiArrowLeftLine from 'open-design-ui/icons/arrow-left-line';
import RiArrowRightLine from 'open-design-ui/icons/arrow-right-line';
import RiArrowUpLine from 'open-design-ui/icons/arrow-up-line';
import RiCrosshairLine from 'open-design-ui/icons/crosshair-line';
import RiCupLine from 'open-design-ui/icons/cup-line';
import RiDoorOpenLine from 'open-design-ui/icons/door-open-line';
import RiFlagLine from 'open-design-ui/icons/flag-line';
import RiKeyLine from 'open-design-ui/icons/key-2-line';
import RiLockLine from 'open-design-ui/icons/lock-line';
import RiRadarLine from 'open-design-ui/icons/radar-line';
import RiSwordLine from 'open-design-ui/icons/sword-line';
import RiUserLine from 'open-design-ui/icons/user-line';
import { getInteractivePlayerCopy } from '@/i18n/interactive-player';
import { resolveBranchInteraction } from '@shared/interactive-engine';
import type { InteractiveStoryDocument, StoryCharacterActor, StoryChoice, StoryNode } from '@shared/interactive-types';

interface Props {
  story: InteractiveStoryDocument;
  node: StoryNode;
  choices: Array<{ choice: StoryChoice; enabled: boolean; lockedHint?: string }>;
  active: boolean;
  onChoose: (index: number) => void;
  locale: 'zh-CN' | 'en-US';
}

type Point = { xPct: number; yPct: number };
const icons = { door: RiDoorOpenLine, person: RiUserLine, key: RiKeyLine, cup: RiCupLine,
  weapon: RiSwordLine, signal: RiRadarLine, flag: RiFlagLine };
const directions = [
  { key: 'arrowup', alias: 'w', dx: 0, dy: -1, Icon: RiArrowUpLine },
  { key: 'arrowleft', alias: 'a', dx: -1, dy: 0, Icon: RiArrowLeftLine },
  { key: 'arrowdown', alias: 's', dx: 0, dy: 1, Icon: RiArrowDownLine },
  { key: 'arrowright', alias: 'd', dx: 1, dy: 0, Icon: RiArrowRightLine },
] as const;

const clamp = (value: number) => Math.min(100, Math.max(0, value));
const position = ({ xPct, yPct }: Point) => ({ left: `${xPct}%`, top: `${yPct}%` });
const distance = (from: Point, to: Point) => Math.hypot(to.xPct - from.xPct, to.yPct - from.yPct);

function pointOnStage(stage: HTMLElement, clientX: number, clientY: number): Point {
  const bounds = stage.getBoundingClientRect();
  return { xPct: clamp((clientX - bounds.left) * 100 / bounds.width), yPct: clamp((clientY - bounds.top) * 100 / bounds.height) };
}

function interaction({ node, story, choices, locale }: Props) {
  const copy = getInteractivePlayerCopy(locale);
  const resolved = resolveBranchInteraction(story, node);
  const mode = resolved.mode;
  const actor: StoryCharacterActor = resolved.actor;
  const zoneByChoiceId = new Map(resolved.zones.map(zone => [zone.choiceId, zone]));
  const zones = choices.map(({ choice, enabled, lockedHint }, index) => {
    const zone = zoneByChoiceId.get(choice.id);
    return {
      index, enabled, choice, hint: zone?.hint, lockedHint: lockedHint || copy.locked,
      Icon: enabled ? icons[zone?.icon ?? 'flag'] ?? RiFlagLine : RiLockLine,
      hotkey: choice.hotkey || (index < 4 ? index + 1 : undefined),
      xPct: clamp(zone?.xPct ?? 50),
      yPct: clamp(zone?.yPct ?? 50),
      radius: zone?.radiusPct ?? 11,
    };
  });
  const target = resolved.dropTarget;
  const prompt = resolved.promptText || (mode === 'character_walk'
    ? copy.walkPrompt
    : mode === 'prop_drag' ? copy.dragPrompt
      : copy.hotspotPrompt);
  return { mode, actor, zones, target, prompt, copy, dwell: resolved.confirmDwellMs };
}

type Interaction = ReturnType<typeof interaction>;
type Zone = Interaction['zones'][number];
type Controls = Pick<Props, 'active' | 'onChoose'> & Interaction;

function Sprite({ actor }: { actor: StoryCharacterActor }) {
  const style = actor.avatarStyle ?? 'umbrella_traveler';
  const dark = 'var(--otv-preview-dark-bg)';
  const gold = 'var(--otv-gold)';
  const red = 'var(--od-danger)';
  return <svg viewBox="0 0 80 100" aria-hidden="true" fill={dark} style={{ color: actor.accentColor || 'var(--otv-cyan)' }}>
    {style === 'custom' ? <>
      <circle cx="40" cy="62" r="23" fill="currentColor" opacity=".35" />
      <circle cx="40" cy="62" r="17" stroke="currentColor" strokeWidth="3" />
      <path d="M40 47 44 58 55 62 44 66 40 77 36 66 25 62 36 58Z" fill="var(--otv-stage-hud-text)" />
    </> : <>
      <path d="M32 76h7v21H28l4-5zm11 0h7l1 16 5 5H43Z" />
      <path d="M31 47Q40 42 50 47L61 85 41 80 21 85Z" />
      <circle cx="41" cy="35" r="14" />
      <path d="M36 35 52 32Q55 49 41 45Z" fill="var(--otv-stage-hud-text)" />
      <circle cx="48" cy="37" r="1.6" />
      {style === 'cyber_agent' ? <>
        <path d="M24 43 41 49 56 41 53 54 70 87 43 79 12 90 29 57Z" stroke="currentColor" strokeWidth="1.5" />
        <path d="M33 33 57 30 54 37 39 39ZM43 52 50 49 45 75Z" fill="currentColor" />
      </> : style === 'palace_empress' ? <>
        <path d="M27 29 10 14 28 20 24 8 36 17 41 3 47 17 58 8 55 20 72 14 54 29Z" fill={gold} />
        <path d="M31 47 40 54 50 47 70 70 59 80 51 67 61 94H18L29 68 19 80 10 69Z" fill={red} stroke={gold} strokeWidth="2" />
        <path d="M30 60H51M40 54V91M26 26V42M56 26V42" stroke={gold} strokeWidth="3" />
      </> : <>
        <path d="M55 65 38 5" stroke={gold} strokeWidth="3" />
        <path d="M2 35Q6 11 37 7 59 3 78 19 65 16 54 24 42 21 32 29 16 26 2 35Z" fill={red} />
        <path d="M14 25Q28 5 55 11" fill="none" stroke={gold} strokeWidth="2" />
        <path className="otv-ig-scarf" d="M46 45C30 49 20 38 3 50L12 51 5 60Q22 48 44 54Z" fill={red} />
        <path d="M46 51 51 63 57 61" fill="none" stroke="currentColor" strokeWidth="5" />
      </>}
    </>}
  </svg>;
}

function Marker({ zone, walk, progress, active, onClick }: {
  zone: Zone; walk?: boolean; progress?: number; active: boolean; onClick: () => void;
}) {
  const { choice, enabled, Icon, hotkey, hint, lockedHint } = zone;
  return <Button variant="plain" className="otv-ig-zone" style={position(zone)}
    data-testid={`playable-${walk ? 'zone' : 'hotspot'}-${choice.id}`} data-near={progress !== undefined}
    disabled={!active} aria-disabled={!enabled || !active} title={enabled ? hint || choice.label : lockedHint}
    onClick={onClick}>
    <Icon size={20} />
    {progress !== undefined && <svg className="otv-ig-dwell" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="22" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - progress}
        fill="none" stroke="currentColor" strokeWidth="3" />
    </svg>}
    <span className="otv-ig-zone-label" data-above={zone.yPct > 72} data-lower={zone.yPct >= 50}
      style={{ maxWidth: `${Math.max(24, Math.min(zone.xPct, 100 - zone.xPct, 22) * 2)}cqw` }}>
      {hotkey && <kbd>{hotkey}</kbd>}<span>{choice.label}</span>
    </span>
  </Button>;
}

function Walk({ actor, zones, active, dwell, copy, onChoose, onLocked }: Controls & { onLocked: (hint: string) => void }) {
  const [pose, setPose] = useState({ xPct: actor.startX, yPct: actor.startY, moving: false, left: false });
  const [target, setTarget] = useState<Point | null>(null);
  const [trail, setTrail] = useState<Array<Point & { time: number }>>([]);
  const [near, setNear] = useState<{ index: number; progress: number }>();
  const keys = useRef(new Set<string>());
  const held = useRef(new Map<number, { key: string; start: number }>());
  const previousStep = useRef(0);
  const lastLock = useRef(0);
  const speed = actor.speedPctPerSec || 36;

  const advance = useEffectEvent((now: number, delta: number) => {
    let dx = 0;
    let dy = 0;
    for (const direction of directions) {
      if (keys.current.has(direction.key) || keys.current.has(direction.alias) || [...held.current.values()].some(press => press.key === direction.key)) {
        dx += direction.dx;
        dy += direction.dy;
      }
    }
    const stride = speed * delta / 1000;
    let step = stride;
    if (target && !dx && !dy) {
      dx = target.xPct - pose.xPct;
      dy = target.yPct - pose.yPct;
      step = Math.min(stride, Math.hypot(dx, dy));
      if (step < stride) setTarget(null);
    }
    const length = Math.hypot(dx, dy) || 1;
    const next = { xPct: clamp(pose.xPct + step * dx / length), yPct: clamp(pose.yPct + step * dy / length) };
    let closest: Zone | undefined;
    for (const zone of zones) {
      const gap = distance(zone, next);
      if (gap <= zone.radius && (!closest || gap < distance(closest, next))) closest = zone;
    }
    if (closest && !closest.enabled) {
      const gap = distance(closest, next);
      const scale = (closest.radius + 1.5) / (gap || 1);
      next.xPct = clamp(closest.xPct + scale * (next.xPct - closest.xPct));
      next.yPct = clamp(closest.yPct + scale * (gap ? next.yPct - closest.yPct : closest.yPct < 50 ? 1 : -1));
      setTarget(null);
      if (now >= lastLock.current) {
        lastLock.current = now + 1500;
        onLocked(closest.lockedHint);
      }
    }
    if (closest?.enabled) {
      const progress = dwell <= 0 ? 1 : (near?.index === closest.index ? near.progress : 0) + delta / dwell;
      if (progress >= 1 && (near?.progress !== 1 || near.index !== closest.index)) {
        onChoose(closest.index);
        setNear({ index: closest.index, progress: 1 });
      } else if (progress < 1) setNear({ index: closest.index, progress });
    } else if (near) setNear(undefined);
    const moving = distance(pose, next) > 0;
    if (moving || pose.moving) setPose({ ...next, moving, left: dx ? dx < 0 : pose.left });
    if (moving && now - previousStep.current > 130) {
      previousStep.current = now;
      setTrail(steps => [...steps.slice(-4), { ...pose, time: now }]);
    }
  });

  const confirm = useEffectEvent((event: KeyboardEvent) => {
    if (!near || !zones[near.index]?.enabled) return;
    event.preventDefault();
    if (!event.repeat) onChoose(near.index);
  });
  useEffect(() => {
    if (!active) return;
    const clear = () => { keys.current.clear(); held.current.clear(); };
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey
        || (event.target instanceof HTMLElement && event.target.closest('input,select,textarea,[contenteditable="true"],[role="slider"]'))) return;
      const key = event.key.toLowerCase();
      if (directions.some(direction => direction.key === key || direction.alias === key)) {
        event.preventDefault();
        keys.current.add(key);
        setTarget(null);
      } else if (key === 'e' || ((key === ' ' || key === 'enter')
        && !(event.target instanceof HTMLElement && event.target.closest('button,a,[role="button"]')))) {
        confirm(event);
      }
    };
    const up = (event: KeyboardEvent) => keys.current.delete(event.key.toLowerCase());
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', clear);
    let previous = performance.now();
    let frame = requestAnimationFrame(tick);
    function tick(now: number) {
      if (!document.hidden) advance(now, Math.max(0, Math.min(50, now - previous)));
      previous = now;
      frame = requestAnimationFrame(tick);
    }
    return () => {
      clear();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clear);
      cancelAnimationFrame(frame);
    };
  }, [active]);

  return <>
    <div className="otv-ig-ground" aria-hidden="true" onClick={event => {
      if (active) setTarget(pointOnStage(event.currentTarget, event.clientX, event.clientY));
    }} />
    {target && <span className="otv-ig-destination" style={position(target)} />}
    {trail.map(step => <span key={step.time} className="otv-ig-footprint" style={position(step)} />)}
    {zones.map(zone => <Marker key={zone.choice.id} zone={zone} walk active={active}
      progress={near?.index === zone.index ? near.progress : undefined} onClick={() => setTarget(zone)} />)}
    <div className="otv-ig-actor" data-testid="playable-actor" data-moving={active && pose.moving}
      data-left={pose.left} style={position(pose)} role="img" aria-label={actor.name}><Sprite actor={actor} /></div>
    <div className="otv-ig-dpad">
      {directions.map(({ key, Icon, dx, dy }) => <Button key={key} variant="plain" disabled={!active}
        aria-label={copy.directions[key]}
        onPointerDown={event => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          held.current.set(event.pointerId, { key, start: event.timeStamp });
          setTarget(null);
        }}
        onPointerUp={event => {
          const press = held.current.get(event.pointerId);
          held.current.delete(event.pointerId);
          if (press && event.timeStamp - press.start < 80) {
            setTarget({ xPct: clamp(pose.xPct + dx * 5), yPct: clamp(pose.yPct + dy * 5) });
          }
        }}
        onLostPointerCapture={event => held.current.delete(event.pointerId)}
        onClick={event => {
          if (!event.detail) setTarget({ xPct: clamp(pose.xPct + dx * 5), yPct: clamp(pose.yPct + dy * 5) });
        }}><Icon size={18} /></Button>)}
    </div>
  </>;
}

function PropDock({ zones, target, active, copy, onChoose, onLocked }: Controls & { onLocked: (hint: string) => void }) {
  const drop = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; startX: number; startY: number; moved: boolean } | null>(null);
  const [over, setOver] = useState(false);
  function hit(event: PointerEvent) {
    const rect = drop.current!.getBoundingClientRect();
    return Math.hypot(event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2) <= rect.width / 2;
  }
  function clear(card: HTMLButtonElement) {
    drag.current = null;
    card.style.translate = '';
    delete card.dataset.dragging;
    setOver(false);
  }
  return <>
    <div className="otv-ig-drop-target" data-testid="playable-drop-target" style={position(target)} data-over={over} ref={drop}>
      <RiCrosshairLine size={26} /><span>{target.label || copy.dropHere}</span>
    </div>
    <div className="otv-ig-prop-dock">
      {zones.map(({ choice, Icon, index, enabled, hint, hotkey, lockedHint }) => (
        <Button key={choice.id} variant="plain" className="otv-ig-prop-card" data-testid={`playable-prop-${choice.id}`}
          disabled={!active} aria-disabled={!enabled || !active} title={enabled ? hint || choice.label : lockedHint}
          onPointerDown={event => {
            if (!enabled || event.button !== 0 || drag.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false };
          }}
          onPointerMove={event => {
            const current = drag.current;
            if (!current || current.id !== event.pointerId) return;
            const dx = event.clientX - current.startX;
            const dy = event.clientY - current.startY;
            if (!current.moved && Math.hypot(dx, dy) < 5) return;
            current.moved = true;
            event.currentTarget.dataset.dragging = 'true';
            event.currentTarget.style.translate = `${dx}px ${dy}px`;
            setOver(hit(event));
          }}
          onPointerUp={event => {
            if (event.pointerId !== drag.current?.id) return;
            const choose = !drag.current.moved || hit(event);
            clear(event.currentTarget);
            if (choose && active && enabled) onChoose(index);
          }}
          onLostPointerCapture={event => { if (event.pointerId === drag.current?.id) clear(event.currentTarget); }}
          onClick={event => {
            if (!enabled) onLocked(lockedHint);
            else if (!event.detail) onChoose(index);
          }}>
          <span><Icon size={18} />{hotkey && <kbd>{hotkey}</kbd>}</span>
          <strong>{choice.label}</strong>
          <small>{enabled ? hint || copy.throwProp : lockedHint}</small>
        </Button>
      ))}
    </div>
  </>;
}

export function PlayableDecisionOverlay(props: Props) {
  const { active, onChoose } = props;
  const config = interaction(props);
  const [toast, setToast] = useState('');
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 1400);
    return () => window.clearTimeout(timer);
  }, [toast]);
  if (config.mode === 'drama_buttons' || !config.zones.length) return null;
  const controls = { ...config, active, onChoose, onLocked: setToast };
  return <div className="otv-ig-playable" data-mode={config.mode} data-active={active} data-dense={config.zones.length > 2}>
    <div className="otv-ig-prompt">{config.prompt}</div>
    {config.mode === 'character_walk' ? <Walk {...controls} />
      : config.mode === 'prop_drag' ? <PropDock key={String(active)} {...controls} />
        : config.zones.map(zone => <Marker key={zone.choice.id} zone={zone} active={active}
          onClick={() => zone.enabled ? onChoose(zone.index) : setToast(zone.lockedHint)} />)}
    {toast && <span className="otv-ig-lock-toast" role="status"><RiLockLine size={16} />{toast}</span>}
  </div>;
}
