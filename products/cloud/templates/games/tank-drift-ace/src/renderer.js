import { FIELD, PALETTE } from './config.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;
const number = (i) => ((Math.sin(i * 78.233 + 15.17) * 43758.5453) % 1 + 1) % 1;
const between = (min, max) => min + Math.random() * (max - min);

function paint(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function polygon(ctx, points, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function line(ctx, points, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.lineWidth = 1;
}

function circle(ctx, x, y, r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x1, y1, x2, y2, colors) {
  const fill = ctx.createLinearGradient(x1, y1, x2, y2);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function halo(ctx, x, y, radius, color) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, color);
  fill.addColorStop(1, 'transparent');
  circle(ctx, x, y, radius, fill);
}

function backdrop(ctx, image, title) {
  ctx.fillStyle = gradient(ctx, 0, 0, 90, H, ['#101c28', '#754936', '#161923']);
  ctx.fillRect(0, 0, W, H);
  if (image.naturalWidth) {
    const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
  }
  ctx.fillStyle = title
    ? gradient(ctx, 0, 0, 0, H, ['#10151fea', '#10151f24', '#16182033', '#10121bf5'])
    : gradient(ctx, 0, 0, 0, H, ['#0c111beb', '#10132128', '#10131bdc']);
  ctx.fillRect(0, 0, W, H);
}

function terrain(ctx, accent) {
  const { left, right, top, bottom } = FIELD;
  const border = [[left + 15, top], [right - 15, top], [right, top + 15], [right, bottom - 15],
    [right - 15, bottom], [left + 15, bottom], [left, bottom - 15], [left, top + 15]];
  ctx.save();
  ctx.shadowColor = '#090b10';
  ctx.shadowBlur = 17;
  polygon(ctx, border, '#191b24');
  ctx.restore();
  polygon(ctx, border, gradient(ctx, 0, top, W, bottom, ['#252839ed', '#2f2930ee', '#22262fec']), '#98736480');
  ctx.save();
  ctx.clip();
  halo(ctx, 56, 167, 165, accent + '38');
  halo(ctx, 327, 495, 220, '#8076b333');
  for (let x = 20; x < right; x += 28) line(ctx, [[x, top], [x, bottom]], '#e8caab0c');
  for (let y = 112; y < bottom; y += 28) line(ctx, [[left, y], [right, y]], '#e8caab10');
  paint(ctx, 176, top + 2, 38, bottom - top - 4, 0, '#e6bb7d07');
  for (let y = top + 17; y < bottom - 6; y += 26) {
    line(ctx, [[195, y], [195, y + 8]], '#ffd49445', 1.6);
    line(ctx, [[24, y], [34, y - 9]], '#ffbc763e', 2);
    line(ctx, [[356, y], [366, y - 9]], '#ffbc763e', 2);
  }
  for (let i = 0; i < 510; i++) {
    const x = left + number(i) * (right - left);
    const y = top + number(i + 600) * (bottom - top);
    ctx.fillStyle = i % 2 ? '#f9d9bc19' : '#090d154d';
    ctx.fillRect(x, y, 1 + number(i + 90) * 3, .6 + number(i + 50) * 1.5);
  }
  for (let i = 0; i < 19; i++) {
    const x = 36 + number(i + 211) * 286;
    const y = 128 + number(i + 713) * 455;
    line(ctx, [[x, y], [x + 6, y + 3], [x + 10, y + 2], [x + 20, y + 7]], '#0c101b6b');
  }
  ctx.restore();
  for (const [x, y, sx, sy] of [[left, top, 1, 1], [right, top, -1, 1], [left, bottom, 1, -1], [right, bottom, -1, -1]]) {
    line(ctx, [[x, y + sy * 30], [x, y + sy * 15], [x + sx * 15, y], [x + sx * 30, y]], accent, 2);
  }
  circle(ctx, 195, 570, 27, '#98efab13');
  ctx.strokeStyle = '#98efab45';
  ctx.stroke();
}

function wall(ctx, item) {
  const { x, y, w, h } = item;
  const [dark, mid, light] = PALETTE.cover;
  ctx.save();
  ctx.translate(x, y);
  paint(ctx, -w / 2 - 3, -h / 2 + 6, w + 6, h + 7, 5, '#0a0b12a6');
  paint(ctx, -w / 2, -h / 2, w, h + 3, 3, dark, '#1a1720');
  paint(ctx, -w / 2 + 2, -h / 2 + 2, w - 4, h - 4, 2,
    gradient(ctx, 0, -h / 2, 0, h / 2, [light, mid, dark]), '#d5b59552');
  const columns = Math.max(1, Math.round(w / 24));
  const rows = Math.max(1, Math.round(h / 24));
  for (let col = 0; col < columns; col++) {
    for (let row = 0; row < rows; row++) {
      const left = -w / 2 + 4 + col * (w - 8) / columns;
      const top = -h / 2 + 4 + row * (h - 8) / rows;
      const span = (w - 8) / columns;
      const height = (h - 8) / rows;
      paint(ctx, left + 1, top + 1, span - 2, height - 2, 1, '#1e1a221c', '#ebcb9f36');
      line(ctx, [[left + 3, top + height - 4], [left + span - 4, top + 3]], '#211c255d', 2);
      circle(ctx, left + 4, top + 4, 1, '#ffdca186');
    }
  }
  if (item.hp / item.maxHp < .8) {
    line(ctx, [[-w / 2, 0], [-w / 4, -4], [0, 3], [w / 8, -3], [w / 3, h / 2]], '#1a151c', 2);
  }
  ctx.restore();
}

function tank(ctx, actor, size = actor.radius / 15, shadow = true) {
  const { x, y, hull, aim, recoil = 0 } = actor;
  const type = actor.type ?? 'player';
  const [dark, mid, light] = PALETTE[type];
  const fixed = type === 'turret' || type === 'mortar';
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  if (shadow) {
    ctx.save();
    ctx.scale(1.05, .86);
    halo(ctx, 3, 7, 29, '#06080ecb');
    ctx.restore();
  }
  ctx.save();
  ctx.rotate(hull);
  if (fixed) {
    polygon(ctx, [[-16, -10], [-10, -16], [10, -16], [16, -10], [16, 10], [10, 16], [-10, 16], [-16, 10]],
      gradient(ctx, -10, -14, 8, 15, ['#817c8a', '#41404e', '#1d1e28']), '#181822');
    circle(ctx, 0, 0, 12, '#191b25');
    for (const [a, b] of [[-10, -10], [10, -10], [-10, 10], [10, 10]]) circle(ctx, a, b, 1.6, '#c7a699');
  } else {
    for (const yTread of [-15, 8]) {
      paint(ctx, -17, yTread, 34, 7, 2.5,
        gradient(ctx, 0, yTread, 0, yTread + 7, ['#4c515b', '#1a1e24', '#0c1017']), '#0c1117');
      for (let i = -13; i <= 13; i += 4.3) {
        line(ctx, [[i, yTread + 1], [i - 1, yTread + 5.5]], '#a7acb17d', .75);
      }
    }
    polygon(ctx, [[-15, -9], [10, -11], [17, -6], [17, 6], [10, 11], [-15, 9]],
      gradient(ctx, 0, -11, 3, 11, [light, mid, dark]), dark);
    polygon(ctx, [[-13, -6], [9, -8], [14, -5], [14, 5], [8, 8], [-13, 6]], dark, light + '66');
    line(ctx, [[-11, -7], [8, -9], [14, -5]], light);
    for (let i = -11; i < -5; i += 2) line(ctx, [[i, -4], [i, 4]], light + '80', .75);
    for (const yLight of [-6.5, 6.5]) {
      paint(ctx, 13, yLight - 1, 3, 2, .6, type === 'player' ? '#e5ffb2' : '#ffad7d');
    }
  }
  ctx.restore();
  ctx.rotate(aim);
  ctx.translate(-recoil * 3.5, 0);
  const barrelEnd = type === 'mortar' ? 16 : 24;
  for (const offset of actor.twin || type === 'heavy' ? [-4.4, 4.4] : [0]) {
    const gauge = type === 'mortar' ? 9 : 4.8;
    paint(ctx, 3, offset - gauge / 2, barrelEnd - 3, gauge, 1.2,
      gradient(ctx, 0, offset - gauge / 2, 0, offset + gauge / 2, [light, mid, dark]), dark);
    paint(ctx, barrelEnd - 4, offset - gauge / 2 - .7, 4, gauge + 1.4, .8, mid, light + 'a0');
    line(ctx, [[barrelEnd - 1, offset - gauge / 3], [barrelEnd - 1, offset + gauge / 3]], '#171b20');
  }
  polygon(ctx, [[-10, -5], [-5, -8], [5, -8], [10, -4], [10, 4], [5, 8], [-5, 8], [-10, 5]],
    actor.flash > 0 ? '#fff2ce' : gradient(ctx, 0, -9, 4, 9, [light, mid, dark]), dark);
  line(ctx, [[-8, -4], [-4, -6.5], [4, -6.5], [7, -4.5]], light);
  circle(ctx, -2.3, 0, 3.7, dark);
  circle(ctx, -2.3, -.6, 2.4, mid);
  line(ctx, [[-4, -.8], [-.5, -.8]], light, .75);
  paint(ctx, 3, -1, 4, 2, .6, type === 'player' ? '#e6ffd2' : '#ffe7c2');
  ctx.restore();

  if (actor.shield > 0) {
    ctx.beginPath();
    ctx.arc(x, y, 22, 0, TAU);
    ctx.strokeStyle = '#c8ffb4a0';
    ctx.stroke();
  }
  if (actor.type && actor.hp < actor.maxHp) {
    const bar = actor.radius * 1.55;
    paint(ctx, x - bar / 2, y - actor.radius - 10, bar, 3, 1.5, '#0b0d16c9');
    paint(ctx, x - bar / 2, y - actor.radius - 10, bar * actor.hp / actor.maxHp, 3, 1.5, light);
  }
}

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.scenery = document.createElement('canvas');
    this.scenery.width = W * 2;
    this.scenery.height = H * 2;
    this.background.onload = () => { this.sceneryTag = ''; };
    this.background.src = './assets/bg.jpg';
    this.reducedMotion = reducedMotion;
    this.time = 0;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.labels = [];
    this.rings = [];
    this.shake = 0;
    this.trailClock = 0;
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(box.width * dpr));
    this.canvas.height = Math.max(1, Math.round(box.height * dpr));
  }

  burst(x, y, colors, count, speed, angle, spread = TAU) {
    for (let n = 0; n < count && this.particles.length < 410; n++) {
      const heading = (angle ?? 0) + between(-spread / 2, spread / 2);
      const velocity = between(speed * .26, speed);
      const life = between(.19, .57);
      this.particles.push({
        x, y, vx: Math.cos(heading) * velocity, vy: Math.sin(heading) * velocity,
        life, maxLife: life, r: between(1, count > 16 ? 4 : 2.3), color: colors[n % colors.length],
      });
    }
  }

  effects(game, dt, events) {
    const paused = game.phase === 'paused';
    if (!paused) this.time += dt;
    for (const event of events) {
      const { type, x, y } = event;
      const gold = ['#fff1ae', '#ffad55', '#ff734a'];
      if (type === 'cannon' || type === 'enemyShot') {
        const colors = type === 'cannon' ? ['#f5ffc2', '#abed98', '#ffce72'] : gold;
        this.burst(x, y, colors, event.twin ? 10 : 5, 92, event.angle, 1.1);
        this.rings.push({ x, y, r: 12, life: .13, maxLife: .13, color: colors[0] });
      }
      if (type === 'chip' || type === 'debris') this.burst(x, y, event.metal ? gold :
        ['#dfba91', '#9b817a', '#f1d5a7'], type === 'debris' ? 20 : 6, 98);
      if (['destroy', 'blast', 'hurt', 'loss', 'upgrade'].includes(type)) {
        const colors = type === 'upgrade' ? ['#dbffb9', '#89eab0', '#b8ffd5'] : gold;
        const large = type === 'blast' || type === 'loss';
        this.burst(x, y, colors, large ? 32 : 21, large ? 195 : 138);
        this.burst(x, y, ['#514655', '#8b6460', '#372d42'], 16, 58);
        this.rings.push({ x, y, r: large ? 57 : 32, life: .42, maxLife: .42, color: colors[1] });
        this.shake = Math.max(this.shake, large ? 8 : type === 'upgrade' ? 0 : 4);
      }
      if (event.text) this.labels.push({ x, y, text: event.text, life: type === 'wave' ? 1.5 : .95,
        color: type === 'upgrade' ? '#c5ffc5' : '#ffe0af', banner: type === 'wave' });
    }
    if (paused) return;
    this.shake *= Math.exp(-11 * dt);
    const p = game.player;
    this.trailClock -= dt;
    if (this.trailClock <= 0 && game.phase === 'playing' && Math.hypot(p.vx, p.vy) > 75) {
      this.trailClock = .046;
      for (const offset of [-10, 10]) {
        const x = p.x - Math.cos(p.hull) * 12 - Math.sin(p.hull) * offset;
        const y = p.y - Math.sin(p.hull) * 12 + Math.cos(p.hull) * offset;
        this.burst(x, y, ['#a48b8155', '#a3a3a048'], 3, 37, p.hull + Math.PI, .6);
      }
    }
    for (const item of this.particles) {
      item.x += item.vx * dt;
      item.y += item.vy * dt;
      item.vx *= Math.exp(-3 * dt);
      item.vy *= Math.exp(-3 * dt);
    }
    for (const group of [this.particles, this.labels, this.rings]) {
      for (let i = group.length - 1; i >= 0; i--) {
        group[i].life -= dt;
        if (group[i].life <= 0) group.splice(i, 1);
      }
    }
  }

  title(ctx, game) {
    const t = this.reducedMotion.matches ? 0 : this.time;
    const accent = game.sector.accent;
    halo(ctx, 193, 327, 145, accent + '56');
    ctx.save();
    ctx.translate(195, 318);
    ctx.scale(1, .68);
    for (const [radius, color] of [[94, accent + '55'], [111, accent + '35'], [133, accent + '48']]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, radius, radius, 0, 0, TAU);
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    for (let i = 0; i < 40; i++) {
      const a = i * TAU / 40;
      const r = i % 5 ? 6 : 12;
      line(ctx, [[Math.cos(a) * 135, Math.sin(a) * 135],
        [Math.cos(a) * (135 + r), Math.sin(a) * (135 + r)]], accent + '70', i % 5 ? 1 : 2);
    }
    ctx.rotate(t * .42);
    ctx.beginPath();
    ctx.arc(0, 0, 132, 0, 1.02);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.scale(1, .66);
    for (let i = 0; i < 5; i++) {
      halo(ctx, 125 + i * 36, 510 + Math.sin(i) * 18, 56, '#0e101ba8');
    }
    ctx.restore();
    tank(ctx, { x: 194, y: 318 + Math.sin(t * 1.9) * 4, hull: .55 + Math.sin(t * .72) * .13,
      aim: -.56 + Math.sin(t * .88) * .15, twin: true }, 4.2);
    for (let i = 0; i < 35; i++) {
      const x = (number(i + 91) * W + t * (4 + number(i + 41) * 10)) % W;
      const y = 198 + ((number(i + 133) * 239 - t * (8 + number(i + 27) * 15)) % 239 + 239) % 239;
      const size = number(i + 7) * 1.7 + .3;
      ctx.globalAlpha = .2 + number(i + 153) * .6;
      circle(ctx, x, y, size, accent);
    }
    ctx.globalAlpha = 1;
  }

  combat(ctx, game, joystick) {
    for (const item of game.cover) wall(ctx, item);
    for (const mortar of game.mortars) {
      const progress = mortar.time / mortar.duration;
      const pulse = .65 + .35 * Math.sin(progress * (16 + progress * 13));
      circle(ctx, mortar.x, mortar.y, mortar.radius, '#f7654840');
      ctx.strokeStyle = '#ffa47c77';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(mortar.x, mortar.y, mortar.radius - 2, -Math.PI / 2, -Math.PI / 2 + progress * TAU);
      ctx.strokeStyle = '#ffac78';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.lineWidth = 1;
      line(ctx, [[mortar.x - 8, mortar.y], [mortar.x + 8, mortar.y]], '#ffcf99', 1.5);
      line(ctx, [[mortar.x, mortar.y - 8], [mortar.x, mortar.y + 8]], '#ffcf99', 1.5);
      const x = mortar.fromX + (mortar.x - mortar.fromX) * progress;
      const y = mortar.fromY + (mortar.y - mortar.fromY) * progress - Math.sin(progress * Math.PI) * 100;
      ctx.globalAlpha = pulse;
      halo(ctx, x, y, 15, '#ec98ffba');
      circle(ctx, x, y, 3 + progress * 2, '#fbceff');
      ctx.globalAlpha = 1;
    }
    for (const pickup of game.pickups) {
      const y = pickup.y + Math.sin(this.time * 5) * 3;
      const color = pickup.kind === 'twin' ? '#ffd578' : '#9cf6ad';
      halo(ctx, pickup.x, y, 28, color + '59');
      ctx.save();
      ctx.translate(pickup.x, y);
      polygon(ctx, [[0, -13], [13, 0], [0, 13], [-13, 0]], '#242d2e', color);
      if (pickup.kind === 'twin') {
        for (const x of [-3, 2]) line(ctx, [[x - 2, 5], [x + 2, -5]], color, 2.7);
      } else {
        line(ctx, [[-5, 0], [5, 0]], color, 2);
        line(ctx, [[0, -5], [0, 5]], color, 2);
      }
      ctx.restore();
    }
    for (const enemy of game.enemies) tank(ctx, enemy);
    if (game.player.hp > 0) tank(ctx, game.player);
    for (const shot of game.shots) {
      const color = shot.friendly ? '#d6fba4' : '#ff9a76';
      const angle = Math.atan2(shot.vy, shot.vx);
      const tail = shot.friendly ? 17 : 12;
      line(ctx, [[shot.x - Math.cos(angle) * tail, shot.y - Math.sin(angle) * tail], [shot.x, shot.y]],
        color + 'a0', 2.6);
      halo(ctx, shot.x, shot.y, 8, color + '9f');
      circle(ctx, shot.x, shot.y, shot.friendly ? 2.1 : 2.9, '#fff0bf');
    }
    for (const ring of this.rings) {
      const progress = 1 - ring.life / ring.maxLife;
      ctx.globalAlpha = (1 - progress) * .7;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, ring.r * (.2 + .8 * progress), 0, TAU);
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 2.4 - progress * 1.7;
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    for (const spark of this.particles) {
      ctx.globalAlpha = spark.life / spark.maxLife;
      line(ctx, [[spark.x, spark.y], [spark.x - spark.vx * .036, spark.y - spark.vy * .036]],
        spark.color, spark.r);
      circle(ctx, spark.x, spark.y, spark.r * .46, spark.color);
    }
    for (const label of this.labels) {
      ctx.globalAlpha = Math.min(1, label.life * 4);
      ctx.font = label.banner ? '800 11px system-ui' : '900 15px system-ui';
      ctx.textAlign = 'center';
      if (label.banner) {
        paint(ctx, label.x - 54, label.y + 3, 108, 22, 4, '#181722e8', '#bd93695f');
      }
      ctx.shadowColor = '#120e18';
      ctx.shadowBlur = 5;
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, Math.min(W - 43, Math.max(43, label.x)),
        label.banner ? label.y + 18 : label.y - 14 - (.95 - label.life) * 38);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
    if (joystick && game.phase === 'playing') {
      circle(ctx, joystick.x, joystick.y, 37, '#14192585');
      ctx.strokeStyle = '#e3dec176';
      ctx.stroke();
      circle(ctx, joystick.x + joystick.dx * 25, joystick.y + joystick.dy * 25, 13, '#e5edbd84');
    }
  }

  draw(game, joystick) {
    const { ctx, canvas } = this;
    const title = game.phase === 'ready';
    const tag = title ? 'title' : game.sector.name;
    if (this.sceneryTag !== tag) {
      const cached = this.scenery.getContext('2d');
      cached.setTransform(2, 0, 0, 2, 0, 0);
      backdrop(cached, this.background, title);
      if (!title) terrain(cached, game.sector.accent);
      this.sceneryTag = tag;
    }
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.drawImage(this.scenery, 0, 0, W, H);
    if (title) {
      this.title(ctx, game);
      return;
    }
    ctx.save();
    if (!this.reducedMotion.matches && this.shake > .15) {
      ctx.translate(Math.sin(this.time * 97) * this.shake, Math.cos(this.time * 113) * this.shake * .6);
    }
    this.combat(ctx, game, joystick);
    ctx.restore();
  }
}
