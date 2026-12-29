import { GLYPH_FONT, LEVELS, PALETTE as ink } from './config.js';

const TILE_FINISH = {
  normal: ['#fff9de', '#e8d4a3'],
  gold: ['#ffe6a4', '#f8b65f'],
  hit: ['#e2f8b6', '#9bd37a'],
  miss: ['#ffd6b9', '#e9886a'],
};

function frame(ctx, x, y, w, h, r, fill, outline) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.stroke();
  }
}

function shade(ctx, top, bottom, first, last) {
  const color = ctx.createLinearGradient(0, top, 0, bottom);
  color.addColorStop(0, first);
  color.addColorStop(1, last);
  return color;
}

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d');
  const scenery = new Image();
  scenery.src = './assets/bg.jpg';
  let width = 0;
  let height = 0;
  let ratio = 0;
  let clock = 0;
  let shake = 0;
  let particles = [];
  let popup = null;
  let board;

  const motes = Array.from({ length: 26 }, (_, i) => ({
    x: (i * 0.618034) % 1, y: (i * 0.381966 + 0.12) % 1, phase: i * 1.7,
  }));

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (width === rect.width && height === rect.height && ratio === dpr) return;
    width = rect.width;
    height = rect.height;
    ratio = dpr;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }

  function background() {
    ctx.fillStyle = shade(ctx, 0, height, '#41694f', ink.deep);
    ctx.fillRect(0, 0, width, height);
    if (scenery.naturalWidth && scenery.naturalHeight) {
      const scale = Math.max(width / scenery.naturalWidth, height / scenery.naturalHeight);
      const w = scenery.naturalWidth * scale;
      const h = scenery.naturalHeight * scale;
      ctx.drawImage(scenery, (width - w) / 2, (height - h) / 2, w, h);
    }
    const tint = ctx.createLinearGradient(0, 0, 0, height);
    tint.addColorStop(0, '#183629ee');
    tint.addColorStop(0.3, '#27523a99');
    tint.addColorStop(0.56, '#3e634e48');
    tint.addColorStop(1, '#142f23ed');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, width, height);
    const vignette = ctx.createRadialGradient(width * 0.5, height * 0.5, width * 0.12,
      width * 0.5, height * 0.5, height * 0.63);
    vignette.addColorStop(0, '#122b2300');
    vignette.addColorStop(1, '#0a251e81');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    motes.forEach(({ x, y, phase }, i) => {
      const drift = reducedMotion.matches ? 0 : clock * (7 + i % 6);
      const px = width * x + Math.sin(drift * 0.13 + phase) * 9;
      const py = ((height * y - drift) % height + height) % height;
      ctx.globalAlpha = 0.24 + (1 + Math.sin(drift * 0.2 + phase)) * 0.21;
      ctx.fillStyle = i % 3 ? ink.cream : ink.gold;
      ctx.beginPath();
      ctx.arc(px, py, i % 5 ? 1.3 : 2.4, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  function tile(x, y, size, glyph, kind = 'normal') {
    const radius = Math.min(size * 0.17, 13);
    const [light, dark] = TILE_FINISH[kind];
    frame(ctx, x, y + size * 0.07, size, size, radius, '#253a2b');
    frame(ctx, x, y, size, size, radius, shade(ctx, y, y + size, light, dark), '#684b2946');
    ctx.beginPath();
    ctx.moveTo(x + radius, y + 2);
    ctx.lineTo(x + size - radius, y + 2);
    ctx.strokeStyle = '#fffdf2c2';
    ctx.stroke();

    if (!glyph) return;
    ctx.fillStyle = '#30382a';
    ctx.font = `700 ${size * 0.58}px ${GLYPH_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(glyph, x + size * 0.5, y + size * 0.52);
  }

  function titleArt() {
    const size = Math.min(width * 0.188, height * 0.103, 83);
    const x = width / 2;
    const y = height * 0.475 + (reducedMotion.matches ? 0 : Math.sin(clock * 2) * 4);
    ctx.save();
    ctx.translate(x, y);
    const halo = ctx.createRadialGradient(0, 0, 8, 0, 0, size * 2.2);
    halo.addColorStop(0, '#ffe7a36b');
    halo.addColorStop(1, '#ffe7a300');
    ctx.fillStyle = halo;
    ctx.fillRect(-size * 2.2, -size * 2.2, size * 4.4, size * 4.4);
    ctx.rotate(-0.075);
    const pitch = size * 1.11;
    const left = -(size + pitch * 2) / 2;
    const top = -(size + pitch) / 2;
    ctx.shadowColor = '#1831269e';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    frame(ctx, left - 9, top - 9, -left * 2 + 18, -top * 2 + 22, 21,
      shade(ctx, top - 9, -top, '#50745a', '#2a4e3d'), '#ffd185a3');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    for (let i = 0; i < 6; i++) {
      if (i !== 4) tile(left + i % 3 * pitch, top + Math.floor(i / 3) * pitch, size, '大');
    }
    ctx.translate(0, pitch / 2 - size * 0.06);
    ctx.rotate(0.11);
    ctx.scale(1.12, 1.12);
    ctx.shadowBlur = 13;
    ctx.shadowOffsetY = 4;
    tile(-size / 2, -size / 2, size, '太', 'gold');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = '#fff0ad';
    ctx.lineWidth = 2;
    const arm = size * 0.16;
    const edge = size * 0.61;
    for (let corner = 0; corner < 4; corner++) {
      ctx.beginPath();
      ctx.moveTo(-edge + arm, -edge);
      ctx.lineTo(-edge, -edge);
      ctx.lineTo(-edge, -edge + arm);
      ctx.stroke();
      ctx.rotate(Math.PI / 2);
    }
    ctx.restore();
  }

  function geometry(level) {
    const { rows, cols } = LEVELS[level];
    const top = Math.max(172, height * 0.285);
    const floor = height * 0.87;
    const gap = cols > 6 ? 4 : 6;
    const size = Math.max(1, Math.min(
      (width * 0.84 - gap * (cols - 1)) / cols,
      (floor - top - gap * (rows - 1)) / rows,
    ));
    const w = cols * size + (cols - 1) * gap;
    const h = rows * size + (rows - 1) * gap;
    return { x: (width - w) / 2, y: (top + floor - h) / 2, w, h, size, gap, rows, cols };
  }

  function tilePoint(index, area = board) {
    const step = area.size + area.gap;
    return {
      x: area.x + index % area.cols * step,
      y: area.y + Math.floor(index / area.cols) * step,
    };
  }

  function drawBoard(state, focused) {
    board = geometry(state.level);
    const { x, y, w, h, size, rows, cols } = board;
    const level = LEVELS[state.level];
    const paused = state.phase === 'paused';
    ctx.save();
    const bump = reducedMotion.matches ? 0 : shake;
    ctx.translate(Math.sin(shake * 5) * bump, Math.cos(shake * 4) * bump * 0.45);
    ctx.shadowColor = '#102b25aa';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 9;
    frame(ctx, x - 12, y - 12, w + 24, h + 26, 19,
      shade(ctx, y, y + h, ink.frame, ink.deep), '#fbe3a665');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    frame(ctx, x - 6, y - 6, w + 12, h + 14, 12, ink.shadow);
    for (let i = 0; i < rows * cols; i++) {
      const p = tilePoint(i);
      const odd = i === state.answer;
      const solved = (state.reveal > 0 || state.phase === 'victory') && odd;
      const missed = state.pressed === i && state.cooldown > 0 && !odd;
      const exposed = state.phase === 'gameover' && odd;
      const kind = paused ? 'normal' : solved ? 'hit' : missed ? 'miss' : exposed ? 'gold' : 'normal';
      tile(p.x, p.y, size, paused ? '' : odd ? level.odd : level.common, kind);
      if (i === focused && state.phase === 'playing' && size > 3) {
        ctx.beginPath();
        ctx.roundRect(p.x + 1.5, p.y + 1.5, size - 3, size - 3, Math.min(size * 0.16, 10));
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = ink.canopy;
        ctx.stroke();
        ctx.lineWidth = 1;
      }
    }
    ctx.restore();
  }

  function hitTest(clientX, clientY, level) {
    const rect = canvas.getBoundingClientRect();
    const area = geometry(level);
    const step = area.size + area.gap;
    const localX = clientX - rect.left - area.x;
    const localY = clientY - rect.top - area.y;
    const col = Math.floor(localX / step);
    const row = Math.floor(localY / step);
    if (col < 0 || row < 0 || col >= area.cols || row >= area.rows
      || localX % step > area.size || localY % step > area.size) return -1;
    return row * area.cols + col;
  }

  function impact(index, kind, state, penalty) {
    const area = geometry(state.level);
    const point = tilePoint(index, area);
    const x = point.x + area.size / 2;
    const y = point.y + area.size / 2;
    const hit = kind === 'hit';
    const color = hit ? ink.hit : ink.miss;
    shake = hit ? 2 : 5;
    popup = {
      x: Math.max(78, Math.min(width - 78, x)), y: Math.max(166, y - area.size * 0.52),
      label: hit ? `+${state.earned}${state.streak > 1 ? `  ·  ×${state.streak}` : ''}` : `−${penalty}s`,
      color, age: 0,
    };
    if (reducedMotion.matches) return;
    for (let i = 0; i < (hit ? 24 : 10); i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 35 + Math.random() * 165;
      const life = 0.26 + Math.random() * 0.38;
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 25,
        life, age: 0, size: 2 + Math.random() * 3, color: i % 3 ? color : ink.gold });
    }
  }

  function effects(dt) {
    particles = particles.filter((p) => p.age < p.life);
    for (const p of particles) {
      p.age += dt;
      p.vy += dt * 210;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
      ctx.fillStyle = p.color;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.age * 5);
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    if (popup) {
      popup.age += dt;
      const { age, x, y, label, color } = popup;
      const rise = reducedMotion.matches ? 0 : age * 42;
      ctx.globalAlpha = Math.min(1, Math.max(0, (0.64 - age) * 14));
      ctx.font = '850 23px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = ink.shadow;
      ctx.lineJoin = 'round';
      ctx.strokeText(label, x, y - rise);
      ctx.fillStyle = color;
      ctx.fillText(label, x, y - rise);
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1;
      if (age >= 0.64) popup = null;
    }
  }

  function reset() {
    particles = [];
    popup = null;
    shake = 0;
  }

  function draw(dt, state, focused) {
    resize();
    if (!width || !height) return;
    clock += dt;
    shake = Math.max(0, shake - dt * 19);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    background();
    if (state.phase === 'title') titleArt();
    else drawBoard(state, focused);
    if (state.phase !== 'paused') effects(dt);
  }

  return { draw, hitTest, impact, reset };
}
