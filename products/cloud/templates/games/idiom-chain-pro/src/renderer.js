import { PALETTE as P, VIEW } from './config.js';

const serif = '"Songti SC", STSong, SimSun, serif';
const sans = 'system-ui, sans-serif';

export function boardLayout(stage, preview = false) {
  const box = preview ? { x: 35, y: 232, w: 360, h: 276 } : { x: 26, y: 190, w: 378, h: 344 };
  const xs = stage.cells.map(cell => cell.x);
  const ys = stage.cells.map(cell => cell.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const columns = Math.max(...xs) - left + 1;
  const rows = Math.max(...ys) - top + 1;
  const step = Math.min(preview ? 49 : 55, (box.w - 34) / columns, (box.h - 54) / rows);
  const width = step * .87;
  return {
    box,
    cells: stage.cells.map(cell => ({
      x: box.x + box.w / 2 + (cell.x - left - (columns - 1) / 2) * step,
      y: box.y + box.h / 2 + (cell.y - top - (rows - 1) / 2) * step + 6,
      w: width, h: width,
    })),
  };
}

export function candidateLayout(length) {
  const step = 389 / length;
  return Array.from({ length }, (_, index) => ({
    x: 20.5 + (index + .5) * step, y: 620, w: Math.min(60, step - 11), h: 62,
  }));
}

export class Renderer {
  time = 0;
  particles = [];
  labels = [];
  miss = null;
  shake = 0;

  constructor(canvas, stage) {
    this.ctx = canvas.getContext('2d');
    this.canvas = canvas;
    this.stage = stage;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    const grain = document.createElement('canvas');
    grain.width = 128;
    grain.height = 128;
    const ink = grain.getContext('2d');
    let seed = 873;
    for (let i = 0; i < 1100; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      ink.fillStyle = i % 3 ? '#57381813' : '#fffdf318';
      ink.fillRect((seed >>> 10) % 128, (seed >>> 20) % 128, i % 7 === 0 ? 2 : 1, 1);
    }
    this.grain = this.ctx.createPattern(grain, 'repeat');
  }

  resize() {
    const screen = this.canvas.getBoundingClientRect();
    const frame = this.stage.getBoundingClientRect();
    this.w = screen.width;
    this.h = screen.height;
    this.x = frame.left - screen.left;
    this.y = frame.top - screen.top;
    this.scale = frame.width / VIEW.width;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
  }

  clear() {
    this.particles = [];
    this.labels = [];
    this.miss = null;
    this.shake = 0;
  }

  effect(event, game) {
    if (event.kind === 'miss') {
      this.shake = .23;
      this.miss = { character: event.character, life: .4 };
    }
    if (event.kind !== 'ink') return;
    const point = boardLayout(game.stage).cells[event.id];
    const count = this.reduced.matches ? 0 : event.words.length ? 26 : 12;
    for (let i = 0; i < count; i++) {
      const angle = i / count * Math.PI * 2;
      const speed = 30 + Math.random() * 95;
      this.particles.push({
        x: point.x, y: point.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life: .35 + Math.random() * .36, size: 1.5 + Math.random() * 3.3, gold: i % 3 !== 0,
      });
    }
    this.labels.push({
      x: Math.max(60, Math.min(370, point.x)), y: point.y - point.h * .55,
      life: 1.05, text: '+' + event.points + (event.combo > 1 ? '  ·  ' + event.combo + ' 连击' : ''),
    });
  }

  rounded(x, y, w, h, radius, fill, stroke) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  gradient(x, y, endX, endY, stops) {
    const fill = this.ctx.createLinearGradient(x, y, endX, endY);
    for (const [offset, color] of stops) fill.addColorStop(offset, color);
    return fill;
  }

  text(value, x, y, size, color, family = sans, weight = 600) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.font = weight + ' ' + size + 'px ' + family;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(value, x, y);
  }

  backdrop() {
    const ctx = this.ctx;
    ctx.fillStyle = this.gradient(0, 0, this.w * .65, this.h, [[0, '#c5d5b3'], [.55, '#dfce9d'], [1, '#34594a']]);
    ctx.fillRect(0, 0, this.w, this.h);
    const bg = this.background;
    if (bg.naturalWidth) {
      const scale = Math.max(this.w / bg.naturalWidth, this.h / bg.naturalHeight);
      const w = bg.naturalWidth * scale;
      const h = bg.naturalHeight * scale;
      ctx.drawImage(bg, (this.w - w) / 2, (this.h - h) / 2, w, h);
    }
    ctx.fillStyle = '#26544054';
    ctx.fillRect(0, 0, this.w, this.h);
    const veil = ctx.createRadialGradient(this.w / 2, this.h * .42, this.h * .08, this.w / 2, this.h * .48, Math.max(this.h, this.w) * .66);
    veil.addColorStop(0, '#173a3010');
    veil.addColorStop(1, '#0d2c25d8');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  frame() {
    const ctx = this.ctx;
    ctx.shadowColor = '#091f1880';
    ctx.shadowBlur = 30;
    const shade = this.gradient(0, 0, 380, 764, [[0, '#112f28e7'], [.47, '#295848cf'], [1, '#102e28ed']]);
    this.rounded(7, 9, 416, 746, 24, shade);
    ctx.shadowBlur = 0;
    this.rounded(15, 17, 400, 730, 18, this.grain, '#eed29a5c');

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(8, 10, 414, 744, 23);
    ctx.clip();
    // Thin bands of ink echo the hills in the supplied landscape.
    for (let band = 0; band < 5; band++) {
      const y = 658 + band * 19;
      ctx.beginPath();
      ctx.moveTo(-20, y + 48);
      ctx.quadraticCurveTo(132, y - 90, 262, y + 15);
      ctx.quadraticCurveTo(343, y + 70, 457, y - 31);
      ctx.strokeStyle = band % 2 ? '#f6e4aa1c' : '#a8cfb22a';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    for (let i = 0; i < 25; i++) {
      const motion = this.reduced.matches ? 0 : this.time;
      const x = 22 + (i * 79.3 + Math.sin(motion * .4 + i) * 8) % 386;
      const y = 22 + (810 + i * 113.3 - (motion * (6 + i % 4)) % 710) % 714;
      ctx.globalAlpha = .22 + Math.sin(motion + i) * .18;
      ctx.fillStyle = i % 4 ? '#fde4a0' : '#bee4cf';
      ctx.beginPath();
      ctx.arc(x, y, i % 4 ? 1.1 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.strokeStyle = '#ecc084a0';
    ctx.lineWidth = 1.1;
    for (const [x, y, sign] of [[31, 33, 1], [399, 731, -1]]) {
      ctx.beginPath();
      ctx.moveTo(x, y + 22 * sign);
      ctx.lineTo(x, y);
      ctx.lineTo(x + 22 * sign, y);
      ctx.stroke();
    }
  }

  tile(point, value, kind) {
    const ctx = this.ctx;
    const { w, h } = point;
    const x = point.x - w / 2;
    const y = point.y - h / 2;
    const filled = kind === 'filled' || kind === 'choice';
    const active = kind === 'active';
    const miss = kind === 'miss';
    const stops = filled ? [[0, '#f9f7d8'], [.5, '#d9e6b9'], [1, '#9cbe97']]
      : active ? [[0, '#fcf1bb'], [1, '#dfbd73']]
      : miss ? [[0, '#ffe5c8'], [1, '#dc8c72']]
      : kind === 'blank' ? [[0, '#d5c29b'], [1, '#f2e5c5']]
      : [[0, '#fffae9'], [.5, '#faf0d4'], [1, '#e9d7ad']];
    const edge = filled ? '#57917a' : active ? '#ab7130' : miss ? P.red : '#b69d70';
    ctx.shadowColor = active ? '#a6703999' : '#3b301753';
    ctx.shadowBlur = active ? 8 : 3;
    ctx.shadowOffsetY = kind === 'blank' ? 0 : 3;
    this.rounded(x, y, w, h, w * .16, this.gradient(x, y, x + w * .3, y + h, stops), edge);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    if (kind === 'blank' || active) {
      ctx.setLineDash([2, 3]);
      this.rounded(x + 3, y + 3, w - 6, h - 6, w * .12, '#ffffff00', active ? '#9e692eaa' : '#9e895f99');
      ctx.setLineDash([]);
    } else {
      this.rounded(x + 3, y + 2, w - 6, h * .2, w * .08, this.gradient(x, y + 2, x, y + h * .2, [[0, '#ffffff88'], [1, '#ffffff00']]));
    }
    if (value) this.text(value, point.x, point.y + 1, w * .63, miss ? P.red : P.ink, serif, 700);
    else this.text(active ? '◇' : '·', point.x, point.y, w * .43, active ? '#794d26' : '#8c744f');
  }

  board(game, preview, layout) {
    const ctx = this.ctx;
    const { box, cells } = layout;
    const { x, y, w, h } = box;
    ctx.shadowColor = '#071d17a0';
    ctx.shadowBlur = 15;
    ctx.shadowOffsetY = 7;
    this.rounded(x, y, w, h, 17, this.gradient(x, y, x + w, y + h, [[0, P.paper], [.52, '#f6ead0'], [1, P.parchment]]), '#f9e2a5');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    this.rounded(x + 7, y + 7, w - 14, h - 14, 12, this.grain, '#af8c5670');
    if (preview) this.text('首 尾 相 接', 215, y + 20, 11, '#67543c', sans, 750);

    for (let i = 1; i < cells.length; i++) {
      const previous = cells[i - 1];
      const next = cells[i];
      ctx.beginPath();
      ctx.moveTo(previous.x, previous.y);
      ctx.lineTo(next.x, next.y);
      ctx.lineWidth = 3;
      ctx.strokeStyle = game.revealed(i - 1) && game.revealed(i) ? '#64836a' : '#aa8d5d';
      ctx.stroke();
      const angle = Math.atan2(next.y - previous.y, next.x - previous.x);
      ctx.save();
      ctx.translate((previous.x + next.x) / 2, (previous.y + next.y) / 2);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(2, 0);
      ctx.lineTo(-2, -3.4);
      ctx.lineTo(-2, 3.4);
      ctx.closePath();
      ctx.fillStyle = '#826749';
      ctx.fill();
      ctx.restore();
    }
    for (const cell of game.stage.cells) {
      const revealed = game.revealed(cell.id);
      const kind = game.solved.has(cell.id) ? 'filled' : revealed ? 'clue' : cell.id === game.focus ? 'active' : 'blank';
      const point = cells[cell.id];
      this.tile(point, revealed ? cell.character : '', kind);
      if (cell.id > 0 && cell.id % 3 === 0 && cell.id < cells.length - 1) {
        ctx.fillStyle = P.red;
        ctx.beginPath();
        ctx.arc(point.x + point.w * .31, point.y - point.h * .3, 1.35, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  draw(game, dt, layout, tray) {
    this.time += dt;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.backdrop();
    ctx.translate(this.x, this.y);
    ctx.scale(this.scale, this.scale);
    this.frame();

    const preview = game.phase === 'title';
    this.shake = Math.max(0, this.shake - dt);
    ctx.save();
    if (this.shake && !this.reduced.matches) ctx.translate(Math.sin(this.shake * 108) * this.shake * 22, 0);
    this.board(game, preview, layout);
    if (!preview) {
      this.rounded(20, 577, 390, 87, 14, '#103329cc', '#dbc0875c');
      const options = game.candidates;
      for (let i = 0; i < tray.length; i++) {
        const kind = this.miss?.character === options[i] ? 'miss' : 'choice';
        this.tile(tray[i], options[i], kind);
      }
    }
    ctx.restore();

    if (this.miss) {
      this.miss.life -= dt;
      if (this.miss.life <= 0) this.miss = null;
    }
    for (const bit of this.particles) {
      bit.life -= dt;
      bit.x += bit.vx * dt;
      bit.y += bit.vy * dt;
      bit.vy += 125 * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, bit.life * 2));
      ctx.fillStyle = bit.gold ? P.gold : P.jade;
      ctx.fillRect(bit.x, bit.y, bit.size, bit.size * .65);
    }
    this.particles = this.particles.filter(bit => bit.life > 0);
    for (const label of this.labels) {
      label.life -= dt;
      if (!this.reduced.matches) label.y -= 25 * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, label.life * 4));
      const width = label.text.length * 8 + 16;
      this.rounded(label.x - width / 2, label.y - 12, width, 24, 8, '#19483fee', '#e8bd74');
      this.text(label.text, label.x, label.y, 13, '#fff1bb');
    }
    ctx.globalAlpha = 1;
    this.labels = this.labels.filter(label => label.life > 0);
  }
}
