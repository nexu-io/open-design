import { RULES, VIEW, YARN } from './config.js';

const TAU = Math.PI * 2;
const INK = '#283740';
const PAPER = '#fffcf1';
const bayPoint = bay => ({ x: 87 + bay * 104, y: 236 });
const trayPoint = slot => ({ x: 77 + slot * 78, y: 628 });
const HEART = [
  ' rr   vv ', 'rrrr vvvv', 'rrrrvvvvv', 'rrrggvvvv',
  ' rrgggvv ', '  gggtt  ', '   ttt   ', '    t    ',
];

export function stitchPoint(game, lane, depth) {
  const width = Math.min(78, 305 / game.pattern.lanes.length);
  const span = Math.max(...game.pattern.lanes.map(column => column.length - 1), 1);
  const step = Math.min(36, 161 / span);
  const offset = lane - (game.pattern.lanes.length - 1) / 2;
  const tilt = Math.abs(offset) * (game.level === 0 ? 8 : 4);
  return { x: 195 + offset * width, y: 433 + (span / 2 - depth) * step - tilt, width, step };
}

function box(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
}

function line(ctx, points, color, width) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function label(ctx, text, x, y, size, color = INK, weight = 800, align = 'left') {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function mark(ctx, color, x, y, radius) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = PAPER;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  switch (YARN[color].symbol) {
    case 'circle': ctx.arc(0, 0, radius * 0.68, 0, TAU); break;
    case 'diamond':
      ctx.moveTo(0, -radius); ctx.lineTo(radius, 0); ctx.lineTo(0, radius); ctx.lineTo(-radius, 0); ctx.closePath(); break;
    case 'leaf':
      ctx.moveTo(-radius, radius * 0.65); ctx.quadraticCurveTo(-radius, -radius, radius, -radius);
      ctx.quadraticCurveTo(radius, radius, -radius, radius * 0.65); ctx.closePath(); break;
    case 'cross': ctx.moveTo(-radius, 0); ctx.lineTo(radius, 0); ctx.moveTo(0, -radius); ctx.lineTo(0, radius); break;
    case 'bars':
      ctx.moveTo(-radius * 0.6, -radius); ctx.lineTo(-radius * 0.6, radius);
      ctx.moveTo(radius * 0.6, -radius); ctx.lineTo(radius * 0.6, radius); break;
    case 'arc': ctx.arc(0, radius * 0.25, radius * 0.78, Math.PI, TAU); break;
  }
  ctx.stroke();
  ctx.restore();
}

function knitTile(color) {
  const canvas = document.createElement('canvas');
  canvas.width = 108;
  canvas.height = 48;
  const ctx = canvas.getContext('2d');
  const yarn = YARN[color];
  const base = ctx.createLinearGradient(0, 4, 0, 44);
  base.addColorStop(0, yarn.mid);
  base.addColorStop(1, yarn.dark);
  box(ctx, 1, 3, 106, 43, 12, base);

  ctx.lineCap = 'round';
  for (let i = 0; i < 5; i += 1) {
    const x = 8 + i * 19.8;
    for (const side of [-1, 1]) {
      const draw = (offset, tint, width) => {
        ctx.beginPath();
        ctx.moveTo(x + 6 + side * 7 + offset, 8);
        ctx.bezierCurveTo(x + 6 + side * 9 + offset, 20, x + 6 + side * 5 + offset, 28, x + 6 + side * 1.5 + offset, 39);
        ctx.strokeStyle = tint;
        ctx.lineWidth = width;
        ctx.stroke();
      };
      draw(1, yarn.dark, 10);
      draw(0, yarn.mid, 7.5);
      draw(-1.1, yarn.light, 3.2);
      ctx.globalAlpha = 0.56;
      draw(1.5, yarn.light, 0.85);
      ctx.globalAlpha = 1;
    }
    for (let fiber = 0; fiber < 9; fiber += 1) {
      const x1 = x + ((fiber * 7 + i * 3) % 15);
      const y1 = 9 + ((fiber * 13 + i * 7) % 29);
      line(ctx, [[x1, y1], [x1 + 4, y1 + 2]], fiber % 2 ? '#ffffff38' : '#21233448', 0.65);
    }
  }
  return canvas;
}

function pin(ctx, x, y, color, size = 1) {
  const yarn = YARN[color];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.lineCap = 'round';
  line(ctx, [[-5, -8], [-11, -16], [-12, -22]], yarn.dark, 5);
  line(ctx, [[-5, -8], [-11, -16], [-12, -22]], yarn.light, 2);
  ctx.shadowColor = '#25243359';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 3;
  const bead = ctx.createLinearGradient(-7, -13, 7, 13);
  bead.addColorStop(0, yarn.light);
  bead.addColorStop(0.42, yarn.mid);
  bead.addColorStop(1, yarn.dark);
  box(ctx, -13, -13, 26, 26, 9, bead);
  ctx.shadowColor = 'transparent';
  box(ctx, -10, -11, 13, 3, 2, '#ffffff91');
  mark(ctx, color, 0, 1, 6);
  ctx.restore();
}

function spool(ctx, image, x, y, size, turns, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size);
  ctx.shadowColor = '#55414947';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 6;
  const wood = ctx.createLinearGradient(-24, 0, 24, 0);
  wood.addColorStop(0, '#a4694b');
  wood.addColorStop(0.32, '#f4d7a6');
  wood.addColorStop(0.68, '#dcac78');
  wood.addColorStop(1, '#9d6241');
  box(ctx, -18, -23, 36, 46, 8, wood);
  ctx.shadowColor = 'transparent';
  box(ctx, -24, 16, 48, 10, 5, wood);
  if (image) {
    ctx.drawImage(image, -19, -15, 38, 33);
    ctx.globalAlpha = 0.55;
    for (let i = 0; i < turns; i += 1) {
      ctx.drawImage(image, -19, 11 - i * 8, 38, 9);
    }
    ctx.globalAlpha = 1;
  }
  box(ctx, -24, -25, 48, 12, 6, wood);
  box(ctx, -14, -23, 27, 4, 2, '#fff1d095');
  box(ctx, -6, -22, 12, 5, 3, '#895a4d');
  ctx.restore();
}

function panel(ctx, x, y, w, h, r, top, bottom) {
  const fill = ctx.createLinearGradient(x, y, x, y + h);
  fill.addColorStop(0, top);
  fill.addColorStop(1, bottom);
  ctx.save();
  ctx.shadowColor = '#36445821';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 5;
  box(ctx, x, y, w, h, r, fill);
  ctx.restore();
}

function pathThread(ctx, a, b, color, part = 1, lift = 0) {
  const yarn = YARN[color];
  ctx.lineCap = 'round';
  for (const [tint, width] of [[yarn.dark, 5.5], [yarn.mid, 4], [yarn.light, 1.5]]) {
    ctx.beginPath();
    for (let i = 0; i <= 24; i += 1) {
      const t = part * i / 24;
      const x = a.x + (b.x - a.x) * t + Math.sin(t * TAU) * Math.sin(t * Math.PI) * 30;
      const y = a.y + (b.y - a.y) * t + Math.sin(t * Math.PI) * lift;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.strokeStyle = tint;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

export class YarnRenderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.tiles = Object.fromEntries(Object.keys(YARN).map(color => [color, knitTile(color)]));
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reducedMotion = reducedMotion;
    this.effects = [];
    this.clock = 0;
    this.shake = 0;
  }

  resize(width, height, dpr, scale) {
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.scale = scale;
  }

  clearEffects() {
    this.effects.length = 0;
    this.shake = 0;
  }

  emit(events, game) {
    for (const event of events) {
      const { type, color, lane, depth, slot, bay } = event;
      if (type === 'park' || type === 'wind') {
        const a = lane === undefined ? trayPoint(slot) : stitchPoint(game, lane, depth);
        const b = type === 'park' ? trayPoint(slot) : bayPoint(bay);
        this.effects.push({ kind: 'flight', a, b, color, age: 0, life: 0.42, delay: lane === undefined ? 0.1 : 0 });
      }
      if (type === 'complete') {
        const point = bayPoint(bay);
        this.burst(point, color, 15, 0.16);
        this.popup(point, event.combo > 1 ? `${event.combo}× WIND STREAK` : 'SPOOL FULL  +100', 0.2);
        this.shake = Math.max(this.shake, 2.1);
      }
      if (type === 'win') {
        for (const [i, hue] of Object.keys(YARN).entries()) this.burst({ x: 58 + i * 55, y: 365 - (i % 2) * 55 }, hue, 11, i * 0.05);
      }
      if (type === 'loss') {
        this.shake = 5.5;
        this.burst(trayPoint(RULES.tray - 1), 'r', 14, 0.14);
      }
    }
    const points = events.reduce((sum, event) => sum + (event.points || 0), 0);
    const pull = events.find(event => event.type === 'pull');
    if (pull) this.popup(stitchPoint(game, pull.lane, pull.depth), points ? `+${points}` : 'HELD');
  }

  popup(point, text, delay = 0) {
    this.effects.push({ kind: 'text', ...point, text, age: 0, life: 0.66, delay });
  }

  burst(point, color, count, delay = 0) {
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 28 + Math.random() * 108;
      this.effects.push({ kind: 'spark', ...point, color, age: 0, life: 0.33 + Math.random() * 0.43,
        dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 40, delay, size: 2 + Math.random() * 4 });
    }
  }

  hit(game, x, y) {
    if (game.phase !== 'playing') return null;
    for (const [bay, spoolItem] of game.spools.entries()) {
      const p = bayPoint(bay);
      if (spoolItem && Math.abs(x - p.x) < 39 && Math.abs(y - p.y) < 31) return { type: 'spool', bay };
    }
    for (const [lane, depth] of game.depths.entries()) {
      const p = stitchPoint(game, lane, depth);
      if (game.exposed(lane) && Math.abs(x - p.x) < p.width / 2 && Math.abs(y - p.y) < 23) return { type: 'pull', lane };
    }
    return null;
  }

  draw(game, dt) {
    this.clock += dt;
    const { ctx, width, height, scale, dpr } = this;
    const fallback = ctx.createLinearGradient(0, 0, 0, height * dpr);
    fallback.addColorStop(0, '#f6ead5');
    fallback.addColorStop(0.59, '#dce7eb');
    fallback.addColorStop(1, '#c3bddb');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = fallback;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.background.naturalWidth) {
      const factor = Math.max(width / this.background.naturalWidth, height / this.background.naturalHeight) * dpr;
      const w = this.background.naturalWidth * factor;
      const h = this.background.naturalHeight * factor;
      ctx.drawImage(this.background, (this.canvas.width - w) / 2, (this.canvas.height - h) / 2, w, h);
    }
    const shake = this.reducedMotion.matches ? 0 : this.shake;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr,
      ((width - VIEW.width * scale) / 2 + Math.sin(this.clock * 133) * shake) * dpr,
      ((height - VIEW.height * scale) / 2 + Math.cos(this.clock * 109) * shake * 0.48) * dpr);
    this.shake = Math.max(0, this.shake - dt * 19);

    if (game.phase === 'title') this.drawHero();
    else this.drawBoard(game);
    this.drawEffects(dt);
  }

  drawHero() {
    const { ctx } = this;
    const bob = this.reducedMotion.matches ? 0 : Math.sin(this.clock * 1.85) * 4;
    const halo = ctx.createRadialGradient(196, 354, 22, 196, 354, 165);
    halo.addColorStop(0, '#fff4d8');
    halo.addColorStop(0.72, '#fff3dd7a');
    halo.addColorStop(1, '#fff3dd00');
    ctx.fillStyle = halo;
    ctx.fillRect(18, 190, 354, 325);
    ctx.save();
    ctx.translate(196, 350 + bob);
    ctx.rotate(-0.105);
    ctx.shadowColor = '#53394a38';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 8;
    HEART.forEach((row, j) => [...row].forEach((color, i) => {
      if (this.tiles[color]) ctx.drawImage(this.tiles[color], (i - 4.5) * 31, (j - 4) * 26, 33, 31);
    }));
    ctx.restore();

    pathThread(ctx, { x: 204, y: 448 + bob }, { x: 289, y: 468 }, 't', 1, 28);
    spool(ctx, this.tiles.t, 308, 457, 1.17, 3, 0.39);
    spool(ctx, this.tiles.r, 73, 433, 0.82, 2, -0.4);
    this.star(62, 313, 9, '#fffdf1');
    this.star(335, 302, 12, '#fffdf1');
    this.star(330, 385, 5, '#fff9df');
    this.star(113, 477, 6, '#fffaf1');
  }

  star(x, y, size, color) {
    const { ctx } = this;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - size);
    ctx.quadraticCurveTo(x + 1, y - 1, x + size, y);
    ctx.quadraticCurveTo(x + 1, y + 1, x, y + size);
    ctx.quadraticCurveTo(x - 1, y + 1, x - size, y);
    ctx.quadraticCurveTo(x - 1, y - 1, x, y - size);
    ctx.fill();
  }

  drawBoard(game) {
    const { ctx } = this;
    panel(ctx, 22, 178, 346, 109, 23, '#fff9ec', '#eee8dd');
    label(ctx, 'WINDING RACK', 38, 196, 9, '#586267', 850);
    label(ctx, 'UP NEXT', 260, 196, 9, '#586267', 850);
    line(ctx, [[239, 201], [239, 266]], '#54413923', 1);
    for (const [bay, item] of game.spools.entries()) {
      const { x, y } = bayPoint(bay);
      box(ctx, x - 40, y - 27, 80, 58, 15, '#6850490c');
      if (!item) {
        label(ctx, 'Empty', x, y + 4, 10, '#6d6b64', 650, 'center');
        continue;
      }
      spool(ctx, this.tiles[item.color], x, y - 3, 0.72, item.turns, -0.12);
      mark(ctx, item.color, x, y - 1, 5);
      for (let i = 0; i < RULES.turns; i += 1) box(ctx, x - 16 + i * 11, y + 22, 9, 4, 2,
        i < item.turns ? YARN[item.color].dark : '#54413928');
    }
    const upcoming = game.pattern.spools.slice(game.nextSpool, game.nextSpool + 3);
    [...upcoming].forEach((color, i) => pin(ctx, 265 + i * 31, 230, color, 0.62));
    label(ctx, upcoming ? `${game.pattern.spools.length - game.nextSpool} waiting` : 'Queue empty',
      260, 257, 10, '#586267', 620);

    panel(ctx, 22, 315, 346, 237, 25, '#fff9e9', '#eadbc8');
    box(ctx, 29, 322, 332, 223, 20, '#cfab7e27');
    for (let x = 40; x < 358; x += 10) {
      for (let y = 333; y < 541; y += 10) box(ctx, x, y, 1.15, 1.15, 0.5, '#88664b41');
    }

    if (game.pulled === game.total) {
      this.star(195, 417, 29, '#a96a36');
      this.star(225, 382, 11, '#c48f56');
      this.star(160, 392, 8, '#c48f56');
      label(ctx, 'All thread recovered', 195, 476, 15, INK, 700, 'center');
    }
    for (const [lane, column] of game.pattern.lanes.entries()) {
      const exposed = game.depths[lane];
      for (let depth = column.length - 1; depth >= exposed; depth -= 1) {
        const color = column[depth];
        const p = stitchPoint(game, lane, depth);
        ctx.save();
        ctx.shadowColor = '#50324648';
        ctx.shadowBlur = 5;
        ctx.shadowOffsetY = 4;
        const height = Math.min(42, p.step + 10);
        ctx.drawImage(this.tiles[color], p.x - p.width / 2 + 1, p.y - height / 2, p.width + 1, height);
        ctx.restore();
      }
    }
    for (const [lane, depth] of game.depths.entries()) {
      const color = game.exposed(lane);
      if (color) {
        const p = stitchPoint(game, lane, depth);
        pin(ctx, p.x + 1, p.y + 5, color, 0.92);
      }
    }

    panel(ctx, 22, 578, 346, 84, 22, '#f8f3ea', '#ece4e2');
    label(ctx, 'HOLDING TRAY', 38, 595, 9, '#586267', 850);
    label(ctx, `${game.tray.length} / ${RULES.tray}`, 351, 595, 10, game.tray.length >= 3 ? '#a2383d' : '#586267', 850, 'right');
    for (let slot = 0; slot < RULES.tray; slot += 1) {
      const { x, y } = trayPoint(slot);
      box(ctx, x - 31, y - 17, 62, 34, 11, game.tray.length >= 3 ? '#a24b4a20' : '#5a4d6418');
      const color = game.tray[slot];
      if (color) {
        ctx.drawImage(this.tiles[color], x - 22, y - 12, 44, 25);
        mark(ctx, color, x, y, 5);
      } else {
        box(ctx, x - 2, y - 2, 4, 4, 2, '#55526057');
      }
    }
    const progress = game.wound / game.total;
    box(ctx, 22, 156, 346, 5, 3, '#45515a25');
    if (progress > 0) box(ctx, 22, 156, 346 * progress, 5, 3, '#468475');
  }

  drawEffects(dt) {
    const { ctx } = this;
    this.effects = this.effects.filter(effect => {
      effect.age += dt;
      const age = effect.age - effect.delay;
      if (age >= effect.life) return false;
      if (age < 0) return true;
      const t = age / effect.life;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (1 - t) * 2.4);
      if (effect.kind === 'flight' && !this.reducedMotion.matches) {
        const ease = t * (2 - t);
        const head = { x: effect.a.x + (effect.b.x - effect.a.x) * ease, y: effect.a.y + (effect.b.y - effect.a.y) * ease };
        pathThread(ctx, effect.a, head, effect.color, 1, -Math.sin(t * Math.PI) * 29);
        pin(ctx, head.x, head.y, effect.color, 0.53);
      }
      if (effect.kind === 'spark' && !this.reducedMotion.matches) {
        ctx.translate(effect.x + effect.dx * age, effect.y + effect.dy * age + 82 * age * age);
        ctx.rotate(effect.dx * age * 0.12);
        box(ctx, -effect.size / 2, -1, effect.size, 3, 1.4, YARN[effect.color].mid);
      }
      if (effect.kind === 'text') {
        ctx.shadowColor = PAPER;
        ctx.shadowBlur = 6;
        label(ctx, effect.text, effect.x, effect.y - 22 - (this.reducedMotion.matches ? 0 : 22 * t), 12, INK, 900, 'center');
      }
      ctx.restore();
      return true;
    });
  }
}

export const geometry = { bayPoint };
