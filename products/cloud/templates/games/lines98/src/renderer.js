import { GEMS, SIZE } from './config.js';

const TAU = Math.PI * 2;
const DEMO_ROW = 4;
const DEMO = [
  [0, 6], [11, 3], [15, 4], [22, 5], [25, 2], [29, 3], [33, 5],
  [37, 2], [38, 2], [39, 2], [40, 2], [41, 2], [47, 1], [51, 3],
  [56, 4], [59, 5], [63, 1], [69, 1], [76, 3], [79, 4],
];

function rounded(ctx, x, y, width, height, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function linear(ctx, x1, y1, x2, y2, stops) {
  const paint = ctx.createLinearGradient(x1, y1, x2, y2);
  stops.forEach(([at, color]) => paint.addColorStop(at, color));
  return paint;
}

function oval(ctx, x, y, rx, ry, angle, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function layer(width, height, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  return { canvas, ctx };
}

function makeGem(gem, index) {
  const { canvas, ctx } = layer(128, 128, 1);
  const body = ctx.createRadialGradient(48, 38, 4, 65, 64, 45);
  body.addColorStop(0, gem.light);
  body.addColorStop(.56, gem.mid);
  body.addColorStop(.9, gem.dark);
  body.addColorStop(1, '#132437');
  const shadow = ctx.createRadialGradient(65, 83, 7, 65, 83, 47);
  shadow.addColorStop(0, '#070d20cf');
  shadow.addColorStop(1, '#070d2000');
  oval(ctx, 65, 86, 45, 25, 0, shadow);
  oval(ctx, 64, 61, 42, 42, 0, body);

  ctx.save();
  ctx.beginPath();
  ctx.arc(64, 61, 41, 0, TAU);
  ctx.clip();
  const gloss = linear(ctx, 38, 27, 59, 57, [[0, '#ffffffec'], [.44, '#ffffff70'], [1, '#ffffff00']]);
  oval(ctx, 50, 38, 23, 12, -.48, gloss);
  oval(ctx, 38, 37, 4, 2, -.55, '#fffdf0cf');
  const rim = linear(ctx, 78, 77, 88, 96, [[0, '#ffffff00'], [1, gem.glow]]);
  oval(ctx, 72, 88, 26, 6, -.44, rim);

  // Etched marks distinguish stones by shape as well as hue.
  ctx.translate(64, 62);
  ctx.beginPath();
  if (index === 0) ctx.arc(0, 0, 8, 0, TAU);
  else if (index === 1) {
    ctx.moveTo(0, -10); ctx.lineTo(8, 0); ctx.lineTo(0, 10); ctx.lineTo(-8, 0); ctx.closePath();
  } else if (index === 2) {
    ctx.moveTo(0, -9); ctx.lineTo(9, 7); ctx.lineTo(-9, 7); ctx.closePath();
  } else if (index === 3) ctx.roundRect(-7, -7, 14, 14, 2);
  else if (index === 4) {
    ctx.moveTo(0, -9); ctx.lineTo(0, 9); ctx.moveTo(-9, 0); ctx.lineTo(9, 0);
  } else if (index === 5) {
    ctx.moveTo(-7, -7); ctx.lineTo(7, 7); ctx.moveTo(7, -7); ctx.lineTo(-7, 7);
  } else {
    ctx.moveTo(-9, -4); ctx.lineTo(9, -4); ctx.moveTo(-9, 4); ctx.lineTo(9, 4);
  }
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#16243868';
  ctx.stroke();
  ctx.restore();
  return canvas;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.gems = GEMS.map(makeGem);
    this.image = new Image();
    this.image.onload = () => this.bakeBackground();
    this.image.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.reset();
  }

  reset() {
    this.motion = null;
    this.pending = [];
    this.particles = [];
    this.popups = [];
    this.beams = [];
    this.arrivals = [];
    this.blocked = null;
    this.shake = 0;
  }

  resize(board) {
    const rect = this.canvas.getBoundingClientRect();
    const frame = board.getBoundingClientRect();
    this.width = rect.width;
    this.height = rect.height;
    this.scale = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * this.scale);
    this.canvas.height = Math.round(this.height * this.scale);
    this.x = frame.left - rect.left;
    this.y = frame.top - rect.top;
    this.side = frame.width;
    this.pad = this.side * .046;
    this.cell = (this.side - this.pad * 2) / SIZE;
    this.bakeBackground();
    this.bakeBoard();
  }

  bakeBackground() {
    if (!this.width || !this.height) return;
    const { width: w, height: h } = this;
    const { canvas, ctx } = layer(w, h, this.scale);
    ctx.fillStyle = linear(ctx, 0, 0, w, h, [[0, '#ece7dc'], [.51, '#dce8eb'], [1, '#a5b7ce']]);
    ctx.fillRect(0, 0, w, h);

    const { naturalWidth: iw, naturalHeight: ih } = this.image;
    if (iw && ih) {
      const fit = Math.max(w / iw, h / ih);
      const dw = iw * fit, dh = ih * fit;
      ctx.drawImage(this.image, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }

    const vignette = ctx.createRadialGradient(w * .5, h * .36, 0, w * .5, h * .45, Math.hypot(w, h) * .61);
    vignette.addColorStop(0, '#fff9ec38');
    vignette.addColorStop(.44, '#eef6f510');
    vignette.addColorStop(1, '#45648150');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
    this.backdrop = canvas;
  }

  bakeBoard() {
    if (!this.side) return;
    const { side: s, pad, cell } = this;
    const { canvas, ctx } = layer(s, s, this.scale);
    const rim = linear(ctx, 0, 0, s * .65, s, [[0, '#678198'], [.13, '#334d67'], [.58, '#243d57'], [1, '#102339']]);
    rounded(ctx, 0, 0, s, s, s * .077, rim);
    rounded(ctx, 2, 2, s - 4, s - 4, s * .072,
      linear(ctx, 0, 0, 0, s, [[0, '#354f67'], [.47, '#203953'], [1, '#142a42']]));
    rounded(ctx, pad - 3, pad - 3, s - 2 * pad + 6, s - 2 * pad + 6, cell * .46, '#0d2036');

    const gap = Math.max(2, cell * .075);
    const light = ['#284560', '#25425c'];
    const dark = ['#203950', '#1d354d'];
    for (let row = 0; row < SIZE; row++) {
      for (let col = 0; col < SIZE; col++) {
        const x = pad + col * cell, y = pad + row * cell;
        const tone = (row + col) % 2;
        rounded(ctx, x + gap / 2, y + gap / 2, cell - gap, cell - gap, cell * .17,
          linear(ctx, x, y, x, y + cell, [[0, light[tone]], [1, dark[tone]]]));
        oval(ctx, x + cell / 2, y + cell / 2, cell * .033, cell * .033, 0, '#a4c4d72c');
      }
    }
    this.frame = canvas;
  }

  point(cell) {
    return [
      this.x + this.pad + (cell % SIZE + .5) * this.cell,
      this.y + this.pad + (Math.floor(cell / SIZE) + .5) * this.cell,
    ];
  }

  cellAt(x, y) {
    const column = Math.floor((x - this.x - this.pad) / this.cell);
    const row = Math.floor((y - this.y - this.pad) / this.cell);
    return column >= 0 && row >= 0 && column < SIZE && row < SIZE ? row * SIZE + column : null;
  }

  stone(x, y, color, size = 1) {
    const span = this.cell * size * 1.26;
    this.ctx.drawImage(this.gems[color - 1], x - span / 2, y - span / 2, span, span);
  }

  receive(event) {
    const { type } = event;
    if (type === 'move') this.motion = { ...event, age: 0 };
    if (type === 'blocked') this.blocked = { cell: event.cell, life: .34 };
    if (type === 'spawn' || type === 'clear') this.pending.push(event);
  }

  update(dt) {
    this.time += dt;
    if (this.motion) {
      this.motion.age += dt;
      if (this.motion.age >= this.motion.duration) this.motion = null;
    }
    if (!this.motion && this.pending.length) {
      this.pending.splice(0).forEach(event => {
        if (event.type === 'clear') this.burst(event);
        else this.arrivals = event.cells.map(piece => ({ ...piece, life: .23 }));
      });
    }
    this.shake = Math.max(0, this.shake - dt * 20);
    if (this.blocked) {
      this.blocked.life -= dt;
      if (this.blocked.life <= 0) this.blocked = null;
    }
    for (const particle of this.particles) {
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 105 * dt;
    }
    this.particles = this.age(this.particles, dt);
    this.popups = this.age(this.popups, dt);
    this.beams = this.age(this.beams, dt);
    this.arrivals = this.age(this.arrivals, dt);
  }

  age(effects, dt) {
    effects.forEach(effect => { effect.life -= dt; });
    return effects.filter(effect => effect.life > 0);
  }

  burst({ cells, lines, points, multiplier }) {
    this.shake = this.reduced.matches ? 0 : Math.min(7, 2 + lines.length * 1.7);
    this.beams.push({ lines, color: GEMS[cells[0].color - 1].glow, life: .37 });
    const middle = lines[0][Math.floor(lines[0].length / 2)];
    this.popups.push({ cell: middle, points, multiplier, life: .9 });
    if (this.reduced.matches) return;
    for (const { cell, color } of cells) {
      const [x, y] = this.point(cell);
      for (let i = 0; i < 9; i++) {
        const angle = Math.random() * TAU, speed = 18 + Math.random() * 130;
        this.particles.push({
          x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 25,
          color: GEMS[color - 1].glow, life: .26 + Math.random() * .36, size: 1 + Math.random() * 2.4,
        });
      }
    }
  }

  draw(game, keyboardCell) {
    if (!this.frame || !this.backdrop) return;
    const ctx = this.ctx;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, this.width, this.height);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.time * 91) * this.shake, Math.sin(this.time * 117) * this.shake * .38);
    ctx.shadowColor = '#172b4c61';
    ctx.shadowBlur = this.side * .086;
    ctx.shadowOffsetY = this.side * .039;
    ctx.drawImage(this.frame, this.x, this.y, this.side, this.side);
    ctx.shadowColor = 'transparent';

    if (game.phase === 'title') this.drawDemo();
    else this.drawPlay(game, keyboardCell);
    ctx.restore();
  }

  drawDemo() {
    const ctx = this.ctx;
    const wave = this.reduced.matches ? 0 : Math.sin(this.time * 2);
    const [x1, y] = this.point(DEMO_ROW * SIZE + 1);
    const [x2] = this.point(DEMO_ROW * SIZE + 5);
    const r = this.cell * .34;
    ctx.save();
    ctx.shadowColor = '#62ffd5';
    ctx.shadowBlur = 11 + wave * 3;
    rounded(ctx, x1 - r, y - r, x2 - x1 + r * 2, r * 2, r, '#3cede164');
    ctx.restore();
    for (const [cell, color] of DEMO) {
      const [x, cy] = this.point(cell);
      const bob = color === 2 && Math.floor(cell / SIZE) === DEMO_ROW
        ? wave * this.cell * .04 : 0;
      this.stone(x, cy + bob, color);
    }
  }

  drawPlay(game, keyboardCell) {
    const ctx = this.ctx;
    const destination = this.motion?.path.at(-1);
    const preview = new Map();
    for (const event of this.pending) {
      for (const { cell, color } of event.cells) {
        if (!preview.has(cell)) preview.set(cell, event.type === 'clear' ? color : 0);
      }
    }
    const arrivalByCell = new Map(this.arrivals.map(({ cell, life }) => [cell, life]));
    for (let cell = 0; cell < game.board.length; cell++) {
      const [x, y] = this.point(cell);
      if (cell === keyboardCell) this.outline(x, y, '#e2f5ff', .45);
      if (cell === game.selected) this.outline(x, y, '#8fffe1', .42);
      if (cell === this.blocked?.cell) this.outline(x, y, '#ffb198', .4);
      const color = preview.get(cell) ?? game.board[cell];
      if (!color || cell === destination) continue;
      const arrival = arrivalByCell.get(cell) ?? 0;
      const lift = cell === game.selected ? this.cell * .115 : 0;
      const size = this.reduced.matches ? 1 : 1 - .63 * (arrival / .23) ** 2;
      this.stone(x, y - lift, color, size);
    }

    if (this.motion) this.drawMotion(this.motion);
    for (const beam of this.beams) {
      ctx.save();
      ctx.globalAlpha = beam.life / .37;
      ctx.strokeStyle = beam.color;
      ctx.lineWidth = this.cell * .18;
      ctx.lineCap = 'round';
      ctx.shadowColor = beam.color;
      ctx.shadowBlur = 14;
      for (const line of beam.lines) {
        ctx.beginPath();
        ctx.moveTo(...this.point(line[0]));
        ctx.lineTo(...this.point(line.at(-1)));
        ctx.stroke();
      }
      ctx.restore();
    }
    for (const bit of this.particles) {
      ctx.globalAlpha = Math.min(1, bit.life * 3);
      oval(ctx, bit.x, bit.y, bit.size, bit.size * .67, bit.vx * .025, bit.color);
    }
    ctx.globalAlpha = 1;
    for (const popup of this.popups) {
      const [x, start] = this.point(popup.cell);
      const y = start - this.cell * (.26 + (this.reduced.matches ? 0 : (1 - popup.life / .9) * .8));
      const word = '+' + popup.points + (popup.multiplier > 1 ? '  ×' + popup.multiplier : '');
      ctx.globalAlpha = Math.min(1, popup.life * 4);
      ctx.font = `800 ${Math.round(this.cell * .62)}px system-ui`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#143640';
      ctx.fillStyle = '#f9ffdb';
      ctx.strokeText(word, x, y);
      ctx.fillText(word, x, y);
    }
    ctx.globalAlpha = 1;
  }

  outline(x, y, color, radius) {
    const ctx = this.ctx;
    const r = this.cell * radius;
    ctx.beginPath();
    ctx.roundRect(x - r, y - r, 2 * r, 2 * r, this.cell * .17);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  drawMotion({ path, color, duration, age }) {
    if (this.reduced.matches) {
      this.stone(...this.point(path.at(-1)), color);
      return;
    }
    const t = Math.min(path.length - 1.001, (1 - (1 - age / duration) ** 1.45) * (path.length - 1));
    const step = Math.floor(t), blend = t - step;
    const [x, y] = this.point(path[step]);
    const [nx, ny] = this.point(path[step + 1]);
    const drawX = x + (nx - x) * blend, drawY = y + (ny - y) * blend;
    oval(this.ctx, drawX, drawY, this.cell * .4, this.cell * .4, 0, '#abffe03b');
    this.stone(drawX, drawY - Math.sin(blend * Math.PI) * this.cell * .11, color, 1.06);
  }
}
