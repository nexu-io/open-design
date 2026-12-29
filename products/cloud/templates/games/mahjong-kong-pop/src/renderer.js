import { INK, RANKS, TABLE } from './config.js';

const { width: W, height: H, cols: COLS } = TABLE;
const TILE_W = 51;
const TILE_H = 62;
const STEP_X = 56.5;
const STEP_Y = 68;

export function tilePosition(tile) {
  return { x: 43.25 + tile.slot % COLS * STEP_X, y: 193 + Math.floor(tile.slot / COLS) * STEP_Y };
}

export function hitTile(tiles, x, y, selection) {
  return tiles.find(tile => {
    const pos = tilePosition(tile);
    const lift = selection.includes(tile.id) ? 5 : 0;
    return x >= pos.x && x < pos.x + TILE_W && y >= pos.y - lift && y <= pos.y - lift + TILE_H + 4;
  });
}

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

function disc(ctx, x, y, radius, fill, stroke) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function vertical(ctx, y, height, colors) {
  const fill = ctx.createLinearGradient(0, y, 0, y + height);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

const PIP_POSITIONS = [
  [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8],
  [0, 2, 3, 5, 6, 8], [0, 2, 3, 4, 5, 6, 8], [0, 1, 2, 3, 5, 6, 7, 8],
  [0, 1, 2, 3, 4, 5, 6, 7, 8],
];

function tileFace(ctx, face) {
  const suit = Math.floor(face / 9);
  const rank = face % 9;
  if (suit === 2) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 22px system-ui';
    ctx.fillStyle = INK.jade;
    ctx.fillText(RANKS[rank], 25.5, 22);
    ctx.font = 'bold 15px system-ui';
    ctx.fillStyle = INK.red;
    ctx.fillText('萬', 25.5, 42);
    return;
  }
  for (const pip of PIP_POSITIONS[rank]) {
    const x = 25.5 + (pip % 3 - 1) * 10;
    const y = 30 + (Math.floor(pip / 3) - 1) * 12;
    const color = pip === 4 || !rank ? INK.red : suit ? INK.bamboo : INK.blue;
    if (suit === 0) {
      const radius = rank === 0 ? 11 : 3.8;
      disc(ctx, x, y, radius, color);
      disc(ctx, x, y, radius * .66, null, INK.ivory);
      disc(ctx, x, y, radius * .22, INK.ivory);
    } else {
      const length = rank === 0 ? 25 : 9;
      box(ctx, x - 2.7, y - length / 2, 5.4, length, 2, color);
      box(ctx, x - 3.6, y - 0.7, 7.2, 1.4, .7, color);
      box(ctx, x - 1.2, y - length * .33, 1, length * .23, .5, '#ffffff82');
      if (!rank) {
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(x, y - 1);
        ctx.quadraticCurveTo(x + 10, y - 10, x + 13, y - 16);
        ctx.moveTo(x, y + 6);
        ctx.quadraticCurveTo(x - 10, y, x - 13, y - 5);
        ctx.stroke();
      }
    }
  }
  ctx.fillStyle = [INK.blue, INK.bamboo, INK.red][suit];
  ctx.font = 'bold 8px system-ui';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(String(rank + 1), 6, 5);
}

function drawTile(ctx, face, x, y, { scale = 1, angle = 0, selected = false, hint = false, focused = false } = {}) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.shadowColor = '#071f2b94';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 5;
  box(ctx, 0, 6, TILE_W, TILE_H, 8, vertical(ctx, 47, 22, ['#5c9d77', '#245c48', '#102f29']));
  ctx.shadowColor = 'transparent';
  box(ctx, 0, 0, TILE_W, TILE_H, 8, vertical(ctx, 0, TILE_H, ['#fffdf0', selected ? '#ffe099' : '#f8e8c9', '#d9b585']));
  box(ctx, 2.3, 2.3, TILE_W - 4.6, TILE_H - 7, 6, vertical(ctx, 2, 55, ['#fffef6', selected ? '#fff1bd' : '#fff1d8']));
  box(ctx, 8, 3, TILE_W - 16, 1.4, .7, '#fff');
  tileFace(ctx, face);
  if (selected || hint || focused) {
    ctx.lineWidth = focused ? 2 : 2.5;
    if (hint && !selected && !focused) ctx.setLineDash([4, 3]);
    box(ctx, -1, -1, TILE_W + 2, TILE_H + 5, 9, null, focused ? '#fff' : '#ffc861');
  }
  ctx.restore();
}

function cloud(ctx, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.moveTo(-48, 12);
  ctx.lineTo(42, 12);
  ctx.quadraticCurveTo(56, 12, 56, 4);
  ctx.quadraticCurveTo(55, -5, 37, -4);
  ctx.quadraticCurveTo(37, -17, 19, -17);
  ctx.quadraticCurveTo(7, -18, 3, -10);
  ctx.quadraticCurveTo(-14, -24, -30, -10);
  ctx.quadraticCurveTo(-36, -6, -36, 0);
  ctx.lineTo(-63, 0);
  ctx.stroke();
  ctx.restore();
}

function corner(ctx, x, y, flipX, flipY) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(flipX, flipY);
  ctx.beginPath();
  ctx.moveTo(0, 29);
  ctx.lineTo(0, 9);
  ctx.quadraticCurveTo(0, 0, 9, 0);
  ctx.lineTo(32, 0);
  ctx.moveTo(6, 20);
  ctx.lineTo(6, 10);
  ctx.lineTo(11, 10);
  ctx.lineTo(11, 6);
  ctx.lineTo(20, 6);
  ctx.stroke();
  disc(ctx, 36, 0, 1.6, '#d1aa69');
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.time = 0;
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(width * ratio));
    this.canvas.height = Math.max(1, Math.round(height * ratio));
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
  }

  burst({ type, removed, points, combo }) {
    let centerX = 0;
    let centerY = 0;
    const colors = ['#f5d080', '#fff4cf', '#80d2ae', '#f8a47a'];
    for (const tile of removed) {
      const { x, y } = tilePosition(tile);
      centerX += x + TILE_W / 2;
      centerY += y + TILE_H / 2;
      if (this.motion.matches) continue;
      for (let i = 0; i < (type === 'Kong' ? 19 : 11); i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 35 + Math.random() * 170;
        const life = .34 + Math.random() * .52;
        this.particles.push({
          x: x + TILE_W / 2, y: y + TILE_H / 2,
          dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed,
          life, duration: life, size: 1 + Math.random() * 3, color: colors[i % colors.length],
        });
      }
    }
    this.popups.push({
      x: Math.max(92, Math.min(W - 92, centerX / removed.length)),
      y: centerY / removed.length, life: 1.15, text: type.toUpperCase() + '  +' + points, combo,
    });
    this.shake = this.motion.matches ? 0 : type === 'Kong' ? .24 : .10;
  }

  backdrop() {
    const ctx = this.ctx;
    ctx.fillStyle = vertical(ctx, 0, H, ['#fcf3db', '#b6d2be', '#4f8e79']);
    ctx.fillRect(0, 0, W, H);
    const image = this.background;
    if (image.naturalWidth) {
      const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    }
    ctx.fillStyle = vertical(ctx, 0, H, ['#fff4dbc9', '#e0e6c18f', '#5c9d83d9']);
    ctx.fillRect(0, 0, W, H);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#f8f5dca8';
    cloud(ctx, 63, 194, 1.34);
    cloud(ctx, 362, 121, 1.2);
    cloud(ctx, 394, 539, 1.55);
    cloud(ctx, 16, 666, 1.4);
    for (let i = 0; i < 26; i++) {
      const drift = this.motion.matches ? 0 : this.time * (4 + i % 3);
      disc(ctx, (i * 97.3 + Math.sin(i) * 18) % W, (H + (i * 53.7 - drift) % H) % H, 1 + i % 3 * .45, '#fff4d780');
    }
  }

  frame(y, h) {
    const ctx = this.ctx;
    ctx.save();
    ctx.shadowColor = '#123b3260';
    ctx.shadowBlur = 23;
    ctx.shadowOffsetY = 13;
    box(ctx, 23, y + 9, 374, h, 24, '#365c49');
    ctx.shadowColor = 'transparent';
    box(ctx, 22, y, 376, h, 25, vertical(ctx, y, h, ['#3b765d', '#183e33']), '#f2d89c');
    box(ctx, 31, y + 9, 358, h - 18, 19, vertical(ctx, y, h, ['#327b64', '#20594a', '#153d34']), '#10392d');
    ctx.strokeStyle = '#c9a268af';
    corner(ctx, 37, y + 15, 1, 1);
    corner(ctx, 383, y + 15, -1, 1);
    corner(ctx, 37, y + h - 15, 1, -1);
    corner(ctx, 383, y + h - 15, -1, -1);

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(32, y + 10, 356, h - 20, 18);
    ctx.clip();
    ctx.beginPath();
    for (let row = 0; row < h / 12; row++) {
      for (let col = 0; col < 28; col++) {
        const i = row * 28 + col;
        const x = 35 + col * 13 + (row % 2) * 6;
        const grainY = y + 12 + row * 12;
        const grain = i % 7 ? 1.1 : 2;
        ctx.rect(x, grainY, grain, grain);
      }
    }
    ctx.fillStyle = '#eaf7d521';
    ctx.fill();
    disc(ctx, 210, y + h / 2, Math.min(126, h * .38), null, '#e7d49740');
    disc(ctx, 210, y + h / 2, Math.min(117, h * .35), null, '#e7d49729');
    ctx.strokeStyle = '#e7d4973e';
    cloud(ctx, 48, y + h - 39, 1.18);
    cloud(ctx, 369, y + 49, 1.15);
    ctx.restore();
    ctx.restore();
  }

  cover() {
    const ctx = this.ctx;
    this.frame(248, 243);
    const bob = this.motion.matches ? 0 : Math.sin(this.time * 2) * 4;
    drawTile(ctx, 17, 98, 331 + bob, { scale: 1.52, angle: -.20 });
    drawTile(ctx, 4, 254, 312 - bob, { scale: 1.47, angle: .23 });
    drawTile(ctx, 22, 167, 300 + bob * .6, { scale: 1.68, angle: -.04 });
    ctx.fillStyle = '#fae5ad';
    ctx.font = '700 11px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('吃  /  CHOW     碰  /  PONG     槓  /  KONG', 210, 454);
    for (const [x, y, size] of [[119, 305, 7], [300, 401, 8], [319, 318, 5], [90, 414, 5], [210, 276, 4]]) {
      ctx.beginPath();
      ctx.moveTo(x, y - size);
      ctx.quadraticCurveTo(x + 1, y - 1, x + size, y);
      ctx.quadraticCurveTo(x + 1, y + 1, x, y + size);
      ctx.quadraticCurveTo(x - 1, y + 1, x - size, y);
      ctx.quadraticCurveTo(x - 1, y - 1, x, y - size);
      ctx.fill();
    }
  }

  board(game, focused) {
    this.frame(170, 381);
    const ctx = this.ctx;
    for (let slot = 0; slot < TABLE.rows * COLS; slot++) {
      const { x, y } = tilePosition({ slot });
      box(ctx, x + 1, y + 1, TILE_W - 2, TILE_H + 2, 7, '#102e2631', '#b2cd9428');
    }
    for (const tile of game.tiles) {
      const { x, y } = tilePosition(tile);
      const selected = game.selected.includes(tile.id);
      drawTile(ctx, tile.face, x, y - (selected ? 5 : 0), {
        selected, hint: game.highlight.includes(tile.id), focused: focused === tile.id,
      });
    }
  }

  effects(dt) {
    const ctx = this.ctx;
    this.particles = this.particles.filter(p => (p.life -= dt) > 0);
    this.popups = this.popups.filter(p => (p.life -= dt) > 0);
    this.shake = Math.max(0, this.shake - dt);
    ctx.save();
    for (const p of this.particles) {
      p.x += p.dx * dt;
      p.y += p.dy * dt;
      p.dy += 240 * dt;
      ctx.globalAlpha = p.life / p.duration;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    }
    for (const p of this.popups) {
      const y = p.y - (this.motion.matches ? 25 : (1.15 - p.life) * 52);
      ctx.globalAlpha = Math.min(1, p.life * 3.5);
      ctx.fillStyle = '#fff0ba';
      ctx.strokeStyle = '#17392e';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.font = '900 23px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeText(p.text, p.x, y);
      ctx.fillText(p.text, p.x, y);
      if (p.combo > 1) {
        ctx.font = '800 13px system-ui';
        ctx.strokeText('×' + p.combo + ' COMBO', p.x, y + 23);
        ctx.fillText('×' + p.combo + ' COMBO', p.x, y + 23);
      }
    }
    ctx.restore();
  }

  draw(game, dt, focused) {
    const ctx = this.ctx;
    this.time += dt;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    this.backdrop();
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.time * 110) * this.shake * 19, Math.cos(this.time * 92) * this.shake * 9);
    if (game.phase === 'ready') this.cover();
    else this.board(game, focused);
    this.effects(dt);
    ctx.restore();
  }
}
