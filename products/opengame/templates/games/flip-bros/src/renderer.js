import { PALETTE, TRACK, VIEW } from './config.js';
import { laneY } from './game.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;

function rounded(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x, y, endX, endY, ...colors) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function glow(ctx, x, y, size, color) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, size);
  fill.addColorStop(0, color);
  fill.addColorStop(1, 'transparent');
  ctx.fillStyle = fill;
  ctx.fillRect(x - size, y - size, size * 2, size * 2);
}

function diamond(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fill();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reset();
  }

  reset() {
    this.clock = 0;
    this.shake = 0;
    this.flash = 0;
    this.bank = 0;
    this.particles = [];
    this.popups = [];
  }

  resize() {
    const scale = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(this.canvas.clientWidth * scale));
    this.canvas.height = Math.max(1, Math.round(this.canvas.clientHeight * scale));
  }

  event(event, game) {
    const { type, safe, points, combo } = event;
    const hit = type === 'hit';
    if (hit) {
      this.shake = this.motion ? 11 : 0;
      this.flash = 0.44;
    }
    if (type === 'flip') this.bank = game.target * 0.46;
    if (!['clear', 'ring', 'hit', 'win', 'flip'].includes(type)) return;
    const color = hit ? PALETTE.gate.main : type === 'ring' || type === 'win' ? PALETTE.gold.main : PALETTE.blue.main;
    if (points || hit) {
      this.popups.push({
        text: hit ? 'Shield lost' : combo > 1 ? `+${points}  ·  ${combo} combo` : `+${points}`,
        y: type === 'ring' ? 187 : 216, life: 0.85, color
      });
    }
    for (let i = 0, count = this.motion ? (type === 'flip' ? 8 : 26) : 4; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 40 + Math.random() * 210;
      const life = 0.23 + Math.random() * 0.55;
      this.particles.push({
        x: TRACK.playerX, y: laneY(i % 2, safe ?? game.formation),
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life, max: life, size: 2 + Math.random() * 5, color
      });
    }
  }

  draw(game, dt, compact) {
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    this.clock += this.motion ? dt : 0;
    const effectDt = game.phase === 'paused' ? 0 : dt;
    this.shake = Math.max(0, this.shake - effectDt * 47);
    this.flash = Math.max(0, this.flash - effectDt * 1.9);
    this.bank *= Math.exp(-effectDt * 10);
    this.sky(game.course.tint);
    if (game.phase === 'title') {
      this.preview(compact);
      return;
    }
    ctx.save();
    ctx.translate(Math.sin(this.clock * 83) * this.shake, Math.cos(this.clock * 66) * this.shake * 0.6);
    this.track(game.distance, 44, 1236);
    this.course(game);
    this.pilots(game.formation, this.bank);
    this.effects(effectDt);
    ctx.restore();

    if (this.flash) {
      ctx.strokeStyle = `rgba(255,112,151,${this.flash})`;
      ctx.lineWidth = 13;
      ctx.strokeRect(0, 0, W, H);
    }
  }

  sky(tint) {
    const ctx = this.ctx;
    ctx.fillStyle = gradient(ctx, 0, 0, 0, H, ...PALETTE.sky);
    ctx.fillRect(0, 0, W, H);
    const img = this.background;
    if (img.complete && img.naturalWidth) {
      const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      ctx.drawImage(img, (W - w) / 2, (H - h) * 0.23, w, h);
    }
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient(ctx, 0, 0, 0, H, '#142953ae', '#1834601d', '#101633e8');
    ctx.fillRect(0, 0, W, H);
    glow(ctx, 985, 154, 380, '#fff1ac42');
    for (let i = 0; i < 24; i++) {
      const x = ((i * 173.3 - this.clock * (7 + (i % 3) * 5)) % W + W) % W;
      const y = 65 + (i * 83.5) % 565;
      diamond(ctx, x, y, 1.5 + i % 3, i % 3 ? '#f5ffff55' : '#ffe5acaa');
    }
  }

  preview(compact) {
    const ctx = this.ctx;
    if (!compact) {
      ctx.fillStyle = gradient(ctx, 0, 0, 890, 0, '#101633e8', '#17254c72', '#17254c00');
      ctx.fillRect(0, 0, W, H);
    }
    ctx.save();
    if (!compact) {
      ctx.translate(462, 15);
      ctx.scale(0.92, 0.92);
    }
    const left = compact ? 90 : 133;
    const right = compact ? 1190 : 840;
    const wave = Math.sin(this.clock * 1.85);
    this.track(this.clock * 72, left, right);
    const playerX = compact ? 442 : 365;
    this.gate(right - 164, -1, 'pending');
    this.ring(right - 271, -1);
    ctx.save();
    ctx.translate(playerX - TRACK.playerX, 0);
    this.pilots(wave * 0.96, Math.cos(this.clock * 1.85) * 0.14, compact ? 1.5 : 1.35);
    ctx.restore();
    ctx.restore();
  }

  track(distance, left, right) {
    const ctx = this.ctx;
    const width = right - left;
    rounded(ctx, left - 4, 218, width + 8, 337, 38, '#0e17355e');
    rounded(ctx, left, 211, width, 336, 34, gradient(ctx, 0, 211, 0, 547, '#c4fcffad', '#384d7ccf', '#182445e8'));
    rounded(ctx, left + 3, 214, width - 6, 328, 31, '#162949e9');
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(left + 3, 214, width - 6, 328, 31);
    ctx.clip();

    for (const [pilot, center] of TRACK.centers.entries()) {
      rounded(ctx, left + 9, center - 77, width - 18, 154, 25,
        gradient(ctx, 0, center - 77, 0, center + 77, '#202b58', '#171b3e', '#253961'));
      for (const side of [-1, 1]) {
        const y = laneY(pilot, side);
        ctx.fillStyle = pilot === 0 ? '#53e4d810' : '#ffcb5610';
        ctx.fillRect(left, y - 26, width, 52);
        ctx.fillStyle = '#a7bbee28';
        ctx.fillRect(left, y + 25, width, 1);
        for (let x = left + 32 - (distance * 0.8) % 95; x < right; x += 95) {
          rounded(ctx, x, y - 1, 23, 2, 1, '#a4caea45');
        }
      }
      ctx.fillStyle = gradient(ctx, left, 0, right, 0, '#7489c600', '#7489c670', '#7489c600');
      ctx.fillRect(left, center - 1, width, 2);
    }
    ctx.restore();
    rounded(ctx, left + 27, 213, width - 54, 2, 1, '#c6eeff9e');
    rounded(ctx, left + 30, 541, width - 60, 2, 1, '#8ec7fc54');
  }

  course(game) {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(47, 214, 1186, 328, 31);
    ctx.clip();
    for (const gate of game.gates) {
      const x = gate.x - game.distance;
      if (x < 5 || x > 1360) continue;
      this.gate(x, gate.safe, gate.status);
      if (gate.ring === 'pending') this.ring(x - TRACK.pickupLead, gate.safe);
    }
    const finish = game.finish - game.distance;
    if (finish < 1255) {
      glow(ctx, finish, 379, 180, '#71ffe472');
      rounded(ctx, finish - 18, 228, 36, 302, 12, '#92ffe768');
      for (let row = 0; row < 16; row++) {
        for (let column = 0; column < 2; column++) {
          if ((row + column) % 2 === 0) rounded(ctx, finish - 17 + column * 17, 236 + row * 18, 17, 18, 2, '#cafff2dd');
        }
      }
    }
    ctx.restore();
  }

  gate(x, safe, status) {
    const ctx = this.ctx;
    const { light, main, dark, rim } = PALETTE.gate;
    const w = TRACK.gateWidth;
    for (const pilot of [0, 1]) {
      const y = laneY(pilot, -safe);
      const opening = laneY(pilot, safe);
      rounded(ctx, x - w / 2 - 7, opening - 32, w + 14, 64, 16, '#66eed92c');
      rounded(ctx, x - w / 2 - 3, opening - 27, w + 6, 54, 13, '#182e4b');
      rounded(ctx, x - w / 2 + 4, opening - 23, w - 8, 46, 10, '#57e7ce22');
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#87ffe291';
      ctx.stroke();
      for (const offset of [-22, 0, 22]) diamond(ctx, x + offset, opening, offset ? 2.3 : 4, '#9affeb9e');

      const lit = status === 'pending';
      rounded(ctx, x - w / 2 - 4, y - 29, w + 10, 63, 12, '#090e28a8');
      rounded(ctx, x - w / 2, y - 31, w, 62, 10, lit ? rim : dark);
      rounded(ctx, x - w / 2 + 2, y - 29, w - 4, 55, 8,
        gradient(ctx, x, y - 29, x + 9, y + 27, lit ? main : dark, dark, rim));
      rounded(ctx, x - w / 2 + 6, y - 27, w - 12, 3, 1.5, lit ? light : main);
      rounded(ctx, x - 23, y - 13, 46, 27, 5, '#6a265b94');
      for (const offset of [-12, 0, 12]) {
        ctx.strokeStyle = lit ? '#ffe1dfb8' : '#f2a2bf6b';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x + offset - 4, y + 6);
        ctx.lineTo(x + offset + 4, y - 6);
        ctx.stroke();
      }
    }
  }

  ring(x, safe) {
    const ctx = this.ctx;
    const width = 9 + Math.cos(this.clock * 4 + x * 0.015) * 3;
    for (const pilot of [0, 1]) {
      const y = laneY(pilot, safe);
      glow(ctx, x, y, 27, '#ffc65869');
      ctx.beginPath();
      ctx.ellipse(x, y, width, 15, 0.18, 0, TAU);
      ctx.lineWidth = 6;
      ctx.strokeStyle = PALETTE.gold.dark;
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.strokeStyle = PALETTE.gold.light;
      ctx.stroke();
      diamond(ctx, x, y, 4, PALETTE.gold.light);
    }
  }

  pilots(formation, bank, size = 1) {
    const ctx = this.ctx;
    const x = TRACK.playerX;
    const top = laneY(0, formation);
    const bottom = laneY(1, formation);
    ctx.strokeStyle = gradient(ctx, 0, top, 0, bottom, '#61efd59c', '#b4c8ff26', '#ffce638f');
    ctx.lineWidth = 2;
    ctx.setLineDash([3, 8]);
    ctx.beginPath();
    ctx.moveTo(x, top + 18);
    ctx.lineTo(x, bottom - 18);
    ctx.stroke();
    ctx.setLineDash([]);
    this.pod(x, top, PALETTE.blue, bank, size);
    this.pod(x, bottom, PALETTE.gold, -bank, size);
  }

  pod(x, y, colors, tilt, size) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.scale(size, size);
    glow(ctx, -8, 0, 48, colors.main + '53');
    const tail = 64 + Math.sin(this.clock * 27 + y) * 8;
    rounded(ctx, -tail, -4, tail - 9, 8, 4, gradient(ctx, -tail, 0, -17, 0, '#ffffff00', colors.main, colors.light));
    ctx.shadowColor = '#040b26b8';
    ctx.shadowBlur = 13;
    ctx.shadowOffsetY = 7;
    rounded(ctx, -26, -16, 53, 32, 15, colors.rim);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    rounded(ctx, -25, -16, 51, 28, 14, gradient(ctx, 0, -16, 0, 14, colors.light, colors.main, colors.dark));
    rounded(ctx, -31, -10, 13, 20, 5, colors.rim);
    rounded(ctx, -32, -5, 6, 10, 3, colors.light);
    rounded(ctx, -8, -11, 31, 19, 9, gradient(ctx, 0, -11, 0, 8, '#4d6698', PALETTE.ink));
    rounded(ctx, -4, -9, 17, 3, 2, '#b6e7ff94');
    rounded(ctx, 6, -2, 4, 6, 2, colors.light);
    rounded(ctx, 14, -2, 4, 6, 2, colors.light);
    rounded(ctx, -15, 12, 22, 5, 3, colors.dark);
    ctx.restore();
  }

  effects(dt) {
    const ctx = this.ctx;
    this.particles = this.particles.filter((particle) => {
      particle.life -= dt;
      if (particle.life <= 0) return false;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 160 * dt;
      ctx.globalAlpha = particle.life / particle.max;
      diamond(ctx, particle.x, particle.y, particle.size, particle.color);
      return true;
    });
    ctx.textAlign = 'left';
    ctx.font = '800 25px system-ui';
    let stack = 0;
    this.popups = this.popups.filter((popup) => {
      popup.life -= dt;
      if (popup.life <= 0) return false;
      ctx.globalAlpha = Math.min(1, popup.life * 4);
      ctx.fillStyle = popup.color;
      ctx.shadowColor = '#101633';
      ctx.shadowBlur = 7;
      ctx.fillText(popup.text, TRACK.playerX - 30, popup.y - (0.85 - popup.life) * 33 - stack * 20);
      stack++;
      return true;
    });
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }
}
