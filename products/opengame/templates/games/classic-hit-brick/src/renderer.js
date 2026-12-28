import { FIELD, PALETTE, clamp } from './config.js';

const { width: W, height: H, left, right } = FIELD;
const CYAN = '#80faff';
const PINK = '#ff8fdf';

function round(ctx, x, y, width, height, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, x1, y1, x2, y2, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function dot(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function gradient(ctx, y, height, stops) {
  const paint = ctx.createLinearGradient(0, y, 0, y + height);
  for (const [offset, color] of stops) paint.addColorStop(offset, color);
  return paint;
}

function layer(scale) {
  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  return { canvas, ctx };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.backdrop = layer(2);
    this.wall = layer(2);
    this.image = new Image();
    this.image.onload = () => this.drawBackdrop();
    this.image.src = new URL('../assets/bg.jpg', import.meta.url).href;
    this.drawBackdrop();
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.pulse = 0;
    this.shake = 0;
    this.bricks = null;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
  }

  drawBackdrop() {
    const { ctx } = this.backdrop;
    ctx.fillStyle = gradient(ctx, 0, H, [[0, '#202147'], [0.46, '#0b122a'], [1, '#211b3f']]);
    ctx.fillRect(0, 0, W, H);
    if (this.image.naturalWidth) {
      const scale = Math.max(W / this.image.naturalWidth, H / this.image.naturalHeight);
      const width = this.image.naturalWidth * scale;
      const height = this.image.naturalHeight * scale;
      ctx.drawImage(this.image, (W - width) / 2, (H - height) / 2, width, height);
    } else {
      for (const x of [left - 13, right + 13]) {
        line(ctx, x, 0, x, H, '#5b4aa360', 10);
        line(ctx, x, 0, x, H, '#88eaff6e', 1);
      }
    }
    ctx.fillStyle = gradient(ctx, 0, H, [[0, '#060918ad'], [0.16, '#08091b1a'], [0.81, '#11102822'], [1, '#08091cc9']]);
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W / 2, 233, 8, W / 2, 233, 240);
    glow.addColorStop(0, '#5131b54a');
    glow.addColorStop(1, '#5131b500');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // Fixed rails mark the physical left and right bounce boundaries.
    for (const x of [left, right]) {
      line(ctx, x, FIELD.top, x, FIELD.paddleY + 15, '#6787bd56');
      for (const y of [FIELD.top, FIELD.paddleY + 15]) {
        line(ctx, x, y, x === left ? x + 11 : x - 11, y, '#a3d6fc82', 2);
      }
    }
    line(ctx, left, FIELD.top, right, FIELD.top, '#6f8ecc40');
    line(ctx, left + 14, FIELD.paddleY + 27, right - 14, FIELD.paddleY + 27, '#f376be34');
  }

  consume(events) {
    for (const event of events) {
      const { type, x, y } = event;
      if (type === 'break' || type === 'chip') {
        this.bricks = null;
        const color = PALETTE[event.color];
        this.burst(x, y, color.light, type === 'break' ? 13 : 5);
        if (type === 'break') {
          this.float(x, y, event.combo > 1 ? `+${event.points}  ×${event.combo}` : `+${event.points}`, color.light);
          this.shake = Math.max(this.shake, Math.min(4, event.combo * 0.52));
        }
      } else if (type === 'multi' || type === 'wide') {
        const color = type === 'multi' ? PINK : CYAN;
        this.burst(x, y, color, 23);
        this.float(x, y - 12, type === 'multi' ? 'MULTIBALL +250' : 'WIDE PADDLE +250', color);
        this.pulse = 0.35;
      } else if (type === 'paddle' || type === 'wall') {
        this.burst(x, y, CYAN, type === 'paddle' ? 8 : 3);
      } else if (type === 'clear') {
        for (const [i, color] of PALETTE.entries()) this.burst(60 + 45 * i, 270, color.light, 12);
        this.pulse = 0.48;
      } else if (type === 'miss') {
        this.shake = 5;
        this.burst(x, y, PINK, 14);
      }
    }
  }

  burst(x, y, color, count) {
    if (this.motion.matches) count = Math.min(count, 3);
    for (let i = 0; i < count && this.particles.length < 240; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 38 + Math.random() * 175;
      const ttl = 0.2 + Math.random() * 0.38;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        size: 1 + Math.random() * 3, life: ttl, ttl, color });
    }
  }

  float(x, y, text, color) {
    if (this.popups.length >= 16) this.popups.shift();
    this.popups.push({ x: clamp(x, left + 54, right - 54), y, text, color, life: 0.82 });
  }

  drawWall(game) {
    const { ctx, canvas } = this.wall;
    ctx.clearRect(0, 0, W, H);
    for (const brick of game.bricks) {
      if (!brick.hp) continue;
      const { x, y, w, h, hp, drop } = brick;
      const { light, face, shade } = PALETTE[brick.color];
      ctx.shadowBlur = 15;
      ctx.shadowColor = `${face}7c`;
      round(ctx, x, y + 2, w, h, 4, '#060718');
      ctx.shadowBlur = 0;
      round(ctx, x, y, w, h, 4, gradient(ctx, y, h, [[0, light], [0.19, face], [0.63, face], [1, shade]]));
      round(ctx, x + 2, y + 2, w - 4, h * 0.43, 2, gradient(ctx, y + 2, h * 0.43, [[0, '#fff8'], [1, '#fff0']]));
      line(ctx, x + 4, y + h - 2, x + w - 4, y + h - 2, `${light}6b`);
      if (drop) {
        round(ctx, x + w / 2 - 8, y + h / 2 - 5, 16, 10, 4, '#10152a');
        this.glyph(ctx, drop, x + w / 2, y + h / 2, '#f4fbff');
      } else if (brick.maxHp > 1) {
        for (let i = 0; i < brick.maxHp; i += 1) {
          dot(ctx, x + w / 2 + (i - (brick.maxHp - 1) / 2) * 5, y + h / 2 + 0.5, 1.45, i < hp ? '#171838' : '#fff8');
        }
      }
    }
    this.bricks = game.bricks;
    return canvas;
  }

  glyph(ctx, type, x, y, color) {
    if (type === 'multi') {
      dot(ctx, x - 3.5, y + 1.6, 1.45, color);
      dot(ctx, x + 3.5, y + 1.6, 1.45, color);
      dot(ctx, x, y - 2.0, 1.45, color);
    } else {
      line(ctx, x - 4.5, y, x + 4.5, y, color, 1.5);
      line(ctx, x - 4.5, y - 2.5, x - 4.5, y + 2.5, color, 1.5);
      line(ctx, x + 4.5, y - 2.5, x + 4.5, y + 2.5, color, 1.5);
    }
  }

  paddle(x, width, wide) {
    const ctx = this.ctx;
    const y = FIELD.paddleY;
    const x0 = x - width / 2;
    const color = wide ? PINK : CYAN;
    ctx.shadowBlur = 18;
    ctx.shadowColor = color;
    round(ctx, x0, y, width, 12, 5, gradient(ctx, y, 12, [[0, '#f6ffff'], [0.28, color], [0.75, '#4687c9'], [1, '#262f6a']]));
    ctx.shadowBlur = 0;
    round(ctx, x0 + 7, y + 4, width - 14, 4.5, 2.2, '#21275e');
    round(ctx, x - 12, y + 5, 24, 2, 1, color);
    for (const side of [-1, 1]) round(ctx, x + side * (width / 2 - 12) - 1.5, y + 5, 3, 2, 1, '#efffff');
  }

  ball(x, y, vx, vy, radius = FIELD.ballRadius, color = CYAN) {
    const ctx = this.ctx;
    const trail = this.motion.matches ? 0 : 0.057;
    if ((vx || vy) && trail) {
      const tailX = x - vx * trail;
      const tailY = y - vy * trail;
      const fade = ctx.createLinearGradient(x, y, tailX, tailY);
      fade.addColorStop(0, color);
      fade.addColorStop(1, `${color}00`);
      line(ctx, tailX, tailY, x, y, fade, radius);
    }
    ctx.shadowBlur = 13;
    ctx.shadowColor = color;
    dot(ctx, x, y, radius, color);
    ctx.shadowBlur = 0;
    dot(ctx, x - 0.9, y - 0.9, radius * 0.68, '#f4ffff');
  }

  draw(game, dt, clock) {
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    ctx.drawImage(this.backdrop.canvas, 0, 0, W, H);
    this.shake = Math.max(0, this.shake - 22 * dt);
    this.pulse = Math.max(0, this.pulse - dt);
    ctx.save();
    if (this.shake && !this.motion.matches) {
      ctx.translate(Math.sin(clock * 95) * this.shake, Math.cos(clock * 73) * this.shake * 0.55);
    }

    for (let i = 0; i < 32; i += 1) {
      const x = left + 9 + (i * 83) % (right - left - 18);
      const y = FIELD.top + ((i * 107 - (this.motion.matches ? 0 : clock * (8 + i % 4)) % 547 + 547) % 547);
      ctx.globalAlpha = 0.15 + (i % 5) * 0.07;
      dot(ctx, x, y, i % 7 === 0 ? 1.35 : 0.62, i % 2 ? CYAN : PINK);
    }
    ctx.globalAlpha = 1;

    ctx.drawImage(this.bricks === game.bricks ? this.wall.canvas : this.drawWall(game), 0, 0, W, H);
    for (const brick of game.bricks) {
      if (!brick.hp || !brick.flash) continue;
      round(ctx, brick.x, brick.y, brick.w, brick.h, 4, `rgba(255,255,255,${brick.flash * 5})`);
    }

    if (game.phase === 'ready' && !this.motion.matches) {
      const t = clock * 1.35;
      const x = W / 2 + Math.sin(t) * 135;
      const y = 295 + Math.cos(t * 1.4) * 48;
      this.ball(x, y, Math.cos(t) * 182, -Math.sin(t * 1.4) * 90, 5, PINK);
      const sweep = ctx.createLinearGradient(x - 25, 0, x + 25, 0);
      sweep.addColorStop(0, '#8aeaff00');
      sweep.addColorStop(0.5, '#8aeaffaa');
      sweep.addColorStop(1, '#8aeaff00');
      line(ctx, x - 25, FIELD.top, x + 25, FIELD.top, sweep, 2);
    }

    this.paddle(game.x, game.paddleWidth, game.wide > 0);
    for (const ball of game.balls) this.ball(ball.x, ball.y, ball.vx, ball.vy);
    for (const drop of game.drops) {
      const color = drop.type === 'multi' ? PINK : CYAN;
      ctx.shadowBlur = 14;
      ctx.shadowColor = color;
      round(ctx, drop.x - 12, drop.y - 8, 24, 16, 6, color);
      ctx.shadowBlur = 0;
      round(ctx, drop.x - 10, drop.y - 6, 20, 12, 4, '#172446');
      this.glyph(ctx, drop.type, drop.x, drop.y, color);
    }

    this.drawEffects(dt);
    ctx.restore();

    if (this.pulse && !this.motion.matches) {
      ctx.strokeStyle = `rgba(142,248,255,${this.pulse * 0.6})`;
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, W - 4, H - 4);
    }
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    this.particles = this.particles.filter(p => {
      p.life -= dt;
      if (p.life <= 0) return false;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 175 * dt;
      ctx.globalAlpha = p.life / p.ttl;
      line(ctx, p.x, p.y, p.x - p.vx * 0.018, p.y - p.vy * 0.018, p.color, p.size);
      return true;
    });
    ctx.font = '800 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    this.popups = this.popups.filter(p => {
      p.life -= dt;
      if (p.life <= 0) return false;
      if (!this.motion.matches) p.y -= dt * 37;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.strokeStyle = '#101127';
      ctx.lineWidth = 3;
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
      return true;
    });
    ctx.globalAlpha = 1;
  }
}
