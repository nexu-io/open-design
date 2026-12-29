import { FIELD, LEVELS, PALETTES, clamp } from './config.js';
import { platformX, hazardPosition } from './game.js';

const { width: W, height: H } = FIELD;
const BASE = H - 115;
const TAU = Math.PI * 2;
const LEDGES = {
  waffle: ['#fff0ac', '#ffc364', '#cd6834'],
  spring: ['#fff0a0', '#ffae55', '#c85c47'],
  berry: ['#ffe5ed', '#ff8eb6', '#c64475'],
  fruit: ['#ffe5ed', '#ff9ab0', '#c64b70'],
  mint: ['#e6ffbe', '#95e6be', '#429e89'],
  crumble: ['#ffe5ad', '#eeb768', '#ac694b'],
  goal: ['#fff7c4', '#ffc64b', '#db733c'],
  start: ['#fff0ba', '#ffc375', '#c87d51'],
};

function gradient(ctx, x, y, x2, y2, stops) {
  const fill = ctx.createLinearGradient(x, y, x2, y2);
  stops.forEach(([at, color]) => fill.addColorStop(at, color));
  return fill;
}

function pill(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function oval(ctx, x, y, rx, ry, fill, tilt = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, tilt, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function star(ctx, x, y, radius, fill) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    const r = i % 2 ? radius * 0.31 : radius;
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawHero(ctx, x, foot, size, squash, tilt, time) {
  ctx.save();
  ctx.translate(x, foot);
  oval(ctx, 0, 5, 29 * size, 6 * size, '#673b5226');
  ctx.rotate(tilt);
  ctx.scale(size * (1 + squash), size * (1 - squash));
  oval(ctx, -16, -3, 11, 6.5, '#f59839', -0.15);
  oval(ctx, 16, -3, 11, 6.5, '#e87925', 0.15);

  ctx.beginPath();
  ctx.moveTo(-22, -49);
  ctx.bezierCurveTo(-30, -39, -36, -22, -33, -12);
  ctx.bezierCurveTo(-29, 3, 28, 3, 33, -12);
  ctx.bezierCurveTo(36, -22, 29, -42, 23, -49);
  ctx.bezierCurveTo(14, -61, -13, -60, -22, -49);
  ctx.closePath();
  ctx.fillStyle = gradient(ctx, -27, -49, 22, 0, [[0, '#fff4b1'], [0.43, '#ffce62'], [0.79, '#ffad3b'], [1, '#e77c2d']]);
  ctx.fill();
  ctx.strokeStyle = '#a24e28b3';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-25, -43);
  ctx.bezierCurveTo(-28, -58, 24, -62, 26, -44);
  ctx.bezierCurveTo(30, -37, 24, -31, 20, -36);
  ctx.bezierCurveTo(14, -42, 13, -37, 7, -35);
  ctx.bezierCurveTo(1, -33, -1, -42, -7, -39);
  ctx.bezierCurveTo(-14, -34, -18, -38, -25, -43);
  ctx.fillStyle = gradient(ctx, 0, -57, 0, -34, [[0, '#ed8b40'], [0.35, '#ba5326'], [1, '#73351f']]);
  ctx.fill();
  oval(ctx, -8, -49, 16, 4, '#ffe0a291', -0.11);
  oval(ctx, 14, -48, 3.2, 1.3, '#fff2c9');
  oval(ctx, -26, -27, 3, 9, '#ffffdb75', 0.3);
  oval(ctx, -20, -16, 5.5, 2.7, '#f4806b');
  oval(ctx, 20, -16, 5.5, 2.7, '#f4806b');

  const blink = time % 4.1 > 3.96;
  for (const eye of [-11, 11]) {
    oval(ctx, eye, -23, 3.9, blink ? 0.8 : 5.2, '#542b28');
    if (!blink) oval(ctx, eye - 0.9, -25, 1.15, 1.35, '#fff8dd');
  }
  ctx.beginPath();
  ctx.moveTo(-4.3, -17.3);
  ctx.quadraticCurveTo(0, -9.7, 4.3, -17.3);
  ctx.quadraticCurveTo(0, -15.9, -4.3, -17.3);
  ctx.fillStyle = '#743625';
  ctx.fill();
  ctx.restore();
}

function strawberry(ctx, x, y, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(-0.17);
  ctx.beginPath();
  ctx.moveTo(0, 14);
  ctx.bezierCurveTo(-8, 13, -18, 1, -12, -7);
  ctx.quadraticCurveTo(-8, -13, 0, -9);
  ctx.quadraticCurveTo(9, -13, 13, -6);
  ctx.bezierCurveTo(18, 1, 7, 13, 0, 14);
  ctx.fillStyle = gradient(ctx, -8, -9, 9, 13, [[0, '#ffb2bc'], [0.38, '#ff6386'], [1, '#c33865']]);
  ctx.fill();
  for (const [sx, sy] of [[-7, 0], [3, -3], [8, 2], [-3, 6], [3, 9]]) oval(ctx, sx, sy, 1, 1.7, '#ffe4ad', 0.35);
  ctx.beginPath();
  ctx.moveTo(0, -8);
  ctx.lineTo(-10, -13);
  ctx.lineTo(-3, -13);
  ctx.lineTo(0, -19);
  ctx.lineTo(3, -13);
  ctx.lineTo(9, -14);
  ctx.lineTo(6, -9);
  ctx.closePath();
  ctx.fillStyle = '#50a76b';
  ctx.fill();
  oval(ctx, -7, -5, 3.8, 1.35, '#fff0d9b0', -0.55);
  ctx.restore();
}

function hazard(ctx, x, y, time) {
  ctx.save();
  ctx.translate(x, y);
  const wing = 5 + 5 * Math.sin(time * 24);
  oval(ctx, -15, -4, 7, wing, '#fff5ffbd', -0.62);
  oval(ctx, 15, -4, 7, wing, '#fff5ffbd', 0.62);
  ctx.beginPath();
  for (let i = 0; i < 24; i++) {
    const angle = i * TAU / 24;
    const radius = i % 2 ? 11 : 16;
    const px = Math.cos(angle) * radius;
    const py = Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = gradient(ctx, -8, -12, 8, 13, [[0, '#a35aaa'], [0.45, '#62365c'], [1, '#38223d']]);
  ctx.fill();
  pill(ctx, -8, -4, 6, 2.7, 1, '#ffe39a');
  pill(ctx, 2, -4, 6, 2.7, 1, '#ffe39a');
  oval(ctx, 0, 4, 3.5, 1.6, '#34172f');
  ctx.restore();
}

function ledge(ctx, x, y, width, kind, time, fruitUsed = false) {
  const [light, icing, side] = LEDGES[kind];
  const left = -width / 2;
  ctx.save();
  ctx.translate(x, y);
  oval(ctx, 0, 20, width * 0.46, 7, '#593c5830');
  pill(ctx, left + 1, 1, width - 2, 19, 9, gradient(ctx, 0, 0, 0, 22, [[0, icing], [1, side]]));
  pill(ctx, left + 3, 9, width - 6, 3.4, 2, '#fff3c28c');
  pill(ctx, left - 1, -2, width + 2, 10.5, 5, gradient(ctx, 0, -2, 0, 10, [[0, light], [1, icing]]));
  pill(ctx, left + 9, 0, width * 0.47, 2.3, 2, '#fffdf792');
  for (let px = left + 13; px < width / 2 - 6; px += 15) {
    oval(ctx, px, 4 + Math.sin(px) * 1.25, 2, 1, side, px);
  }

  if (kind === 'fruit' && !fruitUsed) {
    const float = Math.sin(time * 4) * 4;
    oval(ctx, 0, -3, 14, 3, '#a13e502c');
    strawberry(ctx, 0, -34 + float);
    star(ctx, 20, -37 - float, 6, '#fff0a8');
  }
  if (kind === 'spring') {
    pill(ctx, -15, -5, 30, 7, 3, '#a96353');
    ctx.beginPath();
    ctx.moveTo(-9, -5);
    for (let i = 1; i <= 5; i++) ctx.lineTo(i % 2 ? 10 : -10, -5 - i * 4);
    ctx.strokeStyle = '#aa684b';
    ctx.lineWidth = 4.5;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.strokeStyle = '#ffe4ad';
    ctx.lineWidth = 2;
    ctx.stroke();
    pill(ctx, -15, -30, 30, 7, 3, '#ffba53');
    pill(ctx, -11, -29, 17, 2, 1, '#fff0b5');
  }
  if (kind === 'crumble') {
    ctx.beginPath();
    ctx.moveTo(-11, 0);
    ctx.lineTo(-15, 7);
    ctx.lineTo(-8, 10);
    ctx.lineTo(-13, 17);
    ctx.moveTo(18, 1);
    ctx.lineTo(12, 9);
    ctx.lineTo(18, 14);
    ctx.strokeStyle = '#a36748a8';
    ctx.lineWidth = 1.9;
    ctx.stroke();
  }
  if (kind === 'goal') {
    ctx.fillStyle = '#945532';
    ctx.fillRect(5, -57, 3, 58);
    ctx.beginPath();
    ctx.moveTo(8, -54);
    ctx.quadraticCurveTo(22, -62 + Math.sin(time * 4) * 3, 38, -50);
    ctx.lineTo(28, -44);
    ctx.lineTo(37, -37);
    ctx.quadraticCurveTo(22, -44, 8, -38);
    ctx.fillStyle = icing;
    ctx.fill();
    star(ctx, 20, -48, 5, '#fffbdb');
    oval(ctx, 6.5, -59, 4, 4, '#ffee99');
  }
  ctx.restore();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const particles = [];
  const labels = [];
  let shake = 0;
  let baseFill;
  let tintFill;
  let lastPalette;

  function resize() {
    const scale = Math.min(window.devicePixelRatio || 1, 2) * canvas.getBoundingClientRect().width / W;
    canvas.width = Math.max(1, Math.round(W * scale));
    canvas.height = Math.max(1, Math.round(H * scale));
    lastPalette = null;
  }

  function reset() {
    particles.length = 0;
    labels.length = 0;
    shake = 0;
  }

  function emit(event) {
    if (event.kind === 'loss' || event.kind === 'spring' || event.kind === 'fruit') {
      shake = reducedMotion ? 0 : event.kind === 'loss' ? 8 : 4;
    }
    const color = { fruit: '#ff719b', spring: '#ffdc7b', win: '#fff09d', loss: '#f9a4ac' }[event.kind] || '#fff4c8';
    const count = reducedMotion ? 4 : event.kind === 'win' ? 36 : event.kind === 'bounce' ? 9 : 19;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 36 + Math.random() * 155;
      const life = 0.28 + Math.random() * 0.5;
      particles.push({
        x: event.x, y: event.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 45,
        radius: 1.4 + Math.random() * 3.7, life, total: life, color, star: i % 3 === 0,
      });
    }
    if (event.points) {
      labels.push({ x: event.x, y: event.y - 50, life: 0.9, color, text: '+' + event.points,
        subtitle: event.kind === 'fruit' ? 'FRUIT BOOST' : event.kind === 'spring' ? 'SPRING' : event.combo > 1 ? 'CHAIN ×' + event.combo : '' });
    }
  }

  function paintBackdrop(palette, camera, time, title) {
    if (lastPalette !== palette) {
      baseFill = gradient(ctx, 0, 0, W * 0.3, H, [[0, palette[0]], [0.51, palette[1]], [1, palette[2]]]);
      tintFill = gradient(ctx, 0, 0, 0, H, [[0, '#fff2d15e'], [0.38, '#ecfbfe00'], [0.75, '#ffe6ac09'], [1, '#ffda9a64']]);
      lastPalette = palette;
    }
    ctx.fillStyle = baseFill;
    ctx.fillRect(0, 0, W, H);
    if (background.naturalWidth) {
      const fit = Math.max(W / background.naturalWidth, H / background.naturalHeight);
      const lift = Math.min(1, camera / 1050);
      const zoom = fit * (1 + lift * 0.32);
      const w = background.naturalWidth * zoom;
      const h = background.naturalHeight * zoom;
      ctx.drawImage(background, (W - w) / 2, (H - h) * (0.46 - 0.44 * lift), w, h);
    }
    ctx.fillStyle = tintFill;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = title ? 0.15 : 0.11 + Math.min(camera / 2600, 0.25);
    ctx.fillStyle = palette[2];
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    for (let i = 0; i < 23; i++) {
      const x = (39 + i * 97 + Math.sin(time * 0.45 + i) * 10) % W;
      const y = (725 + i * 109 + camera * 0.16 - (time * (6 + i % 4)) % H) % H;
      const glow = 0.55 + 0.42 * Math.sin(time * 1.8 + i);
      ctx.globalAlpha = glow;
      if (i % 4 === 0) star(ctx, x, y, 4.7, '#fff9d7');
      else oval(ctx, x, y, 1.6, 1.6, '#fff7dc');
    }
    ctx.globalAlpha = 1;
  }

  function titleScene(time, palette) {
    const bob = Math.sin(time * 2.4);
    const glow = ctx.createRadialGradient(195, 331, 10, 195, 331, 137);
    glow.addColorStop(0, '#fff7c4b3');
    glow.addColorStop(1, '#fff7c400');
    oval(ctx, 195, 331, 137, 137, glow);
    ctx.beginPath();
    ctx.ellipse(195, 338, 91, 91, 0, 0, TAU);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#fff9da9a';
    ctx.stroke();
    ctx.setLineDash([2, 7]);
    ctx.beginPath();
    ctx.ellipse(195, 338, 103, 103, 0, 0, TAU);
    ctx.strokeStyle = '#fff9da9a';
    ctx.stroke();
    ctx.setLineDash([]);
    ledge(ctx, 195, 417, 134, 'start', time);
    ledge(ctx, 34, 381, 85, 'berry', time);
    ledge(ctx, 356, 351, 91, 'mint', time);
    ledge(ctx, 373, 443, 80, 'waffle', time);
    ledge(ctx, 42, 478, 78, 'waffle', time);
    strawberry(ctx, 301, 380 - bob * 8, 0.92);
    strawberry(ctx, 79, 317 + bob * 6, 0.7);
    star(ctx, 120, 372 + bob * 7, 8, '#fff8cc');
    star(ctx, 260, 288 - bob * 5, 12, '#fff9dd');
    star(ctx, 97, 421 - bob * 4, 4.5, palette[2]);
    star(ctx, 288, 430 + bob * 4, 7, '#fff9dd');
    drawHero(ctx, 195, 394 - bob * 13, 1.61, bob * 0.035, Math.sin(time * 1.5) * 0.095, time);
  }

  function effects(game, dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 285;
      ctx.globalAlpha = p.life / p.total;
      const y = p.y + BASE + game.camera;
      if (p.star) star(ctx, p.x, y, p.radius * 1.7, p.color);
      else oval(ctx, p.x, y, p.radius, p.radius, p.color);
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) { labels.splice(i, 1); continue; }
      label.y -= dt * 41;
      const y = label.y + BASE + game.camera;
      const x = clamp(label.x, 46, W - 46);
      ctx.globalAlpha = Math.min(1, label.life * 3);
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#6d3b3b';
      ctx.fillStyle = label.color;
      ctx.lineWidth = 3;
      ctx.font = '900 21px system-ui';
      ctx.strokeText(label.text, x, y);
      ctx.fillText(label.text, x, y);
      if (label.subtitle) {
        ctx.font = '850 10px system-ui';
        ctx.strokeText(label.subtitle, x, y + 14);
        ctx.fillText(label.subtitle, x, y + 14);
      }
    }
    ctx.globalAlpha = 1;
  }

  function draw(game, dt, time) {
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    const title = game.phase === 'title';
    const palette = PALETTES[LEVELS[game.level].palette];
    const visualTime = reducedMotion ? 0 : time;
    paintBackdrop(palette, game.camera, visualTime, title);
    if (title) {
      titleScene(visualTime, palette);
      return;
    }

    shake = Math.max(0, shake - dt * 26);
    ctx.save();
    if (shake) ctx.translate(Math.sin(time * 84) * shake, Math.cos(time * 97) * shake * 0.55);
    for (const p of game.platforms) {
      const y = p.y + BASE + game.camera;
      if (y < -45 || y > H + 45) continue;
      if (!p.broken) ledge(ctx, platformX(p, game.time), y, p.width, p.kind, game.time, p.fruitUsed);
      if (p.hazard) {
        const threat = hazardPosition(p, game.time);
        hazard(ctx, threat.x, threat.y + BASE + game.camera, game.time);
      }
    }
    const hero = game.player;
    if (hero.vy < -740) {
      for (let i = 1; i < 5; i++) {
        oval(ctx, hero.x - hero.vx * i * 0.012, hero.y + BASE + game.camera + i * 11 - 7,
          15 - i * 2, 8 - i, '#fff4ab50');
      }
    }
    drawHero(ctx, hero.x, hero.y + BASE + game.camera, 0.72,
      hero.impact * 0.21 - clamp(-hero.vy / 3400, -0.08, 0.12), hero.vx * 0.00045, game.time);
    effects(game, game.phase === 'paused' ? 0 : dt);
    ctx.restore();
  }

  return { resize, reset, emit, draw };
}
