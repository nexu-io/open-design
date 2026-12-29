import { WORLD, COLORS, CATS } from './config.js';

const { width, height } = WORLD;
const { ink, cream, gold, mint, pink, blue } = COLORS;
const TAU = Math.PI * 2;

function ellipse(ctx, x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function shape(ctx, commands, color, outline, lineWidth = 2.5) {
  ctx.beginPath();
  for (const [method, ...args] of commands) ctx[method](...args);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

function line(ctx, points, color, size) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.strokeStyle = color;
  ctx.lineWidth = size;
  ctx.lineCap = 'round';
  ctx.stroke();
}

function gradient(ctx, from, to, top, bottom) {
  const paint = ctx.createLinearGradient(0, from, 0, to);
  paint.addColorStop(0, top);
  paint.addColorStop(1, bottom);
  return paint;
}

export function sparkle(ctx, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  shape(ctx, [['moveTo', 0, -size], ['quadraticCurveTo', size * .14, -size * .12, size * .72, 0],
    ['quadraticCurveTo', size * .14, size * .12, 0, size], ['quadraticCurveTo', -size * .14, size * .12, -size * .72, 0],
    ['quadraticCurveTo', -size * .14, -size * .12, 0, -size]], color);
  ctx.restore();
}

export function paintCat(ctx, cat) {
  const fur = gradient(ctx, -35, 38, cat.fur, cat.shade);
  const light = gradient(ctx, -10, 29, '#fff7e5', '#ffd5ac');
  if (cat.id === 'comet') {
    ['#ff7896', '#ffcb6f', '#76efd0', '#91a8ff'].forEach((color, i) => {
      line(ctx, [[-63, 8 + i * 4], [-40, 3 + i * 4], [-24, 8 + i * 4]], color, 5);
    });
  }
  shape(ctx, [['moveTo', 24, 27], ['bezierCurveTo', 56, 36, 62, 11, 50, 6], ['quadraticCurveTo', 43, 3, 43, 14],
    ['quadraticCurveTo', 41, 22, 24, 18]], fur, ink, 3.3);
  shape(ctx, [['moveTo', -25, 21], ['quadraticCurveTo', 0, 7, 24, 22], ['quadraticCurveTo', 33, 44, 15, 45],
    ['lineTo', -15, 45], ['quadraticCurveTo', -33, 42, -25, 21]], fur, ink, 3.4);
  ellipse(ctx, 0, 33, 15, 8, light);
  for (const foot of [-14, 14]) {
    ellipse(ctx, foot, 43, 10, 6, ink);
    ellipse(ctx, foot, 41, 8, 5, light);
    line(ctx, [[foot - 3, 43], [foot - 3, 45]], '#b77878', 1);
  }
  shape(ctx, [['moveTo', -33, -12], ['quadraticCurveTo', -43, -36, -37, -43], ['quadraticCurveTo', -33, -49, -12, -30],
    ['quadraticCurveTo', 1, -33, 13, -30], ['quadraticCurveTo', 33, -48, 38, -43], ['quadraticCurveTo', 44, -37, 34, -12],
    ['quadraticCurveTo', 47, 4, 34, 18], ['quadraticCurveTo', 18, 32, 0, 29], ['quadraticCurveTo', -22, 32, -37, 17],
    ['quadraticCurveTo', -47, 5, -33, -12]], fur, ink, 3.8);
  for (const face of [-1, 1]) {
    ctx.save();
    ctx.scale(face, 1);
    shape(ctx, [['moveTo', 21, -28], ['quadraticCurveTo', 33, -39, 35, -38], ['quadraticCurveTo', 37, -34, 31, -21]], '#f38b9d');
    ellipse(ctx, 16, -4, 7, 9.5, ink);
    ellipse(ctx, 14, -7, 2.5, 3, '#fff7e7');
    ellipse(ctx, 18, 0, 1.3, 1.6, '#fff7e7');
    ellipse(ctx, 27, 8, 7.5, 4.5, '#ff8993');
    ellipse(ctx, 27, 6.7, 4, 1.1, '#ffb4ae');
    line(ctx, [[30, 9], [43, 6]], '#573551', 1.3);
    line(ctx, [[30, 13], [43, 15]], '#573551', 1.3);
    if (cat.id === 'crying') {
      shape(ctx, [['moveTo', 21, 4], ['quadraticCurveTo', 30, 15, 27, 18], ['quadraticCurveTo', 21, 24, 18, 17],
        ['quadraticCurveTo', 17, 14, 21, 4]], '#4e9cfa', '#d5f7ff', 1);
    }
    ctx.restore();
  }
  ellipse(ctx, -6, 11, 10, 7, light);
  ellipse(ctx, 6, 11, 10, 7, light);
  if (cat.id === 'boba') {
    ellipse(ctx, 0, 13, 9, 10, ink);
    ellipse(ctx, 1, 18, 5, 3, pink);
  } else {
    ctx.beginPath();
    ctx.moveTo(-8, 10);
    ctx.quadraticCurveTo(-5, 15, 0, 10);
    ctx.quadraticCurveTo(5, 15, 8, 10);
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#603952';
    ctx.stroke();
  }
  shape(ctx, [['moveTo', -4, 6], ['quadraticCurveTo', 0, 4, 4, 6], ['quadraticCurveTo', 3, 10, 0, 10],
    ['quadraticCurveTo', -3, 10, -4, 6]], '#79435b');
  for (let i = -1; i < 2; i++) line(ctx, [[i * 8, -28], [i * 6, -20 + Math.abs(i) * 2]], cat.shade, 3);
  ctx.save();
  ctx.rotate(-.26);
  ellipse(ctx, -23, -25, 6, 2, '#fff2caaf');
  ctx.restore();
  if (cat.id === 'banana') {
    shape(ctx, [['moveTo', -17, -27], ['quadraticCurveTo', -16, -47, 13, -45], ['quadraticCurveTo', 2, -41, 4, -29],
      ['quadraticCurveTo', -1, -20, -17, -27]], '#fff08a', '#ad633e', 2);
    line(ctx, [[8, -44], [15, -47]], '#6f624a', 3);
  }
  if (cat.id === 'comet') sparkle(ctx, 27, -26, 7, '#ffe98c');
  const collar = cat.id === 'miso' ? '#ec6886' : cat.shade;
  shape(ctx, [['moveTo', -19, 24], ['quadraticCurveTo', 0, 31, 19, 24], ['quadraticCurveTo', 8, 38, -15, 32]], collar, ink, 1.6);
  ellipse(ctx, 1, 33, 5.5, 5.5, ink);
  ellipse(ctx, 1, 32.5, 4.1, 4.1, gold);
  ellipse(ctx, 0, 31, 1.4, 1, cream);
}

function load(url) {
  const image = new Image();
  image.src = url;
  return image;
}

function ready(image) { return image?.complete && image.naturalWidth > 0; }

function drawCat(ctx, cat, sprite, x, y, scale, face, angle) {
  ellipse(ctx, x, y + 45 * scale, 34 * scale, 8 * scale, '#1d132c73');
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale * face, scale);
  if (ready(sprite)) ctx.drawImage(sprite, -70, -55, 140, 110);
  else paintCat(ctx, cat);
  ctx.restore();
}

function drawFoe(ctx, foe, time) {
  const { x, y, radius: r, color, kind, seed } = foe;
  const bob = Math.sin(time * (kind === 'runner' ? 14 : 8) + seed);
  ellipse(ctx, x, y + r * .78, r, r * .27, '#1c142c70');
  ctx.save();
  ctx.translate(x, y + bob * 1.7);
  ctx.scale(r / 16, r / 16);
  const fill = gradient(ctx, -16, 16, foe.hit ? '#fff6dd' : color, '#704875');
  const ears = kind === 'runner' ? 19 : 13;
  shape(ctx, [['moveTo', -15, 5], ['quadraticCurveTo', -19, -1, -13, -7], ['quadraticCurveTo', -15, -ears, -10, -ears],
    ['lineTo', -4, -10], ['quadraticCurveTo', 1, -12, 5, -10], ['lineTo', 10, -ears], ['quadraticCurveTo', 15, -ears, 13, -7],
    ['quadraticCurveTo', 22, 4, 13, 11], ['quadraticCurveTo', 1, 18, -12, 12],
    ['quadraticCurveTo', -16, 10, -15, 5]], fill, ink, 2.3);
  if (kind === 'shell' || kind === 'elite') {
    line(ctx, [[-11, -7], [-3, -9], [8, -8]], '#fff6dca0', 2);
    ellipse(ctx, 0, -8, 3.5, 3, kind === 'shell' ? mint : gold);
  }
  if (kind === 'boss') {
    shape(ctx, [['moveTo', -8, -10], ['lineTo', -10, -22], ['lineTo', -4, -18], ['lineTo', 0, -25],
      ['lineTo', 5, -18], ['lineTo', 10, -22], ['lineTo', 8, -10]], gold, ink, 1.7);
    ellipse(ctx, 0, -16, 2, 2.4, pink);
  }
  ellipse(ctx, -6, 0, 2.3, 3.25, ink);
  ellipse(ctx, 6, 0, 2.3, 3.25, ink);
  ellipse(ctx, -6.6, -.7, .65, .8, cream);
  ellipse(ctx, 5.4, -.7, .65, .8, cream);
  ellipse(ctx, 0, 6, kind === 'boss' ? 4 : 2.1, 2, ink);
  ctx.restore();
}

function diamond(ctx, x, y, size, color, highlight) {
  shape(ctx, [['moveTo', x, y - size], ['lineTo', x + size * .63, y - size * .22],
    ['lineTo', x, y + size], ['lineTo', x - size * .63, y - size * .22]], color, '#2c2948', 1);
  shape(ctx, [['moveTo', x, y - size * .79], ['lineTo', x + size * .39, y - size * .23],
    ['lineTo', x, y + size * .63]], highlight);
}

const MOTES = Array.from({ length: 39 }, (_, i) => ({
  x: (37 + i * 67.87) % width, y: (61 + i * 47.57) % height,
  r: .65 + (i * .73 % 2), seed: i * 1.7,
}));

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = load('./assets/bg.jpg');
    this.cats = {};
    this.spark = null;
    this.effects = [];
    this.shake = 0;
    this.clock = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * ratio));
    this.canvas.height = Math.max(1, Math.round(rect.height * ratio));
  }

  backgroundLayer(game, menu) {
    const ctx = this.ctx;
    const bg = this.background;
    const ratio = this.canvas.width / this.canvas.height;
    ctx.fillStyle = gradient(ctx, 0, height, '#28254f', game.stage.tint);
    ctx.fillRect(0, 0, width, height);
    if (ready(bg)) {
      const sourceW = Math.min(bg.naturalWidth, bg.naturalHeight * ratio);
      const sourceH = Math.min(bg.naturalHeight, bg.naturalWidth / ratio);
      ctx.drawImage(bg, (bg.naturalWidth - sourceW) / 2, (bg.naturalHeight - sourceH) / 2, sourceW, sourceH, 0, 0, width, height);
    }
    ctx.fillStyle = game.stage.tint + (menu ? '30' : '94');
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = gradient(ctx, 100, height, '#21173410', menu ? '#39234e61' : '#241a36dd');
    ctx.fillRect(0, 0, width, height);
    if (!menu) this.arenaLines();
    for (const mote of MOTES) {
      const y = (mote.y - this.clock * (menu ? 9 : 4) % height + height) % height;
      const x = mote.x + 6 * Math.sin(this.clock + mote.seed);
      ctx.globalAlpha = .20 + .17 * Math.sin(this.clock * 2 + mote.seed);
      if (mote.r > 1.9) sparkle(ctx, x, y, mote.r * 2, cream);
      else ellipse(ctx, x, y, mote.r, mote.r, cream);
    }
    ctx.globalAlpha = 1;
  }

  arenaLines() {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(9, 10, width - 18, height - 20, 27);
    ctx.clip();
    ctx.strokeStyle = '#fff4dd22';
    ctx.lineWidth = 1;
    ctx.stroke();
    for (let y = 40; y < height; y += 44) {
      for (let x = 25; x < width; x += 34) ellipse(ctx, x + (y % 3) * 5, y, 1, 1, '#fff8dc30');
    }
    ctx.restore();
  }

  titleScene(game) {
    const ctx = this.ctx;
    const t = this.clock;
    const x = width / 2;
    const y = height * .47;
    const halo = ctx.createRadialGradient(x, y + 7, 16, x, y + 7, 122);
    halo.addColorStop(0, '#ffe6a5bd');
    halo.addColorStop(.58, '#ffd08935');
    halo.addColorStop(1, '#ffb67d00');
    ellipse(ctx, x, y + 7, 122, 122, halo);
    ellipse(ctx, x, y + 111, 104, 17, '#241933b3');
    ellipse(ctx, x, y + 105, 91, 10, '#ffe2a33c');
    ctx.save();
    ctx.translate(x, y + 13);
    ctx.rotate(-.32);
    ctx.beginPath();
    ctx.ellipse(0, 0, 141, 48, 0, Math.PI, TAU);
    ctx.strokeStyle = '#ffe3ae90';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.restore();
    for (const [offsetX, offsetY, size, seed] of [[-118, -22, 17, 1], [109, 13, 21, 2], [-91, 70, 14, 3]]) {
      drawFoe(ctx, { x: x + offsetX, y: y + offsetY, radius: size, color: [null, '#c39ce5', '#ff997d', '#88dcce'][seed], kind: seed === 3 ? 'shell' : 'puff', seed }, t);
    }
    for (const [sx, sy, size] of [[-120, -53, 13], [109, -43, 10], [82, -83, 7], [-86, 38, 7], [105, 62, 8]]) {
      const glow = .82 + .18 * Math.sin(t * 2.3 + sx);
      sparkle(ctx, x + sx, y + sy + Math.sin(t + sx) * 3, size * glow, cream);
    }
    drawCat(ctx, game.cat, this.cats[game.cat.id], x, y + 9 + Math.sin(t * 2.8) * 5, 1.8, 1, Math.sin(t * 1.8) * .048);
    ctx.save();
    ctx.translate(x, y + 13);
    ctx.rotate(-.32);
    ctx.beginPath();
    ctx.ellipse(0, 0, 141, 48, 0, .04, 2.83);
    ctx.strokeStyle = '#ffe3aeae';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.restore();
    diamond(ctx, x + 70, y + 44 + Math.sin(t * 2) * 4, 11, mint, '#e9ffdf');
    diamond(ctx, x - 95, y - 42 + Math.sin(t * 2 + 2) * 4, 8, pink, cream);
  }

  gameplay(game) {
    const ctx = this.ctx;
    const t = game.time;
    for (const gem of game.gems) {
      const y = gem.y + Math.sin(t * 5 + gem.x) * 1.5;
      ellipse(ctx, gem.x, y + 7, 5, 2, '#23163365');
      diamond(ctx, gem.x, y, gem.xp > 1 ? 8 : 5.5, gem.xp > 1 ? blue : mint, '#e9ffdf');
    }
    for (const foe of game.foes) drawFoe(ctx, foe, t);
    for (const shot of game.shots) {
      const color = shot.evolved ? mint : gold;
      line(ctx, [[shot.x - shot.vx * .034, shot.y - shot.vy * .034], [shot.x, shot.y]], color + '88', 4);
      sparkle(ctx, shot.x, shot.y, shot.evolved ? 7 : 5.5, color);
      ellipse(ctx, shot.x, shot.y, 2.4, 2.4, cream);
    }
    for (const bell of game.revolve()) {
      ellipse(ctx, bell.x, bell.y, bell.r * 1.45, bell.r * 1.45, '#84ecc542');
      ellipse(ctx, bell.x, bell.y, bell.r, bell.r, ink);
      ellipse(ctx, bell.x, bell.y - 1, bell.r - 1.4, bell.r - 1.4, gradient(ctx, bell.y - bell.r, bell.y + bell.r, cream, mint));
      line(ctx, [[bell.x - 4, bell.y + 2], [bell.x + 4, bell.y + 2]], '#3d797e', 1.7);
    }
    const p = game.player;
    if (p.invulnerable > 0) ctx.globalAlpha = .68 + .32 * Math.abs(Math.cos(t * 26));
    ellipse(ctx, p.x, p.y + 13, 17, 5, '#ffd8a264');
    drawCat(ctx, game.cat, this.cats[game.cat.id], p.x, p.y - 4 + Math.sin(t * (p.moving ? 15 : 5)) * (p.moving ? 2 : .6), .36, p.face, p.moving ? Math.sin(t * 15) * .07 : 0);
    ctx.globalAlpha = 1;
  }

  consume(events) {
    for (const event of events) {
      const { type, color, x, y } = event;
      if (type === 'start') {
        this.effects = [];
        this.shake = 0;
      } else if (type === 'hit') {
        if (!this.reduced && Math.random() < .36) this.burst(x, y, cream, 2, 54);
      } else if (type === 'kill' || type === 'bossDown') {
        const boss = type === 'bossDown';
        this.burst(x, y, color, boss ? 30 : 8, boss ? 180 : 96);
        const combo = event.combo > 0 && event.combo % 5 === 0;
        this.popup(x, y, combo ? event.combo + '× COMBO' : '+' + event.points, combo ? gold : cream, combo ? 17 : 11);
        if (combo || boss) this.shake = boss ? 8 : 3;
      } else if (type === 'gem') {
        this.burst(x, y, mint, Math.min(6, event.amount + 1), 59);
      } else if (type === 'hurt' || type === 'dash') {
        this.burst(x, y, type === 'hurt' ? pink : blue, 9, 95);
        this.shake = type === 'hurt' ? 6 : 2.5;
      } else if (type === 'pulse') {
        this.effects.push({ kind: 'ring', x, y, life: .4, max: .4, radius: event.radius, color });
      } else if (type === 'boss' || type === 'level' || type === 'evolve') {
        this.burst(x, y, gold, 18, 116);
        if (type !== 'level') this.popup(width / 2, type === 'boss' ? y : y - 23, event.name, gold, 17, 1.45);
      }
    }
    if (this.effects.length > 200) this.effects.splice(0, this.effects.length - 200);
  }

  burst(x, y, color, count, power) {
    if (this.reduced) count = Math.min(count, 3);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = power * (.3 + Math.random() * .7);
      const life = .22 + Math.random() * .34;
      this.effects.push({ kind: 'spark', x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life, size: 2 + Math.random() * 4, color });
    }
  }

  popup(x, y, text, color, size, life = .74) {
    this.effects.push({ kind: 'text', x: Math.max(41, Math.min(width - 41, x)), y: Math.max(33, y - 9), text, color, size, life, max: life, vy: -27 });
  }

  effectsLayer(dt) {
    const ctx = this.ctx;
    for (const item of this.effects) {
      item.life -= dt;
      if (item.life <= 0) continue;
      const age = item.life / item.max;
      ctx.globalAlpha = Math.min(1, age * 2.8);
      if (item.kind === 'ring') {
        ctx.beginPath();
        ctx.arc(item.x, item.y, item.radius * (.18 + .82 * (1 - age ** 2)), 0, TAU);
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 1 + 6 * age;
        ctx.stroke();
      } else if (item.kind === 'text') {
        item.y += item.vy * dt;
        ctx.font = '900 ' + item.size + 'px system-ui';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = ink;
        ctx.strokeText(item.text, item.x, item.y);
        ctx.fillStyle = item.color;
        ctx.fillText(item.text, item.x, item.y);
      } else {
        item.x += item.vx * dt;
        item.y += item.vy * dt;
        item.vy += dt * 65;
        sparkle(ctx, item.x, item.y, item.size * age, item.color);
        if (item.size > 4 && ready(this.spark)) {
          const size = item.size * age * 3;
          ctx.drawImage(this.spark, item.x - size / 2, item.y - size / 2, size, size);
        }
      }
    }
    ctx.globalAlpha = 1;
    this.effects = this.effects.filter(item => item.life > 0);
  }

  draw(game, dt, stick) {
    const ctx = this.ctx;
    this.clock += this.reduced ? dt * .35 : dt;
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    const menu = game.phase === 'title';
    this.backgroundLayer(game, menu);
    if (menu) {
      this.titleScene(game);
      return;
    }
    ctx.save();
    if (this.shake > .1 && !this.reduced) ctx.translate(Math.random() * this.shake - this.shake / 2, Math.random() * this.shake - this.shake / 2);
    this.shake *= Math.max(0, 1 - dt * 13);
    this.gameplay(game);
    this.effectsLayer(dt);
    ctx.restore();
    if (stick && game.phase === 'playing') {
      ellipse(ctx, stick.x, stick.y, 36, 36, '#281c40aa');
      ellipse(ctx, stick.x, stick.y, 29, 29, '#fff4dd21');
      ellipse(ctx, stick.x + stick.dx * 28, stick.y + stick.dy * 28, 13, 13, '#fff1cde5');
    }
  }
}
