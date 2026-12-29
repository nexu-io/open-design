import { FIELD, PALETTE, clamp, payoutMultiplier } from './config.js';

const { width, height, left, right, gate, floor, pegRadius, ballRadius } = FIELD;
const center = width / 2;
const hues = [PALETTE.mint, PALETTE.lavender, PALETTE.amber];
const rgbHues = ['131,243,210', '182,150,255', '255,213,137'];
const slotStyles = [
  { top: '#593956', base: '#30223d', ink: '#ffd6aa', lit: '#ffd589' },
  { top: '#48386d', base: '#261d43', ink: '#e9d7ff', lit: '#b696ff' },
  { top: '#224448', base: '#162b35', ink: '#baf9e8', lit: '#83f3d2' },
];

function vertical(ctx, y, h, start, end) {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, start);
  g.addColorStop(1, end);
  return g;
}

function box(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function dot(ctx, x, y, radius, fill) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, x, y, endX, endY, stroke, lineWidth = 1) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(endX, endY);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.lineWidth = 1;
}

function text(ctx, value, x, y, size, fill, weight = 700, align = 'center') {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.fillStyle = fill;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

function slotStyle(level, index) {
  const value = level.slots[index];
  if (value === Math.max(...level.slots)) return slotStyles[0];
  return value >= Math.max(...level.slots) * 0.48 ? slotStyles[1] : slotStyles[2];
}

export class BoardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.staticLayer = document.createElement('canvas');
    this.background = new Image();
    this.background.onload = () => { this.cachedPegs = null; };
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.pulse = 0;
    this.time = 0;
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
  }

  clear() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
    this.pulse = 0;
  }

  react(event) {
    if (event.type === 'drop') this.pulse = 1;
    if (event.type === 'peg' && event.power > 120 && !this.motion.matches) {
      this.burst(event.x, event.y, PALETTE.lavender, 2, 42);
    }
    if (event.type !== 'land') return;
    const special = event.combo || event.jackpot;
    const color = event.combo ? PALETTE.pink : event.jackpot ? PALETTE.amber : PALETTE.mint;
    if (!this.motion.matches) {
      this.burst(event.x, event.y - 6, color, special ? 24 : 10, special ? 235 : 140);
      if (special) this.shake = 0.23;
    }
    this.popups.push({ x: clamp(event.x, 94, width - 94), y: event.y - 67, payout: event.payout,
      tag: event.combo ? '5-MARBLE COMBO' : event.jackpot ? 'JACKPOT' : '', color, age: 0 });
    if (this.popups.length > 12) this.popups.shift();
  }

  burst(x, y, color, count, power) {
    for (let i = 0; i < count && this.particles.length < 220; i++) {
      const angle = Math.random() * Math.PI;
      const speed = power * (0.25 + Math.random() * 0.75);
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: -Math.sin(angle) * speed,
        life: 0.26 + Math.random() * 0.42, size: 1.2 + Math.random() * 2.8, color });
    }
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(bounds.width * scale));
    const h = Math.max(1, Math.round(bounds.height * scale));
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = this.staticLayer.width = w;
    this.canvas.height = this.staticLayer.height = h;
    this.cachedPegs = null;
  }

  drawStatic(game) {
    const ctx = this.staticLayer.getContext('2d');
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    ctx.fillStyle = vertical(ctx, 0, height, '#201b36', '#100e21');
    ctx.fillRect(0, 0, width, height);
    if (this.background.naturalWidth) {
      const scale = Math.max(width / this.background.naturalWidth, height / this.background.naturalHeight);
      const w = this.background.naturalWidth * scale;
      const h = this.background.naturalHeight * scale;
      ctx.globalAlpha = 0.75;
      ctx.drawImage(this.background, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const glow = ctx.createRadialGradient(center, 160, 12, center, 190, 410);
    glow.addColorStop(0, '#8b5be545');
    glow.addColorStop(0.65, '#4e346c35');
    glow.addColorStop(1, '#100c2110');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    box(ctx, 16, 14, 688, 474, 27, '#110c2229', '#a892e340');
    box(ctx, 23, 21, 674, 460, 21, null, '#c2aff117');
    for (let x = 44; x <= right - 8; x += 16) {
      for (let y = 83; y < gate - 8; y += 16) dot(ctx, x, y, 0.7, '#d4c1ff24');
    }
    line(ctx, left - 3, 65, left - 3, floor - 6, '#433560', 5);
    line(ctx, right + 3, 65, right + 3, floor - 6, '#433560', 5);
    line(ctx, left - 4, 90, left - 4, gate - 14, '#ab75ff80', 1.5);
    line(ctx, right + 4, 90, right + 4, gate - 14, '#72ead278', 1.5);
    line(ctx, left + 1, 68, right - 1, 68, '#d3aaff42');
    line(ctx, left + 1, 69, right - 1, 69, '#10091c');
    for (let x = left + 10; x < right; x += 12) line(ctx, x, 65, x, 68, '#d2b8ff47');
    for (const peg of game.pegs) this.peg(ctx, peg);

    const slotWidth = (right - left) / game.level.slots.length;
    game.level.slots.forEach((value, index) => {
      const x = left + index * slotWidth;
      const style = slotStyle(game.level, index);
      box(ctx, x + 2, gate, slotWidth - 4, 68, 8, vertical(ctx, gate, 68, style.top, style.base), '#d4b9ff31');
      box(ctx, x + 7, gate + 6, slotWidth - 14, 14, 4, '#100d23a0');
      line(ctx, x + 12, gate + 10, x + slotWidth - 12, gate + 10, style.lit + '71');
      text(ctx, `$${Math.round(value * payoutMultiplier(game.upgrades.value))}`, x + slotWidth / 2, gate + 42, 19, style.ink, 800);
      box(ctx, x + 15, gate + 59, slotWidth - 30, 2, 1, style.lit + '72');
    });
  }

  peg(ctx, peg) {
    const { x, y, row } = peg;
    dot(ctx, x, y + 1.5, pegRadius + 3.6, '#0b091aa9');
    dot(ctx, x, y, pegRadius + 2.1, '#9887c150');
    const g = ctx.createRadialGradient(x - 2, y - 2.5, 0.3, x, y, pegRadius + 1);
    g.addColorStop(0, '#fffcff');
    g.addColorStop(0.3, row % 3 === 1 ? '#bae2e1' : '#d7c6ff');
    g.addColorStop(0.65, row % 3 === 1 ? '#527b8c' : '#7970a7');
    g.addColorStop(1, '#443959');
    dot(ctx, x, y, pegRadius, g);
    dot(ctx, x - 1.8, y - 2.1, 1, '#ffffffd9');
  }

  marble(ctx, x, y, radius, hue) {
    const halo = ctx.createRadialGradient(x, y, radius * 0.5, x, y, radius * 2.7);
    halo.addColorStop(0, `rgba(${rgbHues[hue]},.6)`);
    halo.addColorStop(1, `rgba(${rgbHues[hue]},0)`);
    dot(ctx, x, y, radius * 2.7, halo);
    const shell = ctx.createRadialGradient(x - radius * 0.38, y - radius * 0.52, 0, x, y, radius * 1.1);
    shell.addColorStop(0, '#ffffff');
    shell.addColorStop(0.31, hues[hue]);
    shell.addColorStop(0.71, ['#42b69a', '#8560da', '#d79249'][hue]);
    shell.addColorStop(1, ['#275169', '#47357b', '#6d3b55'][hue]);
    dot(ctx, x, y, radius, shell);
    dot(ctx, x - radius * 0.31, y - radius * 0.42, radius * 0.2, '#ffffffdd');
  }

  launcher(ctx, x, preview) {
    const label = preview ? 'LAUNCH TRACK' : 'DROP POINT';
    const light = this.pulse > 0 ? '#bbffe9' : PALETTE.mint;
    const labelX = x < 221 ? width - 190 : 49;
    box(ctx, labelX, 30, 141, 21, 5, '#1a142a', '#bb9be443');
    dot(ctx, labelX + 12, 40.5, 2.4, light);
    text(ctx, label, labelX + 21, 41, 11, '#c2b3db', 750, 'left');
    box(ctx, x - 22, 30, 44, 36, 9, vertical(ctx, 30, 36, '#372855', '#1a172e'), '#a885e3');
    box(ctx, x - 17, 35, 34, 26, 7, '#171527', '#c5a5ff3c');
    this.marble(ctx, x, 47, 8 + this.pulse * 2, 0);
    ctx.beginPath();
    ctx.moveTo(x - 5, 69);
    ctx.lineTo(x + 5, 69);
    ctx.lineTo(x, 76);
    ctx.fillStyle = light;
    ctx.fill();
  }

  render(game, dt, preview = false) {
    if (this.cachedPegs !== game.pegs || this.cachedValue !== game.upgrades.value) {
      if (this.staticLayer.width !== this.canvas.width || this.staticLayer.height !== this.canvas.height) {
        this.staticLayer.width = this.canvas.width;
        this.staticLayer.height = this.canvas.height;
      }
      this.drawStatic(game);
      this.cachedPegs = game.pegs;
      this.cachedValue = game.upgrades.value;
    }
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#151024';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const jitter = this.motion.matches ? 0 : this.shake * 11;
    const dx = (Math.random() - 0.5) * jitter;
    const dy = (Math.random() - 0.5) * jitter;
    ctx.drawImage(this.staticLayer, dx, dy);
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, dx, dy);
    this.pulse = Math.max(0, this.pulse - dt * 3.6);
    this.shake = Math.max(0, this.shake - dt);
    this.time += dt;
    for (const peg of game.pegs) {
      if (peg.flash <= 0) continue;
      ctx.globalAlpha = peg.flash * 0.7;
      dot(ctx, peg.x, peg.y, pegRadius + 3.5, '#ad83ff73');
      dot(ctx, peg.x, peg.y, pegRadius + 0.4, '#f1dfff');
    }
    const slotWidth = (right - left) / game.level.slots.length;
    game.slotFlashes.forEach((flash, i) => {
      if (flash <= 0) return;
      ctx.globalAlpha = Math.min(1, flash * 0.57);
      const color = slotStyle(game.level, i).lit;
      box(ctx, left + i * slotWidth + 3, gate + 1, slotWidth - 6, 66, 7, color + '53', color);
    });
    ctx.globalAlpha = 1;
    const guide = preview && !this.motion.matches ? center + Math.sin(this.time * 1.65) * 107 : game.aim;
    this.launcher(ctx, guide, preview);
    for (const ball of game.balls) {
      if (!this.motion.matches) ball.trail.forEach((point, i) => {
        ctx.globalAlpha = 0.28 * (1 - i / ball.trail.length);
        dot(ctx, point.x, point.y, ballRadius * (0.77 - i * 0.11), hues[ball.hue]);
      });
      ctx.globalAlpha = 1;
      this.marble(ctx, ball.x, ball.y, ballRadius, ball.hue);
    }
    this.effects(ctx, dt);
  }

  effects(ctx, dt) {
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 360;
      ctx.globalAlpha = clamp(p.life * 3, 0, 1);
      dot(ctx, p.x, p.y, p.size, p.color);
    }
    this.popups = this.popups.filter(p => p.age < 1.45);
    for (const p of this.popups) {
      p.age += dt;
      const y = p.y - (this.motion.matches ? 0 : Math.min(p.age / 1.1, 1) * 67);
      ctx.globalAlpha = clamp((1.45 - p.age) * 2.6, 0, 1);
      box(ctx, p.x - (p.tag ? 65 : 37), y - (p.tag ? 20 : 17), p.tag ? 130 : 74, p.tag ? 48 : 34, 10,
        '#181128f2', p.color + 'a0');
      text(ctx, `+$${p.payout}`, p.x, y - (p.tag ? 4 : 0), 20, p.color, 850);
      if (p.tag) text(ctx, p.tag, p.x, y + 16, 11, '#f8e9ff', 800);
    }
    ctx.globalAlpha = 1;
  }
}
