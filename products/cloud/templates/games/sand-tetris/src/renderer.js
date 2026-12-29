import { BOARD, RACK, SLOT_WIDTH, WIDTH, HEIGHT, COLS, ROWS, CELL, TILE, STONE, PALETTE, SHAPES, CLEAR_TIME, DANGER_ROWS } from './config.js';

const TAU = Math.PI * 2;
const stone = { light: '#91779d', face: '#604b71', deep: '#473851', shadow: '#31253f' };
const speck = (n) => ((Math.imul(n + 51, 1597334677) ^ Math.imul(n + 13, 3812015801)) >>> 0) / 4294967296;
const rgb = (hex) => hex.slice(1).match(/../g).map((ch) => parseInt(ch, 16));
const sandColors = [null, ...PALETTE.map((p) => [p.deep, p.face, p.light, p.shadow].map(rgb))];
const rockColors = [stone.deep, stone.face, stone.light, stone.shadow].map(rgb);

function rounded(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function glow(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, '#00000000');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function tile(ctx, x, y, size, palette) {
  const inset = Math.max(1, size * .055);
  const w = size - inset * 2;
  const radius = size * .18;
  x += inset;
  y += inset;
  rounded(ctx, x, y + size * .085, w, w, radius);
  ctx.fillStyle = palette.shadow;
  ctx.fill();
  const face = ctx.createLinearGradient(x, y, x + w * .35, y + w);
  face.addColorStop(0, palette.light);
  face.addColorStop(.25, palette.face);
  face.addColorStop(1, palette.deep);
  rounded(ctx, x, y, w, w, radius);
  ctx.fillStyle = face;
  ctx.fill();
  rounded(ctx, x + w * .13, y + w * .1, w * .68, w * .11, w * .05);
  ctx.fillStyle = '#ffffff80';
  ctx.fill();
  for (let i = 0; i < 7; i++) {
    ctx.fillStyle = i % 2 ? '#290c302e' : '#ffffff45';
    const dx = (.19 + speck(i + 3) * .65) * w;
    const dy = (.31 + speck(i + 81) * .51) * w;
    ctx.fillRect(x + dx, y + dy, Math.max(1, size * .042), Math.max(1, size * .042));
  }
}

function block(ctx, piece, x, y, size) {
  const palette = PALETTE[piece.color - 1];
  for (const [dx, dy] of piece.tiles) tile(ctx, x + dx * size, y + dy * size, size, palette);
}

export class SandRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = document.createElement('canvas');
    this.background.width = WIDTH;
    this.background.height = Math.ceil(HEIGHT);
    this.image = new Image();
    this.image.onload = () => this.paintBackdrop();
    this.image.src = './assets/bg.jpg';
    this.paintBackdrop();

    this.sandCanvas = document.createElement('canvas');
    this.sandCanvas.width = COLS * 2;
    this.sandCanvas.height = ROWS * 2;
    this.sandCtx = this.sandCanvas.getContext('2d');
    this.sandImage = this.sandCtx.createImageData(COLS * 2, ROWS * 2);
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.time = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  }

  paintBackdrop() {
    const ctx = this.background.getContext('2d');
    const base = ctx.createLinearGradient(0, 0, WIDTH * .63, HEIGHT);
    base.addColorStop(0, '#2d1c43');
    base.addColorStop(.56, '#422755');
    base.addColorStop(1, '#181025');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, WIDTH, HEIGHT + 1);
    if (this.image.naturalWidth) {
      const scale = Math.max(WIDTH / this.image.width, HEIGHT / this.image.height);
      const w = this.image.width * scale;
      const h = this.image.height * scale;
      ctx.globalAlpha = .57;
      ctx.globalCompositeOperation = 'soft-light';
      ctx.drawImage(this.image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }
    glow(ctx, 18, 130, 306, '#9e4eab4a');
    glow(ctx, 345, 404, 252, '#45729d55');
    glow(ctx, 204, 443, 190, '#d8768554');
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = i % 2 ? '#ffddfc0d' : '#0a00191b';
      ctx.fillRect(speck(i * 2) * WIDTH, speck(i * 2 + 1) * HEIGHT, 1, 1);
    }
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const density = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(width * density));
    this.canvas.height = Math.max(1, Math.round(height * density));
    this.ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
  }

  reset() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
  }

  render(game, aim, dt) {
    const ctx = this.ctx;
    this.time += this.reducedMotion.matches ? 0 : dt;
    ctx.drawImage(this.background, 0, 0, WIDTH, HEIGHT);
    if (game.phase === 'title') {
      this.drawTitle(ctx);
      return;
    }

    if (game.phase !== 'paused') {
      this.shake = Math.max(0, this.shake - dt * 26);
      for (const p of this.particles) {
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 270 * dt;
      }
      for (const p of this.popups) p.life -= dt;
      this.particles = this.particles.filter((p) => p.life > 0);
      this.popups = this.popups.filter((p) => p.life > 0);
    }

    ctx.save();
    if (this.shake && !this.reducedMotion.matches) {
      ctx.translate(Math.sin(this.time * 107) * this.shake, Math.cos(this.time * 143) * this.shake * .47);
    }
    this.drawBoard(ctx, game, aim);
    this.drawEffects(ctx);
    ctx.restore();
    this.drawTray(ctx, game, aim);
  }

  drawTitle(ctx) {
    const time = this.time;
    const floor = 471;
    glow(ctx, 196, 356, 176, '#e58fbd46');
    glow(ctx, 135, 413, 140, '#ffad7c34');
    ctx.save();
    ctx.translate(195, 358);
    ctx.rotate(-.23);
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.ellipse(0, 7, 96 + i * 17, 32 + i * 15, 0, 0, TAU);
      ctx.strokeStyle = i % 2 ? '#cdb0ff29' : '#ffcfb53f';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();

    for (let ridge = 0; ridge < 3; ridge++) {
      const y = floor - 17 + ridge * 10;
      const dune = (x) => y - Math.sin(x / 60 + ridge * 1.25) * 10 - Math.sin(x / 27 + ridge) * 3;
      ctx.beginPath();
      ctx.moveTo(0, dune(0));
      for (let x = 1; x <= WIDTH; x += 3) ctx.lineTo(x, dune(x));
      ctx.lineTo(WIDTH, 522);
      ctx.lineTo(0, 522);
      ctx.closePath();
      const shade = ctx.createLinearGradient(0, y - 13, 0, 522);
      shade.addColorStop(0, ['#a3558a', '#b76b8c', '#84588a'][ridge]);
      shade.addColorStop(1, '#21142f00');
      ctx.fillStyle = shade;
      ctx.fill();
      for (let i = 0; i < 120; i++) {
        const x = speck(i + ridge * 132) * WIDTH;
        ctx.fillStyle = i % 2 ? '#ffd4bd70' : '#f6a9e140';
        ctx.fillRect(x, dune(x) + speck(i + 87) * 13, .7 + speck(i) * 1.6, 1);
      }
    }

    const gems = [
      { tiles: SHAPES.perch, color: 3, x: 99, y: 386, size: 21, angle: -.39 },
      { tiles: SHAPES.step, color: 2, x: 278, y: 377, size: 24, angle: .41 },
      { tiles: SHAPES.crown, color: 1, x: 190, y: 331, size: 41, angle: -.16 },
    ];
    gems.forEach((gem, i) => {
      ctx.save();
      ctx.translate(gem.x, gem.y + Math.sin(time * 1.35 + i * 1.8) * 5);
      ctx.rotate(gem.angle + Math.sin(time * .95 + i) * .055);
      ctx.shadowColor = PALETTE[gem.color - 1].shadow;
      ctx.shadowBlur = 19;
      ctx.shadowOffsetY = 9;
      block(ctx, gem, -1.5 * gem.size, -gem.size, gem.size);
      ctx.restore();
    });

    for (let i = 0; i < 114; i++) {
      const drift = (speck(i * 7) + time * (.095 + speck(i) * .05)) % 1;
      const x = 195 + (speck(i * 4 + 9) - .5) * (55 + drift * 330);
      const y = 342 + drift * 118 + speck(i + 9) * 14;
      const radius = .7 + speck(i * 9) * 2.4;
      ctx.globalAlpha = Math.sin(drift * Math.PI) * .9;
      ctx.fillStyle = PALETTE[i % 3].light;
      ctx.fillRect(x, y, radius, radius);
    }
    ctx.globalAlpha = 1;
    for (const [x, y, r] of [[65, 302, 6], [310, 295, 8], [326, 414, 4], [130, 414, 4], [242, 275, 4]]) {
      ctx.strokeStyle = '#ffdabfd1';
      ctx.beginPath();
      ctx.moveTo(x - r * .6, y);
      ctx.lineTo(x + r * .6, y);
      ctx.moveTo(x, y - r);
      ctx.lineTo(x, y + r);
      ctx.stroke();
    }
  }

  drawBoard(ctx, game, aim) {
    const { x, y, w, h } = BOARD;
    rounded(ctx, x - 7, y - 7, w + 14, h + 14, 16);
    const bezel = ctx.createLinearGradient(x, y, x + w, y + h);
    bezel.addColorStop(0, '#a271ac');
    bezel.addColorStop(.42, '#39264d');
    bezel.addColorStop(.72, '#714f85');
    bezel.addColorStop(1, '#a17ba5');
    ctx.fillStyle = bezel;
    ctx.shadowColor = '#0e0719b0';
    ctx.shadowBlur = 17;
    ctx.shadowOffsetY = 8;
    ctx.fill();
    ctx.shadowColor = '#00000000';
    rounded(ctx, x, y, w, h, 10);
    ctx.fillStyle = '#160f27';
    ctx.fill();
    ctx.save();
    ctx.clip();
    glow(ctx, x + w * .79, y + h * .83, w * .8, '#59365d62');
    for (let ix = 1; ix < COLS; ix++) {
      for (let iy = 1; iy < ROWS; iy++) {
        if (ix % 3 === 0 && iy % 3 === 0) {
          ctx.fillStyle = '#ead0ff18';
          ctx.fillRect(x + ix * CELL, y + iy * CELL, 1.4, 1.4);
        }
      }
    }
    ctx.fillStyle = '#f884ad12';
    ctx.fillRect(x, y, w, CELL * DANGER_ROWS);
    ctx.strokeStyle = '#ff9eb647';
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.moveTo(x, y + DANGER_ROWS * CELL);
    ctx.lineTo(x + w, y + DANGER_ROWS * CELL);
    ctx.stroke();
    ctx.setLineDash([]);
    this.drawSand(ctx, game.board);

    if (aim?.onBoard && game.canDrop) {
      const piece = game.tray[aim.slot];
      const target = game.position(piece, aim.center);
      const px = x + target.x * CELL;
      if (target.y >= 0) {
        const py = y + target.y * CELL;
        const column = ctx.createLinearGradient(0, y, 0, py + piece.h * CELL);
        column.addColorStop(0, '#ffe4bb07');
        column.addColorStop(1, '#ffe4bb39');
        ctx.fillStyle = column;
        ctx.fillRect(px, y, piece.w * CELL, py - y + piece.h * CELL);
        ctx.globalAlpha = .6;
        block(ctx, piece, px, py, CELL * TILE);
        ctx.globalAlpha = 1;
      }
      ctx.globalAlpha = target.y < 0 ? .25 : .85;
      block(ctx, piece, px, y + 4, CELL * TILE);
      ctx.globalAlpha = 1;
    }

    if (game.falling) {
      const { piece, x: fx, y: fy } = game.falling;
      ctx.shadowColor = PALETTE[piece.color - 1].deep;
      ctx.shadowBlur = 13;
      block(ctx, piece, x + fx * CELL, y + fy * CELL, CELL * TILE);
      ctx.shadowColor = '#00000000';
    }

    if (game.clear) {
      const pulse = Math.sin(Math.PI * game.clear.time / CLEAR_TIME);
      for (const bridge of game.clear.bridges) {
        ctx.globalAlpha = .27 + pulse * .56;
        ctx.fillStyle = PALETTE[bridge.color - 1].light;
        for (const i of bridge.grains) {
          ctx.fillRect(x + (i % COLS) * CELL, y + Math.floor(i / COLS) * CELL, CELL, CELL);
        }
      }
      ctx.globalAlpha = 1;
    }

    const rail = ctx.createLinearGradient(0, y, 0, y + h);
    rail.addColorStop(0, '#f0bdff00');
    rail.addColorStop(.5, game.clear ? '#fff5b9' : '#deafff60');
    rail.addColorStop(1, '#f0bdff29');
    ctx.fillStyle = rail;
    ctx.fillRect(x, y, 2, h);
    ctx.fillRect(x + w - 2, y, 2, h);
    ctx.restore();
  }

  drawSand(ctx, board) {
    const data = this.sandImage.data;
    const stride = COLS * 2 * 4;
    for (let i = 0; i < board.length; i++) {
      const value = board[i];
      const base = Math.floor(i / COLS) * 2 * stride + (i % COLS) * 8;
      const shades = value === STONE ? rockColors : sandColors[value];
      const exposed = i < COLS || !board[i - COLS];
      for (let j = 0; j < 4; j++) {
        const offset = base + (j > 1 ? stride : 0) + (j % 2) * 4;
        data[offset + 3] = value ? 255 : 0;
        if (!value) continue;
        const sample = speck(i * 4 + j);
        const rgb = shades[sample < (exposed ? .25 : .07) ? 2 : sample < .63 ? 1 : sample < .93 ? 0 : 3];
        data[offset] = rgb[0];
        data[offset + 1] = rgb[1];
        data[offset + 2] = rgb[2];
      }
    }
    this.sandCtx.putImageData(this.sandImage, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.sandCanvas, BOARD.x, BOARD.y, BOARD.w, BOARD.h);
    ctx.imageSmoothingEnabled = true;
  }

  drawTray(ctx, game, aim) {
    ctx.fillStyle = '#e1c0ef';
    ctx.font = '750 10px system-ui';
    ctx.letterSpacing = '2px';
    ctx.textAlign = 'left';
    ctx.fillText('BLOCK TRAY', RACK.x, RACK.y - 11);
    ctx.letterSpacing = '0px';
    for (let slot = 0; slot < 3; slot++) {
      const piece = game.tray[slot];
      const x = RACK.x + slot * (SLOT_WIDTH + 9);
      const active = aim?.slot === slot;
      rounded(ctx, x, RACK.y, SLOT_WIDTH, RACK.h, 12);
      const gradient = ctx.createLinearGradient(0, RACK.y, 0, RACK.y + RACK.h);
      gradient.addColorStop(0, active ? '#6c487f' : '#443052');
      gradient.addColorStop(1, '#261a37');
      ctx.fillStyle = gradient;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = active ? '#ffcbb1' : '#dba7ee42';
      ctx.stroke();
      const size = 17;
      ctx.globalAlpha = game.canDrop ? 1 : .65;
      block(ctx, piece, x + (SLOT_WIDTH - piece.w / TILE * size) / 2,
        RACK.y + 31 - piece.h / TILE * size / 2, size);
      ctx.globalAlpha = 1;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ead2f4';
      ctx.font = '650 10px system-ui';
      ctx.fillText(PALETTE[piece.color - 1].name, x + SLOT_WIDTH / 2, RACK.y + 66);
    }
  }

  animate(event) {
    if (event.type === 'impact') {
      this.shake = 2.2;
      const { piece, x, end } = event;
      const cx = BOARD.x + (x + piece.w / 2) * CELL;
      const cy = BOARD.y + (end + piece.h * .76) * CELL;
      this.burst(cx, cy, piece.color, 26, 95, piece.w * CELL * .7);
    }
    if (event.type === 'clear') {
      this.shake = 5 + Math.min(event.combo, 4);
      let y = 0;
      for (const { color, grains } of event.bridges) {
        const spacing = Math.max(1, Math.floor(grains.length / 36));
        for (let i = 0; i < grains.length; i += spacing) {
          const index = grains[i];
          const px = BOARD.x + (index % COLS + .5) * CELL;
          const py = BOARD.y + (Math.floor(index / COLS) + .5) * CELL;
          this.burst(px, py, color, 3, 122, 8);
          y = Math.max(y, py);
        }
      }
      this.popups.push({ y: Math.max(BOARD.y + 85, y - 44), life: 1.32, ...event });
    }
  }

  burst(x, y, color, count, force, spread) {
    if (this.reducedMotion.matches) return;
    for (let i = 0; i < count; i++) {
      const t = Math.random();
      if (this.particles.length >= 390) return;
      this.particles.push({
        x: x + (Math.random() - .5) * spread,
        y: y + Math.random() * 5,
        vx: (Math.random() - .5) * 2 * force,
        vy: -force * (.33 + t),
        life: .24 + t * .52,
        size: 1.2 + t * 3.3,
        color: PALETTE[color - 1][i % 3 ? 'face' : 'light'],
      });
    }
  }

  drawEffects(ctx) {
    for (const p of this.particles) {
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    }
    for (const p of this.popups) {
      const rise = this.reducedMotion.matches ? 0 : (1.32 - p.life) * 29;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.textAlign = 'center';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#2b123d';
      ctx.fillStyle = '#ffecbc';
      ctx.font = '900 30px system-ui';
      ctx.strokeText('+' + p.points, WIDTH / 2, p.y - rise);
      ctx.fillText('+' + p.points, WIDTH / 2, p.y - rise);
      ctx.font = '800 12px system-ui';
      ctx.fillStyle = '#ffb9ed';
      const label = p.combo > 1 ? 'CASCADE ×' + p.combo : p.bridges.length > 1 ? 'MULTI-BRIDGE' : 'BRIDGE CLEAR';
      ctx.strokeText(label, WIDTH / 2, p.y - rise + 20);
      ctx.fillText(label, WIDTH / 2, p.y - rise + 20);
    }
    ctx.globalAlpha = 1;
  }
}
