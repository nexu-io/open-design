import { PALETTE, SIZE } from './config.js';
import { column, row, indexAt } from './game.js';

const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const smooth = t => t * t * (3 - 2 * t);

function round(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function gradient(ctx, y, height, ...colors) {
  const fill = ctx.createLinearGradient(0, y, 0, y + height);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function polygon(ctx, points) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
}

function pathFill(ctx, path, color) {
  ctx.fillStyle = color;
  ctx.fill(new Path2D(path));
}

function sparkle(ctx, x, y, r) {
  polygon(ctx, [[x, y-r], [x+r*.25, y-r*.24], [x+r, y], [x+r*.25, y+r*.24],
    [x, y+r], [x-r*.25, y+r*.24], [x-r, y], [x-r*.25, y-r*.24]]);
  ctx.fill();
}

const SYMBOLS = [
  'M64 87 C55 77 35 68 36 53 C38 39 54 39 64 51 C74 39 91 39 92 53 C94 68 73 79 64 87Z',
  'M64 36 L87 51 L87 76 L64 91 L41 76 L41 51Z',
  'M64 36 L72 54 L92 56 L76 70 L80 89 L64 79 L47 89 L51 70 L36 56 L56 54Z',
  'M84 41 Q92 75 72 85 Q53 95 44 78 Q31 55 84 41Z',
  'M64 32 Q69 58 91 64 Q69 70 64 95 Q58 71 36 64 Q58 57 64 32Z',
  'M70 34 L46 66 H62 L57 94 L84 58 H68Z',
];

function rocketGlyph(ctx) {
  pathFill(ctx, 'M25 65 Q33 49 53 48 L64 48 Q89 47 102 63 Q89 79 64 78 L53 78 Q33 77 25 65Z', '#50184e');
  pathFill(ctx, 'M21 63 Q30 50 51 51 L51 75 Q30 75 21 63Z M107 63 Q98 50 77 51 L77 75 Q98 75 107 63Z', '#ffedb7');
  pathFill(ctx, 'M41 55 L49 40 L61 50 V76 L49 87 L41 72Z M87 55 L79 40 L67 50 V76 L79 87 L87 72Z', '#ff9c57');
  pathFill(ctx, 'M47 51 L58 50 V75 L47 74Z M81 51 L70 50 V75 L81 74Z', '#fff5dc');
  ctx.fillStyle = '#542260';
  round(ctx, 57, 53, 14, 20, 5); ctx.fill();
  ctx.fillStyle = '#f8c0ff'; round(ctx, 61, 55, 6, 15, 3); ctx.fill();
}

function bombGlyph(ctx) {
  ctx.fillStyle = '#471944';
  ctx.beginPath(); ctx.arc(63, 66, 27, 0, TAU); ctx.fill();
  ctx.fillStyle = gradient(ctx, 41, 48, '#fff1a2', '#ff9d70', '#af3b76');
  ctx.beginPath(); ctx.arc(63, 63, 24, 0, TAU); ctx.fill();
  pathFill(ctx, 'M66 45 Q67 28 84 32 L84 37 Q75 34 72 47Z', '#fff0cb');
  ctx.fillStyle = '#fffadb'; sparkle(ctx, 86, 33, 10); sparkle(ctx, 55, 55, 7);
  ctx.strokeStyle = '#6b2857a0'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(63, 63, 17, -.2, 1.7); ctx.stroke();
}

function discoGlyph(ctx) {
  const colors = ['#fff8ba', '#ff8eae', '#8df5fc', '#b896ff', '#fbf4ff', '#63e6b6'];
  ctx.fillStyle = '#261444';
  ctx.beginPath(); ctx.arc(64, 65, 30, 0, TAU); ctx.fill();
  ctx.save();
  ctx.beginPath(); ctx.arc(64, 63, 27, 0, TAU); ctx.clip();
  for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) {
    ctx.fillStyle = colors[(x + y * 2 + (x * y % 3)) % colors.length];
    ctx.fillRect(36 + x*9.4, 35 + y*9.4, 8.6, 8.6);
  }
  const shine = ctx.createRadialGradient(53, 50, 3, 62, 61, 33);
  shine.addColorStop(0, '#ffffff9c'); shine.addColorStop(.57, '#ffffff00'); shine.addColorStop(1, '#411274ba');
  ctx.fillStyle = shine; ctx.fillRect(34, 34, 60, 60);
  ctx.restore();
  ctx.fillStyle = '#fffbdc'; sparkle(ctx, 51, 48, 13); sparkle(ctx, 83, 76, 6);
}

function makeSprite(color, kind) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 128;
  const ctx = sprite.getContext('2d');
  const palette = kind === 'disco' ? { light: '#e1a5ff', top: '#bc66d5', base: '#6943a3', edge: '#412157' } : PALETTE[color];
  ctx.shadowColor = '#080318a8'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 5;
  round(ctx, 8, 6, 112, 112, 25); ctx.fillStyle = palette.edge; ctx.fill();
  ctx.shadowBlur = ctx.shadowOffsetY = 0;
  round(ctx, 10, 7, 108, 103, 23);
  ctx.fillStyle = gradient(ctx, 7, 103, palette.light, palette.top, palette.base); ctx.fill();
  ctx.strokeStyle = '#ffffff56'; ctx.lineWidth = 2; ctx.stroke();
  round(ctx, 17, 13, 94, 59, 18);
  ctx.fillStyle = gradient(ctx, 13, 58, '#ffffff6f', '#ffffff10', '#ffffff00'); ctx.fill();
  ctx.strokeStyle = '#ffffff48'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.beginPath();
  ctx.moveTo(24, 30); ctx.quadraticCurveTo(27, 20, 41, 20); ctx.lineTo(74, 20); ctx.stroke();
  if (kind === 'column') { ctx.translate(128, 0); ctx.rotate(Math.PI / 2); }
  if (kind === 'gem') {
    ctx.save(); ctx.translate(0, 4);
    pathFill(ctx, SYMBOLS[color], palette.edge); ctx.restore();
    pathFill(ctx, SYMBOLS[color], gradient(ctx, 38, 52, '#fffefa', PALETTE[color].ink, palette.light));
    if (color === 1) pathFill(ctx, 'M64 42 L80 53 L64 59 L47 53Z', '#ffffffb0');
    if (color === 3) pathFill(ctx, 'M50 77 Q62 54 80 46 Q64 61 54 77Z', '#47ac846d');
  } else if (kind === 'disco') discoGlyph(ctx);
  else if (kind === 'bomb') bombGlyph(ctx);
  else rocketGlyph(ctx);
  return sprite;
}

export class Renderer {
  constructor(canvas, slot) {
    this.canvas = canvas;
    this.slot = slot;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.background = new Image();
    this.background.onload = () => this.paintBackdrop();
    this.background.src = './assets/bg.jpg';
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.sprites = new Map();
    this.effects = [];
    this.time = 0;
    this.shake = 0;
    this.stars = Array.from({ length: 68 }, (_, i) => ({
      u: (Math.sin(i * 738.21) * 43758.54 % 1 + 1) % 1,
      v: (Math.sin(i * 126.79 + .5) * 43758.54 % 1 + 1) % 1,
      size: i % 11 === 0 ? 2.7 : .45 + i % 6 * .16,
      phase: i * 1.87,
    }));
    this.resize();
  }

  resize() {
    const frame = this.canvas.getBoundingClientRect();
    const slot = this.slot.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio || 1, 3);
    this.w = frame.width;
    this.h = frame.height;
    this.scale = scale;
    const width = Math.max(1, Math.round(frame.width * scale));
    const height = Math.max(1, Math.round(frame.height * scale));
    if (width !== this.canvas.width || height !== this.canvas.height || !this.backdrop.width) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.paintBackdrop();
    }
    const edge = Math.max(1, Math.min(slot.width - 16, slot.height - 16));
    this.cell = edge / SIZE;
    this.x = (this.w - edge) / 2;
    this.y = slot.top - frame.top + (slot.height - edge) / 2;
  }

  paintBackdrop() {
    const { w, h, scale } = this;
    if (!w || !h) return;
    this.backdrop.width = this.canvas.width;
    this.backdrop.height = this.canvas.height;
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, h, '#211234', '#403062', '#1d1233');
    ctx.fillRect(0, 0, w, h);
    const image = this.background;
    if (image.naturalWidth) {
      const fit = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * fit, ih = image.naturalHeight * fit;
      ctx.globalAlpha = .39;
      ctx.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = gradient(ctx, 0, h, '#150d2bf2', '#352256b6', '#171026ed');
    ctx.fillRect(0, 0, w, h);
    for (const [x, y, r, color] of [
      [w * .83, h * .30, w * .66, '#e45c8f49'],
      [w * .12, h * .60, w * .78, '#745bff69'],
      [w * .70, h * .77, w * .75, '#3664ca47'],
    ]) {
      const light = ctx.createRadialGradient(x, y, 0, x, y, r);
      light.addColorStop(0, color); light.addColorStop(1, '#38255600');
      ctx.fillStyle = light; ctx.fillRect(0, 0, w, h);
    }
  }

  at(i) { return { x: this.x + (column(i) + .5) * this.cell, y: this.y + (row(i) + .5) * this.cell }; }

  cellAt(x, y) {
    return indexAt(Math.floor((x - this.x) / this.cell), Math.floor((y - this.y) / this.cell));
  }

  reset() { this.effects.length = 0; this.shake = 0; }

  effect(event) {
    const { type, at, color } = event;
    const palette = PALETTE[color] ?? PALETTE[2];
    const reduced = this.reduceMotion.matches;
    if (type === 'clear') {
      const strength = reduced ? 2 : event.cleared.length > 18 ? 5 : 8;
      for (const { at: i, color: c } of event.cleared) {
        const origin = this.at(i);
        for (let n = 0; n < strength; n++) {
          const angle = Math.random() * TAU, speed = (.9 + Math.random() * 2.9) * this.cell;
          this.effects.push({ type: 'spark', ...origin, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 14,
            size: 1 + Math.random() * 3, life: .32 + Math.random() * .42, age: 0,
            color: n % 3 ? PALETTE[c].light : '#fff4cf' });
        }
      }
      const origin = this.at(event.comboAt >= 0 ? event.comboAt : event.cleared[Math.floor(event.cleared.length / 2)].at);
      this.effects.push({ type: 'text', ...origin, y: origin.y - this.cell * .43, life: .85, age: 0,
        text: event.cascade > 1 ? `×${event.cascade}  +${event.earned}` : `+${event.earned}`, color: '#fff0c3' });
      this.shake = Math.max(this.shake, event.cascade > 1 ? 2.3 : 0);
    }
    if (type === 'blast' || type === 'combo') {
      const origin = this.at(at);
      const kind = event.kind ?? (event.kinds.every(item => item === 'bomb') || event.kinds.includes('disco') ? 'bomb' : 'cross');
      this.effects.push({ type: 'shock', ...origin, kind, life: .55, age: 0, color: palette.light });
      this.shake = Math.max(this.shake, type === 'combo' ? 8 : 4);
      if (type === 'combo') this.effects.push({ type: 'banner', text: event.label, life: 1.15, age: 0, color: '#ffcc91' });
    }
    if (type === 'craft') {
      this.effects.push({ type: 'shock', ...this.at(at), kind: 'craft', life: .52, age: 0, color: palette.light });
    }
    if (type === 'shuffle') this.effects.push({ type: 'banner', text: 'RESHUFFLE', life: 1.1, age: 0, color: '#dcd4ff' });
    if (this.effects.length > 480) this.effects.splice(0, this.effects.length - 480);
  }

  paintStars(ready) {
    const { ctx, w, h, time } = this;
    const motion = this.reduceMotion.matches ? 0 : time;
    ctx.save();
    ctx.strokeStyle = '#e1a2e323';
    ctx.lineWidth = 1;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(w * .52, h * .29, w * (.70 + .065 * i), w * (.22 + .034 * i), -.50, Math.PI, TAU);
      ctx.stroke();
    }
    for (const star of this.stars) {
      ctx.fillStyle = star.size > 2 ? '#ffe3be' : '#ddd6ff';
      ctx.globalAlpha = .28 + (.5 + .5 * Math.sin(motion * 1.6 + star.phase)) * .43;
      const y = (star.v * h - motion * (star.size > 2 ? 2.8 : 4.6) % h + h) % h;
      if (star.size > 2) sparkle(ctx, star.u * w, y, star.size);
      else { ctx.beginPath(); ctx.arc(star.u * w, y, star.size, 0, TAU); ctx.fill(); }
    }
    ctx.globalAlpha = .68;
    if (ready) {
      ctx.fillStyle = '#ffca8f';
      sparkle(ctx, w * .15, h * .159, 7 + 2 * Math.sin(motion * 1.5));
      sparkle(ctx, w * .85, h * .115, 9 + 2 * Math.sin(motion * 1.9));
      ctx.fillStyle = '#f6bcff'; sparkle(ctx, w * .89, h * .255, 6);
    }
    ctx.restore();
  }

  drawTile(piece, at, size = 1) {
    const id = piece.kind + piece.color;
    if (!this.sprites.has(id)) this.sprites.set(id, makeSprite(piece.color, piece.kind));
    const width = this.cell * size * 1.02;
    this.ctx.drawImage(this.sprites.get(id), at.x - width/2, at.y - width/2, width, width);
  }

  paintBoard(game, keyboard) {
    const { ctx, x, y, cell, time } = this;
    if (cell < 1) return;
    const edge = cell * SIZE;
    const reduced = this.reduceMotion.matches;
    ctx.save();
    if (!reduced && this.shake > .1) ctx.translate(Math.sin(time * 121) * this.shake, Math.cos(time * 94) * this.shake * .55);
    ctx.shadowColor = '#08051dba'; ctx.shadowBlur = 25; ctx.shadowOffsetY = 11;
    round(ctx, x - 8, y - 8, edge + 16, edge + 16, 19);
    ctx.fillStyle = gradient(ctx, y - 8, edge + 16, '#624775', '#2a1f47', '#493260');
    ctx.fill();
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    const boardFocused = game.phase === 'playing' && keyboard < 0 && this.canvas.matches(':focus-visible');
    ctx.strokeStyle = boardFocused ? '#acfcff' : '#e1b6ef78';
    ctx.lineWidth = boardFocused ? 1.6 : 1; ctx.stroke();
    round(ctx, x - 3, y - 3, edge + 6, edge + 6, 14);
    ctx.fillStyle = '#1a1232'; ctx.fill();
    ctx.strokeStyle = '#d5afea32'; ctx.stroke();
    round(ctx, x, y, edge, edge, 12); ctx.clip();
    const animation = game.animation;
    const t = animation ? clamp(animation.elapsed / animation.time, 0, 1) : 0;
    const moving = animation?.kind === 'swap' || animation?.kind === 'reverse';
    for (let i = 0; i < game.board.length; i++) {
      const at = this.at(i);
      round(ctx, at.x - cell*.48, at.y - cell*.48, cell*.96, cell*.96, cell*.22);
      ctx.fillStyle = (row(i) + column(i)) % 2 ? '#241a3b' : '#2b1d48'; ctx.fill();
      if (game.shields[i]) {
        ctx.fillStyle = game.shields[i] > 1 ? '#527eb5' : '#315483'; ctx.fill();
        ctx.strokeStyle = game.shields[i] > 1 ? '#d3f8ff' : '#85c4f2';
        ctx.lineWidth = game.shields[i] + 1; ctx.stroke();
        if (game.shields[i] > 1) {
          ctx.fillStyle = '#d3f8ff'; sparkle(ctx, at.x + cell*.34, at.y - cell*.34, cell*.13);
        }
      }
    }
    game.board.forEach((piece, i) => {
      if (!piece || (moving && (i === animation.a || i === animation.b))) return;
      const position = this.at(i);
      if (animation?.kind === 'fall') position.y += animation.offsets[i] * cell * (1 - t * t);
      const titlePulse = game.phase === 'title' && !reduced && piece.kind !== 'gem' ? 1 + .045 * Math.sin(time * 3 + i) : 1;
      this.drawTile(piece, position, animation?.kind === 'shuffle' ? .82 + .18 * smooth(t) : titlePulse);
    });
    if (moving) {
      for (const [from, to] of [[animation.a, animation.b], [animation.b, animation.a]]) {
        const first = this.at(from), second = this.at(to), progress = smooth(t);
        this.drawTile(game.board[from], { x: first.x + (second.x - first.x) * progress, y: first.y + (second.y - first.y) * progress });
      }
    }
    const showHint = game.phase === 'playing' && !animation && game.selected < 0 && game.idle > 4.8;
    const highlights = new Map();
    if (showHint) for (const i of game.hint ?? []) highlights.set(i, '#fff1a6');
    if (keyboard >= 0 && game.phase === 'playing') highlights.set(keyboard, '#acfcff');
    if (game.selected >= 0) highlights.set(game.selected, '#fff6d2');
    for (const [i, color] of highlights) {
      const at = this.at(i);
      round(ctx, at.x - cell*.455, at.y - cell*.455, cell*.91, cell*.91, cell*.205);
      ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.globalAlpha = showHint && i !== keyboard && !reduced ? .57 + .40 * Math.sin(time * 4) : 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  drawEffects(dt) {
    const { ctx, cell, w, y } = this;
    const reduced = this.reduceMotion.matches;
    ctx.save();
    for (const fx of this.effects) {
      fx.age += dt;
      const p = clamp(fx.age / fx.life, 0, 1);
      ctx.globalAlpha = (1 - p) * Math.min(1, p * 18);
      ctx.fillStyle = ctx.strokeStyle = fx.color;
      if (fx.type === 'spark') {
        const age = reduced ? 0 : fx.age;
        sparkle(ctx, fx.x + fx.vx * age, fx.y + fx.vy * age + 108 * age ** 2, fx.size * (1 - p * .62));
      } else if (fx.type === 'shock') {
        ctx.lineWidth = Math.max(1, cell * (1 - p) * .20);
        ctx.beginPath();
        if (fx.kind === 'row' || fx.kind === 'cross') { ctx.moveTo(this.x, fx.y); ctx.lineTo(this.x + SIZE * cell, fx.y); }
        if (fx.kind === 'column' || fx.kind === 'cross') { ctx.moveTo(fx.x, this.y); ctx.lineTo(fx.x, this.y + SIZE * cell); }
        if (!['row', 'column', 'cross'].includes(fx.kind)) ctx.arc(fx.x, fx.y, cell * (.3 + p * (fx.kind === 'craft' ? .6 : 2.8)), 0, TAU);
        ctx.shadowColor = fx.color; ctx.shadowBlur = 15; ctx.stroke(); ctx.shadowBlur = 0;
      } else {
        const banner = fx.type === 'banner';
        const textSize = banner ? clamp(cell * .56, 17, 28) : clamp(cell * .34, 12, 20);
        ctx.font = `italic 950 ${textSize}px system-ui`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.strokeStyle = '#351b53'; ctx.lineJoin = 'round'; ctx.lineWidth = banner ? 6 : 3.5;
        const tx = banner ? w / 2 : clamp(fx.x, 40, w - 40);
        const ty = banner ? y + cell * .75 : fx.y - (reduced ? 0 : fx.age * 52);
        ctx.strokeText(fx.text, tx, ty); ctx.fillText(fx.text, tx, ty);
      }
    }
    ctx.restore();
    this.effects = this.effects.filter(fx => fx.age < fx.life);
  }

  draw(game, dt, keyboard) {
    this.time += dt;
    this.shake *= Math.exp(-dt * 12);
    const { ctx, w, h, scale } = this;
    if (!w || !h) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, w, h);
    this.paintStars(game.phase === 'title');
    this.paintBoard(game, keyboard);
    this.drawEffects(game.phase === 'paused' ? 0 : dt);
  }
}
