import { FIELD, RULES, RUNES, SIZE } from './config.js';
import { column, row } from './game.js';

const TAU = Math.PI * 2;
const { x: left, y: top, cell, width, height } = FIELD;
const span = SIZE * cell;
const petals = ['#ffedac', '#daffa2', '#fff3d5'];

function gradient(ctx, y0, y1, ...colors) {
  const fill = ctx.createLinearGradient(0, y0, 0, y1);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function halo(ctx, x, y, radius, color) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, color);
  fill.addColorStop(1, 'transparent');
  ctx.fillStyle = fill;
  ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}

function oval(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function round(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function sparkle(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + r * .16, y - r * .18, x + r * .72, y);
  ctx.quadraticCurveTo(x + r * .16, y + r * .18, x, y + r);
  ctx.quadraticCurveTo(x - r * .16, y + r * .18, x - r * .72, y);
  ctx.quadraticCurveTo(x - r * .16, y - r * .18, x, y - r);
  ctx.fill();
}

function leaf(ctx, x, y, length, breadth, angle, fill, vein) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(-breadth, -length * .62, 0, -length);
  ctx.quadraticCurveTo(breadth, -length * .62, 0, 0);
  ctx.fillStyle = fill;
  ctx.fill();
  if (vein) {
    ctx.lineWidth = Math.max(1, breadth * .075);
    ctx.strokeStyle = vein;
    ctx.beginPath();
    ctx.moveTo(0, -length * .08);
    ctx.quadraticCurveTo(-breadth * .14, -length * .48, 0, -length * .82);
    ctx.stroke();
  }
  ctx.restore();
}

function symbol(ctx, type, x, y, s, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  switch (type) {
    case 0:
      leaf(ctx, -6, 10, 26, 14, .55, color, '#38694c');
      break;
    case 1:
      ctx.beginPath();
      ctx.moveTo(0, -13);
      ctx.bezierCurveTo(4, -7, 11, -2, 10, 5);
      ctx.bezierCurveTo(9, 15, -9, 15, -10, 5);
      ctx.bezierCurveTo(-11, -2, -4, -7, 0, -13);
      ctx.fill();
      oval(ctx, -3.5, 4, 2, 3.4, '#428caa', -.35);
      break;
    case 2:
      for (let i = 0; i < 5; i++) {
        const a = i * TAU / 5;
        oval(ctx, Math.sin(a) * 6, -Math.cos(a) * 6, 4.2, 6.1, color, a);
      }
      oval(ctx, 0, 0, 2.8, 2.8, '#a64e74');
      break;
    case 3:
      sparkle(ctx, 0, 0, 15, color);
      oval(ctx, 9, -9, 1.6, 1.6, color);
      oval(ctx, -9, 9, 1.6, 1.6, color);
      break;
    case 4:
      ctx.beginPath();
      ctx.moveTo(4, -12);
      ctx.bezierCurveTo(-14, -14, -17, 10, -1, 12);
      ctx.quadraticCurveTo(7, 13, 11, 6);
      ctx.quadraticCurveTo(-5, 10, 4, -12);
      ctx.fill();
      sparkle(ctx, 8, -5, 4, color);
      break;
    default:
      leaf(ctx, 0, 10, 21, 12, -.5, color);
      leaf(ctx, 0, 10, 18, 9, .6, color);
  }
  ctx.restore();
}

export function goalIcon(type) {
  const icon = document.createElement('canvas');
  icon.width = icon.height = 40;
  icon.className = 'goal-icon';
  icon.setAttribute('aria-hidden', 'true');
  const ctx = icon.getContext('2d');
  round(ctx, 2, 2, 36, 36, 10, RUNES[type]?.shade ?? '#405834');
  symbol(ctx, Number(type), 20, 20, 1.14, RUNES[type]?.light ?? '#cbdf83');
  return icon;
}

function runeSprite(type) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 112;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const color = RUNES[type];
  ctx.shadowColor = '#07150e';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 4;
  round(ctx, 5, 5, 46, 46, 13, color.ink);
  ctx.shadowBlur = ctx.shadowOffsetY = 0;
  round(ctx, 5.5, 4, 45, 44, 12, gradient(ctx, 4, 48, color.light, color.shade), color.light + '80');
  round(ctx, 8, 7, 40, 38, 10, gradient(ctx, 7, 45, color.mid, color.shade));
  halo(ctx, 23, 12, 21, color.light + '90');
  ctx.strokeStyle = '#fffce875';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(13, 15);
  ctx.quadraticCurveTo(15, 10, 26, 10);
  ctx.stroke();
  oval(ctx, 28, 36, 11, 2, color.light + '26');
  symbol(ctx, type, 28, 28, 1, color.ink);
  symbol(ctx, type, 28, 26, .96, color.light);
  return canvas;
}

function spirit(ctx, x, y, scale, time, excited) {
  ctx.save();
  ctx.translate(x, y + Math.sin(time * 2) * 5);
  ctx.scale(scale, scale);
  halo(ctx, 0, -2, 121, '#ebff9394');
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = '#ffe8a58a';
  for (const radius of [100, 106]) {
    ctx.beginPath();
    ctx.arc(0, -3, radius, time * .18, time * .18 + TAU * .86);
    ctx.stroke();
  }
  oval(ctx, 0, 85, 59, 10, '#132b1860');
  oval(ctx, 0, 35, 54, 45, gradient(ctx, 0, 83, '#f8ffd9', '#acd18d', '#457847'));
  oval(ctx, -32, 72, 22, 10, '#b2d68c', -.25);
  oval(ctx, 32, 72, 22, 10, '#b2d68c', .25);

  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    ctx.strokeStyle = '#79613a';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(34, -30);
    ctx.quadraticCurveTo(56, -56, 58, -95);
    ctx.moveTo(49, -58);
    ctx.quadraticCurveTo(67, -67, 76, -77);
    ctx.stroke();
    leaf(ctx, 56, -81, 29, 16, .33, gradient(ctx, -29, 0, '#d8f798', '#6aaa57'), '#e4f4a0');
    leaf(ctx, 62, -66, 29, 14, 1.07, gradient(ctx, -29, 0, '#e7fbaa', '#7cb758'), '#e4f4a0');
    oval(ctx, 58, -20, 24, 13, '#518953', -.28);
    oval(ctx, 58, -21, 18, 8, '#c5d98c', -.28);
    oval(ctx, 49, 52, 12, 19, gradient(ctx, 32, 71, '#d4eaa1', '#70a16a'), -.33);
    ctx.restore();
  }

  ctx.beginPath();
  ctx.moveTo(-61, 2);
  ctx.bezierCurveTo(-62, -45, -39, -62, 0, -59);
  ctx.bezierCurveTo(39, -62, 62, -45, 61, 2);
  ctx.bezierCurveTo(59, 48, -59, 48, -61, 2);
  ctx.fillStyle = gradient(ctx, -62, 55, '#f7ffdb', '#d8ebad', '#81b478');
  ctx.fill();
  oval(ctx, 0, 9, 42, 23, '#eef5c69c');
  leaf(ctx, -10, -46, 56, 19, -.63, gradient(ctx, -56, 0, '#e2f193', '#589c56'), '#e8f0a2');
  leaf(ctx, -9, -44, 52, 23, .55, gradient(ctx, -52, 0, '#f1f9b3', '#75ad5e'), '#e4f1a0');
  leaf(ctx, -12, -43, 27, 13, 1.68, '#a4cb77', '#e8f0a2');
  oval(ctx, -10, -46, 4, 4, '#fff0aa');
  for (const side of [-1, 1]) {
    const eye = side * 23;
    const blink = time % 4.9 < .14;
    oval(ctx, eye, 0, 8, blink ? 1.8 : 11, '#20392d');
    oval(ctx, eye - 2, blink ? 0 : -4, 2.7, blink ? .6 : 3.2, '#fffde7');
    oval(ctx, side * 36, 11, 8, 4.3, '#eca993a3');
  }
  ctx.strokeStyle = '#395838';
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-5, 12);
  ctx.quadraticCurveTo(0, excited ? 26 : 20, 5, 12);
  ctx.stroke();
  sparkle(ctx, 0, 52, 7, '#ffebb0');
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.runes = RUNES.map((_, index) => runeSprite(index));
    this.image = new Image();
    this.image.onload = () => this.paintBackdrop();
    this.image.src = './assets/bg.jpg';
    this.time = .4;
    this.particles = [];
    this.popups = [];
    this.shake = this.flash = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
  }

  resize() {
    const { width: w, height: h } = this.canvas.getBoundingClientRect();
    const density = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(w * density));
    this.canvas.height = Math.max(1, Math.round(h * density));
    this.scale = this.canvas.width / width;
    this.offset = (this.canvas.height / this.scale - height) / 2;
    this.paintBackdrop();
  }

  paintBackdrop() {
    const w = this.canvas.width;
    const h = this.canvas.height;
    this.backdrop.width = w;
    this.backdrop.height = h;
    const ctx = this.backdrop.getContext('2d');
    ctx.fillStyle = gradient(ctx, 0, h, '#102f25', '#426649', '#1b382b');
    ctx.fillRect(0, 0, w, h);
    if (this.image.naturalWidth) {
      const fit = Math.max(w / this.image.naturalWidth, h / this.image.naturalHeight);
      const iw = this.image.naturalWidth * fit;
      const ih = this.image.naturalHeight * fit;
      ctx.drawImage(this.image, (w - iw) / 2, (h - ih) / 2, iw, ih);
    } else {
      halo(ctx, w * .62, h * .29, w * .6, '#c9de8980');
      for (let i = 0; i < 14; i++) halo(ctx, w * ((i * .381) % 1), h * ((i * .173) % 1), w * .14, '#d5ed9b2c');
    }
    ctx.fillStyle = gradient(ctx, 0, h, '#0e261eb5', '#16372239', '#101e17ed');
    ctx.fillRect(0, 0, w, h);
    const rim = ctx.createRadialGradient(w * .5, h * .42, w * .08, w * .5, h * .43, h * .66);
    rim.addColorStop(0, 'transparent');
    rim.addColorStop(1, '#081b16cf');
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, w, h);
  }

  hit(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = width / rect.width;
    const x = Math.floor(((clientX - rect.left) * ratio - left) / cell);
    const y = Math.floor(((clientY - rect.top) * ratio - this.offset - top) / cell);
    return x >= 0 && x < SIZE && y >= 0 && y < SIZE ? y * SIZE + x : -1;
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.shake = this.flash = 0;
  }

  event(event) {
    const x = left + (column(event.index) + .5) * cell;
    const y = top + (row(event.index) + .5) * cell;
    if (event.kind === 'miss' || event.kind === 'revive') {
      this.popups.push({ x, y, life: 0, caption: event.kind === 'miss' ? 'Match 3 or more' : 'Forest stirred' });
      return;
    }
    if (event.kind !== 'cast') return;
    this.shake = this.reduced.matches ? 0 : Math.min(7, 2 + event.combo * 1.4);
    this.flash = .42;
    this.popups.push({ x, y, life: 0, points: event.points, caption: event.blooms ? 'BLOOM COMBO ×' + event.combo : event.grows ? 'BLOOM FORMED' : '' });
    for (const { cell: index, type } of event.particles) {
      const px = left + (column(index) + .5) * cell;
      const py = top + (row(index) + .5) * cell;
      const color = RUNES[type].light;
      for (let i = 0; i < (this.reduced.matches ? 3 : 9); i++) {
        const angle = Math.random() * TAU;
        const speed = 32 + Math.random() * 127;
        this.particles.push({ x: px, y: py, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 25, life: .26 + Math.random() * .49, age: 0, r: 1.6 + Math.random() * 4, color });
      }
    }
  }

  draw(game, dt, focus, showFocus, trace) {
    const ctx = this.ctx;
    const title = game.phase === 'title';
    const motion = this.reduced.matches ? 0 : dt;
    this.time += motion;
    this.shake = Math.max(0, this.shake - dt * 24);
    this.flash = Math.max(0, this.flash - dt);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0);
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, this.offset * this.scale);
    const t = this.time;

    for (let i = 0; i < 22; i++) {
      const x = (i * 89.36) % 370 + 10 + Math.sin(t * .48 + i) * 11;
      const y = ((i * 127.2 - t * (6 + i % 6)) % 740 + 740) % 740 - 20;
      ctx.globalAlpha = .26 + .4 * Math.sin(t + i) ** 2;
      if (i % 3 === 0) halo(ctx, x, y, 13, '#fdf7ad63');
      sparkle(ctx, x, y, i % 4 + 1.3, petals[i % petals.length]);
    }
    ctx.globalAlpha = 1;
    spirit(ctx, title ? 195 : 319, title ? 198 : 102, title ? 1.16 : .36, t, this.flash > 0);
    if (title) {
      for (const side of [-1, 1]) {
        for (let i = 0; i < 6; i++) {
          const x = 195 + side * (105 + i * 8);
          const y = 282 + i * 2 - i * i * 2.1;
          leaf(ctx, x, y, 23 + i * 3, 12, side * (i < 3 ? -.7 : .45), i % 2 ? '#8fbd6cae' : '#d4e295a8', '#dfecab84');
        }
      }
      sparkle(ctx, 195, 305, 7, '#ffeac1');
      return;
    }

    ctx.save();
    ctx.translate(Math.sin(t * 105) * this.shake, Math.cos(t * 130) * this.shake * .36);
    this.board(ctx, game, focus, showFocus, trace);
    this.effects(ctx, dt);
    ctx.restore();
  }

  board(ctx, game, focus, showFocus, trace) {
    round(ctx, left - 7, top - 7, span + 14, span + 14, 19, '#162c21f7', '#d6c185b0');
    round(ctx, left - 3, top - 3, span + 6, span + 6, 15, '#0c1e18', '#76926877');
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(left, top, span, span, 13);
    ctx.clip();
    for (let index = 0; index < game.board.length; index++) {
      const x = left + column(index) * cell;
      const y = top + row(index) * cell;
      round(ctx, x + 2, y + 2, cell - 4, cell - 4, 12, '#314737');
      if (game.moss.has(index)) {
        round(ctx, x + 1, y + 1, cell - 2, cell - 2, 12, '#526e3b', '#cbd582ab');
        for (let i = 0; i < 5; i++) {
          leaf(ctx, x + 8 + i * 10, y + 55, 10 + i % 3 * 2, 5, i % 2 ? .5 : -.4, '#b5d166');
        }
      }
    }
    const highlight = game.phase === 'playing' && focus >= 0 ? game.preview(focus).cleared : new Set();
    const travel = (1 - game.age / RULES.fallTime) ** 3;
    game.board.forEach((tile, index) => {
      const x = left + column(index) * cell;
      const y = top + row(index) * cell - (this.reduced.matches ? 0 : travel * cell * tile.from);
      ctx.drawImage(this.runes[tile.type], x, y, cell, cell);
      if (tile.bloom) {
        halo(ctx, x + 28, y + 28, 24, '#ffe785b8');
        sparkle(ctx, x + 28, y + 26, 18 + Math.sin(this.time * 5) * 2, '#fff9c9');
        sparkle(ctx, x + 42, y + 12, 5, '#fffbd9');
      }
      if (highlight.has(index)) {
        ctx.lineWidth = 2;
        round(ctx, x + 5, y + 4, 46, 46, 13, '#fff3ad29', '#ffeeb9');
        ctx.lineWidth = 1;
      }
    });
    if (trace.length > 1) {
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#fff1b8ad';
      ctx.beginPath();
      trace.forEach((index, i) => {
        const x = left + (column(index) + .5) * cell;
        const y = top + (row(index) + .5) * cell;
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.stroke();
    }
    if (showFocus && focus >= 0) {
      ctx.setLineDash([3, 3]);
      round(ctx, left + column(focus) * cell + 2, top + row(focus) * cell + 2, 52, 52, 12, 'transparent', '#fff3ba');
      ctx.setLineDash([]);
    }
    ctx.restore();
    for (const x of [left - 4, left + span + 4]) {
      for (const y of [top - 4, top + span + 4]) sparkle(ctx, x, y, 5, '#efda9c');
    }
  }

  effects(ctx, dt) {
    this.particles = this.particles.filter(p => p.age < p.life);
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 160;
      const fraction = Math.max(0, 1 - p.age / p.life);
      ctx.globalAlpha = fraction;
      sparkle(ctx, p.x, p.y, p.r * (.3 + fraction), p.color);
    }
    this.popups = this.popups.filter(p => p.life < 1.03);
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#18291e';
    ctx.lineWidth = 4;
    for (const popup of this.popups) {
      popup.life += dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, (1.04 - popup.life) * 4));
      const x = Math.max(79, Math.min(311, popup.x));
      const y = Math.max(top + (popup.caption ? 72 : 49), popup.y - 21) -
        (this.reduced.matches ? 0 : popup.life * 32);
      ctx.fillStyle = '#fff0a9';
      if (popup.points) {
        ctx.font = '800 25px system-ui';
        ctx.strokeText('+' + popup.points, x, y);
        ctx.fillText('+' + popup.points, x, y);
      }
      ctx.font = '800 12px system-ui';
      ctx.strokeText(popup.caption, x, y - (popup.points ? 27 : 0));
      ctx.fillText(popup.caption, x, y - (popup.points ? 27 : 0));
    }
    ctx.globalAlpha = 1;
  }
}
