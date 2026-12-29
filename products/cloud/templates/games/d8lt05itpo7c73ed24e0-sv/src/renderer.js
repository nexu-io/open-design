import { FIELD, PALETTES, STAGES } from './config.js';

const { width: W, height: H, floor, ceiling } = FIELD;
const TAU = Math.PI * 2;
const GOLD = '#ffd783';
const PINK = '#ff61c2';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function linear(ctx, x1, y1, x2, y2, stops) {
  const paint = ctx.createLinearGradient(x1, y1, x2, y2);
  stops.forEach(([at, color]) => paint.addColorStop(at, color));
  return paint;
}

function path(ctx, points) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
}

function polygon(ctx, points, paint) {
  path(ctx, points);
  ctx.closePath();
  ctx.fillStyle = paint;
  ctx.fill();
}

function line(ctx, points, paint, width = 1) {
  path(ctx, points);
  ctx.strokeStyle = paint;
  ctx.lineWidth = width;
  ctx.stroke();
}

function disc(ctx, x, y, radius, paint) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = paint;
  ctx.fill();
}

function light(ctx, x, y, radius, color, strength) {
  const paint = ctx.createRadialGradient(x, y, 0, x, y, radius);
  paint.addColorStop(0, color);
  paint.addColorStop(1, color + '00');
  ctx.globalAlpha = strength;
  disc(ctx, x, y, radius, paint);
  ctx.globalAlpha = 1;
}

const stars = Array.from({ length: 54 }, (_, i) => ({
  x: (i * 137.51) % W, y: 30 + (i * 71.79) % 540, depth: 1 + i % 4,
}));
const streaks = Array.from({ length: 18 }, (_, i) => ({
  x: (i * 153.4) % W, y: 114 + (i * 103.57) % 471, length: 8 + (i * 13.33) % 55,
}));

function backdrop(ctx, image, palette, shift, t, title) {
  ctx.fillStyle = linear(ctx, 0, 0, 0, H, [[0, '#0a0b23'], [.46, palette.sky], [1, '#100a27']]);
  ctx.fillRect(0, 0, W, H);
  if (image.complete && image.naturalWidth) {
    const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
    const w = scale * image.naturalWidth;
    const h = scale * image.naturalHeight;
    ctx.globalAlpha = .81;
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    ctx.globalAlpha = 1;
  }
  light(ctx, title ? 186 : 319, title ? 404 : 377, 280, palette.mist, title ? .44 : .24);
  light(ctx, title ? 310 : 95, 585, 169, palette.rail, .13);
  ctx.fillStyle = linear(ctx, 0, 0, 0, H, [[0, '#0c0a1790'], [.26, '#0b091340'], [.59, '#14072100'], [1, '#110a2550']]);
  ctx.fillRect(0, 0, W, H);

  for (const star of stars) {
    const x = (star.x - shift * star.depth * .023) % W;
    const twinkle = .55 + Math.sin(t * 2 + star.x) * .25;
    disc(ctx, (x + W) % W, star.y, star.depth === 4 ? 1.22 : .65, '#f9c9ff' + Math.round(116 * twinkle + 40).toString(16));
  }
  for (const streak of streaks) {
    const x = ((streak.x - shift * .32) % (W + 60) + W + 60) % (W + 60) - 45;
    line(ctx, [[x - streak.length, streak.y], [x, streak.y]],
      linear(ctx, x - streak.length, 0, x, 0, [[0, palette.rail + '00'], [1, palette.rail + '55']]));
  }
}

function runway(ctx, palette, shift) {
  ctx.fillStyle = linear(ctx, 0, floor, 0, H, [[0, '#25153e'], [1, '#100a21']]);
  ctx.fillRect(0, floor, W, H - floor);
  for (let i = -9; i <= 9; i++) {
    const offset = (shift * .49) % 43;
    line(ctx, [[W / 2 + i * 24 - offset * .55, floor], [W / 2 + i * 43 - offset, H]], palette.hot + '30');
  }
  for (const y of [floor + 9, floor + 24, floor + 46, floor + 74]) {
    line(ctx, [[0, y], [W, y]], palette.hot + '38');
  }
  for (const y of [ceiling, floor]) {
    ctx.shadowBlur = y === floor ? 14 : 7;
    ctx.shadowColor = palette.rail;
    line(ctx, [[0, y], [W, y]], palette.rail + (y === floor ? 'c4' : '59'), y === floor ? 2 : 1);
    ctx.shadowBlur = 0;
  }
  for (let i = 0; i < 10; i++) {
    const x = i * 46 - (shift % 46);
    polygon(ctx, [[x, floor + 3], [x + 20, floor + 3], [x + 14, floor + 7], [x - 6, floor + 7]], palette.rail + '48');
  }
}

function cube(ctx, x, y, size, tilt, hot) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(size, size);
  ctx.shadowColor = hot;
  ctx.shadowBlur = size * .56;
  polygon(ctx, [[-1, -.76], [.55, -1.02], [1.02, -.7], [1.02, .73], [.57, 1], [-1, .8]], hot);
  ctx.shadowBlur = 0;
  polygon(ctx, [[.57, -.6], [1.02, -.7], [1.02, .73], [.57, 1]],
    linear(ctx, 0, -.7, .9, 1, [[0, '#ff98d9'], [.5, '#b539a6'], [1, '#641c81']]));
  polygon(ctx, [[-1, -.76], [.55, -1.02], [1.02, -.7], [.57, -.6]], '#ffe2f8');
  polygon(ctx, [[-1, -.76], [.57, -.6], [.57, 1], [-1, .8]],
    linear(ctx, -.8, -.9, .2, 1, [[0, '#ffcef0'], [.23, '#ff85d7'], [.68, '#e42e9b'], [1, '#912688']]));
  line(ctx, [[-1, .8], [-1, -.76], [.57, -.6], [.57, 1], [-1, .8]], '#ffe5fb', .055);
  polygon(ctx, [[-.87, -.61], [-.27, -.56], [-.86, -.06]], '#fff6');
  polygon(ctx, [[-.79, -.4], [.37, -.31], [.37, .67], [-.79, .55]],
    linear(ctx, -.7, -.5, .4, .7, [[0, '#53245e'], [1, '#261631']]));
  line(ctx, [[-.79, -.4], [.37, -.31], [.37, .67]], '#ffb8e2', .045);
  const eye = (x, y) => {
    ctx.fillStyle = '#d5ffff';
    ctx.beginPath();
    ctx.roundRect(x, y, .17, .28, .06);
    ctx.fill();
  };
  ctx.shadowBlur = size * .18;
  ctx.shadowColor = '#8dfbff';
  eye(-.57, -.11);
  eye(-.04, -.06);
  ctx.shadowBlur = 0;
  line(ctx, [[-.39, .28], [-.27, .36], [-.13, .32]], '#ffa5e6', .045);
  ctx.restore();
}

function pickup(ctx, x, y, t, prism, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const color = prism ? '#8dffed' : GOLD;
  ctx.shadowColor = color;
  ctx.shadowBlur = 11;
  if (prism) {
    polygon(ctx, [[0, -13], [10, -1], [0, 13], [-10, -1]], '#63e7db');
    polygon(ctx, [[0, -13], [10, -1], [0, 2], [-10, -1]], '#d2fff9');
    polygon(ctx, [[0, 2], [10, -1], [0, 13]], '#3188d1');
  } else {
    const spin = .64 + Math.abs(Math.sin(t * 3.6 + x * .021)) * .36;
    ctx.scale(spin, 1);
    disc(ctx, 0, 0, 9, '#a95b56');
    disc(ctx, -1, -.7, 8.1, linear(ctx, 0, -9, 0, 9, [[0, '#fff9c5'], [.35, '#ffdc77'], [1, '#db8749']]));
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(-1, -.8, 5.8, 0, TAU);
    ctx.strokeStyle = '#a2574d';
    ctx.stroke();
    polygon(ctx, [[-1, -5], [2, -.5], [-1, 3.8], [-4, -.5]], '#fff5b7');
  }
  ctx.restore();
}

function spike(ctx, x, spike, hot) {
  const { w, h } = spike;
  const y = spike.side === 'floor' ? floor : ceiling;
  const tip = spike.side === 'floor' ? y - h : y + h;
  const mid = x + w / 2;
  ctx.shadowBlur = 9;
  ctx.shadowColor = hot;
  polygon(ctx, [[x, y], [mid, tip], [x + w, y]], linear(ctx, x, tip, x, y, [[0, '#fff0ff'], [.25, hot], [1, '#4a1a63']]));
  ctx.shadowBlur = 0;
  polygon(ctx, [[mid, tip], [x + w, y], [mid + 2, y]], '#381c52a8');
  line(ctx, [[x, y], [mid, tip], [x + w, y]], '#ffafd4c5');
}

function ribbon(ctx, x, y, t, width, hot, title) {
  for (let i = 0; i < 6; i++) {
    const offset = i - 2.5;
    const paint = linear(ctx, x - width, y, x, y, [[0, hot + '00'], [.6, (i % 2 ? hot : '#ac70ff') + '9c'], [1, '#ffd8f6e0']]);
    ctx.beginPath();
    ctx.moveTo(x - width, y + offset * 15 + (title ? 23 : 0));
    ctx.bezierCurveTo(x - width * .59, y + offset * 8 + Math.sin(t * 3 + i) * 13 + (title ? 33 : 0),
      x - width * .29, y + offset * 4 + 2, x - 6, y + offset * 2.4);
    ctx.strokeStyle = paint;
    ctx.lineWidth = i === 2 ? 2.6 : 1.2;
    ctx.stroke();
  }
}

function attract(ctx, palette, t) {
  const x = 189;
  const y = 377 + Math.sin(t * 2) * 5;
  light(ctx, x, y, 99, palette.hot, .25);
  ctx.save();
  ctx.translate(x + 9, y + 7);
  ctx.rotate(-.22);
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.ellipse(0, 0, 112 + i * 10, 38 + i * 7, 0, .09 + i * .65 + Math.sin(t * .6) * .1, 5.1 + i * .61);
    ctx.strokeStyle = i === 1 ? palette.rail + '64' : palette.hot + '66';
    ctx.lineWidth = i === 1 ? 1.2 : .8;
    ctx.stroke();
  }
  ctx.restore();
  ribbon(ctx, x, y + 9, t, 139, palette.hot, true);
  pickup(ctx, 284, y - 34, t, false, 1.42);
  pickup(ctx, 323, y - 61, t + .5, false, 1);
  pickup(ctx, 308, y + 14, t, true, .85);
  for (let i = 0; i < 15; i++) {
    const px = 62 + i * 19;
    const py = y + Math.sin(i * 3.3 + t) * (19 + i * 2.1);
    disc(ctx, px, py, .8 + i % 3 * .52, i % 3 ? '#ff9bd7ad' : '#b8f8ffd1');
  }
  cube(ctx, x, y, 36, -.23 + Math.sin(t * 1.8) * .1, palette.hot);
  for (let i = 0; i < 4; i++) {
    const px = [108, 242, 281, 74][i];
    const py = y + [-62, 54, -61, 37][i];
    polygon(ctx, [[px, py - 6], [px + 2, py - 1], [px + 6, py], [px + 2, py + 1], [px, py + 6], [px - 2, py + 1], [px - 6, py], [px - 2, py - 1]], '#ffd9f6d8');
  }
}

function goal(ctx, x, palette, t) {
  const y = (ceiling + floor) / 2;
  const glow = .3 + Math.sin(t * 4) * .08;
  light(ctx, x, y, 135, palette.rail, glow);
  const rays = linear(ctx, 0, ceiling, 0, floor, [[0, '#fff0'], [.5, '#a6fdff'], [1, '#fff0']]);
  for (const shift of [-12, 0, 12]) {
    line(ctx, [[x + shift, ceiling + 12], [x + shift, floor - 12]], rays, shift ? 1 : 3);
  }
  ctx.fillStyle = '#d6ffff';
  ctx.font = '700 12px system-ui';
  ctx.textAlign = 'center';
  ctx.fillText('FINISH', x, ceiling + 30);
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const image = new Image();
  image.src = new URL('../assets/bg.jpg', import.meta.url).href;
  const particles = [];
  const popups = [];
  let shake = 0;
  let flash = 0;

  function reset() {
    particles.length = popups.length = 0;
    shake = flash = 0;
  }

  function respond(event) {
    if (event.type === 'launch') return reset();
    const pickupEvent = event.type === 'pickup';
    const tint = pickupEvent ? (event.prism ? '#8dffed' : GOLD) : PINK;
    const base = pickupEvent ? 16 : 40;
    const count = reducedMotion.matches ? base / 4 : base;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 35 + Math.random() * (pickupEvent ? 116 : 237);
      const life = .27 + Math.random() * .5;
      particles.push({ x: event.x, y: event.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life, size: 1 + Math.random() * 3.4, tint });
    }
    if (pickupEvent) {
      popups.push({ x: event.x + 19, y: event.y - 19, text: '+' + event.points, combo: event.combo, life: .81, tint });
    } else if (!reducedMotion.matches) {
      shake = event.type === 'crash' ? 9 : 4;
      flash = .39;
    }
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 88 * dt;
      ctx.globalAlpha = p.life / p.max;
      polygon(ctx, [[p.x, p.y - p.size], [p.x + p.size, p.y], [p.x, p.y + p.size], [p.x - p.size, p.y]], p.tint);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) { popups.splice(i, 1); continue; }
      p.y -= dt * 35;
      ctx.globalAlpha = Math.min(1, p.life * 4);
      ctx.textAlign = 'center';
      ctx.fillStyle = p.tint;
      ctx.shadowColor = '#301135';
      ctx.shadowBlur = 8;
      ctx.font = '900 18px system-ui';
      ctx.fillText(p.text, p.x, p.y);
      if (p.combo > 2) {
        ctx.font = '800 9px system-ui';
        ctx.fillText(p.combo + ' COMBO', p.x, p.y + 14);
      }
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
  }

  function draw(game, time, dt) {
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    const width = Math.round(canvas.clientWidth * dpr);
    const height = Math.round(canvas.clientHeight * dpr);
    if (!width || !height) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    const title = game.phase === 'title';
    const palette = PALETTES[STAGES[game.level].palette];
    const t = title ? time : game.time;
    const shift = title ? t * 37 : game.distance;
    backdrop(ctx, image, palette, shift, t, title);
    ctx.save();
    if (shake > .05) ctx.translate(Math.sin(time * 135) * shake, Math.cos(time * 113) * shake * .48);
    shake *= Math.exp(-dt * 14);
    runway(ctx, palette, shift);
    if (title) {
      attract(ctx, palette, t);
    } else {
      for (const gate of game.gates) {
        if (gate.x - game.distance > W + 145) break;
        for (const hazard of gate.spikes) spike(ctx, hazard.x - game.distance, hazard, palette.hot);
        for (const item of gate.pickups) {
          if (!item.taken) pickup(ctx, item.x - game.distance, item.y, t, item.prism);
        }
      }
      const finishX = game.finish - game.distance;
      if (!game.endless && finishX <= W + 32) goal(ctx, finishX, palette, t);
      const { x, y, vy } = game.player;
      if (game.phase !== 'gameover') {
        ribbon(ctx, x, y, t, game.held ? 92 : 55, palette.hot, false);
        cube(ctx, x, y, 14.6, vy / 1250, palette.hot);
      }
      effects(game.phase === 'paused' ? 0 : dt);
    }
    ctx.restore();
    if (flash > .002) {
      ctx.globalAlpha = flash;
      ctx.fillStyle = '#ffa6df';
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
      flash *= Math.exp(-dt * 13);
    }
  }

  return { draw, respond, reset };
}
