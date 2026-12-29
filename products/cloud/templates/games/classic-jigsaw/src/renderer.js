import { RULES } from './config.js';
import { gradient, paintIllustration } from './art.js';

function edge(path, x, y, endX, endY, depth) {
  const dx = endX - x;
  const dy = endY - y;
  const length = Math.hypot(dx, dy);
  const p = (along, out) => [x + dx * along + dy / length * depth * out, y + dy * along - dx / length * depth * out];
  if (depth) {
    path.lineTo(...p(.37, 0));
    path.bezierCurveTo(...p(.48, 0), ...p(.31, .50), ...p(.39, .83));
    path.bezierCurveTo(...p(.44, 1.06), ...p(.56, 1.06), ...p(.61, .83));
    path.bezierCurveTo(...p(.69, .50), ...p(.52, 0), ...p(.63, 0));
  }
  path.lineTo(endX, endY);
}

function outline(w, h, edges) {
  const path = new Path2D();
  const corners = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  path.moveTo(...corners[0]);
  const depth = Math.min(w, h) * RULES.tabDepth;
  corners.forEach(([x, y], i) => edge(path, x, y, ...corners[(i + 1) % 4], edges[i] * depth));
  path.closePath();
  return path;
}

function round(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function cover(ctx, image, x, y, w, h) {
  const zoom = Math.max(w / image.width, h / image.height);
  ctx.drawImage(image, x + (w - image.width * zoom) / 2, y + (h - image.height * zoom) / 2, image.width * zoom, image.height * zoom);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.bg = new Image();
    this.bg.onload = () => { if (this.width) this.paintBackdrop(); };
    this.bg.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.reveal = 0;
    this.shake = 0;
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.backdrop.width = width;
    this.backdrop.height = height;
    this.paths = null;
    this.paintBackdrop();
  }

  paintBackdrop() {
    const { width: w, height: h } = this;
    const ctx = this.backdrop.getContext('2d');
    ctx.fillStyle = gradient(ctx, 0, 0, w * .6, h, '#2e4a3d', '#142d27', '#0a1e1c');
    ctx.fillRect(0, 0, w, h);
    if (this.bg.naturalWidth) {
      ctx.globalAlpha = .27;
      cover(ctx, this.bg, 0, 0, w, h);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#0b2622a6';
      ctx.fillRect(0, 0, w, h);
    }
    const light = ctx.createRadialGradient(w * .5, h * .32, 8, w * .5, h * .44, Math.max(w * .53, h * .65));
    light.addColorStop(0, '#a4a7791b');
    light.addColorStop(.63, '#0e302b00');
    light.addColorStop(1, '#0414119a');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f7e0a512';
    ctx.lineWidth = 1;
    const inside = Math.min(470, w);
    if (w > inside + 40) {
      ctx.beginPath();
      ctx.moveTo((w - inside) / 2, 0);
      ctx.lineTo((w - inside) / 2, h);
      ctx.moveTo((w + inside) / 2, 0);
      ctx.lineTo((w + inside) / 2, h);
      ctx.stroke();
    }
    for (let y = 6; y < h; y += 12) {
      for (let x = 6 + (y % 24) * .5; x < w; x += 12) ctx.strokeRect(x, y, .36, .36);
    }
  }

  sync(game) {
    if (this.level !== game.level) {
      this.level = game.level;
      this.art = paintIllustration(game.level);
      this.paths = null;
    }
    if (!this.paths) this.paths = game.pieces.map(piece => outline(game.cellWidth, game.cellHeight, piece.edges));
  }

  hit(game, x, y) {
    this.sync(game);
    const ctx = this.ctx;
    ctx.save();
    ctx.resetTransform();
    const piece = game.trayPieces().reverse().find(piece => {
      const pose = game.pose(piece);
      return ctx.isPointInPath(this.paths[piece.id], (x - pose.x) / pose.scale, (y - pose.y) / pose.scale);
    });
    ctx.restore();
    return piece;
  }

  piece(game, piece, pose, style) {
    const ctx = this.ctx;
    const { x, y, scale } = pose;
    const w = game.cellWidth;
    const h = game.cellHeight;
    const path = this.paths[piece.id];
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    const floating = style !== 'locked';
    if (floating) {
      ctx.shadowColor = '#030d09ce';
      ctx.shadowOffsetY = style === 'held' ? 8 : 4;
      ctx.shadowBlur = style === 'held' ? 16 : 9;
    }
    ctx.fillStyle = '#204238';
    ctx.fill(path);
    ctx.shadowColor = 'transparent';
    ctx.save();
    ctx.clip(path);
    ctx.drawImage(this.art, -(piece.col + .5) * w, -(piece.row + .5) * h, w * game.level.cols, h * game.level.rows);
    if (floating) {
      ctx.fillStyle = gradient(ctx, 0, -h * .65, 0, h * .62, '#fff4ca36', '#ffffff00', '#0b231f45');
      ctx.fillRect(-w, -h, w * 2, h * 2);
    }
    ctx.restore();
    ctx.lineWidth = (floating ? 1.3 : .84) / scale;
    ctx.strokeStyle = style === 'held' ? '#ffdf9b' : floating ? '#ffe8bbad' : '#fbe6bd53';
    ctx.stroke(path);
    ctx.restore();
  }

  frame(x, y, w, h) {
    const ctx = this.ctx;
    round(ctx, x - 6, y - 6, w + 12, h + 12, 9);
    ctx.shadowColor = '#051713ad';
    ctx.shadowBlur = 25;
    ctx.shadowOffsetY = 9;
    ctx.fillStyle = '#263b30';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#e9c78a88';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = '#221a15b7';
    ctx.strokeRect(x - 1, y - 1, w + 2, h + 2);
  }

  title(rect, time) {
    if (!rect?.height) return;
    const ctx = this.ctx;
    const artW = Math.min(rect.width - 21, (rect.height - 24) * RULES.artWidth / RULES.artHeight);
    if (artW < 25) return;
    const artH = artW * RULES.artHeight / RULES.artWidth;
    const x = rect.left + (rect.width - artW) / 2;
    const y = rect.top + (rect.height - artH) / 2;
    const w = artW / 4;
    const h = artH / 3;
    if (this.titleTileWidth !== w) {
      this.titleTileWidth = w;
      this.titleTiles = Array.from({ length: 12 }, (_, index) => {
        const row = Math.floor(index / 4);
        const col = index % 4;
        return outline(w, h, [row ? -1 : 0, col < 3 ? 1 : 0, row < 2 ? 1 : 0, col ? -1 : 0]);
      });
    }
    this.frame(x, y, artW, artH);
    ctx.drawImage(this.art, x, y, artW, artH);
    ctx.strokeStyle = '#fff2c17a';
    ctx.lineWidth = .8;
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 4; col++) {
        ctx.save();
        ctx.translate(x + (col + .5) * w, y + (row + .5) * h);
        const path = this.titleTiles[row * 4 + col];
        if (col === 2 && row === 1) {
          ctx.fillStyle = '#15332daa';
          ctx.fill(path);
        }
        ctx.stroke(path);
        ctx.restore();
      }
    }

    const path = this.titleTiles[6];
    ctx.save();
    ctx.translate(x + artW - w * .45, y + artH - h * .36 + (this.reduced.matches ? 0 : Math.sin(time * 1.8) * 5));
    ctx.rotate(.15);
    ctx.shadowColor = '#061712df';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = '#dfba7d';
    ctx.fill(path);
    ctx.shadowColor = 'transparent';
    ctx.save();
    ctx.clip(path);
    ctx.drawImage(this.art, -2.5 * w, -1.5 * h, artW, artH);
    ctx.fillStyle = gradient(ctx, 0, -h / 2, 0, h / 2, '#fff3c248', '#fff3c200');
    ctx.fillRect(-w, -h, 2 * w, 2 * h);
    ctx.restore();
    ctx.strokeStyle = '#fff0b9';
    ctx.lineWidth = 1.25;
    ctx.stroke(path);
    ctx.restore();
  }

  play(game) {
    const ctx = this.ctx;
    const { board, tray, trayCols, trayRows } = game.layout;
    this.frame(board.x, board.y, board.w, board.h);
    ctx.fillStyle = '#17342d';
    ctx.fillRect(board.x, board.y, board.w, board.h);
    ctx.globalAlpha *= game.reference ? .94 : Math.max(.24, .57 - game.index * .026);
    ctx.drawImage(this.art, board.x, board.y, board.w, board.h);
    ctx.globalAlpha = 1;
    const drag = game.drag;
    for (const piece of game.pieces) {
      if (piece.placed) continue;
      const target = game.target(piece);
      ctx.save();
      ctx.translate(target.x, target.y);
      ctx.strokeStyle = '#e1ead679';
      ctx.lineWidth = .85;
      if (drag?.piece === piece && game.canSnap()) {
        ctx.strokeStyle = '#ffe0a1';
        ctx.lineWidth = 2;
        ctx.fillStyle = '#ffda8e42';
        ctx.fill(this.paths[piece.id]);
      }
      ctx.stroke(this.paths[piece.id]);
      ctx.restore();
    }
    for (const piece of game.pieces) {
      if (piece.placed) this.piece(game, piece, game.pose(piece), 'locked');
    }

    round(ctx, tray.x, tray.y + 32, tray.w, Math.max(1, tray.h - 32), 9);
    ctx.fillStyle = '#0c2420a6';
    ctx.fill();
    ctx.strokeStyle = '#e1cb9b2d';
    ctx.stroke();
    ctx.beginPath();
    for (let col = 1; col < trayCols; col++) {
      const x = tray.x + col * tray.w / trayCols;
      ctx.moveTo(x, tray.y + 38);
      ctx.lineTo(x, tray.y + tray.h - 6);
    }
    if (trayRows > 1) {
      const y = tray.y + 32 + (tray.h - 32) / 2;
      ctx.moveTo(tray.x + 6, y);
      ctx.lineTo(tray.x + tray.w - 6, y);
    }
    ctx.strokeStyle = '#e1cb9b1d';
    ctx.stroke();
    for (const piece of game.trayPieces()) {
      if (drag?.piece !== piece) this.piece(game, piece, game.pose(piece), 'tray');
    }
    if (drag) this.piece(game, drag.piece, drag.pose, 'held');
  }

  effect(events, game) {
    for (const event of events) {
      if (event.type !== 'snap') continue;
      const { x, y, points, combo, neighbors } = event;
      this.popups.push({ x, y: y - 14, text: combo > 1 ? `+${points}  ×${combo}` : `+${points}`, age: 0 });
      if (this.reduced.matches) continue;
      this.shake = neighbors ? 3 : 1;
      for (let i = 0; i < 12 + neighbors * 4; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 40 + Math.random() * 105;
        this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
          size: 1 + Math.random() * 2.6, age: 0, life: .31 + Math.random() * .44, color: i % 2 ? '#ffe0a1' : game.level.colors[7] });
      }
    }
  }

  animateDust(time) {
    if (this.reduced.matches) return;
    const ctx = this.ctx;
    ctx.fillStyle = '#f6dba6';
    for (let i = 0; i < 23; i++) {
      const x = (i * 173.1 + Math.sin(time * .27 + i) * 33 + this.width) % this.width;
      const y = (i * 107.3 - time * (3 + i % 4)) % this.height;
      ctx.globalAlpha = .06 + (1 + Math.sin(time + i)) * .09;
      ctx.fillRect(x, y < 0 ? y + this.height : y, i % 3 ? 1 : 2, i % 3 ? 1 : 2);
    }
    ctx.globalAlpha = 1;
  }

  win(game, dt) {
    this.reveal = Math.min(1, this.reveal + dt * 1.8);
    const amount = this.reduced.matches ? 1 : 1 - (1 - this.reveal) ** 3;
    const { board } = game.layout;
    const ctx = this.ctx;
    const width = Math.min(this.width - 16, 512, (this.height * .60) * RULES.artWidth / RULES.artHeight);
    const w = board.w + (width - board.w) * amount;
    const h = w * RULES.artHeight / RULES.artWidth;
    const x = (this.width - w) / 2;
    const finalY = Math.max(53, (this.height - 190 - h) / 2 + 15);
    const y = board.y + (finalY - board.y) * amount;
    this.frame(x, y, w, h);
    ctx.drawImage(this.art, x, y, w, h);
  }

  render(game, time, dt, heroRect, keyboard) {
    const ctx = this.ctx;
    this.sync(game);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0);
    this.animateDust(time);
    if (game.phase !== 'victory') this.reveal = 0;
    this.shake = Math.max(0, this.shake - dt * 21);
    ctx.save();
    if (this.shake && !this.reduced.matches) ctx.translate(Math.sin(time * 128) * this.shake, Math.cos(time * 105) * this.shake * .52);
    if (game.phase === 'title') this.title(heroRect, time);
    else if (game.phase === 'victory') this.win(game, dt);
    else this.play(game);
    if (keyboard && game.phase === 'playing') {
      const pose = game.drag ? game.drag.pose : game.pose(keyboard.piece);
      const size = Math.min(game.cellWidth, game.cellHeight) * pose.scale * .5;
      round(ctx, pose.x - size, pose.y - size, size * 2, size * 2, 5);
      ctx.strokeStyle = '#ffe0a1';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    for (const particle of this.particles) {
      const { x, y, vx, vy, age, life, size, color } = particle;
      ctx.globalAlpha = Math.max(0, 1 - age / life);
      ctx.fillStyle = color;
      ctx.fillRect(x + vx * age, y + vy * age + 47 * age ** 2, size, size * .76);
      particle.age += dt;
    }
    ctx.font = '700 13px system-ui';
    ctx.textAlign = 'center';
    for (const popup of this.popups) {
      ctx.globalAlpha = Math.max(0, 1 - popup.age / .85);
      ctx.fillStyle = '#ffe3ac';
      ctx.shadowColor = '#11231a';
      ctx.shadowBlur = 5;
      ctx.fillText(popup.text, popup.x, popup.y - (this.reduced.matches ? 0 : popup.age * 33));
      popup.age += dt;
    }
    ctx.restore();
    this.particles = this.particles.filter(particle => particle.age < particle.life);
    this.popups = this.popups.filter(popup => popup.age < .85);
  }

  clearEffects() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.reveal = 0;
  }
}
