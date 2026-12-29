// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OdiAvatar } from '../../../packages/design-system/react/OdiAvatar';
import { I18nProvider } from '../i18n/I18n';
import { OdiMiniIcon, PersonalAgentAvatar, type AgentExpression } from './PersonalAgentAvatar';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('Odi avatar', () => {
  let host: HTMLDivElement;
  let root: Root;
  const render = (expression: AgentExpression, greeting = false) => act(() => {
    root.render(
      <I18nProvider initialLocale="en">
        <PersonalAgentAvatar expression={expression} name="Odi" greeting={greeting} />
      </I18nProvider>,
    );
  });

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('keeps one SVG and one texture as the agent changes expression', () => {
    render('idle');
    const face = host.querySelector('svg')!;
    const texture = face.querySelector('image')!;
    const head = face.querySelector('[data-part="head"]');
    const eyes = face.querySelector('[data-part="eyes"]');
    expect(texture.getAttribute('href')).toContain('odi-knit/knit.webp');
    const states = ['idle', 'listening', 'typing', 'working', 'waiting', 'happy', 'concerned', 'resting'] as const;
    const timelines = new Set<string>();
    for (const state of states) {
      render(state);
      expect(host.querySelectorAll('svg')).toHaveLength(1);
      expect(host.querySelector('svg')).toBe(face);
      expect(face.querySelector('image')).toBe(texture);
      expect(face.querySelector('[data-part="head"]')).toBe(head);
      expect(face.querySelector('[data-part="eyes"]')).toBe(eyes);
      expect(face.getAttribute('data-state')).toBe(state);
      expect(face.hasAttribute('data-pose')).toBe(state === 'idle' || state === 'listening');
      expect(face.querySelectorAll('animate')).toHaveLength(state === 'idle' ? 0 : 2);
      timelines.add(eyes!.querySelector('animate')?.getAttribute('values') ?? eyes!.getAttribute('d')!);
    }
    expect(timelines.size).toBe(8);
    expect(host.querySelector('img, canvas, picture')).toBeNull();
  });

  it('swaps only the surface while playing any of the eight expression tracks', () => {
    const materials = ['gummy', 'frosted', 'knit', 'foil', 'liquid', 'fur'] as const;
    const states = ['idle', 'listening', 'typing', 'working', 'waiting', 'happy', 'concerned', 'resting'] as const;
    for (const state of states) {
      const surfaces = new Set<string>();
      const tracks = new Set<Element>();
      for (const material of materials) {
        act(() => root.render(<OdiAvatar state={state} material={material} />));
        const face = host.querySelector('svg')!;
        expect(face.dataset.material).toBe(material);
        expect(face.dataset.state).toBe(state);
        surfaces.add(face.querySelector('image')!.getAttribute('href')!);
        face.querySelectorAll('animate').forEach(track => tracks.add(track));
      }
      expect(surfaces.size).toBe(6);
      expect(tracks.size).toBe(2);
    }
  });

  it('has valid timing and compatible contours for each interpolated path', () => {
    const states = ['idle', 'listening', 'typing', 'working', 'waiting', 'happy', 'concerned', 'resting'] as const;
    act(() => root.render(<>{states.map(s => <PersonalAgentAvatar key={s} decorative expression={s} />)}</>));
    expect(host.querySelectorAll('animate')).toHaveLength(states.length * 2);
    for (const animation of host.querySelectorAll('animate')) {
      const times = animation.getAttribute('keyTimes')!.split(';').map(Number);
      const paths = animation.getAttribute('values')!.split(';');
      expect(times).toHaveLength(paths.length);
      expect(times[0]).toBe(0);
      expect(times.at(-1)).toBe(1);
      expect(times.every((t, i) => !i || t > times[i - 1])).toBe(true);
      expect(paths[0]).toBe(paths.at(-1));
      expect(paths.every(d => d.startsWith('M') && !d.includes('NaN'))).toBe(true);
      if (animation.getAttribute('calcMode') === 'linear') {
        const shape = (d: string) => d.match(/[A-Za-z]|-?\d+/g)!.map(n => Number.isNaN(Number(n)) ? n : '#').join('');
        expect(new Set(paths.map(shape)).size).toBe(1);
      }
    }
  });

  function mountFace() {
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const schedule = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(73);
    const cancel = vi.spyOn(window, 'cancelAnimationFrame');
    render('idle');
    const button = host.querySelector('button')!;
    const face = host.querySelector('svg')!;
    const head = face.querySelector('[data-part="head"]')!;
    const eyes = face.querySelector('[data-part="eyes"]')!;
    const measure = vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 56, 52));
    const pointer = (type: string, x = 25, kind = 'mouse') => {
      button.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: kind, clientX: x, clientY: 35 }));
    };
    const tick = (ms = 16) => {
      const draw = schedule.mock.lastCall?.[0];
      if (!draw) throw new Error('No queued animation frame');
      schedule.mockClear();
      now += ms;
      draw(now);
      return Number(head.getAttribute('transform')?.match(/translate\(([^ ]+)/)?.[1]);
    };
    return { face, head, eyes, pointer, tick, schedule, cancel, measure };
  }

  it('tracks only in the button and shows the back once on a full turn after mouse leave', () => {
    const { face, head, eyes, pointer, tick, schedule } = mountFace();
    const front = head.getAttribute('d');
    const open = eyes.getAttribute('d');
    host.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
    pointer('pointerenter', 25, 'touch');
    pointer('pointerleave');
    expect(schedule).not.toHaveBeenCalled();
    pointer('pointerenter');
    expect(tick()).toBeLessThan(0);
    pointer('pointermove', 60);
    expect(tick(60)).toBeGreaterThan(0);
    expect(face.dataset.pose).toBe('tracking');
    expect(head.getAttribute('d')).not.toBe(front);
    expect(eyes.getAttribute('d')).not.toBe(open);
    expect(eyes.getAttribute('d')).toMatch(/^M/);
    pointer('pointerleave', 70);
    tick(560);
    expect(face.dataset.pose).toBe('spinning');
    expect(eyes.getAttribute('d')).toBe('');
    pointer('pointerleave', 70);
    expect(tick(480)).toBe(0);
    expect(head.getAttribute('d')).toBe(front);
    expect(eyes.getAttribute('d')).toBe(open);
    expect(face.dataset.pose).toBe('idle');
    expect(schedule).not.toHaveBeenCalled();
  });

  it('holds at the edge, resumes in place and clears the pose on a state change', () => {
    const { face, head, pointer, tick, schedule, cancel } = mountFace();
    pointer('pointerenter');
    const x = tick();
    const pose = head.getAttribute('d');
    pointer('pointerleave');
    expect(tick(48)).toBe(x);
    expect(head.getAttribute('d')).toBe(pose);
    pointer('pointerenter');
    expect(tick()).toBeLessThan(x);
    expect(face.dataset.pose).toBe('tracking');
    pointer('pointerleave');
    tick(480);
    pointer('pointerenter');
    tick();
    expect(face.dataset.pose).toBe('tracking');
    pointer('pointercancel');
    tick();
    expect(face.dataset.pose).toBe('idle');
    expect(schedule).not.toHaveBeenCalled();
    pointer('pointerenter');
    expect(schedule).toHaveBeenCalledOnce();
    render('working');
    expect(cancel).toHaveBeenCalledWith(73);
    expect(head.hasAttribute('transform')).toBe(false);
    expect(head.getAttribute('d')).toBe(head.querySelector('animate')!.getAttribute('values')!.split(';')[0]);
  });

  it('blinks in place and sleeps between blinks without a running animation loop', () => {
    vi.useFakeTimers();
    const { head, eyes, tick, schedule } = mountFace();
    const open = eyes.getAttribute('d');
    const front = head.getAttribute('d');
    const writeHead = vi.spyOn(head, 'setAttribute');
    vi.advanceTimersByTime(1799);
    expect(schedule).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    tick(1935);
    expect(head.getAttribute('d')).toBe(front);
    expect(eyes.getAttribute('d')).not.toBe(open);
    tick(220);
    expect(writeHead).not.toHaveBeenCalled();
    expect(eyes.getAttribute('d')).toBe(open);
    expect(schedule).not.toHaveBeenCalled();
  });

  it('reuses hover bounds and clears the old angle after pointer cancellation', () => {
    const { pointer, tick, measure } = mountFace();
    render('listening');
    pointer('pointerenter', 63);
    pointer('pointermove', 62);
    pointer('pointermove', 63);
    expect(measure).toHaveBeenCalledOnce();
    const right = tick();
    pointer('pointercancel');
    tick();
    pointer('pointerenter', 63);
    expect(measure).toHaveBeenCalledTimes(2);
    expect(tick()).toBeCloseTo(right);
    host.dispatchEvent(new Event('scroll'));
    pointer('pointermove', 56);
    expect(measure).toHaveBeenCalledTimes(3);
  });

  it('finishes the greeting once and never overrides live expressions on the empty page', () => {
    vi.useFakeTimers();
    render('idle', true);
    const face = host.querySelector('svg')!;
    expect(face.dataset.state).toBe('greeting');
    expect(face.querySelectorAll('animate')).toHaveLength(4);
    act(() => { vi.advanceTimersByTime(2600); });
    expect(face.dataset.state).toBe('idle');
    expect(face.dataset.pose).toBe('idle');
    for (const state of ['listening', 'typing', 'happy', 'working', 'resting', 'idle'] as const) {
      render(state, true);
      expect(host.querySelector('svg')).toBe(face);
      expect(face.dataset.state).toBe(state);
    }
  });

  it('immediately yields a greeting to typing and does not restart the wave on blur', () => {
    render('idle', true);
    const face = host.querySelector('svg')!;
    render('listening', true);
    expect(face.dataset.state).toBe('listening');
    render('typing', true);
    expect(face.dataset.state).toBe('typing');
    render('idle', true);
    expect(face.dataset.state).toBe('idle');
  });

  it('uses a matching still and disables tracking when motion is reduced', () => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    vi.spyOn(window, 'matchMedia').mockReturnValue(preference);
    const matches = vi.spyOn(preference, 'matches', 'get').mockReturnValue(true);
    render('listening');
    const face = host.querySelector('svg')!;
    expect(face.querySelector('animate')).toBeNull();
    expect(face.dataset.pose).toBeUndefined();
    matches.mockReturnValue(false);
    act(() => { preference.dispatchEvent(new Event('change')); });
    expect(face.querySelectorAll('animate')).toHaveLength(2);
    expect(face.dataset.pose).toBe('idle');
  });

  it('scopes the texture id to each message icon and keeps paused icons still', () => {
    act(() => root.render(<><OdiMiniIcon /><OdiMiniIcon mood="working" /><OdiMiniIcon mood="waiting" /><OdiMiniIcon paused /></>));
    const icons = Array.from(host.querySelectorAll('svg'));
    expect(icons.map(icon => icon.dataset.state)).toEqual(['idle', 'working', 'waiting', 'resting']);
    expect(new Set(icons.map(icon => icon.querySelector('pattern')?.id)).size).toBe(4);
    expect(icons.map(icon => icon.querySelectorAll('animate').length)).toEqual([0, 2, 2, 0]);
    expect(icons[0].getAttribute('data-paused')).toBe('true');
  });

  it('suspends offscreen work and releases its observer when the message becomes idle', () => {
    let visibility: (isIntersecting: boolean) => void;
    const disconnect = vi.fn();
    const observe = vi.fn();
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        visibility = isIntersecting => callback([{ isIntersecting }]);
      }
      observe = observe;
      disconnect = disconnect;
    });
    try {
      act(() => root.render(<OdiMiniIcon mood="working" />));
      const svg = host.querySelector('svg')!;
      expect(observe).toHaveBeenCalledWith(svg);
      expect(svg.querySelectorAll('animate')).toHaveLength(2);
      act(() => visibility(false));
      expect(svg.querySelector('animate')).toBeNull();
      act(() => visibility(true));
      expect(svg.querySelectorAll('animate')).toHaveLength(2);
      act(() => root.render(<OdiMiniIcon mood="idle" />));
      expect(disconnect).toHaveBeenCalledOnce();
      expect(svg.querySelector('animate')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
