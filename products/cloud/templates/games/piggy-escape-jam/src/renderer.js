import { BOARD, LEVELS, PIG_COLORS } from './config.js';
import { boardPosition, cellSize, gridSize, makeHerd } from './game.js';

const { width, height, centerX, centerY } = BOARD;
const tau = Math.PI * 2;

function rounded(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function oval(ctx, x, y, rX, rY, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rX, rY, angle, 0, tau);
  ctx.fillStyle = fill;
  ctx.fill();
}

function stroke(ctx, color, weight, draw) {
  ctx.beginPath();
  draw(ctx);
  ctx.strokeStyle = color;
  ctx.lineWidth = weight;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function shade(ctx, x, y, x2, y2, colors) {
  const gradient = ctx.createLinearGradient(x, y, x2, y2);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function sprite(colors) {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  ctx.translate(80, 72);
  ctx.scale(2, 2);
  const [light, pink, dark, edge] = colors;

  stroke(ctx, edge, 2.5, p => {
    p.moveTo(-20, 0); p.bezierCurveTo(-35, 5, -37, -7, -30, -7);
    p.bezierCurveTo(-25, -7, -27, -1, -32, -3);
  });
  for (const x of [-12, 9]) {
    for (const y of [-14, 14]) {
      oval(ctx, x, y, 5.9, 4.8, edge, x / 21);
      oval(ctx, x + .6, y - .9, 4.5, 3.5, dark, x / 21);
    }
  }
  oval(ctx, -3, .6, 23, 17.8, edge);
  oval(ctx, -3.6, -.8, 22, 16.2, shade(ctx, -14, -21, 9, 17, [light, pink, dark]));
  oval(ctx, -11, -9.2, 9, 3.4, '#fff8ec8c', -.31);
  stroke(ctx, '#fff3dfb8', 1.9, p => { p.moveTo(-14, -4); p.lineTo(-8, 0); p.lineTo(-14, 4); });
  stroke(ctx, edge, 1.5, p => { p.moveTo(-12.5, -4.8); p.lineTo(-6.2, -.8); p.lineTo(-12.5, 3.2); });

  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(10, side * 11);
    ctx.scale(1, side);
    ctx.beginPath();
    ctx.moveTo(-6, -3); ctx.quadraticCurveTo(-8, 12, -2, 12);
    ctx.quadraticCurveTo(9, 8, 10, -.7); ctx.closePath();
    ctx.fillStyle = shade(ctx, -7, -3, 4, 12, [light, dark]);
    ctx.strokeStyle = edge; ctx.lineWidth = 1.4; ctx.stroke(); ctx.fill();
    oval(ctx, 0, 4.8, 3.8, 1.9, dark, -.72);
    ctx.restore();
  }

  oval(ctx, 11.5, 0, 13.3, 12, shade(ctx, 9, -13, 17, 15, [light, pink, dark]));
  for (const side of [-1, 1]) {
    oval(ctx, 14, side * 8, 3, 2.2, dark);
    oval(ctx, 17, side * 6.2, 2.8, 1.65, '#462c3a');
    oval(ctx, 17.6, side * 6.2 - .4, .85, .65, '#fff8e6');
  }
  oval(ctx, 23, 0, 8.2, 7, edge);
  oval(ctx, 24, -.5, 7.25, 6.15, shade(ctx, 18, -7, 28, 7, [light, pink, dark]));
  oval(ctx, 25.4, -2.3, 1.6, 1, edge, .2);
  oval(ctx, 25.4, 2, 1.6, 1, edge, -.2);
  return canvas;
}

function plant(ctx, x, y, scale, variety) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  oval(ctx, 0, 2, 10, 3, '#395b3433');
  for (const side of [-1, 1]) {
    stroke(ctx, '#3b7b49', 1.2, p => {
      p.moveTo(0, 2); p.quadraticCurveTo(side * 2, -6, side * 8, -10);
    });
    oval(ctx, side * 6, -6, 5, 2.2, side < 0 ? '#567f4c' : '#8bae59', -side * .56);
  }
  if (variety < 3) {
    stroke(ctx, '#4a824e', 1.3, p => { p.moveTo(0, 2); p.quadraticCurveTo(2, -7, 1, -13); });
    const color = ['#fff0c1', '#ffd568', '#ffad9f'][variety];
    for (let i = 0; i < 5; i++) {
      const angle = i * tau / 5;
      oval(ctx, 1 + Math.cos(angle) * 3.2, -13 + Math.sin(angle) * 3.2, 3, 2.3, color, angle);
    }
    oval(ctx, 1, -13, 2, 2, variety === 1 ? '#ed9657' : '#e9a750');
  }
  ctx.restore();
}

function post(ctx, x, y) {
  oval(ctx, x, y + 5, 8, 4, '#33502d55');
  rounded(ctx, x - 5, y - 12, 10, 20, 3, shade(ctx, x - 5, y, x + 5, y, ['#ffc98b', '#ae6c46', '#8d553e']));
  oval(ctx, x, y - 12, 5, 2.6, '#ffe0a0');
  oval(ctx, x, y - 3, 1.25, 1.25, '#6b5039');
}

function pen(level) {
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const n = gridSize(level);
  const cell = cellSize(level);
  const span = n * cell;
  const left = centerX - span / 2;
  const top = centerY - span / 2;
  const margin = 22;
  const outer = span + margin * 2;
  const x0 = left - margin;
  const y0 = top - margin;

  ctx.shadowColor = '#234e4459';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 16;
  rounded(ctx, x0, y0 + 9, outer, outer, 27, '#486b41');
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  rounded(ctx, x0, y0, outer, outer, 27, shade(ctx, x0, y0, x0 + outer, y0 + outer, ['#f0d488', '#a8bb62', '#678447']));
  rounded(ctx, x0 + 4, y0 + 4, outer - 8, outer - 8, 23, shade(ctx, x0, y0, x0, y0 + outer, ['#cddd85', '#99bb62', '#86a95a']));
  rounded(ctx, left - 4, top - 4, span + 8, span + 8, 13, '#628e55');
  rounded(ctx, left - 2, top - 2, span + 4, span + 4, 10, '#dce7a6');

  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const tx = left + x * cell;
      const ty = top + z * cell;
      const light = (x + z) % 2 === 0;
      rounded(ctx, tx + 1, ty + 1, cell - 2, cell - 2, 7, shade(ctx, tx, ty, tx, ty + cell,
        light ? ['#e3eca9', '#c2d787'] : ['#d3e29a', '#afc977']));
      stroke(ctx, '#f7f5c883', 1, p => { p.moveTo(tx + 8, ty + 2); p.lineTo(tx + cell - 8, ty + 2); });
      oval(ctx, tx + cell * .21, ty + cell * .79, 3, 1.3, '#86a56358', -.48);
      oval(ctx, tx + cell * .29, ty + cell * .84, 2.2, 1.1, '#86a56355', .3);
    }
  }

  // Repeated chevrons mark open lanes on every edge.
  for (let lane = 0; lane < n; lane++) {
    const along = (lane + .5) * cell;
    for (let side = 0; side < 4; side++) {
      ctx.save();
      ctx.translate(centerX, centerY);
      ctx.rotate(side * Math.PI / 2);
      ctx.translate(-span / 2 + along, -span / 2 - 11);
      stroke(ctx, '#527b477f', 2.5, p => { p.moveTo(-4, 2); p.lineTo(0, -2); p.lineTo(4, 2); });
      ctx.restore();
    }
  }

  for (const x of [left - 12, left + span + 12]) {
    for (const y of [top - 11, top + span + 11]) {
      const side = x < centerX ? 1 : -1;
      stroke(ctx, '#a5714b', 5, p => { p.moveTo(x, y - 4); p.lineTo(x + side * 16, y - 4); });
      stroke(ctx, '#ffe0a0', 2, p => { p.moveTo(x, y - 5); p.lineTo(x + side * 16, y - 5); });
      post(ctx, x, y);
    }
  }

  for (let i = 0; i < 18; i++) {
    const ratio = ((i * 71) % 173) / 173;
    const x = i % 3 === 0 ? x0 - 5 : i % 3 === 1 ? x0 + outer + 5 : x0 + outer * ratio;
    const y = i % 3 === 2 ? y0 + outer + 15 + i % 5 : y0 + outer * ratio;
    plant(ctx, x, y, .57 + (i % 4) * .16, i % 5);
  }
  return canvas;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const pigs = PIG_COLORS.map(sprite);
  const pens = new Map();
  const demo = makeHerd(4);
  const dust = [];
  const popups = [];
  const trails = new WeakMap();
  let feedback = null;
  let time = 0;
  let shake = 0;

  function resize() {
    const { width: cssWidth, height: cssHeight } = canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(cssWidth * density));
    canvas.height = Math.max(1, Math.round(cssHeight * density));
  }

  function background() {
    if (backdrop.complete && backdrop.naturalWidth) {
      const scale = Math.max(canvas.width / backdrop.naturalWidth, canvas.height / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * scale * width / canvas.width;
      const h = backdrop.naturalHeight * scale * height / canvas.height;
      ctx.drawImage(backdrop, (width - w) / 2, (height - h) / 2, w, h);
    } else {
      ctx.fillStyle = shade(ctx, 0, 0, 0, height, ['#7cbed7', '#e3f0ca', '#9cbd69', '#507e55']);
      ctx.fillRect(0, 0, width, height);
    }
    ctx.fillStyle = shade(ctx, 0, 0, 0, height, ['#fff4cd40', '#eff6c800', '#305f4630']);
    ctx.fillRect(0, 0, width, height);
    if (reduced.matches) return;
    for (let i = 0; i < 15; i++) {
      const x = (i * 91 + time * (7 + i % 3)) % (width + 20) - 10;
      const y = 90 + i * 47 % 620 + Math.sin(time * 1.4 + i) * 9;
      oval(ctx, x, y, 1.1 + i % 3 * .44, 1.5, '#fff5cebd', time + i);
    }
  }

  function drawPig(level, pig, moving = false) {
    const center = boardPosition(level, pig.x, pig.z);
    const scale = cellSize(level) / 76;
    const progress = moving ? Math.min(1, pig.age / pig.duration) : 0;
    const distance = moving ? pig.distance * progress ** 1.25 : 0;
    const x = center.x + pig.dx * distance;
    const y = center.y + pig.dz * distance;
    const active = !reduced.matches;
    const bounce = active ? moving ? Math.abs(Math.sin(pig.age * 35)) * 4 : Math.sin(time * 3 + pig.id) * 1.25 : 0;
    const wiggle = active && feedback?.pig === pig && feedback.kind === 'blocked'
      ? Math.sin(feedback.life * 43) * feedback.life * 9 : 0;
    const color = (pig.id * 7 + pig.z) % pigs.length;

    oval(ctx, x + 1, y + 6 * scale, 26 * scale, 16 * scale, '#41603b48', pig.angle);
    ctx.save();
    ctx.translate(x + wiggle, y - bounce);
    ctx.rotate(pig.angle);
    ctx.scale(scale * (moving ? 1.1 : 1), scale);
    ctx.drawImage(pigs[color], -40, -36, 80, 72);
    ctx.restore();
    return { x, y };
  }

  function burst(x, y, count, colors, spread) {
    if (reduced.matches) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * tau;
      const speed = 20 + Math.random() * spread;
      const life = .28 + Math.random() * .47;
      dust.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 22,
        color: colors[i % colors.length], size: 1.6 + Math.random() * 3.8, life, max: life });
    }
  }

  function event(kind, payload, state) {
    if (kind === 'victory') {
      burst(centerX, centerY, 72, ['#ffe87d', '#fff7d2', '#fea5a1', '#8fce72'], 250);
      return;
    }
    if (!payload) return;
    const { pig, blocker, points, combo } = payload;
    const { x, y } = boardPosition(state.level, pig.x, pig.z);
    feedback = { kind, pig, blocker, life: kind === 'hint' ? 1.8 : .65 };
    if (kind === 'release') {
      burst(x, y, 12, ['#fff4bd', '#f3d285', '#fffddd', '#aeca73'], 100);
      popups.push({ x, y: y - 15, label: combo > 1 ? `+${points}  ×${combo}` : `+${points}`, life: .78 });
      shake = Math.max(shake, combo > 2 ? .13 : 0);
    } else if (kind === 'blocked') {
      burst(x + pig.dx * 19, y + pig.dz * 19, 7, ['#ffe6aa', '#ff9b89'], 66);
      shake = .23;
    }
  }

  function clear() {
    dust.length = 0;
    popups.length = 0;
    feedback = null;
    shake = 0;
  }

  function drawEffects(dt) {
    for (let i = dust.length - 1; i >= 0; i--) {
      const part = dust[i];
      part.life -= dt;
      if (part.life <= 0) { dust.splice(i, 1); continue; }
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.vy += 110 * dt;
      ctx.globalAlpha = Math.min(1, part.life / part.max * 1.7);
      oval(ctx, part.x, part.y, part.size, part.size * .75, part.color, part.life * 7);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.life -= dt;
      if (popup.life <= 0) { popups.splice(i, 1); continue; }
      popup.y -= dt * (reduced.matches ? 0 : 37);
      ctx.globalAlpha = Math.min(1, popup.life * 4);
      ctx.textAlign = 'center';
      ctx.font = '900 17px system-ui';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#365243';
      ctx.strokeText(popup.label, popup.x, popup.y);
      ctx.fillStyle = '#fff2a5';
      ctx.fillText(popup.label, popup.x, popup.y);
    }
    ctx.globalAlpha = 1;
  }

  function draw(state, dt, keyboard) {
    time += dt;
    const effectDt = state.phase === 'paused' ? 0 : dt;
    if (feedback) {
      feedback.life -= effectDt;
      if (feedback.life <= 0) feedback = null;
    }
    shake = Math.max(0, shake - effectDt);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    background();
    ctx.save();
    const title = state.phase === 'title';
    const level = title ? 4 : state.level;

    if (title) {
      ctx.translate(centerX, BOARD.titleCenterY);
      ctx.rotate(-.11);
      ctx.scale(.88, .88);
      ctx.translate(-centerX, -centerY);
    } else if (shake && !reduced.matches) {
      ctx.translate(Math.sin(time * 110) * shake * 19, Math.cos(time * 73) * shake * 12);
    }
    if (!pens.has(level)) pens.set(level, pen(level));
    ctx.drawImage(pens.get(level), 0, 0, width, height);

    if (feedback?.blocker && state.phase !== 'title') {
      for (const pig of [feedback.pig, feedback.blocker]) {
        const { x, y } = boardPosition(level, pig.x, pig.z);
        const cell = cellSize(level);
        rounded(ctx, x - cell * .46, y - cell * .46, cell * .92, cell * .92, 7, '#f7a17cb8');
      }
    }
    const herd = title ? demo : state.herd;
    for (const pig of herd) {
      if (pig === state.hint || keyboard && pig === state.cursor) {
        const { x, y } = boardPosition(level, pig.x, pig.z);
        const r = cellSize(level) / 2 - 4;
        const color = pig === state.hint ? '#ca8d2c' : '#24594b';
        if (pig === state.hint) rounded(ctx, x - r, y - r, r * 2, r * 2, 9, '#fff7b2');
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.roundRect(x - r, y - r, r * 2, r * 2, 9);
        ctx.stroke();
      }
      drawPig(level, pig);
    }
    if (!title) {
      for (const runner of state.runners) {
        const { x, y } = drawPig(level, runner, true);
        if (effectDt && runner.age - (trails.get(runner) ?? 0) > .045) {
          burst(x - runner.dx * 18, y - runner.dz * 18, 2, ['#fff2c7', '#dbc185'], 42);
          trails.set(runner, runner.age);
        }
      }
      drawEffects(effectDt);
    }
    ctx.restore();
  }

  resize();
  return { resize, draw, event, clear };
}
