import { COLORS, LEVELS, RIVALS, WORLD } from './config.js';
import { clamp, distance, landBounds, mix, shotPoint, terrain } from './game.js';

const { width: W, height: H } = WORLD;
const TAU = Math.PI * 2;
const font = 'system-ui, sans-serif';
const palette = { water: '#8eefff', sand: '#f5ca89', rough: '#b5d671', fairway: '#c5f485', green: '#d5f99d' };
const seeded = seed => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

function oval(ctx, x, y, rx, ry, fill, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, x, y, dx, dy, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + dx, y + dy);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function gradient(ctx, y, end, colors) {
  const fill = ctx.createLinearGradient(0, y, 0, end);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function contour(hole, inset = 1, dx = 0, dz = 0) {
  const path = new Path2D();
  const start = hole.tee.x - 57;
  const end = hole.pin.x + 57;
  for (const sign of [-1, 1]) {
    const edge = sign === -1 ? start : end;
    for (let step = 0; step <= end - start; step += 3) {
      const x = edge - sign * step;
      const { center, width } = landBounds(hole, x);
      const z = center + width * inset * sign;
      if (step === 0 && sign === -1) path.moveTo(x + dx, z + dz);
      else path.lineTo(x + dx, z + dz);
    }
  }
  path.closePath();
  return path;
}

function palm(ctx, x, z, size, lean) {
  ctx.save();
  ctx.translate(x, z);
  ctx.scale(size, size);
  oval(ctx, 13, 5, 37, 7, '#163c3b60', .20);
  ctx.beginPath();
  ctx.moveTo(-4, 1);
  ctx.quadraticCurveTo(-6, -24, lean - 2, -57);
  ctx.lineTo(lean + 3, -57);
  ctx.quadraticCurveTo(3, -23, 5, 0);
  ctx.closePath();
  ctx.fillStyle = gradient(ctx, -58, 0, ['#e4ba73', '#9c6437', '#623f2a']);
  ctx.fill();
  for (let i = 0; i < 6; i++) line(ctx, -3 + lean * i / 8, -i * 8 - 3, 7, -2, '#563a306d');

  ctx.translate(lean, -57);
  for (let i = 0; i < 8; i++) {
    ctx.save();
    ctx.rotate(i * TAU / 8 + .2);
    ctx.scale(1, .72);
    const length = [45, 37, 49, 33, 44, 39, 48, 33][i];
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(length * .48, -22, length, 4);
    ctx.quadraticCurveTo(length * .70, -2, length * .44, 9);
    ctx.quadraticCurveTo(length * .16, 8, 0, 0);
    ctx.fillStyle = i > 3 ? '#26704c' : '#428956';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(1, 0);
    ctx.quadraticCurveTo(length * .48, -10, length - 3, 3);
    ctx.strokeStyle = i % 2 ? '#acd265' : '#76b95e';
    ctx.lineWidth = 2;
    ctx.stroke();
    for (let j = 1; j < 4; j++) line(ctx, length * j / 5, -6, 7, 9, '#a8da6655', 1.2);
    ctx.restore();
  }
  oval(ctx, 0, 1, 5, 4, '#b9bd60');
  ctx.restore();
}

function drawIsland(ctx, hole) {
  const random = seeded(620 + hole.number * 269);
  const coast = contour(hole);
  ctx.save();
  ctx.shadowColor = '#002c4599';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 15;
  ctx.fillStyle = '#70dfc8';
  ctx.fill(contour(hole, 1.12, 0, 5));
  ctx.restore();

  ctx.strokeStyle = '#adffdcaa';
  ctx.lineWidth = 2;
  ctx.stroke(contour(hole, 1.10, 0, 6));
  ctx.fillStyle = '#2f8d82';
  ctx.fill(contour(hole, 1.035, 0, 11));
  ctx.fillStyle = gradient(ctx, 258, 580, COLORS.sand);
  ctx.fill(coast);
  ctx.strokeStyle = '#fceab0';
  ctx.lineWidth = 2;
  ctx.stroke(coast);
  ctx.fillStyle = gradient(ctx, 271, 585, COLORS.rough);
  ctx.fill(contour(hole, .94, 0, -4));
  const fairway = contour(hole, .78);
  ctx.fillStyle = gradient(ctx, 255, 570, COLORS.fairway);
  ctx.fill(fairway);
  ctx.save();
  ctx.clip(fairway);
  ctx.strokeStyle = '#e4ffc326';
  ctx.lineWidth = 23;
  for (let x = -130; x < W + 160; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 220);
    ctx.lineTo(x + 196, 619);
    ctx.stroke();
  }
  ctx.restore();

  const { pin, tee } = hole;
  for (const [x, z, radius, depth] of hole.bunkers) {
    oval(ctx, x + 2, z + 5, radius + 5, depth + 3, '#38643d71');
    oval(ctx, x, z, radius + 3, depth + 2, '#e8e991');
    oval(ctx, x, z, radius, depth, gradient(ctx, z - depth, z + depth, ['#a46a45', '#eac787', '#fff0bc']));
    for (let i = 0; i < 28; i++) {
      const dx = (random() - .5) * radius * 1.9;
      const dy = (random() - .5) * depth * 1.9;
      if ((dx / radius) ** 2 + (dy / depth) ** 2 < .88) line(ctx, x + dx, z + dy, 1 + random() * 6, .3, '#93664048');
    }
  }
  oval(ctx, pin.x - 12, pin.z + 3, 71, 47, '#547e3c');
  oval(ctx, pin.x - 12, pin.z, 66, 43, gradient(ctx, pin.z - 43, pin.z + 43, COLORS.green));
  for (const offset of [-18, -6, 6, 18]) {
    const x = pin.x - 12;
    ctx.beginPath();
    ctx.ellipse(x, pin.z + offset, 54, 14, -.16, .15, Math.PI * .88);
    ctx.strokeStyle = '#efff9d55';
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }

  oval(ctx, tee.x - 3, tee.z + 4, 37, 24, '#4b713f');
  oval(ctx, tee.x - 4, tee.z, 35, 23, '#a3c962');
  oval(ctx, tee.x - 4, tee.z - 2, 31, 20, '#8eb951');
  for (const dz of [-18, 18]) {
    oval(ctx, tee.x - 1, tee.z + dz + 3, 5, 3, '#244536');
    oval(ctx, tee.x - 3, tee.z + dz, 4, 4, '#ff876d');
    oval(ctx, tee.x - 4, tee.z + dz - 1, 1.7, 1.2, '#ffdac1');
  }

  for (let i = 0; i < 3800; i++) {
    const x = mix(70, 1195, random());
    const z = mix(230, 605, random());
    const { center, width } = landBounds(hole, x);
    const mat = terrain(hole, x, z);
    if (mat === 'water' || mat === 'green' || mat === 'sand' || distance({ x, z }, tee) < 39) continue;
    const rim = Math.abs(z - center) / width;
    const tone = random() < .45 ? '#f3ffa44b' : '#235a3c53';
    line(ctx, x, z, rim > .8 ? 3.3 : 1.8, rim > .8 ? -2.2 : .4, tone);
  }

  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  for (const [x, width, slant] of hole.inlets) {
    ctx.save();
    ctx.transform(1, 0, slant, 1, x - 400 * slant, 0);
    ctx.fillRect(-width / 2, 0, width, H);
    ctx.restore();
  }
  ctx.restore();
  for (const [x, width, slant] of hole.inlets) {
    for (const offset of [-width / 2 - 2, width / 2 + 2]) {
      for (let z = 220; z < 601; z += 3) {
        const bx = x + (z - 400) * slant + offset;
        if (terrain(hole, bx, z) !== 'water') line(ctx, bx, z, slant * 3, 3, '#fff0b78e', 2.5);
      }
    }
  }

  for (let i = 0, x = hole.tee.x - 21; x < hole.pin.x + 48; i++, x += 41 + random() * 33) {
    const { center, width } = landBounds(hole, x);
    const sign = i % 3 === 0 ? 1 : -1;
    const z = center + sign * width * (.79 + random() * .13);
    if (terrain(hole, x, z) === 'water' || distance({ x, z }, pin) < 67) continue;
    for (let j = 0; j < 5; j++) oval(ctx, x - 11 + j * 6, z + random() * 9, 9, 5, j % 2 ? '#7ca44f' : '#4d8749');
    palm(ctx, x, z, .64 + random() * .32, 7 + random() * 17);
    if (i % 4 === 1) palm(ctx, x + 16, z + 8, .48, -13);
  }
}

export class GolfRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.scenery = document.createElement('canvas');
    this.islands = document.createElement('canvas');
    for (const layer of [this.scenery, this.islands]) { layer.width = W; layer.height = H; }
    this.bg = new Image();
    this.bg.addEventListener('load', () => { this.sceneryLevel = null; });
    this.bg.src = './assets/bg.jpg';
    this.time = 0;
    this.dust = [];
    this.labels = [];
    this.trail = [];
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const random = seeded(604);
    this.ripples = Array.from({ length: 95 }, () => ({
      x: random() * W, z: mix(233, 710, random()), length: mix(6, 43, random()), phase: random() * TAU,
    }));
  }

  backdrop(hole) {
    const ctx = this.scenery.getContext('2d');
    const late = (hole.number - 1) / (LEVELS.length - 1);
    ctx.fillStyle = gradient(ctx, 0, H, ['#347b9c', '#9ccacc', '#e7a378', '#176374']);
    ctx.fillRect(0, 0, W, H);
    if (this.bg.naturalWidth) {
      const scale = Math.max(W / this.bg.naturalWidth, H / this.bg.naturalHeight);
      const width = this.bg.naturalWidth * scale;
      const height = this.bg.naturalHeight * scale;
      ctx.drawImage(this.bg, (W - width) / 2, (H - height) / 2, width, height);
    }
    ctx.fillStyle = gradient(ctx, 0, 296, [late > .48 ? '#39476d98' : '#1b436375', '#df916536', '#e9b48740']);
    ctx.fillRect(0, 0, W, 296);
    const water = ctx.createLinearGradient(0, 184, 0, H);
    water.addColorStop(0, '#438b8c00');
    water.addColorStop(.14, '#4d9b9fe0');
    water.addColorStop(.25, COLORS.sea[0]);
    water.addColorStop(.63, COLORS.sea[1]);
    water.addColorStop(1, COLORS.sea[2]);
    ctx.fillStyle = water;
    ctx.fillRect(0, 184, W, H - 184);

    const glow = ctx.createRadialGradient(1004, 164, 2, 1004, 164, 380);
    glow.addColorStop(0, '#ffe6acb1');
    glow.addColorStop(.20, '#ffcf8c56');
    glow.addColorStop(1, '#ffc97800');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    const reflection = ctx.createRadialGradient(1005, 252, 2, 1005, 252, 190);
    reflection.addColorStop(0, '#f7d8a26e');
    reflection.addColorStop(1, '#f7d8a200');
    ctx.fillStyle = reflection;
    ctx.fillRect(0, 215, W, 230);
    this.sceneryLevel = hole;
  }

  event({ type, x, z, clean, streak, putt, text, lie, pickedUp }) {
    if (type === 'tee') {
      this.trail = [];
      this.dust = [];
      this.labels = [];
      return;
    }
    if (type === 'swing') this.trail = [];
    const splash = type === 'splash';
    const hole = type === 'hole';
    const swing = type === 'swing';
    if (!(swing || splash || type === 'land' || (hole && !pickedUp))) return;
    const tone = splash ? palette.water : hole || clean ? COLORS.gold : palette[lie] ?? '#f1f2cd';
    if (!this.reduced && (splash || (swing && !putt))) this.shake = splash ? 5 : clean ? 3.5 : 2;
    if (clean || splash || hole) this.labels.push({
      x, z, tint: tone, time: 0, text: splash ? '+1  WATER HAZARD' : hole ? text.toUpperCase() :
        streak > 1 ? 'PURE STRIKE  ×' + streak : putt ? 'PURE ROLL' : 'PURE STRIKE',
    });
    const count = this.reduced ? 4 : hole ? 34 : splash ? 26 : clean ? 17 : 9;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 12 + Math.random() * (splash ? 130 : 84);
      const life = .25 + Math.random() * .61;
      this.dust.push({ x, z, h: 2, vx: Math.cos(angle) * speed, vz: Math.sin(angle) * speed * .57,
        vh: 25 + Math.random() * (hole || splash ? 128 : 80), life, max: life, radius: 1 + Math.random() * 3, tone });
    }
  }

  render(game, dt) {
    const { ctx } = this;
    const { hole, ball } = game;
    this.time += dt;
    if (this.sceneryLevel !== hole) this.backdrop(hole);
    if (this.islandLevel !== hole) {
      const island = this.islands.getContext('2d');
      island.clearRect(0, 0, W, H);
      drawIsland(island, hole);
      this.islandLevel = hole;
    }
    ctx.drawImage(this.scenery, 0, 0);
    ctx.save();
    for (const wave of this.ripples) {
      const pulse = .5 + .5 * Math.sin(this.time * 1.5 + wave.phase);
      ctx.globalAlpha = .09 + pulse * .28;
      line(ctx, (wave.x + this.time * 8) % W, wave.z, wave.length * (.5 + pulse * .5), -.4,
        wave.x > 925 ? '#ffe3a9' : '#a6f6e8');
    }
    ctx.restore();

    this.shake = Math.max(0, this.shake - dt * 17);
    ctx.save();
    ctx.translate(Math.sin(this.time * 97) * this.shake, Math.cos(this.time * 103) * this.shake * .6);
    ctx.drawImage(this.islands, 0, 0);
    if (game.phase !== 'title' && game.mode === 'tour') this.rivals(game);
    if (game.canSwing || game.phase === 'title') this.guide(game);
    this.flag(hole);
    if (!game.complete && game.motion?.drop === undefined) this.ball(ball, game.motion, dt);
    this.effects(dt);
    ctx.restore();

    const shade = ctx.createRadialGradient(640, 356, 245, 640, 356, 750);
    shade.addColorStop(0, '#102b4100');
    shade.addColorStop(1, '#07273873');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
  }

  flag({ pin, number }) {
    const { ctx } = this;
    const { x, z } = pin;
    oval(ctx, x + 20, z + 8, 31, 3.5, '#315d386a', .26);
    oval(ctx, x, z + 2, 10, 6.2, '#dceaa0');
    oval(ctx, x, z, 8.7, 5.1, '#133735');
    oval(ctx, x, z + 1, 6, 2.8, '#0a2629');
    line(ctx, x, z, 0, -73, '#234743', 4);
    line(ctx, x - 1, z - 1, 0, -73, '#fff1c6', 2);
    const wave = Math.sin(this.time * 4.5) * 4;
    ctx.beginPath();
    ctx.moveTo(x + 1, z - 72);
    ctx.bezierCurveTo(x + 17, z - 79 + wave, x + 35, z - 67 - wave, x + 55, z - 73 + wave);
    ctx.lineTo(x + 52, z - 54 + wave);
    ctx.bezierCurveTo(x + 35, z - 49 - wave, x + 18, z - 60 + wave, x + 1, z - 52);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx, z - 76, z - 48, ['#ffa68b', '#fa725f', '#bd465e']);
    ctx.fill();
    ctx.fillStyle = '#fff3d7';
    ctx.font = '800 11px ' + font;
    ctx.fillText(String(number).padStart(2, '0'), x + 10, z - 58);
    oval(ctx, x, z - 75, 3.6, 3.6, '#ffe69c');
  }

  guide(game) {
    const { ctx } = this;
    const full = game.preview || game.charging;
    const plan = game.plan(game.charging ? game.meter : game.gold);
    const endTime = full ? plan.flight + plan.roll : Math.min(plan.flight || plan.roll, .33);
    const steps = full ? 23 : 8;
    for (let i = 2; i <= steps; i++) {
      const p = shotPoint(plan, endTime * i / steps);
      const alpha = full ? .83 : mix(.66, .11, i / steps);
      oval(ctx, p.x, p.z - p.h, full ? 2.9 : 2.3, full ? 2.9 : 2.3, 'rgba(255,246,202,' + alpha + ')');
    }
    if (!full) return;
    const end = shotPoint(plan, endTime);
    const water = terrain(game.hole, end.x, end.z) === 'water';
    ctx.beginPath();
    ctx.ellipse(end.x, end.z, 13, 7, 0, 0, TAU);
    ctx.strokeStyle = water ? '#ffae91' : '#fff0a6';
    ctx.lineWidth = 2;
    ctx.stroke();
    line(ctx, end.x - 21, end.z, 5, 0, ctx.strokeStyle, 2);
    line(ctx, end.x + 16, end.z, 5, 0, ctx.strokeStyle, 2);
  }

  rivals(game) {
    if (game.complete) return;
    RIVALS.forEach((rival, index) => {
      const shots = rival.strokes[game.level];
      if (game.strokes >= shots) return;
      const { tee, pin } = game.hole;
      const t = clamp((game.rivalTime - index * .12) / .81, 0, 1);
      const progress = clamp((Math.max(0, game.strokes - 1) + (game.strokes ? t : 0)) / (shots - 1), 0, 1);
      const x = mix(tee.x + 11, pin.x - 11, progress);
      const { center } = landBounds(game.hole, x);
      const z = center + (index - 1) * 17 + 14;
      const lift = game.strokes ? Math.sin(t * Math.PI) * 29 : 0;
      if (t === 1 && terrain(game.hole, x, z) === 'water') return;
      oval(this.ctx, x + 2, z + 2, 5.7, 2.4, '#15433d86');
      oval(this.ctx, x, z - lift, 3.6, 3.6, rival.color);
      oval(this.ctx, x - 1, z - lift - 1.3, 1.25, 1.25, '#fff1dc');
    });
  }

  ball(ball, motion, dt) {
    const { ctx } = this;
    const { x, z, h } = ball;
    if (motion && h > 9 && dt > 0 && !this.reduced) {
      this.trail.push({ x, z: z - h });
      if (this.trail.length > 15) this.trail.shift();
    } else if (dt > 0) this.trail.shift();
    for (let i = 0; i < this.trail.length; i++) {
      const p = this.trail[i];
      ctx.globalAlpha = (i + 1) / 21;
      oval(ctx, p.x, p.z, 1.1 + i * .15, 1.1 + i * .15, '#fff3bf');
    }
    ctx.globalAlpha = 1;
    oval(ctx, x + 3 + h * .15, z + 3, 7 + h * .024, 3.2 + h * .01, h > 5 ? '#183a4362' : '#173d416f');
    if (!motion) {
      ctx.beginPath();
      ctx.ellipse(x, z + 1, 12 + Math.sin(this.time * 3) * 1.4, 7, 0, 0, TAU);
      ctx.strokeStyle = '#f8f4bdad';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    const y = z - h;
    const shine = ctx.createRadialGradient(x - 2, y - 2.7, .5, x, y, 7);
    shine.addColorStop(0, '#fffef1');
    shine.addColorStop(.5, '#fffde8');
    shine.addColorStop(1, '#91b2a5');
    oval(ctx, x, y, 5.8, 5.8, shine);
    oval(ctx, x + 1.1, y + 1.2, .8, .6, '#c0cfbc');
    oval(ctx, x + 2.7, y, .75, .7, '#c0cfbc');
  }

  effects(dt) {
    const { ctx } = this;
    this.dust = this.dust.filter(spark => spark.life > 0);
    for (const spark of this.dust) {
      spark.life -= dt;
      spark.x += spark.vx * dt;
      spark.z += spark.vz * dt;
      spark.h = Math.max(0, spark.h + spark.vh * dt);
      spark.vh -= 250 * dt;
      ctx.globalAlpha = clamp(spark.life / spark.max, 0, 1);
      oval(ctx, spark.x, spark.z - spark.h, spark.radius, spark.radius * .72, spark.tone);
    }

    this.labels = this.labels.filter(label => label.time < 1.4);
    for (const label of this.labels) {
      label.time += dt;
      const y = label.z - 43 - label.time * 31;
      ctx.globalAlpha = clamp((1.4 - label.time) * 2.6, 0, 1);
      ctx.textAlign = 'center';
      ctx.font = '900 18px ' + font;
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#143a43';
      ctx.strokeText(label.text, label.x, y);
      ctx.fillStyle = label.tint;
      ctx.fillText(label.text, label.x, y);
    }
    ctx.textAlign = 'start';
    ctx.globalAlpha = 1;
  }
}
