import { ART } from './config.js';

const WIDTH = 400;
const TAU = Math.PI * 2;
const FONT = 'system-ui, sans-serif';
const SERIF = 'ui-serif, "Songti SC", SimSun, serif';

function ring(ctx, x, y, radius, color, width = 1) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function diamond(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.fill();
}

function vertical(ctx, y, height, colors) {
  const gradient = ctx.createLinearGradient(0, y, 0, y + height);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function round(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function text(ctx, content, x, y, font, color) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(content, x, y);
}

export function geometry(board, height) {
  const size = Math.min(58, 344 / board.width, height * 0.335 / board.height);
  const left = (WIDTH - board.width * size) / 2;
  const top = height * 0.444 - board.height * size / 2;
  const columns = Math.min(board.tray.length, 6);
  const tile = Math.min(50, height * 0.058);
  const gap = 6;
  const rows = Math.ceil(board.tray.length / columns);
  const trayTop = height * 0.735;
  const cells = board.cells.map(cell => ({
    item: cell, x: left + cell.x * size + 1.5, y: top + cell.y * size + 1.5, size: size - 3,
  }));
  const tiles = board.tray.map((item, index) => {
    const row = Math.floor(index / columns);
    const count = Math.min(columns, board.tray.length - row * columns);
    return {
      item, x: (WIDTH - count * (tile + gap) + gap) / 2 + index % columns * (tile + gap),
      y: trayTop + row * (tile + gap), size: tile,
    };
  });
  return { cells, tiles, trayTop, trayBottom: trayTop + rows * (tile + gap) - gap, height, width: WIDTH };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.image = new Image();
    this.image.onload = () => this.paintBackdrop();
    this.image.src = './assets/bg.jpg';
    this.time = 0;
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.flash = null;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.motes = Array.from({ length: 30 }, (_, index) => ({
      x: (index * 157.37) % WIDTH, y: (index * 107.43) % 800,
      size: 0.65 + (index % 4) * 0.43, speed: 7 + index % 9, angle: index * 2.4,
    }));
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.height = height * WIDTH / width;
    this.canvas.width = this.backdrop.width = Math.round(width * ratio);
    this.canvas.height = this.backdrop.height = Math.round(height * ratio);
    this.scale = this.canvas.width / WIDTH;
    this.paintBackdrop();
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    const h = this.height;
    if (!h) return;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.fillStyle = vertical(ctx, 0, h, [ART.ink, ART.jade, '#091f1b']);
    ctx.fillRect(0, 0, WIDTH, h);

    if (this.image.naturalWidth) {
      const scale = Math.max(WIDTH / this.image.naturalWidth, h / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const imageHeight = this.image.naturalHeight * scale;
      ctx.globalAlpha = 0.47;
      ctx.drawImage(this.image, (WIDTH - w) / 2, (h - imageHeight) / 2, w, imageHeight);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = vertical(ctx, 0, h, ['#061e1bd9', '#092a246c', '#092a249b', '#061c19f5']);
    ctx.fillRect(0, 0, WIDTH, h);
    const glow = ctx.createRadialGradient(200, h * 0.3, 15, 200, h * 0.3, 250);
    glow.addColorStop(0, '#efc27126');
    glow.addColorStop(1, '#071e1b00');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, WIDTH, h);
    ctx.strokeStyle = '#eac78340';
    ctx.strokeRect(12.5, 12.5, WIDTH - 25, h - 25);
    ctx.strokeStyle = '#eac78321';
    ctx.strokeRect(17.5, 17.5, WIDTH - 35, h - 35);
    for (const x of [13, WIDTH - 13]) {
      for (const y of [13, h - 13]) diamond(ctx, x, y, 4.5, '#c79e62');
    }
  }

  seal(ctx, y, radius, victory = false) {
    const x = WIDTH / 2;
    const pulse = this.reduced.matches ? 0 : Math.sin(this.time * 1.3) * 2;
    const glow = ctx.createRadialGradient(x, y, radius * 0.2, x, y, radius * 1.92);
    glow.addColorStop(0, '#f0c67552');
    glow.addColorStop(1, '#f0c67500');
    ctx.fillStyle = glow;
    ctx.fillRect(x - radius * 2, y - radius * 2, radius * 4, radius * 4);
    ring(ctx, x, y, radius + 19 + pulse, '#edcb7950');
    ring(ctx, x, y, radius + 12, '#edcb7970');
    for (let i = 0; i < 32; i++) {
      const angle = i * TAU / 32;
      const r = radius + 25 + pulse;
      diamond(ctx, x + Math.cos(angle) * r, y + Math.sin(angle) * r, i % 8 === 0 ? 3 : 1.15, '#eac783ad');
    }

    ctx.shadowColor = '#061916ed';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    const metal = vertical(ctx, y - radius, radius * 2, ['#fff1ba', '#a9743d', '#e9c783', '#855731']);
    ctx.fillStyle = metal;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    ctx.beginPath();
    ctx.arc(x, y, radius - 5, 0, TAU);
    ctx.fillStyle = vertical(ctx, y - radius, radius * 2, ['#416456', '#1b4639', '#102d26']);
    ctx.fill();
    ring(ctx, x, y, radius - 9, '#ffe2a690');
    ring(ctx, x, y, radius - 13, '#d4ac6259');
    for (const sign of [-1, 1]) {
      diamond(ctx, x + sign * radius * 0.72, y, 4, '#d8b771');
      for (let i = 0; i < 3; i++) {
        const lineY = y - 10 + i * 10;
        ctx.strokeStyle = '#d8b771a0';
        ctx.beginPath();
        ctx.moveTo(x + sign * (radius + 31), lineY);
        ctx.quadraticCurveTo(x + sign * (radius + 49), lineY - 6, x + sign * (radius + 60 - i * 5), lineY);
        ctx.stroke();
      }
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.08);
    const side = radius * 1.06;
    const offset = side / 2;
    ctx.shadowColor = '#071a17';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 5;
    round(ctx, -offset, -offset, side, side, radius * 0.11,
      vertical(ctx, -offset, side, ['#d67456', '#a43d2f', '#66251e']), '#ffd5a2');
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    ctx.strokeStyle = '#ffd3989c';
    ctx.strokeRect(-offset + 5, -offset + 5, side - 10, side - 10);
    text(ctx, victory ? '榜' : '状', 0, 1, `700 ${side * 0.7}px ${SERIF}`, '#fff0c6');
    ctx.restore();
  }

  reset() {
    this.flash = null;
    this.shake = 0;
    this.particles.length = 0;
    this.popups.length = 0;
  }

  effects(events, layout) {
    for (const event of events) {
      const cell = layout.cells.find(box => box.item === event.cell);
      if (event.type === 'wrong') {
        this.flash = { cell: event.cell, tile: event.tile, until: this.time + 0.46 };
        this.shake = this.reduced.matches ? 0 : 5;
        continue;
      }
      if (!cell || !['correct', 'hint'].includes(event.type)) continue;
      const x = cell.x + cell.size / 2;
      const y = cell.y + cell.size / 2;
      const color = event.type === 'hint' ? ART.mint : ART.glint;
      this.popups.push({
        x, y, age: 0, color,
        label: event.type === 'hint' ? '提示' : `+${event.points}${event.streak > 1 ? ` · ${event.streak} 连对` : ''}`,
      });
      const count = this.reduced.matches ? 0 : event.solved ? 22 : 11;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const speed = 35 + 96 * Math.random();
        const life = 0.4 + 0.45 * Math.random();
        this.particles.push({
          x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 32,
          life, max: life, size: 1 + 2 * Math.random(), color: i % 3 ? color : ART.cinnabar,
        });
      }
    }
  }

  render(game, layout, dt) {
    const ctx = this.ctx;
    const h = this.height;
    const reduced = this.reduced.matches;
    this.time += dt;
    this.shake *= Math.exp(-14 * dt);
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, WIDTH, h);
    if (!reduced) this.motes.forEach(mote => {
      const y = ((mote.y - this.time * mote.speed) % h + h) % h;
      const x = mote.x + Math.sin(this.time * 0.65 + mote.angle) * 12;
      ctx.globalAlpha = 0.22 + 0.18 * Math.sin(this.time + mote.angle);
      diamond(ctx, x, y, mote.size, ART.glint);
    });
    ctx.globalAlpha = 1;

    if (game.phase === 'title') {
      this.seal(ctx, h * 0.285, Math.min(66, h * 0.092));
      return;
    }
    ctx.save();
    ctx.translate(Math.sin(this.time * 88) * this.shake, 0);
    this.drawBoard(ctx, game, layout);
    this.drawTray(ctx, layout);
    ctx.restore();

    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.vy += 102 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      diamond(ctx, p.x, p.y, p.size, p.color);
    }
    this.popups = this.popups.filter(p => p.age < 1.05);
    for (const p of this.popups) {
      p.age += dt;
      ctx.globalAlpha = Math.max(0, 1 - p.age / 1.05);
      ctx.shadowColor = ART.ink;
      ctx.shadowBlur = 6;
      text(ctx, p.label, Math.max(45, Math.min(355, p.x)), p.y - 13 - (reduced ? 0 : p.age * 40), `800 17px ${FONT}`, p.color);
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  drawBoard(ctx, game, { cells, height }) {
    const y = height * 0.267;
    const h = height * 0.357;
    round(ctx, 20, y, 360, h, 15, vertical(ctx, y, h, ['#0b2925d9', '#071e1be8', '#12332ce3']), '#d9af666b');
    const light = ctx.createRadialGradient(200, y + h / 2, 10, 200, y + h / 2, 154);
    light.addColorStop(0, '#a4c79416');
    light.addColorStop(1, '#a4c79400');
    round(ctx, 22, y + 2, 356, h - 4, 14, light);
    for (const x of [31, 369]) for (const cy of [y + 11, y + h - 11]) diamond(ctx, x, cy, 2.5, '#e1ba78a6');

    const active = game.board.words[game.clueIndex];
    for (const { item, x, y: top, size } of cells) {
      const selected = game.selected === item && !item.solved;
      const inWord = active.cells.includes(item);
      const wrong = this.flash?.cell === item && this.flash.until > this.time;
      const filled = !item.blank || item.solved;
      const colors = wrong ? ['#6b342e', '#3d211d'] : item.solved ? ['#d6ecc4', '#79a885']
        : filled ? ['#faeac8', '#cfaf7a'] : inWord ? ['#376455', '#23463b'] : ['#254f43', '#172f29'];
      const edge = wrong ? '#ff916b' : selected ? ART.glint : filled ? '#fff0bf9e' : '#b6bf8574';
      if (selected) {
        ctx.shadowBlur = 14;
        ctx.shadowColor = wrong ? '#bd503b' : '#f6ce78a0';
      }
      round(ctx, x, top + 2, size, size, 5, '#071b17c4');
      round(ctx, x, top, size, size, 5, vertical(ctx, top, size, colors), edge);
      ctx.shadowBlur = 0;
      round(ctx, x + 4, top + 3, size - 8, 1.25, 0.6, '#fff6d761');
      if (filled) {
        text(ctx, item.char, x + size / 2, top + size * 0.54, `700 ${Math.min(32, size * 0.62)}px ${SERIF}`, '#202f25');
      } else {
        diamond(ctx, x + size / 2, top + size / 2, selected ? 4 : 2.5, selected ? ART.glint : '#becb9a85');
      }
    }
  }

  drawTray(ctx, { tiles }) {
    for (const { item, x, y, size } of tiles) {
      const error = this.flash?.tile === item && this.flash.until > this.time;
      if (item.used) {
        round(ctx, x, y, size, size, 8, '#102d27c4', '#acaf7f4d');
        diamond(ctx, x + size / 2, y + size / 2, 2.5, '#d6ba7766');
        continue;
      }
      ctx.shadowColor = '#040f0dce';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 4;
      round(ctx, x, y, size, size, 8, '#705133');
      ctx.shadowBlur = ctx.shadowOffsetY = 0;
      const colors = error ? ['#f4b490', '#d3745e', '#a74735'] : ['#fff2d2', '#f1d9a8', '#d9b57e'];
      round(ctx, x, y, size, size - 3, 8, vertical(ctx, y, size, colors), '#fff1bd');
      round(ctx, x + 5, y + 3, size - 10, 1.4, 0.7, '#ffffffa0');
      text(ctx, item.char, x + size / 2, y + size * 0.51, `700 ${size * 0.57}px ${SERIF}`, '#243a2d');
    }
  }
}
