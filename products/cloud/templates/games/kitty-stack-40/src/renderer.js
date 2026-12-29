import { KINDS, TILE, WIDTH } from './config.js';
import { isFree } from './game.js';

const TAU = Math.PI * 2;
const lerp = (a, b, p) => a + (b - a) * p;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function gradient(ctx, y, height, top, bottom) {
  const color = ctx.createLinearGradient(0, y, 0, y + height);
  color.addColorStop(0, top);
  color.addColorStop(1, bottom);
  return color;
}

function rounded(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function ellipse(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function path(ctx, draw, fill, stroke, width = 1) {
  ctx.beginPath();
  draw(ctx);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) {
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function sparkle(ctx, x, y, r, fill) {
  path(ctx, p => {
    p.moveTo(x, y - r);
    p.quadraticCurveTo(x + r * .16, y - r * .15, x + r * .75, y);
    p.quadraticCurveTo(x + r * .15, y + r * .16, x, y + r);
    p.quadraticCurveTo(x - r * .16, y + r * .15, x - r * .75, y);
    p.quadraticCurveTo(x - r * .15, y - r * .16, x, y - r);
  }, fill);
}

function paw(ctx, x, y, scale, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 0, 4, 8, 6, color);
  for (let i = 0; i < 4; i++) {
    ellipse(ctx, (i - 1.5) * 6, i === 0 || i === 3 ? -3 : -9, 2.9, 4, color, (i - 1.5) * .24);
  }
  ctx.restore();
}

function kitten(ctx, kind, blink = false) {
  const ink = kind.dark;
  path(ctx, p => {
    p.moveTo(15, 29); p.quadraticCurveTo(11, 19, 14, 10);
    p.quadraticCurveTo(17, 7, 28, 17); p.quadraticCurveTo(33, 15, 38, 17);
    p.quadraticCurveTo(49, 7, 52, 11); p.quadraticCurveTo(54, 17, 50, 29);
    p.bezierCurveTo(63, 54, 2, 54, 15, 29); p.closePath();
  }, gradient(ctx, 10, 40, kind.top, kind.art), ink, 1.5);

  for (const sign of [-1, 1]) {
    ctx.save();
    ctx.translate(33, 0); ctx.scale(sign, 1);
    path(ctx, p => {
      p.moveTo(12, 21); p.lineTo(16, 14); p.quadraticCurveTo(18, 14, 17, 24); p.closePath();
    }, '#eb9ba4');
    ellipse(ctx, 12, 38, 4.8, 2.4, '#ee9b985f');
    ellipse(ctx, 7.5, 32.4, 2.1, blink ? .65 : 3.1, '#44333f');
    if (!blink) ellipse(ctx, 7, 31.3, .72, .72, '#fff9ef');
    path(ctx, p => {
      p.moveTo(16, 33); p.lineTo(21, 32); p.moveTo(16.5, 36); p.lineTo(22, 37);
    }, null, ink, .85);
    ctx.restore();
  }

  ellipse(ctx, 33, 39.5, 7, 4.3, '#fff3e3b5');
  path(ctx, p => {
    p.moveTo(29.5, 36.5); p.quadraticCurveTo(33, 34, 36.5, 36.5); p.lineTo(33, 39); p.closePath();
  }, '#b76072');
  path(ctx, p => {
    p.moveTo(27.8, 39); p.quadraticCurveTo(30, 42, 33, 39.2); p.quadraticCurveTo(36, 42, 38.2, 39);
  }, null, ink, .95);
  ctx.save();
  ctx.globalAlpha = kind.form === 'cat2' ? .21 : .52;
  for (const [x, h] of [[29, 5], [33, 7], [37, 4]]) {
    path(ctx, p => { p.moveTo(x - .7, 19); p.quadraticCurveTo(x + .6, 21, x, 19 + h); }, null, ink, 1.5);
  }
  ctx.restore();
}

function yarn(ctx, kind) {
  path(ctx, p => {
    p.moveTo(40, 40); p.bezierCurveTo(54, 54, 59, 29, 49, 35); p.quadraticCurveTo(46, 37, 50, 40);
  }, null, kind.dark, 2.4);
  ellipse(ctx, 30, 32, 18.3, 15.9, kind.dark, -.23);
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(30, 31.5, 17, 15, -.23, 0, TAU);
  ctx.clip();
  ctx.fillStyle = gradient(ctx, 16, 32, kind.top, kind.art);
  ctx.fillRect(12, 15, 38, 33);
  for (let i = -1; i < 5; i++) {
    path(ctx, p => {
      p.moveTo(12, 35 + i * 4.2); p.quadraticCurveTo(28, 35 + i * 4.2, 39 + i * 2, 15);
    }, null, kind.dark, 1.55);
  }
  ctx.translate(39, 26); ctx.rotate(.58);
  for (let i = -2; i < 4; i++) {
    path(ctx, p => { p.moveTo(-1, i * 4); p.quadraticCurveTo(12, i * 4 + 1, 16, i * 4 + 13); }, null, kind.dark, 1.15);
  }
  ctx.restore();
  ellipse(ctx, 22, 23, 6, 1.9, '#fff8', -.43);
}

function fish(ctx, kind) {
  path(ctx, p => {
    p.moveTo(41, 29); p.quadraticCurveTo(47, 21, 54, 22);
    p.quadraticCurveTo(54, 28, 50, 32); p.quadraticCurveTo(55, 38, 53, 43);
    p.quadraticCurveTo(46, 42, 40, 35); p.closePath();
  }, kind.art, kind.dark, 1.6);
  path(ctx, p => {
    p.moveTo(10, 32); p.bezierCurveTo(18, 20, 34, 17, 45, 30);
    p.bezierCurveTo(43, 39, 23, 48, 10, 32); p.closePath();
  }, gradient(ctx, 21, 23, kind.top, kind.art), kind.dark, 1.6);
  path(ctx, p => {
    p.moveTo(23, 25); p.quadraticCurveTo(28, 31, 24, 39);
    p.moveTo(31, 27); p.quadraticCurveTo(34, 30, 32, 33);
    p.moveTo(36, 29); p.quadraticCurveTo(39, 32, 37, 35);
  }, null, kind.dark, 1.4);
  ellipse(ctx, 18.5, 31, 2, 2, '#354854');
  ellipse(ctx, 18, 30.4, .65, .65, '#fff');
  ellipse(ctx, 29, 25, 5, 1, '#fff9', -.13);
}

function bell(ctx, kind) {
  ellipse(ctx, 33, 18, 5.5, 5, kind.dark);
  ellipse(ctx, 33, 18, 2.7, 2.8, kind.top);
  path(ctx, p => {
    p.moveTo(16, 37); p.bezierCurveTo(19, 33, 20, 20, 33, 20);
    p.bezierCurveTo(46, 20, 46, 33, 50, 37); p.lineTo(52, 41);
    p.quadraticCurveTo(33, 48, 14, 41); p.closePath();
  }, gradient(ctx, 20, 23, kind.top, kind.art), kind.dark, 1.6);
  ellipse(ctx, 33, 42, 6, 4, kind.dark);
  ellipse(ctx, 26, 28, 2.8, 5.4, '#fff9', .52);
}

function tileSprite(kind, covered, blink = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 144; canvas.height = 150;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  ctx.translate(3, 2);
  rounded(ctx, 0, 5, 66, 65, 11, '#1832266d');
  rounded(ctx, 1, 4, 64, 63, 10, gradient(ctx, 5, 62, kind.base, kind.dark));
  rounded(ctx, 1, 1, 64, 60, 10, gradient(ctx, 1, 60, kind.top, kind.base));
  ctx.lineWidth = 1.1;
  rounded(ctx, 2.6, 2.6, 60.8, 56.8, 8.5, null, '#ffffffc0');
  ellipse(ctx, 33, 48, 18, 3.8, '#63454c1a');
  if (kind.form === 'yarn') yarn(ctx, kind);
  else if (kind.form === 'fish') fish(ctx, kind);
  else if (kind.form === 'bell') bell(ctx, kind);
  else kitten(ctx, kind, blink);
  sparkle(ctx, 55.5, 12.5, 4.1, '#fffdf4e8');
  if (covered) {
    rounded(ctx, 0, 1, 66, 66, 10, '#183c3b71');
    rounded(ctx, 2, 3, 62, 55, 10, '#3a626525');
  }
  return canvas;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.sprites = KINDS.map(kind => [tileSprite(kind, false), tileSprite(kind, true)]);
    this.blink = tileSprite(KINDS[0], false, true);
    const dot = document.createElement('canvas');
    dot.width = dot.height = 15;
    ellipse(dot.getContext('2d'), 7, 7, 1, 1, '#456c5328');
    this.matDots = this.ctx.createPattern(dot, 'repeat');
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.clock = 0;
    this.reset();
    this.resize();
  }

  reset() {
    this.effects = [];
    this.flights = [];
    this.hintId = null;
    this.focusId = null;
    this.shake = 0;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.scale = width / WIDTH || 1;
    this.height = height / this.scale;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
  }

  layout() {
    const top = 125;
    const bottom = Math.max(top + 80, this.height - 185);
    return {
      top, bottom,
      x: WIDTH / 2, y: (top + bottom) / 2,
      scale: clamp((bottom - top - 34) / 303, .18, 1),
    };
  }

  position(tile) {
    const board = this.board;
    return { x: board.x + tile.x * board.scale, y: board.y + tile.y * board.scale };
  }

  hit(game, x, y) {
    if (!this.board) return null;
    const half = TILE * this.board.scale / 2;
    for (let n = game.tiles.length - 1; n >= 0; n--) {
      const tile = game.tiles[n];
      if (tile.removed) continue;
      const p = this.position(tile);
      if (Math.abs(p.x - x) <= half && y >= p.y - half && y <= p.y + half + 3) return tile;
    }
    return null;
  }

  slot(index, capacity) {
    return { x: WIDTH / 2 + (index - (capacity - 1) / 2) * 45, y: this.height - 127 };
  }

  tileArt(kind, x, y, size, covered = false, blink = false) {
    this.ctx.drawImage(blink ? this.blink : this.sprites[kind][+covered],
      x - size * .55, y - size * .51, size * 1.09, size * 1.14);
  }

  effect(event, game) {
    const { tile, slot, points, matched } = event;
    this.hintId = null;
    const from = this.position(tile);
    if (!this.reduced) this.flights.push({ id: tile.id, kind: tile.kind, from, slot, at: this.clock, matched: Boolean(points) });
    if (points) {
      const start = this.slot(matched[0], game.level.capacity);
      const end = this.slot(matched[2], game.level.capacity);
      for (const index of matched) {
        const pos = this.slot(index, game.level.capacity);
        this.effects.push({ ...pos, at: this.clock + .18, life: .22, kind: tile.kind });
      }
      for (let i = 0; i < (this.reduced ? 5 : 24); i++) {
        const origin = this.slot(matched[i % 3], game.level.capacity);
        this.effects.push({
          at: this.clock + .20, life: .38 + Math.random() * .45,
          x: origin.x, y: origin.y,
          vx: (Math.random() - .5) * 240, vy: -50 - Math.random() * 140,
          size: 2 + Math.random() * 4, color: [KINDS[tile.kind].art, '#ffdd75', '#fff9da'][i % 3],
        });
      }
      this.effects.push({
        at: this.clock + .20, life: .9, x: (start.x + end.x) / 2, y: start.y - 32,
        text: game.combo > 1 ? `+${points}  ·  ${game.combo}× combo` : `+${points}  ·  Trio!`,
      });
      this.shake = this.reduced ? 0 : .18;
    }
  }

  backdrop(game) {
    const ctx = this.ctx, h = this.height;
    ctx.fillStyle = gradient(ctx, 0, h, '#8ec7ec', '#d9eca9');
    ctx.fillRect(0, 0, WIDTH, h);
    if (this.bg.complete && this.bg.naturalWidth) {
      const scale = Math.max(WIDTH / this.bg.naturalWidth, h / this.bg.naturalHeight);
      const w = this.bg.naturalWidth * scale, height = this.bg.naturalHeight * scale;
      ctx.drawImage(this.bg, (WIDTH - w) / 2, (h - height) / 2, w, height);
    }
    ctx.fillStyle = gradient(ctx, 0, h, '#fff4d24a', game.phase === 'ready' ? '#37584653' : '#c8e0a759');
    ctx.fillRect(0, 0, WIDTH, h);
  }

  title() {
    const ctx = this.ctx;
    const motion = this.reduced ? 0 : this.clock;
    const y = this.height * .36;
    const scale = clamp(this.height / 745, .48, 1.07);
    ctx.save();
    ctx.translate(195, y);
    ctx.scale(scale, scale);
    const halo = ctx.createRadialGradient(0, 0, 24, 0, 0, 160);
    halo.addColorStop(0, '#fffbe4f5'); halo.addColorStop(.55, '#fff8dca2'); halo.addColorStop(1, '#fff8dc00');
    ellipse(ctx, 0, 0, 160, 160, halo);
    ctx.strokeStyle = '#ffffe3b8';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.ellipse(0, 8, 144, 76, -.2, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 8, 130, 88, .25, 0, TAU); ctx.stroke();
    ellipse(ctx, 0, 83, 83, 16, '#34645540');
    const bob = Math.sin(motion * 1.8) * 5;
    rounded(ctx, -76, -73 + bob, 152, 154, 39, '#4b765c60');
    ctx.save();
    ctx.translate(0, bob);
    ctx.rotate(-.08);
    this.tileArt(0, 0, 0, 150, false, motion % 4.4 > 4.2);
    ctx.restore();
    for (const [i, x, dy, angle] of [[1, -111, -38, -.24], [2, 106, -54, .25], [4, 116, 54, -.15], [3, -106, 56, .21]]) {
      ctx.save();
      ctx.translate(x, dy + Math.sin(motion * 1.9 + i) * 7);
      ctx.rotate(angle);
      this.tileArt(i, 0, 0, i === 3 ? 54 : 64);
      ctx.restore();
    }
    for (const [i, x, sy, size] of [[0, -136, -87, 9], [1, 60, -105, 10], [2, 145, -1, 8], [3, -71, 101, 7], [4, 70, 95, 9], [5, 118, -114, 5]]) {
      sparkle(ctx, x, sy, size * (.83 + Math.cos(i + motion * 2) * .17), '#fffdf0');
    }
    ctx.restore();
  }

  playfield(game) {
    const ctx = this.ctx, h = this.height;
    const { top, bottom, scale } = this.board;
    rounded(ctx, 15, top + 5, 360, bottom - top, 23, '#2b584b42');
    rounded(ctx, 15, top, 360, bottom - top, 23,
      gradient(ctx, top, bottom - top, '#f7f9e6eb', game.level.chapter.wash + 'ee'), '#fffbe8');
    ctx.fillStyle = this.matDots;
    ctx.fillRect(27, top + 12, 336, bottom - top - 24);
    for (const [x, y] of [[38, top + 21], [352, top + 21], [38, bottom - 22], [352, bottom - 22]]) {
      paw(ctx, x, y, .59, '#54816964');
    }
    ctx.save();
    if (this.shake > 0) ctx.translate(Math.sin(this.clock * 96) * this.shake * 15, 0);
    for (const tile of game.tiles) {
      if (tile.removed) continue;
      const { x, y } = this.position(tile);
      const size = TILE * scale;
      this.tileArt(tile.kind, x, y, size, !isFree(tile));
      if (this.hintId === tile.id || this.focusId === tile.id) {
        ctx.lineWidth = 2.5;
        rounded(ctx, x - size * .51, y - size * .5, size * 1.02, size, 8,
          null, this.hintId === tile.id ? '#a85c18' : '#155f56');
        if (this.hintId === tile.id) sparkle(ctx, x + size * .4, y - size * .38, 8, '#fff6af');
      }
    }
    ctx.restore();

    const warning = game.tray.length >= game.level.capacity - 1;
    rounded(ctx, 16, h - 154, 358, 60, 17, '#2d5e4a63');
    rounded(ctx, 16, h - 157, 358, 59, 17,
      gradient(ctx, h - 157, 59, warning ? '#ac5d53' : '#39705e', warning ? '#753f3e' : '#275046'), '#edf7cf');
    for (let i = 0; i < game.level.capacity; i++) {
      const { x, y } = this.slot(i, game.level.capacity);
      rounded(ctx, x - 20, y - 20, 40, 41, 8, '#143c3466', '#f1f2cb36');
      const tile = game.tray[i];
      if (tile && !this.flights.some(flight => flight.id === tile.id && !flight.matched)) {
        this.tileArt(tile.kind, x, y, 39);
      } else if (!tile) {
        paw(ctx, x, y, .5, '#f6f5d449');
      }
    }
    ctx.fillStyle = '#24483b';
    ctx.font = '700 11px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(warning ? 'Almost full · finish a trio' : 'Tap uncovered tiles · match three of a kind', 195, h - 77);
  }

  drawEffects(game) {
    const ctx = this.ctx;
    for (const flight of this.flights) {
      const p = clamp((this.clock - flight.at) / .23, 0, 1);
      const eased = 1 - (1 - p) ** 3;
      const goal = this.slot(flight.slot, game.level.capacity);
      this.tileArt(flight.kind, lerp(flight.from.x, goal.x, eased),
        lerp(flight.from.y, goal.y, eased) - Math.sin(p * Math.PI) * 24,
        lerp(TILE * this.board.scale, 39, p));
    }
    for (const fx of this.effects) {
      const t = this.clock - fx.at;
      if (t < 0 || t >= fx.life) continue;
      ctx.save();
      ctx.globalAlpha = clamp((1 - t / fx.life) * 1.9, 0, 1);
      if (fx.kind !== undefined) {
        this.tileArt(fx.kind, fx.x, fx.y, 39 + 36 * t);
      } else if (fx.text) {
        ctx.font = '900 16px system-ui';
        ctx.textAlign = 'center';
        ctx.lineWidth = 4;
        ctx.lineJoin = 'round';
        const y = fx.y - 52 * t;
        const x = clamp(fx.x, 91, 299);
        ctx.strokeStyle = '#24483d';
        ctx.strokeText(fx.text, x, y);
        ctx.fillStyle = '#fff0a6';
        ctx.fillText(fx.text, x, y);
      } else {
        sparkle(ctx, fx.x + fx.vx * t, fx.y + fx.vy * t + 135 * t * t, fx.size, fx.color);
      }
      ctx.restore();
    }
  }

  draw(game, dt) {
    const ctx = this.ctx;
    this.clock += dt;
    this.shake = Math.max(0, this.shake - dt);
    this.flights = this.flights.filter(flight => this.clock - flight.at < .23);
    this.effects = this.effects.filter(fx => this.clock - fx.at < fx.life);
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / this.height, 0, 0);
    this.backdrop(game);
    if (game.phase === 'ready') this.title();
    else {
      this.board = this.layout();
      this.playfield(game);
      this.drawEffects(game);
    }
  }
}
