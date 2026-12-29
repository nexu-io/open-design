import { GRID, PALETTE, TRAY_SIZE } from './config.js';
import { fits } from './game.js';

const WIDTH = 400;
const CELL = 42;
const SIDE = GRID * CELL;
const BOARD_X = (WIDTH - SIDE) / 2;
const TRAY_WIDTH = 104;
const SLOT_GAP = 12;
const TWO_PI = Math.PI * 2;

const HERO_TILES = [
  { x: 66, y: -4, size: 32, turn: -0.38, hue: 4, cells: [[0, 0], [0, 1], [1, 1]] },
  { x: 316, y: 28, size: 36, turn: 0.31, hue: 3, cells: [[0, 0], [1, 0], [1, 1]] },
  { x: 196, y: 3, size: 47, turn: -0.12, hue: 1, cells: [[1, 0], [0, 1], [1, 1], [2, 1]] },
  { x: 124, y: 69, size: 23, turn: 0.25, hue: 2, cells: [[0, 0]] },
  { x: 272, y: -52, size: 19, turn: 0.4, hue: 5, cells: [[0, 0]] },
];

function panel(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function makeTile(color) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 96;
  const ctx = tile.getContext('2d');
  const body = ctx.createLinearGradient(14, 3, 77, 89);
  body.addColorStop(0, color.light);
  body.addColorStop(0.31, color.mid);
  body.addColorStop(1, color.dark);
  panel(ctx, 3, 6, 90, 89, 17, '#042e38');
  panel(ctx, 4, 2, 88, 88, 16, color.dark);
  panel(ctx, 5, 2, 86, 80, 15, body);
  const face = ctx.createLinearGradient(0, 7, 0, 76);
  face.addColorStop(0, '#ffffff75');
  face.addColorStop(0.52, '#ffffff18');
  face.addColorStop(1, '#ffffff00');
  panel(ctx, 12, 9, 72, 62, 11, face, '#ffffff45');
  panel(ctx, 17, 12, 35, 4, 2, '#ffffff94');
  panel(ctx, 17, 76, 61, 2, 1, '#05233345');
  return tile;
}

function drawSpark(ctx, x, y, size, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * 0.15, y - size * 0.15, x + size * 0.68, y);
  ctx.quadraticCurveTo(x + size * 0.15, y + size * 0.15, x, y + size);
  ctx.quadraticCurveTo(x - size * 0.15, y + size * 0.15, x - size * 0.68, y);
  ctx.quadraticCurveTo(x - size * 0.15, y - size * 0.15, x, y - size);
  ctx.fill();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.tiles = PALETTE.map(makeTile);
    this.backdrop = new Image();
    this.backdrop.src = './assets/bg.jpg';
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.clearEffects();
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const pixelRatio = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(rect.width * pixelRatio));
    this.canvas.height = Math.max(1, Math.round(rect.height * pixelRatio));
    this.height = WIDTH * (rect.height || 1) / (rect.width || 1);
    this.boardY = Math.round(145 + Math.max(0, this.height - 655) * 0.47);
    this.trayY = this.boardY + SIDE + 38;
    this.canvas.parentElement.style.setProperty('--hud-y', `${(this.boardY - 105) / this.height * 100}%`);
    this.canvas.parentElement.style.setProperty('--tray-label-y', `${(this.trayY - 18) / this.height * 100}%`);
  }

  clearEffects() {
    this.particles = [];
    this.beams = [];
    this.popups = [];
    this.landings = [];
    this.shake = 0;
  }

  pointer(event) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * WIDTH / rect.width,
      y: (event.clientY - rect.top) * this.height / rect.height,
    };
  }

  slotX(slot) {
    return BOARD_X + slot * (TRAY_WIDTH + SLOT_GAP);
  }

  slotAt(x, y) {
    if (y < this.trayY - 5 || y > this.trayY + 77) return -1;
    for (let slot = 0; slot < TRAY_SIZE; slot++) {
      const left = this.slotX(slot);
      if (x >= left && x <= left + TRAY_WIDTH) return slot;
    }
    return -1;
  }

  anchor(piece, x, y) {
    return {
      col: Math.round((x - BOARD_X) / CELL - piece.width / 2),
      row: Math.round((y - this.boardY) / CELL - piece.height / 2),
    };
  }

  react(event) {
    this.landings = event.placed.map(cell => ({ ...cell, life: 0.19 }));
    const center = event.placed.reduce((sum, cell) => ({
      x: sum.x + cell.x / event.placed.length,
      y: sum.y + cell.y / event.placed.length,
    }), { x: 0, y: 0 });
    const combo = event.lineCount > 1 ? `${event.lineCount} LINE BLAST!` :
      event.chain > 1 ? `${event.chain}× CHAIN!` : event.lineCount ? 'LINE BLAST!' : '';
    this.popups.push({
      x: Math.max(75, Math.min(325, BOARD_X + (center.x + 0.5) * CELL)),
      y: this.boardY + (center.y + 0.25) * CELL,
      points: event.points, combo, life: combo ? 1.05 : 0.52, age: 0,
    });
    if (!event.lineCount) return;

    this.shake = this.reduceMotion ? 0 : Math.min(8, 2 + event.lineCount * 1.6 + event.chain * 0.5);
    for (const row of event.rows) this.beams.push({ row, life: 0.38 });
    for (const col of event.columns) this.beams.push({ col, life: 0.38 });
    const shards = this.reduceMotion ? 1 : 4;
    for (const cell of event.cleared) {
      for (let i = 0; i < shards; i++) {
        const angle = Math.random() * TWO_PI;
        const speed = 40 + Math.random() * 166;
        const life = 0.34 + Math.random() * 0.46;
        this.particles.push({
          x: BOARD_X + (cell.x + 0.5) * CELL,
          y: this.boardY + (cell.y + 0.5) * CELL,
          dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 50,
          turn: angle, size: 2 + Math.random() * 5,
          color: PALETTE[cell.color - 1].light, life, span: life,
        });
      }
    }
    if (this.particles.length > 260) this.particles.splice(0, this.particles.length - 260);
  }

  update(dt) {
    this.shake *= Math.exp(-16 * dt);
    for (const particle of this.particles) {
      particle.x += particle.dx * dt;
      particle.y += particle.dy * dt;
      particle.dy += 320 * dt;
      particle.turn += 5 * dt;
    }
    for (const popup of this.popups) popup.age += dt;
    for (const effects of [this.particles, this.beams, this.popups, this.landings]) {
      for (let i = effects.length - 1; i >= 0; i--) {
        effects[i].life -= dt;
        if (effects[i].life <= 0) effects.splice(i, 1);
      }
    }
  }

  background(title) {
    const { ctx, height, backdrop } = this;
    const ocean = ctx.createLinearGradient(0, 0, 0, height);
    ocean.addColorStop(0, '#257b89');
    ocean.addColorStop(0.48, '#5ac9ba');
    ocean.addColorStop(1, '#065365');
    ctx.fillStyle = ocean;
    ctx.fillRect(0, 0, WIDTH, height);
    if (backdrop.naturalWidth && backdrop.naturalHeight) {
      const scale = Math.max(WIDTH / backdrop.naturalWidth, height / backdrop.naturalHeight);
      const width = backdrop.naturalWidth * scale, tall = backdrop.naturalHeight * scale;
      ctx.drawImage(backdrop, (WIDTH - width) / 2, (height - tall) / 2, width, tall);
    }
    const shade = ctx.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, title ? '#073e4599' : '#072e3de0');
    shade.addColorStop(0.39, title ? '#09647326' : '#073e4cc8');
    shade.addColorStop(0.68, title ? '#06495570' : '#06515de0');
    shade.addColorStop(1, '#042a3cea');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, WIDTH, height);
    const vignette = ctx.createRadialGradient(200, height * 0.36, 95, 200, height * 0.42, height * 0.65);
    vignette.addColorStop(0, '#051c3200');
    vignette.addColorStop(1, '#051c3270');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, WIDTH, height);
  }

  title(time) {
    const { ctx, height } = this;
    const y = height * 0.27;
    const glow = ctx.createRadialGradient(200, y, 10, 200, y, 137);
    glow.addColorStop(0, '#fff9bca3');
    glow.addColorStop(0.59, '#ffec8444');
    glow.addColorStop(1, '#fff2aa00');
    ctx.fillStyle = glow;
    ctx.fillRect(50, y - 145, 300, 290);
    ctx.save();
    ctx.translate(200, y);
    ctx.rotate(-0.23);
    for (const [width, opacity] of [[126, '#e9fff4a0'], [144, '#e9fff444']]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, width, width * 0.37, 0, 0, TWO_PI);
      ctx.strokeStyle = opacity;
      ctx.stroke();
    }
    ctx.restore();
    for (const [index, tile] of HERO_TILES.entries()) {
      const drift = Math.sin(time * 1.6 + index * 1.1);
      ctx.save();
      ctx.translate(tile.x, y + tile.y + drift * 7);
      ctx.rotate(tile.turn + drift * 0.05);
      ctx.shadowColor = '#062e49a0';
      ctx.shadowBlur = 13;
      ctx.shadowOffsetY = 9;
      const centerX = (1 + Math.max(...tile.cells.map(([x]) => x))) / 2;
      const centerY = (1 + Math.max(...tile.cells.map(([, y]) => y))) / 2;
      for (const [x, yy] of tile.cells) {
        ctx.drawImage(this.tiles[tile.hue - 1], (x - centerX) * tile.size, (yy - centerY) * tile.size, tile.size, tile.size);
      }
      ctx.restore();
    }
    for (let i = 0; i < 14; i++) {
      const x = 34 + i * 47 % 333;
      const lift = 65 + i * 31 % 133;
      const shimmer = 0.55 + 0.4 * Math.sin(time * 2.4 + i * 0.9);
      ctx.globalAlpha = shimmer;
      drawSpark(ctx, x, y + lift - 125, i % 4 === 0 ? 11 : 4, i % 3 === 0 ? '#fff7a4' : '#f4fff8');
    }
    ctx.globalAlpha = 1;
  }

  block(color, x, y, size, alpha = 1) {
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(this.tiles[color - 1], x, y, size, size);
    this.ctx.globalAlpha = 1;
  }

  drawGame(game, drag) {
    const { ctx, boardY, trayY } = this;
    ctx.save();
    if (this.shake > 0.15) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    }
    ctx.shadowColor = '#001620c0';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 9;
    panel(ctx, BOARD_X - 9, boardY - 9, SIDE + 18, SIDE + 18, 19, '#072e3a');
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    const rim = ctx.createLinearGradient(0, boardY - 9, 0, boardY + SIDE);
    rim.addColorStop(0, '#91f7e9ba');
    rim.addColorStop(0.42, '#39bdbb64');
    rim.addColorStop(1, '#2d9f9a95');
    panel(ctx, BOARD_X - 8, boardY - 8, SIDE + 16, SIDE + 16, 18, '#0c4150', rim);
    panel(ctx, BOARD_X - 2, boardY - 2, SIDE + 4, SIDE + 4, 12, '#062a39');
    game.board.forEach((color, index) => {
      const col = index % GRID, row = Math.floor(index / GRID);
      const x = BOARD_X + col * CELL, y = boardY + row * CELL;
      panel(ctx, x + 2, y + 2, CELL - 4, CELL - 4, 8, (col + row) % 2 ? '#123d4d' : '#103948');
      if (color) this.block(color, x + 1, y + 1, CELL - 2);
    });

    for (let slot = 0; slot < TRAY_SIZE; slot++) {
      const x = this.slotX(slot), piece = game.tray[slot];
      const active = drag?.slot === slot;
      panel(ctx, x, trayY, TRAY_WIDTH, 72, 15, active ? '#1f6670' : '#0b3b4be8',
        active ? '#9cf7db' : '#57989288');
      if (!piece) {
        panel(ctx, x + TRAY_WIDTH / 2 - 7, trayY + 35, 14, 2, 1, '#9de7e669');
        continue;
      }
      const size = Math.min(24, 84 / piece.width, 58 / piece.height);
      for (const [cx, cy] of piece.cells) {
        this.block(piece.color, x + (TRAY_WIDTH - size * piece.width) / 2 + cx * size,
          trayY + (72 - size * piece.height) / 2 + cy * size, size, active ? 0.28 : 1);
      }
    }
    if (drag) this.drawDrag(game, drag);
    this.drawEffects();
    ctx.restore();
  }

  drawDrag(game, drag) {
    const { ctx, boardY } = this;
    const piece = game.tray[drag.slot];
    if (!piece) return;
    const { col, row } = drag;
    const valid = fits(game.board, piece, col, row);
    if (row >= -piece.height && row < GRID && col >= -piece.width && col < GRID) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(BOARD_X, boardY, SIDE, SIDE);
      ctx.clip();
      for (const [x, y] of piece.cells) {
        const px = BOARD_X + (col + x) * CELL;
        const py = boardY + (row + y) * CELL;
        if (valid) this.block(piece.color, px + 2, py + 2, CELL - 4, 0.59);
        panel(ctx, px + 3, py + 3, CELL - 6, CELL - 6, 8,
          valid ? '#e3fff218' : '#ff685c32', valid ? '#deffe6' : '#ff8f88');
      }
      ctx.restore();
    }
    if (drag.pointer && !valid) {
      for (const [x, y] of piece.cells) {
        this.block(piece.color, drag.x + (x - piece.width / 2) * CELL,
          drag.y + (y - piece.height / 2) * CELL, CELL - 2, 0.79);
      }
    }
  }

  drawEffects() {
    const { ctx, boardY } = this;
    for (const landing of this.landings) {
      ctx.globalAlpha = landing.life * 2.2;
      panel(ctx, BOARD_X + landing.x * CELL + 3, boardY + landing.y * CELL + 3, CELL - 6, CELL - 6, 8, '#fffde0');
    }
    for (const beam of this.beams) {
      ctx.globalAlpha = beam.life * 1.55;
      const alongRow = Number.isInteger(beam.row);
      const x = alongRow ? BOARD_X : BOARD_X + (beam.col + 0.5) * CELL - 11;
      const y = alongRow ? boardY + (beam.row + 0.5) * CELL - 11 : boardY;
      panel(ctx, x, y, alongRow ? SIDE : 22, alongRow ? 22 : SIDE, 9, '#fff1a3');
      panel(ctx, x + (alongRow ? 0 : 9), y + (alongRow ? 9 : 0),
        alongRow ? SIDE : 4, alongRow ? 4 : SIDE, 2, '#ffffff');
    }
    for (const particle of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, particle.life / particle.span * 1.7);
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.turn);
      panel(ctx, -particle.size / 2, -particle.size / 2, particle.size, particle.size, 1.4, particle.color);
      ctx.restore();
    }
    for (const popup of this.popups) {
      ctx.globalAlpha = Math.min(1, popup.life * 4);
      const y = popup.y - (this.reduceMotion ? 8 : popup.age * 57);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#063847';
      ctx.lineWidth = 6;
      for (const [label, size, offset, color] of popup.combo
        ? [[popup.combo, 26, 0, '#ffea80'], [`+${popup.points}`, 18, 24, '#ffffff']]
        : [[`+${popup.points}`, 17, 0, '#e9fff0']]) {
        ctx.font = `900 ${size}px system-ui, sans-serif`;
        ctx.strokeText(label, popup.x, y + offset);
        ctx.fillStyle = color;
        ctx.fillText(label, popup.x, y + offset);
      }
    }
    ctx.globalAlpha = 1;
  }

  draw(game, drag, time) {
    const { canvas, ctx, height } = this;
    ctx.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / height, 0, 0);
    const title = game.phase === 'title';
    this.background(title);
    if (title) this.title(this.reduceMotion ? 0 : time);
    else this.drawGame(game, drag);
  }
}
