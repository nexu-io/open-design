import { BOARD, COSTUMES, HEIGHT, LEVELS, RANKS, WIDTH } from './config.js';

const { x: left, y: top, size, padding, gap, columns } = BOARD;
const cell = (size - padding * 2 - gap * (columns - 1)) / columns;
const stride = cell + gap;
const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const labels = ['Maid', 'Attendant', 'Court Lady', 'Noble Lady', 'Consort', 'Royal Consort', 'Empress'];

export function cellAt(x, y) {
  const col = Math.floor((x - left - padding) / stride);
  const row = Math.floor((y - top - padding) / stride);
  return col >= 0 && col < columns && row >= 0 && row < columns ? row * columns + col : -1;
}

export function cellCenter(index) {
  return {
    x: left + padding + index % columns * stride + cell / 2,
    y: top + padding + Math.floor(index / columns) * stride + cell / 2,
  };
}

function linear(ctx, x, y, ex, ey, ...colors) {
  const g = ctx.createLinearGradient(x, y, ex, ey);
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  return g;
}

function halo(ctx, x, y, radius, inner, outer) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  return g;
}

function rect(ctx, x, y, w, h, radius, fill, edge) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function oval(ctx, x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function diamond(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size * 0.7, y);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x - size * 0.7, y);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

const paths = {
  hair: new Path2D('M24 72 Q15 65 20 39 Q21 15 50 14 Q76 13 81 41 Q85 62 77 74 L65 70 L32 74Z'),
  robe: new Path2D('M7 101 Q10 77 31 71 L42 66 H58 L68 71 Q89 77 94 101Z'),
  face: new Path2D('M28 38 Q31 25 49 25 Q67 26 72 40 L70 54 Q67 66 55 70 Q49 73 43 70 Q32 66 28 54Z'),
  fringe: new Path2D('M25 49 Q19 38 26 28 Q35 17 50 20 Q74 19 76 44 L71 54 Q65 43 61 30 Q50 44 30 43 L28 54Z'),
  collar: new Path2D('M35 69 L50 80 L65 69 L73 73 L50 95 L29 73Z'),
  seam: new Path2D('M12 99 Q18 84 33 80 M88 99 Q83 84 67 80 M50 95 V103'),
  shine: new Path2D('M28 35 Q33 23 47 23 M57 23 Q68 25 71 34'),
  roof: new Path2D('M-89 24 Q-58 19 -47 9 L-24 9 L0 -9 L24 9 L47 9 Q60 19 89 24 Q58 30 38 25 H-38 Q-58 31 -89 24Z'),
};

function fillPath(ctx, path, fill) {
  ctx.fillStyle = fill;
  ctx.fill(path);
}

function strokePath(ctx, path, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(path);
}

export function paintPortrait(ctx, x, y, size, rank, costume = COSTUMES[0]) {
  const { silk, shade, light, ground } = RANKS[rank];
  const { trim, lining = silk, embroidery = 0 } = costume;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  oval(ctx, 50, 54, 43, 44, halo(ctx, 51, 38, 62, light, ground));
  oval(ctx, 50, 55, 37, 40, '#fff2c220');
  for (const [sx, sy] of [[15, 47], [83, 48], [17, 67], [79, 70], [28, 17], [73, 18]]) {
    diamond(ctx, sx, sy, 2.2, '#fff3c9ae');
  }

  const hair = linear(ctx, 25, 9, 75, 78, '#483448', '#20182c', '#130f1f');
  oval(ctx, 50, rank < 2 ? 18 : 14, 11 + rank * 1.5, 8 + rank * 0.5, hair);
  if (rank > 0) {
    oval(ctx, 30 - rank, 27 - rank, 8 + rank, 8 + rank * .6, hair);
    oval(ctx, 70 + rank, 27 - rank, 8 + rank, 8 + rank * .6, hair);
  }
  fillPath(ctx, paths.hair, hair);
  fillPath(ctx, paths.robe, linear(ctx, 15, 72, 72, 108, light, lining, shade));
  strokePath(ctx, paths.seam, trim, 1);
  for (let i = 0; i < embroidery; i++) {
    const sx = 16 + i * 68 / (embroidery - 1);
    const sy = 98 - Math.sin(i * Math.PI / (embroidery - 1)) * 5;
    oval(ctx, sx, sy, 2.5, 1.1, trim);
    oval(ctx, sx, sy, 1.1, 2.5, trim);
  }
  oval(ctx, 50, 68, 8, 9, '#eda58b');
  fillPath(ctx, paths.collar, linear(ctx, 40, 68, 60, 94, '#fff2d4', trim, silk));
  diamond(ctx, 50, 86, 3.3, shade);
  for (const sx of [24, 76]) {
    diamond(ctx, sx, 89, 3.2, trim);
    diamond(ctx, sx - 5, 95, 1.5, trim);
    diamond(ctx, sx + 5, 95, 1.5, trim);
  }

  for (const sx of [28, 72]) oval(ctx, sx, 52, 3.7, 5.4, '#e9a587');
  fillPath(ctx, paths.face, linear(ctx, 33, 35, 69, 70, '#fff0cd', '#ffd2af', '#eaa48b'));
  fillPath(ctx, paths.fringe, hair);
  strokePath(ctx, paths.shine, '#b68e9a75', 1.1);
  oval(ctx, 36, 58, 4.1, 2.2, '#ea8c987f');
  oval(ctx, 64, 58, 4.1, 2.2, '#ea8c987f');
  for (const sx of [40.5, 59.5]) {
    oval(ctx, sx, 52.0, 2.7, 3.6, '#452837');
    oval(ctx, sx - .65, 51.0, .92, 1, '#fff7d7');
  }
  oval(ctx, 50, 62, 3.1, 1.35, '#ab5663');
  oval(ctx, 50, 61.3, 1.65, .5, '#ffe5cb');
  diamond(ctx, 50, 46, rank >= 4 ? 2.1 : 1.1, '#ba6674');

  for (const side of [-1, 1]) {
    const sx = 50 + side * (24 + rank);
    if (rank >= 2) {
      ctx.beginPath();
      ctx.moveTo(50, 24);
      ctx.quadraticCurveTo(sx, 23, sx + side * rank, 10);
      ctx.strokeStyle = trim;
      ctx.lineWidth = rank >= 4 ? 2.3 : 1.3;
      ctx.stroke();
      for (let i = 0; i < rank - 1; i++) {
        const px = sx + side * (i - 2) * 2.2;
        const py = 24 + i * 5;
        ctx.fillStyle = '#f7d49598';
        ctx.fillRect(px, 23, .65, py - 22);
        oval(ctx, px, py, 1.6, 2.2, i % 2 ? light : trim);
      }
    }
    oval(ctx, sx, 23, 4.4, 4, trim);
    oval(ctx, sx, 23, 2.5, 2.4, silk);
    oval(ctx, 50 + side * 20.5, 59, 1.65, 2.4, trim);
  }
  if (rank >= 3) {
    oval(ctx, 50, 16, 8, 5, trim);
    diamond(ctx, 50, 14, 4 + rank, trim);
    diamond(ctx, 50, 15, 3.8, silk);
  }
  ctx.restore();
}

export class CourtRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.flashes = new Map();
    this.time = 0;
    this.shake = 0;
    this.costume = COSTUMES[0];
    this.motes = Array.from({ length: 46 }, (_, i) => ({
      x: (i * 83.521) % WIDTH, y: (i * 133.023) % HEIGHT, speed: 8 + i % 13,
      size: .45 + i % 4 * .42,
    }));
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(box.width * dpr));
    this.canvas.height = Math.max(1, Math.round(box.height * dpr));
  }

  clearEffects() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.flashes.clear();
    this.shake = 0;
  }

  react(event) {
    if (event.type === 'move') return;
    this.flashes.set(event.index, { until: this.time + .34, type: event.type });
    if (event.type === 'reject') return;
    const { x, y } = cellCenter(event.index);
    const isMerge = event.type === 'merge';
    const count = isMerge ? 21 + event.rank * 3 : 9;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (isMerge ? 43 : 23) + Math.random() * (isMerge ? 115 : 46);
      this.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 22,
        life: .35 + Math.random() * .55, size: 1 + Math.random() * 2.8,
        color: i % 3 === 0 ? RANKS[event.rank].light : '#ffdc91',
      });
    }
    if (isMerge) {
      this.shake = Math.min(5.5, 1.2 + event.rank * .65);
      this.popups.push({ x, y: y - 20, age: 0, ...event });
    }
  }

  draw(dt, game, view) {
    this.time += dt;
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    const title = view.title;
    this.backdrop(title);
    if (title) {
      this.titleArt(view.level);
      return;
    }

    this.shake = Math.max(0, this.shake - dt * 15);
    ctx.save();
    if (this.shake && !view.reduced) ctx.translate(Math.sin(this.time * 94) * this.shake, Math.cos(this.time * 77) * this.shake * .4);
    this.board(game, view);
    this.effects(dt, view.reduced);
    ctx.restore();
  }

  backdrop(title) {
    const ctx = this.ctx;
    ctx.fillStyle = linear(ctx, 0, 0, WIDTH, HEIGHT, '#513443', '#3d2837', '#241725');
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const art = this.background;
    if (art.complete && art.naturalWidth) {
      const scale = Math.max(WIDTH / art.naturalWidth, HEIGHT / art.naturalHeight);
      const w = art.naturalWidth * scale;
      const h = art.naturalHeight * scale;
      ctx.globalAlpha = title ? .33 : .25;
      ctx.drawImage(art, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = linear(ctx, 0, 0, 0, HEIGHT, '#291626a1', '#58304767', '#211324f5');
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = halo(ctx, 195, title ? 300 : 245, 270, '#e9944350', '#b3754100');
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    const roofColor = '#351e2fc9';
    for (const [x, y, scale] of [[-15, 196, 1.15], [376, 160, .96], [30, 397, .84], [357, 421, .83]]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.fillStyle = roofColor;
      ctx.fillRect(-46, 24, 92, 105);
      for (let i = -36; i <= 36; i += 18) {
        ctx.fillStyle = '#b67d7155';
        ctx.fillRect(i, 30, 3, 94);
      }
      fillPath(ctx, paths.roof, roofColor);
      strokePath(ctx, paths.roof, '#daa66c60', 1);
      ctx.restore();
    }
    if (title) {
      this.lantern(39, 180, 3);
      this.lantern(350, 195, 1);
      this.lantern(20, 263, 7, .59);
      this.lantern(370, 281, 4, .67);
    }

    for (const mote of this.motes) {
      const y = (mote.y - this.time * mote.speed % HEIGHT + HEIGHT) % HEIGHT;
      const x = mote.x + Math.sin(this.time * 1.7 + mote.y) * 8;
      ctx.globalAlpha = .28 + .24 * Math.sin(mote.y + this.time * 2);
      oval(ctx, x, y, mote.size, mote.size * .94, '#ffd380');
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#dbab714e';
    ctx.lineWidth = 1;
    ctx.strokeRect(9.5, 9.5, WIDTH - 19, HEIGHT - 19);
    for (const x of [9.5, WIDTH - 9.5]) {
      for (const y of [9.5, HEIGHT - 9.5]) diamond(ctx, x, y, 4, '#eec690ad');
    }
  }

  lantern(x, y, offset, scale = 1) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y - 29);
    ctx.scale(scale, scale);
    ctx.rotate(Math.sin(this.time * 1.15 + offset) * .09);
    ctx.fillStyle = '#b37a65';
    ctx.fillRect(-.6, -41, 1.2, 58);
    ctx.fillStyle = halo(ctx, 0, 29, 45, '#ff994f48', '#ff994f00');
    ctx.fillRect(-45, -16, 90, 90);
    oval(ctx, 0, 29, 13, 15, linear(ctx, -13, 18, 14, 36, '#8b3e4d', '#f99b62', '#9b474d'));
    oval(ctx, 0, 29, 5.5, 15, '#fdb5785c');
    rect(ctx, -5.5, 13, 11, 3, 1, '#ffcf8b');
    rect(ctx, -5.5, 43, 11, 3, 1, '#edb474');
    ctx.fillStyle = '#d79970';
    ctx.fillRect(-1, 46, 2, 10);
    diamond(ctx, 0, 57, 3, '#fcb17b');
    ctx.restore();
  }

  titleArt(level) {
    const ctx = this.ctx;
    ctx.fillStyle = halo(ctx, 195, 311, 155, '#f5ba7755', '#f5ba7700');
    ctx.fillRect(37, 153, 316, 316);
    oval(ctx, 195, 311, 105, 105, linear(ctx, 106, 209, 242, 413, '#ffe9b2', '#e3a675', '#8e4d57'));
    ctx.strokeStyle = '#ffd5949c';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(195, 311, 112, 0, Math.PI * 2);
    ctx.stroke();

    for (const [x, y, s, rank, offset] of [[41, 305, 100, 0, 2], [250, 303, 100, 4, 4], [95, 230, 200, 6, 1]]) {
      const dy = Math.sin(this.time * 1.6 + offset) * 2.5;
      ctx.save();
      ctx.shadowColor = '#241324ad';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 5;
      oval(ctx, x + s * .5, y + dy + s * .82, s * .32, s * .14, '#4a2a3c');
      ctx.restore();
      paintPortrait(ctx, x, y + dy, s, rank, this.costume);
    }
    for (let i = 0; i < 8; i++) {
      const a = i * .78 + this.time * .23;
      const pulse = 1.6 + (Math.sin(this.time * 2.2 + i) + 1) * 1.2;
      diamond(ctx, 195 + 133 * Math.cos(a), 324 + 90 * Math.sin(a), pulse, RANKS[LEVELS[level].goal].light);
    }
  }

  board(game, { drag, selected, keyboard }) {
    const ctx = this.ctx;
    ctx.save();
    ctx.shadowColor = '#150b15c9';
    ctx.shadowBlur = 15;
    ctx.shadowOffsetY = 8;
    rect(ctx, left, top, size, size, 19, linear(ctx, left, top, left + size, top + size, '#8a5858', '#513142', '#784b4d'), '#eab877');
    ctx.restore();
    rect(ctx, left + 4, top + 4, size - 8, size - 8, 15, '#352133', '#d49e6a78');
    for (const x of [left + 5, left + size - 5]) {
      for (const y of [top + 5, top + size - 5]) diamond(ctx, x, y, 3.8, '#ffd28e');
    }

    game.board.forEach((rank, index) => {
      const { x, y } = cellCenter(index);
      const flash = this.flashes.get(index);
      if (flash && flash.until <= this.time) this.flashes.delete(index);
      const activeFlash = flash && flash.until > this.time;
      const highlighted = index === selected || index === keyboard || index === drag?.over;
      const wrong = index === drag?.over && rank !== null && rank !== drag.rank;
      const rim = activeFlash && flash.type === 'reject' || wrong ? '#ff8d8a' : '#ffdda1';
      rect(ctx, x - cell / 2, y - cell / 2, cell, cell, 9, '#1e1426', highlighted ? rim : '#9c665c55');
      if (rank === null || drag?.from === index) {
        diamond(ctx, x, y, 4.7, '#bd8a765c');
        oval(ctx, x - 8, y, 1, 1, '#bd8a7640');
        oval(ctx, x + 8, y, 1, 1, '#bd8a7640');
      } else {
        const pulse = activeFlash && flash.type !== 'reject' ? 1 + (flash.until - this.time) * .16 : 1;
        this.tile(x, y, rank, cell * (highlighted ? .94 : .97) * pulse);
      }
    });
    if (drag) {
      ctx.save();
      ctx.shadowColor = '#0b070eb0';
      ctx.shadowBlur = 17;
      ctx.shadowOffsetY = 5;
      this.tile(drag.x, drag.y, drag.rank, cell * 1.12);
      ctx.restore();
    }
  }

  tile(x, y, rank, s) {
    const ctx = this.ctx;
    const { light, ground } = RANKS[rank];
    const sx = x - s / 2;
    const sy = y - s / 2;
    ctx.save();
    rect(ctx, sx, sy, s, s, 8, linear(ctx, sx, sy, x, sy + s, light, ground, '#251725'), '#ffffff44');
    ctx.clip();
    paintPortrait(ctx, x - s * .39, sy + s * .025, s * .78, rank, this.costume);
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    rect(ctx, sx + 2.5, sy + 2.5, 15.5, 13, 4, '#281829df');
    ctx.fillStyle = '#ffe5ad';
    ctx.textAlign = 'center';
    ctx.font = 'bold 8px Georgia, serif';
    ctx.fillText(numerals[rank], sx + 10.25, sy + 12);
    ctx.fillStyle = '#281827de';
    ctx.fillRect(sx, sy + s * .79, s, s * .21);
    ctx.fillStyle = '#fff0d0';
    ctx.font = '700 9.5px system-ui, sans-serif';
    ctx.fillText(labels[rank], x, sy + s * .929, s - 6);
    ctx.restore();
  }

  effects(dt, reduced) {
    const ctx = this.ctx;
    this.particles = this.particles.filter(p => {
      p.life -= dt;
      if (p.life <= 0 || reduced) return false;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 80 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 2.6);
      diamond(ctx, p.x, p.y, p.size, p.color);
      return true;
    });
    this.popups = this.popups.filter(p => {
      p.age += dt;
      if (p.age > 1.1) return false;
      const y = p.y - (reduced ? 14 : p.age * 42);
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#412333';
      ctx.globalAlpha = Math.min(1, (1.1 - p.age) * 4);
      ctx.fillStyle = '#ffebb0';
      ctx.font = 'bold 19px Georgia, serif';
      const line = '+' + p.points + (p.combo > 1 ? '  ×' + p.combo : '');
      ctx.strokeText(line, p.x, y);
      ctx.fillText(line, p.x, y);
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.strokeText('+' + p.coins + ' tribute', p.x, y + 15);
      ctx.fillText('+' + p.coins + ' tribute', p.x, y + 15);
      return true;
    });
    ctx.globalAlpha = 1;
  }
}
