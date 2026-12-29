import { BACKGROUND, FACES, PALETTE, TIMING } from './config.js';

const TAU = Math.PI * 2;
const wrap = (n, size) => ((n % size) + size) % size;

function rectangle(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function gradient(ctx, x, y, x2, y2, stops) {
  const shade = ctx.createLinearGradient(x, y, x2, y2);
  stops.forEach(([offset, color]) => shade.addColorStop(offset, color));
  return shade;
}

function circle(ctx, x, y, radius, fill, stroke) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function text(ctx, content, x, y, font, color) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.fillText(content, x, y);
}

function markPositions(count) {
  if (count === 1) return [[0, 0]];
  if (count === 5) return [[-.17, -.23], [.17, -.23], [0, 0], [-.17, .23], [.17, .23]];
  const positions = Array.from({ length: Math.floor(count / 2) }, (_, index) => {
    const y = (index - (Math.floor(count / 2) - 1) / 2) * 0.23;
    return [[-0.16, y], [0.16, y]];
  }).flat();
  if (count % 2) {
    if (count === 3) return [[-0.16, -0.23], [0, 0], [0.16, 0.23]];
    positions.push([0, 0]);
  }
  return positions;
}

function drawFace(ctx, face, w, h) {
  const [kind, value] = FACES[face];
  if (kind === 'honor') {
    text(ctx, value, w / 2, h * 0.5, `750 ${w * .62}px system-ui`, value === '中' ? PALETTE.red : value === '發' ? PALETTE.green : PALETTE.blue);
    return;
  }
  if (kind === 'script') {
    text(ctx, value, w / 2, h * .35, `750 ${w * .38}px system-ui`, '#28231f');
    text(ctx, '萬', w / 2, h * .67, `750 ${w * .36}px system-ui`, PALETTE.red);
    return;
  }
  for (const [dx, dy] of markPositions(value)) {
    const x = w * (.5 + dx);
    const y = h * (.5 + dy);
    const ink = dy === 0 && dx === 0 ? PALETTE.red : dx < 0 && kind === 'coin' ? PALETTE.blue : PALETTE.green;
    if (kind === 'coin') {
      const radius = w * (value === 1 ? .29 : .106);
      circle(ctx, x, y, radius, ink);
      circle(ctx, x, y, radius * .74, null, '#f9e5b9');
      circle(ctx, x, y, radius * .28, '#f9e5b9');
      if (value === 1) {
        for (let p = 0; p < 8; p++) {
          const angle = p * TAU / 8;
          circle(ctx, x + Math.cos(angle) * radius * .51, y + Math.sin(angle) * radius * .51, radius * .09, '#f9e5b9');
        }
      }
    } else {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(dx * -.7);
      rectangle(ctx, -w * .055, -h * .085, w * .11, h * .17, w * .055, ink);
      rectangle(ctx, -w * .075, -h * .021, w * .15, h * .042, h * .014, ink);
      rectangle(ctx, -w * .026, -h * .067, w * .026, h * .054, w * .012, '#f5eca296');
      ctx.restore();
    }
  }
}

export class TableRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.back = document.createElement('canvas');
    this.sprites = new Map();
    this.particles = [];
    this.popups = [];
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.image = new Image();
    this.image.onload = () => this.paintBackground();
    this.image.src = BACKGROUND;
    this.time = this.shake = this.shuffling = 0;
  }

  resize(width, height, shell) {
    this.width = width;
    this.height = height;
    this.shell = shell;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = this.back.width = Math.max(1, Math.round(width * this.dpr));
    this.canvas.height = this.back.height = Math.max(1, Math.round(height * this.dpr));
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.sprites.clear();
    this.paintBackground();
  }

  paintBackground() {
    if (!this.width) return;
    const { width: w, height: h, shell } = this;
    const ctx = this.back.getContext('2d');
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, 0, w, h, [[0, '#496756'], [.65, '#627452'], [1, '#1d362b']]);
    ctx.fillRect(0, 0, w, h);
    if (this.image.naturalWidth) {
      const scale = Math.max(w / this.image.width, h / this.image.height);
      const iw = this.image.width * scale;
      const ih = this.image.height * scale;
      ctx.drawImage(this.image, (w - iw) / 2, (h - ih) * .89, iw, ih);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, h, [[0, '#122a25b3'], [.54, '#172e2880'], [1, '#112b26dc']]);
    ctx.fillRect(0, 0, w, h);
    const margin = w === shell.width ? 7 : 0;
    const x = shell.left + margin;
    const y = 7;
    const panelWidth = shell.width - margin * 2;
    const panelHeight = Math.max(20, h - 14);
    ctx.save();
    ctx.shadowColor = '#061b16aa';
    ctx.shadowBlur = 38;
    const jade = gradient(ctx, x, 0, x + panelWidth, h, [[0, '#154439eb'], [.45, '#10392feb'], [1, '#081f1bd7']]);
    rectangle(ctx, x, y, panelWidth, panelHeight, 19, jade, '#e6cb8a65');
    ctx.restore();
    rectangle(ctx, x + 5, y + 5, panelWidth - 10, panelHeight - 10, 15, null, '#d8b97030');
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x + 6, y + 6, panelWidth - 12, panelHeight - 12, 14);
    ctx.clip();
    ctx.lineWidth = 1;
    for (let line = -h; line < panelWidth; line += 10) {
      ctx.strokeStyle = line % 20 === 0 ? '#e5f0b507' : '#00000009';
      ctx.beginPath();
      ctx.moveTo(x + line, 0);
      ctx.lineTo(x + line + h, h);
      ctx.stroke();
    }
    ctx.restore();
    for (const xMark of [x + 9, x + panelWidth - 9]) {
      for (const yMark of [y + 12, y + panelHeight - 12]) circle(ctx, xMark, yMark, 1.6, '#e9bc75a0');
    }
  }

  setBoard(rect, game) {
    const rows = game.board.length;
    const cols = game.board[0].length;
    const w = Math.max(1, Math.min((rect.width - 31) / cols, (rect.height - 29) / (rows * 1.13), 73));
    const h = w * 1.13;
    this.grid = { x: rect.left + (rect.width - w * cols) / 2, y: rect.top + (rect.height - h * rows) / 2, w, h, rows, cols };
  }

  hit(x, y) {
    if (!this.grid) return null;
    const grid = this.grid;
    const r = Math.floor((y - grid.y) / grid.h);
    const c = Math.floor((x - grid.x) / grid.w);
    return r >= 0 && r < grid.rows && c >= 0 && c < grid.cols ? [r, c] : null;
  }

  tile(ctx, face, x, y, w, h) {
    const id = `${face}/${w.toFixed(2)}/${h.toFixed(2)}`;
    let sprite = this.sprites.get(id);
    if (!sprite) {
      sprite = document.createElement('canvas');
      sprite.width = Math.ceil((w + 12) * this.dpr);
      sprite.height = Math.ceil((h + 12) * this.dpr);
      const tile = sprite.getContext('2d');
      tile.setTransform(this.dpr, 0, 0, this.dpr, 6 * this.dpr, 5 * this.dpr);
      const radius = Math.min(10, w * .15);
      tile.shadowColor = '#021510b0';
      tile.shadowBlur = 7;
      tile.shadowOffsetY = 3;
      rectangle(tile, 0, 2, w, h - 2, radius, '#162c24');
      tile.shadowColor = 'transparent';
      const edge = gradient(tile, 0, h * .68, 0, h, [[0, '#729772'], [.65, '#3f755b'], [1, '#1c4c3f']]);
      rectangle(tile, 0, 2, w, h - 2, radius, edge, '#244c3d');
      const depth = Math.max(4, h * .13);
      const surface = gradient(tile, 0, 0, w * .65, h - depth, [[0, '#fff8e3'], [.46, '#f1e5c5'], [1, '#d9c59f']]);
      rectangle(tile, .6, .6, w - 1.2, h - depth, radius, surface, '#fff6da');
      if (w > 18) rectangle(tile, 3.4, 3.4, w - 6.8, h - depth - 5.4, Math.max(2, radius - 2), null, '#a990614b');
      drawFace(tile, face, w, h - depth);
      this.sprites.set(id, sprite);
    }
    ctx.drawImage(sprite, x - 6, y - 5, sprite.width / this.dpr, sprite.height / this.dpr);
  }

  hero(rect) {
    const ctx = this.ctx;
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height * .52;
    const size = Math.max(13, Math.min(rect.width * .26, rect.height * .365, 105));
    const sway = this.reduced.matches ? 0 : Math.sin(this.time * 1.6) * size * .036;
    const aura = ctx.createRadialGradient(x, y, 5, x, y, size * 1.74);
    aura.addColorStop(0, '#eacf8148');
    aura.addColorStop(1, '#eacf8100');
    circle(ctx, x, y, size * 1.74, aura);
    circle(ctx, x, y, size * 1.36, null, '#ffd99151');
    circle(ctx, x, y, size * 1.23, '#13362e25', '#ffd9912f');
    for (let i = 0; i < 16; i++) {
      const angle = i * TAU / 16;
      circle(ctx, x + Math.cos(angle) * size * 1.36, y + Math.sin(angle) * size * 1.36, i % 4 === 0 ? 2.3 : 1, '#f6d88db0');
    }
    for (const [face, offset, angle, scale] of [['B', -.61, -.23, .83], ['A', .61, .23, .83], ['C', 0, -.04, 1]]) {
      const w = size * scale;
      const h = w * 1.25;
      ctx.save();
      ctx.translate(x + offset * size, y + (offset ? .1 * size : sway - .08 * size));
      ctx.rotate(angle);
      this.tile(ctx, face, -w / 2, -h / 2, w, h);
      ctx.restore();
    }
    const clock = this.reduced.matches ? 0 : this.time;
    for (let i = 0; i < 12; i++) {
      const angle = i * 2.4 + clock * (i % 2 ? .12 : -.10);
      const radius = size * (1.54 + (i % 4) * .12);
      const px = x + Math.cos(angle) * radius;
      const py = y + Math.sin(angle) * radius * .62;
      ctx.save();
      ctx.globalAlpha = .28 + .55 * Math.pow(Math.sin(i + clock * 1.1), 2);
      circle(ctx, px, py, i % 3 ? 1 : 2.1, '#ffe5a6');
      ctx.restore();
    }
  }

  board(game, drag, cursor) {
    const ctx = this.ctx;
    const { x, y, w, h, cols, rows } = this.grid;
    const spanX = w * cols;
    const spanY = h * rows;
    ctx.save();
    if (this.shake && !this.reduced.matches) ctx.translate(Math.sin(this.time * 107) * this.shake * 15, 0);
    const frame = gradient(ctx, x, y - 14, x + spanX, y + spanY, [[0, '#a17945'], [.3, '#493921'], [.7, '#573e27'], [1, '#ad7b44']]);
    rectangle(ctx, x - 14, y - 14, spanX + 28, spanY + 28, 16, frame, '#f5cb886b');
    rectangle(ctx, x - 10, y - 10, spanX + 20, spanY + 20, 12, '#132e28', '#271d12');
    const felt = gradient(ctx, x, y, x + spanX, y + spanY, [[0, '#27634f'], [.48, '#164a3b'], [1, '#10332c']]);
    rectangle(ctx, x - 4, y - 4, spanX + 8, spanY + 8, 6, felt);
    const hintedLine = game.hint?.kind === 'slide' && game.hint;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const guided = hintedLine && (hintedLine.axis === 'r' ? hintedLine.line === r : hintedLine.line === c);
        rectangle(ctx, x + c * w + 2, y + r * h + 2, w - 4, h - 4, Math.min(7, w / 5), guided ? '#edbd6b52' : '#082a2455', '#dae29d19');
      }
    }
    const motion = drag?.axis ? drag : this.motion;
    const offset = motion ? motion.offset : 0;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, spanX, spanY);
    ctx.clip();
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tile = game.board[r][c];
        if (!tile) continue;
        const active = motion && (motion.axis === 'r' ? motion.line === r : motion.line === c);
        let tx = x + c * w;
        let ty = y + r * h;
        if (active && motion.axis === 'r') tx = x + wrap(c * w + offset, spanX);
        if (active && motion.axis === 'c') ty = y + wrap(r * h + offset, spanY);
        const selected = game.selected?.[0] === r && game.selected?.[1] === c;
        const hinted = game.hint?.cells?.some(([row, col]) => row === r && col === c);
        this.drawBoardTile(ctx, tile, tx, ty, w, h, selected, hinted);
        if (tx + w > x + spanX + .01) this.drawBoardTile(ctx, tile, tx - spanX, ty, w, h, selected, hinted);
        if (ty + h > y + spanY + .01) this.drawBoardTile(ctx, tile, tx, ty - spanY, w, h, selected, hinted);
      }
    }
    if (cursor) rectangle(ctx, x + cursor[1] * w + 2, y + cursor[0] * h + 2, w - 4, h - 4, 6, null, '#fff4ba');
    ctx.restore();
    if (hintedLine) {
      const { axis, line, steps } = hintedLine;
      const symbol = axis === 'r' ? (steps > 0 ? '→' : '←') : (steps > 0 ? '↓' : '↑');
      const px = axis === 'r' ? x + spanX - 11 : x + (line + .5) * w;
      const py = axis === 'r' ? y + (line + .5) * h : y + 11;
      circle(ctx, px, py, 10, '#163729', '#ffdd94');
      text(ctx, symbol, px, py, 'bold 14px system-ui', '#fff2bc');
    }
    ctx.restore();
  }

  drawBoardTile(ctx, face, x, y, w, h, selected, hinted) {
    const lift = selected ? Math.min(4, h * .09) : 0;
    ctx.save();
    if (this.shuffling && !this.reduced.matches) {
      const scale = 1 - this.shuffling * .65;
      ctx.translate(x + w / 2, y + h / 2);
      ctx.scale(scale, scale);
      ctx.translate(-x - w / 2, -y - h / 2);
    }
    if (selected || hinted) {
      ctx.shadowColor = '#f9c668';
      ctx.shadowBlur = hinted && !this.reduced.matches ? 8 + 5 * Math.sin(this.time * 7) : 8;
      rectangle(ctx, x + 1, y + 2 - lift, w - 2, h - 4, 8, hinted ? '#e9b751' : '#ffe5a0');
      ctx.shadowColor = 'transparent';
    }
    this.tile(ctx, face, x + 3, y + 3 - lift, w - 6, h - 6);
    ctx.restore();
  }

  event(event, drag) {
    if (event.type === 'load') {
      this.motion = null;
      this.shake = this.shuffling = 0;
      this.particles.length = this.popups.length = 0;
    }
    if (event.type === 'slide' && this.grid && !this.reduced.matches) {
      const size = event.axis === 'r' ? this.grid.w : this.grid.h;
      this.motion = { ...event, left: TIMING.slide, start: (drag?.offset ?? 0) - event.steps * size };
    }
    if (event.type === 'shuffle') {
      this.shuffling = .28;
      this.motion = null;
    }
    if (event.type !== 'pair' || !this.grid) return;
    const { x, y, w, h } = this.grid;
    let px = 0;
    let py = 0;
    for (const [r, c] of event.cells) {
      const cx = x + (c + .5) * w;
      const cy = y + (r + .5) * h;
      px += cx / 2;
      py += cy / 2;
      if (this.reduced.matches) continue;
      for (let i = 0; i < 15; i++) {
        const angle = Math.random() * TAU;
        const speed = 32 + Math.random() * 126;
        this.particles.push({ x: cx, y: cy, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 25,
          life: .35 + Math.random() * .35, size: 1 + Math.random() * 3, color: [PALETTE.ivory, PALETTE.brass, '#66d2a0'][i % 3] });
      }
    }
    this.shake = .22;
    this.popups.push({ x: px, y: py, life: .86, points: event.points, combo: event.combo });
  }

  effects(dt) {
    const ctx = this.ctx;
    this.shake = Math.max(0, this.shake - dt);
    this.shuffling = Math.max(0, this.shuffling - dt);
    for (const part of this.particles) {
      part.life -= dt;
      if (part.life <= 0) continue;
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.vy += 165 * dt;
      ctx.globalAlpha = Math.min(1, part.life * 3);
      ctx.save();
      ctx.translate(part.x, part.y);
      ctx.rotate(part.life * 13);
      ctx.fillStyle = part.color;
      ctx.fillRect(-part.size / 2, -part.size / 2, part.size, part.size);
      ctx.restore();
    }
    for (const popup of this.popups) {
      popup.life -= dt;
      if (popup.life <= 0) continue;
      const rise = this.reduced.matches ? 12 : 15 + (.86 - popup.life) * 42;
      ctx.globalAlpha = Math.min(1, popup.life * 4);
      ctx.shadowColor = '#14140e';
      ctx.shadowBlur = 5;
      text(ctx, `+${popup.points}`, popup.x, popup.y - rise, 'bold 24px system-ui', '#ffe5a2');
      if (popup.combo > 1) text(ctx, `${popup.combo}× COMBO`, popup.x, popup.y - rise - 20, 'bold 10px system-ui', '#ffde83');
      ctx.shadowColor = 'transparent';
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter(part => part.life > 0);
    this.popups = this.popups.filter(popup => popup.life > 0);
  }

  draw(dt, game, hero, drag, cursor) {
    this.time += dt;
    if (this.motion) {
      this.motion.left -= dt;
      this.motion.offset = this.motion.start * Math.pow(Math.max(0, this.motion.left) / TIMING.slide, 3);
      if (this.motion.left <= 0) this.motion = null;
    }
    this.ctx.drawImage(this.back, 0, 0, this.width, this.height);
    if (game.phase === 'title') this.hero(hero);
    else if (this.grid) this.board(game, drag, cursor);
    this.effects(dt);
  }
}
