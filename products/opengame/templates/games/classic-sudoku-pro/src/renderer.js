import { PALETTE as P } from './config.js';
import { colOf, PEERS, rowOf } from './game.js';

const random = (min, max) => min + Math.random() * (max - min);
const font = 'system-ui, -apple-system, sans-serif';
const path = (ctx, x, y, w, h, radius) => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
};

export class Renderer {
  constructor(canvas, board) {
    this.canvas = canvas;
    this.board = board;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.background = new Image();
    this.background.onload = () => this.paintBackdrop();
    this.background.src = './assets/bg.jpg';
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.dust = Array.from({ length: 27 }, () => ({
      x: Math.random(), y: Math.random(), size: random(0.8, 3.1),
      drift: random(0.012, 0.039), phase: random(0, Math.PI * 2),
    }));
    this.reset();
  }

  reset() {
    this.clock = 0;
    this.sparks = [];
    this.floats = [];
    this.shake = 0;
    this.pulse = null;
  }

  resize() {
    const frame = this.canvas.getBoundingClientRect();
    const board = this.board.getBoundingClientRect();
    this.bounds = { x: board.left - frame.left, y: board.top - frame.top, size: board.width };
    const ratio = Math.min(devicePixelRatio || 1, 2);
    if (this.width === frame.width && this.height === frame.height && this.ratio === ratio) return;
    this.width = frame.width;
    this.height = frame.height;
    this.ratio = ratio;
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.backdrop.width = this.canvas.width;
    this.backdrop.height = this.canvas.height;
    this.paintBackdrop();
  }

  paintBackdrop() {
    if (!this.width || !this.height) return;
    const ctx = this.backdrop.getContext('2d');
    const { width, height, ratio } = this;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const base = ctx.createLinearGradient(0, 0, width * 0.23, height);
    base.addColorStop(0, '#b7d6ce');
    base.addColorStop(0.53, '#f5ebcd');
    base.addColorStop(1, '#88a58a');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    const image = this.background;
    if (image.naturalWidth) {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.drawImage(image, (width - w) / 2, (height - h) * 0.92, w, h);
    }
    const light = ctx.createRadialGradient(width * 0.48, height * 0.37, 0, width * 0.48, height * 0.4, Math.hypot(width, height) * 0.57);
    light.addColorStop(0, 'rgba(255, 251, 222, .29)');
    light.addColorStop(0.57, 'rgba(240, 244, 211, .05)');
    light.addColorStop(1, 'rgba(29, 73, 53, .30)');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, width, height);
  }

  react(event, victory = false) {
    const { type, index, points, combo } = event;
    if (type === 'error' && !this.reducedMotion.matches) this.shake = 0.27;
    if (!['correct', 'hint', 'error'].includes(type)) return;
    this.pulse = { index, life: 0.6 };
    if (points) this.floats.push({ index, points, combo, life: 1 });
    if (this.reducedMotion.matches || type === 'error') return;

    const count = victory ? 82 : type === 'hint' ? 10 : 12;
    for (let i = 0; i < count; i++) {
      const angle = random(0, 2 * Math.PI);
      const speed = random(0.3, victory ? 1.27 : 0.45);
      const life = random(0.38, victory ? 1.45 : 0.74);
      this.sparks.push({
        x: (colOf(index) + 0.5) / 9, y: (rowOf(index) + 0.5) / 9,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 0.15,
        size: random(1.5, 4.3), life, max: life,
        angle, color: P.spark[i % P.spark.length],
      });
    }
  }

  draw(game, dt) {
    if (!this.width || !this.height) return;
    const ctx = this.ctx;
    const motion = !this.reducedMotion.matches;
    if (motion) this.clock += dt;
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, this.width, this.height);
    this.drawDust();
    if (game.phase !== 'title') {
      this.drawBoard(game);
      this.drawEffects(dt);
    }
  }

  drawDust() {
    const ctx = this.ctx;
    ctx.save();
    for (const seed of this.dust) {
      const x = (seed.x + Math.sin(this.clock * 0.32 + seed.phase) * 0.03) * this.width;
      const y = ((seed.y - this.clock * seed.drift) % 1 + 1) % 1 * this.height;
      ctx.globalAlpha = 0.43 + Math.sin(this.clock + seed.phase) * 0.23;
      ctx.fillStyle = '#fffbe2';
      ctx.beginPath();
      ctx.arc(x, y, seed.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawBoard(game) {
    const ctx = this.ctx;
    const { x, y, size } = this.bounds;
    if (!size) return;
    const step = size / 9;
    const selected = game.selected;
    const matching = game.values[selected];
    const peers = PEERS[selected];
    const shakeX = Math.sin(this.shake * 105) * this.shake * 22;
    ctx.save();
    ctx.translate(x + shakeX, y);

    path(ctx, -4, -4, size + 8, size + 10, 15);
    ctx.fillStyle = '#f7f5de';
    ctx.shadowColor = '#294c3d54';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 7;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    const rim = ctx.createLinearGradient(0, 0, 0, size);
    rim.addColorStop(0, '#fff');
    rim.addColorStop(0.55, '#e2e7c9');
    rim.addColorStop(1, '#8ca289');
    ctx.strokeStyle = rim;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    path(ctx, 0, 0, size, size, 10);
    ctx.clip();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let index = 0; index < 81; index++) {
      const row = rowOf(index);
      const col = colOf(index);
      const left = col * step;
      const top = row * step;
      const value = game.values[index];
      const given = game.givens[index];
      const incorrect = game.dupes.has(index) || (!given && value && value !== game.solution[index]);

      ctx.fillStyle = (Math.floor(row / 3) + Math.floor(col / 3)) % 2 ? P.alternate : P.board;
      if (peers?.includes(index)) ctx.fillStyle = P.peer;
      if (matching && matching === value) ctx.fillStyle = P.match;
      if (selected === index) ctx.fillStyle = P.selected;
      if (incorrect) ctx.fillStyle = P.error;
      ctx.fillRect(left, top, step + 0.5, step + 0.5);

      if (value) {
        ctx.font = `${given ? 730 : 650} ${step * 0.57}px ${font}`;
        ctx.fillStyle = incorrect ? P.errorInk : given ? P.ink : P.player;
        ctx.fillText(value, left + step / 2, top + step * 0.52);
      } else if (game.notes[index]) {
        ctx.fillStyle = P.note;
        ctx.font = `660 ${step * 0.24}px ${font}`;
        for (let digit = 1; digit <= 9; digit++) {
          if (game.notes[index] & (1 << digit)) {
            const dx = ((digit - 1) % 3 + 0.5) / 3;
            const dy = (Math.floor((digit - 1) / 3) + 0.52) / 3;
            ctx.fillText(digit, left + step * dx, top + step * dy);
          }
        }
      }
    }

    for (let i = 0; i <= 9; i++) {
      const major = i % 3 === 0;
      const pos = i * step;
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, size);
      ctx.moveTo(0, pos);
      ctx.lineTo(size, pos);
      ctx.strokeStyle = major ? P.box : P.grid;
      ctx.lineWidth = major ? 1.85 : 0.75;
      ctx.stroke();
    }
    const sheen = ctx.createLinearGradient(0, 0, 0, size * 0.22);
    sheen.addColorStop(0, '#ffffff36');
    sheen.addColorStop(1, '#ffffff00');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, size, size * 0.22);

    if (selected >= 0) {
      path(ctx, colOf(selected) * step + 2, rowOf(selected) * step + 2, step - 4, step - 4, 5);
      ctx.strokeStyle = game.dupes.has(selected) || (matching && matching !== game.solution[selected]) ? P.errorInk : P.focus;
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
    ctx.restore();
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    const { x, y, size } = this.bounds;
    this.shake = Math.max(0, this.shake - dt);
    ctx.save();
    ctx.translate(x, y);
    if (this.pulse?.life > 0) {
      const pulse = this.pulse;
      pulse.life -= dt;
      ctx.globalAlpha = Math.max(0, pulse.life) * 0.5;
      ctx.strokeStyle = '#fff5b9';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc((colOf(pulse.index) + 0.5) * size / 9, (rowOf(pulse.index) + 0.5) * size / 9, size * (0.045 + (0.6 - pulse.life) * 0.06), 0, 2 * Math.PI);
      ctx.stroke();
    }
    for (const spark of this.sparks) {
      spark.life -= dt;
      if (spark.life <= 0) continue;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.vy += dt * 0.8;
      ctx.save();
      ctx.globalAlpha = Math.min(1, spark.life / spark.max * 1.7);
      ctx.translate(spark.x * size, spark.y * size);
      ctx.rotate(spark.angle + spark.life * 7);
      ctx.fillStyle = spark.color;
      ctx.fillRect(-spark.size / 2, -spark.size / 2, spark.size, spark.size * 1.6);
      ctx.restore();
    }
    this.sparks = this.sparks.filter(({ life }) => life > 0);
    for (const popup of this.floats) {
      popup.life -= dt;
      if (popup.life <= 0) continue;
      const left = (colOf(popup.index) + 0.5) * size / 9;
      const travel = this.reducedMotion.matches ? 0 : (1 - popup.life) * 32;
      const top = (rowOf(popup.index) + 0.1) * size / 9 - travel;
      ctx.globalAlpha = Math.min(1, popup.life * 2.4);
      ctx.textAlign = 'center';
      ctx.font = `800 14px ${font}`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#fbf7e9';
      ctx.fillStyle = P.player;
      const text = popup.combo > 1 ? `+${popup.points} · ${popup.combo}×` : `+${popup.points}`;
      ctx.strokeText(text, left, top);
      ctx.fillText(text, left, top);
    }
    this.floats = this.floats.filter(({ life }) => life > 0);
    ctx.restore();
  }
}
