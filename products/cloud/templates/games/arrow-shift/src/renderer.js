import { DIRECTIONS, SETTINGS } from './config.js';

const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const ease = (value) => 1 - (1 - value) ** 3;

function box(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x, y, x2, y2, stops) {
  const paint = ctx.createLinearGradient(x, y, x2, y2);
  stops.forEach(([at, color]) => paint.addColorStop(at, color));
  return paint;
}

function arrow(ctx, x, y, size, angle, ink) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size);
  ctx.lineWidth = 0.09;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ink;
  ctx.beginPath();
  ctx.moveTo(-0.23, 0);
  ctx.lineTo(0.21, 0);
  ctx.moveTo(0.04, -0.17);
  ctx.lineTo(0.22, 0);
  ctx.lineTo(0.04, 0.17);
  ctx.stroke();
  ctx.restore();
}

function fitCanvas(canvas, ctx) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, SETTINGS.maxPixelRatio);
  const pixelsWide = Math.round(width * dpr);
  const pixelsHigh = Math.round(height * dpr);
  if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
    canvas.width = pixelsWide;
    canvas.height = pixelsHigh;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { width, height, dpr };
}

function metrics(width, size) {
  const padding = width * 0.044;
  const step = (width - padding * 2) / size;
  const gap = step * 0.11;
  return { padding, step, gap, tile: step - gap };
}

function tileSprite(width, dpr, symbol) {
  const canvas = document.createElement('canvas');
  const size = width + 6;
  canvas.width = canvas.height = Math.ceil(size * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const { light, mid, dark, angle } = DIRECTIONS[symbol];
  const radius = width * 0.19;
  const lip = width * 0.09;
  const face = width - lip;
  ctx.shadowColor = '#020d1f9f';
  ctx.shadowBlur = 4 * dpr;
  ctx.shadowOffsetY = 2 * dpr;
  box(ctx, 3, 2, width, width, radius, dark);
  ctx.shadowColor = 'transparent';
  const enamel = gradient(ctx, 3, 2, width + 3, face, [[0, light], [0.50, mid], [1, dark]]);
  box(ctx, 3, 2, width, face, radius, enamel);
  ctx.save();
  ctx.clip();
  const gloss = gradient(ctx, 0, 2, 0, face * 0.60, [[0, '#ffffff75'], [0.20, '#ffffff29'], [1, '#ffffff00']]);
  box(ctx, 5, 4, width - 4, face * 0.57, radius * 0.74, gloss);
  ctx.restore();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#ffffff72';
  ctx.beginPath();
  ctx.roundRect(3.5, 2.5, width - 1, face - 1, radius);
  ctx.stroke();
  arrow(ctx, 3 + width / 2, 3 + face / 2, width * 0.9, angle, '#11254570');
  arrow(ctx, 3 + width / 2, 1.5 + face / 2, width * 0.9, angle, '#ffffff');
  return canvas;
}

export class Renderer {
  constructor(backdrop, board, goal, reducedMotion) {
    this.backdrop = backdrop;
    this.board = board;
    this.goal = goal;
    this.backgroundCtx = backdrop.getContext('2d', { alpha: false });
    this.ctx = board.getContext('2d');
    this.goalCtx = goal.getContext('2d');
    this.reducedMotion = reducedMotion;
    this.image = new Image();
    this.image.addEventListener('load', () => this.drawBackground());
    this.image.src = './assets/bg.jpg';
    this.width = 0;
    this.clock = 0;
    this.reset();
  }

  reset() {
    this.motion = null;
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.clock = 0;
  }

  drawBackground() {
    const ctx = this.backgroundCtx;
    const { width, height } = fitCanvas(this.backdrop, ctx);
    ctx.fillStyle = gradient(ctx, 0, 0, width, height, [[0, '#f8f9f5'], [0.56, '#e7f3fb'], [1, '#c4d6f2']]);
    ctx.fillRect(0, 0, width, height);
    if (this.image.naturalWidth) {
      const scale = Math.max(width / this.image.naturalWidth, height / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      ctx.globalAlpha = 0.64;
      ctx.drawImage(this.image, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = gradient(ctx, 0, 0, width, height, [[0, '#fcfdff52'], [0.53, '#c8e5ff36'], [1, '#7caaf159']]);
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#274b8220';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = 20; y < height; y += 28) {
      for (let x = 20; x < width; x += 28) ctx.rect(x, y, 1, 1);
    }
    ctx.stroke();
    const radius = Math.min(width * 0.69, height * 0.7);
    ctx.strokeStyle = '#f7fbff9e';
    ctx.lineWidth = 1.25;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(width * 0.75, height * 0.45, radius * (0.60 + i * 0.105), 0, TAU);
      ctx.stroke();
    }
  }

  resize(target, size) {
    this.drawBackground();
    const { width, dpr } = fitCanvas(this.board, this.ctx);
    this.width = width;
    this.dpr = dpr;
    this.prepare(size);
    this.drawGoal(target, size);
  }

  prepare(size) {
    this.layout = metrics(this.width, size);
    this.sprites = Object.fromEntries(Object.keys(DIRECTIONS).map((symbol) => [
      symbol, tileSprite(this.layout.tile, this.dpr, symbol),
    ]));
    this.tray = document.createElement('canvas');
    this.tray.width = this.tray.height = this.board.width;
    const ctx = this.tray.getContext('2d');
    ctx.scale(this.dpr, this.dpr);
    const w = this.width;
    box(ctx, 0, 0, w, w, w * 0.06, gradient(ctx, 0, 0, w, w, [[0, '#273f60'], [0.6, '#172e4b'], [1, '#0d213b']]));
    ctx.beginPath();
    ctx.roundRect(1, 1, w - 2, w - 2, w * 0.06);
    ctx.strokeStyle = '#658aab59';
    ctx.stroke();
    const { padding, step, gap, tile } = this.layout;
    for (let i = 0; i < size * size; i++) {
      const x = padding + (i % size) * step + gap / 2;
      const y = padding + Math.floor(i / size) * step + gap / 2;
      box(ctx, x - 2, y - 1, tile + 4, tile + 5, tile * 0.2, '#07172baf');
    }
  }

  drawGoal(target, size) {
    const ctx = this.goalCtx;
    const { width } = fitCanvas(this.goal, ctx);
    const { padding, step, gap, tile } = metrics(width, size);
    box(ctx, 0, 0, width, width, 8, '#1c3452');
    target.forEach((symbol, i) => {
      const x = padding + i % size * step + gap / 2;
      const y = padding + Math.floor(i / size) * step + gap / 2;
      const { mid, dark, angle } = DIRECTIONS[symbol];
      box(ctx, x, y, tile, tile, tile * 0.22, gradient(ctx, x, y, x, y + tile, [[0, mid], [1, dark]]));
      arrow(ctx, x + tile / 2, y + tile / 2, tile * 1.14, angle, '#ffffff');
    });
    const rows = Array.from({ length: size }, (_, row) =>
      target.slice(row * size, (row + 1) * size).map((symbol) => DIRECTIONS[symbol].name).join(', '));
    this.goal.setAttribute('aria-label', `Target arrow pattern. ${rows.join('. ')}.`);
  }

  cellAt(x, y, size) {
    const { padding, step } = this.layout;
    const col = Math.floor((x - padding) / step);
    const row = Math.floor((y - padding) / step);
    if (col < 0 || row < 0 || col >= size || row >= size) return null;
    return { col, row };
  }

  playMove(change, puzzle) {
    const duration = this.reducedMotion.matches ? 0.07 : SETTINGS.slideTime;
    this.motion = { ...change, elapsed: 0, duration };
    const won = change.phase === 'victory';
    if (!change.points && !won) return;
    const { x } = DIRECTIONS[change.direction];
    const position = (change.line + 0.5) / puzzle.size;
    const centerX = x ? 0.5 : position;
    const centerY = x ? position : 0.55;
    this.popups.push({
      x: centerX, y: centerY, age: 0, life: 0.83,
      text: change.combo > 1 ? `+${change.points}  ×${change.combo}` : `+${change.points}`,
    });
    if (this.reducedMotion.matches) return;
    this.shake = won ? 5 : Math.min(2.2, change.combo);
    for (let i = 0; i < (won ? 42 : 13); i++) {
      const angle = Math.random() * TAU;
      const speed = (0.12 + Math.random() * 0.48) * (won ? 1.5 : 1);
      const symbol = puzzle.board[Math.floor(Math.random() * puzzle.board.length)];
      this.particles.push({
        x: centerX, y: centerY, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 0.15,
        color: DIRECTIONS[symbol].light, age: 0, life: 0.36 + Math.random() * 0.52,
        size: 2 + Math.random() * 4,
      });
    }
  }

  update(dt) {
    this.clock += dt;
    if (this.motion && (this.motion.elapsed += dt) >= this.motion.duration) this.motion = null;
    this.shake = Math.max(0, this.shake - dt * 18);
    this.particles = this.particles.filter((particle) => {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += dt * 0.7;
      return particle.age < particle.life;
    });
    this.popups = this.popups.filter((popup) => (popup.age += dt) < popup.life);
  }

  draw(puzzle, cursor, pressed, showingGoal) {
    const ctx = this.ctx;
    const width = this.width;
    if (!width) return;
    ctx.clearRect(0, 0, width, width);
    ctx.drawImage(this.tray, 0, 0, width, width);
    const { padding, step, gap, tile } = this.layout;
    const size = puzzle.size;
    const motion = showingGoal ? null : this.motion;
    const tiles = showingGoal ? puzzle.target : motion ? motion.before : puzzle.board;
    const drift = motion ? ease(clamp(motion.elapsed / motion.duration, 0, 1)) : 0;
    const { x: dx, y: dy } = motion ? DIRECTIONS[motion.direction] : { x: 0, y: 0 };
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(padding - 1, padding - 1, step * size + 2, step * size + 2, tile * 0.185);
    ctx.clip();
    ctx.translate(Math.sin(this.clock * 71) * this.shake, Math.cos(this.clock * 84) * this.shake * 0.6);
    const drawTile = (symbol, col, row) => {
      ctx.drawImage(this.sprites[symbol], padding + col * step + gap / 2 - 3,
        padding + row * step + gap / 2 - 2, tile + 6, tile + 6);
    };
    tiles.forEach((symbol, index) => {
      const col = index % size;
      const row = Math.floor(index / size);
      const moving = motion && (dx ? row : col) === motion.line;
      drawTile(symbol, col + (moving ? dx * drift : 0), row + (moving ? dy * drift : 0));
      if (moving && ((dx > 0 && col === size - 1) || (dx < 0 && col === 0) ||
          (dy > 0 && row === size - 1) || (dy < 0 && row === 0))) {
        drawTile(symbol, col + dx * (drift - size), row + dy * (drift - size));
      }
      if (!showingGoal && !motion && puzzle.phase === 'playing' && puzzle.target[index] === symbol) {
        const x = padding + col * step + gap / 2 + tile * 0.81;
        const y = padding + row * step + gap / 2 + tile * 0.74;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(2, tile * 0.041), 0, TAU);
        ctx.fillStyle = '#effff4';
        ctx.fill();
      }
    });

    if (!showingGoal && !motion && puzzle.phase === 'playing' && (pressed || cursor)) {
      const cell = pressed || cursor;
      const x = padding + cell.col * step + gap / 2;
      const y = padding + cell.row * step + gap / 2;
      ctx.beginPath();
      ctx.roundRect(x + 2, y + 2, tile - 4, tile - 4, tile * 0.16);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (puzzle.phase === 'title' && !this.reducedMotion.matches) {
      const sweep = ((this.clock / 3.8) % 1) * width * 2 - width * 0.6;
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = gradient(ctx, sweep - width * 0.22, 0, sweep + width * 0.22, width * 0.3,
        [[0, '#b8edff00'], [0.5, '#b8edff30'], [1, '#b8edff00']]);
      ctx.fillRect(0, 0, width, width);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();

    if (showingGoal) return;
    this.particles.forEach(({ x, y, size: fleck, color, age, life }) => {
      ctx.globalAlpha = 1 - age / life;
      box(ctx, x * width, y * width, fleck, fleck, 1.3, color);
    });
    this.popups.forEach(({ x, y, text, age, life }) => {
      ctx.globalAlpha = Math.min(1, (1 - age / life) * 2);
      ctx.font = '800 23px system-ui';
      ctx.textAlign = 'center';
      const popupY = width * clamp(y - (this.reducedMotion.matches ? 0 : age * 0.22), 0.12, 0.86);
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#122644';
      ctx.strokeText(text, width * x, popupY);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(text, width * x, popupY);
    });
    ctx.globalAlpha = 1;
  }
}
