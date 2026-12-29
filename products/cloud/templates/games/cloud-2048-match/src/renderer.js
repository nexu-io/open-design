import { FIELD, palette } from './config.js';
import { fits } from './game.js';

const { width, height, left, top, cell, row, tile, tileHeight, rows, columns } = FIELD;
const TAU = Math.PI * 2;

function round(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function wash(ctx, y, h, ...stops) {
  const gradient = ctx.createLinearGradient(0, y, 0, y + h);
  stops.forEach(([position, color]) => gradient.addColorStop(position, color));
  return gradient;
}

function cloudPath(ctx) {
  ctx.beginPath();
  ctx.moveTo(-24, 12);
  ctx.bezierCurveTo(-36, 12, -39, -5, -25, -8);
  ctx.bezierCurveTo(-27, -20, -10, -26, -3, -16);
  ctx.bezierCurveTo(6, -26, 23, -20, 23, -8);
  ctx.bezierCurveTo(39, -10, 42, 12, 27, 12);
  ctx.closePath();
}

function cloud(ctx, x, y, size, alpha = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.globalAlpha = alpha;
  cloudPath(ctx);
  ctx.fillStyle = wash(ctx, -25, 39, [0, '#ffffff'], [.55, '#f6fcff'], [1, '#b5d7ee']);
  ctx.fill();
  ctx.restore();
}

function star(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x + radius * .15, y - radius * .15, x + radius * .73, y);
  ctx.quadraticCurveTo(x + radius * .16, y + radius * .16, x, y + radius);
  ctx.quadraticCurveTo(x - radius * .16, y + radius * .16, x - radius * .73, y);
  ctx.quadraticCurveTo(x - radius * .15, y - radius * .15, x, y - radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function tileSprite(value) {
  const art = document.createElement('canvas');
  art.width = 220;
  art.height = 200;
  const ctx = art.getContext('2d');
  const [light, mid, deep, ink] = palette(value);
  ctx.scale(2, 2);
  ctx.translate(55, 48);
  ctx.scale(1.15, 1.15);
  ctx.shadowColor = '#27557d70';
  ctx.shadowBlur = 9;
  ctx.shadowOffsetY = 5;
  ctx.save();
  ctx.scale(1, 1.34);
  cloudPath(ctx);
  ctx.fillStyle = deep;
  ctx.fill();
  ctx.restore();

  ctx.shadowColor = 'transparent';
  ctx.save();
  ctx.translate(0, -3);
  ctx.scale(1, 1.3);
  cloudPath(ctx);
  ctx.fillStyle = wash(ctx, -22, 35, [0, light], [.58, mid], [1, deep]);
  ctx.fill();
  ctx.strokeStyle = '#faffffbc';
  ctx.lineWidth = .68;
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.ellipse(-14, -20, 11, 3.7, -.27, 0, TAU);
  ctx.ellipse(-25, -10, 4, 1.45, -.42, 0, TAU);
  ctx.fillStyle = '#ffffff88';
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${value >= 1000 ? 22 : value >= 100 ? 25 : 31}px system-ui, sans-serif`;
  ctx.fillStyle = ink;
  ctx.shadowColor = '#ffffffd0';
  ctx.shadowOffsetY = .9;
  ctx.fillText(String(value), 0, -.2);
  return art;
}

export class Renderer {
  time = 0;
  shake = 0;
  particles = [];
  popups = [];
  rings = [];
  sprites = new Map();

  constructor(canvas, reduced) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.reduced = reduced;
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.refreshSize();
  }

  refreshSize() {
    const bounds = this.canvas.getBoundingClientRect();
    const density = Math.min(2.5, window.devicePixelRatio || 1);
    const pixelsWide = Math.max(1, Math.round(bounds.width * density));
    const pixelsHigh = Math.max(1, Math.round(bounds.height * density));
    if (this.canvas.width !== pixelsWide || this.canvas.height !== pixelsHigh) {
      this.canvas.width = pixelsWide;
      this.canvas.height = pixelsHigh;
    }
  }

  reset() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.rings.length = 0;
    this.shake = 0;
  }

  columnAt(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    const x = (clientX - bounds.left) * width / bounds.width;
    const y = (clientY - bounds.top) * height / bounds.height;
    const lane = Math.floor((x - left) / cell);
    return y >= top - 18 && y < top + rows * row + 18 && lane >= 0 && lane < columns ? lane : -1;
  }

  point(column, index) {
    return [left + column * cell + tile / 2, top + (rows - 1 - index) * row + tileHeight / 2];
  }

  piece(value, x, y, size = 1, tilt = 0, opacity = 1) {
    if (!this.sprites.has(value)) this.sprites.set(value, tileSprite(value));
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    if (tilt) ctx.rotate(tilt);
    ctx.globalAlpha *= opacity;
    ctx.drawImage(this.sprites.get(value), -42 * size, -39 * size, 84 * size, 78 * size);
    ctx.restore();
  }

  receive(event) {
    if (event.type === 'start') this.reset();
    if (event.type === 'victory') {
      if (!this.reduced) this.burst(195, 230, '#ffdc8f', 32, 195);
      return;
    }
    if (event.type === 'blocked') {
      this.popups.push({ x: this.point(event.column, 6)[0], y: top + 38, text: 'Full', life: .7, span: .7, color: '#92475d' });
      return;
    }
    if (event.type !== 'land' && event.type !== 'merge') return;
    const merge = event.type === 'merge';
    const [x, y] = this.point(event.column, event.row);
    const tint = palette(event.value)[1];
    this.rings.push({ x, y, life: .34, span: .34, tint, merge });
    if (!this.reduced) this.burst(x, y, tint, merge ? 12 + Math.min(event.chain, 5) * 3 : 5, merge ? 130 : 55);
    if (merge) {
      this.shake = this.reduced ? 0 : Math.min(5.5, 1 + event.chain * 1.25);
      const text = event.chain > 1 ? `×${event.chain} chain  +${event.points}` : `+${event.points}`;
      this.popups.push({ x: Math.max(74, Math.min(width - 74, x)), y: Math.max(278, y - 18), text, life: .85, span: .85, color: '#1d4268' });
    }
  }

  burst(x, y, tint, count, speed) {
    for (let i = 0; i < count; i++) {
      const angle = i / count * TAU + Math.random() * .55;
      const impulse = speed * (.43 + Math.random() * .73);
      const span = .25 + Math.random() * .5;
      this.particles.push({
        x, y, vx: Math.cos(angle) * impulse, vy: Math.sin(angle) * impulse - 22,
        life: span, span, size: 1.4 + Math.random() * 3, color: i % 3 ? tint : '#fffdf5', spark: i % 4 === 0
      });
    }
  }

  update(dt, pause) {
    if (!this.reduced) this.time += dt;
    if (pause) return;
    this.shake = Math.max(0, this.shake - dt * 19);
    for (const particle of this.particles) {
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 110 * dt;
      particle.life -= dt;
    }
    for (const item of this.popups) {
      if (!this.reduced) item.y -= 28 * dt;
      item.life -= dt;
    }
    for (const ring of this.rings) ring.life -= dt;
    this.particles = this.particles.filter(particle => particle.life > 0);
    this.popups = this.popups.filter(item => item.life > 0);
    this.rings = this.rings.filter(ring => ring.life > 0);
  }

  sky(game) {
    const ctx = this.ctx;
    const title = game.phase === 'title';
    ctx.fillStyle = wash(ctx, 0, height, [0, game.stage.sky], [.62, '#e3f2ef'], [1, '#9bbfa4']);
    ctx.fillRect(0, 0, width, height);
    if (this.image.complete && this.image.naturalWidth) {
      const scale = Math.max(width / this.image.naturalWidth, height / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      ctx.drawImage(this.image, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = wash(ctx, 0, height, [0, game.stage.sky + (title ? '65' : '9c')], [.5, '#dff5fd46'], [.76, '#e3f5f258'], [1, '#50846a2e']);
    ctx.fillRect(0, 0, width, height);

    const drift = Math.sin(this.time * .26);
    cloud(ctx, 9 + drift * 10, 253, 1.4, .42);
    cloud(ctx, 377 - drift * 13, 320, 1.5, .48);
    cloud(ctx, 56 - drift * 13, 747, 1.8, .62);
    cloud(ctx, 348 + drift * 9, 754, 1.8, .5);
    for (let i = 0; i < 14; i++) {
      const x = (25 + i * 83.13) % width;
      const y = 41 + (i * 113.7) % 734;
      const pulse = .22 + .45 * Math.pow(Math.sin(this.time * .65 + i), 2);
      ctx.globalAlpha = pulse;
      star(ctx, x + Math.sin(this.time * .4 + i) * 8, y, 2 + i % 3, '#fffdf2');
    }
    ctx.globalAlpha = 1;
  }

  titleArt() {
    const ctx = this.ctx;
    const time = this.time;
    const float = (offset, amplitude) => Math.sin(time * 1.3 + offset) * amplitude;
    cloud(ctx, 195, 94 + float(1, 4), 1.03);
    star(ctx, 224, 76, 10, '#f9fcfa');
    star(ctx, 164, 92, 5.5, '#f9fcfa');

    const halo = ctx.createRadialGradient(195, 471, 18, 195, 471, 185);
    halo.addColorStop(0, '#fefffca8');
    halo.addColorStop(1, '#f9fcff00');
    ctx.fillStyle = halo;
    ctx.fillRect(8, 288, 374, 330);
    ctx.save();
    ctx.translate(195, 493);
    ctx.rotate(-.23);
    for (const [rx, ry, alpha] of [[155, 61, .68], [164, 70, .35]]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, .08, TAU - .1);
      ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
    ctx.restore();
    cloud(ctx, 110, 532 + float(0, 4), 1.75, .88);
    cloud(ctx, 280, 527 + float(2, 3), 1.95, .82);
    cloud(ctx, 197, 565 + float(3, 3), 2.55, .9);
    this.piece(64, 105, 490 + float(0, 6), 1.55, -.17);
    this.piece(256, 289, 496 + float(2, 8), 1.59, .19);
    this.piece(2048, 195, 447 + float(1, 8), 2.64, -.075);
    this.piece(16, 238, 544 + float(0, 5), 1.02, .16);
    for (const [x, y, r] of [[58, 439, 10], [296, 400, 12], [333, 518, 8], [124, 393, 6], [110, 556, 9], [273, 570, 7]]) {
      star(ctx, x, y + float(x, 4), r, '#fffdf0');
    }
  }

  field(game, hovered) {
    const ctx = this.ctx;
    const motion = game.motion;
    ctx.save();
    ctx.translate(Math.sin(this.time * 88) * this.shake, Math.cos(this.time * 72) * this.shake * .3);

    const panelX = left - 10;
    const panelY = top - 9;
    const panelWidth = cell * columns + 13;
    ctx.shadowColor = '#2a5b7866';
    ctx.shadowBlur = 15;
    ctx.shadowOffsetY = 5;
    round(ctx, panelX, panelY, panelWidth, rows * row + 17, 24, '#edfaffd9');
    ctx.shadowColor = 'transparent';
    round(ctx, panelX + 1, panelY + 1, panelWidth - 2, rows * row + 15, 23, wash(ctx, panelY, 437, [0, '#f3fdffdd'], [1, '#b5dce9dd']));

    for (let column = 0; column < columns; column++) {
      const selected = hovered === column;
      const playable = fits(game.board, column, game.active);
      const x = left + column * cell;
      round(ctx, x - 1, top - 1, tile + 2, rows * row + 1, 17, wash(ctx, top, 420,
        [0, selected ? '#a8d7efda' : '#cbe4eeae'], [1, selected ? '#e5f7fe' : '#e5f4f8bf']));

      for (let index = 0; index < rows; index++) {
        const [cx, cy] = this.point(column, index);
        if (!game.board[column][index]) {
          ctx.beginPath();
          ctx.arc(cx, cy, 2.1, 0, TAU);
          ctx.fillStyle = selected ? '#6cabc8' : '#8dbaca81';
          ctx.fill();
        }
      }
      const stack = game.board[column];
      stack.forEach((value, index) => {
        const [cx, cy] = this.point(column, index);
        let size = 1.0;
        let offset = 0;
        if (motion?.type === 'merge') {
          const progress = 1 - motion.left / motion.time;
          if (motion.column === column && motion.row === index) size += .24 * Math.sin(Math.PI * Math.sqrt(progress));
          if (motion.from.column !== motion.column && motion.from.column === column && index >= motion.from.row) {
            offset = -row * (1 - Math.min(1, progress * 1.55)) ** 2;
          }
        }
        this.piece(value, cx, cy + offset, size);
      });

      if (game.phase === 'playing' && !motion && selected && playable) {
        const target = Math.min(rows - 1, stack.length);
        const [cx, cy] = this.point(column, target);
        this.piece(game.active, cx, cy, .98, 0, .33);
      }
    }

    if (motion?.type === 'drop') {
      const [cx, cy] = this.point(motion.column, motion.row);
      const progress = 1 - motion.left / motion.time;
      const y = 249 + (cy - 249) * progress ** 1.75;
      this.piece(motion.value, cx, y, 1.0 + .08 * Math.sin(Math.PI * progress), 0);
    }
    this.effects();
    ctx.restore();
  }

  effects() {
    const ctx = this.ctx;
    for (const ring of this.rings) {
      const p = 1 - ring.life / ring.span;
      ctx.globalAlpha = (1 - p) * .8;
      ctx.beginPath();
      ctx.ellipse(ring.x, ring.y, 14 + p * (ring.merge ? 27 : 16), 8 + p * 15, 0, 0, TAU);
      ctx.strokeStyle = ring.tint;
      ctx.lineWidth = 2.4 - p * 1.6;
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.globalAlpha = p.life / p.span;
      if (p.spark) {
        star(ctx, p.x, p.y, p.size * 1.6, p.color);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, TAU);
        ctx.fillStyle = p.color;
        ctx.fill();
      }
    }
    for (const item of this.popups) {
      ctx.globalAlpha = Math.min(1, item.life * 3.5);
      ctx.font = '850 16px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#f6fcff';
      ctx.fillStyle = item.color;
      ctx.strokeText(item.text, item.x, item.y);
      ctx.fillText(item.text, item.x, item.y);
    }
    ctx.globalAlpha = 1;
  }

  render(game, hover) {
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    this.sky(game);
    if (game.phase === 'title') this.titleArt();
    else this.field(game, hover);
  }
}
