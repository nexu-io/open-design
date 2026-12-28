import { PALETTE, RULES } from './config.js';

const WIDTH = 390;
const HEIGHT = 740;
const TILE = 299 / Math.max(RULES.columns, RULES.rows);
const BOARD = {
  x: (WIDTH - RULES.columns * TILE) / 2,
  y: 359.5 - RULES.rows * TILE / 2,
  width: RULES.columns * TILE,
  height: RULES.rows * TILE,
};
const { columns, rows } = RULES;
const centerOf = (index) => ({
  x: BOARD.x + (index % columns + 0.5) * TILE,
  y: BOARD.y + (Math.floor(index / columns) + 0.5) * TILE,
});

function rounded(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function gemSprite(color) {
  const sprite = surface(69, 69);
  const ctx = sprite.getContext('2d');
  ctx.scale(3, 3);
  ctx.shadowColor = color.deep;
  ctx.shadowBlur = 7;
  rounded(ctx, 1, 1, 21, 21, 4, color.deep);
  ctx.shadowBlur = 0;
  const face = ctx.createLinearGradient(0, 1, 5, 22);
  face.addColorStop(0, color.light);
  face.addColorStop(.27, color.face);
  face.addColorStop(.68, color.face);
  face.addColorStop(1, color.deep);
  rounded(ctx, 1.5, 1.3, 20, 19.5, 3.5, face);
  rounded(ctx, 3, 3, 17, 15.7, 2.6, null, '#ffffff32');
  rounded(ctx, 4.3, 3.3, 9.5, 1.7, 1, '#ffffffaa');
  rounded(ctx, 16.3, 4, 2.4, 1.1, 0.55, '#ffffff66');
  rounded(ctx, 4, 18.4, 15, 1.25, .6, '#07102331');
  return sprite;
}

export class Renderer {
  constructor(canvas, scene) {
    this.canvas = canvas;
    this.scene = scene;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.sprites = Object.fromEntries(Object.entries(PALETTE).map(([id, color]) => [id, gemSprite(color)]));
    this.backdrop = surface(1, 1);
    this.image = new Image();
    this.image.addEventListener('load', () => this.paintBackdrop());
    this.image.src = './assets/bg.jpg';
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.hover = -1;
    this.reset();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    this.width = width;
    this.height = height;
    this.scale = this.scene.getBoundingClientRect().width / WIDTH;
    this.left = (width - WIDTH * this.scale) / 2;
    this.top = (height - HEIGHT * this.scale) / 2;
    this.canvas.width = Math.max(1, Math.round(width * ratio));
    this.canvas.height = Math.max(1, Math.round(height * ratio));
    this.ratio = ratio;
    this.paintBackdrop();
  }

  paintBackdrop() {
    if (!this.width || !this.height) return;
    this.backdrop.width = this.canvas.width;
    this.backdrop.height = this.canvas.height;
    const ctx = this.backdrop.getContext('2d');
    const w = this.backdrop.width;
    const h = this.backdrop.height;
    const base = ctx.createLinearGradient(0, 0, w, h);
    base.addColorStop(0, '#192b4c');
    base.addColorStop(.52, '#0c152b');
    base.addColorStop(1, '#24193b');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    if (this.image.naturalWidth) {
      const scale = Math.max(w / this.image.naturalWidth, h / this.image.naturalHeight);
      const iw = this.image.naturalWidth * scale;
      const ih = this.image.naturalHeight * scale;
      ctx.drawImage(this.image, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    const light = ctx.createRadialGradient(w * .5, h * .43, 0, w * .5, h * .43, h * .54);
    light.addColorStop(0, '#304f8a75');
    light.addColorStop(.58, '#11213925');
    light.addColorStop(1, '#030713d9');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, w, h);
  }

  reset() {
    this.bursts = [];
    this.particles = [];
    this.labels = [];
    this.links = [];
    this.shake = 0;
    this.hover = -1;
  }

  hit(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const col = Math.floor(((clientX - rect.left - this.left) / this.scale - BOARD.x) / TILE);
    const row = Math.floor(((clientY - rect.top - this.top) / this.scale - BOARD.y) / TILE);
    return col >= 0 && col < columns && row >= 0 && row < rows ? row * columns + col : -1;
  }

  clear({ color, waves, points }) {
    const finish = this.time + Math.min(.36, .08 * (waves.length - 1));
    waves.forEach((group, wave) => {
      const delay = Math.min(.36, .08 * wave);
      if (wave && !this.motion.matches) {
        let nearest = Infinity;
        let link;
        for (const a of waves[0]) {
          const from = centerOf(a);
          for (const b of group) {
            const to = centerOf(b);
            const distance = Math.hypot(to.x - from.x, to.y - from.y);
            if (distance >= nearest) continue;
            nearest = distance;
            link = { from, to, color, start: this.time + delay - .04 };
          }
        }
        this.links.push(link);
      }
      group.forEach((index, order) => {
        const { x, y } = centerOf(index);
        const start = this.motion.matches ? this.time : this.time + delay + Math.min(.11, .007 * order);
        this.bursts.push({ x, y, start, color });
      });
    });
    const { x, y } = centerOf(waves[0][0]);
    this.labels.push({ x: Math.max(83, Math.min(WIDTH - 83, x)), y, start: finish, points, combo: waves.length });
    if (!this.motion.matches) this.shake = Math.min(5, 1.2 + waves.length * .85);
  }

  celebrate() {
    if (this.motion.matches) return;
    const palette = Object.keys(PALETTE);
    for (let i = 0; i < 100; i++) {
      const x = WIDTH * (.12 + Math.random() * .76);
      const y = HEIGHT * (.09 + Math.random() * .4);
      this.spark(x, y, palette[i % palette.length], this.time + Math.random() * .55, true);
    }
  }

  spark(x, y, color, start, confetti = false) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 24 + Math.random() * (confetti ? 180 : 150);
    this.particles.push({
      x, y, color, start, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      life: confetti ? .8 + Math.random() : .24 + Math.random() * .4,
      size: 1.5 + Math.random() * 4, spin: Math.random() * 12 - 6,
    });
  }

  advance(dt) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 24);
    this.bursts = this.bursts.filter((burst) => {
      const age = this.time - burst.start;
      if (!burst.emitted && age >= 0) {
        burst.emitted = true;
        if (!this.motion.matches) {
          for (let i = 0; i < 5; i++) this.spark(burst.x, burst.y, burst.color, this.time);
        }
      }
      return age < .21;
    });
    this.particles = this.particles.filter((particle) => this.time - particle.start < particle.life);
    this.labels = this.labels.filter((label) => this.time - label.start < .84);
    this.links = this.links.filter((link) => this.time - link.start < .19);
  }

  draw(game) {
    if (!this.scale) return;
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0);
    const factor = this.ratio * this.scale;
    ctx.setTransform(factor, 0, 0, factor, this.left * this.ratio, this.top * this.ratio);
    this.ambient(ctx);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.time * 145) * this.shake, Math.cos(this.time * 127) * this.shake * .55);
    this.board(ctx, game);
    this.effects(ctx);
    ctx.restore();
  }

  ambient(ctx) {
    const t = this.motion.matches ? 0 : this.time;
    ctx.fillStyle = '#a7edff';
    for (let i = 0; i < 35; i++) {
      const x = 9 + (i * 143.72) % 373;
      const y = 30 + ((i * 112.71 - t * (4 + i % 6)) % 680 + 680) % 680;
      ctx.globalAlpha = .16 + .21 * (1 + Math.sin(t * 1.7 + i * 2)) / 2;
      ctx.fillRect(x, y, i % 8 === 0 ? 2 : 1, i % 8 === 0 ? 2 : 1);
    }
    ctx.globalAlpha = 1;
  }

  board(ctx, game) {
    const { x, y, width, height } = BOARD;
    ctx.shadowColor = '#050818';
    ctx.shadowBlur = 18;
    rounded(ctx, x - 9, y - 9, width + 18, height + 18, 14, '#080f22e8', '#90baff59');
    ctx.shadowBlur = 0;
    rounded(ctx, x - 4, y - 4, width + 8, height + 8, 8, '#111e36', '#95c5ff20');
    ctx.fillStyle = '#92f8e5a3';
    for (const dx of [x - 2, x + width - 15]) {
      ctx.fillRect(dx, y - 9, 17, 2);
      ctx.fillRect(dx, y + height + 7, 17, 2);
    }
    const title = game.phase === 'title';
    game.board.forEach((color, index) => {
      const { x: cx, y: cy } = centerOf(index);
      ctx.fillStyle = '#8eb6f017';
      ctx.fillRect(cx, cy, 1.1, 1.1);
      if (!color) return;
      ctx.drawImage(this.sprites[color], cx - TILE / 2, cy - TILE / 2, TILE, TILE);
      const flash = title && !this.motion.matches
        ? Math.max(0, 1 - Math.abs((this.time * 4 % 38) - (index % columns + Math.floor(index / columns))) * .72) : 0;
      const hovered = this.hover === index && game.phase === 'playing';
      if (flash || hovered) {
        ctx.globalAlpha = hovered ? .85 : flash * .5;
        rounded(ctx, cx - 9.7, cy - 10, 19.4, 19.4, 3, null, '#eaffff');
        ctx.globalAlpha = 1;
      }
    });
  }

  effects(ctx) {
    for (const burst of this.bursts) {
      const age = this.time - burst.start;
      const scale = age < 0 || this.motion.matches ? 1 : 1 + age * 3;
      ctx.globalAlpha = age < 0 ? 1 : Math.max(0, 1 - age / .21);
      const size = TILE * scale;
      ctx.drawImage(this.sprites[burst.color], burst.x - size / 2, burst.y - size / 2, size, size);
      if (age >= 0 && !this.motion.matches) {
        rounded(ctx, burst.x - size / 2, burst.y - size / 2, size, size, 4, null, PALETTE[burst.color].light);
      }
    }
    for (const { from, to, color, start } of this.links) {
      const age = this.time - start;
      if (age < 0) continue;
      ctx.save();
      ctx.globalAlpha = 1 - age / .19;
      ctx.strokeStyle = PALETTE[color].light;
      ctx.shadowColor = PALETTE[color].face;
      ctx.shadowBlur = 11;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo((from.x + to.x) / 2 + 3, (from.y + to.y) / 2 - 5);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      ctx.restore();
    }
    for (const particle of this.particles) {
      const age = this.time - particle.start;
      if (age < 0) continue;
      ctx.save();
      ctx.translate(particle.x + particle.vx * age, particle.y + particle.vy * age + 135 * age * age);
      ctx.rotate(particle.spin * age);
      ctx.globalAlpha = 1 - age / particle.life;
      ctx.fillStyle = PALETTE[particle.color].light;
      ctx.fillRect(-particle.size / 2, -particle.size / 2, particle.size, particle.size * .78);
      ctx.restore();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const label of this.labels) {
      const age = this.time - label.start;
      if (age < 0) continue;
      const y = label.y - 16 - (this.motion.matches ? 0 : age * 50);
      const chained = label.combo > 1;
      ctx.globalAlpha = Math.min(1, (0.84 - age) / .21);
      ctx.font = '900 16px system-ui';
      const caption = chained ? `CHAIN ×${label.combo}  +${label.points}` : `+${label.points}`;
      const width = ctx.measureText(caption).width + 20;
      rounded(ctx, label.x - width / 2, y - 13, width, 26, 6, '#081a2aef', chained ? '#9dffe4aa' : '#bbcfff66');
      ctx.fillStyle = chained ? '#baffea' : '#e3eeff';
      ctx.fillText(caption, label.x, y);
    }
    ctx.textBaseline = 'alphabetic';
    ctx.globalAlpha = 1;
  }
}
