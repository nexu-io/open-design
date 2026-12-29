import { BOARD_SIZE as SIZE, BOOSTERS, CROPS, PALETTE, SOIL, TIMING } from './config.js';

const TWO_PI = Math.PI * 2;
const row = index => Math.floor(index / SIZE);
const col = index => index % SIZE;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function path(ctx, fill, draw) {
  ctx.beginPath();
  draw(ctx);
  ctx.fillStyle = fill;
  ctx.fill();
}

function round(ctx, x, y, w, h, r, fill) {
  path(ctx, fill, p => p.roundRect(x, y, w, h, r));
}

function ellipse(ctx, x, y, rx, ry, fill, rotation = 0) {
  path(ctx, fill, p => p.ellipse(x, y, rx, ry, rotation, 0, TWO_PI));
}

function gradient(ctx, from, to, colors) {
  const fill = ctx.createLinearGradient(...from, ...to);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function star(ctx, x, y, r, fill, thin = .31) {
  path(ctx, fill, p => {
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      const length = i % 2 ? r * thin : r;
      p.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
    }
    p.closePath();
  });
}

function leaf(ctx, x, y, angle, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size / 25, size / 25);
  path(ctx, gradient(ctx, [0, -8], [0, 10], ['#c5ef79', '#68ac49', '#3d7238']), p => {
    p.moveTo(0, 0); p.quadraticCurveTo(11, -15, 27, -5); p.quadraticCurveTo(20, 10, 0, 0);
  });
  path(ctx, '#e5f5a36c', p => {
    p.moveTo(1, 0); p.quadraticCurveTo(12, -5, 23, -5); p.quadraticCurveTo(14, -3, 1, 0);
  });
  ctx.restore();
}

function stem(ctx, x, y) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(x - 1, y - 13, x + 6, y - 17);
  ctx.strokeStyle = '#78482d';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.stroke();
  leaf(ctx, x + 1, y - 7, -.48, 25);
}

function carrot(ctx, fill) {
  leaf(ctx, 58, 37, -2.13, 27);
  leaf(ctx, 60, 36, -.98, 29);
  leaf(ctx, 63, 38, -.21, 23);
  path(ctx, fill, p => {
    p.moveTo(69, 32); p.bezierCurveTo(84, 39, 76, 51, 61, 66);
    p.quadraticCurveTo(40, 88, 22, 91); p.quadraticCurveTo(18, 90, 22, 80);
    p.bezierCurveTo(30, 55, 47, 19, 69, 32); p.closePath();
  });
  ctx.strokeStyle = '#9d3c2269';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  for (const [x, y, dx, dy] of [[53, 44, 9, 4], [36, 58, 8, 5], [50, 66, 7, 3], [26, 75, 5, 3]]) {
    ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + dx * .8, y + dy * .5, x + dx, y + dy); ctx.stroke();
  }
  ellipse(ctx, 49, 43, 10, 3, '#fff2aab5', -.75);
}

function pumpkin(ctx, fill) {
  stem(ctx, 48, 38);
  ellipse(ctx, 28, 57, 18, 22, fill, -.24);
  ellipse(ctx, 73, 57, 18, 22, fill, .24);
  ellipse(ctx, 38, 58, 19, 26, '#a94c1d');
  ellipse(ctx, 63, 58, 19, 26, '#a94c1d');
  ellipse(ctx, 37, 56, 18, 24, fill, -.17);
  ellipse(ctx, 64, 56, 18, 24, fill, .17);
  ellipse(ctx, 50, 58, 15, 25, gradient(ctx, [42, 32], [62, 85], ['#ffef9a', '#ffab37', '#dc691f']));
  ellipse(ctx, 44, 44, 7, 3, '#fff7baab', -.79);
  ellipse(ctx, 23, 47, 5, 2, '#fff7ba80', -1.05);
}

function apple(ctx, fill) {
  stem(ctx, 49, 40);
  path(ctx, fill, p => {
    p.moveTo(50, 38); p.bezierCurveTo(25, 23, 13, 40, 16, 58);
    p.bezierCurveTo(19, 75, 30, 88, 42, 85); p.quadraticCurveTo(50, 81, 57, 85);
    p.bezierCurveTo(72, 91, 87, 67, 86, 51); p.bezierCurveTo(84, 35, 73, 28, 50, 38);
  });
  ellipse(ctx, 53, 63, 30, 17, '#ffb46f39', -.22);
  ellipse(ctx, 32, 46, 10, 4, '#ffe8b9c4', -.62);
  ellipse(ctx, 24, 55, 2.2, 2.4, '#fff9d8ac');
}

function pear(ctx, fill) {
  stem(ctx, 50, 33);
  path(ctx, fill, p => {
    p.moveTo(50, 28); p.bezierCurveTo(67, 27, 63, 44, 73, 53);
    p.bezierCurveTo(93, 77, 71, 87, 51, 86); p.bezierCurveTo(27, 87, 14, 74, 25, 57);
    p.bezierCurveTo(38, 42, 34, 27, 50, 28);
  });
  ellipse(ctx, 45, 41, 8, 3, '#fffbc0b9', -.91);
  ellipse(ctx, 38, 65, 11, 5, '#edf38d70', -.8);
  for (const [x, y, r] of [[58, 62, 1.4], [63, 71, 1.1], [67, 66, 1.1], [55, 75, 1.1], [34, 74, .9]]) {
    ellipse(ctx, x, y, r, r, '#7080389b');
  }
}

function berry(ctx, fill) {
  leaf(ctx, 48, 37, -2.55, 29);
  leaf(ctx, 50, 37, -.91, 25);
  const fruits = [[35, 48, 20], [65, 49, 21], [49, 68, 21]];
  for (const [x, y, r] of fruits) {
    ellipse(ctx, x, y + 2, r, r - 2, '#3b295f');
    ellipse(ctx, x, y, r, r - 2, gradient(ctx, [x - 10, y - 18], [x + 13, y + 17], CROPS[4].colors));
    ellipse(ctx, x - 7, y - 9, 7, 3, '#f0e0faaa', -.6);
    star(ctx, x + 6, y - 5, 5, '#4d347f', .55);
  }
}

function radish(ctx, fill) {
  leaf(ctx, 52, 38, -2.18, 28);
  leaf(ctx, 52, 39, -.83, 33);
  leaf(ctx, 55, 42, -.1, 20);
  path(ctx, fill, p => {
    p.moveTo(43, 34); p.bezierCurveTo(67, 27, 80, 44, 74, 61);
    p.bezierCurveTo(69, 77, 46, 82, 37, 92); p.quadraticCurveTo(38, 85, 29, 73);
    p.bezierCurveTo(14, 52, 29, 37, 43, 34);
  });
  path(ctx, '#fff0d5e2', p => {
    p.moveTo(29, 73); p.quadraticCurveTo(49, 76, 68, 68);
    p.quadraticCurveTo(61, 77, 42, 85); p.lineTo(37, 92); p.quadraticCurveTo(38, 85, 29, 73);
  });
  ellipse(ctx, 39, 46, 10, 4, '#fff0d9bb', -.69);
}

function soilArt(ctx) {
  round(ctx, 10, 27, 80, 53, 13, gradient(ctx, [20, 22], [63, 88], ['#e3af77', '#ad754a', '#72452f']));
  for (const [x, y] of [[24, 42], [51, 42], [74, 42], [33, 65], [63, 65]]) {
    ellipse(ctx, x, y, 10, 3, '#63402d9e', -.2);
    ellipse(ctx, x - 1, y - 3, 7, 1.7, '#ffd2a17d', -.2);
  }
}

const illustrations = [carrot, pumpkin, apple, pear, berry, radish];
const sprites = new Map();
function sprite(kind) {
  if (sprites.has(kind)) return sprites.get(kind);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 144;
  const ctx = canvas.getContext('2d');
  ctx.scale(1.44, 1.44);
  ellipse(ctx, 50, 81, 31, 7, '#14251b52');
  if (kind === SOIL) soilArt(ctx);
  else illustrations[kind](ctx, gradient(ctx, [27, 32], [74, 83], CROPS[kind].colors));
  sprites.set(kind, canvas);
  return canvas;
}

export function goalIcon(canvas, id) {
  canvas.width = canvas.height = 64;
  const kind = id === SOIL ? SOIL : CROPS.findIndex(crop => crop.id === id);
  canvas.getContext('2d').drawImage(sprite(kind), 0, -3, 64, 64);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.time = 0;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.waves = [];
    this.shake = 0;
    this.shuffle = 0;
    this.cursor = -1;
  }

  resize(box) {
    const { canvas, ctx } = this;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const dpi = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * dpi) || canvas.height !== Math.round(height * dpi)) {
      canvas.width = Math.round(width * dpi);
      canvas.height = Math.round(height * dpi);
      ctx.setTransform(dpi, 0, 0, dpi, 0, 0);
    }
    this.width = width;
    this.height = height;
    const frame = Math.max(0, Math.min(box.width, box.height - 6, 404));
    const rim = Math.min(12, frame * .031);
    this.box = {
      x: box.left + (box.width - frame) / 2,
      y: box.top + (box.height - frame) / 2,
      frame, rim, step: (frame - rim * 2) / SIZE,
    };
  }

  cell(index) {
    const { x, y, rim, step } = this.box;
    return [x + rim + (col(index) + .5) * step, y + rim + (row(index) + .5) * step];
  }

  hit(x, y) {
    const { x: left, y: top, rim, step } = this.box;
    if (!step) return -1;
    const c = Math.floor((x - left - rim) / step);
    const r = Math.floor((y - top - rim) / step);
    return c >= 0 && r >= 0 && c < SIZE && r < SIZE ? r * SIZE + c : -1;
  }

  event(event) {
    if (event.type === 'load') this.reset();
    if (event.type === 'reject') this.shake = 0.12;
    if (event.type === 'shuffle') this.shuffle = .55;
    if (event.type !== 'harvest') return;
    const { taken, points, combo, powers, upgrades } = event;
    const center = this.cell(taken[Math.floor(taken.length / 2)].index);
    this.popups.push({ x: center[0], y: center[1], life: 1.1, combo, points });
    this.shake = combo > 1 || powers.length ? .22 : .07;
    if (reduced.matches) return;
    for (const { index, kind } of taken.slice(0, 36)) {
      const [x, y] = this.cell(index);
      for (let i = 0; i < 7; i++) {
        const angle = Math.random() * TWO_PI;
        const speed = 28 + Math.random() * 112;
        const life = .3 + Math.random() * .44;
        this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 30,
          life, duration: life, size: 1.8 + Math.random() * 3.6, color: CROPS[kind].colors[i % 2], star: i % 3 === 0 });
      }
    }
    for (const power of powers) this.waves.push({ ...power, life: .48 });
    for (const index of upgrades.keys()) this.waves.push({ index, boost: 'upgrade', life: .48 });
  }

  background() {
    const { ctx, width: w, height: h, image, time } = this;
    ctx.fillStyle = gradient(ctx, [0, 0], [0, h], [PALETTE.sky, PALETTE.grass, PALETTE.night]);
    ctx.fillRect(0, 0, w, h);
    if (image.naturalWidth) {
      const scale = Math.max(w / image.width, h / image.height);
      const iw = image.width * scale;
      const ih = image.height * scale;
      ctx.drawImage(image, (w - iw) * .48, (h - ih) * .45, iw, ih);
    }
    ctx.fillStyle = gradient(ctx, [0, 0], [0, h], ['#142b24cf', '#2a382a56', '#143026e8']);
    ctx.fillRect(0, 0, w, h);
    const vignette = ctx.createRadialGradient(w * .5, h * .45, h * .18, w * .5, h * .49, Math.hypot(w, h) * .62);
    vignette.addColorStop(0, '#14251b00');
    vignette.addColorStop(1, '#10241ccd');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
    if (reduced.matches) return;
    for (let i = 0; i < 31; i++) {
      const x = ((i * .32761 + .7) % 1) * w + 11 * Math.sin(time * .47 + i);
      const y = ((i * .23871 + .002 * time) % 1) * h;
      const alpha = .12 + .23 * (Math.sin(time * 1.35 + i) + 1) / 2;
      ctx.globalAlpha = alpha;
      star(ctx, x, y, i % 4 === 0 ? 4.4 : 2, PALETTE.gold);
    }
    ctx.globalAlpha = 1;
  }

  bed(game) {
    const { ctx, box: { x, y, frame, rim, step } } = this;
    ctx.save();
    ctx.shadowColor = '#0d1f17aa';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 12;
    round(ctx, x, y + 2, frame, frame, 22, '#442819');
    ctx.restore();
    round(ctx, x, y, frame, frame, 21, gradient(ctx, [x, y], [x, y + frame], PALETTE.frame));
    round(ctx, x + 3, y + 2, frame - 6, frame - 5, 19, '#f0cf8e36');
    round(ctx, x + rim - 3, y + rim - 3, frame - rim * 2 + 6, frame - rim * 2 + 6, 12, '#301f17bc');
    round(ctx, x + rim, y + rim, frame - rim * 2, frame - rim * 2, 10,
      gradient(ctx, [x, y], [x, y + frame], PALETTE.bed));
    for (const ox of [rim * .55, frame - rim * .55]) {
      for (const oy of [rim * .55, frame - rim * .55]) {
        ellipse(ctx, x + ox, y + oy + 1, 2.4, 2.4, '#3c291ab0');
        ellipse(ctx, x + ox - .4, y + oy, 1.55, 1.55, '#f4d59ca1');
      }
    }

    const hint = game.phase === 'playing' && game.available && game.idle >= TIMING.hint;
    const hintGlow = reduced.matches ? .6 : .42 + .28 * Math.sin(this.time * 5);
    for (let i = 0; i < game.board.length; i++) {
      const [cx, cy] = this.cell(i);
      const edge = step / 2 - 1.5;
      if (edge < 1) continue;
      const tile = game.planted[i];
      const base = game.soil[i] ? PALETTE.soil[(row(i) + col(i)) % 2] : PALETTE.cells[(row(i) + col(i)) % 2];
      round(ctx, cx - edge, cy - edge + 1, edge * 2, edge * 2, 7, '#152b225f');
      if (!tile) {
        ellipse(ctx, cx, cy, edge * .24, edge * .11, '#98bc702b', -.65);
        continue;
      }
      round(ctx, cx - edge, cy - edge, edge * 2, edge * 2, 7,
        gradient(ctx, [cx, cy - edge], [cx, cy + edge], [base, base, game.soil[i] ? '#774b34' : '#37563b']));
      round(ctx, cx - edge + 4, cy - edge + 1, Math.max(0, edge * 2 - 8), 1, 1, '#d8e6ac27');
      if (game.soil[i]) {
        for (const dx of [-.46, 0, .46]) {
          ellipse(ctx, cx + dx * edge, cy + edge * .63, edge * .19, edge * .047, '#ffe0b19c', -.26);
        }
      }
      if (hint && game.hint?.includes(i)) round(ctx, cx - edge, cy - edge, edge * 2, edge * 2, 7, `rgba(245, 225, 148, ${hintGlow * .55})`);
      if (game.selected === i || this.cursor === i) {
        ctx.beginPath();
        ctx.roundRect(cx - edge + 1, cy - edge + 1, edge * 2 - 2, edge * 2 - 2, 7);
        ctx.lineWidth = game.selected === i ? 2.6 : 1.4;
        ctx.strokeStyle = game.selected === i ? PALETTE.gold : PALETTE.mint;
        ctx.stroke();
      }
    }
  }

  crop(tile, x, y, size, alpha = 1) {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (tile.boost) {
      const aura = ctx.createRadialGradient(x, y, 3, x, y, size / 2);
      aura.addColorStop(0, '#fff4af');
      aura.addColorStop(.62, '#f4c868a6');
      aura.addColorStop(1, '#f4cb6400');
      ellipse(ctx, x, y, size / 2, size / 2, aura);
    }
    ctx.drawImage(sprite(tile.kind), x - size / 2, y - size / 2, size, size);
    if (tile.boost) {
      const bx = x + size * .28;
      const by = y - size * .28;
      ellipse(ctx, bx, by, size * .14, size * .14, '#ffe4a2');
      ctx.fillStyle = '#633a22';
      ctx.font = `bold ${Math.round(size * .22)}px system-ui`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(BOOSTERS[tile.boost].icon, bx, by);
    }
    ctx.restore();
  }

  tiles(game) {
    const { ctx, box: { x, y, frame, rim, step }, time } = this;
    const { motion } = game;
    const progress = motion ? Math.min(1, motion.age / motion.duration) : 0;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x + rim, y + rim, frame - rim * 2, frame - rim * 2, 10);
    ctx.clip();
    const moving = [];
    game.board.forEach((tile, index) => {
      if (!tile) return;
      const [cx, cy] = this.cell(index);
      if ((motion?.type === 'swap' || motion?.type === 'back') && (index === motion.a || index === motion.b)) {
        const [ox, oy] = this.cell(index === motion.a ? motion.b : motion.a);
        const ease = (1 - Math.cos(progress * Math.PI)) / 2;
        moving.push([tile, ox + (cx - ox) * ease, oy + (cy - oy) * ease, step * 1.1]);
        return;
      }
      const origin = motion?.falls?.get(index);
      const py = origin === undefined ? cy : cy + (origin - row(index)) * step * (1 - progress * progress);
      const sway = game.phase === 'title' && !reduced.matches ? Math.sin(time * 2.3 + row(index) * .7 + col(index) * 1.4) * 1.9 : 0;
      const lift = game.selected === index ? 2 : 0;
      this.crop(tile, cx, py + sway - lift, step * (lift ? 1.15 : 1.08), 1 - this.shuffle * .65);
    });
    for (const args of moving) this.crop(...args);
    if (motion?.type === 'harvest') {
      for (const tile of motion.taken) {
        if (game.board[tile.index]) continue;
        const [cx, cy] = this.cell(tile.index);
        this.crop(tile, cx, cy - progress * 7, step * (1.08 + progress * .35), (1 - progress) ** 2);
      }
    }
    ctx.restore();
  }

  effects(dt) {
    const { ctx, box: { frame, step } } = this;
    this.waves = this.waves.filter(wave => wave.life > 0);
    for (const wave of this.waves) {
      wave.life -= dt;
      const [x, y] = this.cell(wave.index);
      ctx.save();
      ctx.globalAlpha = Math.max(0, wave.life / .48);
      if (wave.boost === 'row') round(ctx, this.box.x, y - 3, frame, 6, 3, PALETTE.gold);
      else if (wave.boost === 'column') round(ctx, x - 3, this.box.y, 6, frame, 3, PALETTE.gold);
      else {
        ctx.beginPath();
        ctx.arc(x, y, 4 + (1 - ctx.globalAlpha) * step * (wave.boost === 'basket' ? 3 : 1.45), 0, TWO_PI);
        ctx.strokeStyle = PALETTE.gold;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      ctx.restore();
    }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 180 * dt;
      ctx.globalAlpha = Math.max(0, p.life / p.duration);
      if (p.star) star(ctx, p.x, p.y, p.size * 1.8, p.color);
      else ellipse(ctx, p.x, p.y, p.size, p.size * .72, p.color, p.life * 7);
    }
    this.popups = this.popups.filter(p => p.life > 0);
    for (const p of this.popups) {
      p.life -= dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, p.life * 2.4));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.font = `bold ${p.combo > 1 ? 22 : 18}px Georgia`;
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#25351e';
      ctx.fillStyle = PALETTE.gold;
      const label = p.combo > 1 ? `${p.combo}× combo  +${p.points}` : `+${p.points}`;
      const rise = reduced.matches ? 0 : (1.1 - p.life) * 43;
      const x = Math.min(this.box.x + frame - 75, Math.max(this.box.x + 75, p.x));
      ctx.strokeText(label, x, p.y - rise);
      ctx.fillText(label, x, p.y - rise);
    }
    ctx.globalAlpha = 1;
  }

  render(game, dt) {
    const { ctx } = this;
    this.time += dt;
    this.background();
    if (!this.box || this.box.frame < 30) return;
    ctx.save();
    if (this.shake > 0 && !reduced.matches) {
      const strength = this.shake * 16;
      ctx.translate(Math.sin(this.time * 128) * strength, Math.cos(this.time * 99) * strength * .55);
    }
    const effectTime = game.phase === 'paused' ? 0 : dt;
    this.shake = Math.max(0, this.shake - effectTime);
    this.shuffle = Math.max(0, this.shuffle - effectTime);
    this.bed(game);
    this.tiles(game);
    this.effects(effectTime);
    ctx.restore();
  }
}
