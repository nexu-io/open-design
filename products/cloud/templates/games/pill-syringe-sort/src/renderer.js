import { PALETTE, RULES } from './config.js';
import { sealed, transferCount } from './game.js';

const PI2 = Math.PI * 2;
const mix = (a, b, ratio) => a + (b - a) * ratio;
const slotY = slot => 111 - slot * 24;

function box(ctx, x, y, w, h, r, paint, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (paint) {
    ctx.fillStyle = paint;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function gradient(ctx, x, y, x2, y2, stops) {
  const paint = ctx.createLinearGradient(x, y, x2, y2);
  for (const [offset, color] of stops) paint.addColorStop(offset, color);
  return paint;
}

function oval(ctx, x, y, rx, ry, paint) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, PI2);
  ctx.fillStyle = paint;
  ctx.fill();
}

function line(ctx, x, y, x2, y2, paint, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = paint;
  ctx.lineWidth = width;
  ctx.stroke();
}

function label(ctx, words, x, y, size = 10, color = '#51476e', weight = 750) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(words, x, y);
}

function sparkle(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + 1, y - 1, x + size * 0.75, y);
  ctx.quadraticCurveTo(x + 1, y + 1, x, y + size);
  ctx.quadraticCurveTo(x - 1, y + 1, x - size * 0.75, y);
  ctx.quadraticCurveTo(x - 1, y - 1, x, y - size);
  ctx.fillStyle = color;
  ctx.fill();
}

function capsule(ctx, x, y, color, angle = 0, size = 1) {
  const { light, mid, dark } = PALETTE[color];
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size);
  const gel = gradient(ctx, 0, -9, 0, 9, [[0, light], [.31, mid], [.69, mid], [1, dark]]);
  ctx.shadowColor = dark + '53';
  ctx.shadowBlur = 5 * size;
  ctx.shadowOffsetY = 2 * size;
  box(ctx, -17, -9, 34, 18, 9, gel, dark);
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  ctx.save();
  ctx.clip();
  const shell = gradient(ctx, -17, -7, 3, 11, [[0, '#ffffffdb'], [.55, light], [1, mid]]);
  ctx.fillStyle = shell;
  ctx.fillRect(-17, -9, 16, 18);
  line(ctx, -1, -8, -1, 8, dark + '75');
  box(ctx, -13, -7, 26, 3.1, 2, '#ffffff88');
  box(ctx, 3, 5.4, 8, 1.2, 1, light + '8c');
  ctx.restore();
  label(ctx, String.fromCharCode(65 + color), 6.8, .7, 6, '#201638ba', 900);
  ctx.restore();
}

function syringe(ctx, stack, selected = false, available = false) {
  const done = sealed(stack);
  const tint = done ? PALETTE[stack[0]].light : '#e1dcf4';
  const plastic = gradient(ctx, -29, 0, 29, 8, [[0, '#9180ba'], [.12, '#f3f1ff'], [.38, '#fff'], [.72, tint], [1, '#9988bf']]);
  const glass = gradient(ctx, -24, 0, 24, 0, [[0, '#a79ac8b5'], [.12, '#ffffffd9'], [.39, '#ffffff29'], [.74, '#e7def976'], [.93, '#ffffffb8'], [1, '#8274aaad']]);
  const well = gradient(ctx, 0, 8, 0, 135, [[0, '#ffffff51'], [.47, '#fefbff2e'], [1, '#6a4f9e36']]);

  if (selected || available) {
    ctx.save();
    ctx.shadowBlur = selected ? 19 : 8;
    ctx.shadowColor = selected ? '#9063f0b5' : '#f8fff7';
    box(ctx, -26, 3, 52, 130, 16, selected ? '#bb9bf664' : '#ffffff71');
    ctx.restore();
  }

  oval(ctx, 0, 149, 24, 5, '#58427922');
  box(ctx, -7, 132, 14, 13, 3, plastic, '#9888b8');
  box(ctx, -5, 143, 10, 4, 2, '#81739c', '#a99ac3');
  box(ctx, -26, 119, 52, 7, 3, plastic, '#a69ac1');
  box(ctx, -23, 8, 46, 130, 13, well, '#8a79ad');
  box(ctx, -19, 14, 38, 111, 10, '#fff9ff3e', '#fff8');
  stack.forEach((color, slot) => capsule(ctx, 0, slotY(slot), color));
  box(ctx, -23, 8, 46, 130, 13, glass, '#a291c2');
  box(ctx, -19.5, 20, 3, 99, 2, '#fff9');
  box(ctx, 17, 35, 1.4, 81, 1, '#fff9');
  for (let mark = 0; mark < 8; mark++) {
    const y = 31 + mark * 12;
    line(ctx, mark % 2 ? 14 : 11, y, 20, y, '#51416e66');
  }
  box(ctx, -29, 3, 58, 11, 5, plastic, '#9988bc');
  oval(ctx, 0, 5, 24, 4.4, '#fff');
  oval(ctx, 0, 5.5, 19, 2.5, done ? PALETTE[stack[0]].dark : '#75678d');
  oval(ctx, 0, 6.2, 15, 1.2, done ? PALETTE[stack[0]].mid : '#bdaed4');

  if (done) {
    const { mid, dark } = PALETTE[stack[0]];
    oval(ctx, 20, 11, 9, 9, dark);
    oval(ctx, 20, 10, 8, 8, mid);
    line(ctx, 16.5, 10, 19, 12.5, '#fff', 1.6);
    line(ctx, 19, 12.5, 23.5, 8, '#fff', 1.6);
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.texture = new Image();
    this.texture.addEventListener('load', () => this.paintBackdrop());
    this.texture.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.rack = [];
    this.clear();
  }

  get motion() {
    return !this.reduced.matches;
  }

  clear() {
    this.flight = null;
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.reject = null;
  }

  resize(viewport, stage) {
    this.width = viewport.width;
    this.height = viewport.height;
    this.stage = stage;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = this.backdrop.width = Math.round(this.width * this.dpr);
    this.canvas.height = this.backdrop.height = Math.round(this.height * this.dpr);
    this.paintBackdrop();
  }

  paintBackdrop() {
    if (!this.width || !this.height) return;
    const ctx = this.backdrop.getContext('2d');
    const w = this.width;
    const h = this.height;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const floor = gradient(ctx, 0, 0, w * .66, h, [[0, '#eee5df'], [.54, '#dee6f1'], [1, '#d5c6e3']]);
    ctx.fillStyle = floor;
    ctx.fillRect(0, 0, w, h);
    if (this.texture.naturalWidth) {
      const scale = Math.max(w / this.texture.naturalWidth, h / this.texture.naturalHeight);
      const sw = this.texture.naturalWidth * scale;
      const sh = this.texture.naturalHeight * scale;
      ctx.drawImage(this.texture, (w - sw) / 2, (h - sh) / 2, sw, sh);
    }

    const glow = ctx.createRadialGradient(w / 2, h * .37, 8, w / 2, h * .4, Math.max(h * .68, w * .46));
    glow.addColorStop(0, '#fff9f973');
    glow.addColorStop(.65, '#e1dcf31a');
    glow.addColorStop(1, '#67588c54');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  }

  layout(count, start, end, stageWidth) {
    const rows = 2;
    const columns = Math.ceil(count / rows);
    const gap = Math.min((stageWidth - 34) / columns, 101);
    const rowHeight = Math.max(1, Math.min(230, (end - start) / rows));
    const scale = Math.max(.16, Math.min(1.2, (gap - 7) / 60, (rowHeight - 10) / 168));
    const top = start + Math.max(0, (end - start - rowHeight * rows) / 2);
    this.rack = Array.from({ length: count }, (_, index) => {
      const row = index < columns ? 0 : 1;
      const rowSize = row === 0 ? columns : count - columns;
      const x = stageWidth / 2 + (index - row * columns - (rowSize - 1) / 2) * gap;
      const y = top + (row + .5) * rowHeight - 80 * scale;
      return { x, y, scale, row, width: gap, height: 169 * scale };
    });
    return this.rack;
  }

  draw(game, dt, time, titleCard) {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.save();
    ctx.translate(this.stage.x, this.stage.y);
    if (game.phase === 'title') this.drawTitle(ctx, game.level, this.motion ? time : 0, titleCard);
    else {
      if (game.phase !== 'paused') this.advance(dt);
      this.drawRack(ctx, game, time);
      this.drawEffects(ctx);
    }
    ctx.restore();
  }

  drawTitle(ctx, level, time, card) {
    if (!card) return;
    const narrow = card.left > this.stage.width * .4;
    const middle = narrow ? card.left * .52 : this.stage.width / 2;
    const y = narrow ? this.stage.height * .54 : (78 + card.top) / 2;
    const scale = Math.max(.28, Math.min(narrow ? .73 : 1.16,
      (narrow ? card.left : this.stage.width) / 340, (narrow ? this.stage.height * .72 : card.top - 78) / 260));
    const shift = level % (PALETTE.length - 2);
    ctx.save();
    ctx.translate(middle, y);
    ctx.scale(scale, scale);
    const halo = ctx.createRadialGradient(0, 0, 25, 0, 4, 153);
    halo.addColorStop(0, '#fefdfff3');
    halo.addColorStop(.73, '#fcfaff62');
    halo.addColorStop(1, '#fff0');
    oval(ctx, 0, 3, 153, 153, halo);

    ctx.lineWidth = 1;
    for (const r of [79, 107, 127]) {
      ctx.beginPath();
      ctx.arc(0, 0, r, -.17 + time * .035, PI2 - .17 + time * .035);
      ctx.strokeStyle = r === 127 ? '#7659a663' : '#7354a941';
      ctx.setLineDash(r === 127 ? [2, 5] : r === 79 ? [1, 5] : []);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    line(ctx, -134, 0, -107, 0, '#8163b169');
    line(ctx, 107, 0, 134, 0, '#8163b169');
    oval(ctx, -95, -51, 3.5, 3.5, '#9d78db');
    oval(ctx, 87, 63, 3, 3, '#c88dce');

    for (const [x, sy, angle, color, size] of [[-49, -79, -.31, shift, 1], [38, -94, .26, shift + 1, 1.12]]) {
      ctx.save();
      ctx.translate(x, sy + Math.sin(time * 1.6 + x) * 5);
      ctx.rotate(angle);
      ctx.scale(size, size);
      syringe(ctx, [color, color + 1, color, color + 1]);
      ctx.restore();
    }
    capsule(ctx, -111, 25 + Math.sin(time * 1.7) * 7, shift + 2, -.62 + Math.sin(time) * .14, 1.26);
    capsule(ctx, 107, -22 + Math.sin(time * 1.4 + 1) * 9, shift, .58 + Math.sin(time) * .16, 1.45);
    capsule(ctx, 62, 104 + Math.sin(time * 1.7 + 3) * 5, shift + 2, -.38, .94);
    sparkle(ctx, -106, -78, 12 + Math.sin(time * 2) * 3, '#fff');
    sparkle(ctx, 114, 50, 14 + Math.sin(time * 2 + 2) * 4, '#fff');
    sparkle(ctx, -47, 98, 7, '#9471d3ab');
    sparkle(ctx, 107, -77, 6, '#9876d193');
    ctx.restore();
  }

  drawRack(ctx, game, time) {
    const source = game.board[game.selected];
    const dx = this.motion ? Math.sin(time * 100) * this.shake * 17 : 0;
    ctx.save();
    ctx.translate(dx, 0);
    for (const row of [0, 1]) {
      const slots = this.rack.filter(item => item.row === row);
      if (!slots.length) continue;
      const first = slots[0];
      const last = slots.at(-1);
      const sy = first.y + 145 * first.scale;
      const sx = first.x - first.width * .48;
      const sw = last.x + last.width * .48 - sx;
      const base = gradient(ctx, 0, sy - 8, 0, sy + 14, [[0, '#fffdfd92'], [.45, '#ded6efac'], [1, '#b3a4cf91']]);
      box(ctx, sx, sy - 7, sw, 20 * first.scale, 9, base, '#fcf8ffc5');
      line(ctx, sx + 8, sy + 8 * first.scale, sx + sw - 8, sy + 8 * first.scale, '#9a88bd53');
      for (const { x, scale } of slots) oval(ctx, x, sy, 16 * scale, 3.4 * scale, '#73609130');
    }

    for (const [index, pos] of this.rack.entries()) {
      const stack = game.board[index];
      const selected = index === game.selected;
      const open = selected || (source && transferCount(source, stack) > 0);
      const lift = selected ? -8 : 0;
      let wiggle = 0;
      if (this.reject?.index === index && this.motion) {
        wiggle = Math.sin(time * 94) * this.reject.left * 20;
      }
      ctx.save();
      ctx.translate(pos.x + wiggle, pos.y + lift * pos.scale);
      ctx.scale(pos.scale, pos.scale);
      const drawn = this.flight?.to === index ? stack.slice(0, this.flight.targetStart) : stack;
      syringe(ctx, drawn, selected, open);
      if (!stack.length) label(ctx, 'EMPTY', 0, 77, 7, '#63557c99');
      const serial = String(index + 1).padStart(2, '0');
      label(ctx, serial, 0, 160 - lift, 10, selected ? '#6032bf' : '#53496b');
      ctx.restore();
    }
    ctx.restore();
  }

  effect(event) {
    if (event.kind === 'reject') {
      this.reject = { index: event.index, left: .22 };
    }
    if (event.kind !== 'transfer') return;
    if (this.flight) this.burst(this.flight);
    const flight = { ...event, t: 0 };
    if (this.motion) this.flight = flight;
    else this.burst(flight);
  }

  burst(flight) {
    const pos = this.rack[flight.to];
    if (!pos) return;
    const y = pos.y + pos.scale * slotY(flight.targetStart + flight.count - 1);
    this.popups.push({
      x: pos.x, y: pos.y - 5, life: .88, color: PALETTE[flight.color].dark,
      text: flight.didSeal ? `+${flight.points}${flight.combo > 1 ? `  ×${flight.combo}` : ''}` : `${flight.count} moved`,
    });
    if (!this.motion) return;
    const count = flight.didSeal ? 26 : 9;
    this.shake = flight.didSeal ? .19 : this.shake;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * PI2;
      const speed = 35 + Math.random() * (flight.didSeal ? 130 : 60);
      const life = .35 + Math.random() * .34;
      this.particles.push({
        x: pos.x + (Math.random() - .5) * 20, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 22,
        size: 1.8 + Math.random() * 3.4, color: i % 3 ? PALETTE[flight.color].mid : '#fff',
        life, max: life, star: i % 4 === 0,
      });
    }
  }

  advance(dt) {
    if (this.flight) {
      this.flight.t += dt;
      if (this.flight.t >= RULES.transferTime || !this.motion) {
        this.burst(this.flight);
        this.flight = null;
      }
    }
    this.shake = Math.max(0, this.shake - dt);
    if (this.reject) {
      this.reject.left -= dt;
      if (this.reject.left <= 0) this.reject = null;
    }
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 185 * dt;
    }
    for (const p of this.popups) p.life -= dt;
    this.particles = this.particles.filter(p => p.life > 0).slice(-140);
    this.popups = this.popups.filter(p => p.life > 0).slice(-8);
  }

  drawEffects(ctx) {
    if (this.flight) {
      const { from, to, t, count, color, sourceStart, targetStart } = this.flight;
      const a = this.rack[from];
      const b = this.rack[to];
      for (let i = 0; i < count; i++) {
        const local = Math.max(0, Math.min(1, t / RULES.transferTime * 1.22 - i * .07));
        const u = local * local * (3 - 2 * local);
        const x = mix(a.x, b.x, u);
        const y = mix(a.y + slotY(sourceStart + count - 1 - i) * a.scale, b.y + slotY(targetStart + i) * b.scale, u);
        const lift = Math.sin(local * Math.PI);
        capsule(ctx, x, y - lift * (68 + (count - i) * 6), color, lift * .82, mix(a.scale, b.scale, u));
      }
    }
    for (const p of this.particles) {
      ctx.globalAlpha = Math.min(1, p.life / p.max * 1.8);
      if (p.star) sparkle(ctx, p.x, p.y, p.size * 1.8, p.color);
      else oval(ctx, p.x, p.y, p.size, p.size * .74, p.color);
    }
    for (const p of this.popups) {
      const rise = this.motion ? (1 - p.life / .88) * 25 : 0;
      ctx.globalAlpha = Math.min(1, p.life * 5);
      ctx.shadowColor = '#fff';
      ctx.shadowBlur = 5;
      label(ctx, p.text, p.x, p.y - rise, 13, p.color, 850);
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }
}
