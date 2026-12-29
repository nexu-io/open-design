import { CRITTERS, SIZE } from './config.js';

const PI = Math.PI;
const TAU = PI * 2;
const RAINBOW = ['#ef7c9f', '#ffc86d', '#acdf77', '#84d7e4', '#b6a0f3'];

function oval(ctx, x, y, w, h, fill, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, w, h, rotation, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function rounded(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, y1, y2, colors) {
  const fill = ctx.createLinearGradient(0, y1, 0, y2);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function sparkle(ctx, x, y, size, fill) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * .14, y - size * .14, x + size, y);
  ctx.quadraticCurveTo(x + size * .14, y + size * .14, x, y + size);
  ctx.quadraticCurveTo(x - size * .14, y + size * .14, x - size, y);
  ctx.quadraticCurveTo(x - size * .14, y - size * .14, x, y - size);
  ctx.fillStyle = fill;
  ctx.fill();
}

function clover(ctx, x, y, size, fill) {
  for (let i = 0; i < 4; i++) {
    const angle = i * PI / 2 + PI / 4;
    oval(ctx, x + Math.cos(angle) * size * .42, y + Math.sin(angle) * size * .42,
      size * .49, size * .36, fill, angle);
  }
}

function drawRainbow(ctx) {
  const body = ctx.createRadialGradient(-12, -16, 1, 1, 0, 37);
  body.addColorStop(0, '#fff7ed');
  body.addColorStop(.44, '#967cb9');
  body.addColorStop(1, '#443758');
  oval(ctx, 0, 1, 33, 32, body, -.2);
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  RAINBOW.forEach((color, i) => {
    ctx.beginPath();
    ctx.ellipse(0, 3, 33 - i * 5, 14 - i * 1.65, -.47, 0, TAU);
    ctx.strokeStyle = color;
    ctx.stroke();
  });
  sparkle(ctx, -13, -17, 9, '#fff9d2');
  sparkle(ctx, 22, 11, 5, '#fff');
}

function drawCritter(ctx, kind) {
  const { light, body, shade } = CRITTERS[kind];
  const fur = gradient(ctx, -35, 31, [light, body, shade]);
  ctx.save();
  ctx.shadowColor = '#27342860';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 4;
  if (kind === 0) {
    oval(ctx, -14, -24, 8, 19, fur, -.21);
    oval(ctx, 13, -24, 8, 19, fur, .21);
  } else if (kind === 1 || kind === 5) {
    if (kind === 1) {
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * 30, -7);
        ctx.quadraticCurveTo(side * 36, -31, side * 25, -35);
        ctx.quadraticCurveTo(side * 18, -36, side * 9, -16);
        ctx.fillStyle = fur;
        ctx.fill();
      }
    } else {
      oval(ctx, -3, -26, 9, 13, fur, -.45);
      oval(ctx, 8, -27, 6, 10, fur, .51);
    }
  } else {
    const earX = kind === 3 ? 25 : 19;
    const earY = kind === 3 ? -8 : -18;
    const earHeight = kind === 3 ? 17 : 12;
    oval(ctx, -earX, earY, 11, earHeight, kind === 3 ? shade : fur, .31);
    oval(ctx, earX, earY, 11, earHeight, kind === 3 ? shade : fur, -.31);
  }
  oval(ctx, 0, 4, kind === 2 ? 33 : 30, kind === 2 ? 23 : 26, fur);
  ctx.restore();

  if (kind === 0) {
    oval(ctx, -14, -27, 3.6, 10, '#ee8ba8', -.21);
    oval(ctx, 13, -27, 3.6, 10, '#ee8ba8', .21);
  }
  if (kind === 1) {
    oval(ctx, -25, -23, 4, 6, '#e9a178', -.3);
    oval(ctx, 25, -23, 4, 6, '#e9a178', .3);
    for (const x of [-5, 0, 5]) oval(ctx, x, -15, 1.5, 3.5, '#d887426e', x * .06);
  }
  if (kind === 4) {
    oval(ctx, -21, -21, 5, 4, '#9565b78c');
    oval(ctx, 21, -21, 5, 4, '#9565b78c');
  }
  if (kind === 2) {
    oval(ctx, -15, -12, 13, 11, gradient(ctx, -23, 0, [light, body]));
    oval(ctx, 15, -12, 13, 11, gradient(ctx, -23, 0, [light, body]));
    oval(ctx, 0, 13, 21, 12, '#f8ffd172');
  } else {
    oval(ctx, 0, 13, kind === 4 ? 17 : 20, 12, '#fff8e68c');
  }
  oval(ctx, -10, -13, 10, 3.2, '#ffffff7f', -.24);
  const eyeY = kind === 2 ? -9 : 3;
  for (const side of [-1, 1]) {
    oval(ctx, side * 12, eyeY, 3.5, 4.7, '#352d3e');
    oval(ctx, side * 12 - 1, eyeY - 1.5, 1.12, 1.45, '#fff');
    oval(ctx, side * 19, 12, 4.7, 2.6, '#df6d8b83');
  }
  if (kind === 5) {
    oval(ctx, 0, 12, 6, 4.4, '#b8624b');
    oval(ctx, 0, 10, 6, 3, '#ffe27c');
  } else {
    if (kind !== 2) oval(ctx, 0, 9, 3.5, 2.35, kind === 3 ? '#385672' : '#874d65');
    ctx.beginPath();
    ctx.moveTo(-4, 14);
    ctx.quadraticCurveTo(0, 18, 4, 14);
    ctx.strokeStyle = '#634659';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.stroke();
  }
}

function drawPiece(ctx, piece) {
  if (piece.special === 'rainbow') {
    drawRainbow(ctx);
    return;
  }
  drawCritter(ctx, piece.kind);
  if (piece.special) {
    ctx.save();
    ctx.translate(21, 20);
    if (piece.special === 'col') ctx.rotate(PI / 2);
    rounded(ctx, -14, -8, 28, 16, 7, '#fff8df');
    for (const y of [-4, 2]) rounded(ctx, -11, y, 22, 3, 2, CRITTERS[piece.kind].shade);
    ctx.restore();
  }
}

const artCanvas = (paint, side = 144) => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d');
  ctx.translate(side / 2, side / 2);
  ctx.scale(side / 96, side / 96);
  paint(ctx);
  return canvas;
};

export class Renderer {
  constructor(canvas, mascots, reduced) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.mascotCanvas = mascots;
    this.mascotCtx = mascots.getContext('2d');
    this.reduced = reduced;
    this.tiles = CRITTERS.map((_, kind) =>
      Object.fromEntries(['normal', 'row', 'col'].map(special =>
        [special, artCanvas(ctx => drawPiece(ctx, { kind, special: special === 'normal' ? null : special }))])));
    this.rainbow = artCanvas(drawRainbow);
    this.clover = artCanvas(ctx => clover(ctx, 0, 0, 33, '#5b985b'));
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.backdrop = document.createElement('canvas');
    this.background.addEventListener('load', () => this.paintBackdrop());
    this.particles = [];
    this.labels = [];
    this.beams = [];
    this.time = 0;
    this.shake = 0;
  }

  icon(goal) {
    return (goal === 'clover' ? this.clover : this.tiles[goal].normal).toDataURL();
  }

  resize(board) {
    const bounds = this.canvas.getBoundingClientRect();
    this.width = bounds.width;
    this.height = bounds.height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    const inset = 8;
    this.grid = { x: board.left - bounds.left + inset, y: board.top - bounds.top + inset, cell: (board.width - inset * 2) / SIZE };
    const { width: w, height: h } = this.mascotCanvas.getBoundingClientRect();
    this.mascots = { w, h };
    this.mascotCanvas.width = Math.round(w * this.dpr);
    this.mascotCanvas.height = Math.round(h * this.dpr);
    this.paintBackdrop();
  }

  hit(x, y) {
    const { x: left, y: top, cell } = this.grid;
    if (cell <= 0) return -1;
    const col = Math.floor((x - left) / cell);
    const row = Math.floor((y - top) / cell);
    return col >= 0 && col < SIZE && row >= 0 && row < SIZE ? row * SIZE + col : -1;
  }

  position(index) {
    const { x, y, cell } = this.grid;
    return { x: x + (index % SIZE + .5) * cell, y: y + (Math.floor(index / SIZE) + .5) * cell };
  }

  paintBackdrop() {
    const { width: w, height: h } = this;
    if (!(w > 0 && h > 0)) return;
    this.backdrop.width = Math.ceil(w);
    this.backdrop.height = Math.ceil(h);
    const ctx = this.backdrop.getContext('2d');
    ctx.fillStyle = gradient(ctx, 0, h, ['#f9ecd0', '#cce8d4', '#8ec6aa']);
    ctx.fillRect(0, 0, w, h);
    if (this.background.naturalWidth) {
      const scale = Math.max(w / this.background.naturalWidth, h / this.background.naturalHeight);
      const imageWidth = this.background.naturalWidth * scale;
      const imageHeight = this.background.naturalHeight * scale;
      ctx.globalAlpha = .72;
      ctx.drawImage(this.background, (w - imageWidth) / 2, (h - imageHeight) / 2, imageWidth, imageHeight);
      ctx.globalAlpha = 1;
    }
    const wash = ctx.createRadialGradient(w * .48, h * .28, 10, w * .48, h * .28, Math.max(w, h) * .77);
    wash.addColorStop(0, '#fff6cb92');
    wash.addColorStop(.58, '#caedba45');
    wash.addColorStop(1, '#679e8a80');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);
    for (const hill of [[-.24, .82, .72, .18, '#99c8ac70'], [1.05, .88, .57, .19, '#8dc4a873'], [.48, 1.17, .78, .35, '#76ab987b']]) {
      const [x, y, rx, ry, color] = hill;
      oval(ctx, x * w, y * h, rx * w, ry * h, color);
    }
    for (const side of [-1, 1]) {
      for (let i = 0; i < 14; i++) {
        const edge = side < 0 ? 0 : w;
        const margin = Math.min(160, w * .21);
        const x = edge - side * ((i * 41) % margin);
        const y = h * (.68 + (i * 17 % 33) / 100);
        const size = 3 + i % 6;
        ctx.beginPath();
        ctx.moveTo(x - side * size, y + 4 * size);
        ctx.quadraticCurveTo(x, y + 2 * size, x, y);
        ctx.strokeStyle = '#529b7877';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        oval(ctx, x + side * 4, y + size * 1.7, size, size * .31, '#7bb591a8', side * -.55);
        for (let petal = 0; petal < 5; petal++) {
          const a = petal * TAU / 5;
          oval(ctx, x + Math.cos(a) * size * .65, y + Math.sin(a) * size * .65,
            size * .5, size * .34, i % 2 ? '#fffae6bc' : '#fbc6c9ce', a);
        }
        oval(ctx, x, y, size * .36, size * .36, '#edb364');
      }
    }
  }

  burst(event) {
    const { cells, points, combo, blasts } = event;
    const origin = this.position(cells[Math.floor(cells.length / 2)].index);
    this.labels.push({ ...origin, life: .85, max: .85, text: combo > 1 ? `${combo}× COMBO · +${points}` : `+${points}` });
    this.shake = this.reduced ? 0 : Math.min(6, blasts.length * 2.2 + Math.max(0, combo - 1));
    for (const { index, special } of blasts) {
      this.beams.push({ ...this.position(index), special, life: .36, max: .36 });
    }
    for (const { index, kind, upgrade } of cells) {
      const { x, y } = this.position(index);
      const count = this.reduced ? 2 : upgrade ? 14 : 7;
      for (let i = 0; i < count && this.particles.length < 350; i++) {
        const angle = Math.random() * TAU;
        const speed = 25 + Math.random() * 118;
        const life = .23 + Math.random() * .38;
        this.particles.push({
          x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
          life, max: life, size: 1.5 + Math.random() * 4.8, color: i % 3 ? CRITTERS[kind].body : '#fff9d8',
        });
      }
    }
  }

  render(game, dt, selection, cursor) {
    const { ctx, width, height, dpr } = this;
    if (!width || !height) return;
    if (!this.reduced && game.phase !== 'paused') this.time += dt;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, width, height);
    for (let i = 0; i < 30; i++) {
      const wave = this.time * (.25 + i % 3 * .08) + i * 2.19;
      const x = ((i * 67.31) % 100) / 100 * width + Math.sin(wave) * 14;
      const y = ((i * 37.19) % 100) / 100 * height + Math.cos(wave) * 10;
      ctx.globalAlpha = .32 + Math.sin(wave) * .2;
      sparkle(ctx, x, y, 2 + i % 5, '#fffceb');
    }
    ctx.globalAlpha = 1;
    if (game.phase === 'ready') {
      this.drawMascots();
      return;
    }
    const effectTime = game.phase === 'paused' ? 0 : dt;
    ctx.save();
    ctx.translate(Math.sin(this.time * 91) * this.shake, Math.cos(this.time * 82) * this.shake * .55);
    this.shake = Math.max(0, this.shake - 17 * effectTime);
    this.drawBoard(game, selection, cursor);
    this.drawEffects(effectTime);
    ctx.restore();
  }

  drawMascots() {
    const { mascotCtx: ctx, mascots: { w, h }, time, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const center = w / 2;
    const side = Math.min(w * .53, h * .96);
    const base = h * .56;
    if (!side) return;
    const halo = ctx.createRadialGradient(center, base, side * .09, center, base, Math.min(w, h) * .46);
    halo.addColorStop(0, '#ffdc80aa');
    halo.addColorStop(1, '#ffe9a500');
    oval(ctx, center, base, Math.min(w / 2 + 15, side * 1.2), h * .6, halo);
    oval(ctx, center, base + side * .36, side * .91, side * .12, '#815b5230');
    const lineup = [{ kind: 4, offset: -.51, angle: -.23, size: .79 }, { kind: 2, offset: .53, angle: .22, size: .77 }, { kind: 0, offset: 0, angle: -.06, size: 1.07 }];
    lineup.forEach(({ kind, offset, angle, size }, i) => {
      ctx.save();
      ctx.translate(center + offset * side, base + Math.sin(time * 2.4 + i) * h * .023);
      ctx.rotate(angle);
      const scale = side * size;
      ctx.drawImage(this.tiles[kind].normal, -scale / 2, -scale / 2, scale, scale);
      ctx.restore();
    });
    for (let i = 0; i < 6; i++) {
      const t = time * .8 + i;
      sparkle(ctx, center + (i - 2.5) * side * .31, base - side * (.28 + (i % 2) * .2) + Math.sin(t) * 7,
        4 + i % 3 + Math.sin(t), i % 2 ? '#fffaf0' : '#d9a24e');
    }
  }

  drawBoard(game, selection, cursor) {
    const { ctx, grid: { x, y, cell }, time } = this;
    if (cell <= 0) return;
    const span = cell * SIZE;
    ctx.save();
    ctx.shadowColor = '#1b543c64';
    ctx.shadowBlur = 19;
    ctx.shadowOffsetY = 9;
    rounded(ctx, x - 8, y - 8, span + 16, span + 16, 23, '#edf8d3');
    ctx.restore();
    rounded(ctx, x - 5, y - 5, span + 10, span + 10, 19, gradient(ctx, y, y + span, ['#4f866d', '#2e6056']));
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, span, span, 15);
    ctx.clip();
    for (let i = 0; i < game.board.length; i++) {
      const pos = this.position(i);
      const rim = game.clover.has(i);
      rounded(ctx, pos.x - cell / 2 + 1, pos.y - cell / 2 + 1, cell - 2, cell - 2, cell * .16,
        rim ? '#8ec98c' : (Math.floor(i / SIZE) + i % SIZE) % 2 ? '#b4d3ad' : '#c4deb3');
      if (rim) {
        clover(ctx, pos.x, pos.y, cell * .47, '#e2f3b9');
        oval(ctx, pos.x, pos.y, cell * .1, cell * .1, '#94c486');
      }
      if (selection === i || cursor === i || game.hint?.includes(i)) {
        ctx.beginPath();
        ctx.roundRect(pos.x - cell / 2 + 3, pos.y - cell / 2 + 3, cell - 6, cell - 6, cell * .16);
        ctx.strokeStyle = selection === i ? '#fffdf0' : cursor === i ? '#3a6757' : `rgba(255,246,181,${.6 + Math.sin(time * 7) * .33})`;
        ctx.lineWidth = selection === i ? 3 : 2;
        ctx.stroke();
      }
    }
    const step = game.step;
    const p = step ? Math.min(1, step.elapsed / step.duration) : 0;
    const swap = step?.type === 'swap' || step?.type === 'undo';
    const moving = swap ? [step.a, step.b] : [];
    const order = game.board.map((_, i) => i).filter(i => !moving.includes(i)).concat(moving);
    for (const i of order) {
      const piece = game.board[i];
      const pos = this.position(i);
      let scale = 1;
      ctx.globalAlpha = 1;
      if (swap && moving.includes(i)) {
        const dest = this.position(i === step.a ? step.b : step.a);
        const ease = p * p * (3 - 2 * p);
        pos.x += (dest.x - pos.x) * ease;
        pos.y += (dest.y - pos.y) * ease;
        scale += Math.sin(p * PI) * .12;
      }
      if (step?.type === 'clear' && step.hit.has(i)) {
        scale = 1 + Math.sin(p * PI) * .45 - p * .75;
        ctx.globalAlpha = 1 - p;
      }
      if (step?.type === 'fall') pos.y -= step.offsets[i] * cell * (1 - p * p);
      if (step?.type === 'shuffle') {
        scale = .55 + p * .45;
        ctx.globalAlpha = .3 + p * .7;
      }
      oval(ctx, pos.x, pos.y + cell * .28, cell * .32 * scale, cell * .095, '#254d3838');
      const side = cell * 1.18 * scale;
      const art = piece.special === 'rainbow' ? this.rainbow : this.tiles[piece.kind][piece.special || 'normal'];
      ctx.drawImage(art, pos.x - side / 2, pos.y - side / 2, side, side);
    }
    ctx.restore();
  }

  drawEffects(dt) {
    const { ctx, grid: { x, y, cell } } = this;
    this.beams = this.beams.filter(beam => (beam.life -= dt) > 0);
    for (const beam of this.beams) {
      ctx.globalAlpha = beam.life / beam.max * (this.reduced ? .38 : .83);
      if (beam.special === 'rainbow') {
        RAINBOW.forEach((color, i) => {
          ctx.beginPath();
          ctx.arc(beam.x, beam.y, (1 - beam.life / beam.max) * cell * 4 + i * 4 + 1, 0, TAU);
          ctx.lineWidth = 3;
          ctx.strokeStyle = color;
          ctx.stroke();
        });
      } else if (beam.special === 'row') {
        rounded(ctx, x, beam.y - 5, cell * SIZE, 10, 5, '#fff7b9');
      } else {
        rounded(ctx, beam.x - 5, y, 10, cell * SIZE, 5, '#fff7b9');
      }
    }
    this.particles = this.particles.filter(p => (p.life -= dt) > 0);
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 170 * dt;
      ctx.globalAlpha = p.life / p.max;
      sparkle(ctx, p.x, p.y, p.size, p.color);
    }
    this.labels = this.labels.filter(label => (label.life -= dt) > 0);
    for (const label of this.labels) {
      ctx.globalAlpha = Math.min(1, label.life * 5);
      const center = Math.max(x + cell * 1.5, Math.min(x + cell * (SIZE - 1.5), label.x));
      const top = label.y - (this.reduced ? 19 : 15 + 43 * (1 - label.life / label.max));
      ctx.font = '900 16px system-ui';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#315e4e';
      ctx.strokeText(label.text, center, top);
      ctx.fillStyle = '#fff4bb';
      ctx.fillText(label.text, center, top);
    }
    ctx.globalAlpha = 1;
  }
}
