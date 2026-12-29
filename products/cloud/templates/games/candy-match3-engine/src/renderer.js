import { CANDIES, SIZE } from './config.js';

const WIDTH = 450;
const PAD = 21;
const CELL = (WIDTH - PAD * 2) / SIZE;
const TAU = Math.PI * 2;
const RANGE = 128;

function round(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function star(ctx, x, y, size, color, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * .18, y - size * .18, x + size * .73, y);
  ctx.quadraticCurveTo(x + size * .18, y + size * .18, x, y + size);
  ctx.quadraticCurveTo(x - size * .18, y + size * .18, x - size * .73, y);
  ctx.quadraticCurveTo(x - size * .18, y - size * .18, x, y - size);
  ctx.fill();
  ctx.restore();
}

function tilePath(ctx, shape) {
  ctx.beginPath();
  if (shape === 'heart') {
    ctx.moveTo(0, 32);
    ctx.bezierCurveTo(-12, 26, -37, 7, -37, -11);
    ctx.bezierCurveTo(-37, -32, -13, -40, 0, -25);
    ctx.bezierCurveTo(13, -40, 37, -32, 37, -11);
    ctx.bezierCurveTo(37, 7, 12, 26, 0, 32);
  } else if (shape === 'diamond') {
    ctx.moveTo(0, -39);
    ctx.quadraticCurveTo(8, -39, 35, -8);
    ctx.quadraticCurveTo(44, 0, 35, 8);
    ctx.quadraticCurveTo(8, 39, 0, 39);
    ctx.quadraticCurveTo(-8, 39, -35, 8);
    ctx.quadraticCurveTo(-44, 0, -35, -8);
    ctx.quadraticCurveTo(-8, -39, 0, -39);
  } else if (shape === 'flower') {
    for (let i = 0; i <= 120; i++) {
      const a = i / 120 * TAU - Math.PI / 2;
      const r = 31 + 6 * Math.cos((a + Math.PI / 2) * 6);
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
  } else if (shape === 'drop') {
    ctx.moveTo(0, -37);
    ctx.bezierCurveTo(12, -36, 34, -9, 34, 9);
    ctx.bezierCurveTo(34, 44, -34, 44, -34, 9);
    ctx.bezierCurveTo(-34, -9, -12, -36, 0, -37);
  } else if (shape === 'bean') {
    ctx.moveTo(-34, 12);
    ctx.bezierCurveTo(-43, -12, -25, -34, 0, -23);
    ctx.bezierCurveTo(16, -16, 9, -32, 28, -25);
    ctx.bezierCurveTo(47, -18, 37, 17, 14, 28);
    ctx.bezierCurveTo(-6, 38, -28, 29, -34, 12);
  } else {
    ctx.roundRect(-35, -33, 70, 66, 19);
  }
  ctx.closePath();
}

function candySprite(candy, stripe) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = RANGE;
  const c = canvas.getContext('2d');
  const { shape, ink, dark, face, light } = candy;
  c.translate(64, 60);
  c.save();
  c.translate(0, 7);
  tilePath(c, shape);
  c.fillStyle = ink;
  c.shadowColor = '#130720c7';
  c.shadowBlur = 11;
  c.shadowOffsetY = 5;
  c.fill();
  c.restore();
  tilePath(c, shape);
  const faceLight = c.createLinearGradient(-16, -38, 12, 37);
  faceLight.addColorStop(0, light);
  faceLight.addColorStop(.32, face);
  faceLight.addColorStop(.7, dark);
  faceLight.addColorStop(1, face);
  c.fillStyle = faceLight;
  c.fill();
  c.strokeStyle = ink;
  c.lineWidth = 2.4;
  c.stroke();
  c.save();
  c.clip();
  const gloss = c.createLinearGradient(0, -34, 0, 18);
  gloss.addColorStop(0, '#fff9');
  gloss.addColorStop(1, '#fff0');
  c.fillStyle = gloss;
  c.beginPath();
  c.ellipse(-5, -17, 34, 19, -.24, 0, TAU);
  c.fill();
  if (shape === 'diamond') {
    c.fillStyle = '#fff2';
    c.beginPath();
    c.moveTo(0, -37); c.lineTo(15, 3); c.lineTo(0, 37); c.lineTo(-15, 3);
    c.fill();
  }
  if (stripe) {
    if (stripe === 'col') c.rotate(Math.PI / 2);
    c.fillStyle = '#fff4e2bd';
    for (const y of [-12, -3, 6]) c.fillRect(-42, y, 84, 3.4);
  }
  c.restore();
  c.save();
  c.rotate(-.38);
  c.fillStyle = '#ffffffe0';
  c.beginPath();
  c.ellipse(-13, shape === 'drop' ? -11 : -16, 8, 3.2, 0, 0, TAU);
  c.fill();
  c.restore();
  return canvas;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.backdrops = new Map();
    this.background.addEventListener('load', () => this.backdrops.clear());
    this.background.src = './assets/bg.jpg';
    this.sprites = CANDIES.map(candy => [candySprite(candy), candySprite(candy, 'row'), candySprite(candy, 'col')]);
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.reset();
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpi = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(width * dpi);
    this.canvas.height = Math.round(height * dpi);
    this.backdrops.clear();
    this.height = WIDTH * height / width;
    this.top = Math.round(this.height * .505 - CELL * SIZE / 2);
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.beams = [];
    this.shake = 0;
  }

  point(i) {
    return [PAD + (i % SIZE + .5) * CELL, this.top + (Math.floor(i / SIZE) + .5) * CELL];
  }

  cellAt(clientX, clientY) {
    const box = this.canvas.getBoundingClientRect();
    const x = Math.floor(((clientX - box.left) * WIDTH / box.width - PAD) / CELL);
    const y = Math.floor(((clientY - box.top) * this.height / box.height - this.top) / CELL);
    return x >= 0 && x < SIZE && y >= 0 && y < SIZE ? y * SIZE + x : -1;
  }

  effect(event) {
    if (event.type === 'stripe') {
      this.beams.push({ ...event, life: .34 });
    } else if (event.type === 'reject') {
      this.shake = .14;
    } else if (event.type === 'match') {
      const cells = event.cells.map(({ i }) => this.point(i));
      for (const { i, kind } of event.cells) {
        const [x, y] = this.point(i);
        const count = this.reduced.matches ? 3 : 9;
        for (let n = 0; n < count; n++) {
          const angle = n / count * TAU + Math.random() * .5;
          const speed = 38 + Math.random() * 124;
          this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40, size: 2 + Math.random() * 5, life: .3 + Math.random() * .35, color: n % 3 ? CANDIES[kind].light : '#fff6d8' });
        }
      }
      const x = cells.length ? cells.reduce((sum, p) => sum + p[0], 0) / cells.length : WIDTH / 2;
      const y = cells.length ? cells.reduce((sum, p) => sum + p[1], 0) / cells.length : this.top + 60;
      const headline = event.combo > 1 ? `${event.combo}× COMBO` : event.created ? 'STRIPE CANDY' : '';
      this.popups.push({ x: Math.max(76, Math.min(WIDTH - 76, x)), y, life: .83, headline, points: event.points });
      if (event.combo > 1 || event.created) this.shake = .22;
    }
  }

  draw(game, dt, cursor) {
    if (game.phase !== 'paused') this.time += dt;
    const c = this.ctx;
    c.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / this.height, 0, 0);
    this.backdrop(game.phase === 'title');
    if (game.phase === 'title') {
      this.hero();
      return;
    }
    c.save();
    if (this.shake > 0 && !this.reduced.matches) {
      c.translate(Math.sin(this.time * 99) * this.shake * 17, Math.cos(this.time * 79) * this.shake * 8);
    }
    this.board(game, cursor);
    this.effects(game.phase === 'paused' ? 0 : dt);
    c.restore();
  }

  backdrop(title) {
    const c = this.ctx, h = this.height;
    if (!this.backdrops.has(title)) {
      const layer = document.createElement('canvas');
      layer.width = this.canvas.width;
      layer.height = this.canvas.height;
      const paint = layer.getContext('2d');
      paint.scale(layer.width / WIDTH, layer.height / h);
      this.paintBackdrop(paint, title);
      this.backdrops.set(title, layer);
    }
    c.drawImage(this.backdrops.get(title), 0, 0, WIDTH, h);
    for (let i = 0; i < (title ? 31 : 17); i++) {
      const x = (53 + i * 163) % 429 + 10;
      const y = 74 + ((i * .389 + .137) % 1) * (h - 121);
      const blink = this.reduced.matches ? .55 : .48 + Math.sin(this.time * 1.5 + i) * .24;
      star(c, x, y, i % 3 ? 2.3 : 5.2, '#ffdef0', blink);
    }
  }

  paintBackdrop(c, title) {
    const h = this.height;
    const base = c.createLinearGradient(0, 0, 0, h);
    base.addColorStop(0, '#7d508e');
    base.addColorStop(.45, '#ab75a1');
    base.addColorStop(1, '#342049');
    c.fillStyle = base;
    c.fillRect(0, 0, WIDTH, h);
    const bg = this.background;
    if (bg.complete && bg.naturalWidth) {
      const scale = Math.max(WIDTH / bg.naturalWidth, h / bg.naturalHeight);
      const w = bg.naturalWidth * scale, height = bg.naturalHeight * scale;
      c.globalAlpha = .52;
      c.drawImage(bg, (WIDTH - w) / 2, (h - height) / 2, w, height);
      c.globalAlpha = 1;
    }
    const tint = c.createLinearGradient(0, 0, 0, h);
    tint.addColorStop(0, '#3c1e51bb');
    tint.addColorStop(.31, title ? '#a5529c2b' : '#422150a1');
    tint.addColorStop(.61, '#4f235ec2');
    tint.addColorStop(1, '#241333f5');
    c.fillStyle = tint;
    c.fillRect(0, 0, WIDTH, h);

    c.save();
    c.translate(WIDTH / 2, h / 2);
    c.scale(1, h / WIDTH);
    const glow = c.createRadialGradient(0, 0, WIDTH * .27, 0, 0, WIDTH * .68);
    glow.addColorStop(0, '#260d3700');
    glow.addColorStop(1, '#210d39a8');
    c.fillStyle = glow;
    c.fillRect(-WIDTH / 2, -WIDTH / 2, WIDTH, WIDTH);
    c.restore();

    c.strokeStyle = '#ffe1f031';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(22, 58); c.lineTo(428, 58);
    c.moveTo(22, h - 23); c.lineTo(109, h - 23);
    c.moveTo(341, h - 23); c.lineTo(428, h - 23);
    c.stroke();

  }

  candy(kind, x, y, dimension, angle = 0, stripe = null) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    const sprite = this.sprites[kind][stripe === 'row' ? 1 : stripe === 'col' ? 2 : 0];
    c.drawImage(sprite, -dimension / 2, -dimension / 2, dimension, dimension);
    c.restore();
  }

  hero() {
    const c = this.ctx, x = WIDTH / 2, y = this.height * .244;
    const t = this.reduced.matches ? 0 : this.time;
    c.save();
    c.translate(x, y);
    const halo = c.createRadialGradient(0, 0, 20, 0, 0, 157);
    halo.addColorStop(0, '#ffedc5db');
    halo.addColorStop(.55, '#ffa9d96d');
    halo.addColorStop(1, '#ffabd900');
    c.fillStyle = halo;
    c.fillRect(-158, -158, 316, 316);

    c.save();
    c.rotate(-.18);
    round(c, -96, -92, 192, 184, 39);
    c.fillStyle = '#b77dc67a';
    c.strokeStyle = '#fff2d879';
    c.lineWidth = 1.3;
    c.fill(); c.stroke(); c.clip();
    for (let j = 0; j < 6; j++) {
      for (let i = 0; i < 6; i++) {
        c.fillStyle = (i + j) % 2 ? '#dc91c33d' : '#fff5e736';
        c.fillRect(-96 + i * 32, -92 + j * 32, 32, 32);
      }
    }
    c.restore();

    c.strokeStyle = '#fff0d88d';
    c.lineWidth = 1.5;
    c.beginPath();
    c.ellipse(0, 10, 155, 52, -.36, 0, TAU);
    c.stroke();
    c.beginPath();
    c.ellipse(0, 11, 139, 42, -.36, .19, 2.1);
    c.stroke();

    const bob = (offset, amplitude) => Math.sin(t * 2 + offset) * amplitude;
    this.candy(3, -98, -39 + bob(4, 7), 105, -.36);
    this.candy(2, 104, 14 + bob(2, 9), 123, .20);
    this.candy(1, 66, -54 + bob(0, 8), 112, .34);
    this.candy(0, -10, -7 + bob(1, 8), 220, -.14 + bob(1, .055));
    this.candy(4, -86, 62 + bob(3, 7), 99, .16);
    this.candy(5, 46, 69 + bob(5, 7), 77, -.27);

    star(c, -142, -63, 16, '#fff5d3');
    star(c, 139, -35, 13, '#fff2d8');
    star(c, 124, 67, 9, '#ffe8ff');
    star(c, -116, 76, 7, '#fff1e6');
    star(c, 24, -89, 8, '#fff8e9');
    c.restore();
  }

  board(game, cursor) {
    const c = this.ctx, edge = CELL * SIZE;
    const a = game.anim;
    const p = a ? Math.min(1, a.time / a.duration) : 0;
    const panel = c.createLinearGradient(0, this.top, 0, this.top + edge);
    panel.addColorStop(0, '#4c315d');
    panel.addColorStop(1, '#291a3d');
    c.save();
    c.shadowColor = '#230e34b0';
    c.shadowBlur = 23;
    c.shadowOffsetY = 9;
    c.fillStyle = panel;
    round(c, PAD - 8, this.top - 8, edge + 16, edge + 16, 24);
    c.fill();
    c.restore();
    c.lineWidth = 1.5;
    c.strokeStyle = '#f6c9f08c';
    c.stroke();
    round(c, PAD, this.top, edge, edge, 17);
    c.save();
    c.clip();

    for (let i = 0; i < game.board.length; i++) {
      if (!game.mask[i]) continue;
      const [x, y] = this.point(i);
      const layers = game.glaze[i];
      const light = (Math.floor(i / SIZE) + i % SIZE) % 2;
      round(c, x - CELL / 2 + 2, y - CELL / 2 + 2, CELL - 4, CELL - 4, 9);
      c.fillStyle = layers ? (layers === 2 ? '#dfa477' : '#98619b') : (light ? '#362549' : '#3b2b51');
      c.fill();
      if (layers) {
        c.lineWidth = layers === 2 ? 2 : 1;
        c.strokeStyle = layers === 2 ? '#ffe2a8' : '#ffb7e8';
        c.stroke();
        star(c, x + 17, y + 17, layers === 2 ? 6 : 4, '#fff1cf');
      }
      if (game.selected === i || cursor === i || game.hint?.includes(i)) {
        const active = game.selected === i;
        c.lineWidth = active ? 3 : 2;
        c.strokeStyle = active ? '#fff1a3' : game.hint?.includes(i) ? '#ffe4aa' : '#e8c7ff';
        c.globalAlpha = active || cursor === i || this.reduced.matches ? 1 : .65 + Math.sin(this.time * 6) * .28;
        c.stroke();
        c.globalAlpha = 1;
      }
    }
    for (const [i, tile] of game.board.entries()) {
      if (!tile) continue;
      let [x, y] = this.point(i);
      let scale = 1;
      if ((a?.type === 'swap' || a?.type === 'return') && (i === a.a || i === a.b)) {
        const [toX, toY] = this.point(i === a.a ? a.b : a.a);
        const ease = p * p * (3 - 2 * p);
        x += (toX - x) * ease;
        y += (toY - y) * ease;
        scale += Math.sin(p * Math.PI) * .1;
      }
      if (a?.type === 'clear' && a.removed.has(i)) {
        scale = Math.max(.02, 1 + Math.sin(p * Math.PI) * .4 - p * p * 1.18);
        c.globalAlpha = 1 - p * p;
      }
      if (a?.type === 'clear' && a.created.has(i)) scale += Math.sin(p * Math.PI) * .26;
      if (a?.type === 'fall' && a.origins.has(i)) {
        const start = this.top + (a.origins.get(i) + .5) * CELL;
        const fall = p < .75 ? (p / .75) ** 2 : 1 + Math.sin((p - .75) * Math.PI / .25) * .065;
        y = start + (y - start) * fall;
      }
      if (a?.type === 'shuffle') c.globalAlpha = .2 + p * .8;
      this.candy(tile.kind, x, y, CELL * 1.4 * scale, 0, a?.created?.get(i) ?? tile.stripe);
      c.globalAlpha = 1;
    }
    if (game.hint && !a) {
      const [x, y] = this.point(game.hint[0]);
      const [toX, toY] = this.point(game.hint[1]);
      this.hintArrow((x + toX) / 2, (y + toY) / 2, Math.atan2(toY - y, toX - x));
    }
    c.restore();
  }

  hintArrow(x, y, angle) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.beginPath();
    c.moveTo(-8, 0); c.lineTo(7, 0);
    c.moveTo(2, -5); c.lineTo(7, 0); c.lineTo(2, 5);
    c.lineCap = c.lineJoin = 'round';
    c.strokeStyle = '#442341'; c.lineWidth = 6; c.stroke();
    c.strokeStyle = '#fff4be'; c.lineWidth = 2.5; c.stroke();
    c.restore();
  }

  effects(dt) {
    const c = this.ctx;
    this.shake = Math.max(0, this.shake - dt);
    this.beams = this.beams.filter(beam => beam.life > 0);
    for (const beam of this.beams) {
      beam.life -= dt;
      const [x, y] = this.point(beam.i);
      c.globalAlpha = Math.max(0, beam.life / .34);
      c.fillStyle = CANDIES[beam.kind].light;
      if (beam.axis === 'row') c.fillRect(PAD, y - 3, CELL * SIZE, 6);
      else c.fillRect(x - 3, this.top, 6, CELL * SIZE);
    }
    c.globalAlpha = 1;
    this.particles = this.particles.filter(particle => particle.life > 0);
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 205 * dt;
      star(c, particle.x, particle.y, particle.size, particle.color, Math.min(1, Math.max(0, particle.life * 4)));
    }
    this.popups = this.popups.filter(popup => popup.life > 0);
    for (const popup of this.popups) {
      popup.life -= dt;
      const y = popup.y - 19 - (this.reduced.matches ? 0 : (.83 - popup.life) * 43);
      c.globalAlpha = Math.min(1, Math.max(0, popup.life * 4));
      c.textAlign = 'center';
      c.lineJoin = 'round';
      c.lineWidth = 6;
      c.strokeStyle = '#472151';
      if (popup.headline) {
        c.font = '900 23px system-ui';
        c.strokeText(popup.headline, popup.x, y - 23);
        c.fillStyle = '#ffe38c';
        c.fillText(popup.headline, popup.x, y - 23);
      }
      c.font = '900 21px system-ui';
      c.strokeText(`+${popup.points}`, popup.x, y);
      c.fillStyle = '#fff9ec';
      c.fillText(`+${popup.points}`, popup.x, y);
    }
    c.globalAlpha = 1;
  }
}
