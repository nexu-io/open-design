import { BOARD_X, CANDIES, CELL, COLUMNS, ROWS, SIZE } from './config.js';
import { column, row } from './game.js';

const WIDTH = 390;
const TAU = Math.PI * 2;
const shapes = [
  'M0 19 C-5 15 -21 4 -20 -7 C-19 -18 -6 -21 0 -12 C6 -21 19 -18 20 -7 C21 4 5 15 0 19 Z',
  'M0 -21 C8 -20 20 -7 20 3 C20 13 12 19 0 19 C-12 19 -20 13 -20 3 C-20 -7 -8 -20 0 -21 Z',
  'M0 -22 Q3 -23 8 -11 L19 -9 Q24 -8 21 -3 L13 6 L14 18 Q14 24 8 20 L0 15 L-10 21 Q-15 23 -15 17 L-13 6 L-21 -3 Q-25 -8 -19 -9 L-8 -11 Q-3 -23 0 -22 Z',
  'M-10 -18 Q0 -22 9 -18 L19 -8 Q22 0 18 9 L8 18 Q0 22 -9 18 L-18 9 Q-22 0 -19 -8 Z',
  'M0 -20 C12 -20 20 -12 20 0 C20 12 12 20 0 20 C-12 20 -20 12 -20 0 C-20 -12 -12 -20 0 -20 Z',
  'M-19 -3 C-16 -16 -10 -19 0 -19 C10 -19 16 -16 19 -3 L21 9 C22 16 13 20 0 20 C-13 20 -22 16 -21 9 Z',
].map(path => new Path2D(path));
const shine = [
  'M-16 -7 C-15 -14 -7 -16 -4 -11 C-8 -11 -12 -8 -13 -5 Q-16 -3 -16 -7Z',
  'M-13 -3 C-11 -9 -4 -17 2 -16 C5 -15 2 -12 -2 -10 L-10 -3 Q-14 0 -13 -3Z',
  'M-5 -12 Q-2 -19 0 -18 Q2 -17 2 -14 L0 -8 L-9 -6 Q-12 -7 -9 -9Z',
  'M-13 -9 L-7 -15 Q0 -17 5 -15 L0 -10 L-12 -6 Q-16 -6 -13 -9Z',
  'M-14 -7 Q-10 -15 -2 -16 Q2 -16 1 -13 Q-8 -11 -12 -5 Q-16 -4 -14 -7Z',
  'M-14 -6 Q-11 -15 -3 -15 L3 -15 Q5 -13 1 -12 Q-6 -11 -10 -6 Q-14 -3 -14 -6Z',
].map(path => new Path2D(path));

function rounded(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function ellipse(ctx, x, y, rx, ry, color, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function sparkle(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * .15, y - size * .12, x + size * .77, y);
  ctx.quadraticCurveTo(x + size * .15, y + size * .12, x, y + size);
  ctx.quadraticCurveTo(x - size * .15, y + size * .12, x - size * .77, y);
  ctx.quadraticCurveTo(x - size * .15, y - size * .12, x, y - size);
  ctx.fillStyle = color;
  ctx.fill();
}

function gradient(ctx, x, y, endX, endY, stops) {
  const paint = ctx.createLinearGradient(x, y, endX, endY);
  for (const [offset, color] of stops) paint.addColorStop(offset, color);
  return paint;
}

function drawRainbow(ctx) {
  ellipse(ctx, 0, 3, 21, 20, '#392263');
  ellipse(ctx, 0, 0, 20, 19, gradient(ctx, -13, -18, 12, 19,
    [[0, '#ae8add'], [.46, '#583478'], [1, '#2e204e']]));
  const sprinkles = [[-11,-9,0], [0,-13,2], [10,-9,1], [-14,1,5], [-5,-3,4], [6,-1,3],
    [14,2,2], [-9,8,1], [0,5,5], [9,9,0], [-1,14,3], [4,-7,0], [-5,12,2], [13,-4,5]];
  sprinkles.forEach(([x, y, color], index) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(index * 1.67);
    ellipse(ctx, 0, 0, 3.1, 1.6, CANDIES[color].mid);
    ellipse(ctx, -.55, -.6, 1.6, .43, '#ffffffa8');
    ctx.restore();
  });
  sparkle(ctx, -9, -12, 5, '#fff7f4');
}

export function drawCandy(ctx, piece, x, y, size, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size / 46, size / 46);
  ellipse(ctx, 0, 16, 17, 5, '#052e4258');
  if (piece.special === 'rainbow' || piece.color < 0) {
    drawRainbow(ctx);
    ctx.restore();
    return;
  }
  const { light, mid, deep, rim } = CANDIES[piece.color];
  const shape = shapes[piece.color];
  if (piece.special === 'wrapped') {
    for (const direction of [-1, 1]) {
      ctx.save();
      ctx.scale(direction, 1);
      ctx.fillStyle = gradient(ctx, 17, -12, 23, 12, [[0, light], [.55, mid], [1, deep]]);
      ctx.beginPath();
      ctx.moveTo(12, -4);
      ctx.lineTo(23, -12);
      ctx.quadraticCurveTo(21, 0, 24, 10);
      ctx.lineTo(11, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.save();
  ctx.translate(0, 2.5);
  ctx.fillStyle = rim;
  ctx.fill(shape);
  ctx.restore();
  ctx.fillStyle = gradient(ctx, -13, -20, 13, 21, [[0, light], [.38, mid], [.72, mid], [1, deep]]);
  ctx.fill(shape);
  ctx.save();
  ctx.clip(shape);
  const glow = ctx.createRadialGradient(-9, -14, 0, -9, -14, 27);
  glow.addColorStop(0, '#ffffff82');
  glow.addColorStop(1, '#ffffff00');
  ctx.fillStyle = glow;
  ctx.fillRect(-24, -24, 48, 48);
  if (piece.color === 3) {
    ctx.fillStyle = '#fff6ff46';
    ctx.beginPath();
    ctx.moveTo(-17, -8);
    ctx.lineTo(-3, -11);
    ctx.lineTo(15, -10);
    ctx.lineTo(8, 2);
    ctx.lineTo(-6, 8);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#4e21ab44';
    ctx.beginPath();
    ctx.moveTo(-19, 7);
    ctx.lineTo(-6, 8);
    ctx.lineTo(8, 2);
    ctx.lineTo(18, -8);
    ctx.lineTo(22, 19);
    ctx.lineTo(-17, 21);
    ctx.fill();
  }
  if (piece.color === 4) {
    ctx.strokeStyle = '#fff1bb89';
    ctx.lineWidth = 3.3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(17, -7);
    ctx.bezierCurveTo(13, 6, 4, 11, -3, 7);
    ctx.bezierCurveTo(-12, 2, -4, -8, 3, -6);
    ctx.quadraticCurveTo(9, -3, 3, 2);
    ctx.stroke();
  }
  if (piece.color === 5) {
    ellipse(ctx, 3, 10, 14, 4, '#bbf5ff51', -.08);
    ellipse(ctx, 10, 1, 2.4, 2.7, '#d6f8ff85');
    ellipse(ctx, 6, -5, 1.3, 1.5, '#f3fdff91');
  }
  if (piece.special.startsWith('stripe')) {
    ctx.save();
    if (piece.special === 'stripeColumn') ctx.rotate(Math.PI / 2);
    ctx.fillStyle = gradient(ctx, 0, -18, 0, 18, [[0, '#ffffffec'], [1, '#fff4d5b5']]);
    for (const offset of [-9, 0, 9]) {
      ctx.beginPath();
      ctx.moveTo(-24, offset + 4);
      ctx.quadraticCurveTo(0, offset - 4, 24, offset + 1);
      ctx.lineTo(24, offset + 5);
      ctx.quadraticCurveTo(0, offset, -24, offset + 8);
      ctx.fill();
    }
    ctx.restore();
  }
  if (piece.special === 'wrapped') {
    ctx.strokeStyle = '#fff2acdc';
    ctx.lineWidth = 4;
    ctx.strokeRect(-4, -24, 8, 48);
    ctx.strokeRect(-24, -4, 48, 8);
  }
  ctx.fillStyle = '#ffffffcb';
  ctx.fill(shine[piece.color]);
  ellipse(ctx, -9, -2, 1.6, .9, '#fff9ecb8', -.52);
  ctx.restore();
  ctx.strokeStyle = '#fff8e379';
  ctx.lineWidth = .85;
  ctx.stroke(shape);
  ctx.restore();
}

export function drawGoal(canvas, goal) {
  const ctx = canvas.getContext('2d');
  ctx.setTransform(canvas.width / 46, 0, 0, canvas.height / 46, 0, 0);
  ctx.clearRect(0, 0, 46, 46);
  if (goal.kind === 'collect') drawCandy(ctx, { color: goal.color, special: '' }, 23, 23, 41);
  if (goal.kind === 'score') drawCandy(ctx, { color: 1, special: '' }, 23, 23, 39);
  if (goal.kind === 'score') sparkle(ctx, 23, 22, 13, '#fff9cd');
  if (goal.kind === 'jelly') drawJelly(ctx, 4, 4, 38, 2);
}

function drawJelly(ctx, x, y, width, layers) {
  rounded(ctx, x, y, width, width, width * .24);
  ctx.fillStyle = gradient(ctx, x, y, x, y + width,
    [[0, '#b4fff2bd'], [.5, layers > 1 ? '#ca86f6b8' : '#68e7e29f'], [1, '#4aabcca8']]);
  ctx.fill();
  ctx.lineWidth = layers > 1 ? 2 : 1.2;
  ctx.strokeStyle = layers > 1 ? '#f4c8ffd5' : '#aaffefcf';
  ctx.stroke();
  ellipse(ctx, x + width * .25, y + width * .23, width * .13, width * .043, '#f7ffdbb8', -.24);
  ellipse(ctx, x + width * .78, y + width * .75, width * .06, width * .06, '#effffeaa');
}

export function drawMedal(canvas, state) {
  const ctx = canvas.getContext('2d');
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.clearRect(0, 0, 104, 78);
  ellipse(ctx, 52, 44, 31, 27, '#ffe1b7');
  if (state === 'victory') {
    drawCandy(ctx, { color: -1, special: 'rainbow' }, 52, 42, 57, -.16);
  } else {
    drawCandy(ctx, { color: state === 'paused' ? 5 : 0, special: '' }, 52, 39, 56, -.16);
  }
  sparkle(ctx, 20, 28, 9, '#dc956a');
  sparkle(ctx, 83, 20, 11, '#e8ac61');
  sparkle(ctx, 87, 56, 6, '#dc956a');
}

function location(index, y) {
  return { x: BOARD_X + (column(index) + .5) * CELL, y: y + (row(index) + .5) * CELL };
}

function bounce(t) {
  if (t >= .78) return 1 - Math.sin((t - .78) / .22 * Math.PI) * .09;
  return (t / .78) ** 2;
}

export class Renderer {
  constructor(canvas, onLayout) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.clock = 0;
    this.effects = [];
    this.shake = 0;
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.imageOpacity = 0;
    this.resize = () => {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      this.scale = canvas.width / WIDTH;
      this.height = canvas.height / this.scale;
      this.boardY = this.height * .53 - ROWS * CELL / 2;
      onLayout(this.boardY - 79, this.boardY + ROWS * CELL + 25, this.height);
    };
    this.resize();
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(canvas);
  }

  cellAt(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const unit = WIDTH / rect.width;
    const x = Math.floor(((clientX - rect.left) * unit - BOARD_X) / CELL);
    const y = Math.floor(((clientY - rect.top) * unit - this.boardY) / CELL);
    return x >= 0 && x < COLUMNS && y >= 0 && y < ROWS ? y * COLUMNS + x : null;
  }

  react(event) {
    if (event.type === 'start') {
      this.effects = [];
      this.shake = 0;
    }
    if (event.type === 'clear') {
      const { pieces, effects, crafted, earned, combo } = event;
      const large = effects.length || combo > 1;
      this.shake = this.reduce.matches ? 0 : Math.min(.27, .08 + effects.length * .04 + combo * .015);
      for (const { index, color } of pieces) {
        this.effects.push({ type: 'ring', index, life: .46, age: 0, color });
        if (this.reduce.matches) continue;
        for (let i = 0; i < (large ? 6 : 4); i++) {
          const angle = Math.random() * TAU;
          const speed = 28 + Math.random() * 76;
          this.effects.push({ type: 'particle', index, life: .4 + Math.random() * .32, age: 0,
            vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 28, color, size: 1.5 + Math.random() * 3 });
        }
      }
      for (const effect of effects) this.effects.push({ ...effect, type: 'beam', age: 0, life: .4 });
      const center = pieces[Math.floor(pieces.length / 2)]?.index ?? 24;
      const label = crafted.length
        ? { rainbow: 'Rainbow bomb!', wrapped: 'Wrapped candy!', stripeRow: 'Striped candy!', stripeColumn: 'Striped candy!' }[crafted[0][1].special]
        : combo > 1 ? `${combo}× cascade!` : effects.length ? 'Sweet blast!' : '';
      this.effects.push({ type: 'popup', index: center, age: 0, life: label ? 1.03 : .72, label, earned });
      if (this.effects.length > 420) this.effects.splice(0, this.effects.length - 420);
    }
    if (event.type === 'shuffle') this.effects.push({ type: 'popup', index: 24, age: 0, life: 1.1, label: 'Fresh mix!' });
  }

  draw(game, dt, keyboardCell = null) {
    if (!this.scale) return;
    this.clock += dt;
    const { ctx } = this;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    this.drawBackground(dt);
    if (game.state === 'title') {
      this.drawHero();
      return;
    }
    const active = game.state === 'playing';
    if (active) {
      this.shake = Math.max(0, this.shake - dt);
      this.effects = this.effects.filter(effect => (effect.age += dt) < effect.life);
    }
    ctx.save();
    if (this.shake) {
      const strength = this.shake * 13;
      ctx.translate(Math.sin(this.clock * 96) * strength, Math.cos(this.clock * 113) * strength * .6);
    }
    this.drawBoard(game, keyboardCell);
    this.drawEffects();
    ctx.restore();
  }

  drawBackground(dt) {
    const { ctx, height, background } = this;
    ctx.fillStyle = gradient(ctx, 0, 0, 80, height,
      [[0, '#83dbeb'], [.49, '#c3f3e3'], [.8, '#7ddbd8'], [1, '#f7dcb4']]);
    ctx.fillRect(0, 0, WIDTH, height);
    if (background.naturalWidth) {
      this.imageOpacity = Math.min(1, this.imageOpacity + dt * 3.2);
      const scale = Math.max(WIDTH / background.naturalWidth, height / background.naturalHeight);
      const width = background.naturalWidth * scale;
      const imageHeight = background.naturalHeight * scale;
      ctx.globalAlpha = this.imageOpacity;
      ctx.drawImage(background, (WIDTH - width) / 2, (height - imageHeight) / 2, width, imageHeight);
      ctx.globalAlpha = 1;
    }
    const light = ctx.createRadialGradient(195, height * .36, 15, 195, height * .36, 240);
    light.addColorStop(0, '#fffbe331');
    light.addColorStop(1, '#fffbe300');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, WIDTH, height);
    if (this.reduce.matches) return;
    for (let i = 0; i < 17; i++) {
      const x = (i * 83 + 29 + this.clock * (i % 3 + 2)) % WIDTH;
      const y = height * (.27 + (i * .071) % .6) + Math.sin(this.clock * .8 + i) * 6;
      const alpha = .14 + .32 * (1 + Math.sin(this.clock * 1.8 + i)) / 2;
      ctx.globalAlpha = alpha;
      sparkle(ctx, x, y, 2 + i % 4, '#fffef0');
    }
    ctx.globalAlpha = 1;
  }

  drawHero() {
    const { ctx, height } = this;
    const clock = this.reduce.matches ? 0 : this.clock;
    const center = height * .432;
    const halo = ctx.createRadialGradient(195, center, 8, 195, center, 107);
    halo.addColorStop(0, '#fff9c67b');
    halo.addColorStop(1, '#fff9c600');
    ellipse(ctx, 195, center, 109, 98, halo);
    ctx.save();
    ctx.translate(195, center + 10);
    ctx.rotate(-.21);
    ctx.strokeStyle = '#ffffe9aa';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(0, 0, 138, 35, 0, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = '#fff9d658';
    ctx.beginPath();
    ctx.ellipse(0, 8, 147, 47, 0, 0, TAU);
    ctx.stroke();
    ctx.restore();
    const candies = [
      [3, 78, 29, 59, -.4], [5, 303, 38, 58, .35], [1, 117, -3, 88, -.30],
      [2, 265, -8, 88, .27], [0, 192, 4, 130, -.1], [4, 247, 56, 40, .23],
    ];
    candies.forEach(([color, x, offset, size, angle], index) => {
      drawCandy(ctx, { color, special: '' }, x, center + offset + Math.sin(clock * 1.9 + index) * 5,
        size, angle + Math.sin(clock * 1.3 + index) * .047);
    });
    const glints = [[71, -30, 10], [104, 61, 7], [279, -54, 10], [318, -13, 7], [203, -62, 8], [298, 58, 6]];
    glints.forEach(([x, offset, size], index) => {
      ctx.globalAlpha = .67 + .33 * Math.sin(clock * 2.8 + index);
      sparkle(ctx, x, center + offset, size, '#fffbe5');
    });
    ctx.globalAlpha = 1;
  }

  drawBoard(game, keyboardCell) {
    const { ctx, boardY } = this;
    const span = CELL * COLUMNS;
    const height = CELL * ROWS;
    rounded(ctx, BOARD_X - 9, boardY - 8, span + 18, height + 20, 24);
    ctx.fillStyle = '#15475445';
    ctx.fill();
    rounded(ctx, BOARD_X - 8, boardY - 9, span + 16, height + 18, 23);
    ctx.fillStyle = gradient(ctx, BOARD_X, boardY, BOARD_X + span, boardY + height,
      [[0, '#25697b'], [.52, '#174f61'], [1, '#133c53']]);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#a7f1d9ab';
    ctx.stroke();

    for (let index = 0; index < SIZE; index++) {
      const { x, y } = location(index, boardY);
      if (game.layout[index] === '#') {
        sparkle(ctx, x, y, 5, '#83c9c64a');
        continue;
      }
      rounded(ctx, x - 21.4, y - 21.4, 42.8, 42.8, 10);
      ctx.fillStyle = (row(index) + column(index)) % 2 ? '#77c5c725' : '#75d6d13b';
      ctx.fill();
      if (game.jelly[index]) drawJelly(ctx, x - 21, y - 21, 42, game.jelly[index]);
      const isSelected = game.selection === index || keyboardCell === index;
      const hint = game.phase === 'idle' && game.hint?.includes(index);
      if (isSelected || hint) {
        rounded(ctx, x - 20, y - 20, 40, 40, 10);
        ctx.strokeStyle = isSelected ? '#ffe892' : `rgba(255, 239, 169, ${.38 + .3 * Math.sin(this.clock * 8)})`;
        ctx.lineWidth = isSelected ? 2.6 : 1.8;
        ctx.stroke();
      }
    }

    ctx.save();
    rounded(ctx, BOARD_X - 6, boardY - 7, span + 12, height + 14, 20);
    ctx.clip();
    const progress = game.duration ? Math.min(1, game.time / game.duration) : 1;
    const moving = game.phase === 'swap' || game.phase === 'back';
    const falling = game.phase === 'fall' || game.phase === 'intro';
    const order = Array.from({ length: SIZE }, (_, index) => index);
    if (moving) {
      for (const index of game.swapped) order.splice(order.indexOf(index), 1);
      order.push(...game.swapped);
    }
    for (const index of order) {
      const piece = game.board[index];
      if (!piece) continue;
      let { x, y } = location(index, boardY);
      let size = 42;
      let angle = 0;
      ctx.globalAlpha = 1;
      if (moving && game.swapped.includes(index)) {
        const target = location(game.swapped.find(other => other !== index), boardY);
        const eased = progress * progress * (3 - 2 * progress);
        x += (target.x - x) * eased;
        y += (target.y - y) * eased;
        size += Math.sin(progress * Math.PI) * 4;
        angle = Math.sin(progress * Math.PI) * .13;
      }
      if (falling && game.motion.has(index)) {
        const delay = game.phase === 'intro' ? column(index) * .035 : 0;
        const t = Math.max(0, (progress - delay) / (1 - delay));
        y += game.motion.get(index) * CELL * (1 - bounce(t));
        if (game.phase === 'intro') ctx.globalAlpha = Math.min(1, t * 4 + .08);
      }
      if (game.phase === 'clear' && game.result.cleared.has(index)) {
        size *= progress < .35 ? 1 + progress * .55 : Math.max(.05, (1 - progress) * 1.84);
        ctx.globalAlpha = 1 - progress * .75;
        angle = progress * .25;
      }
      if (game.phase === 'shuffle') {
        size *= .71 + .29 * progress;
        ctx.globalAlpha = .25 + .75 * progress;
      }
      drawCandy(ctx, piece, x, y, size, angle);
    }
    ctx.restore();
  }

  drawEffects() {
    const { ctx, boardY } = this;
    for (const effect of this.effects) {
      const { x, y } = location(effect.index, boardY);
      const progress = effect.age / effect.life;
      const color = CANDIES[effect.color]?.light ?? '#fff2b5';
      ctx.save();
      ctx.globalAlpha = 1 - progress;
      if (effect.type === 'ring') {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.arc(x, y, 9 + progress * 27, 0, TAU);
        ctx.stroke();
      } else if (effect.type === 'particle') {
        const dy = effect.vy * effect.age + 80 * effect.age ** 2;
        sparkle(ctx, x + effect.vx * effect.age, y + dy, effect.size * (1 - progress * .6), color);
      } else if (effect.type === 'beam') {
        const width = (effect.width ? CELL * (1 + effect.width * 2) : 25) * (1 - progress * .75);
        if (effect.axis === 'row' || effect.axis === 'column') {
          if (effect.axis === 'row') {
            ctx.fillStyle = gradient(ctx, 0, y - width / 2, 0, y + width / 2, [[0, '#fff3b600'], [.5, '#fff9d6ed'], [1, '#fff3b600']]);
            ctx.fillRect(BOARD_X, y - width / 2, COLUMNS * CELL, width);
          } else {
            ctx.fillStyle = gradient(ctx, x - width / 2, 0, x + width / 2, 0, [[0, '#b9ffed00'], [.5, '#f7ffedef'], [1, '#b9ffed00']]);
            ctx.fillRect(x - width / 2, boardY, width, ROWS * CELL);
          }
        } else {
          ctx.strokeStyle = effect.axis === 'rainbow' ? '#edd3ff' : '#fff0bd';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(x, y, 17 + progress * (effect.axis === 'rainbow' ? 173 : 80), 0, TAU);
          ctx.stroke();
        }
      } else if (effect.type === 'popup') {
        const textX = Math.max(95, Math.min(295, x));
        const textY = y - 15 - progress * 51;
        ctx.globalAlpha = Math.min(1, (1 - progress) * 3);
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#275565';
        ctx.fillStyle = '#fff4be';
        ctx.font = '900 18px system-ui, sans-serif';
        const title = effect.label || `+${effect.earned}`;
        ctx.strokeText(title, textX, textY);
        ctx.fillText(title, textX, textY);
        if (effect.label && effect.earned) {
          ctx.font = '850 12px system-ui, sans-serif';
          ctx.strokeText(`+${effect.earned}`, textX, textY + 16);
          ctx.fillText(`+${effect.earned}`, textX, textY + 16);
        }
      }
      ctx.restore();
    }
  }
}
