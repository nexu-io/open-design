import { CATS, DIRECTIONS } from './config.js';

const TAU = 2 * Math.PI;
const clamp = (number, min, max) => Math.max(min, Math.min(max, number));
const ease = t => 1 - (1 - t) ** 3;

function round(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function dot(ctx, x, y, radius, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
}

function gradient(ctx, top, bottom, stops) {
  const fill = ctx.createLinearGradient(0, top, 0, bottom);
  for (const [offset, color] of stops) fill.addColorStop(offset, color);
  return fill;
}

function spark(ctx, x, y, r, aspect = 0.33) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + r * aspect, y - r * aspect, x + r, y);
  ctx.quadraticCurveTo(x + r * aspect, y + r * aspect, x, y + r);
  ctx.quadraticCurveTo(x - r * aspect, y + r * aspect, x - r, y);
  ctx.quadraticCurveTo(x - r * aspect, y - r * aspect, x, y - r);
  ctx.fill();
}

function markings(ctx, x, y, count, spread, radius, color) {
  for (let i = 0; i < count; i += 1) {
    const column = i % 3;
    const row = Math.floor(i / 3);
    const columns = Math.min(3, count - row * 3);
    dot(ctx, x + (column - (columns - 1) / 2) * spread, y + (row - (count > 3 ? 0.5 : 0)) * spread, radius, color);
  }
}

const contours = new WeakMap();

function outline(cells) {
  if (contours.has(cells)) return contours.get(cells);
  const occupied = new Set(cells.map(cell => cell.join(',')));
  const edges = new Map();
  for (const [x, y] of cells) {
    if (!occupied.has([x, y - 1].join(','))) edges.set([x, y].join(','), [x + 1, y]);
    if (!occupied.has([x + 1, y].join(','))) edges.set([x + 1, y].join(','), [x + 1, y + 1]);
    if (!occupied.has([x, y + 1].join(','))) edges.set([x + 1, y + 1].join(','), [x, y + 1]);
    if (!occupied.has([x - 1, y].join(','))) edges.set([x, y + 1].join(','), [x, y]);
  }
  const start = edges.keys().next().value;
  const points = [start.split(',').map(Number)];
  for (let next = edges.get(start); next && next.join(',') !== start; next = edges.get(next.join(','))) {
    points.push(next);
    if (points.length > edges.size) break;
  }
  const corners = points.flatMap(([x, y], i) => {
    const [ax, ay] = points.at(i - 1);
    const [bx, by] = points[(i + 1) % points.length];
    if (ax === bx || ay === by) return [];
    const inset = 0.075;
    return [[x - (by - ay) * inset, y + (bx - ax) * inset]];
  });
  contours.set(cells, corners);
  return corners;
}

function bodyPath(ctx, cells) {
  const corners = outline(cells);
  const [first, last] = [corners[0], corners.at(-1)];
  ctx.beginPath();
  ctx.moveTo((first[0] + last[0]) / 2, (first[1] + last[1]) / 2);
  corners.forEach(([x, y], i) => {
    const [nextX, nextY] = corners[(i + 1) % corners.length];
    ctx.arcTo(x, y, nextX, nextY, 0.19);
  });
  ctx.closePath();
}

function face(ctx, x, y, palette, blink, selected) {
  ctx.save();
  ctx.translate(x, y);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    ctx.beginPath();
    ctx.moveTo(0.12, -0.15);
    ctx.quadraticCurveTo(0.19, -0.37, 0.27, -0.29);
    ctx.quadraticCurveTo(0.34, -0.23, 0.32, -0.065);
    ctx.fillStyle = palette.ink;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0.17, -0.15);
    ctx.quadraticCurveTo(0.22, -0.29, 0.255, -0.245);
    ctx.quadraticCurveTo(0.29, -0.21, 0.29, -0.105);
    ctx.fillStyle = '#ffe2dc';
    ctx.fill();
    ctx.restore();
  }
  ctx.beginPath();
  ctx.ellipse(0, 0, 0.327, 0.219, 0, 0, TAU);
  ctx.fillStyle = gradient(ctx, -0.2, 0.21, [[0, '#fff4dc'], [0.48, palette.light], [1, palette.base]]);
  ctx.fill();
  ctx.strokeStyle = palette.dark;
  ctx.lineWidth = 0.021;
  ctx.stroke();

  for (const side of [-1, 1]) {
    const eye = side * 0.118;
    ctx.beginPath();
    if (blink) {
      ctx.moveTo(eye - 0.035, 0);
      ctx.quadraticCurveTo(eye, 0.039, eye + 0.035, 0);
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = 0.023;
      ctx.lineCap = 'round';
      ctx.stroke();
    } else {
      ctx.ellipse(eye + (selected ? 0.022 : 0), -0.01, 0.037, selected ? 0.052 : 0.044, 0, 0, TAU);
      ctx.fillStyle = palette.ink;
      ctx.fill();
      dot(ctx, eye + (selected ? 0.014 : -0.008), -0.026, 0.011, '#fff7e5');
    }
    ctx.fillStyle = '#f583a08c';
    ctx.beginPath();
    ctx.ellipse(side * 0.21, 0.065, 0.052, 0.027, 0, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    for (const offset of [0.015, 0.058]) {
      ctx.moveTo(side * 0.231, offset);
      ctx.lineTo(side * 0.285, offset + (offset - 0.035) * 0.4);
    }
    ctx.strokeStyle = palette.dark;
    ctx.lineWidth = 0.012;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(-0.028, 0.048);
  ctx.quadraticCurveTo(0, 0.026, 0.028, 0.048);
  ctx.quadraticCurveTo(0, 0.087, -0.028, 0.048);
  ctx.fillStyle = palette.ink;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-0.068, 0.083);
  ctx.quadraticCurveTo(-0.042, 0.122, 0, 0.072);
  ctx.quadraticCurveTo(0.042, 0.122, 0.068, 0.083);
  ctx.lineWidth = 0.013;
  ctx.stroke();
  ctx.restore();
}

function drawCat(ctx, piece, x, y, size, time, selected, opacity = 1) {
  const palette = CATS[piece.id];
  const height = 1 + Math.max(...piece.cells.map(cell => cell[1]));
  const [fx, fy] = piece.cells[0];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.globalAlpha = opacity;

  ctx.save();
  ctx.translate(0, 0.067);
  bodyPath(ctx, piece.cells);
  ctx.shadowColor = '#0b061ace';
  ctx.shadowBlur = size * 0.17;
  ctx.shadowOffsetY = size * 0.07;
  ctx.fillStyle = palette.dark;
  ctx.fill();
  ctx.restore();

  bodyPath(ctx, piece.cells);
  ctx.fillStyle = gradient(ctx, 0, height, [[0, palette.light], [0.29, palette.base], [0.82, palette.base], [1, palette.dark]]);
  ctx.fill();
  ctx.lineWidth = selected ? 0.038 : 0.021;
  ctx.strokeStyle = selected ? '#fff5d0' : '#fff9ec80';
  ctx.stroke();

  ctx.save();
  ctx.clip();
  for (const [cx, cy] of piece.cells) {
    ctx.beginPath();
    ctx.moveTo(cx + 0.21, cy + 0.24);
    ctx.quadraticCurveTo(cx + 0.29, cy + 0.125, cx + 0.66, cy + 0.145);
    ctx.strokeStyle = '#fff8df8b';
    ctx.lineWidth = 0.047;
    ctx.lineCap = 'round';
    ctx.stroke();
    if (cx === fx && cy === fy) continue;
    ctx.beginPath();
    ctx.moveTo(cx + 0.69, cy + 0.66);
    ctx.bezierCurveTo(cx + 0.3, cy + 0.84, cx + 0.18, cy + 0.56, cx + 0.44, cy + 0.41);
    ctx.bezierCurveTo(cx + 0.68, cy + 0.28, cx + 0.79, cy + 0.53, cx + 0.59, cy + 0.54);
    ctx.strokeStyle = palette.dark + '85';
    ctx.lineWidth = 0.075;
    ctx.stroke();
  }
  ctx.restore();

  const blink = (time + palette.marks * 0.92) % 5.9 > 5.77;
  face(ctx, fx + 0.5, fy + 0.52, palette, blink, selected);
  markings(ctx, fx + 0.5, fy + 0.813, palette.marks, 0.078, 0.023, palette.ink);
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.art = new Image();
    this.art.src = './assets/bg.jpg';
    this.motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.time = 0;
    this.reset();
  }

  reset() {
    this.animations = new Map();
    this.leaving = [];
    this.particles = [];
    this.popups = [];
    this.shake = 0;
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(this.width * scale));
    this.canvas.height = Math.max(1, Math.round(this.height * scale));
    this.ctx.setTransform(this.canvas.width / Math.max(1, this.width), 0, 0,
      this.canvas.height / Math.max(1, this.height), 0, 0);
  }

  layout(level, top, bottom) {
    const size = Math.max(1, Math.min(this.width * 0.82 / level.cols, (bottom - top) / (level.rows + 0.96)));
    this.board = {
      size,
      x: (this.width - level.cols * size) / 2,
      y: (top + bottom - level.rows * size) / 2,
      w: level.cols * size,
      h: level.rows * size,
    };
  }

  background() {
    const { ctx, width: w, height: h, time } = this;
    ctx.fillStyle = gradient(ctx, 0, h, [[0, '#30233f'], [0.55, '#261734'], [1, '#170e28']]);
    ctx.fillRect(0, 0, w, h);
    if (this.art.complete && this.art.naturalWidth) {
      const scale = Math.max(w / this.art.naturalWidth, h / this.art.naturalHeight);
      const dw = this.art.naturalWidth * scale;
      const dh = this.art.naturalHeight * scale;
      ctx.globalAlpha = 0.43;
      ctx.drawImage(this.art, (w - dw) / 2, (h - dh) / 2, dw, dh);
      ctx.globalAlpha = 1;
    }
    const glow = ctx.createRadialGradient(w * 0.46, h * 0.38, 0, w * 0.49, h * 0.43, Math.max(w, h) * 0.65);
    glow.addColorStop(0, '#e1989f69');
    glow.addColorStop(0.48, '#754f8759');
    glow.addColorStop(1, '#150e25d8');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 39; i += 1) {
      const pulse = time * (0.6 + (i % 5) * 0.14) + i * 1.7;
      const x = w * ((i * 37 % 101) / 101) + Math.sin(pulse) * 4;
      const y = h * (0.055 + (i * 29 % 101) * 0.0089) + Math.cos(pulse * 0.8) * 8;
      const radius = i % 8 === 0 ? 4.4 : 1.3 + i % 3 * 0.55;
      ctx.globalAlpha = 0.27 + Math.sin(pulse) * 0.19;
      ctx.fillStyle = i % 4 ? '#ffe4b8' : '#f3bdfd';
      spark(ctx, x, y, radius);
    }
    ctx.globalAlpha = 1;
  }

  tray(level) {
    const { ctx } = this;
    const { x, y, w, h, size: s } = this.board;
    const lip = s * 0.34;
    ctx.save();
    round(ctx, x - lip, y - lip, w + 2 * lip, h + 2 * lip + s * 0.13, s * 0.43);
    ctx.shadowColor = '#070412c9';
    ctx.shadowBlur = s * 0.45;
    ctx.shadowOffsetY = s * 0.2;
    ctx.fillStyle = '#21182e';
    ctx.fill();
    ctx.restore();

    round(ctx, x - lip, y - lip, w + 2 * lip, h + 2 * lip, s * 0.43);
    ctx.fillStyle = gradient(ctx, y - lip, y + h + lip, [[0, '#ae829d'], [0.09, '#664967'], [0.68, '#4a324f'], [1, '#8a5773']]);
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = '#f6c6ba8a';
    ctx.stroke();

    round(ctx, x - s * 0.075, y - s * 0.075, w + s * 0.15, h + s * 0.15, s * 0.16);
    ctx.fillStyle = '#201629';
    ctx.fill();
    for (let row = 0; row < level.rows; row += 1) {
      for (let col = 0; col < level.cols; col += 1) {
        const tx = x + col * s;
        const ty = y + row * s;
        round(ctx, tx + s * 0.037, ty + s * 0.04, s * 0.926, s * 0.925, s * 0.13);
        ctx.fillStyle = gradient(ctx, ty, ty + s, (row + col) % 2
          ? [[0, '#392841'], [1, '#46314c']]
          : [[0, '#3b2b45'], [1, '#4e3652']]);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#cc9ab321';
        ctx.stroke();
        dot(ctx, tx + s * 0.5, ty + s * 0.5, s * 0.022, '#e4b3cf43');
      }
    }
    for (const [col, row] of level.walls) {
      const tx = x + col * s;
      const ty = y + row * s;
      round(ctx, tx + s * 0.085, ty + s * 0.085, s * 0.83, s * 0.83, s * 0.18);
      ctx.fillStyle = gradient(ctx, ty, ty + s, [[0, '#806981'], [0.4, '#5b4a65'], [1, '#36283f']]);
      ctx.fill();
      ctx.strokeStyle = '#c6a6be7c';
      ctx.stroke();
      ctx.fillStyle = '#bd98b180';
      spark(ctx, tx + s / 2, ty + s / 2, s * 0.16);
    }
    for (const tx of [x - lip / 2, x + w + lip / 2]) for (const ty of [y - lip / 2, y + h + lip / 2]) {
      dot(ctx, tx, ty, s * 0.039, '#e7b995a5');
    }
  }

  gatePoint(gate) {
    const { x, y, w, h, size } = this.board;
    const distance = (gate.offset + gate.width / 2) * size;
    const vector = DIRECTIONS[gate.direction];
    if (vector.x) return { x: x + (vector.x > 0 ? w : 0), y: y + distance };
    return { x: x + distance, y: y + (vector.y > 0 ? h : 0) };
  }

  drawGate(gate, active, highlighted) {
    const { ctx } = this;
    const { x, y } = this.gatePoint(gate);
    const s = this.board.size;
    const palette = CATS[gate.id];
    const { x: vx, y: vy } = DIRECTIONS[gate.direction];
    const length = gate.width * s - s * 0.17;
    ctx.save();
    ctx.translate(x + vx * s * 0.205, y + vy * s * 0.205);
    ctx.rotate(Math.atan2(vy, vx) + Math.PI / 2);
    ctx.globalAlpha = active ? 1 : 0.26;
    ctx.shadowBlur = active ? s * (highlighted ? 0.46 : 0.24) : 0;
    ctx.shadowColor = palette.base;
    round(ctx, -length / 2, -s * 0.13, length, s * 0.36, s * 0.13);
    ctx.fillStyle = gradient(ctx, -s * 0.13, s * 0.23, [[0, palette.light], [0.52, palette.base], [1, palette.dark]]);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = palette.light;
    ctx.lineWidth = highlighted ? 2 : 1;
    ctx.stroke();
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = s * 0.028;
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      const lx = side * (length / 2 - s * 0.14);
      ctx.beginPath();
      ctx.moveTo(lx - s * 0.047, s * 0.03);
      ctx.lineTo(lx, -s * 0.025);
      ctx.lineTo(lx + s * 0.047, s * 0.03);
      ctx.stroke();
    }
    ctx.rotate(-Math.atan2(vy, vx) - Math.PI / 2);
    markings(ctx, 0, 0, palette.marks, s * 0.078, s * 0.024, palette.ink);
    ctx.restore();
  }

  position(piece) {
    const animation = this.animations.get(piece.id);
    if (!animation) return piece;
    const t = ease(clamp((this.time - animation.start) / 0.18, 0, 1));
    if (t === 1) this.animations.delete(piece.id);
    return { x: animation.x + (piece.x - animation.x) * t, y: animation.y + (piece.y - animation.y) * t };
  }

  effect(event, game, start) {
    const { piece, direction, exit, points, chain, dx, dy } = event;
    const from = start ?? this.position(piece);
    this.animations.delete(piece.id);
    if (!exit) {
      if (this.motion) this.animations.set(piece.id, { ...from, start: this.time });
      return;
    }
    const { x, y } = DIRECTIONS[direction];
    const target = { x: piece.x + dx + x * 1.8, y: piece.y + dy + y * 1.8 };
    this.leaving.push({ piece, from, target, start: this.time });
    const gate = game.level.gates.find(item => item.id === piece.id);
    const center = this.gatePoint(gate);
    const color = CATS[piece.id].light;
    this.popups.push({
      ...center, color, start: this.time, text: chain > 1 ? '+' + points + '  ×' + chain + ' combo' : '+' + points,
    });
    if (!this.motion) return;
    this.shake = 3.5;
    for (let i = 0; i < (game.phase === 'win' ? 42 : 21); i += 1) {
      const angle = Math.random() * TAU;
      const speed = 24 + Math.random() * 145;
      const tint = i % 4 ? color : '#fff2d6';
      this.particles.push({ ...center, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 35,
        color: tint, life: 0.34 + Math.random() * 0.52, start: this.time, radius: 2 + Math.random() * 4 });
    }
  }

  effects() {
    const { ctx, time, width, height } = this;
    this.particles = this.particles.filter(p => time - p.start < p.life);
    for (const p of this.particles) {
      const age = time - p.start;
      ctx.globalAlpha = 1 - age / p.life;
      ctx.fillStyle = p.color;
      spark(ctx, p.x + p.vx * age, p.y + p.vy * age + 85 * age ** 2, p.radius);
    }
    this.popups = this.popups.filter(p => time - p.start < 0.9);
    ctx.save();
    ctx.font = '850 17px system-ui';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#322139';
    for (const p of this.popups) {
      const age = time - p.start;
      ctx.globalAlpha = clamp((0.9 - age) * 4, 0, 1);
      ctx.fillStyle = p.color;
      const x = clamp(p.x, 73, width - 73);
      const y = clamp(p.y - 10 - (this.motion ? age * 44 : 0), 70, height - 64);
      ctx.strokeText(p.text, x, y);
      ctx.fillText(p.text, x, y);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  draw(dt, game, gesture, selected) {
    if (game.phase !== 'paused') this.time += dt;
    const { ctx, time } = this;
    const { x, y, w, h, size } = this.board;
    this.background();
    ctx.save();
    if (this.shake > 0.02) {
      ctx.translate(Math.sin(time * 95) * this.shake, Math.cos(time * 82) * this.shake * 0.6);
      if (game.phase !== 'paused') this.shake *= Math.exp(-dt * 15);
    }
    if (game.phase === 'ready' && this.motion) ctx.translate(0, Math.sin(time * 1.8) * 3.2);
    this.tray(game.level);
    for (const gate of game.level.gates) {
      this.drawGate(gate, game.pieces.some(piece => piece.id === gate.id), selected === gate.id);
    }

    const paint = (piece, position, opacity = 1) => drawCat(ctx, piece, x + position.x * size, y + position.y * size,
      size, this.motion ? time : 0, selected === piece.id, opacity);
    ctx.save();
    round(ctx, x - size * 0.44, y - size * 0.44, w + size * 0.88, h + size * 0.88, size * 0.43);
    ctx.clip();
    for (const piece of game.pieces) {
      if (gesture?.id !== piece.id) paint(piece, this.position(piece));
    }
    const dragged = gesture && game.pieces.find(piece => piece.id === gesture.id);
    if (dragged) paint(dragged, dragged.x === gesture.x && dragged.y === gesture.y ? this.position(dragged) : gesture);
    this.leaving = this.leaving.filter(animation => time - animation.start < 0.28);
    for (const { piece, from, target, start } of this.leaving) {
      const t = ease(clamp((time - start) / 0.28, 0, 1));
      const position = this.motion ? { x: from.x + (target.x - from.x) * t, y: from.y + (target.y - from.y) * t } : from;
      paint(piece, position, 1 - t);
    }
    ctx.restore();
    ctx.restore();
    this.effects();
  }

  hit(game, x, y) {
    const board = this.board;
    const col = Math.floor((x - board.x) / board.size);
    const row = Math.floor((y - board.y) / board.size);
    return game.pieces.find(piece => piece.cells.some(([cx, cy]) => piece.x + cx === col && piece.y + cy === row));
  }
}
