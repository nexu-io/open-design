import { BOARD_SIZE, PALETTE, TIMING } from './config.js';
import { colOf, rowOf } from './game.js';

const TAU = Math.PI * 2;
const SIZE = BOARD_SIZE;
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function rounded(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function layer(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function orbSprite(palette) {
  const sprite = layer(192, 192);
  const ctx = sprite.getContext('2d');
  const size = 58;
  ctx.translate(96, 90);
  const halo = ctx.createRadialGradient(0, 0, size * 0.64, 0, 0, size * 1.56);
  halo.addColorStop(0, palette.glow + '80');
  halo.addColorStop(0.53, palette.glow + '25');
  halo.addColorStop(1, palette.glow + '00');
  ctx.fillStyle = halo;
  circle(ctx, 0, 0, size * 1.56);
  ctx.fill();

  ctx.fillStyle = '#040313bb';
  ctx.beginPath();
  ctx.ellipse(0, size * 0.67, size * 0.83, size * 0.5, 0, 0, TAU);
  ctx.fill();

  const glass = ctx.createRadialGradient(-20, -30, 1, 3, 8, 66);
  glass.addColorStop(0, palette.light);
  glass.addColorStop(0.18, palette.glow);
  glass.addColorStop(0.55, palette.body);
  glass.addColorStop(0.84, palette.shade);
  glass.addColorStop(1, palette.glow);
  circle(ctx, 0, 0, size);
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.save();
  ctx.clip();

  const bloom = ctx.createRadialGradient(10, 58, 3, 10, 58, 65);
  bloom.addColorStop(0, palette.glow + 'f0');
  bloom.addColorStop(0.65, palette.glow + '1c');
  bloom.addColorStop(1, palette.glow + '00');
  ctx.fillStyle = bloom;
  ctx.fillRect(-size, -size, size * 2, size * 2);

  const glint = ctx.createLinearGradient(0, -58, 12, -4);
  glint.addColorStop(0, '#ffffffeb');
  glint.addColorStop(0.55, '#ffffff4d');
  glint.addColorStop(1, '#ffffff00');
  ctx.fillStyle = glint;
  ctx.beginPath();
  ctx.ellipse(-11, -29, 42, 19, -0.25, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ffffffe0';
  ctx.beginPath();
  ctx.ellipse(-25, -40, 11, 4, -0.49, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = palette.light + 'c9';
  ctx.lineWidth = 1.5;
  circle(ctx, 0, 0, size - 1);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, size - 7, 0.39, 1.44);
  ctx.strokeStyle = palette.light + '76';
  ctx.stroke();
  return sprite;
}

function symbol(ctx, shape, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.lineWidth = 0.13;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  switch (shape) {
    case 'diamond':
      ctx.moveTo(0, -0.77); ctx.lineTo(0.62, 0); ctx.lineTo(0, 0.77); ctx.lineTo(-0.62, 0); ctx.closePath();
      break;
    case 'rings':
      ctx.arc(0, 0, 0.62, 0, TAU); ctx.moveTo(0.27, 0); ctx.arc(0, 0, 0.27, 0, TAU);
      break;
    case 'triangle':
      ctx.moveTo(0, -0.66); ctx.lineTo(0.66, 0.49); ctx.lineTo(-0.66, 0.49); ctx.closePath();
      break;
    case 'sun':
      ctx.arc(0, 0, 0.27, 0, TAU);
      for (let i = 0; i < 8; i++) {
        const a = i * TAU / 8;
        ctx.moveTo(Math.cos(a) * 0.48, Math.sin(a) * 0.48);
        ctx.lineTo(Math.cos(a) * 0.72, Math.sin(a) * 0.72);
      }
      break;
    case 'leaf':
      ctx.moveTo(-0.49, 0.48); ctx.quadraticCurveTo(-0.74, -0.61, 0.57, -0.59);
      ctx.quadraticCurveTo(0.64, 0.64, -0.49, 0.48); ctx.lineTo(0.22, -0.2);
      break;
    default:
      ctx.moveTo(0, -0.66); ctx.lineTo(0, 0.66); ctx.moveTo(-0.66, 0); ctx.lineTo(0.66, 0);
  }
  ctx.strokeStyle = '#ffffffcb';
  ctx.stroke();
  ctx.restore();
}

export function createRenderer(canvas, boardElement, launch) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const sprites = PALETTE.map(orbSprite);
  const background = layer(1, 1);
  const image = new Image();
  const stars = Array.from({ length: 86 }, (_, i) => ({
    x: ((i * 47 + 31) % 101) / 101,
    y: ((i * 73 + 13) % 107) / 107,
    r: i % 13 === 0 ? 1.55 : 0.45 + (i % 5) * 0.12,
    phase: i * 1.61,
  }));
  const particles = [];
  const labels = [];
  const waves = [];
  let width = 1;
  let height = 1;
  let ratio = 1;
  let board = { x: 0, y: 0, size: 0, cell: 1 };
  let launchTop = 0;
  let time = 0;
  let shake = 0;
  let miss = null;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function paintBackground() {
    const bg = background.getContext('2d');
    bg.setTransform(ratio, 0, 0, ratio, 0, 0);
    const base = bg.createLinearGradient(0, 0, width * 0.2, height);
    base.addColorStop(0, '#120b27');
    base.addColorStop(0.48, '#21113f');
    base.addColorStop(1, '#090b1e');
    bg.fillStyle = base;
    bg.fillRect(0, 0, width, height);
    if (image.naturalWidth > 0) {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      bg.globalAlpha = 0.21;
      bg.globalCompositeOperation = 'soft-light';
      bg.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
      bg.globalAlpha = 1;
      bg.globalCompositeOperation = 'source-over';
    }
    const light = bg.createRadialGradient(width * .45, height * .5, 0, width * .45, height * .5, width * .82);
    light.addColorStop(0, '#743db76b');
    light.addColorStop(.48, '#3c1c7e35');
    light.addColorStop(1, '#08051a00');
    bg.fillStyle = light;
    bg.fillRect(0, 0, width, height);
    const cyan = bg.createRadialGradient(0, height * .78, 0, 0, height * .78, width * .78);
    cyan.addColorStop(0, '#176d7960');
    cyan.addColorStop(1, '#0c162d00');
    bg.fillStyle = cyan;
    bg.fillRect(0, 0, width, height);
    bg.strokeStyle = '#ddc2ff0d';
    bg.lineWidth = 1;
    bg.beginPath();
    for (let x = width / 2 % 28; x <= width; x += 28) {
      bg.moveTo(x, 0); bg.lineTo(x, height);
    }
    for (let y = height / 2 % 28; y <= height; y += 28) {
      bg.moveTo(0, y); bg.lineTo(width, y);
    }
    bg.stroke();
    const vignette = bg.createLinearGradient(0, height * .52, 0, height);
    vignette.addColorStop(0, '#08041500');
    vignette.addColorStop(1, '#080415a0');
    bg.fillStyle = vignette;
    bg.fillRect(0, 0, width, height);
  }

  image.onload = paintBackground;
  image.src = './assets/bg.jpg';

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = background.width = Math.max(1, Math.round(width * ratio));
    canvas.height = background.height = Math.max(1, Math.round(height * ratio));
    const grid = boardElement.getBoundingClientRect();
    board = { x: grid.left - bounds.left, y: grid.top - bounds.top, size: grid.width, cell: grid.width / SIZE };
    launchTop = launch.getBoundingClientRect().top - bounds.top;
    paintBackground();
  }

  function center(cell) {
    return { x: board.x + (colOf(cell) + 0.5) * board.cell, y: board.y + (rowOf(cell) + 0.5) * board.cell };
  }

  function cellAt(clientX, clientY) {
    if (board.cell <= 0) return -1;
    const rect = canvas.getBoundingClientRect();
    const col = Math.floor((clientX - rect.left - board.x) / board.cell);
    const row = Math.floor((clientY - rect.top - board.y) / board.cell);
    return col >= 0 && col < SIZE && row >= 0 && row < SIZE ? row * SIZE + col : -1;
  }

  function orb(x, y, radius, color, mark = true) {
    const scale = radius / 58;
    ctx.drawImage(sprites[color], x - 96 * scale, y - 90 * scale, 192 * scale, 192 * scale);
    if (mark) symbol(ctx, PALETTE[color].shape, x, y + radius * .09, radius * .48);
  }

  function star(x, y, size) {
    ctx.beginPath();
    ctx.moveTo(x - size, y); ctx.quadraticCurveTo(x, y - size * .18, x, y - size);
    ctx.quadraticCurveTo(x + size * .18, y, x + size, y);
    ctx.quadraticCurveTo(x, y + size * .18, x, y + size);
    ctx.quadraticCurveTo(x - size * .18, y, x - size, y); ctx.fill();
  }

  function atmosphere(hero) {
    for (const point of stars) {
      ctx.globalAlpha = (0.4 + Math.sin(time * 1.2 + point.phase) * 0.26) * (hero ? 1 : 0.63);
      ctx.fillStyle = point.phase % 2 < 1 ? '#aaffeb' : '#dfbfff';
      if (point.r > 1) star(width * point.x, height * point.y, point.r * 2.1);
      else ctx.fillRect(width * point.x, height * point.y, point.r, point.r);
    }
    ctx.globalAlpha = 1;
  }

  function drawHero() {
    const x = width / 2;
    const y = height * .35 + Math.max(0, launchTop - height * .35) * .53;
    const radius = Math.min(width * .43, height * .235);
    const motion = time * .48;
    ctx.save();
    ctx.translate(x, y);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 1.25);
    glow.addColorStop(0, '#a751ff79');
    glow.addColorStop(.55, '#5c2daa2b');
    glow.addColorStop(1, '#5c2daa00');
    ctx.fillStyle = glow;
    circle(ctx, 0, 0, radius * 1.25);
    ctx.fill();

    ctx.lineWidth = 1;
    for (const [angle, minor, tone] of [[-.52, .41, '#a299ff7a'], [.44, .6, '#a671ef69'], [-.14, .81, '#777cff39']]) {
      ctx.strokeStyle = tone;
      ctx.beginPath();
      ctx.ellipse(0, 0, radius, radius * minor, angle, 0, TAU);
      ctx.stroke();
    }
    ctx.save();
    ctx.rotate(motion * .14);
    ctx.strokeStyle = '#bb99f665';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 6]);
    circle(ctx, 0, 0, radius * .86);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i < 40; i++) {
      const a = i * TAU / 40;
      const outer = radius * .94;
      const inner = outer - (i % 5 === 0 ? 7 : 2);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
      ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
      ctx.stroke();
    }
    ctx.restore();
    const float = Math.sin(motion * 2) * radius * .037;
    orb(-radius * .55, radius * .27 - float, radius * .24, 2, false);
    orb(radius * .53, -radius * .35 + float, radius * .23, 1, false);
    orb(-radius * .055, float, radius * .45, 0, false);
    orb(radius * .64, radius * .34, radius * .083, 3, false);
    orb(-radius * .59, -radius * .47, radius * .067, 5, false);

    for (const [i, a, b, size] of [[0, -.27, -.63, 7], [1, .75, -.16, 8], [2, -.76, -.05, 5], [3, .32, .64, 6], [4, .02, -.58, 4]]) {
      ctx.globalAlpha = 0.57 + 0.33 * Math.sin(motion * 2 + i);
      ctx.fillStyle = i % 2 ? '#d0bdff' : '#b4fff0';
      star(a * radius, b * radius, size);
    }
    ctx.restore();
  }

  function bezel() {
    const { x, y, size, cell } = board;
    const pad = 5;
    const rim = ctx.createLinearGradient(x, y, x + size, y + size);
    rim.addColorStop(0, '#403361');
    rim.addColorStop(.47, '#140f2b');
    rim.addColorStop(1, '#33215b');
    ctx.shadowColor = '#03020fbd';
    ctx.shadowBlur = 21;
    rounded(ctx, x - pad, y - pad, size + pad * 2, size + pad * 2, 17);
    ctx.fillStyle = rim;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#a884e46e';
    ctx.stroke();
    for (let i = 0; i < SIZE * SIZE; i++) {
      const p = center(i);
      rounded(ctx, p.x - cell * .48, p.y - cell * .48, cell * .96, cell * .96, cell * .19);
      ctx.fillStyle = (rowOf(i) + colOf(i)) % 2 ? '#130e26' : '#19132e';
      ctx.fill();
      ctx.strokeStyle = '#a783cb18';
      ctx.stroke();
    }
  }

  function drawBoard(state, path, focus) {
    if (!board.size) return;
    ctx.save();
    ctx.translate(Math.sin(time * 107) * shake, Math.cos(time * 79) * shake * .52);
    bezel();
    const { x, y, size, cell } = board;
    ctx.save();
    rounded(ctx, x - 2, y - 2, size + 4, size + 4, 12);
    ctx.clip();
    const fall = state.step === 'fall' ? (1 - clamp(state.elapsed / TIMING.fall, 0, 1)) ** 2 : 0;
    const popTime = state.step === 'pop' ? state.elapsed / TIMING.pop : 0;
    const shuffle = state.step === 'shuffle' ? clamp(state.elapsed / TIMING.shuffle, .18, 1) : 1;
    for (let i = 0; i < state.board.length; i++) {
      const color = state.board[i];
      if (color < 0) continue;
      const p = center(i);
      const selected = path.includes(i);
      const hinted = state.hint.includes(i);
      const popping = state.clearing.includes(i);
      const rise = p.y - (state.drops[i] || 0) * cell * fall;
      if (hinted || selected || focus === i) {
        ctx.strokeStyle = (focus === i ? '#ffffff' : PALETTE[color].light) + (hinted && !selected ? 'a8' : 'ff');
        ctx.lineWidth = 1.5;
        circle(ctx, p.x, rise, cell * (.443 + (hinted ? Math.sin(time * 6) * .018 : 0)));
        ctx.stroke();
      }
      ctx.globalAlpha = popping ? 1 - popTime ** 2 : shuffle;
      orb(p.x, rise, cell * .358 * (popping ? 1 + popTime * .34 : selected ? 1.1 : 1), color);
      ctx.globalAlpha = 1;
    }
    if (path.length > 1) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (const [index, cell] of path.entries()) {
        const p = center(cell);
        if (index === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = PALETTE[state.board[path[0]]].glow + '94';
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.strokeStyle = '#eefff5dc';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
    ctx.restore();
  }

  function event(effect) {
    if (effect.type === 'miss') {
      miss = { ...center(effect.cell), life: .41 };
      return;
    }
    if (effect.type !== 'pop') return;

    let x = 0;
    let y = 0;
    for (const { cell, color } of effect.cells) {
      const point = center(cell);
      const tone = PALETTE[color].glow;
      x += point.x;
      y += point.y;
      if (!reduced) waves.push({ ...point, radius: board.cell * .48, life: .36, tone });
      for (let index = 0; index < (reduced ? 2 : 11) && particles.length < 420; index++) {
        const angle = Math.random() * TAU;
        const speed = 30 + Math.random() * 140;
        particles.push({
          ...point, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 22,
          size: 1.2 + Math.random() * 2.8, life: .35 + Math.random() * .52, tone, spark: index % 3 === 0,
        });
      }
    }
    const combo = effect.combo;
    labels.push({
      x: clamp(x / effect.cells.length, 70, width - 70),
      y: y / effect.cells.length - board.cell * .23, life: .94,
      message: combo === 1 ? `+${effect.points}` : `${combo}× COMBO   +${effect.points}`,
      tone: combo === 1 ? '#dffff5' : '#ffe7a5',
    });
    if (!reduced) shake = Math.min(6, 1 + effect.cells.length * .26 + (combo - 1));
  }

  function effects(dt) {
    for (let i = waves.length - 1; i >= 0; i--) {
      const p = waves[i];
      p.life -= dt;
      if (p.life <= 0) {
        waves.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = p.life * 1.6;
      ctx.strokeStyle = p.tone;
      ctx.lineWidth = 1.2;
      circle(ctx, p.x, p.y, p.radius * (1.57 - p.life * 2.1));
      ctx.stroke();
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.vy += 148 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.globalAlpha = Math.min(1, p.life * 2.9);
      ctx.fillStyle = p.tone;
      if (p.spark) star(p.x, p.y, p.size * 1.9);
      else {
        circle(ctx, p.x, p.y, p.size);
        ctx.fill();
      }
    }
    if (miss) {
      miss.life -= dt;
      if (miss.life <= 0) miss = null;
      else {
        ctx.globalAlpha = miss.life * 2.2;
        ctx.strokeStyle = '#ff98b5';
        ctx.lineWidth = 2;
        circle(ctx, miss.x, miss.y, board.cell * (.53 - miss.life * .22));
        ctx.stroke();
      }
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const mark = labels[i];
      mark.life -= dt;
      if (mark.life <= 0) {
        labels.splice(i, 1);
        continue;
      }
      if (!reduced) mark.y -= dt * 37;
      ctx.globalAlpha = Math.min(1, mark.life * 3.8);
      ctx.textAlign = 'center';
      ctx.font = '800 16px system-ui, sans-serif';
      ctx.strokeStyle = '#100926';
      ctx.lineWidth = 4;
      ctx.strokeText(mark.message, mark.x, mark.y);
      ctx.fillStyle = mark.tone;
      ctx.fillText(mark.message, mark.x, mark.y);
    }
    ctx.globalAlpha = 1;
  }

  function frame(state, dt, path, focus) {
    if (!reduced) time += dt;
    if (state.phase !== 'paused') shake *= Math.exp(-13 * dt);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.drawImage(background, 0, 0, width, height);
    const title = state.phase === 'ready';
    atmosphere(title);
    if (title) drawHero();
    else {
      drawBoard(state, path, focus);
      effects(state.phase === 'paused' ? 0 : dt);
    }
  }

  function reset() {
    waves.length = particles.length = labels.length = 0;
    shake = 0;
    miss = null;
  }

  return { frame, resize, cellAt, event, reset };
}
