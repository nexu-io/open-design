import { FIELD, PALETTES, PREDATORS } from './config.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;

function polygon(context, points, fill) {
  context.fillStyle = fill;
  context.beginPath();
  context.moveTo(points[0], points[1]);
  for (let index = 2; index < points.length; index += 2) context.lineTo(points[index], points[index + 1]);
  context.closePath();
  context.fill();
}

const BODY = [-14,-5,-11,-5,-11,-9,-6,-9,-6,-12,5,-12,5,-10,12,-10,12,-7,17,-7,17,-4,20,-4,20,5,17,5,17,9,11,9,11,11,-6,11,-6,9,-11,9,-11,6,-14,6];
const TAIL = [-10,-3,-15,-3,-15,-6,-19,-6,-19,-9,-24,-9,-24,-5,-22,-5,-22,5,-24,5,-24,9,-19,9,-19,7,-15,7,-15,4,-10,4];

function fish(ctx, x, y, size, facing, palette, time, predator = '', growth = 0) {
  const [outline, dark, mid, bright, pale, sheen] = palette;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size * facing, size);
  ctx.rotate(Math.sin(time * 3) * .042);
  ctx.save();
  ctx.globalAlpha *= .24;
  ctx.translate(-1, 5);
  polygon(ctx, BODY, '#001928');
  polygon(ctx, TAIL, '#001928');
  ctx.restore();
  ctx.save();
  ctx.translate(-11, 0);
  ctx.scale(.87 + Math.sin(time * (predator === 'dart' ? 20 : 13)) * .15 + growth * .07, 1 + growth * .1);
  ctx.translate(11, 0);
  polygon(ctx, TAIL, outline);
  polygon(ctx, [-13,-2,-17,-2,-17,-5,-22,-7,-22,-4,-20,0,-22,6,-19,6,-15,2,-13,2], mid);
  polygon(ctx, [-21,-6,-17,-4,-17,-2,-20,-2], pale);
  ctx.restore();
  const fin = growth * 1.5;
  polygon(ctx, [-12,-7,-12,-11,-8,-11,-8,-15-fin,-2,-15-fin,5,-10,6,-7], outline);
  polygon(ctx, [-10,-9,-8,-9,-6,-13-fin,-2,-13-fin,2,-10,4,-8], mid);
  ctx.fillStyle = pale;
  ctx.fillRect(-6, -13 - fin, 4, 1);
  polygon(ctx, [-8,8,-7,14+fin,0,14+fin,7,9], outline);
  polygon(ctx, [-6,9,-5,12+fin,0,12+fin,4,9], mid);
  polygon(ctx, BODY, outline);
  polygon(ctx, [-13,-4,-9,-4,-9,-8,-5,-8,-5,-10,5,-10,5,-9,11,-9,11,-6,16,-6,16,-3,19,-3,19,4,15,4,15,8,10,8,10,10,-5,10,-5,8,-10,8,-10,5,-13,5], dark);
  polygon(ctx, [-12,-4,-8,-4,-8,-7,-4,-7,-4,-9,6,-9,6,-7,11,-7,11,-5,16,-5,16,-2,19,-2,19,3,14,3,14,6,9,6,9,8,-5,8,-5,6,-9,6,-9,4,-12,4], mid);
  polygon(ctx, [-9,-4,-7,-4,-7,-7,-3,-7,-3,-9,5,-9,5,-7,11,-7,11,-5,16,-5,16,-2,18,-2,18,2,14,2,14,4,6,4,6,6,-3,6,-3,4,-7,4,-7,1,-9,1], bright);
  polygon(ctx, [-6,-6,-3,-6,-3,-8,4,-8,4,-7,8,-7,8,-5,4,-5,4,-4,-5,-4], pale);
  ctx.fillStyle = sheen;
  ctx.fillRect(-2,-8,4,1);
  ctx.fillRect(-6,-5,2,1);
  ctx.fillStyle = dark;
  ctx.fillRect(-8,1,3,3);
  ctx.fillRect(-4,3,2,3);
  polygon(ctx, [-6,1,2,2,4,5,2,8,-3,7,-3,5,-6,4], dark);
  polygon(ctx, [-4,2,1,3,2,5,0,6,-3,5], bright);
  ctx.fillStyle = sheen;
  ctx.fillRect(8,-5,6,6);
  ctx.fillStyle = '#13263c';
  ctx.fillRect(10,-4,4,5);
  ctx.fillStyle = '#fff9ef';
  ctx.fillRect(10,-4,2,2);
  ctx.fillStyle = predator ? outline : dark;
  ctx.fillRect(15,3,4,1);
  if (predator) {
    ctx.fillStyle = outline;
    ctx.fillRect(14,3,5,2);
    ctx.fillStyle = sheen;
    ctx.fillRect(16,3,1,1);
    ctx.fillRect(18,3,1,1);
    ctx.fillStyle = dark;
    ctx.fillRect(8,-5,5,1);
  } else {
    ctx.fillStyle = '#ee8469';
    ctx.fillRect(9,2,3,2);
  }
  ctx.restore();
}

function gem(ctx, x, y, size, gold) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.shadowBlur = 12;
  ctx.shadowColor = gold ? '#ffc45d' : '#65ffd1';
  polygon(ctx, [0,-8,7,-2,7,2,0,8,-7,2,-7,-2], gold ? '#ad633b' : '#007f7d');
  ctx.shadowBlur = 0;
  polygon(ctx, [0,-6,6,-1,6,1,0,6,-6,1,-6,-1], gold ? '#ffce70' : '#65fccc');
  polygon(ctx, [0,-6,6,-1,0,1,-6,-1], gold ? '#fff5b5' : '#ddffed');
  polygon(ctx, [0,1,6,-1,6,1,0,6], gold ? '#ee9851' : '#24b8ae');
  ctx.restore();
}

function sparkle(ctx, x, y, size, color) {
  polygon(ctx, [x,y-size,x+size*.19,y-size*.19,x+size,y,x+size*.19,y+size*.19,x,y+size,x-size*.19,y+size*.19,x-size,y,x-size*.19,y-size*.19], color);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
    this.time = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.motes = Array.from({ length: 52 }, (_, index) => ({
      x: (index * 137.5) % W, y: (index * 97.3) % H,
      speed: 4 + index % 10, size: index % 13 === 0 ? 2.1 : .65 + index % 3 * .35,
    }));
    this.sky = this.ctx.createLinearGradient(0, 0, 0, H);
    this.sky.addColorStop(0, '#145974');
    this.sky.addColorStop(.52, '#168d94');
    this.sky.addColorStop(1, '#09293f');
    this.shade = this.ctx.createLinearGradient(0, 0, 0, H);
    this.shade.addColorStop(0, '#041b32b8');
    this.shade.addColorStop(.31, '#05233934');
    this.shade.addColorStop(.62, '#031d3023');
    this.shade.addColorStop(1, '#031726da');
    this.vignette = this.ctx.createRadialGradient(W / 2, H * .46, 104, W / 2, H * .46, 415);
    this.vignette.addColorStop(0, '#01142200');
    this.vignette.addColorStop(1, '#01142283');
    this.glow = this.ctx.createRadialGradient(W / 2, H * .505, 13, W / 2, H * .505, 130);
    this.glow.addColorStop(0, '#7cffe75c');
    this.glow.addColorStop(.62, '#56d9c834');
    this.glow.addColorStop(1, '#41d5c000');
    this.resize();
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const density = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(bounds.width * density));
    this.canvas.height = Math.max(1, Math.round(bounds.height * density));
  }

  clearEffects() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
    this.flash = 0;
  }

  react(events) {
    const colors = { collect: '#93ffda', evolve: '#ffdc83', hit: '#ff869f', win: '#abffed' };
    for (const event of events) {
      if (event.type === 'start') this.clearEffects();
      if (!colors[event.type]) continue;
      const color = event.gold ? '#ffdb85' : colors[event.type];
      const count = event.type === 'collect' ? 10 : 26;
      for (let index = 0; index < count; index++) {
        const angle = index / count * TAU + this.time;
        const speed = 27 + index * 17 % 99;
        this.particles.push({ x: event.x, y: event.y, vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed, life: .36 + index % 7 * .075, size: 1.6 + index % 4, color });
      }
      if (event.type === 'hit') {
        this.shake = this.reduced ? 0 : 8;
        this.flash = .25;
      }
      if (event.type === 'collect' || event.type === 'evolve') {
        const label = event.type === 'evolve' ? 'Fins evolved!' : '+' + event.points + (event.combo > 1 ? '  ×' + event.combo : '');
        this.popups.push({ x: event.x, y: event.y - (event.type === 'evolve' ? 23 : 11), label, color, life: .94 });
      }
    }
  }

  draw(game, dt) {
    const ctx = this.ctx;
    const title = game.phase === 'title';
    const active = game.phase !== 'paused';
    if (active) this.time += dt;
    const time = this.reduced ? this.time * .25 : this.time;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    this.drawWater(game, time, title);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(time * 107) * this.shake, Math.cos(time * 89) * this.shake * .5);
    if (title) {
      this.drawTitle(time);
    } else {
      this.drawPlay(game, time);
      this.drawEffects(active ? dt : 0);
    }
    ctx.restore();
  }

  drawWater(game, time, title) {
    const ctx = this.ctx;
    ctx.fillStyle = this.sky;
    ctx.fillRect(0, 0, W, H);
    const photo = this.background;
    if (photo.complete && photo.naturalWidth) {
      const zoom = Math.max(this.canvas.width / photo.naturalWidth, this.canvas.height / photo.naturalHeight);
      const w = photo.naturalWidth * zoom * W / this.canvas.width;
      const h = photo.naturalHeight * zoom * H / this.canvas.height;
      ctx.drawImage(photo, (W - w) / 2, (H - h) / 2, w, h);
    }
    ctx.fillStyle = game.level.tint;
    ctx.globalAlpha = title ? .2 : .28;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.shade;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = this.vignette;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let index = 0; index < 4; index++) {
      const x = 116 + index * 61 + Math.sin(time * .31 + index) * 16;
      const ray = ctx.createLinearGradient(x, 0, x - 140, 432);
      ray.addColorStop(0, '#a1fce24a');
      ray.addColorStop(1, '#74edcf00');
      polygon(ctx, [x,0,x+12,0,x-113,440,x-174,440], ray);
    }
    for (const mote of this.motes) {
      const y = (mote.y - time * mote.speed % H + H) % H;
      const x = mote.x + Math.sin(time * .55 + mote.y) * 11;
      ctx.globalAlpha = mote.size > 2 ? .7 : .31 + Math.sin(time + mote.x) * .16;
      ctx.fillStyle = '#bbffef';
      ctx.fillRect(Math.round(x), Math.round(y), mote.size, mote.size);
    }
    ctx.restore();
  }

  drawTitle(time) {
    const ctx = this.ctx;
    const center = H * .505;
    ctx.fillStyle = this.glow;
    ctx.fillRect(0, center - 132, W, 270);
    ctx.save();
    ctx.strokeStyle = '#a3fae93b';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 7]);
    ctx.beginPath();
    ctx.ellipse(W / 2, center + 4, 126, 81, -.22, 0, TAU);
    ctx.stroke();
    ctx.restore();
    const drift = Math.sin(time * 1.8) * 7;
    fish(ctx, W / 2 + 5, center + drift, 4.15, 1, PALETTES.player, time, '', 1);
    ctx.save();
    ctx.globalAlpha = .72;
    fish(ctx, 73 + Math.sin(time * .8) * 8, center + 39, 1.1, 1, PALETTES.dart, time + .5);
    fish(ctx, 309 + Math.sin(time * .9) * 8, center - 44, 1.12, -1, PALETTES.hunter, time + 1);
    ctx.restore();
    gem(ctx, 107, center - 48 + Math.sin(time * 2) * 4, .82, false);
    gem(ctx, 289, center + 49 + Math.sin(time * 2 + 1) * 4, .9, true);
    sparkle(ctx, 278, center - 64, 6.5 + Math.sin(time * 2) * 1.7, '#d5fff0');
    sparkle(ctx, 111, center + 69, 5 + Math.sin(time * 2 + 2) * 1.5, '#a4fce3');
    for (let index = 0; index < 9; index++) {
      const y = center + 88 - (index * 21 + time * 12) % 150;
      const x = (index % 2 ? 66 : 323) + Math.sin(index * 1.9 + time) * 13;
      const radius = 2.5 + index % 3;
      ctx.strokeStyle = '#b8ffef71';
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = '#e4fff9a0';
      ctx.fillRect(x - radius * .5, y - radius * .75, 1.7, 1.7);
    }
  }

  drawPlay(game, time) {
    const ctx = this.ctx;
    for (const food of game.food) {
      const bob = Math.sin(time * 3 + food.index) * 2.5;
      gem(ctx, food.x, food.y + bob, (food.gold ? 1.13 : .95) * Math.min(1, .3 + food.age * 4), food.gold);
    }
    for (const threat of game.predators) {
      if (threat.age < 0) {
        const x = threat.facing === 1 ? 15 : W - 15;
        ctx.save();
        ctx.globalAlpha = .63 + Math.sin(time * 16) * .32;
        ctx.fillStyle = '#50244e';
        ctx.beginPath();
        ctx.arc(x, threat.y, 12, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#ffd0a3';
        ctx.fillRect(x - 1.5, threat.y - 6, 3, 7);
        ctx.fillRect(x - 1.5, threat.y + 3, 3, 3);
        ctx.restore();
        continue;
      }
      fish(ctx, threat.x, threat.y, PREDATORS[threat.type].size, threat.facing, PALETTES[threat.type], time + threat.phase, threat.type);
    }
    const player = game.player;
    const { x, y, evolution } = player;
    if (player.target && game.phase === 'playing' && Math.hypot(player.target.x - x, player.target.y - y) > 24) {
      ctx.strokeStyle = '#d8fff1a0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(player.target.x, player.target.y, 7 + Math.sin(time * 7) * 2, 0, TAU);
      ctx.stroke();
    }
    ctx.save();
    if (player.invincible > 0) ctx.globalAlpha = this.reduced ? .75 : .53 + Math.sin(time * 31) * .34;
    if (Math.abs(player.vx) + Math.abs(player.vy) > 45) {
      for (let index = 0; index < 4; index++) {
        const drift = (time * 72 + index * 9) % 37;
        ctx.fillStyle = '#d0fff294';
        ctx.fillRect(x - player.facing * (23 + drift), y + Math.sin(index * 2 + time * 7) * 9, 3 - drift / 18, 2);
      }
    }
    const palette = evolution > 1 ? PALETTES.maxed : evolution ? PALETTES.evolved : PALETTES.player;
    fish(ctx, x, y, 1.21 + evolution * .19, player.facing, palette, time, '', evolution);
    ctx.restore();
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    for (const bit of this.particles) {
      bit.life -= dt;
      bit.x += bit.vx * dt;
      bit.y += bit.vy * dt;
      if (bit.life <= 0) continue;
      ctx.globalAlpha = Math.min(1, bit.life * 2.8);
      ctx.fillStyle = bit.color;
      ctx.fillRect(bit.x, bit.y, bit.size, bit.size);
    }
    this.particles = this.particles.filter(bit => bit.life > 0);
    ctx.font = '900 15px system-ui';
    ctx.textAlign = 'center';
    for (const label of this.popups) {
      label.life -= dt;
      label.y -= dt * 28;
      if (label.life <= 0) continue;
      ctx.globalAlpha = Math.min(1, label.life * 3);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#073043';
      ctx.strokeText(label.label, label.x, label.y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.label, label.x, label.y);
    }
    this.popups = this.popups.filter(label => label.life > 0);
    if (this.flash > 0) {
      ctx.globalAlpha = this.flash * .54;
      ctx.fillStyle = '#ff7d83';
      ctx.fillRect(0, 0, W, H);
    }
    ctx.globalAlpha = 1;
    this.flash = Math.max(0, this.flash - dt);
    this.shake = Math.max(0, this.shake - dt * 32);
  }
}
