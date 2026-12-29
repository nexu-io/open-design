import { FIELD, LEVELS, MODES, PALETTE, PULSE } from './config.js';
import { pulsePoint, traceShot } from './game.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;

function rounded(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function line(ctx, x, y, tx, ty) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(tx, ty);
  ctx.stroke();
}

function gradient(ctx, x, y, tx, ty, stops) {
  const result = ctx.createLinearGradient(x, y, tx, ty);
  for (const [offset, color] of stops) result.addColorStop(offset, color);
  return result;
}

function signalColor(bank) {
  return [PALETTE.mint, PALETTE.brass, PALETTE.danger][bank];
}

export class RelayRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.time = 0;
    this.particles = [];
    this.labels = [];
    this.shake = 0;
    this.recoil = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.portrait = matchMedia('(orientation: portrait)');
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(width * density));
    this.canvas.height = Math.max(1, Math.round(height * density));
    this.backdrop = null;
  }

  clear() {
    this.particles.length = 0;
    this.labels.length = 0;
    this.shake = 0;
    this.recoil = 0;
  }

  event(event) {
    const { kind, x, y } = event;
    if (!['launch', 'bounce', 'hit', 'blocked'].includes(kind)) return;
    const color = kind === 'hit' ? signalColor(event.target.bank)
      : kind === 'blocked' ? signalColor(event.target.bank) : PALETTE.brass;
    const count = { launch: 10, bounce: 11, hit: 28, blocked: 7 }[kind];
    if (kind === 'launch') this.recoil = 1;
    if (kind === 'hit') {
      this.shake = Math.min(11, this.shake + 4 + event.combo);
      this.label(x, y - 26, '+' + event.points, color, 24);
      if (event.combo > 1) this.label(x, y + 4, 'CHAIN ×' + event.combo, PALETTE.cream, 12);
    }
    if (kind === 'blocked') this.label(event.target.x, event.target.y - 24, 'BANK REQUIRED', color, 11);
    if (this.reduced.matches) return;
    this.particles.push({ kind: 'ring', x, y, color, age: 0, life: kind === 'hit' ? 0.36 : 0.2 });
    for (let i = 0; i < count; i++) {
      const angle = kind === 'launch' ? event.angle + (Math.random() - 0.5) * 1.3 : Math.random() * TAU;
      const speed = 45 + Math.random() * (kind === 'hit' ? 350 : 150);
      this.particles.push({
        kind: 'spark', x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        age: 0, life: 0.18 + Math.random() * 0.48, color, size: 1 + Math.random() * 3,
      });
    }
  }

  label(x, y, text, color, size) {
    this.labels.push({ x: Math.min(FIELD.right - 58, Math.max(FIELD.left + 58, x)), y: Math.max(FIELD.top + 35, y), text, color, size, age: 0, life: 0.82 });
  }

  update(dt) {
    this.time += dt;
    this.shake *= Math.exp(-15 * dt);
    this.recoil *= Math.exp(-12 * dt);
    for (const p of this.particles) {
      p.age += dt;
      if (p.kind === 'ring') continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 155 * dt;
    }
    for (const item of this.labels) item.age += dt;
    this.particles = this.particles.filter(p => p.age < p.life);
    this.labels = this.labels.filter(item => item.age < item.life);
  }

  draw(game) {
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    this.background(ctx);
    const title = game.phase === 'title';
    const quiet = this.reduced.matches;
    const time = quiet ? 0 : this.time;
    ctx.save();
    if (title && !this.portrait.matches) {
      ctx.translate(407, 57);
      ctx.scale(0.668, 0.85);
    } else if (!quiet && this.shake > 0.15) {
      ctx.translate(Math.sin(time * 160) * this.shake, Math.cos(time * 201) * this.shake * 0.6);
    }

    this.drawField(ctx);
    this.drawWalls(ctx, game.board.walls);
    const angle = title ? LEVELS[game.level].angle + Math.sin(time * 0.91) * 0.155 : game.angle;
    const path = game.pulse?.path ?? traceShot(game.board, angle);
    const limit = title ? 1640 : MODES[game.mode].guide;
    if (!game.pulse && !game.settle && game.remaining && game.ammo) this.drawSight(ctx, path, limit, time);
    for (const target of game.board.targets) {
      if (target.active) this.drawTarget(ctx, target, time, path.events.some(event =>
        event.kind === 'hit' && event.target === target && event.distance < limit && !game.pulse));
      else this.drawSocket(ctx, target);
    }
    this.drawLauncher(ctx, game.board, angle, this.recoil);
    if (game.pulse) this.drawPulse(ctx, path, game.pulse.distance, 1);
    if (title && !quiet) this.drawPulse(ctx, path, (time * 530) % Math.min(path.distance, limit), 0.52);
    this.drawEffects(ctx, quiet);
    ctx.restore();
    if (title && !this.portrait.matches) this.drawLegend(ctx);
  }

  background(ctx) {
    const loaded = this.bg.complete && this.bg.naturalWidth > 0;
    if (!this.backdrop || this.backdropLoaded !== loaded) {
      const layer = document.createElement('canvas');
      layer.width = this.canvas.width;
      layer.height = this.canvas.height;
      const bg = layer.getContext('2d', { alpha: false });
      bg.scale(layer.width / W, layer.height / H);
      bg.fillStyle = gradient(bg, 0, 0, W * 0.7, H, [[0, '#101821'], [.54, '#345151'], [1, '#281d22']]);
      bg.fillRect(0, 0, W, H);
      if (loaded) {
        const ratio = Math.max(W / this.bg.naturalWidth, H / this.bg.naturalHeight);
        const w = this.bg.naturalWidth * ratio;
        const h = this.bg.naturalHeight * ratio;
        bg.drawImage(this.bg, (W - w) / 2, (H - h) / 2, w, h);
      }
      bg.fillStyle = gradient(bg, 0, 0, 0, H, [[0, '#0b131cc2'], [.43, '#14252c27'], [.76, '#10182064'], [1, '#0a1118']]);
      bg.fillRect(0, 0, W, H);
      const vignette = bg.createRadialGradient(W * .62, H * .49, 190, W * .57, H * .5, W * .67);
      vignette.addColorStop(0, '#10171f00');
      vignette.addColorStop(1, '#070c16ba');
      bg.fillStyle = vignette;
      bg.fillRect(0, 0, W, H);
      this.backdrop = layer;
      this.backdropLoaded = loaded;
    }
    ctx.drawImage(this.backdrop, 0, 0, W, H);
  }

  drawField(ctx) {
    const { left, right, top, bottom } = FIELD;
    const w = right - left;
    const h = bottom - top;
    rounded(ctx, left - 11, top - 11, w + 22, h + 22, 18);
    ctx.fillStyle = '#10151dd9';
    ctx.shadowColor = '#050a11c6';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 11;
    ctx.fill();
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#f6c49059';
    ctx.stroke();

    rounded(ctx, left, top, w, h, 10);
    ctx.fillStyle = gradient(ctx, left, top, right, bottom, [[0, '#14252ce6'], [.56, '#182b31cb'], [1, '#314040bd']]);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#b5dfd218';
    for (let x = left + 30; x < right; x += 38) line(ctx, x, top, x, bottom);
    for (let y = top + 24; y < bottom; y += 38) line(ctx, left, y, right, y);
    ctx.fillStyle = '#e8ead052';
    for (let x = left + 30; x < right; x += 114) {
      for (let y = top + 24; y < bottom; y += 114) ctx.fillRect(x - 1, y - 1, 2, 2);
    }
    ctx.restore();

    ctx.strokeStyle = gradient(ctx, left, top, right, bottom, [[0, '#b88560'], [.52, '#668786'], [1, '#c0875d']]);
    ctx.lineWidth = 1.5;
    rounded(ctx, left, top, w, h, 9);
    ctx.stroke();

    for (const x of [left, right]) {
      for (const y of [top, bottom]) {
        const sx = x === left ? 1 : -1;
        const sy = y === top ? 1 : -1;
        ctx.strokeStyle = PALETTE.brass;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x + sx * 34, y - sy * 5);
        ctx.lineTo(x - sx * 5, y - sy * 5);
        ctx.lineTo(x - sx * 5, y + sy * 25);
        ctx.stroke();
      }
    }
  }

  drawWalls(ctx, walls) {
    for (const [x, y, w, h] of walls) {
      rounded(ctx, x, y + 5, w, h, 6);
      ctx.fillStyle = '#081018bf';
      ctx.fill();
      rounded(ctx, x, y, w, h, 6);
      ctx.fillStyle = gradient(ctx, x, y, x, y + h, [[0, '#526268'], [.16, '#30434b'], [.57, '#233039'], [1, '#131f28']]);
      ctx.fill();
      ctx.strokeStyle = '#bfc6b88c';
      ctx.lineWidth = 1;
      ctx.stroke();
      rounded(ctx, x + 7, y + 6, w - 14, h - 12, 3);
      ctx.strokeStyle = '#121a23';
      ctx.stroke();
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = '#cbdec81f';
      for (let i = -h; i < w; i += 13) line(ctx, x + i, y + h, x + i + h, y);
      ctx.restore();
      ctx.fillStyle = '#f3c58d98';
      ctx.fillRect(x + 6, y + 1, Math.min(w - 12, 32), 2);
      for (const bx of [x + 10, x + w - 10]) {
        circle(ctx, bx, y + h / 2, 2.35);
        ctx.fillStyle = '#9fa8a0';
        ctx.fill();
      }
    }
  }

  drawSocket(ctx, { x, y, radius }) {
    circle(ctx, x, y, radius + 6);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#adceba35';
    ctx.stroke();
    circle(ctx, x, y, radius - 7);
    ctx.fillStyle = '#111e26';
    ctx.fill();
  }

  drawTarget(ctx, { x, y, radius, bank, id }, time, highlighted) {
    const color = signalColor(bank);
    const beat = 0.5 + Math.sin(time * 3.2 + id * 1.4) * 0.5;
    ctx.save();
    ctx.translate(x, y);
    const aura = ctx.createRadialGradient(0, 0, 8, 0, 0, highlighted ? 64 : 49);
    aura.addColorStop(0, color + (highlighted ? '63' : '4a'));
    aura.addColorStop(1, color + '00');
    ctx.fillStyle = aura;
    circle(ctx, 0, 0, 65);
    ctx.fill();

    circle(ctx, 0, 5, radius + 9);
    ctx.fillStyle = '#081017a8';
    ctx.fill();
    circle(ctx, 0, 0, radius + 7);
    ctx.fillStyle = gradient(ctx, -18, -25, 16, 25, [[0, '#71817b'], [.35, '#35434a'], [.72, '#17232c'], [1, '#566467']]);
    ctx.fill();
    ctx.strokeStyle = '#a8b7a97d';
    ctx.lineWidth = 1;
    ctx.stroke();

    circle(ctx, 0, 0, radius - 2);
    ctx.fillStyle = '#102129';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = highlighted ? 2.8 : 1.6;
    ctx.globalAlpha = highlighted ? 1 : .65 + beat * .25;
    ctx.stroke();
    ctx.globalAlpha = 1;
    circle(ctx, 0, 0, radius - 8);
    ctx.fillStyle = gradient(ctx, -6, -9, 8, 11, [[0, '#f9fff2'], [.43, color], [1, color + '55']]);
    ctx.fill();

    ctx.strokeStyle = bank ? color : '#e0fff3aa';
    ctx.lineWidth = 2;
    const marks = bank ? bank * 2 : 2;
    for (let i = 0; i < marks; i++) {
      const angle = Math.PI / 4 + TAU * i / marks;
      line(ctx, Math.cos(angle) * (radius + 2), Math.sin(angle) * (radius + 2),
        Math.cos(angle) * (radius + 11), Math.sin(angle) * (radius + 11));
    }
    ctx.restore();
  }

  drawLauncher(ctx, { x, y }, angle, recoil) {
    ctx.save();
    ctx.translate(x, y);
    circle(ctx, 0, 6, 40);
    ctx.fillStyle = '#091017bb';
    ctx.fill();
    circle(ctx, 0, 0, 36);
    ctx.fillStyle = gradient(ctx, -22, -36, 20, 32, [[0, '#5a6865'], [.4, '#23313a'], [1, '#18232d']]);
    ctx.fill();
    ctx.strokeStyle = '#eac69a7d';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    circle(ctx, 0, 0, 28);
    ctx.strokeStyle = '#75887c79';
    ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const a = TAU * i / 8;
      circle(ctx, Math.cos(a) * 31, Math.sin(a) * 31, 2);
      ctx.fillStyle = '#a7b0a1';
      ctx.fill();
    }

    ctx.rotate(angle);
    ctx.translate(-7 * recoil, 0);
    rounded(ctx, -8, -8, 43, 16, 5);
    ctx.fillStyle = gradient(ctx, 0, -8, 0, 8, [[0, '#ffe7a9'], [.27, '#f3bb79'], [.58, '#bb7447'], [1, '#55362c']]);
    ctx.fill();
    rounded(ctx, 24, -10, 10, 20, 3);
    ctx.fillStyle = gradient(ctx, 0, -10, 0, 10, [[0, '#ffdda7'], [1, '#986044']]);
    ctx.fill();
    ctx.fillStyle = '#fff5cf';
    ctx.fillRect(10, -6, 15, 1);
    circle(ctx, -2, 0, 17);
    ctx.fillStyle = gradient(ctx, -8, -15, 10, 11, [[0, '#ffda9e'], [.36, '#c98757'], [1, '#684739']]);
    ctx.fill();
    circle(ctx, -2, 0, 8);
    ctx.fillStyle = '#2c2529';
    ctx.fill();
    circle(ctx, -3, -1, 4.5);
    ctx.fillStyle = PALETTE.mint;
    ctx.fill();
    ctx.restore();
  }

  drawSight(ctx, path, limit, time) {
    const drift = (time * 37) % 22;
    ctx.save();
    for (const { x, y, dx, dy, from, to, banks } of path.segments) {
      if (from > limit) break;
      const length = Math.min(to, limit) - from;
      const color = banks ? PALETTE.brass : PALETTE.mint;
      for (let step = 10 + drift; step < length; step += 22) {
        ctx.globalAlpha = 0.78 * (1 - ((from + step) / limit) * 0.74);
        ctx.fillStyle = color;
        circle(ctx, x + dx * step, y + dy * step, banks ? 2.4 : 2.9);
        ctx.fill();
      }
      if (to < limit && banks < PULSE.maxBounces) {
        ctx.globalAlpha = 0.73;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        circle(ctx, x + dx * length, y + dy * length, 6.2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawPulse(ctx, path, distance, opacity) {
    const point = pulsePoint(path, distance);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = PALETTE.brass;
    for (let offset = 44; offset > 0; offset -= 4) {
      const p = pulsePoint(path, Math.max(0, distance - offset));
      const q = pulsePoint(path, Math.max(0, distance - offset + 4));
      ctx.globalAlpha = opacity * (1 - offset / 48) * 0.57;
      ctx.lineWidth = 2 + (1 - offset / 48) * PULSE.radius;
      line(ctx, p.x, p.y, q.x, q.y);
    }
    ctx.globalAlpha = opacity;
    ctx.shadowBlur = 17;
    ctx.shadowColor = PALETTE.brass;
    ctx.fillStyle = '#fff3bb';
    circle(ctx, point.x, point.y, PULSE.radius + 1.3);
    ctx.fill();
    ctx.restore();
  }

  drawEffects(ctx, quiet) {
    ctx.save();
    for (const p of this.particles) {
      const t = p.age / p.life;
      ctx.globalAlpha = 1 - t;
      if (p.kind === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2;
        circle(ctx, p.x, p.y, 4 + 46 * t);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        circle(ctx, p.x, p.y, p.size * (1 - t * 0.55));
        ctx.fill();
      }
    }
    ctx.textAlign = 'center';
    for (const { x, y, color, size, text, age, life } of this.labels) {
      ctx.globalAlpha = Math.min(1, (1 - age / life) * 3.5);
      ctx.font = '800 ' + size + 'px system-ui, sans-serif';
      ctx.fillStyle = color;
      ctx.strokeStyle = '#0c1520';
      ctx.lineWidth = 4;
      const ty = quiet ? y : y - age * 58;
      ctx.strokeText(text, x, ty);
      ctx.fillText(text, x, ty);
    }
    ctx.restore();
  }

  drawLegend(ctx) {
    ctx.save();
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    let x = 454;
    for (const [i, label] of ['Direct core', 'One bounce', 'Two bounces'].entries()) {
      circle(ctx, x, 600, 3.5);
      ctx.fillStyle = signalColor(i);
      ctx.fill();
      ctx.fillStyle = '#dfebe4';
      ctx.fillText(label, x + 11, 600);
      x += 118;
    }
    ctx.restore();
  }
}
