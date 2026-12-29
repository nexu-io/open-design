import { METALS, TUNING } from './config.js';

const DEMO = { cols: 3, rows: 3, board: [1, 5, 3, 7, 0, 2, 4, 6, 0] };
const FIT = '#8ce8bd';
const GOLD = '#ffda82';
const SYSTEM = 'system-ui, sans-serif';
const TAU = Math.PI * 2;

function box(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function disk(ctx, x, y, r, fill, stroke) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function linear(ctx, x, y, dx, dy, colors) {
  const gradient = ctx.createLinearGradient(x, y, x + dx, y + dy);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function metal(path, ctx, x, y, r, palette, circular) {
  if (circular) {
    disk(ctx, x, y, r, palette);
    return;
  }
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = TAU * i / 6 - Math.PI / 2;
    ctx.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r);
  }
  ctx.closePath();
  if (path === 'stroke') {
    ctx.strokeStyle = palette;
    ctx.stroke();
  } else {
    ctx.fillStyle = palette;
    ctx.fill();
  }
}

function label(ctx, text, x, y, size, color, weight = 750, align = 'center') {
  ctx.fillStyle = color;
  ctx.font = weight + ' ' + size + 'px ' + SYSTEM;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.width = TUNING.width;
    this.height = 820;
    this.scale = 1;
    this.time = 0;
    this.effects = [];
    this.shake = 0;
    this.motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.image = new Image();
    this.image.onload = () => this.paintBackdrop();
    this.image.src = './assets/bg.jpg';
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height) return;
    const pixelRatio = Math.min(devicePixelRatio || 1, 2);
    this.scale = width / this.width;
    this.height = height / this.scale;
    this.canvas.width = Math.round(width * pixelRatio);
    this.canvas.height = Math.round(height * pixelRatio);
    this.paintBackdrop();
  }

  paintBackdrop() {
    const w = this.width;
    const h = this.height;
    const backdrop = this.backdrop;
    backdrop.width = w * 2;
    backdrop.height = h * 2;
    const ctx = backdrop.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = linear(ctx, 0, 0, w, h, ['#111b29', '#355069', '#182833']);
    ctx.fillRect(0, 0, w, h);
    const image = this.image;
    if (image.naturalWidth) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * scale;
      const ih = image.naturalHeight * scale;
      ctx.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    ctx.fillStyle = linear(ctx, 0, 0, w * 0.33, h, [
      '#091520ea', '#12293bd7', '#1b3447a8', '#122737de', '#091520f7',
    ]);
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w * 0.63, h * 0.53, 20, w * 0.63, h * 0.53, Math.max(w, h) * 0.42);
    glow.addColorStop(0, '#78add227');
    glow.addColorStop(1, '#07141e00');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#d3effc0e';
    ctx.beginPath();
    for (let x = 17; x < w; x += 18) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = 14; y < h; y += 18) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
    ctx.strokeStyle = '#b6dfff23';
    ctx.beginPath();
    for (const x of [12.5, w - 12.5]) {
      ctx.moveTo(x, 60);
      ctx.lineTo(x, h - 26);
    }
    ctx.stroke();
  }

  layout(stage, demo = false) {
    const h = this.height;
    const limit = demo ? Math.min(300, h * 0.365) : Math.min(340, h * 0.49);
    const cell = Math.min(demo ? 91 : 102, (limit - 32) / Math.max(stage.cols, stage.rows));
    const w = cell * stage.cols + 32;
    const height = cell * stage.rows + 32;
    return {
      x: (this.width - w) / 2, y: h * (demo ? 0.558 : 0.532) - height / 2,
      w, h: height, cell, cols: stage.cols, rows: stage.rows,
    };
  }

  center(index, tray) {
    return {
      x: tray.x + 16 + (index % tray.cols + 0.5) * tray.cell,
      y: tray.y + 16 + (Math.floor(index / tray.cols) + 0.5) * tray.cell,
    };
  }

  hit(event, stage) {
    const rect = this.canvas.getBoundingClientRect();
    const tray = this.layout(stage);
    const x = (event.clientX - rect.left) / this.scale - tray.x - 16;
    const y = (event.clientY - rect.top) / this.scale - tray.y - 16;
    const col = Math.floor(x / tray.cell);
    const row = Math.floor(y / tray.cell);
    return col < 0 || col >= tray.cols || row < 0 || row >= tray.rows ? -1 : row * tray.cols + col;
  }

  screw(ctx, x, y, r) {
    disk(ctx, x, y + 1, r + 1, '#07121d');
    disk(ctx, x, y, r, linear(ctx, x, y - r, 0, r * 2, ['#b1c1c7', '#536c7b', '#2a4350']), '#a4bdc05c');
    ctx.beginPath();
    ctx.moveTo(x - r * 0.48, y - r * 0.43);
    ctx.lineTo(x + r * 0.48, y + r * 0.43);
    ctx.strokeStyle = '#152633';
    ctx.stroke();
  }

  tray(ctx, tray) {
    const { x, y, w, h } = tray;
    ctx.shadowColor = '#030a13d9';
    ctx.shadowBlur = 29;
    ctx.shadowOffsetY = 15;
    box(ctx, x, y + 5, w, h, 23, '#0c1721');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    box(ctx, x, y, w, h, 23, linear(ctx, x, y, w * 0.35, h,
      ['#86a4b5', '#3e596b', '#243744', '#182834']), '#9bb8c58c');
    box(ctx, x + 4, y + 4, w - 8, h - 8, 19, linear(ctx, x, y, 0, h,
      ['#3f5c70', '#1c2d3a', '#273f50']), '#172735');
    box(ctx, x + 12, y + 12, w - 24, h - 24, 12, '#111e2b', '#9bb4c348');
    for (const px of [x + 9, x + w - 9]) {
      for (const py of [y + 11, y + h - 11]) this.screw(ctx, px, py, 3.5);
    }
  }

  socket(ctx, x, y, size, target, { open, fitted, offered, focused }) {
    const half = size / 2 - 3;
    const d = half * 2;
    const edge = offered ? GOLD : fitted ? '#6ac4a175' : '#7793a251';
    box(ctx, x - half, y - half, d, d, 10, linear(ctx, x, y - half, 0, d,
      open ? ['#111e2b', '#25394a'] : ['#223747', '#304759']), edge);
    if (open) {
      const r = size * 0.26;
      disk(ctx, x, y + 1, r, linear(ctx, x, y - r, 0, r * 2, ['#0e1b28', '#182d3f']), offered ? '#edbb5f8c' : '#718f9f74');
      disk(ctx, x, y + 1, r * 0.76, '#111e2a', '#39556a');
      ctx.strokeStyle = offered ? GOLD : '#68879b';
      ctx.beginPath();
      ctx.moveTo(x - 4, y + 1);
      ctx.lineTo(x + 4, y + 1);
      ctx.moveTo(x, y - 3);
      ctx.lineTo(x, y + 5);
      ctx.stroke();
    }
    if (target) label(ctx, String(target).padStart(2, '0'), x - half + 7, y - half + 9,
      Math.max(9, size * 0.127), fitted ? FIT : '#b6cbd7', 800, 'left');
    if (fitted) {
      ctx.shadowColor = FIT;
      ctx.shadowBlur = 8;
      disk(ctx, x + half - 7, y + half - 7, 2.4, FIT);
      ctx.shadowBlur = 0;
    }
    if (focused) {
      ctx.lineWidth = 2;
      box(ctx, x - half + 2, y - half + 2, d - 4, d - 4, 9, null, '#eff8ff');
      ctx.lineWidth = 1;
    }
  }

  part(ctx, x, y, size, part, selected, angle = 0) {
    const isBolt = part % 2 === 0;
    const palette = [METALS.brass, METALS.silver, METALS.copper][(part - 1) % 3];
    const r = size * 0.326;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    if (selected) {
      ctx.shadowColor = GOLD;
      ctx.shadowBlur = 14;
      disk(ctx, 0, 0, r + 5, '#f7c75a35', GOLD);
      ctx.shadowBlur = 0;
    }
    ctx.shadowColor = '#04090ed9';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 5;
    metal('fill', ctx, 0, 3, r, palette[3], isBolt);
    ctx.shadowColor = 'transparent';
    metal('fill', ctx, 0, 0, r, linear(ctx, -r, -r, r * 1.5, r * 2, palette), isBolt);
    if (!isBolt) metal('stroke', ctx, 0, 0, r - 0.6, '#fffdea85', false);
    disk(ctx, 0, 0, r * 0.77, linear(ctx, 0, -r, r * 0.4, r * 2,
      [palette[3], palette[1], palette[2]]), '#fff8d260');
    disk(ctx, 0, 0, r * 0.52, linear(ctx, 0, -r * 0.5, 0, r,
      isBolt ? [palette[2], palette[3]] : ['#0c1a25', '#2a3d45']), palette[3]);

    ctx.beginPath();
    ctx.arc(0, 0, r * 0.88, Math.PI * 1.09, Math.PI * 1.69);
    ctx.strokeStyle = '#fffce9b0';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    if (isBolt) {
      for (const side of [-1, 1]) {
        box(ctx, side * r * 0.64 - 2.5, -1.4, 5, 2.8, 1, palette[3]);
      }
    }
    ctx.rotate(-angle);
    label(ctx, part, 0, 1, Math.min(23, r * 0.76), '#fff8e8', 850);
    ctx.restore();
  }

  effect(event, game) {
    if (event.type === 'blocked') this.shake = this.motion ? 0.24 : 0;
    if (event.type === 'fit') {
      const { x, y } = this.center(event.to, this.layout(game.stage));
      if (event.points) this.effects.push({
        x, y: y - 15, t: 0, life: 0.85, color: GOLD,
        text: event.combo > 1 ? '+' + event.points + '  ×' + event.combo : '+' + event.points,
      });
      this.burst(x, y, false);
    }
    if (event.type === 'victory') {
      this.shake = this.motion ? 0.38 : 0;
      for (let i = 0; i < 5; i++) this.burst(75 + i * 60, this.height * 0.5 + Math.sin(i * 4) * 88, true);
    }
  }

  burst(x, y, victory) {
    if (!this.motion) return;
    for (let i = 0; i < (victory ? 13 : 10); i++) {
      const angle = TAU * (i / 10 + Math.random() * 0.12);
      const speed = 32 + Math.random() * (victory ? 130 : 68);
      this.effects.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 22,
        size: 1 + Math.random() * 2.3, t: 0, life: 0.38 + Math.random() * 0.5,
        color: i % 3 ? GOLD : FIT,
      });
    }
  }

  draw(game, dt, drag) {
    const ctx = this.ctx;
    this.time += dt;
    const demo = game.phase === 'title';
    const stage = demo ? DEMO : game.stage;
    const board = demo ? DEMO.board : game.board;
    const total = demo ? 7 : game.total;
    const tray = this.layout(stage, demo);
    ctx.setTransform(this.canvas.width / this.width, 0, 0, this.canvas.height / this.height, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, this.width, this.height);
    this.shake = Math.max(0, this.shake - dt);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.time * 95) * this.shake * 15, 0);
    this.tray(ctx, tray);

    const select = demo ? -1 : game.selected;
    const dragging = game.phase === 'playing' && drag?.progress > 0.04 && board[drag.from];
    const offered = dragging ? game.holes(drag.from) : game.holes(select);
    const slide = !demo && game.slide;
    board.forEach((part, index) => {
      const { x, y } = this.center(index, tray);
      const moving = slide && index === slide.to;
      this.socket(ctx, x, y, tray.cell, index < total ? index + 1 : 0, {
        open: !part || moving, fitted: part === index + 1 && !moving,
        offered: offered.includes(index), focused: !demo && game.focus === index,
      });
      if (part && !moving && !(dragging && index === drag.from)) {
        const lift = demo && this.motion && part === 5 ? (1 + Math.sin(this.time * 2.2)) * 3 : 0;
        this.part(ctx, x, y - lift + tray.cell * 0.045, tray.cell, part, select === index,
          demo && this.motion && part === 5 ? lift * 0.035 : 0);
      }
    });

    if (dragging) {
      const from = this.center(drag.from, tray);
      const to = offered.includes(drag.to) ? this.center(drag.to, tray) : from;
      this.part(ctx, from.x + (to.x - from.x) * drag.progress,
        from.y + (to.y - from.y) * drag.progress - 4, tray.cell, board[drag.from], true);
    }

    if (slide) {
      const from = this.center(slide.from, tray);
      const to = this.center(slide.to, tray);
      const progress = Math.min(1, slide.time / TUNING.slideTime);
      const ease = 1 - (1 - progress) ** 3;
      const lift = this.motion ? Math.sin(progress * Math.PI) * 7 : 0;
      this.part(ctx, from.x + (to.x - from.x) * ease, from.y + (to.y - from.y) * ease - lift + tray.cell * 0.045,
        tray.cell, slide.part, false, this.motion ? lift * 0.032 : 0);
    }

    if (demo) {
      if (this.motion) {
        const point = this.center(1, tray);
        const alpha = Math.max(0, Math.sin(this.time * 1.4));
        ctx.globalAlpha = alpha;
        this.spark(ctx, point.x + tray.cell * 0.24, point.y - tray.cell * 0.28, 5.5);
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
    this.paintEffects(ctx, dt);
  }

  spark(ctx, x, y, radius, color = '#fff1b7') {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - radius);
    ctx.quadraticCurveTo(x + 1, y - 1, x + radius, y);
    ctx.quadraticCurveTo(x + 1, y + 1, x, y + radius);
    ctx.quadraticCurveTo(x - 1, y + 1, x - radius, y);
    ctx.quadraticCurveTo(x - 1, y - 1, x, y - radius);
    ctx.fill();
  }

  paintEffects(ctx, dt) {
    this.effects = this.effects.filter((effect) => {
      effect.t += dt;
      if (effect.t >= effect.life) return false;
      ctx.globalAlpha = 1 - (effect.t / effect.life) ** 2;
      if (effect.text) {
        ctx.shadowBlur = 7;
        ctx.shadowColor = '#080f18';
        label(ctx, effect.text, effect.x, effect.y - (this.motion ? effect.t * 34 : 0), 17, effect.color);
        ctx.shadowBlur = 0;
      } else {
        this.spark(ctx, effect.x + effect.vx * effect.t, effect.y + effect.vy * effect.t + 64 * effect.t ** 2,
          effect.size, effect.color);
      }
      return true;
    });
    ctx.globalAlpha = 1;
  }
}
