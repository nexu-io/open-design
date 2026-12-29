import { PALETTE, SHOWCASE } from './config.js';

const rounded = (ctx, x, y, w, h, radius) => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
};

function gradient(ctx, y, height, stops) {
  const fill = ctx.createLinearGradient(0, y, 0, y + height);
  for (const [position, color] of stops) fill.addColorStop(position, color);
  return fill;
}

function tileTexture(colors) {
  const [light, middle, dark, edge] = colors;
  const layer = document.createElement('canvas');
  layer.width = layer.height = 180;
  const ctx = layer.getContext('2d');
  ctx.scale(2, 2);
  ctx.shadowColor = '#081a1299';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 4;
  rounded(ctx, 5, 4, 80, 79, 12);
  ctx.fillStyle = edge;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = gradient(ctx, 4, 74, [[0, light], [0.40, middle], [1, dark]]);
  rounded(ctx, 5, 3, 80, 74, 11);
  ctx.fill();
  ctx.save();
  ctx.clip();
  for (let index = 0; index < 20; index++) {
    const y = 10 + index * 3.7;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(28, y + Math.sin(index * 2.1) * 10, 52, y + 8, 92, y - 3);
    ctx.strokeStyle = index % 2 ? '#60371b16' : '#fff6cc36';
    ctx.lineWidth = index % 3 === 0 ? 1.7 : 0.6;
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = '#fff7d9a6';
  ctx.lineWidth = 1.2;
  rounded(ctx, 7, 5, 76, 69, 9);
  ctx.stroke();
  ctx.strokeStyle = '#6a492832';
  rounded(ctx, 11, 9, 68, 61, 7);
  ctx.stroke();
  return layer;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.textures = Object.fromEntries(['wood', 'jade', 'rose'].map(name => [name, tileTexture(PALETTE[name])]));
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.cells = [];
    this.particles = [];
    this.popups = [];
    this.pulse = new Map();
    this.clock = 0;
    this.shake = 0;
    this.ambient = Array.from({ length: 28 }, (_, index) => ({
      x: ((index * 79 + 17) % 271) / 271,
      y: ((index * 41 + 29) % 199) / 199,
      phase: index * 2.4,
      size: index % 5 === 0 ? 2.2 : 1.15,
    }));
  }

  resize(anchor, count, title) {
    const bounds = this.canvas.getBoundingClientRect();
    const position = anchor.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.width = bounds.width;
    this.height = bounds.height;
    this.dpr = dpr;
    const pixelsWide = Math.max(1, Math.round(this.width * dpr));
    const pixelsHigh = Math.max(1, Math.round(this.height * dpr));
    if (pixelsWide !== this.canvas.width) this.canvas.width = pixelsWide;
    if (pixelsHigh !== this.canvas.height) this.canvas.height = pixelsHigh;
    this.cols = title || count <= 16 ? 4 : count / 4;
    const rows = Math.ceil(count / this.cols);
    const cell = Math.min((position.width - 10) / this.cols, (position.height - 8) / rows, title ? 80 : 91);
    const size = Math.max(1, cell);
    const centerX = position.left - bounds.left + position.width / 2;
    const centerY = position.top - bounds.top + position.height / 2;
    this.cells = Array.from({ length: count }, (_, index) => {
      const row = Math.floor(index / this.cols);
      const column = index % this.cols;
      const rowCount = Math.min(this.cols, count - row * this.cols);
      return {
        x: centerX + (column - (rowCount - 1) / 2) * size,
        y: centerY + (row - (rows - 1) / 2) * size,
        size,
      };
    });
    this.frame = { x: centerX - this.cols * size / 2 - 4, y: centerY - rows * size / 2 - 4,
      width: this.cols * size + 8, height: rows * size + 8 };
  }

  hit(x, y) {
    return this.cells.findIndex(cell => Math.abs(x - cell.x) <= cell.size / 2 &&
      Math.abs(y - cell.y) <= cell.size / 2);
  }

  resetEffects() {
    this.particles = [];
    this.popups = [];
    this.pulse.clear();
    this.shake = 0;
  }

  effect(event) {
    if (event.type === 'start') this.resetEffects();
    if (event.type === 'tap') this.pulse.set(event.id, 0.19);
    if (event.type === 'miss') this.shake = 0.27;
    if (event.type !== 'match') return;
    const origins = event.ids.map(id => this.cells[id]).filter(Boolean);
    if (!origins.length) return;
    for (const cell of origins) {
      if (this.motion.matches) break;
      for (let index = 0; index < 11; index++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 30 + Math.random() * 120;
        this.particles.push({
          x: cell.x, y: cell.y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 35,
          life: .45 + Math.random() * .34, size: 1.5 + Math.random() * 3,
          color: [PALETTE.gold, PALETTE.cream, '#c6dea6'][index % 3],
        });
      }
    }
    this.popups.push({
      x: this.width / 2, y: Math.min(...origins.map(cell => cell.y - cell.size / 4)),
      text: event.combo > 1 ? `+${event.points}  ×${event.combo} combo` : `+${event.points}`,
      life: 1,
    });
  }

  background(title) {
    const { ctx, width, height, image } = this;
    ctx.fillStyle = gradient(ctx, 0, height, [[0, '#466e5c'], [.48, '#90a079'], [1, '#284433']]);
    ctx.fillRect(0, 0, width, height);
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(ctx, 0, height, [
      [0, '#131f1be8'], [.29, '#1c392fe0'], [.58, title ? '#314c36a8' : '#304839cc'],
      [.81, '#233d31a6'], [1, '#10271fec'],
    ]);
    ctx.fillRect(0, 0, width, height);
    const light = ctx.createRadialGradient(width * .5, height * .53, 8, width * .5, height * .53, width * .69);
    light.addColorStop(0, '#f7d89745');
    light.addColorStop(1, '#e3c98a00');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, width, height);
    const time = this.motion.matches ? 0 : this.clock;
    for (const mote of this.ambient) {
      const x = mote.x * width + Math.sin(time * .62 + mote.phase) * 13;
      const y = (mote.y * height - time * 8 % height + height) % height;
      ctx.globalAlpha = 0.26 + Math.sin(time * 1.2 + mote.phase) * .19;
      ctx.fillStyle = PALETTE.cream;
      ctx.beginPath();
      ctx.arc(x, y, mote.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawTile(cell, char, { tone = 'wood', angle = 0, scale = 1, badge = 0, focus = false } = {}) {
    const { ctx } = this;
    const size = cell.size * scale;
    ctx.save();
    ctx.translate(cell.x, cell.y);
    ctx.rotate(angle);
    ctx.drawImage(this.textures[tone], -size / 2, -size / 2, size, size);
    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${size * .43}px system-ui, sans-serif`;
    ctx.fillText(char, 0, -size * .036);
    if (focus) {
      ctx.strokeStyle = PALETTE.cream;
      ctx.lineWidth = 2;
      rounded(ctx, -size * .445, -size * .47, size * .89, size * .89, size * .12);
      ctx.stroke();
    }
    if (badge) {
      ctx.beginPath();
      ctx.arc(size * .31, -size * .32, size * .1, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.deep;
      ctx.fill();
      ctx.font = `700 ${size * .123}px system-ui, sans-serif`;
      ctx.fillStyle = PALETTE.cream;
      ctx.fillText(badge, size * .31, -size * .32);
    }
    ctx.restore();
  }

  drawBoard(game, selectedFocus) {
    const { ctx, frame } = this;
    rounded(ctx, frame.x, frame.y, frame.width, frame.height, 18);
    ctx.fillStyle = gradient(ctx, frame.y, frame.height, [[0, '#12271fe5'], [1, '#304d3bea']]);
    ctx.fill();
    ctx.strokeStyle = '#d5e2b650';
    ctx.lineWidth = 1;
    ctx.stroke();
    for (const tile of game.tiles) {
      const cell = this.cells[tile.id];
      if (!cell) continue;
      if (tile.cleared) {
        const size = cell.size * .79;
        rounded(ctx, cell.x - size / 2, cell.y - size / 2, size, size, 8);
        ctx.fillStyle = '#10241d62';
        ctx.fill();
        ctx.strokeStyle = '#d5e2b61f';
        ctx.stroke();
        continue;
      }
      const selected = game.selection.indexOf(tile.id) + 1;
      const hint = game.reveal.indexOf(tile.id) + 1;
      const bump = this.motion.matches ? 0 : this.pulse.get(tile.id) || 0;
      this.drawTile(cell, tile.char, {
        tone: selected && game.invalid ? 'rose' : selected || hint ? 'jade' : 'wood',
        scale: 1 + bump * .27,
        badge: selected || hint,
        focus: selectedFocus === tile.id,
      });
    }
  }

  drawShowcase() {
    const time = this.motion.matches ? 0 : this.clock;
    SHOWCASE.forEach(({ char, angle, x, y }, index) => {
      const cell = this.cells[y * this.cols + x];
      if (!cell) return;
      const float = this.motion.matches ? 0 : Math.sin(time * 1.85 + index * .67) * (y ? 3.8 : 2.5);
      this.drawTile({ ...cell, y: cell.y + float }, char, {
        angle, tone: y ? 'wood' : 'jade',
      });
    });
  }

  drawEffects(dt) {
    const { ctx } = this;
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.dx * dt;
      p.y += p.dy * dt;
      p.dy += dt * 175;
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.life * 5);
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.restore();
    }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const popup of this.popups) {
      popup.life -= dt;
      if (!this.motion.matches) popup.y -= dt * 34;
      ctx.globalAlpha = Math.max(0, Math.min(1, popup.life * 2.5));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '800 18px system-ui, sans-serif';
      ctx.strokeStyle = PALETTE.deep;
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeText(popup.text, popup.x, popup.y);
      ctx.fillStyle = PALETTE.cream;
      ctx.fillText(popup.text, popup.x, popup.y);
    }
    this.popups = this.popups.filter(p => p.life > 0);
    ctx.globalAlpha = 1;
  }

  render(game, dt, focus) {
    if (!this.frame) return;
    const { ctx } = this;
    this.clock += dt;
    this.shake = Math.max(0, this.shake - dt);
    for (const [id, time] of this.pulse) {
      if (time <= dt) this.pulse.delete(id);
      else this.pulse.set(id, time - dt);
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.background(game.phase === 'title');
    if (game.phase === 'title') {
      this.drawShowcase();
      return;
    }
    ctx.save();
    if (this.shake && !this.motion.matches) ctx.translate(Math.sin(this.shake * 94) * this.shake * 31, 0);
    this.drawBoard(game, focus);
    this.drawEffects(dt);
    ctx.restore();
  }
}
