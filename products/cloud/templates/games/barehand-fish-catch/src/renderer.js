import { PALETTE, RING, SPECIES, VIEW } from './config.js';
import { swimPosition } from './game.js';

const TAU = Math.PI * 2;
const paths = Object.fromEntries(Object.entries({
  body: 'M-25 0C-19 -9 -4 -16 11 -12C21 -10 28 -3 28 0C28 5 19 12 8 13C-8 15 -20 8 -25 0Z',
  tail: 'M-19 0C-28 -3 -32 -11 -42 -13Q-39 -3 -36 0Q-40 7 -42 13C-33 12 -28 4 -19 0Z',
  dorsal: 'M-12 -8Q-6 -19 8 -21Q4 -16 15 -10Z',
  fin: 'M9 4Q3 15 -8 17Q-5 11 -6 8Z',
  claw: 'M9 -10Q11 -19 19 -22Q23 -22 25 -18L20 -14L27 -16Q30 -11 24 -7Q19 -3 13 -6Z',
  hand: 'M-25 76Q-23 57 -34 42L-47 24Q-51 17 -44 14Q-40 13 -35 17L-22 31L-29 -12Q-30 -21 -24 -22Q-18 -23 -16 -16L-12 8L-12 -32Q-12 -40 -5 -40Q1 -40 2 -32L4 6L9 -26Q10 -34 17 -33Q24 -32 22 -24L19 12L26 -11Q28 -17 34 -15Q40 -13 38 -6L32 27Q31 46 19 60L17 76Z',
}).map(([name, data]) => [name, new Path2D(data)]));

function ellipse(ctx, x, y, rx, ry) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
}

function oval(ctx, color, x, y, rx, ry) {
  ellipse(ctx, x, y, rx, ry);
  ctx.fillStyle = color;
  ctx.fill();
}

function line(ctx, color, width, points) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.stroke();
}

function alloy(ctx, colors, top, bottom) {
  const gradient = ctx.createLinearGradient(0, top, 0, bottom);
  gradient.addColorStop(0, colors[0]);
  gradient.addColorStop(.43, colors[1]);
  gradient.addColorStop(1, colors[2]);
  return gradient;
}

function eye(ctx, x, y, size = 3.2) {
  oval(ctx, '#edfff5', x, y, size, size);
  oval(ctx, '#102c37', x + size * .24, y, size * .61, size * .69);
  oval(ctx, '#ffffff', x + size * .05, y - size * .22, size * .21, size * .21);
}

function drawFish(ctx, type, colors, beat) {
  ctx.fillStyle = alloy(ctx, [colors[1], colors[0], colors[2]], -17, 15);
  ctx.save();
  ctx.translate(-19, 0);
  ctx.rotate(beat * .24);
  ctx.translate(19, 0);
  ctx.fill(paths.tail);
  ctx.restore();
  ctx.fillStyle = colors[2];
  ctx.fill(paths.dorsal);

  ctx.save();
  ctx.clip(paths.body);
  ctx.fillStyle = alloy(ctx, [colors[2], colors[1], colors[0]], -14, 13);
  ctx.fillRect(-27, -15, 57, 31);
  oval(ctx, '#ffffff44', -3, 7, 27, 4);
  if (type === 'koi') {
    oval(ctx, '#fff2bd', 11, -7, 7, 8);
    oval(ctx, '#d96422', -7, -2, 6, 10);
    oval(ctx, '#fff1a8', -19, 5, 5, 8);
  } else {
    for (let i = 0; i < 10; i++) {
      oval(ctx, type === 'trout' ? '#295563a6' : '#fdd6c5b3', -18 + i * 3.2, -4 + Math.sin(i * 2) * 3, 1.3, .9);
    }
  }
  ctx.restore();
  ctx.strokeStyle = '#073c4d77';
  ctx.lineWidth = .9;
  ctx.stroke(paths.body);
  ctx.fillStyle = colors[2] + 'af';
  ctx.fill(paths.fin);
  ctx.beginPath();
  ctx.moveTo(13, -7);
  ctx.quadraticCurveTo(9, 1, 13, 8);
  ctx.stroke();
  eye(ctx, 20, -3);
  if (type === 'koi') line(ctx, colors[2], 1, [[24, 3], [30, 5], [32, 8]]);
}

function drawCrab(ctx, colors, beat) {
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    for (let i = 0; i < 3; i++) {
      line(ctx, colors[2], 3, [[9, i * 4], [18 + i * 2, i * 4 + 3], [24 + i, 12 + i * 4 + beat * (i % 2 ? 2 : -2)]]);
    }
    ctx.rotate(beat * .16 * side);
    ctx.fillStyle = alloy(ctx, colors, -21, -3);
    ctx.fill(paths.claw);
    ctx.restore();
  }
  oval(ctx, alloy(ctx, colors, -11, 14), 0, 2, 18, 12);
  oval(ctx, '#ffd1ae80', 0, -4, 11, 3);
  for (const x of [-7, 7]) {
    line(ctx, colors[2], 2.4, [[x, -5], [x, -12]]);
    eye(ctx, x, -11);
  }
}

function drawEel(ctx, colors, beat) {
  ctx.beginPath();
  ctx.moveTo(-40, 8 * beat);
  ctx.bezierCurveTo(-23, -19 - beat * 7, -15, 15 + beat * 10, 4, 3);
  ctx.quadraticCurveTo(16, -7, 25, 0);
  ctx.strokeStyle = colors[2];
  ctx.lineWidth = 13;
  ctx.stroke();
  ctx.strokeStyle = colors[1];
  ctx.lineWidth = 9;
  ctx.stroke();
  ctx.strokeStyle = '#e6c9ff99';
  ctx.lineWidth = 2;
  ctx.stroke();
  oval(ctx, alloy(ctx, colors, -8, 9), 20, 0, 12, 8);
  eye(ctx, 25, -2);
  for (const x of [-17, 12]) {
    const y = (x > 0 ? -1 : 1) * (13 + beat * 3);
    line(ctx, '#efdaff', 1.7, [[x - 5, y - 4], [x + 1, y - 1], [x - 1, y + 1], [x + 6, y + 4]]);
  }
}

function drawTreasure(ctx, colors, beat) {
  ctx.rotate(beat * .12);
  oval(ctx, '#ffe68236', 0, 0, 25, 22);
  ctx.beginPath();
  ctx.roundRect(-16, -10, 32, 23, 5);
  ctx.fillStyle = alloy(ctx, colors, -10, 15);
  ctx.fill();
  line(ctx, '#76462b', 2, [[-15, 0], [15, 0]]);
  for (const x of [-9, 8]) line(ctx, '#ffe395', 2, [[x, -8], [x, 11]]);
  ctx.fillStyle = '#fff0a1';
  ctx.fillRect(-3, -3, 6, 8);
  oval(ctx, '#755030', 0, 1, 1, 1.3);
}

export class RiverRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.motion = 0;
    this.particles = [];
    this.ripples = [];
    this.labels = [];
    this.lunge = null;
    this.shake = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(clientWidth * dpr));
    this.canvas.height = Math.max(1, Math.round(clientHeight * dpr));
  }

  reset() {
    this.particles.length = this.ripples.length = this.labels.length = 0;
    this.shake = 0;
    this.lunge = null;
  }

  react(event) {
    const { type, x, y } = event;
    if (!['catch', 'shock', 'miss', 'frenzy'].includes(type)) return;
    const color = type === 'shock' ? PALETTE.shock : type === 'frenzy' || ['koi', 'treasure'].includes(event.species) ? PALETTE.gold : PALETTE.foam;
    const quantity = type === 'miss' ? 9 : 24;
    this.ripples.push({ x, y, color, life: .68 });
    if (type !== 'frenzy') {
      this.lunge = { x, y, age: 0 };
      this.shake = type === 'miss' ? .10 : .24;
    }
    for (let i = 0; i < quantity; i++) {
      const angle = Math.random() * TAU;
      const speed = 26 + Math.random() * 180;
      this.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 51,
        life: .3 + Math.random() * .42, radius: 1 + Math.random() * 3.2, color,
      });
    }
    const headline = {
      catch: event.combo > 1 ? `SPLASH x${event.multiplier}!` : 'CLEAN CATCH!',
      shock: 'ZAPPED!',
      miss: 'MISSED',
      frenzy: 'FRENZY!',
    }[type];
    const caption = type === 'catch'
      ? `${SPECIES[event.species].name}  +${event.points}${event.species === 'treasure' ? '  /  +4s' : ''}`
      : type === 'shock' ? '−3 SECONDS' : '';
    this.labels.push({ headline, caption, x, y: y - (type === 'frenzy' ? 96 : 27), color, life: type === 'frenzy' ? 1.25 : .9 });
    if (this.labels.length > 3) this.labels.shift();
  }

  draw(dt, game) {
    const { ctx, canvas } = this;
    const { width, height } = VIEW;
    const still = game.state === 'paused';
    if (!still) this.motion += dt;
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    this.water(game.course.tint, game.course.direction);
    ctx.save();
    this.shake = Math.max(0, this.shake - dt);
    if (!this.reducedMotion && this.shake > 0) ctx.translate(Math.sin(this.motion * 112) * this.shake * 15, Math.cos(this.motion * 138) * this.shake * 9);
    const target = game.state === 'playing' ? game.target() : null;
    this.ring(game, target);
    for (const fish of game.fish) this.critter(fish, game.time, target === fish);
    this.effects(still ? 0 : dt);
    ctx.restore();
  }

  water(tint, direction) {
    const { ctx, background, motion } = this;
    const { width, height } = VIEW;
    if (background.naturalWidth && background.complete) {
      const scale = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
    } else {
      const water = ctx.createLinearGradient(0, 0, width, height);
      water.addColorStop(0, PALETTE.deep);
      water.addColorStop(.45, PALETTE.shallow);
      water.addColorStop(1, '#0b6670');
      ctx.fillStyle = water;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.fillStyle = tint + '29';
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(195, 344, 150, 370, 0, 0, TAU);
    ctx.clip();
    ctx.lineCap = 'round';
    for (let i = 0; i < 19; i++) {
      const y = ((i * 54 + motion * (18 + i % 5) * direction) % (height + 64) + height + 64) % (height + 64) - 32;
      const x = 54 + (i * 71) % 255 + Math.sin(motion * .62 + i) * 17;
      const length = 11 + i % 5 * 9;
      ctx.strokeStyle = `rgba(226,255,239,${.13 + Math.sin(motion * 1.4 + i) * .07})`;
      ctx.lineWidth = i % 3 === 0 ? 2.4 : 1.25;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + length * .25, y - 10, x + length * .6, y + 7, x + length, y - 2);
      ctx.stroke();
    }
    ctx.restore();

    const vignette = ctx.createRadialGradient(195, 350, 135, 195, 350, 420);
    vignette.addColorStop(0, '#082e3500');
    vignette.addColorStop(1, '#061a27b0');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  ring(game, target) {
    const { ctx, motion } = this;
    const { x, y } = RING;
    const scale = game.frenzy > 0 ? RING.frenzyScale : 1;
    const ready = target && game.cooldown === 0;
    const warning = ready && target.type === 'eel';
    const color = warning ? PALETTE.shock : game.frenzy > 0 ? PALETTE.gold : ready ? PALETTE.mint : PALETTE.foam;
    const rx = RING.rx * scale;
    const ry = RING.ry * scale;
    ctx.save();
    ctx.lineCap = 'round';
    const fill = ctx.createRadialGradient(x, y, 12, x, y, ry);
    fill.addColorStop(0, '#06475219');
    fill.addColorStop(1, ready ? color + '3e' : '#80f5d623');
    ellipse(ctx, x, y, rx, ry);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = color + (ready ? 'ff' : 'ba');
    ctx.shadowColor = ready ? color : '#0b4a51';
    ctx.shadowBlur = ready ? 15 : 7;
    ctx.lineWidth = ready ? 2.7 : 1.5;
    ctx.stroke();
    ellipse(ctx, x, y, rx + 8, ry + 8);
    ctx.shadowBlur = 0;
    ctx.setLineDash([2, 6]);
    ctx.lineDashOffset = -motion * 10;
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = color + '95';
    ctx.stroke();
    ctx.setLineDash([]);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const px = x + dx * rx;
      const py = y + dy * ry;
      line(ctx, color, ready ? 2.5 : 1.8, [[px - dx * 6, py - dy * 6], [px + dx * 7, py + dy * 7]]);
    }
    ctx.restore();
  }

  critter(fish, time, highlighted) {
    const { ctx } = this;
    const y = swimPosition(fish, time);
    const species = SPECIES[fish.type];
    const beat = Math.sin(time * (fish.type === 'salmon' ? 20 : 13) + fish.phase);
    ctx.save();
    ctx.translate(fish.x, y);
    const depth = (0.86 + (fish.lane - 276) / 780) * (species.size / 29);
    ctx.scale(fish.direction * depth, depth);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    oval(ctx, '#073d504d', -5, 9, 28, 10);
    if (highlighted) oval(ctx, fish.type === 'eel' ? '#d7abff35' : '#efffcc35', 0, 0, 32, 22);
    if (fish.type === 'crab') drawCrab(ctx, species.colors, beat);
    else if (fish.type === 'eel') drawEel(ctx, species.colors, beat);
    else if (fish.type === 'treasure') drawTreasure(ctx, species.colors, beat);
    else drawFish(ctx, fish.type, species.colors, beat);
    ctx.restore();
  }

  effects(dt) {
    const { ctx } = this;
    for (const ripple of this.ripples) {
      ripple.life -= dt;
      if (ripple.life <= 0) continue;
      const radius = 11 + (.68 - ripple.life) * 160;
      ctx.globalAlpha = ripple.life;
      ellipse(ctx, ripple.x, ripple.y, radius, radius * .66);
      ctx.strokeStyle = ripple.color;
      ctx.lineWidth = 2.3;
      ctx.stroke();
    }
    if (this.lunge && !this.reducedMotion) {
      const hand = this.lunge;
      hand.age += dt;
      if (hand.age < .29) {
        const reach = Math.sin(hand.age / .29 * Math.PI);
        ctx.save();
        ctx.globalAlpha = reach * .85;
        ctx.translate(hand.x + 11 + (1 - reach) * 70, hand.y + 34 + (1 - reach) * 146);
        ctx.rotate(.29);
        ctx.scale(.85, .85);
        ctx.fillStyle = alloy(ctx, ['#ffd6a1', '#e5ac83', '#975847'], -35, 76);
        ctx.fill(paths.hand);
        ctx.strokeStyle = '#7b4f43';
        ctx.lineWidth = 1.3;
        ctx.stroke(paths.hand);
        ctx.restore();
      } else this.lunge = null;
    }
    for (const drop of this.particles) {
      drop.life -= dt;
      if (drop.life <= 0) continue;
      drop.x += drop.vx * dt;
      drop.y += drop.vy * dt;
      drop.vy += dt * 300;
      ctx.globalAlpha = Math.min(1, drop.life * 3);
      oval(ctx, drop.color, drop.x, drop.y, drop.radius, drop.radius * 1.22);
      oval(ctx, '#ffffffaa', drop.x - .5, drop.y - .7, drop.radius * .32, drop.radius * .32);
    }
    for (const label of this.labels) {
      label.life -= dt;
      if (label.life <= 0) continue;
      label.y -= dt * 41;
      const x = Math.max(84, Math.min(VIEW.width - 84, label.x));
      ctx.globalAlpha = Math.min(1, label.life * 4);
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#093b43';
      ctx.fillStyle = label.color;
      ctx.font = '900 23px system-ui';
      ctx.strokeText(label.headline, x, label.y);
      ctx.fillText(label.headline, x, label.y);
      if (label.caption) {
        ctx.font = '750 12px system-ui';
        ctx.strokeText(label.caption, x, label.y + 19);
        ctx.fillText(label.caption, x, label.y + 19);
      }
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter(item => item.life > 0);
    this.ripples = this.ripples.filter(item => item.life > 0);
    this.labels = this.labels.filter(item => item.life > 0);
  }
}
