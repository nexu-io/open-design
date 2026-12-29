import { GEMS, VIEW } from './config.js';
import { cellId, fullLines, makeBoard } from './game.js';

const ROOT3 = Math.sqrt(3);
const TAU = Math.PI * 2;
const SLOT_X = [79, 195, 311];
const logoBoard = makeBoard(4);
const logoGems = new Map([
  ['-2:1', 1], ['-2:2', 4], ['-1:-1', 1], ['-1:0', 4], ['-1:1', 0], ['-1:2', 0],
  ['0:-3', 4], ['0:-2', 1], ['0:-1', 0], ['0:0', 2], ['0:1', 0], ['0:2', 4], ['0:3', 1],
  ['1:-2', 0], ['1:-1', 0], ['1:0', 4], ['1:1', 1], ['2:-2', 1], ['2:-1', 4],
  ['-3:0', 3], ['3:0', 3], ['2:1', 2], ['-2:-1', 2],
]);

export function traySlot(x, y) {
  return Math.abs(y - VIEW.trayY) <= 44 ? SLOT_X.findIndex(center => Math.abs(x - center) <= 53) : -1;
}
export const cellSize = radius => radius === 3 ? 26 : 20.8;
const offset = (q, r, size) => ({ x: ROOT3 * size * (q + r / 2), y: 1.5 * size * r });
export function boardPoint(q, r, size, x = VIEW.boardX, y = VIEW.boardY) {
  const point = offset(q, r, size);
  return { x: x + point.x, y: y + point.y };
}

export function boardCell(x, y, board, size) {
  let closest = null;
  let limit = Infinity;
  const halfWidth = ROOT3 * size / 2;
  for (const cell of board.cells) {
    const p = boardPoint(cell.q, cell.r, size);
    const dx = Math.abs(p.x - x);
    const dy = Math.abs(p.y - y);
    if (dx > halfWidth || dx + ROOT3 * dy > halfWidth * 2) continue;
    const distance = dx * dx + dy * dy;
    if (distance < limit) {
      closest = cell;
      limit = distance;
    }
  }
  return closest;
}

function polygon(ctx, points) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
  ctx.closePath();
}

const corners = Array.from({ length: 6 }, (_, i) => {
  const angle = (i * 60 - 90) * Math.PI / 180;
  return [Math.cos(angle), Math.sin(angle)];
});

function hex(ctx, x, y, radius, shallow = 1) {
  polygon(ctx, corners.map(([dx, dy]) => [x + dx * radius, y + dy * radius * shallow]));
}

function gradient(ctx, y, height, colors) {
  const fill = ctx.createLinearGradient(0, y, 0, y + height);
  colors.forEach(([stop, color]) => fill.addColorStop(stop, color));
  return fill;
}

function haze(ctx, x, y, radius, color) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, color);
  fill.addColorStop(1, 'transparent');
  ctx.fillStyle = fill;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function sparkle(ctx, x, y, size, color) {
  polygon(ctx, [[x, y - size], [x + size * .2, y - size * .21], [x + size * .68, y],
    [x + size * .2, y + size * .21], [x, y + size], [x - size * .2, y + size * .21],
    [x - size * .68, y], [x - size * .2, y - size * .21]]);
  ctx.fillStyle = color;
  ctx.fill();
}

function gemSprite(size, color) {
  const pad = Math.ceil(size + 7);
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = pad * 6;
  const ctx = stamp.getContext('2d');
  ctx.scale(3, 3);
  ctx.translate(pad, pad);
  const { light, face, edge, dark } = GEMS[color];

  hex(ctx, 0, 3, size);
  ctx.shadowColor = '#030718b0';
  ctx.shadowBlur = size * .26;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = dark;
  ctx.fill();
  ctx.shadowBlur = ctx.shadowOffsetY = 0;

  hex(ctx, 0, 1, size);
  ctx.fillStyle = gradient(ctx, -size, size * 2, [[0, light], [.37, face], [.77, edge], [1, dark]]);
  ctx.fill();
  ctx.lineWidth = .7;
  ctx.strokeStyle = light;
  ctx.stroke();

  const inner = size * .72;
  hex(ctx, 0, -1, inner);
  ctx.fillStyle = gradient(ctx, -inner, inner * 2, [[0, edge], [.57, face], [1, light]]);
  ctx.fill();

  const outerPoint = i => corners[i].map(v => v * size);
  const innerPoint = i => [corners[i][0] * inner, corners[i][1] * inner - 1];
  for (const [a, b, tint] of [[5, 0, '#ffffffa0'], [0, 1, '#ffffff60'], [1, 2, '#ffffff27'],
    [2, 3, '#15286335'], [3, 4, '#14183d5b'], [4, 5, '#ffffff24']]) {
    polygon(ctx, [outerPoint(a), outerPoint(b), innerPoint(b), innerPoint(a)]);
    ctx.fillStyle = tint;
    ctx.fill();
  }
  sparkle(ctx, -size * .33, -size * .48, Math.max(2, size * .16), '#ffffffd6');
  return { stamp, pad };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.gems = new Map();
    this.time = 0;
    this.stars = Array.from({ length: 54 }, (_, i) => ({
      x: (i * 151.817 + 19) % VIEW.width,
      y: (i * 73.258 + 37) % VIEW.height,
      phase: i * 2.399,
      size: i % 6 === 0 ? 3.8 : 1.25,
    }));
    this.reset();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(width * scale));
    this.canvas.height = Math.max(1, Math.round(height * scale));
  }

  reset() {
    this.particles = [];
    this.beams = [];
    this.popups = [];
    this.shake = 0;
  }

  jewel(x, y, size, color) {
    const id = size + ':' + color;
    if (!this.gems.has(id)) this.gems.set(id, gemSprite(size, color));
    const { stamp, pad } = this.gems.get(id);
    this.ctx.drawImage(stamp, x - pad, y - pad, pad * 2, pad * 2);
  }

  backdrop(title) {
    const { ctx, background } = this;
    const { width, height } = VIEW;
    ctx.fillStyle = gradient(ctx, 0, height, [[0, '#171e40'], [.41, '#222e52'], [1, '#0b112a']]);
    ctx.fillRect(0, 0, width, height);
    if (background.naturalWidth) {
      const scale = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.globalAlpha = title ? .30 : .22;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = gradient(ctx, 0, height, [[0, '#080e2b80'], [.36, '#131b3b10'], [1, '#0b1027fa']]);
    ctx.fillRect(0, 0, width, height);
    haze(ctx, 172, title ? 205 : 362, 250, '#5d66ee42');
    haze(ctx, 250, title ? 265 : 420, 141, '#55f3ff22');
    for (const star of this.stars) {
      const alpha = this.reduceMotion.matches ? .33 : .12 + .56 * (Math.sin(this.time * 1.55 + star.phase) + 1) / 2;
      ctx.globalAlpha = alpha * (title ? 1 : .46);
      sparkle(ctx, star.x, star.y, star.size, '#c2edff');
    }
    ctx.globalAlpha = 1;
  }

  drawBoard(board, tiles, size, centerY, title = false) {
    const { ctx } = this;
    const radius = Math.abs(board.cells[0].q);
    const x = VIEW.boardX;
    const span = ROOT3 * radius * size + size + 9;
    const rise = 1.5 * radius * size + size + 8;
    const frame = (inset, drop) => polygon(ctx, [[x - span + inset, centerY + drop],
      [x - span / 2 + inset, centerY - rise + inset + drop],
      [x + span / 2 - inset, centerY - rise + inset + drop],
      [x + span - inset, centerY + drop],
      [x + span / 2 - inset, centerY + rise - inset + drop],
      [x - span / 2 + inset, centerY + rise - inset + drop]]);
    frame(-2, 8);
    ctx.fillStyle = '#090d2490';
    ctx.fill();
    frame(0, 0);
    ctx.fillStyle = gradient(ctx, centerY - rise, rise * 2, [[0, '#40527ccc'], [.43, '#223356db'], [1, '#182542ef']]);
    ctx.fill();
    ctx.strokeStyle = '#a9bbec68';
    ctx.lineWidth = 1.15;
    ctx.stroke();
    frame(4, 0);
    ctx.strokeStyle = '#0c142db0';
    ctx.stroke();

    const socket = size - 1.6;
    const well = gradient(ctx, -socket, socket * 2, [[0, '#0f1938'], [.86, '#253658'], [1, '#30446c']]);
    for (const { q, r, id } of board.cells) {
      const p = boardPoint(q, r, size, x, centerY);
      ctx.save();
      ctx.translate(p.x, p.y);
      hex(ctx, 0, 0, socket);
      ctx.fillStyle = well;
      ctx.fill();
      ctx.strokeStyle = '#9ab5f335';
      ctx.lineWidth = .8;
      ctx.stroke();
      ctx.restore();
      if (tiles.has(id)) this.jewel(p.x, p.y, title && id === '0:0' ? size + .6 : size - 2, tiles.get(id));
    }
  }

  titleArt() {
    const { ctx } = this;
    const y = 188;
    for (const [radius, opacity] of [[151, .22], [172, .16], [184, .11]]) {
      ctx.beginPath();
      ctx.arc(VIEW.boardX, y, radius, 0, TAU);
      ctx.strokeStyle = 'rgba(174, 207, 255,' + opacity + ')';
      ctx.lineWidth = .8;
      ctx.stroke();
    }
    ctx.save();
    if (!this.reduceMotion.matches) ctx.translate(0, Math.sin(this.time * 1.2) * 4);
    this.drawBoard(logoBoard, logoGems, 18.4, y, true);
    haze(ctx, 195, y, 77, '#f7af672f');
    for (const [x, sy, s, color] of [[192, y - 19, 13, '#fff2bc'], [75, y - 53, 12, '#8cf9ed'],
      [308, y + 44, 15, '#ceafff'], [99, y + 66, 7, '#cbe3ff'], [293, y - 98, 9, '#8cf9ed'], [60, y + 50, 7, '#efc3ff']]) {
      ctx.globalAlpha = this.reduceMotion.matches ? .7 : .56 + Math.sin(this.time * 2 + x) * .37;
      sparkle(ctx, x, sy, s, color);
    }
    ctx.restore();
  }

  tray(game, input) {
    const { ctx } = this;
    const y = VIEW.trayY;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.font = '750 10px system-ui';
    ctx.letterSpacing = '2.8px';
    ctx.fillStyle = '#b9cff2';
    ctx.fillText('SHAPE TRAY', VIEW.boardX, y - 55);
    ctx.letterSpacing = '0px';

    game.tray.forEach((piece, slot) => {
      const x = SLOT_X[slot];
      const selected = input.slot === slot;
      ctx.beginPath();
      ctx.roundRect(x - 52, y - 42, 104, 84, 12);
      ctx.fillStyle = gradient(ctx, y - 42, 84, selected
        ? [[0, '#304e68'], [1, '#1c344f']] : [[0, '#202e50'], [1, '#14203c']]);
      ctx.fill();
      ctx.strokeStyle = selected ? '#76eddd' : '#6584b955';
      ctx.stroke();
      if (!piece || (selected && input.dragging)) {
        ctx.fillStyle = '#607699';
        ctx.font = '500 13px system-ui';
        ctx.fillText('·', x, y);
        return;
      }
      const traySize = 12.5;
      const points = piece.offsets.map(([q, r]) => offset(q, r, traySize));
      const mid = axis => (Math.min(...points.map(p => p[axis])) + Math.max(...points.map(p => p[axis]))) / 2;
      const left = x - mid('x');
      const top = y - mid('y');
      points.forEach(p => this.jewel(left + p.x, top + p.y, traySize - 1, piece.color));
    });
  }

  guide(game, input, size) {
    const { ctx } = this;
    if (game.index === 0 && game.moves === 0) {
      const pulse = this.reduceMotion.matches ? .65 : .55 + .22 * Math.sin(this.time * 3);
      for (const q of [0, 1]) {
        const p = boardPoint(q, 0, size);
        hex(ctx, p.x, p.y, size - 3);
        ctx.strokeStyle = 'rgba(114, 244, 224,' + pulse + ')';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    const piece = game.tray[input.slot];
    if (!piece || !input.anchor) {
      if (piece && input.dragging && input.point) {
        ctx.globalAlpha = .75;
        const floatingSize = size * .73;
        for (const [q, r] of piece.offsets) {
          const p = boardPoint(q, r, floatingSize, input.point.x, input.point.y);
          this.jewel(p.x, p.y, floatingSize - 1, piece.color);
        }
        ctx.globalAlpha = 1;
      }
      return;
    }
    const { q, r } = input.anchor;
    const fits = game.fits(piece, q, r);
    const covered = piece.offsets.map(([dq, dr]) => cellId(q + dq, r + dr));
    if (fits) {
      const lines = fullLines(game.board, game.tiles, covered);
      for (const cell of new Set(lines.flat())) {
        const p = boardPoint(cell.q, cell.r, size);
        hex(ctx, p.x, p.y, size - 2);
        ctx.fillStyle = '#d7fff256';
        ctx.fill();
        ctx.strokeStyle = '#e0fff5';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    }
    for (const [dq, dr] of piece.offsets) {
      const p = boardPoint(q + dq, r + dr, size);
      ctx.globalAlpha = fits ? .82 : .35;
      this.jewel(p.x, p.y, size - 2, piece.color);
      ctx.globalAlpha = 1;
      hex(ctx, p.x, p.y, size - 2);
      ctx.strokeStyle = fits ? '#d0fff6' : '#ff7f9b';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }

  reward(move, size) {
    const p = boardPoint(move.q, move.r, size);
    const particles = this.reduceMotion.matches ? 2 : 6;
    for (const { q, r, color } of move.cleared) {
      const point = boardPoint(q, r, size);
      for (let i = 0; i < particles; i++) {
        const angle = Math.random() * TAU;
        const force = 27 + Math.random() * 155;
        const life = .35 + Math.random() * .45;
        this.particles.push({ ...point, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force - 28,
          life, max: life, size: 1.1 + Math.random() * 4, color: GEMS[color].light });
      }
    }
    for (const line of move.lines) {
      const start = line[0];
      const end = line.at(-1);
      this.beams.push({ from: boardPoint(start.q, start.r, size), to: boardPoint(end.q, end.r, size), life: .44 });
    }
    const label = move.combo > 1 ? '×' + move.combo + ' COMBO' : move.lines.length > 1 ? move.lines.length + ' LINES CLEARED' : move.lines.length ? 'LINE CLEARED' : '';
    this.popups.push({ x: Math.min(283, Math.max(107, p.x)), y: Math.max(190, p.y - 20), text: '+' + move.points, label, life: label ? .94 : .56 });
    if (move.lines.length && !this.reduceMotion.matches) this.shake = Math.min(8, 2.5 + move.combo + move.lines.length);
  }

  effects(dt) {
    const { ctx } = this;
    this.particles = this.particles.filter(p => p.life > dt);
    this.beams = this.beams.filter(beam => beam.life > dt);
    this.popups = this.popups.filter(p => p.life > dt);
    for (const beam of this.beams) {
      beam.life -= dt;
      ctx.beginPath();
      ctx.moveTo(beam.from.x, beam.from.y);
      ctx.lineTo(beam.to.x, beam.to.y);
      ctx.globalAlpha = beam.life / .44;
      ctx.lineCap = 'round';
      ctx.shadowColor = '#81fff7';
      ctx.shadowBlur = 18;
      ctx.lineWidth = 7;
      ctx.strokeStyle = '#7cf9ef';
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fff6d9';
      ctx.stroke();
    }
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 180 * dt;
      ctx.globalAlpha = p.life / p.max;
      sparkle(ctx, p.x, p.y, p.size, p.color);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const p of this.popups) {
      p.life -= dt;
      p.y -= dt * 39;
      ctx.globalAlpha = Math.min(1, p.life * 4);
      ctx.fillStyle = p.label ? '#fff1ae' : '#aaffed';
      ctx.strokeStyle = '#141d35';
      ctx.lineWidth = 4;
      ctx.font = p.label ? '900 30px system-ui' : '850 19px system-ui';
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillText(p.text, p.x, p.y);
      if (p.label) {
        ctx.font = '850 11px system-ui';
        ctx.strokeText(p.label, p.x, p.y + 22);
        ctx.fillText(p.label, p.x, p.y + 22);
      }
    }
    ctx.globalAlpha = 1;
  }

  draw(game, input, dt) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - 31 * dt);
    const { ctx } = this;
    ctx.setTransform(this.canvas.width / VIEW.width, 0, 0, this.canvas.height / VIEW.height, 0, 0);
    const title = game.phase === 'title';
    this.backdrop(title);
    if (title) {
      this.titleArt();
      return;
    }
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.time * 109) * this.shake, Math.cos(this.time * 87) * this.shake * .6);
    const size = cellSize(game.level.radius);
    this.drawBoard(game.board, game.tiles, size, VIEW.boardY);
    this.guide(game, input, size);
    this.effects(dt);
    ctx.restore();
    this.tray(game, input);
  }
}
