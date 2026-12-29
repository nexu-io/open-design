import { DIRECTIONS, PALETTE, SETTINGS } from './config.js';

const TAU = Math.PI * 2;
const QUARTER = Math.PI / 2;

function fitCanvas(canvas, ctx) {
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(rect.width * ratio));
  canvas.height = Math.max(1, Math.round(rect.height * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { width: rect.width, height: rect.height };
}

function roundBox(ctx, x, y, width, height, radius, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fill();
}

function circle(ctx, x, y, radius, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
}

function metal(ctx, x0, y0, x1, y1, shades) {
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  shades.forEach((color, i) => gradient.addColorStop(i / (shades.length - 1), color));
  return gradient;
}

export class PipeRenderer {
  constructor(canvas, backdrop) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = backdrop;
    this.bgCtx = backdrop.getContext('2d');
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.image = new Image();
    this.image.addEventListener('load', () => this.drawBackdrop());
    this.image.src = new URL('../assets/bg.jpg', import.meta.url).href;
    this.resize();
  }

  resize() {
    this.viewport = fitCanvas(this.canvas, this.ctx);
    this.drawBackdrop();
  }

  drawBackdrop() {
    const ctx = this.bgCtx;
    const { width, height } = fitCanvas(this.backdrop, ctx);
    ctx.fillStyle = metal(ctx, 0, 0, width * 0.65, height, PALETTE.background);
    ctx.fillRect(0, 0, width, height);
    if (this.image.naturalWidth) {
      const scale = Math.max(width / this.image.naturalWidth, height / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      ctx.globalAlpha = 0.54;
      ctx.drawImage(this.image, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#92c8af30';
      ctx.fillRect(0, 0, width, height);
    }

    ctx.lineWidth = 1;
    ctx.strokeStyle = '#50796e20';
    ctx.beginPath();
    for (let x = width % 24 / 2; x < width; x += 24) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = height % 24 / 2; y < height; y += 24) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    const light = ctx.createRadialGradient(width * 0.24, height * 0.18, 12, width * 0.24, height * 0.18, Math.max(width, height) * 0.8);
    light.addColorStop(0, '#f3fff0aa');
    light.addColorStop(1, '#e4ffe800');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, width, height);
  }

  reset(board) {
    this.board = board;
    this.turns = board.tiles.map(tile => tile.turns);
    this.wet = board.tiles.map(() => 0);
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.leakTimer = 0;
    this.age = 0;
  }

  layout(board, preview) {
    const { width, height } = this.viewport;
    const previewHeight = height * 0.57;
    const area = preview ? previewHeight : height;
    const unit = Math.max(1, Math.floor(Math.min((width - 26) / board.width, (area - 18) / board.height)));
    return { unit, x: (width - board.width * unit) / 2, y: (area - board.height * unit) / 2 };
  }

  hit(x, y) {
    const grid = this.grid;
    if (!grid || !this.board) return -1;
    const col = Math.floor((x - grid.x) / grid.unit);
    const row = Math.floor((y - grid.y) / grid.unit);
    return col >= 0 && col < this.board.width && row >= 0 && row < this.board.height ? row * this.board.width + col : -1;
  }

  burst(x, y, count, color, direction = null) {
    for (let i = 0; i < count; i++) {
      const angle = direction === null ? Math.random() * TAU : direction + (Math.random() - 0.5) * 1.45;
      const speed = 0.6 + Math.random() * 2.25;
      const life = 0.25 + Math.random() * 0.45;
      this.particles.push({
        x, y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed,
        life, duration: life, size: 0.022 + Math.random() * 0.035, color,
      });
    }
    if (this.particles.length > 180) this.particles.splice(0, this.particles.length - 180);
  }

  turn(event) {
    const tile = this.board.tiles[event.index];
    if (!this.reduced.matches) this.burst(tile.x + 0.5, tile.y + 0.5, event.combo ? 12 : 5, event.combo ? PALETTE.mint : '#c9ded3');
    if (event.points) this.popups.push({
      x: tile.x + 0.5, y: tile.y + 0.42, life: 0.9,
      label: event.combo > 1 ? `+${event.points}  ×${event.combo}` : `+${event.points}`,
    });
    if (event.sealed && !this.reduced.matches) this.shake = 0.23;
  }

  clear() {
    if (this.reduced.matches) return;
    this.shake = 0.28;
    const outlet = this.board.tiles[this.board.outlet];
    this.burst(outlet.x + 0.5, outlet.y + 0.5, 36, PALETTE.mint);
    this.burst(outlet.x + 0.5, outlet.y + 0.5, 20, PALETTE.amber);
  }

  animate(game, dt) {
    const reduced = this.reduced.matches;
    this.age += dt;
    this.shake = Math.max(0, this.shake - dt);
    this.leakTimer -= dt;
    if (!reduced && this.leakTimer <= 0 && game.phase === 'playing') {
      this.leakTimer = 0.095;
      game.flow.leaks.slice(0, 8).forEach(({ index, direction }) => {
        if (this.wet[index] < 0.55) return;
        const { x, y } = this.board.tiles[index];
        const [dx, dy] = DIRECTIONS[direction];
        this.burst(x + 0.5 + dx * 0.5, y + 0.5 + dy * 0.5, 2, '#78fbd8', (direction - 1) * QUARTER);
      });
    }
    for (const item of this.particles) {
      item.x += item.dx * dt;
      item.y += item.dy * dt;
      item.dy += dt * 1.8;
      item.life -= dt;
    }
    this.particles = this.particles.filter(item => item.life > 0);
    for (const item of this.popups) {
      if (!reduced) item.y -= dt * 0.65;
      item.life -= dt;
    }
    this.popups = this.popups.filter(item => item.life > 0);
  }

  draw(game, dt, focus = -1) {
    if (game.board !== this.board) this.reset(game.board);
    const ctx = this.ctx;
    const { width, height } = this.viewport;
    const preview = game.phase === 'title';
    const reduced = this.reduced.matches;
    this.grid = this.layout(game.board, preview);
    const { x, y, unit } = this.grid;
    if (game.phase !== 'paused') this.animate(game, dt);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = metal(ctx, 0, 0, width, height, PALETTE.cabinet);
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    const shake = reduced ? 0 : this.shake * 14;
    ctx.translate(x + Math.sin(this.age * 89) * shake, y + Math.cos(this.age * 119) * shake * 0.4);
    const boardW = game.board.width * unit;
    const boardH = game.board.height * unit;
    roundBox(ctx, -5, -5, boardW + 10, boardH + 10, 11, '#0b1e22');
    roundBox(ctx, -3, -3, boardW + 6, boardH + 6, 9, '#375055');
    for (const [i, tile] of game.board.tiles.entries()) {
      const active = tile.base > 0;
      const fill = active ? PALETTE.slot[0] : PALETTE.slot[1];
      const left = tile.x * unit;
      const top = tile.y * unit;
      roundBox(ctx, left + 1, top + 1, unit - 2, unit - 2, 6, i === focus ? '#3c625b' : fill);
      if (!active) {
        circle(ctx, left + unit / 2, top + unit / 2, 1.35, '#3d5658');
        continue;
      }
      ctx.fillStyle = '#a7d5c21e';
      ctx.fillRect(left + 7, top + 4, unit - 14, 1);
    }

    for (const [index, tile] of game.board.tiles.entries()) {
      if (!tile.base) continue;
      const water = game.flow.distance.get(index);
      const target = water === undefined ? 0 : 1;
      if (game.phase !== 'paused') {
        const speed = water === undefined ? 14 : 12 / (1 + water * (game.flow.sealed ? 0.025 : 0.09));
        this.wet[index] += (target - this.wet[index]) * (reduced ? 1 : Math.min(1, speed * dt));
        this.turns[index] += (tile.turns - this.turns[index]) * (reduced ? 1 : Math.min(1, 21 * dt));
      }
      ctx.save();
      ctx.translate((tile.x + 0.5) * unit, (tile.y + 0.5) * unit);
      ctx.scale(unit, unit);
      this.drawPipe(tile, this.turns[index], this.wet[index], water ?? 0, game);
      ctx.restore();
    }

    for (const item of this.particles) {
      ctx.globalAlpha = item.life / item.duration;
      circle(ctx, item.x * unit, item.y * unit, item.size * unit, item.color);
    }
    ctx.textAlign = 'center';
    ctx.font = `800 ${Math.max(12, Math.min(20, unit * 0.28))}px system-ui`;
    for (const item of this.popups) {
      ctx.globalAlpha = Math.min(1, item.life * 3);
      ctx.lineWidth = 4;
      ctx.strokeStyle = PALETTE.shadow;
      ctx.fillStyle = '#eaffbd';
      ctx.strokeText(item.label, item.x * unit, item.y * unit);
      ctx.fillText(item.label, item.x * unit, item.y * unit);
    }
    ctx.restore();
  }

  drawPipe(tile, turns, wet, depth, game) {
    const ctx = this.ctx;
    ctx.save();
    ctx.rotate(turns * QUARTER);
    const arms = DIRECTIONS.filter((_, i) => tile.base & (1 << i));
    const pipe = new Path2D();
    const isElbow = arms.length === 2 && arms[0][0] !== -arms[1][0];
    if (isElbow) {
      const [[ax, ay], [bx, by]] = arms;
      pipe.moveTo(ax * 0.51, ay * 0.51);
      pipe.lineTo(ax * 0.22, ay * 0.22);
      pipe.quadraticCurveTo(0, 0, bx * 0.22, by * 0.22);
      pipe.lineTo(bx * 0.51, by * 0.51);
    } else {
      for (const [dx, dy] of arms) {
        pipe.moveTo(0, 0);
        pipe.lineTo(dx * 0.51, dy * 0.51);
      }
    }

    const stroke = (width, color) => {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke(pipe);
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.save();
    ctx.translate(0, 0.045);
    stroke(0.36, '#061519ae');
    ctx.restore();
    ctx.lineCap = 'butt';
    stroke(0.32, '#253f41');
    stroke(0.28, metal(ctx, -0.24, -0.22, 0.37, 0.37, PALETTE.dry));
    ctx.save();
    ctx.globalAlpha = wet;
    stroke(0.25, metal(ctx, -0.2, -0.18, 0.35, 0.36, PALETTE.wet));
    ctx.restore();

    ctx.save();
    ctx.translate(-0.035, -0.04);
    stroke(0.036, '#f1fff595');
    ctx.restore();
    if (wet > 0.08) {
      ctx.save();
      ctx.globalAlpha = wet * 0.85;
      ctx.lineCap = 'round';
      ctx.setLineDash([0.045, 0.21]);
      ctx.lineDashOffset = (this.reduced.matches ? 0 : this.age) * (game.flow.sealed ? 1.9 : 0.56) - depth * 0.17;
      stroke(0.034, '#eefff4');
      ctx.restore();
    }

    for (const [dx, dy] of arms) {
      ctx.save();
      ctx.translate(dx * 0.385, dy * 0.385);
      ctx.rotate(Math.atan2(dy, dx) + QUARTER);
      roundBox(ctx, -0.197, -0.059, 0.394, 0.118, 0.025, '#233c40');
      roundBox(ctx, -0.18, -0.047, 0.36, 0.087, 0.021, metal(ctx, -0.18, 0, 0.18, 0.03, wet > 0.55 ? PALETTE.wet : PALETTE.dry));
      roundBox(ctx, -0.153, -0.036, 0.3, 0.021, 0.009, '#ffffff68');
      ctx.restore();
    }
    ctx.restore();

    if (!tile.terminal) return;
    const source = tile.terminal === 'source';
    const palette = source || wet > 0.82 ? PALETTE.wet : PALETTE.brass;
    circle(ctx, 0, 0.036, 0.293, '#071519');
    circle(ctx, 0, 0, 0.282, metal(ctx, -0.22, -0.22, 0.23, 0.23, palette));
    circle(ctx, 0, 0, 0.199, '#0e2f30');
    circle(ctx, 0, 0, 0.161, source ? '#1f5146' : '#453e2c');
    for (let i = 0; i < 4; i++) {
      const a = (i + 0.5) * QUARTER;
      circle(ctx, Math.cos(a) * 0.239, Math.sin(a) * 0.239, 0.023, '#173e3f');
    }
    ctx.fillStyle = source ? PALETTE.mint : PALETTE.amber;
    ctx.beginPath();
    if (source) {
      ctx.moveTo(0, -0.101);
      ctx.bezierCurveTo(0.024, -0.054, 0.085, -0.007, 0.071, 0.048);
      ctx.bezierCurveTo(0.055, 0.106, -0.055, 0.106, -0.071, 0.048);
      ctx.bezierCurveTo(-0.085, -0.007, -0.024, -0.054, 0, -0.101);
      ctx.fill();
    } else {
      ctx.moveTo(-0.066, -0.075);
      ctx.lineTo(0.077, 0);
      ctx.lineTo(-0.066, 0.075);
      ctx.closePath();
      ctx.fill();
    }
    if (game.flow.sealed) {
      ctx.globalAlpha = Math.min(0.65, game.charge / SETTINGS.chargeSeconds);
      ctx.strokeStyle = '#d4ffb8';
      ctx.lineWidth = 0.027;
      ctx.beginPath();
      ctx.arc(0, 0, 0.279, 0, TAU);
      ctx.stroke();
    }
  }
}
