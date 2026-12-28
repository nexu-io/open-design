import { BOARD, LEVELS, MOTION, PALETTE, REALMS } from './config.js';

const TAU = 2 * Math.PI;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const ease = progress => 1 - (1 - clamp(progress, 0, 1)) ** 3;

function surface(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function gradient(ctx, x1, y1, x2, y2, colors) {
  const paint = ctx.createLinearGradient(x1, y1, x2, y2);
  colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
  return paint;
}

function path(ctx, color, paint) {
  ctx.beginPath();
  paint(ctx);
  ctx.fillStyle = color;
  ctx.fill();
}

function round(ctx, x, y, radius, color) {
  path(ctx, color, pen => pen.arc(x, y, radius, 0, TAU));
}

function diamond(ctx, x, y, size, color) {
  path(ctx, color, pen => {
    pen.moveTo(x, y - size);
    pen.lineTo(x + size * .7, y);
    pen.lineTo(x, y + size);
    pen.lineTo(x - size * .7, y);
  });
}

function mountains(ctx, w, h, color, y, lift, offset) {
  path(ctx, color, pen => {
    pen.moveTo(-w * .08, h);
    pen.lineTo(-w * .08, y);
    for (let i = 0; i < 8; i++) {
      const x = i * w / 6;
      const peak = y - lift * (.5 + .45 * Math.sin(i * 5.2 + offset));
      pen.quadraticCurveTo(x - w * .028, peak - h * .035, x, peak);
      pen.bezierCurveTo(x + w * .055, peak + h * .015, x + w * .07, y + h * .06, x + w * .17, y);
    }
    pen.lineTo(w * 1.25, h);
  });
}

function hatch(ctx, w, h, color, seed) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = .6;
  ctx.beginPath();
  for (let i = 0; i < 112; i++) {
    const x = ((i * 147 + seed * 73) % 401) / 401 * w;
    const y = ((i * 173 + seed * 99) % 337) / 337 * h;
    ctx.moveTo(x, y);
    ctx.lineTo(x + 1 + i % 4, y - .4);
  }
  ctx.stroke();
  ctx.restore();
}

function ornament(ctx, w, h, kind, light, dark) {
  ctx.save();
  ctx.translate(w / 2, h * .49);
  const size = Math.min(w, h);
  ctx.scale(size, size);
  if (kind === 'hero') {
    round(ctx, 0, -.12, .205, '#f9ae58');
    round(ctx, 0, -.133, .194, '#fff0aa');
    path(ctx, '#bd6244', pen => {
      pen.moveTo(-.20, .35); pen.quadraticCurveTo(-.12, .22, -.085, .10);
      pen.lineTo(-.067, -.02); pen.lineTo(.063, -.025);
      pen.quadraticCurveTo(.056, .20, .16, .31);
      pen.quadraticCurveTo(.008, .37, -.20, .35);
    });
    path(ctx, '#512638', pen => {
      pen.moveTo(-.19, .36); pen.quadraticCurveTo(-.10, .19, -.076, .074);
      pen.quadraticCurveTo(-.14, .007, -.083, -.068);
      pen.lineTo(.075, -.069); pen.quadraticCurveTo(.111, -.003, .049, .072);
      pen.quadraticCurveTo(.047, .177, .106, .32);
      pen.quadraticCurveTo(-.022, .38, -.19, .36);
    });
    path(ctx, '#512638', pen => {
      pen.moveTo(-.181, -.055); pen.quadraticCurveTo(-.067, -.15, -.01, -.206);
      pen.quadraticCurveTo(.057, -.152, .179, -.061);
      pen.quadraticCurveTo(.031, -.027, -.181, -.055);
    });
    path(ctx, '#ffd17d', pen => {
      pen.moveTo(-.14, -.065); pen.lineTo(-.015, -.188); pen.lineTo(.128, -.067);
      pen.quadraticCurveTo(-.02, -.103, -.14, -.065);
    });
    ctx.strokeStyle = '#ffd882';
    ctx.lineWidth = .012;
    ctx.beginPath(); ctx.moveTo(.034, .103); ctx.quadraticCurveTo(.20, .12, .205, .22); ctx.stroke();
    surface(ctx, .17, .20, .073, .08, .018, '#ffdb87', '#9d4c3a');
    diamond(ctx, -.30, -.19, .033, light);
    diamond(ctx, .30, -.25, .027, light);
  } else {
    ctx.lineWidth = .009;
    ctx.strokeStyle = light;
    ctx.globalAlpha = .64;
    ctx.beginPath();
    if (kind === 'tall') {
      ctx.moveTo(-.13, .52);
      ctx.bezierCurveTo(.25, .22, -.25, -.09, .035, -.58);
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.translate(.025 * Math.sin(i * 1.6), -.37 + i * .23);
        ctx.scale(i % 2 ? -1 : 1, 1);
        path(ctx, light, pen => {
          pen.moveTo(0, .12); pen.quadraticCurveTo(.02, -.13, .27, -.17);
          pen.quadraticCurveTo(.23, .015, 0, .12);
        });
        ctx.restore();
      }
    } else if (kind === 'wide') {
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath(); ctx.ellipse(i * .28, -.025 + Math.abs(i) * .10, .27, .135, 0, Math.PI, TAU); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(i * .28, .055 + Math.abs(i) * .10, .22, .11, 0, Math.PI, TAU); ctx.stroke();
      }
      diamond(ctx, 0, -.24, .049, light);
    } else {
      for (let i = 0; i < 5; i++) {
        ctx.rotate(TAU / 5);
        path(ctx, light, pen => {
          pen.moveTo(0, .027); pen.bezierCurveTo(-.14, -.07, -.107, -.182, 0, -.241);
          pen.bezierCurveTo(.12, -.18, .125, -.07, 0, .027);
        });
      }
      round(ctx, 0, 0, .06, dark);
      round(ctx, 0, 0, .028, light);
    }
  }
  ctx.restore();
}

function tileFace(ctx, w, h, kind) {
  const [light, mid, shade, deep, rim] = PALETTE[kind];
  const radius = Math.min(w, h) * .145;
  ctx.save();
  ctx.beginPath(); ctx.roundRect(0, 0, w, h, radius); ctx.clip();
  ctx.fillStyle = gradient(ctx, 0, 0, w * .26, h, [light, mid, shade]);
  ctx.fillRect(0, 0, w, h);
  const wash = ctx.createRadialGradient(w * .47, h * .13, 0, w * .47, h * .13, w * .55);
  wash.addColorStop(0, '#fff5ba78'); wash.addColorStop(1, '#fff5ba00');
  ctx.fillStyle = wash; ctx.fillRect(0, 0, w, h);
  hatch(ctx, w, h, '#fff4cc45', kind.length);
  ctx.save();
  ctx.shadowColor = '#40273e84'; ctx.shadowBlur = 4; ctx.shadowOffsetY = -1;
  mountains(ctx, w, h, mid, h * .66, h * .30, 1);
  mountains(ctx, w, h, shade, h * .83, h * .22, 4);
  mountains(ctx, w, h, deep, h * 1.01, h * .21, 8);
  ctx.restore();
  ornament(ctx, w, h, kind, rim, deep);
  ctx.restore();
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(.6, .6, w - 1.2, h - 1.2, radius);
  ctx.strokeStyle = gradient(ctx, 0, 1, 0, h, [rim, '#fff3c340', '#f5cf8760']); ctx.stroke();
  ctx.beginPath(); ctx.roundRect(3.5, 3.5, w - 7, h - 7, radius * .77);
  ctx.strokeStyle = '#ffedb64a'; ctx.stroke();
}

export class Renderer {
  constructor(canvas, slot) {
    this.canvas = canvas;
    this.slot = slot;
    this.ctx = canvas.getContext('2d');
    this.background = document.createElement('canvas');
    this.tiles = new Map();
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)');
    this.image = new Image();
    this.image.onload = () => { this.backgroundDirty = true; };
    this.image.src = './assets/bg.jpg';
    this.time = 0;
    this.reset();
    this.resize();
  }

  reset() {
    this.animations = new Map();
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.exitStart = null;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const area = this.slot.getBoundingClientRect();
    this.width = bounds.width;
    this.height = bounds.height;
    this.scale = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(this.width * this.scale));
    this.canvas.height = Math.max(1, Math.round(this.height * this.scale));
    this.background.width = this.canvas.width;
    this.background.height = this.canvas.height;
    this.backgroundDirty = true;
    this.cell = Math.max(1, Math.floor(Math.min((area.width - 24) / BOARD.columns, (area.height - 49) / BOARD.rows, 85)));
    this.boardWidth = this.cell * BOARD.columns;
    this.boardHeight = this.cell * BOARD.rows;
    this.left = (area.left - bounds.left) + (area.width - this.boardWidth) / 2;
    this.top = (area.top - bounds.top) + (area.height - this.boardHeight - 14) / 2;
    this.tiles.clear();
  }

  cacheBackground() {
    const ctx = this.background.getContext('2d');
    const { width: w, height: h } = this;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, 0, w * .7, h, ['#243852', '#243047', '#10182a']);
    ctx.fillRect(0, 0, w, h);
    if (this.image.naturalWidth) {
      const fit = Math.max(w / this.image.naturalWidth, h / this.image.naturalHeight);
      const iw = this.image.naturalWidth * fit;
      const ih = this.image.naturalHeight * fit;
      ctx.drawImage(this.image, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, h, ['#101526c5', '#2d345736', '#151d3252', '#131a2ee8']);
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.shadowColor = '#0c1426'; ctx.shadowBlur = 10;
    mountains(ctx, w, h, '#313b5688', h * .96, h * .28, 4);
    mountains(ctx, w, h, '#212a4266', h * .99, h * .20, 1);
    mountains(ctx, w, h, '#111a2b8d', h * 1.06, h * .15, 7);
    ctx.restore();
    hatch(ctx, w, h, '#ffe6bd2a', 21);
    this.backgroundDirty = false;
  }

  backdrop(accent, realm) {
    const ctx = this.ctx;
    const { width: w, height: h, time } = this;
    if (this.backgroundDirty) this.cacheBackground();
    ctx.drawImage(this.background, 0, 0, w, h);
    const glow = ctx.createRadialGradient(w / 2, this.top + this.boardHeight / 2, 3,
      w / 2, this.top + this.boardHeight / 2, Math.max(w / 1.45, 4));
    glow.addColorStop(0, realm.glow + '55');
    glow.addColorStop(.72, realm.glow + '18');
    glow.addColorStop(1, realm.glow + '00');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 28; i++) {
      const motion = this.reduce.matches ? 0 : time;
      const y = ((i * 75 + h * 400 - motion * (5 + i % 3)) % h + h) % h;
      const x = (i * 83 % 317) / 317 * w + Math.sin(i + motion * .65) * 8;
      ctx.globalAlpha = .17 + .22 * (1 + Math.sin(i + motion)) / 2;
      diamond(ctx, x, y, 1 + i % 3 * .7, i % 2 ? '#ffe7ab' : accent);
    }
    ctx.globalAlpha = 1;
  }

  frame(accent, realm) {
    const { ctx, cell, boardWidth: w, boardHeight: h } = this;
    const gx = BOARD.gate * cell;
    ctx.shadowColor = '#070c1baa'; ctx.shadowBlur = 22; ctx.shadowOffsetY = 9;
    surface(ctx, -13, -13, w + 26, h + 26, 16,
      gradient(ctx, 0, -12, w / 2, h, ['#a27a5e', realm.frame, '#42354a', '#985f52']), '#e8b77e');
    ctx.shadowColor = 'transparent';
    surface(ctx, -9, -9, w + 18, h + 18, 12, '#2b273a', '#d8a87977');
    surface(ctx, -2, -2, w + 4, h + 4, 6, '#1a2337', '#12192a');

    for (let y = 0; y < BOARD.rows; y++) for (let x = 0; x < BOARD.columns; x++) {
      const px = x * cell; const py = y * cell;
      surface(ctx, px + 1, py + 1, cell - 2, cell - 2, 5,
        realm.wells[(x + y) % 2], '#81697b44');
      diamond(ctx, px + cell / 2, py + cell / 2, 4, '#d1ab8661');
    }
    for (const x of [-6, w + 6]) for (const y of [-6, h + 6]) diamond(ctx, x, y, 3, '#ffe1a3');

    ctx.save();
    ctx.shadowColor = accent; ctx.shadowBlur = 12;
    surface(ctx, gx + 3, h - 3, cell * 2 - 6, 10, 4, '#533c46', accent);
    ctx.restore();
    surface(ctx, gx + cell * .37, h + 9, cell * 1.26, 22, 5, '#31263a', '#ba8a64');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 9px system-ui';
    ctx.fillStyle = '#ffdda1';
    ctx.fillText('↓  G A T E  ↓', gx + cell, h + 20);
  }

  drawPiece(piece, position, highlighted) {
    const { ctx, cell, scale } = this;
    const gap = Math.max(2, cell * .041);
    const w = piece.w * cell - gap * 2;
    const h = piece.h * cell - gap * 2 - 3;
    if (w < 12 || h < 12) return;
    const x = position.x * cell + gap;
    const y = position.y * cell + gap;
    const id = piece.kind + ':' + w + ':' + h;
    let tile = this.tiles.get(id);
    if (!tile) {
      tile = document.createElement('canvas');
      tile.width = Math.ceil(w * scale);
      tile.height = Math.ceil(h * scale);
      const face = tile.getContext('2d');
      face.setTransform(scale, 0, 0, scale, 0, 0);
      tileFace(face, w, h, piece.kind);
      this.tiles.set(id, tile);
    }
    ctx.save();
    ctx.globalAlpha = position.opacity ?? 1;
    ctx.shadowColor = '#080d1dbe'; ctx.shadowBlur = highlighted ? 12 : 5; ctx.shadowOffsetY = 3;
    surface(ctx, x, y + 3, w, h, Math.min(w, h) * .145, PALETTE[piece.kind][3]);
    ctx.shadowColor = 'transparent';
    ctx.drawImage(tile, x, y, w, h);
    if (highlighted) {
      ctx.lineWidth = 2; ctx.strokeStyle = '#ffefc2';
      ctx.beginPath(); ctx.roundRect(x, y, w, h, Math.min(w, h) * .145); ctx.stroke();
    }
    ctx.restore();
  }

  position(piece) {
    const animation = this.animations.get(piece.id);
    if (!animation) return piece;
    const t = (this.time - animation.start) / animation.duration;
    if (t >= 1) this.animations.delete(piece.id);
    return { x: animation.x + (piece.x - animation.x) * ease(t),
      y: animation.y + (piece.y - animation.y) * ease(t) };
  }

  move(change, from, chain, won) {
    const { piece, points } = change;
    if (!this.reduce.matches) {
      this.animations.set(piece.id, { ...from, start: this.time, duration: MOTION.slideSeconds });
      if (won) this.exitStart = this.time + MOTION.slideSeconds;
    }
    if (!points) return;
    const x = piece.x + piece.w / 2;
    const y = piece.y + piece.h * .4;
    this.popups.push({ x, y, text: won ? 'GATE OPEN' : '+' + points + (chain > 1 ? '  ×' + chain : ''), time: this.time });
    this.popups = this.popups.slice(-8);
    this.burst(x, y, won ? 42 : 8, won ? 4 : 1.5);
    this.shake = this.reduce.matches ? 0 : won ? 5 : Math.max(this.shake, 1.1);
  }

  burst(x, y, amount, force) {
    if (this.reduce.matches) return;
    for (let i = 0; i < amount; i++) {
      const angle = Math.random() * TAU;
      const speed = (.35 + Math.random()) * force;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 1,
        ttl: .22 + Math.random() * .48, age: 0, size: 1 + Math.random() * 3 });
    }
    this.particles = this.particles.slice(-100);
  }

  effects(dt, accent) {
    const { ctx, cell, time } = this;
    this.particles = this.particles.filter(particle => {
      particle.age += dt;
      if (particle.age >= particle.ttl) return false;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 3.4 * dt;
      ctx.globalAlpha = 1 - particle.age / particle.ttl;
      diamond(ctx, particle.x * cell, particle.y * cell, particle.size, accent);
      return true;
    });
    this.popups = this.popups.filter(popup => {
      const age = time - popup.time;
      if (age > .82) return false;
      ctx.globalAlpha = Math.min(1, (1 - age / .82) * 2);
      ctx.fillStyle = '#fff0bd';
      ctx.strokeStyle = '#302538';
      ctx.lineWidth = 3;
      ctx.textAlign = 'center';
      ctx.font = '750 13px system-ui';
      const x = popup.x * cell;
      const y = popup.y * cell - 16 - (this.reduce.matches ? 0 : age * 40);
      ctx.strokeText(popup.text, x, y); ctx.fillText(popup.text, x, y);
      return true;
    });
    ctx.globalAlpha = 1;
  }

  get departing() {
    return this.exitStart !== null && this.time < this.exitStart + MOTION.exitSeconds;
  }

  draw(game, dt, drag, selected) {
    this.time += dt;
    this.shake *= Math.exp(-18 * dt);
    const { ctx } = this;
    const { accent, realm } = LEVELS[game.level];
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    this.backdrop(accent, REALMS[realm]);
    if (this.cell < 14) return;
    ctx.save();
    ctx.translate(this.left + this.shake * Math.sin(this.time * 95), this.top + this.shake * Math.cos(this.time * 81) * .6);
    this.frame(accent, REALMS[realm]);
    for (const piece of game.pieces) {
      if (drag?.id === piece.id) continue;
      let position = this.position(piece);
      if (piece.kind === 'hero' && game.phase === 'win') {
        if (!this.departing) continue;
        const exit = ease((this.time - this.exitStart) / MOTION.exitSeconds);
        if (exit > 0) position = { x: piece.x, y: piece.y + exit * 1.5, opacity: 1 - exit };
      }
      this.drawPiece(piece, position, selected === piece.id);
    }
    if (drag) {
      const piece = game.pieces.find(item => item.id === drag.id);
      this.drawPiece(piece, drag.position, true);
    }
    this.effects(dt, accent);
    ctx.restore();
  }
}
