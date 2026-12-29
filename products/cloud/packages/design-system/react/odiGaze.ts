import blink from '../brand/odi-knit/blink.json';

const fullTurn = 2 * Math.PI;
const faceRadius = 82;
const edgeDelay = 90;
const spinDuration = 940;

// The two raised tips of the frontal silhouette, in 1/96 turn increments.
// Everywhere else the shell is spherical.
const topTip = [30.5, 28, 22, 17.25, 13, 9.75, 7, 4.75, 3, 1.75, 0.75, 0.25, 0];
const sideTip = [19, 17, 11.75, 7.25, 3.5, 0.5, 0];

function tip(profile: number[], angle: number) {
  const distance = Math.abs(angle);
  const i = Math.floor(distance);
  if (i >= profile.length - 1) return 0;
  return profile[i] + (profile[i + 1] - profile[i]) * (distance - i);
}

function ring(count: number, step: number, start = 0) {
  return Array.from({ length: count }, (_, i) => [Math.cos((i - start) * step), Math.sin((i - start) * step)]);
}

const outline = ring(72, fullTurn / 72);
const samples = ring(17, 0.08, 8);
const round = (v: number) => Math.round(v * 10) / 10;

function contour(points: number[][]) {
  const middle = ([x, y]: number[], [u, v]: number[]) => round((x + u) / 2) + ' ' + round((y + v) / 2);
  let d = 'M' + middle(points[points.length - 1], points[0]) + 'Q';
  points.forEach(([x, y], i) => {
    d += round(x) + ' ' + round(y) + ' ' + middle(points[i], points[(i + 1) % points.length]) + ' ';
  });
  return d + 'Z';
}

function headPath(yaw: number, pitch: number) {
  const ca = Math.cos(yaw), sa = Math.sin(yaw);
  const cb = Math.cos(pitch), sb = Math.sin(pitch);
  return contour(outline.map(([x, y]) => {
    let edge = 84.61;
    for (const [c, s] of samples) {
      const u = x * c * ca - s * sa;
      const v = y * c * cb - (x * c * sa + s * ca) * sb;
      const angle = Math.atan2(v, u) * 96 / fullTurn;
      const bump = tip(topTip, angle + 32) + tip(sideTip, angle - 2);
      edge = Math.max(edge, c * (84.61 + bump * (u * u + v * v) ** 5));
    }
    return [x * edge, y * edge];
  }));
}

// Project the blink from the original focus expression onto the curved face.
function eyePath(yaw: number, pitch: number, frame: number) {
  const ca = Math.cos(yaw), sa = Math.sin(yaw);
  const cb = Math.cos(pitch), sb = Math.sin(pitch);
  return blink.frames[frame].map(path => {
    let visible = false;
    const points = path.map(([x, y]) => {
      const z = Math.sqrt(faceRadius ** 2 - x * x - y * y);
      const depth = z * cb - y * sb;
      const u = x * ca + depth * sa, v = y * cb + z * sb;
      if (depth * ca < x * sa) return [Math.sign(u) * Math.sqrt(faceRadius ** 2 - v * v), v];
      visible = true;
      return [u, v];
    });
    return visible ? contour(points) : '';
  }).join('');
}

export const frontPose = { head: headPath(0, 0), eyes: eyePath(0, 0, 0) };

export function followOdiPointer(button: HTMLElement, svg: SVGSVGElement, listening: boolean) {
  const head = svg.querySelector<SVGPathElement>('[data-part="head"]')!;
  const eyes = svg.querySelector<SVGPathElement>('[data-part="eyes"]')!;
  const animations = svg.querySelectorAll('animate');
  const restHead = head.getAttribute('d')!;
  const restEyes = eyes.getAttribute('d')!;
  let targetX = 0, targetY = 0, eyeX = 0, eyeY = 0;
  let headX = 0, headY = 0, turn = 0;
  let frame = 0, previous = 0, blinkTimer = 0;
  let blinkAt = performance.now() + 1800;
  let tracking = false;
  let bounds: DOMRect | undefined;
  const invalidate = () => { bounds = undefined; };
  const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(invalidate) : null;
  let spin: {
    start: number; from: number; to: number;
    headX: number; headY: number; eyeX: number; eyeY: number;
  } | null = null;

  function wake() {
    window.clearTimeout(blinkTimer);
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function draw(now: number) {
    frame = 0;
    const oldX = headX, oldY = headY, oldTurn = turn;
    const dt = previous ? Math.min((now - previous) / 1000, 0.068) : 1 / 60;
    previous = now;

    // Hold the last pose through brief boundary crossings. Re-entry continues
    // from that pose without a frame of recentering or a second animation.
    if (spin) {
      const t = Math.max(0, Math.min(1, (now - spin.start) / spinDuration));
      const progress = (1 - Math.cos(Math.PI * t)) / 2;
      const retain = (1 - progress) ** 5;
      headX = spin.headX * retain;
      headY = spin.headY * retain;
      eyeX = spin.eyeX * retain;
      eyeY = spin.eyeY * retain;
      const angle = spin.from + (spin.to - spin.from) * progress;
      turn = Math.atan2(Math.sin(angle), Math.cos(angle));
      if (t === 1) {
        spin = null;
        turn = 0;
      }
    } else {
      // The eyes lead the head. Exponential easing cannot overshoot the pointer.
      const eyes = 1 - Math.exp(-27 * dt), head = 1 - Math.exp(-13 * dt);
      eyeX += (targetX - eyeX) * eyes;
      eyeY += (targetY - eyeY) * eyes;
      headX += (targetX - headX) * head;
      headY += (targetY - headY) * head;
      // Limit the first step when the pointer returns while the back is visible.
      turn -= Math.sign(turn) * Math.min(12 * dt, Math.abs(turn) * (1 - Math.exp(-22 * dt)));
      if (Math.abs(turn) < 0.001) turn = 0;
      if (Math.hypot(targetX - headX, targetY - headY) <= 0.001) {
        headX = eyeX = targetX;
        headY = eyeY = targetY;
      }
    }

    let blinkFrame = Math.max(0, Math.floor((now - blinkAt) * 30 / 1000));
    if (blinkFrame >= blink.frames.length) {
      blinkAt = now + 2900;
      blinkFrame = 0;
    }

    const pose = tracking ? 'tracking' : spin ? 'spinning' : 'idle';
    const leavingClip = listening && svg.dataset.pose === 'idle' && pose !== 'idle';
    if (pose !== svg.dataset.pose) {
      if (leavingClip) animations.forEach(a => a.endElement?.());
      svg.dataset.pose = pose;
      if (listening && pose === 'idle') {
        restore();
        animations.forEach(a => a.beginElement?.());
        previous = 0;
        return;
      }
    }
    if (leavingClip || oldX !== headX || oldY !== headY || oldTurn !== turn) {
      const roll = (0.185 * headX + 0.038 * headX * headY) * 360 / fullTurn;
      const transform = `translate(${10 * headX} ${7 * headY}) rotate(${roll})`;
      head.setAttribute('transform', transform);
      eyes.setAttribute('transform', transform);
      head.setAttribute('d', headX || headY || turn ? headPath(turn + 0.56 * headX, 0.415 * headY) : frontPose.head);
    }
    eyes.setAttribute('d', eyePath(turn + 0.265 * headX + 0.305 * eyeX, 0.185 * headY + 0.285 * eyeY, blinkFrame));

    if (spin || turn || targetX !== headX || targetY !== headY || now >= blinkAt) {
      wake();
    } else {
      previous = 0;
      blinkTimer = window.setTimeout(wake, blinkAt - now);
    }
  }

  function restore() {
    head.removeAttribute('transform');
    eyes.removeAttribute('transform');
    head.setAttribute('d', restHead);
    eyes.setAttribute('d', restEyes);
  }

  function follow(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return;
    const rect = bounds ??= button.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (event.clientX - rect.left - rect.width / 2) / (0.61 * rect.width);
    const y = (event.clientY - rect.top - rect.height / 2) / (0.55 * rect.height);
    const distance = Math.hypot(x, y);
    const scale = Math.tanh(distance * 1.15) / (distance || 1);
    targetX = x * scale;
    targetY = y * scale;
    spin = null;
    tracking = true;
    wake();
  }

  function leave(event: PointerEvent) {
    if (!tracking || event.pointerType !== 'mouse') return;
    invalidate();
    tracking = false;
    // Turn toward the side Odi is already looking at, without snapping forward first.
    spin = {
      start: performance.now() + edgeDelay, from: turn, to: turn + headX * 0.56 > 0 ? fullTurn : -fullTurn,
      headX, headY, eyeX, eyeY,
    };
    targetX = targetY = 0;
    wake();
  }

  function reset() {
    if (!tracking && !spin) return;
    invalidate();
    tracking = false;
    spin = null;
    targetX = targetY = headX = headY = eyeX = eyeY = turn = previous = 0;
    restore();
    wake();
  }

  svg.dataset.pose = 'idle';
  if (!listening) blinkTimer = window.setTimeout(wake, 1800);
  button.addEventListener('pointerenter', follow);
  button.addEventListener('pointermove', follow);
  button.addEventListener('pointerleave', leave);
  button.addEventListener('pointercancel', reset);
  resize?.observe(button);
  window.addEventListener('scroll', invalidate, true);
  window.addEventListener('resize', invalidate);
  window.addEventListener('blur', reset);
  return () => {
    delete svg.dataset.pose;
    head.removeAttribute('transform');
    eyes.removeAttribute('transform');
    if (svg.dataset.state === (listening ? 'listening' : 'idle')) restore();
    cancelAnimationFrame(frame);
    window.clearTimeout(blinkTimer);
    button.removeEventListener('pointerenter', follow);
    button.removeEventListener('pointermove', follow);
    button.removeEventListener('pointerleave', leave);
    button.removeEventListener('pointercancel', reset);
    resize?.disconnect();
    window.removeEventListener('scroll', invalidate, true);
    window.removeEventListener('resize', invalidate);
    window.removeEventListener('blur', reset);
  };
}
