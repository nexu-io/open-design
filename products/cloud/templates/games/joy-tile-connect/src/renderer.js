import { ICONS, PALETTE, VIEW } from './config.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;
const background = new Image();
background.src = './assets/bg.jpg';

function gradient(ctx, y, end, top, bottom) {
  const fill = ctx.createLinearGradient(0, y, 0, end);
  fill.addColorStop(0, top);
  fill.addColorStop(1, bottom);
  return fill;
}

function rounded(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function oval(ctx, x, y, rx, ry, fill, tilt = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, tilt, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function shape(ctx, fill, trace) {
  ctx.beginPath();
  trace(ctx);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function face(ctx, x, y) {
  const ink = '#67463e';
  for (const side of [-1, 1]) {
    oval(ctx, x + side * 10, y, 2, 2.6, ink);
    oval(ctx, x + side * 15, y + 5, 3.6, 1.9, '#f58b85a8');
  }
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  ctx.moveTo(x - 2.5, y + 3.2);
  ctx.quadraticCurveTo(x, y + 7.4, x + 2.5, y + 3.2);
  ctx.stroke();
}

function leaf(ctx, x, y, angle, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  oval(ctx, 0, 0, size, size * 0.47, gradient(ctx, -4, 4, '#a1d95d', '#469750'));
  ctx.strokeStyle = '#e1fbbaab';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-size * 0.65, 0);
  ctx.lineTo(size * 0.58, 0);
  ctx.stroke();
  ctx.restore();
}

function icon(ctx, kind) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const shade = (light, dark) => gradient(ctx, -22, 22, light, dark);
  switch (ICONS[kind].id) {
    case 'cat':
      for (const side of [-1, 1]) {
        shape(ctx, '#ec9257', p => {
          p.moveTo(side * 23, -3);
          p.quadraticCurveTo(side * 24, -24, side * 19, -25);
          p.quadraticCurveTo(side * 12, -24, side * 6, -14);
        });
        oval(ctx, side * 17, -15, 3.6, 5, '#ffc2a7', side * 0.4);
      }
      oval(ctx, 0, 1, 24, 18, shade('#ffe0a0', '#ed934e'));
      oval(ctx, 0, 9, 13, 7, '#ffe8bd');
      for (const x of [-5, 0, 5]) oval(ctx, x, -14, 1.2, 3.2, '#cf743d83');
      face(ctx, 0, 3);
      break;
    case 'berry':
      shape(ctx, shade('#ffaba7', '#dd476e'), p => {
        p.moveTo(0, -13);
        p.bezierCurveTo(-26, -29, -31, 4, -12, 16);
        p.quadraticCurveTo(0, 28, 12, 16);
        p.bezierCurveTo(31, 4, 26, -29, 0, -13);
      });
      leaf(ctx, -7, -16, 0.5, 9);
      leaf(ctx, 7, -16, -0.5, 9);
      leaf(ctx, 1, -18, -1.25, 7);
      for (const [x, y] of [[-16, -5], [14, -7], [-17, 5], [16, 5], [0, 15], [8, 11]]) {
        oval(ctx, x, y, 1.2, 1.9, '#fff2bd', x * 0.035);
      }
      face(ctx, 0, 1);
      break;
    case 'bee':
      for (const side of [-1, 1]) {
        oval(ctx, side * 11, -14, 11, 6, '#f7fdff', side * 0.6);
        oval(ctx, side * 10, -14, 7, 3.5, '#b9e6f9', side * 0.6);
        oval(ctx, side * 7, -18, 2.1, 2.3, '#8c5e3f');
      }
      oval(ctx, 0, 3, 23, 15, shade('#fff099', '#efae38'));
      ctx.strokeStyle = '#9d643b';
      ctx.lineWidth = 3.6;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * 17, -5);
        ctx.quadraticCurveTo(side * 23, 4, side * 17, 11);
        ctx.stroke();
      }
      face(ctx, 0, 2);
      break;
    case 'pear':
      shape(ctx, shade('#e3ee85', '#80b846'), p => {
        p.moveTo(-8, -17);
        p.bezierCurveTo(-14, -13, -11, -4, -19, 0);
        p.bezierCurveTo(-31, 25, 29, 29, 20, 2);
        p.bezierCurveTo(8, -7, 15, -22, -8, -17);
      });
      oval(ctx, 1, -19, 2, 6, '#a87845', 0.22);
      leaf(ctx, 10, -19, -0.53, 8);
      oval(ctx, -9, -9, 2.8, 4.6, '#fff8b5a0', 0.45);
      face(ctx, 0, 6);
      break;
    case 'bunny':
      for (const side of [-1, 1]) {
        oval(ctx, side * 9, -13, 6, 15, shade('#fff4ff', '#c69de9'), side * 0.16);
        oval(ctx, side * 9, -15, 2.7, 10, '#f6aed2', side * 0.16);
      }
      oval(ctx, 0, 7, 22, 15, shade('#fff6ff', '#d0abea'));
      oval(ctx, 0, 11, 12, 8, '#f7e9ff');
      face(ctx, 0, 7);
      break;
    case 'clover':
      ctx.strokeStyle = '#489c6e';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 1);
      ctx.quadraticCurveTo(7, 15, -1, 24);
      ctx.stroke();
      for (const side of [-1, 1]) {
        oval(ctx, side * 10, 7, 14, 10, shade('#9fe3ab', '#4caa76'), side * 0.32);
        oval(ctx, side * 9, -6, 11, 15, shade('#b5efae', '#55b883'), side * 0.55);
        oval(ctx, side * 12, -10, 2, 5, '#ebffcf93', side * 0.65);
      }
      face(ctx, 0, 3);
      break;
    case 'cloud':
      shape(ctx, shade('#ffffff', '#85cbee'), p => {
        p.moveTo(-24, 3);
        p.bezierCurveTo(-27, -6, -19, -13, -11, -10);
        p.bezierCurveTo(-12, -28, 9, -30, 14, -12);
        p.bezierCurveTo(29, -15, 34, 14, 14, 16);
        p.bezierCurveTo(-10, 22, -27, 15, -24, 3);
      });
      oval(ctx, -3, -15, 4.3, 2.2, '#ffffff');
      face(ctx, 2, 4);
      break;
    case 'peach':
      shape(ctx, shade('#ffe6ab', '#f58279'), p => {
        p.moveTo(0, -12);
        p.bezierCurveTo(25, -31, 36, 12, 9, 15);
        p.quadraticCurveTo(1, 16, -1, 22);
        p.quadraticCurveTo(-8, 17, -15, 13);
        p.bezierCurveTo(-36, 4, -24, -26, 0, -12);
      });
      leaf(ctx, 7, -16, -0.45, 12);
      oval(ctx, -14, -7, 3.2, 5, '#ffefbcaa', 0.68);
      face(ctx, 0, 3);
      break;
  }
}

function tile(ctx, x, y, size, kind, { angle = 0, depth = 1, trio = false, focus = false } = {}) {
  const { top, bottom, edge } = ICONS[kind];
  const left = -size / 2;
  const radius = size * 0.23;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.shadowColor = '#302d2446';
  ctx.shadowBlur = size * 0.17;
  ctx.shadowOffsetY = size * 0.13;
  rounded(ctx, left, left + size * (0.09 + (depth - 1) * 0.07), size, size, radius, edge);
  ctx.shadowColor = 'transparent';
  for (let layer = depth - 1; layer > 0; layer--) {
    const offset = size * (0.09 + layer * 0.07);
    rounded(ctx, left, left + offset, size, size * 0.96, radius, edge);
    rounded(ctx, left + 2, left + offset, size - 4, size * 0.91, radius, bottom);
  }
  rounded(ctx, left, left + size * 0.075, size, size, radius, edge);
  rounded(ctx, left, left, size, size, radius, gradient(ctx, left, -left, '#fffdf1', bottom));
  ctx.lineWidth = size * 0.026;
  rounded(ctx, left + size * 0.055, left + size * 0.055, size * 0.89, size * 0.84, size * 0.18,
    gradient(ctx, left, -left * 0.8, top, bottom), '#fffaf3b8');
  ellipseGloss(ctx, left, size);
  ctx.save();
  ctx.translate(0, -size * 0.02);
  ctx.scale(size / 76, size / 76);
  icon(ctx, kind);
  ctx.restore();
  if (trio) {
    const badge = size * 0.28;
    rounded(ctx, size * 0.17, left + size * 0.08, badge, badge * 0.75, size * 0.085, '#713b76', '#fffaf0');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${size * 0.16}px system-ui`;
    ctx.fillStyle = 'white';
    ctx.fillText('3', size * 0.31, left + size * 0.19);
  }
  if (focus) {
    ctx.shadowColor = '#fff79e';
    ctx.shadowBlur = 12;
    ctx.lineWidth = 2.5;
    rounded(ctx, left - 2, left - 2, size + 4, size + 4, radius + 2, null, '#fffcc7');
  }
  ctx.restore();
}

function ellipseGloss(ctx, left, size) {
  oval(ctx, left + size * 0.23, left + size * 0.16, size * 0.115, size * 0.027, '#ffffffa9', -0.17);
}

function twinkle(ctx, x, y, size, fill) {
  shape(ctx, fill, p => {
    p.moveTo(x, y - size);
    p.quadraticCurveTo(x + size * 0.12, y - size * 0.14, x + size, y);
    p.quadraticCurveTo(x + size * 0.12, y + size * 0.14, x, y + size);
    p.quadraticCurveTo(x - size * 0.12, y + size * 0.14, x - size, y);
    p.quadraticCurveTo(x - size * 0.12, y - size * 0.14, x, y - size);
  });
}

function backdrop(ctx, time) {
  ctx.fillStyle = gradient(ctx, 0, H, '#b7dbd1', '#f6e4a7');
  ctx.fillRect(0, 0, W, H);
  if (background.complete && background.naturalWidth) {
    const scale = Math.max(W / background.naturalWidth, H / background.naturalHeight);
    const w = scale * background.naturalWidth;
    const h = scale * background.naturalHeight;
    ctx.drawImage(background, (W - w) / 2, (H - h) / 2, w, h);
  }
  const wash = ctx.createRadialGradient(W / 2, H * 0.42, 30, W / 2, H * 0.48, H * 0.65);
  wash.addColorStop(0, '#fff1bc45');
  wash.addColorStop(1, '#315e4c28');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 30; i++) {
    const x = ((i * 53.83 + Math.sin(time * 0.44 + i) * 13) % W + W) % W;
    const y = H - (i * 43.96 + time * (5 + i % 3)) % H;
    const glow = 0.22 + (Math.sin(time * 1.5 + i) + 1) * 0.24;
    ctx.globalAlpha = glow;
    if (i % 6 === 0) twinkle(ctx, x, y, 4.7, '#fffdf1');
    else oval(ctx, x, y, 1.5 + i % 3 * 0.35, 1.5 + i % 3 * 0.35, '#fff8dd');
  }
  ctx.globalAlpha = 1;
}

function displayArt(ctx, time) {
  const figures = [
    [76, 281, 69, 3, -0.25], [307, 271, 73, 4, 0.24],
    [117, 253, 91, 1, -0.19], [276, 247, 94, 2, 0.18],
    [194, 277, 121, 0, -0.055],
  ];
  oval(ctx, 196, 332, 127, 12, '#65704925');
  for (const [x, y, size, kind, angle] of figures) {
    tile(ctx, x, y + Math.sin(time * 1.6 + x) * 5, size, kind, {
      angle: angle + Math.sin(time + x) * 0.015, depth: 2,
    });
  }
  for (const [x, y, size] of [[46, 221, 10], [328, 207, 11], [350, 304, 7], [53, 322, 7], [212, 202, 5]]) {
    twinkle(ctx, x, y + Math.sin(time * 1.8 + x) * 3, size, '#fffefa');
  }
}

function boardGrid(game) {
  const step = Math.min(70, 326 / game.width, 361 / game.height);
  const left = (W - step * (game.width - 1)) / 2;
  const top = 339 - step * (game.height - 1) / 2;
  return { step, left, top, size: step * 0.85, center: (x, y) => [left + x * step, top + y * step] };
}

function pathGlow(ctx, path, grid, alpha, pale = false) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const [i, [x, y]] of path.entries()) {
    ctx[i ? 'lineTo' : 'moveTo'](...grid.center(x, y));
  }
  ctx.strokeStyle = pale ? '#ffd164' : '#8cf5be';
  ctx.lineWidth = pale ? 5 : 10;
  ctx.shadowColor = ctx.strokeStyle;
  ctx.shadowBlur = 14;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#fffde2';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const fx = { particles: [], pops: [], paths: [], peel: new Map(), miss: null, shake: 0, time: 0 };
  let pixelX = 1;
  let pixelY = 1;

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 3);
    canvas.width = Math.max(1, Math.round(bounds.width * dpr));
    canvas.height = Math.max(1, Math.round(bounds.height * dpr));
    pixelX = canvas.width / W;
    pixelY = canvas.height / H;
  }

  function point(id, game, grid = boardGrid(game)) {
    return grid.center(id % game.width, Math.floor(id / game.width));
  }

  function emit(x, y, color, amount) {
    if (reduced.matches) return;
    for (let i = 0; i < amount; i++) {
      const angle = Math.random() * TAU;
      const speed = 25 + Math.random() * 115;
      fx.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 34,
        life: 0.35 + Math.random() * 0.43, size: 2 + Math.random() * 5, color, star: i % 3 === 0 });
    }
  }

  function event(event, game) {
    if (event.type === 'miss') fx.miss = { id: event.id, life: 0.23 };
    if (event.type === 'mix') {
      fx.peel.clear();
      game.stacks.forEach((stack, id) => { if (stack.length) fx.peel.set(id, 0.28); });
    }
    if (event.type === 'win') {
      for (const { accent } of ICONS) emit(35 + Math.random() * 320, 295 + Math.random() * 110, accent, 12);
    }
    if (event.type !== 'match') return;
    fx.shake = Math.min(0.18, 0.075 + event.combo * 0.014);
    fx.paths.push(...event.paths.map(points => ({ points, life: 0.42 })));
    for (const id of event.ids) {
      const [x, y] = point(id, game);
      emit(x, y, ICONS[event.tile.kind].accent, 12);
      if (game.top(id)) fx.peel.set(id, 0.22);
    }
    const [x, y] = point(event.ids.at(-1), game);
    fx.pops.push({ x: Math.max(60, Math.min(W - 60, x)), y: y - 18, life: 0.85,
      text: event.combo > 1 ? `+${event.points}  ×${event.combo}` : `+${event.points}` });
  }

  function reset() {
    Object.assign(fx, { particles: [], pops: [], paths: [], miss: null, shake: 0 });
    fx.peel.clear();
  }

  function drawBoard(game, cursor) {
    const { step, left, top, size, center } = boardGrid(game);
    const grid = { step, center };
    const x = left - step * 0.63;
    const y = top - step * 0.64;
    const w = step * (game.width + 0.26);
    const h = step * (game.height + 0.34);
    ctx.shadowColor = '#38553f33';
    ctx.shadowBlur = 25;
    ctx.shadowOffsetY = 11;
    rounded(ctx, x, y + 6, w, h, 23, '#a2b683d9');
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 1.5;
    rounded(ctx, x, y, w, h, 23, gradient(ctx, y, y + h, '#fffbeecc', '#dce6bdc9'), '#fffff1db');
    ctx.lineWidth = 1;
    rounded(ctx, x + 7, y + 7, w - 14, h - 14, 17, '#a8bc902c', '#7b9d7545');
    for (let id = 0; id < game.stacks.length; id++) {
      const [cx, cy] = point(id, game, grid);
      rounded(ctx, cx - size / 2, cy - size / 2 + 1, size, size + 2, size * 0.23, '#6e9b6e19');
      if (!game.top(id)) {
        oval(ctx, cx, cy, 2.3, 2.3, '#7c9d7475');
        oval(ctx, cx, cy + 1, 1.3, 1.3, '#f3f4dbb3');
      }
    }
    for (let i = 1; i < game.selected.length; i++) {
      const line = game.path(game.selected[i - 1], game.selected[i]);
      if (line) pathGlow(ctx, line, grid, 0.8, true);
    }
    for (let id = 0; id < game.stacks.length; id++) {
      const topTile = game.top(id);
      if (!topTile) continue;
      const [cx, cy] = point(id, game, grid);
      const selected = game.selected.includes(id);
      const hinted = game.hint.includes(id);
      const hop = reduced.matches ? 0 : (fx.peel.get(id) || 0) * 23;
      const wobble = !reduced.matches && fx.miss?.id === id ? Math.sin(fx.miss.life * 48) * fx.miss.life * 13 : 0;
      const pulse = hinted && !reduced.matches ? Math.sin(fx.time * 7) * 1.1 : 0;
      tile(ctx, cx + wobble, cy - hop - (selected ? 2 : 0), size + pulse, topTile.kind, {
        depth: game.stacks[id].length, trio: topTile.size === 3, focus: selected || hinted || cursor === id,
      });
      if (selected || hinted) {
        ctx.lineWidth = 1.4;
        rounded(ctx, cx - size / 2 - 2, cy - hop - size / 2 - (selected ? 4 : 2),
          size + 4, size + 4, size * 0.24, null, selected ? '#cc7c37' : '#4c995e');
      }
    }
    for (const route of fx.paths) pathGlow(ctx, route.points, grid, Math.min(1, route.life * 3));
  }

  function render(game, dt, cursor = -1) {
    if (game.phase !== 'paused') {
      fx.time += reduced.matches ? 0 : dt;
      fx.shake = Math.max(0, fx.shake - dt);
      for (const [id, left] of fx.peel) {
        if (left <= dt) fx.peel.delete(id);
        else fx.peel.set(id, left - dt);
      }
      if (fx.miss && (fx.miss.life -= dt) <= 0) fx.miss = null;
      for (const name of ['particles', 'pops', 'paths']) {
        fx[name] = fx[name].filter(item => (item.life -= dt) > 0);
      }
      for (const p of fx.particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 175 * dt;
      }
    }
    ctx.setTransform(pixelX, 0, 0, pixelY, 0, 0);
    backdrop(ctx, fx.time);
    if (game.phase === 'title') {
      displayArt(ctx, fx.time);
      return;
    }
    ctx.save();
    if (!reduced.matches) ctx.translate(Math.sin(fx.time * 90) * fx.shake * 15, 0);
    drawBoard(game, cursor);
    for (const p of fx.particles) {
      ctx.globalAlpha = Math.min(1, p.life * 3);
      if (p.star) twinkle(ctx, p.x, p.y, p.size, p.color);
      else oval(ctx, p.x, p.y, p.size * 0.55, p.size * 0.55, p.color);
    }
    for (const p of fx.pops) {
      ctx.globalAlpha = Math.min(1, p.life * 4);
      const y = p.y - (0.85 - p.life) * (reduced.matches ? 0 : 55);
      ctx.font = '900 22px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#fff7d2';
      ctx.strokeText(p.text, p.x, y);
      ctx.fillStyle = PALETTE.ink;
      ctx.fillText(p.text, p.x, y);
    }
    ctx.restore();
  }

  function hitTest(game, clientX, clientY) {
    const bounds = canvas.getBoundingClientRect();
    const x = (clientX - bounds.left) / bounds.width * W;
    const y = (clientY - bounds.top) / bounds.height * H;
    const { left, top, step, size } = boardGrid(game);
    const col = Math.round((x - left) / step);
    const row = Math.round((y - top) / step);
    if (col < 0 || row < 0 || col >= game.width || row >= game.height ||
      Math.abs(x - (left + col * step)) > size / 2 + 2 ||
      Math.abs(y - (top + row * step)) > size / 2 + 3) return -1;
    return row * game.width + col;
  }
  return { resize, event, reset, render, hitTest };
}
