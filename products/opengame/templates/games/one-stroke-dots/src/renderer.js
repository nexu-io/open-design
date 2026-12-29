import { COLORS, RULES } from './config.js';

const DEMO_CELLS = [[0, 2], [1, 2], [1, 1], [2, 1], [3, 1], [3, 0], [4, 0], [2, 0], [2, 2], [3, 2]];
const MOTES = Array.from({ length: 34 }, (_, i) => ({
  x: (i * 0.618034) % 1, y: (i * 0.437013) % 1, size: 0.45 + i % 4 * 0.34,
}));
const TAU = Math.PI * 2;

export function createRenderer(canvas, hero, field) {
  const g = canvas.getContext('2d', { alpha: false });
  const bg = new Image();
  bg.src = './assets/bg.jpg';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [];
  const popups = [];
  let shake = 0;
  let width = 1;
  let height = 1;
  let ratio = 1;
  let clock = 0;
  let geometry;

  function fit() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
  }

  function box(node) {
    const bounds = node.getBoundingClientRect();
    const origin = canvas.getBoundingClientRect();
    return { x: bounds.left - origin.left, y: bounds.top - origin.top, w: bounds.width, h: bounds.height };
  }

  function layout(state) {
    if (state.phase === 'ready') {
      geometry = undefined;
      return;
    }
    const { x, y, w, h } = box(field);
    const { cols, rows, cells } = state.stage;
    const pitch = Math.max(1, Math.floor(Math.min((w - 34) / cols, (h - 36) / rows, 79)));
    const left = x + (w - cols * pitch) / 2;
    const top = y + (h - rows * pitch) / 2;
    geometry = {
      pitch, left, top, w: cols * pitch, h: rows * pitch,
      points: cells.map(cell => ({ x: left + (cell.x + .5) * pitch, y: top + (cell.y + .5) * pitch })),
    };
  }

  function hit(stage, x, y) {
    if (!geometry) return undefined;
    const { pitch, left, top } = geometry;
    const col = Math.floor((x - left) / pitch);
    const row = Math.floor((y - top) / pitch);
    const index = stage.indexAt(col, row);
    if (index === undefined) return undefined;
    const point = geometry.points[index];
    return Math.max(Math.abs(x - point.x), Math.abs(y - point.y)) <= pitch * RULES.hitRadius ? index : undefined;
  }

  function rounded(x, y, w, h, r) {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
  }

  function orb(x, y, radius, color) {
    g.beginPath();
    g.arc(x, y, radius, 0, TAU);
    g.fillStyle = color;
    g.fill();
  }

  function background() {
    const sky = g.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#151d3c');
    sky.addColorStop(.58, '#69495f');
    sky.addColorStop(1, '#2b2037');
    g.fillStyle = sky;
    g.fillRect(0, 0, width, height);
    if (bg.naturalWidth) {
      const scale = Math.max(width / bg.naturalWidth, height / bg.naturalHeight);
      const w = bg.naturalWidth * scale;
      const h = bg.naturalHeight * scale;
      g.drawImage(bg, (width - w) / 2, (height - h) / 2, w, h);
    }
    const veil = g.createLinearGradient(0, 0, 0, height);
    veil.addColorStop(0, '#1219345c');
    veil.addColorStop(.48, '#251d3c90');
    veil.addColorStop(.76, '#291d38ba');
    veil.addColorStop(1, '#141526f4');
    g.fillStyle = veil;
    g.fillRect(0, 0, width, height);
    const vignette = g.createRadialGradient(width / 2, height * .48, 50, width / 2, height * .48, Math.max(width, height) * .76);
    vignette.addColorStop(0, '#11152900');
    vignette.addColorStop(1, '#111529a0');
    g.fillStyle = vignette;
    g.fillRect(0, 0, width, height);
    for (const [i, mote] of MOTES.entries()) {
      const drift = reducedMotion.matches ? 0 : clock;
      g.globalAlpha = .22 + .16 * Math.sin(drift * 1.35 + i);
      orb(mote.x * width, ((mote.y - drift * .007 + 1) % 1 + 1) % 1 * height, mote.size, COLORS.core);
    }
    g.globalAlpha = 1;
  }

  function tile(point, pitch, lit, start, ghost = false) {
    const size = pitch * .86;
    const radius = Math.max(2, size * .17);
    const x = point.x - size / 2;
    const y = point.y - size / 2;
    const top = start ? '#ac6e5e' : lit ? '#7d5263' : COLORS.tileEdge;
    const bottom = start ? '#573d53' : lit ? COLORS.tileLit : COLORS.tile;
    const material = g.createLinearGradient(x, y, x + size / 3, y + size);
    material.addColorStop(0, top);
    material.addColorStop(1, bottom);

    g.save();
    g.globalAlpha = ghost ? .55 : 1;
    rounded(x, y + size * .09, size, size, radius);
    g.fillStyle = '#101529d9';
    g.fill();
    rounded(x, y, size, size, radius);
    g.fillStyle = material;
    g.fill();
    g.lineWidth = 1;
    g.strokeStyle = lit || start ? '#ffd6a37e' : '#cad2ed45';
    g.stroke();
    g.beginPath();
    g.moveTo(x + radius, y + 2);
    g.lineTo(x + size * .71, y + 2);
    g.strokeStyle = lit || start ? '#fff0d090' : '#d1ddf953';
    g.stroke();
    if (!lit) orb(point.x, point.y, Math.max(1.7, pitch * .044), COLORS.dot);
    g.restore();
  }

  function line(points, pitch, color = COLORS.line) {
    if (points.length < 2) return;
    g.save();
    g.beginPath();
    g.moveTo(points[0].x, points[0].y);
    for (const { x, y } of points.slice(1)) g.lineTo(x, y);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = color;
    g.shadowColor = color;
    g.shadowBlur = Math.min(25, pitch * .53);
    g.globalAlpha = .67;
    g.lineWidth = pitch * .31;
    g.stroke();
    g.globalAlpha = 1;
    g.shadowBlur = 0;
    g.lineWidth = pitch * .17;
    g.stroke();
    g.lineWidth = Math.max(2, pitch * .056);
    g.strokeStyle = COLORS.core;
    g.stroke();
    g.restore();
  }

  function startLight({ x, y }, pitch, active) {
    const pulse = active && !reducedMotion.matches ? .5 + Math.sin(clock * 4.6) * .5 : .6;
    g.save();
    g.lineWidth = 1.15;
    g.strokeStyle = COLORS.line;
    g.globalAlpha = .6 + pulse * .3;
    g.beginPath();
    g.arc(x, y, pitch * (.19 + pulse * .034), 0, TAU);
    g.stroke();
    g.shadowColor = COLORS.glow;
    g.shadowBlur = pitch * .22;
    orb(x, y, pitch * .105, COLORS.core);
    g.restore();
  }

  function titleArt() {
    const { x, y, w, h } = box(hero);
    const pitch = Math.min(43, w / 7, h / 4.4);
    const float = reducedMotion.matches ? 0 : Math.sin(clock * 1.8) * 5;
    g.save();
    g.translate(x + w / 2, y + h / 2 + float);
    g.rotate(-.13);
    const glow = g.createRadialGradient(8, 0, 0, 8, 0, pitch * 3.2);
    glow.addColorStop(0, '#ffb1764f');
    glow.addColorStop(1, '#ffb17600');
    g.fillStyle = glow;
    g.fillRect(-pitch * 3.4, -pitch * 3.4, pitch * 7, pitch * 7);
    g.strokeStyle = '#ffe0bd50';
    g.lineWidth = 1;
    for (const scale of [1, 1.12]) {
      g.beginPath();
      g.ellipse(0, 0, pitch * 3.13 * scale, pitch * 1.54 * scale, -.18, 0, TAU);
      g.stroke();
    }
    const points = DEMO_CELLS.map(([col, row]) => ({ x: (col - 2) * pitch, y: (row - 1) * pitch }));
    points.forEach((point, i) => tile(point, pitch, i < 7, i === 0, i >= 7));
    line(points.slice(0, 7), pitch);
    startLight(points[0], pitch, true);
    orb(points[6].x, points[6].y, pitch * .12, COLORS.core);
    orb(pitch * 2.85, pitch * .58, 2.2, COLORS.core);
    orb(-pitch * 2.55, -pitch * .85, 1.7, COLORS.core);
    g.restore();
  }

  function board(state, cursor) {
    if (!geometry) return;
    const { pitch, left, top, w, h, points } = geometry;
    const margin = 11;
    g.save();
    if (shake > 0 && !reducedMotion.matches) g.translate(Math.sin(clock * 97) * shake * 12, Math.cos(clock * 72) * shake * 7);
    rounded(left - margin, top - margin, w + margin * 2, h + margin * 2, 18);
    const panel = g.createLinearGradient(left, top, left + w, top + h);
    panel.addColorStop(0, '#262b48e8');
    panel.addColorStop(1, '#12182ced');
    g.fillStyle = panel;
    g.shadowColor = '#101025a8';
    g.shadowBlur = 24;
    g.shadowOffsetY = 10;
    g.fill();
    g.shadowBlur = g.shadowOffsetY = 0;
    g.strokeStyle = '#f4d7faa0';
    g.globalAlpha = .28;
    g.stroke();
    g.globalAlpha = 1;

    for (let row = 0; row < state.stage.rows; row++) {
      for (let col = 0; col < state.stage.cols; col++) {
        if (state.stage.indexAt(col, row) === undefined) {
          orb(left + (col + .5) * pitch, top + (row + .5) * pitch, 1.3, '#d1d5ed46');
        }
      }
    }
    points.forEach((point, i) => tile(point, pitch, state.visited.has(i), i === 0));
    const stroke = state.path.map(i => points[i]);
    line(stroke, pitch, state.phase === 'loss' ? COLORS.danger : COLORS.line);
    if (state.drawing && cursor && stroke.length) {
      const tip = stroke.at(-1);
      const dx = cursor.x - tip.x;
      const dy = cursor.y - tip.y;
      const scale = Math.min(1, pitch * .41 / (Math.hypot(dx, dy) || 1));
      g.globalAlpha = .78;
      line([tip, { x: tip.x + dx * scale, y: tip.y + dy * scale }], pitch * .72);
      g.globalAlpha = 1;
    }
    startLight(points[0], pitch, !state.path.length);
    if (stroke.length > 1) {
      const tip = stroke.at(-1);
      startLight(tip, pitch * .84, state.drawing);
    }
    g.restore();
  }

  function effect(kind, { cell, combo, score }) {
    const point = geometry?.points[cell];
    if (!point) return;
    if (kind === 'loss') shake = .32;
    if (kind === 'win') shake = .15;
    if (reducedMotion.matches) return;
    const count = kind === 'win' ? 56 : kind === 'loss' ? 16 : combo % 5 === 0 ? 12 : 5;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = (24 + Math.random() * 72) * (kind === 'win' ? 2.25 : 1);
      const life = .32 + Math.random() * .43;
      particles.push({
        ...point, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life, duration: life, size: 1.4 + Math.random() * 2.3,
        color: kind === 'loss' ? COLORS.danger : i % 3 ? COLORS.glow : COLORS.core,
      });
    }
    if (kind === 'trace' && combo > 0 && (combo % 5 === 0 || combo === 1)) {
      popups.push({ ...point, life: .9, text: combo === 1 ? `+${score}` : `${combo} chain  +${score}` });
    }
  }

  function effects(dt) {
    shake = Math.max(0, shake - dt);
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 100 * dt;
      g.globalAlpha = p.life / p.duration;
      orb(p.x, p.y, p.size * (.6 + g.globalAlpha * .4), p.color);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) { popups.splice(i, 1); continue; }
      p.y -= 25 * dt;
      g.globalAlpha = Math.min(1, p.life * 3);
      g.font = '700 12px system-ui';
      g.textAlign = 'center';
      g.fillStyle = COLORS.core;
      g.shadowColor = COLORS.ink;
      g.shadowBlur = 6;
      g.fillText(p.text, p.x, p.y - 11);
      g.shadowBlur = 0;
    }
    g.globalAlpha = 1;
  }

  function draw(state, cursor, dt) {
    clock = (clock + dt) % 10000;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    background();
    if (state.phase === 'ready') titleArt();
    else board(state, cursor);
    effects(dt);
  }

  function clearEffects() {
    particles.length = 0;
    popups.length = 0;
    shake = 0;
  }

  return { fit, layout, hit, draw, effect, clearEffects, get pitch() { return geometry?.pitch ?? 0; } };
}
