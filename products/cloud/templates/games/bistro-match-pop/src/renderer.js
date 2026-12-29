import { makeArt } from './art.js';
import { BOOSTERS, FOOD, GRID, PALETTE, VIEW } from './config.js';

const { width: W, height: H } = VIEW;
const { x: GX, y: GY, cell: CELL, size: SIDE } = GRID;
const BOARD = CELL * SIDE;
const clamp = value => Math.max(0, Math.min(1, value));
const range = (a, b, t) => a + (b - a) * t;
const center = index => [GX + (index % SIDE + .5) * CELL, GY + (Math.floor(index / SIDE) + .5) * CELL];
const serif = 'Georgia, Times New Roman, serif';
const sans = 'system-ui, sans-serif';

function rect(ctx, x, y, w, h, radius, fill, stroke, lineWidth = 1) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function oval(ctx, x, y, rx, ry, fill, stroke) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function linear(ctx, y, end, light, dark) {
  const fill = ctx.createLinearGradient(0, y, 0, end);
  fill.addColorStop(0, light);
  fill.addColorStop(1, dark);
  return fill;
}

function label(ctx, text, x, y, size, color, options = {}) {
  const { weight = 700, family = sans, align = 'center', spacing = 0 } = options;
  ctx.font = `${weight} ${size}px ${family}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.letterSpacing = `${spacing}px`;
  ctx.fillText(text, x, y);
}

function sparkle(ctx, x, y, size, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * .14, y - size * .14, x + size, y);
  ctx.quadraticCurveTo(x + size * .14, y + size * .14, x, y + size);
  ctx.quadraticCurveTo(x - size * .14, y + size * .14, x - size, y);
  ctx.quadraticCurveTo(x - size * .14, y - size * .14, x, y - size);
  ctx.fill();
}

function check(ctx, x, y) {
  ctx.beginPath();
  ctx.moveTo(x - 6, y);
  ctx.lineTo(x - 1, y + 5);
  ctx.lineTo(x + 8, y - 6);
  ctx.strokeStyle = '#28634e';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

export class BistroRenderer {
  constructor(canvas, onBeat) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.art = makeArt();
    this.backdrop = new Image();
    this.backdrop.src = './assets/bg.jpg';
    this.fade = 0;
    this.time = 0;
    this.idle = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.onBeat = onBeat;
    this.reset();
  }

  reset() {
    this.queue = [];
    this.active = null;
    this.particles = [];
    this.popups = [];
    this.orders = null;
    this.score = null;
    this.selected = -1;
    this.keyCell = -1;
    this.idle = 0;
    this.miss = null;
  }

  get busy() {
    return Boolean(this.active);
  }

  play(events) {
    this.idle = 0;
    this.miss = null;
    this.queue = events.slice();
    this.next();
  }

  next() {
    this.active = this.queue.shift() || null;
    this.elapsed = 0;
    if (!this.active) {
      this.orders = null;
      this.score = null;
      return;
    }
    this.from = new Map(this.active.before.map((tile, i) => [tile.id, i]));
    if (this.active.type !== 'clear') {
      if (this.active.type === 'shuffle') this.popups.push({ x: W / 2, y: GY + BOARD / 2, life: 1.1, age: 0, text: 'Fresh ingredients!' });
      return;
    }
    this.craft = this.active.boost ? this.active.before[this.active.pivot].id : 0;
    this.orders = this.active.orders;
    this.score = this.active.score;
    this.burst(this.active);
    this.onBeat(this.active);
  }

  invalid(index) {
    if (this.miss && this.miss.index === index && this.miss.age < .38) return;
    this.miss = { index, age: 0 };
  }

  burst(event) {
    for (const index of event.removed) {
      const [x, y] = center(index);
      const palette = FOOD[event.before[index].food];
      for (let i = 0; i < (this.reduced ? 2 : 8); i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 32 + Math.random() * 112;
        this.particles.push({
          x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 25,
          size: 2 + Math.random() * 5, age: 0, life: .24 + Math.random() * .34,
          color: i % 3 === 0 ? '#fff3c2' : i % 2 ? palette.light : palette.dark,
          steam: i === 0,
        });
      }
    }
    const [x, y] = center(event.pivot);
    const text = event.boost ? BOOSTERS[event.boost].name
      : event.blasts.length > 1 ? `${event.blasts.length}× Booster chain`
        : event.combo > 1 ? `${event.combo}× Kitchen combo` : `+${event.points}`;
    this.popups.push({ x: Math.max(106, Math.min(W - 106, x)), y, text, age: 0, life: .78 });
  }

  update(dt, paused) {
    this.time += dt;
    if (this.backdrop.complete && this.backdrop.naturalWidth) this.fade = clamp(this.fade + dt * 3.2);
    if (paused) return;
    this.idle += dt;
    if (this.miss) {
      this.miss.age += dt;
      if (this.miss.age > 1.15) this.miss = null;
    }
    if (this.active) {
      this.elapsed += dt;
      const duration = this.reduced ? Math.min(.17, this.active.duration) : this.active.duration;
      if (this.elapsed >= duration) this.next();
    }
    for (const particle of this.particles) {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += (particle.steam ? -22 : 140) * dt;
    }
    for (const popup of this.popups) popup.age += dt;
    this.particles = this.particles.filter(particle => particle.age < particle.life);
    this.popups = this.popups.filter(popup => popup.age < popup.life);
  }

  background(ctx) {
    ctx.fillStyle = linear(ctx, 0, H, '#f6ce9e', '#a16a46');
    ctx.fillRect(0, 0, W, H);
    const sun = ctx.createRadialGradient(301, 321, 12, 280, 340, 400);
    sun.addColorStop(0, '#fff5d9');
    sun.addColorStop(1, '#f9e3ba00');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(115, 60, 32, .16)';
    ctx.fillRect(0, H * .83, W, H * .17);
    if (this.fade > 0) {
      const scale = Math.max(W / this.backdrop.naturalWidth, H / this.backdrop.naturalHeight);
      const w = this.backdrop.naturalWidth * scale, h = this.backdrop.naturalHeight * scale;
      ctx.globalAlpha = this.fade;
      ctx.drawImage(this.backdrop, (W - w) / 2, (H - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    if (!this.reduced) {
      for (let i = 0; i < 18; i++) {
        const x = (i * 109.37 + 16) % W + Math.sin(this.time * .7 + i) * 10;
        const y = 82 + ((i * 47.3 - this.time * (3 + i % 4)) % 620 + 620) % 620;
        ctx.globalAlpha = .25 + Math.sin(this.time * 1.4 + i) * .17;
        oval(ctx, x, y, 1.2 + i % 3 * .65, 1.2 + i % 3 * .65, '#fff1bb');
      }
      ctx.globalAlpha = 1;
    }
  }

  title(ctx) {
    ctx.save();
    ctx.shadowColor = '#5c35196b';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    rect(ctx, 27, 132, 378, 547, 31, linear(ctx, 132, 679, 'rgba(255, 248, 223, .91)', 'rgba(255, 231, 188, .94)'));
    ctx.restore();
    rect(ctx, 27.5, 132.5, 377, 546, 30, null, '#fff6d7', 2);
    rect(ctx, 34, 139, 364, 533, 24, null, '#cfa374', .9);
    for (const x of [48, 384]) {
      for (const y of [154, 656]) sparkle(ctx, x, y, 5.4, '#b57545');
    }

    const bob = this.reduced ? 0 : Math.sin(this.time * 1.75) * 3;
    oval(ctx, 216, 466, 142, 21, '#693b2820');
    oval(ctx, 216, 448, 143, 31, '#af7d56', '#8d6740');
    oval(ctx, 216, 443, 142, 31, '#fff3d6', '#a88050');
    oval(ctx, 216, 443, 127, 24, '#ead2a4', '#ca9f60');
    oval(ctx, 216, 445, 114, 19, '#f8e6be', '#d6b582');

    const food = [[1, 111, 400, 91, -.14], [3, 312, 433, 76, .18], [2, 274, 431, 84, .09],
      [4, 221, 405, 126, .06], [0, 155, 436, 104, -.21], [5, 317, 385, 69, .23]];
    for (const [key, x, y, size, angle] of food) {
      ctx.save();
      ctx.translate(x, y + bob * (key % 2 ? .8 : 1));
      ctx.rotate(angle);
      this.art(ctx, key, 0, 0, size);
      ctx.restore();
    }
    for (const [i, [x, y, size]] of [[85, 371, 6], [132, 355, 5], [194, 354, 6], [279, 363, 5], [347, 417, 4], [78, 437, 4]].entries()) {
      sparkle(ctx, x, y, size + bob * .35, i % 2 ? '#c17846' : '#e5a54d');
    }
    for (let i = 0; i < 3; i++) {
      ctx.globalAlpha = .37 - i * .065;
      const x = 107 + i * 7 + bob;
      const y = 371 - i * 5;
      oval(ctx, x, y, 3 + i, 7 + i, '#fff9eb');
    }
    ctx.globalAlpha = 1;
  }

  service(ctx, game) {
    const ink = PALETTE.ink;
    rect(ctx, 27, 105, 378, 59, 15, linear(ctx, 105, 164, '#fff4d6', '#f2d8a9'), '#fff1cb', 1.1);
    label(ctx, `STAGE ${String(game.level + 1).padStart(2, '0')}   /   ${game.mode ? 'RUSH' : 'CLASSIC'}`, 42, 119, 9, '#795237',
      { align: 'left', spacing: 1.45, weight: 820 });
    label(ctx, game.stage.name, 42, 143, 23, ink, { align: 'left', family: serif });
    rect(ctx, 321, 111, 78, 47, 11, game.moves <= 4 ? PALETTE.red : PALETTE.green);
    label(ctx, game.moves, 360, 128, 22, '#fff1cc', { family: serif });
    label(ctx, 'MOVES', 360, 146, 8, '#ffe5a9', { spacing: 1.65, weight: 850 });

    const orders = this.orders || game.orders;
    label(ctx, 'ORDER TICKETS', 30, 179, 10, '#523923', { align: 'left', spacing: 1.8, weight: 850 });
    label(ctx, `${(this.score ?? game.score).toLocaleString('en-US')} PTS`, 401, 179, 10, '#523923',
      { align: 'right', spacing: 1.15, weight: 850 });
    orders.forEach((order, i) => this.ticket(ctx, order, i));
  }

  ticket(ctx, order, i) {
    const x = 27 + i * 128, y = 191;
    const color = FOOD[order.food];
    const done = order.left === 0;
    ctx.save();
    ctx.shadowColor = '#73492b45';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    rect(ctx, x, y, 122, 64, 11, done ? '#e3efd7' : '#fff3d8');
    ctx.restore();
    rect(ctx, x + 11, y - 3, 23, 7, 3, done ? '#64886b' : color.rim);
    oval(ctx, x + 24, y + 27, 16, 16, done ? '#ccdfbf' : color.light);
    this.art(ctx, order.food, x + 24, y + 27, 34);
    if (done) check(ctx, x + 103, y + 26);
    label(ctx, color.name, x + 45, y + 16, 10, '#65442f', { align: 'left', weight: 780 });
    label(ctx, done ? 'Served' : `${order.left} left`, x + 45, y + 34, done ? 14 : 16, done ? '#28634e' : PALETTE.ink,
      { align: 'left', family: serif });
    rect(ctx, x + 11, y + 52, 100, 4, 2, done ? '#83aa7f' : '#e5cda9');
    const length = (1 - order.left / order.total) * 100;
    if (length > 0 && !done) rect(ctx, x + 11, y + 52, length, 4, 2, color.rim);
  }

  board(ctx, game) {
    const event = this.active;
    const progress = event ? clamp(this.elapsed / (this.reduced ? Math.min(.17, event.duration) : event.duration)) : 1;
    const explosive = event?.blasts?.length;
    const shake = explosive && !this.reduced ? Math.max(0, 1 - progress * 3) * 6 : 0;
    ctx.save();
    ctx.translate(Math.sin(progress * 68) * shake, Math.cos(progress * 82) * shake * .42);
    ctx.save();
    ctx.shadowColor = '#4e2b1fa0';
    ctx.shadowBlur = 19;
    ctx.shadowOffsetY = 8;
    rect(ctx, GX - 12, GY - 9, BOARD + 24, BOARD + 23, 22, game.renovation.color);
    ctx.restore();
    rect(ctx, GX - 11.5, GY - 8.5, BOARD + 23, BOARD + 22, 22, null, '#edc181', 1.6);
    rect(ctx, GX - 6, GY - 3, BOARD + 12, BOARD + 9, 16, linear(ctx, GY, GY + BOARD, '#315447', '#1c3a33'), '#4f3c26', 2);
    for (let index = 0; index < game.board.length; index++) {
      const [x, y] = center(index);
      rect(ctx, x - CELL / 2 + 2.5, y - CELL / 2 + 2.5, CELL - 5, CELL - 5, 10,
        (index + Math.floor(index / SIDE)) % 2 ? '#294d41' : '#355b4b');
    }
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(GX - 3, GY - 1, BOARD + 6, BOARD + 4, 14);
    ctx.clip();
    if (!event) {
      game.board.forEach((tile, index) => this.tile(ctx, tile, ...center(index), index));
    } else if (event.type === 'clear' && progress < .26) {
      event.revealed.forEach((tile, index) => {
        if (tile) this.tile(ctx, tile, ...center(index), index);
      });
      ctx.globalAlpha = 1 - progress / .26;
      event.removed.forEach(index => this.tile(ctx, event.before[index], ...center(index), index, 1 + progress * .3));
      ctx.globalAlpha = 1;
    } else {
      const raw = event.type === 'clear' ? clamp((progress - .25) / .75) : progress;
      const ease = event.type === 'clear' ? 1 - (1 - raw) ** 3 : raw * raw * (3 - 2 * raw);
      event.after.forEach((tile, index) => {
        const [x, y] = center(index);
        const [fromX, fromY] = this.from.has(tile.id)
          ? center(this.from.get(tile.id)) : [x, y - 3.4 * CELL];
        const craft = event.type === 'clear' && this.craft === tile.id;
        this.tile(ctx, tile, range(fromX, x, ease), range(fromY, y, ease), index, craft ? 1 + Math.sin(raw * Math.PI) * .1 : 1);
      });
    }
    if (explosive) this.blasts(ctx, event.blasts, progress);
    ctx.restore();
    ctx.restore();
  }

  tile(ctx, tile, x, y, index, scale = 1) {
    const palette = tile.boost ? BOOSTERS[tile.boost] : FOOD[tile.food];
    const half = (CELL - 5) / 2;
    ctx.save();
    ctx.translate(x, y);
    if (this.miss?.index === index && this.miss.age < .28 && !this.reduced) {
      ctx.translate(Math.sin(this.miss.age * 62) * (1 - this.miss.age / .28) * 4, 0);
    }
    ctx.scale(scale, scale);
    rect(ctx, -half, -half + 2, half * 2, half * 2, 10, palette.rim);
    rect(ctx, -half, -half, half * 2, half * 2 - 2, 10, linear(ctx, -half, half, palette.light, palette.dark), palette.rim, 1);
    rect(ctx, -half + 2, -half + 2, half * 2 - 4, half * 2 - 6, 8, null, '#fff9e170');
    if (tile.boost) {
      sparkle(ctx, -15, -14, 3.6, '#fffbe0');
      sparkle(ctx, 15, 12, 4, '#fff2b2');
      if (tile.boost === 'rocket' && tile.axis === 'row') ctx.rotate(Math.PI / 2);
    }
    this.art(ctx, tile.boost || tile.food, 0, 0, CELL * .88);
    if (!this.active && (index === this.selected || index === this.keyCell)) {
      rect(ctx, -half + 1, -half + 1, half * 2 - 2, half * 2 - 3, 9, null, '#fff9ce', 3);
    }
    ctx.restore();
  }

  blasts(ctx, events, progress) {
    if (progress > .72) return;
    ctx.save();
    ctx.globalAlpha = (1 - progress / .72) * .72;
    for (const blast of events) {
      const [x, y] = center(blast.index);
      if (blast.kind === 'rocket') {
        if (blast.axis === 'row') rect(ctx, GX, y - 7, BOARD, 14, 7, '#fff3a8');
        else rect(ctx, x - 7, GY, 14, BOARD, 7, '#fff3a8');
      } else {
        const radius = (blast.kind === 'bomb' ? 88 : 236) * (.25 + progress * 1.2);
        const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
        fill.addColorStop(0, '#fff6cd');
        fill.addColorStop(.45, blast.kind === 'bomb' ? '#ffa26f85' : '#f5b0ff90');
        fill.addColorStop(1, '#ffdfc900');
        oval(ctx, x, y, radius, radius, fill);
      }
    }
    ctx.restore();
  }

  effects(ctx) {
    for (const p of this.particles) {
      ctx.globalAlpha = (1 - p.age / p.life) * (p.steam ? .52 : 1);
      if (p.steam) oval(ctx, p.x, p.y, p.size * 1.6, p.size * 1.05, '#fff5db');
      else sparkle(ctx, p.x, p.y, p.size * (1 - p.age / p.life * .5), p.color);
    }
    for (const popup of this.popups.slice(-3)) {
      const y = Math.max(GY + 11, popup.y - 10 - popup.age * 47);
      ctx.globalAlpha = Math.min(1, (1 - popup.age / popup.life) * 3.3);
      ctx.font = `800 14px ${sans}`;
      const width = ctx.measureText(popup.text).width + 27;
      rect(ctx, popup.x - width / 2, y - 13, width, 27, 13, '#214337', '#ffdc8e');
      label(ctx, popup.text, popup.x, y + 1, 13, '#fff4d2', { weight: 850 });
    }
    ctx.globalAlpha = 1;
  }

  footer(ctx) {
    rect(ctx, 27, 656, 378, 58, 15, 'rgba(255, 242, 209, .94)', '#fbe1aa');
    Object.entries(BOOSTERS).forEach(([key, boost], index) => {
      const x = 32 + index * 125;
      oval(ctx, x + 19, 685, 16, 16, boost.light);
      this.art(ctx, key, x + 19, 684, 34);
      label(ctx, boost.name, x + 39, 678, 10, '#433326', { align: 'left', weight: 820 });
      label(ctx, `${boost.minimum}+ tiles`, x + 39, 693, 10, '#76533a', { align: 'left', weight: 650 });
    });
    const hint = this.miss ? 'Choose a pair or swipe to make a line of 3.'
      : 'Tap matching groups  •  Swipe to match 3';
    rect(ctx, 59, 726, 314, 22, 11, '#573425e6');
    label(ctx, hint, W / 2, 737, 10, '#fff0cb', { weight: 700, spacing: .3 });
  }

  draw(game) {
    const ctx = this.ctx;
    const bounds = this.canvas.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(bounds.width * scale));
    const height = Math.max(1, Math.round(bounds.height * scale));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    ctx.setTransform(width / W, 0, 0, height / H, 0, 0);
    this.background(ctx);
    if (game.phase === 'title') {
      this.title(ctx);
    } else {
      this.service(ctx, game);
      this.board(ctx, game);
      this.effects(ctx);
      this.footer(ctx);
    }
  }
}
