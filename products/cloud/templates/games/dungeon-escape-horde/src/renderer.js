import { WIDTH, HEIGHT, EXIT, PALETTE } from './config.js';
import { clamp } from './game.js';

const TAU = 2 * Math.PI;
const ink = '#121820';
const layers = {
  hero: ['#e4fff2', '#258678', '#18364b'],
  bone: ['#fff3cd', '#b9a88a', '#70616b'],
  slime: ['#d3ff9b', '#67af68', '#244e53'],
  wraith: ['#f1c9ff', '#9964c4', '#342b66'],
  brute: ['#fce2a3', '#bd7b60', '#533b47'],
};

function ellipse(ctx, x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function gem(ctx, x, y, r, color, stretch = 1.5) {
  shape(ctx, color, [[x, y - r * stretch], [x + r, y], [x, y + r * stretch], [x - r, y]]);
}

function shape(ctx, color, points, edge) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

function stroke(ctx, color, size, points) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.strokeStyle = color;
  ctx.lineWidth = size;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
}

function ring(ctx, x, y, radius, ratio, color, line = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, radius, radius * ratio, 0, 0, TAU);
  ctx.strokeStyle = color;
  ctx.lineWidth = line;
  ctx.stroke();
}

function glow(ctx, x, z, size, color) {
  const light = ctx.createRadialGradient(x, z, 0, x, z, size);
  light.addColorStop(0, color);
  light.addColorStop(1, 'transparent');
  ellipse(ctx, x, z, size, size, light);
}

function artwork(kind) {
  const sheet = document.createElement('canvas');
  sheet.width = sheet.height = 128;
  const ctx = sheet.getContext('2d');
  ctx.setTransform(2, 0, 0, 2, 64, 68);
  const [light, mid, dark] = layers[kind];
  const metal = ctx.createLinearGradient(-12, -21, 12, 16);
  metal.addColorStop(0, light);
  metal.addColorStop(0.34, mid);
  metal.addColorStop(1, dark);
  if (kind === 'hero') {
    shape(ctx, dark, [[-11,-9], [7,-11], [15,12], [7,16], [-2,12], [-16,16], [-10,6]], ink);
    shape(ctx, mid, [[-10,-8], [-3,-5], [-6,9], [-14,14]], ink);
    stroke(ctx, '#4b7487', 1.1, [[-14,14], [-8,13], [-4,10]]);
    ellipse(ctx, -5, 11, 3, 4, ink);
    ellipse(ctx, 5, 11, 3, 4, ink);
    shape(ctx, metal, [[-10,-10], [-8,-18], [1,-23], [9,-17], [12,-7], [5,1], [-5,1]], ink);
    shape(ctx, ink, [[-7,-11], [0,-15], [8,-10], [6,-3], [-4,-3]]);
    stroke(ctx, light, 1, [[-8,-13], [-5,-17], [1,-20]]);
    stroke(ctx, '#a9fff1', 1.5, [[1,-9],[5,-9]]);
    gem(ctx, -2, 2, 2.7, '#e9c785', 1);
    stroke(ctx, '#332631', 3.2, [[5,14],[17,-11]]);
    stroke(ctx, '#e1a878', 1.2, [[6,13],[17,-11]]);
    gem(ctx, 18, -13, 4.7, mid);
    gem(ctx, 18, -14, 2.6, light);
  } else if (kind === 'slime') {
    ctx.beginPath();
    ctx.moveTo(-16, 7);
    ctx.bezierCurveTo(-15, -4, -13, -15, 1, -16);
    ctx.bezierCurveTo(13, -17, 12, -6, 17, 3);
    ctx.bezierCurveTo(23, 13, 6, 15, -3, 14);
    ctx.bezierCurveTo(-15, 14, -19, 13, -16, 7);
    ctx.fillStyle = metal;
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ellipse(ctx, -6, -9, 5, 2.5, '#e2ffa4b0');
    ellipse(ctx, 8, -6, 2.2, 2.2, '#dcffb190');
    ellipse(ctx, -5, 1, 2.3, 3, '#234348');
    ellipse(ctx, 4, 0, 2.3, 3, '#234348');
    stroke(ctx, '#2c574b', 1.3, [[-1,6],[2,7],[5,5]]);
    ellipse(ctx, 10, 8, 4, 1.5, '#94dc846b');
  } else if (kind === 'wraith') {
    shape(ctx, metal, [[-15,14],[-10,2],[-10,-9],[-5,-16],[2,-20],[10,-13],[13,-2],[16,7],[8,6],[2,13],[-2,8]], ink);
    shape(ctx, '#352b58', [[-7,-9],[0,-14],[8,-9],[7,-2],[1,2],[-6,-2]]);
    stroke(ctx, light, 1.3, [[-8,-10],[-4,-15],[2,-18]]);
    ellipse(ctx, -3, -6, 1.8, 1.3, '#f4d5ff');
    ellipse(ctx, 4, -6, 1.8, 1.3, '#f4d5ff');
    stroke(ctx, '#c396e2b0', 1, [[-12,10],[-9,5],[-7,2]]);
  } else {
    const armored = kind === 'brute';
    const width = armored ? 12 : 8;
    stroke(ctx, dark, 5, [[-width * .5,3],[-7,12],[-10,13]]);
    stroke(ctx, dark, 5, [[width * .5,3],[7,12],[10,13]]);
    stroke(ctx, mid, 2.8, [[-width * .5,4],[-7,11],[-10,12]]);
    stroke(ctx, mid, 2.8, [[width * .5,4],[7,11],[10,12]]);
    shape(ctx, metal, [[-width,-6],[width,-6],[width-3,4],[0,8],[-width+3,4]], ink);
    for (let row = -1; row < 4; row += 3) stroke(ctx, dark, 1.5, [[-width+4,row],[0,row+1],[width-4,row]]);
    if (armored) {
      shape(ctx, metal, [[-18,-7],[-12,-13],[-5,-9],[-10,0],[-16,-1]], ink);
      shape(ctx, metal, [[18,-7],[12,-13],[5,-9],[10,0],[16,-1]], ink);
      stroke(ctx, dark, 3, [[15,-2],[19,10]]);
      gem(ctx, 18, 8, 5, mid, .8);
    } else {
      stroke(ctx, mid, 3, [[-7,-4],[-12,0],[-14,4]]);
      stroke(ctx, mid, 3, [[7,-4],[12,-1],[14,3]]);
    }
    shape(ctx, metal, [[-8,-8],[-11,-13],[-8,-20],[-3,-22],[5,-21],[10,-16],[10,-10],[6,-7],[5,-3],[-5,-3],[-6,-7]], ink);
    stroke(ctx, light, 1.1, [[-8,-15],[-5,-19],[1,-20]]);
    ellipse(ctx, -4, -12, 2.5, 2.3, ink);
    ellipse(ctx, 4, -12, 2.5, 2.3, ink);
    ellipse(ctx, -4, -12, 1, .9, armored ? '#ff9b7d' : '#fbde9a');
    ellipse(ctx, 4, -12, 1, .9, armored ? '#ff9b7d' : '#fbde9a');
    stroke(ctx, dark, 1, [[-2,-6],[-2,-4]]);
    stroke(ctx, dark, 1, [[2,-6],[2,-4]]);
  }
  return sheet;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = WIDTH * 2;
    this.backdrop.height = Math.ceil(HEIGHT * 2);
    this.sprites = Object.fromEntries(Object.keys(layers).map((kind) => [kind, artwork(kind)]));
    this.dust = Array.from({ length: 36 }, (_, i) => ({
      x: (i * 83.9) % WIDTH, z: (i * 79.3) % HEIGHT, drift: 4 + (i % 7), size: .7 + (i % 4) * .43,
    }));
    this.bg = new Image();
    this.bg.onload = () => this.paintBackdrop();
    this.bg.src = './assets/bg.jpg';
    this.paintBackdrop();
    this.clear();
    this.resize();
  }

  clear() {
    this.particles = [];
    this.rings = [];
    this.labels = [];
    this.chains = [];
    this.shake = 0;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    const base = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
    base.addColorStop(0, '#253938');
    base.addColorStop(.56, '#1c3735');
    base.addColorStop(1, '#080e19');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, WIDTH, HEIGHT + 1);
    if (this.bg.naturalWidth) {
      const scale = Math.max(WIDTH / this.bg.naturalWidth, HEIGHT / this.bg.naturalHeight);
      const w = this.bg.naturalWidth * scale;
      const h = this.bg.naturalHeight * scale;
      ctx.drawImage(this.bg, (WIDTH - w) * .43, (HEIGHT - h) / 2, w, h);
    }
    const shade = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    shade.addColorStop(0, '#071219b9');
    shade.addColorStop(.37, '#0b211b32');
    shade.addColorStop(.63, '#0b191c66');
    shade.addColorStop(1, '#070f19cf');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, WIDTH, HEIGHT + 1);
    const edges = ctx.createRadialGradient(WIDTH / 2, HEIGHT * .5, 115, WIDTH / 2, HEIGHT * .5, 360);
    edges.addColorStop(0, '#050b1300');
    edges.addColorStop(1, '#050b13cb');
    ctx.fillStyle = edges;
    ctx.fillRect(0, 0, WIDTH, HEIGHT + 1);
  }

  burst(event, color, count, speed = 90) {
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const force = speed * (.25 + Math.random() * .75);
      const ttl = .22 + Math.random() * .38;
      this.particles.push({
        x: event.x, z: event.z - 5, dx: Math.cos(angle) * force, dz: Math.sin(angle) * force,
        ttl, life: ttl, color, size: 1 + Math.random() * 3.3,
      });
    }
    if (this.particles.length > 460) this.particles.splice(0, this.particles.length - 460);
  }

  consume(events) {
    for (const event of events) {
      const { type, x, z } = event;
      if (type === 'hit') this.burst(event, PALETTE[event.element], 3, 47);
      if (type === 'soul' || type === 'cast' || type === 'dash') this.burst(event, PALETTE.arc, type === 'dash' ? 14 : 3);
      if (type === 'kill') {
        this.burst(event, PALETTE[event.kind], event.boss ? 46 : 12, event.boss ? 220 : 110);
        this.labels.push({ x, z: z - 12, ttl: .64, life: .64, text: '+' + event.points, color: '#fff1c0', size: event.boss ? 22 : 12 });
        if (event.combo % 6 === 0) {
          this.labels.push({ x: WIDTH / 2, z: 151, ttl: 1.1, life: 1.1, text: event.combo + ' CHAIN', color: '#f5d188', size: 19 });
        }
      }
      if (type === 'evolve' || type === 'guardian') {
        this.labels.push({ x: WIDTH / 2, z: 171, ttl: 2, life: 2, text: event.name || 'GUARDIAN APPROACHING', color: '#f5d188', size: 16 });
      }
      const color = { frost: PALETTE.frost, pulse: PALETTE.hurt, gate: PALETTE.arc, level: PALETTE.halo, evolve: PALETTE.halo, hurt: PALETTE.hurt }[type];
      if (color) {
        this.rings.push({ x, z, color, radius: event.radius || (type === 'gate' ? 85 : 51), ttl: .45 });
        this.burst(event, color, type === 'hurt' ? 12 : 22, 130);
      }
      if (type === 'hurt' || type === 'guardian' || type === 'pulse' || (type === 'kill' && event.boss)) {
        this.shake = Math.max(this.shake, type === 'hurt' ? 6 : 8);
      }
      if (type === 'chain') this.chains.push({ ...event, ttl: .13 });
    }
  }

  gate(x, z, time, tint, size, vertical = false) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, z);
    ctx.scale(size, size);
    const ratio = vertical ? 1 : .61;
    glow(ctx, 0, 0, 78, tint + '54');
    ellipse(ctx, 0, 0, 52, 52 * ratio, '#060e18d4');
    const inner = ctx.createRadialGradient(0, 0, 1, 0, 0, 47);
    inner.addColorStop(0, tint + '71');
    inner.addColorStop(1, tint + '00');
    ellipse(ctx, 0, 0, 47, 47 * ratio, inner);
    ring(ctx, 0, 0, 56, ratio, '#e6bf8170', 1);
    ring(ctx, 0, 0, 49, ratio, tint, 2);
    ring(ctx, 0, 0, 42, ratio, '#ecfff75d', .7);
    for (let i = 0; i < 12; i += 1) {
      const a = i * TAU / 12 + time * .28;
      const px = Math.cos(a);
      const pz = Math.sin(a) * ratio;
      stroke(ctx, tint + '95', 1.2, [[px * 53, pz * 53], [px * 61, pz * 61]]);
      if (i % 3 === 0) gem(ctx, px * 65, pz * 65, 2.5, '#ffe0a6', 1.2);
    }
    const pulse = 7 + Math.sin(time * 2.5) * 2;
    gem(ctx, 0, 0, pulse, tint, 1.62);
    gem(ctx, -1, -2, 3, '#f0ffef', 1.7);
    ctx.restore();
  }

  drawActor(kind, x, z, time, options = {}) {
    const ctx = this.ctx;
    const { size = 1, offset = 0, facing = 1, flash = 0, boss = false } = options;
    const bob = Math.sin(time * (kind === 'wraith' ? 6 : 9) + offset);
    ellipse(ctx, x, z + size * 8, size * 15, size * 5.5, '#05091788');
    if (boss) ring(ctx, x, z + 8, 27, .51, '#ffc58689', 1.1);
    ctx.save();
    ctx.translate(x, z - (kind === 'wraith' ? 5 : 0) + bob * 1.8);
    ctx.scale(size * facing, size * (kind === 'slime' ? 1 + bob * .08 : 1));
    if (flash > 0) ctx.filter = 'brightness(1.75)';
    ctx.drawImage(this.sprites[kind], -32, -34, 64, 64);
    ctx.filter = 'none';
    if (boss) {
      shape(ctx, '#efbd6a', [[-9,-23],[-11,-31],[-5,-27],[0,-34],[5,-27],[11,-31],[9,-23]], '#513b3e');
      gem(ctx, 0, -27, 2.1, '#fff0b5');
    }
    ctx.restore();
  }

  drawBolt(bolt, color, hostile) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(bolt.x, bolt.z);
    ctx.rotate(bolt.angle);
    ctx.shadowBlur = hostile ? 10 : 11;
    ctx.shadowColor = color;
    shape(ctx, color, [[-19,0],[-4,-3.3],[5,0],[-4,3.3]]);
    ellipse(ctx, .3, 0, 3.2, 1.6, '#fff8e2');
    ctx.restore();
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    for (const effect of this.rings) {
      effect.ttl -= dt;
      const phase = clamp(effect.ttl / .45, 0, 1);
      ctx.globalAlpha = phase;
      const radius = effect.radius * (1 - phase * .84);
      ring(ctx, effect.x, effect.z, radius, .82, effect.color, 1 + phase * 2.5);
      ring(ctx, effect.x, effect.z, radius * .9, .82, '#faffee', 1);
    }
    for (const chain of this.chains) {
      chain.ttl -= dt;
      ctx.globalAlpha = clamp(chain.ttl / .13, 0, 1);
      stroke(ctx, PALETTE.arc, 3, [[chain.x,chain.z],[(chain.x+chain.endX)/2+7,(chain.z+chain.endZ)/2-6],[chain.endX,chain.endZ]]);
    }
    for (const particle of this.particles) {
      particle.ttl -= dt;
      particle.x += particle.dx * dt;
      particle.z += particle.dz * dt;
      particle.dz += 38 * dt;
      ctx.globalAlpha = clamp(particle.ttl / particle.life, 0, 1);
      gem(ctx, particle.x, particle.z, particle.size, particle.color, 1.25);
    }
    for (const label of this.labels) {
      label.ttl -= dt;
      label.z -= 20 * dt;
      ctx.globalAlpha = clamp(label.ttl / .22, 0, 1);
      ctx.textAlign = 'center';
      ctx.font = '800 ' + label.size + 'px system-ui';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#141822';
      ctx.fillStyle = label.color;
      ctx.strokeText(label.text, clamp(label.x, 35, WIDTH - 35), label.z);
      ctx.fillText(label.text, clamp(label.x, 35, WIDTH - 35), label.z);
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter((effect) => effect.ttl > 0);
    this.rings = this.rings.filter((effect) => effect.ttl > 0);
    this.labels = this.labels.filter((effect) => effect.ttl > 0);
    this.chains = this.chains.filter((effect) => effect.ttl > 0);
  }

  draw(game, time, dt) {
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, WIDTH, HEIGHT);
    const title = game.phase === 'title';
    const tint = game.stage.tint;
    ctx.fillStyle = tint + '13';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    for (const mote of this.dust) {
      const z = (mote.z - (time * mote.drift) % HEIGHT + HEIGHT) % HEIGHT;
      const x = mote.x + Math.sin(time + mote.z) * 9;
      ctx.globalAlpha = .16 + (Math.sin(time * 1.8 + mote.x) + 1) * .19;
      ellipse(ctx, x, z, mote.size, mote.size, tint);
    }
    ctx.globalAlpha = 1;
    if (title) {
      this.gate(WIDTH / 2, 199, time, tint, 1.44, true);
      this.drawActor('bone', 70, 243, time, { size: 1.25, offset: 1 });
      this.drawActor('slime', 314, 251, time, { size: 1.22, offset: 3 });
      this.drawActor('hero', WIDTH / 2, 242, time, { size: 2.05 });
      return;
    }
    this.shake = Math.max(0, this.shake - dt * 30);
    ctx.save();
    const shake = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : this.shake;
    ctx.translate(Math.sin(time * 87) * shake, Math.cos(time * 111) * shake * .72);
    const { player } = game;
    glow(ctx, player.x, player.z, 98, '#68debb24');
    if (game.exitOpen) this.gate(EXIT.x, EXIT.y, time, tint, .55);
    for (const soul of game.souls) {
      const z = soul.z - 3 + Math.sin(time * 5 + soul.x) * 2;
      const color = soul.heal ? '#ff9c8c' : '#85f8dd';
      ellipse(ctx, soul.x, soul.z + 3, 6, 2.5, '#060f1caa');
      gem(ctx, soul.x, z, soul.heal ? 5 : 3.4, color);
      gem(ctx, soul.x - 1, z - 1, 1.3, '#f3ffdb');
    }
    const actors = [...game.enemies.filter((enemy) => enemy.hp > 0), player].sort((a, b) => a.z - b.z);
    for (const actor of actors) {
      if (actor === player) {
        ring(ctx, player.x, player.z + 7, 15, .48, '#94fbe3c9', 1.3);
        ctx.globalAlpha = player.invulnerable > 0 && Math.sin(time * 37) > 0 ? .45 : 1;
        this.drawActor('hero', player.x, player.z, time, { size: 1.04, facing: player.facing });
        ctx.globalAlpha = 1;
      } else {
        if (actor.windup > 0) {
          ring(ctx, actor.x, actor.z, 33 + (1 - actor.windup) * 45, .9, '#ff9f809d', 2);
          ring(ctx, actor.x, actor.z, 31, .86, '#ffb58e', 2);
        }
        this.drawActor(actor.kind, actor.x, actor.z, time, {
          size: actor.boss ? 1.78 : 1, facing: Math.cos(actor.heading) < 0 ? -1 : 1,
          offset: actor.offset, flash: actor.flash, boss: actor.boss,
        });
      }
    }
    for (const blade of game.orbit()) {
      ctx.save();
      ctx.translate(blade.x, blade.z);
      ctx.rotate(blade.angle);
      ctx.shadowBlur = 11;
      ctx.shadowColor = PALETTE.halo;
      gem(ctx, 0, 0, 6, PALETTE.halo, 1.6);
      gem(ctx, -1, 0, 2.3, '#fff8d4', 2.25);
      ctx.restore();
    }
    game.bolts.forEach((bolt) => this.drawBolt(bolt, PALETTE.arc, false));
    game.hazards.forEach((bolt) => this.drawBolt(bolt, PALETTE.hurt, true));
    this.drawEffects(dt);
    ctx.restore();
  }
}
