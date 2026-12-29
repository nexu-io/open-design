import { PALETTES, PHYSICS, TAU } from './config.js';

const RADIUS = 98;
const BLADE_LENGTH = 54;
const FRACTURES = [-2.96, -2.05, -.90, .10, 1.36, 2.14, TAU - 2.96];

function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function polygon(ctx, points, fill) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(...points[i]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function knife(ctx, accent, obstacle = false, scale = 1) {
  ctx.save();
  ctx.scale(scale, scale);
  const metal = ctx.createLinearGradient(-8, 0, 8, 0);
  metal.addColorStop(0, obstacle ? '#50273e' : '#605c73');
  metal.addColorStop(.46, obstacle ? '#e27492' : '#d8edf9');
  metal.addColorStop(.54, '#ffffff');
  metal.addColorStop(1, obstacle ? '#ff9ca6' : '#8da8c9');
  ctx.shadowColor = obstacle ? '#ff536e99' : accent;
  ctx.shadowBlur = obstacle ? 10 : 6;
  polygon(ctx, [[0, 0], [8, 18], [6, 36], [-6, 36], [-8, 20]], metal);
  ctx.shadowBlur = 0;
  polygon(ctx, [[0, 4], [2, 24], [0, 35], [-2, 25]], '#ffffffb0');
  polygon(ctx, [[-5, 37], [5, 37], [4, BLADE_LENGTH], [0, 57], [-4, BLADE_LENGTH]], '#142237');
  polygon(ctx, [[-10, 33], [0, 36], [10, 33], [7, 41], [-7, 41]], obstacle ? '#fa788b' : accent);
  ctx.fillStyle = obstacle ? '#f47b9b' : accent;
  ctx.fillRect(-2, 44, 4, 7);
  ctx.restore();
}

function makeSurface(palette, stage) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const random = randomSource(1907 + stage * 109);
  const base = ctx.createLinearGradient(0, 0, 512, 512);
  base.addColorStop(0, palette[1]);
  base.addColorStop(.37, palette[0]);
  base.addColorStop(.65, palette[1]);
  base.addColorStop(1, palette[0]);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 512);
  ctx.save();
  ctx.translate(256, 256);
  ctx.rotate(-.53);
  for (let i = 0; i < 118; i += 1) {
    const y = random() * 660 - 330;
    const bend = 25 + random() * 130;
    const curl = random() * 70 - 35;
    ctx.beginPath();
    ctx.moveTo(-365, y - 55);
    ctx.bezierCurveTo(-145, y + bend, 33, y - bend * .40, 165, y + curl);
    ctx.quadraticCurveTo(265, y + curl * 1.8, 365, y + 55);
    ctx.globalAlpha = .035 + random() * .22;
    ctx.strokeStyle = palette[i % 4];
    ctx.lineWidth = i % 6 === 0 ? 5 + random() * 14 : .5 + random() * 2;
    ctx.stroke();
  }
  ctx.restore();
  for (let i = 0; i < 11000; i += 1) {
    ctx.globalAlpha = random() * .23;
    ctx.fillStyle = i % 2 ? palette[3] : palette[0];
    ctx.fillRect(random() * 512, random() * 512, 1 + random() * 2, 1);
  }
  return canvas;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.surfaces = new Map();
    this.clock = 0;
    this.rotation = 0;
    this.clearEffects();
    const random = randomSource(493);
    this.stars = Array.from({ length: 114 }, () => ({
      x: random(), y: random(), size: random() ** 4 * 1.8 + .25, phase: random() * TAU,
    }));
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.max(1, Math.round(width * ratio));
    const pixelHeight = Math.max(1, Math.round(height * ratio));
    if (this.canvas.width !== pixelWidth) this.canvas.width = pixelWidth;
    if (this.canvas.height !== pixelHeight) this.canvas.height = pixelHeight;
    this.width = width;
    this.height = height;
    this.ratio = ratio;
    this.scale = Math.max(.01, Math.min(width / 390, height / 615));
    this.centerX = width / 2;
    this.centerY = height * .415;
    this.launchY = height * .77;
  }

  clearEffects() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
    this.broken = 0;
    this.collision = false;
  }

  react(event, game) {
    if (event.type === 'throw') return;
    const clash = event.type === 'clash';
    const broken = event.type === 'break';
    const palette = PALETTES[game.level.palette];
    this.shake = broken ? 11 : clash ? 8 : 3;
    this.flash = broken ? 1 : .45;
    this.collision = clash;
    if (broken) this.broken = .001;
    const count = broken ? 100 : clash ? 26 : 19;
    for (let i = 0; i < count; i += 1) {
      const angle = broken ? i / count * TAU : Math.PI / 2 + (Math.random() - .5) * 3.8;
      const speed = 30 + Math.random() * (broken ? 270 : 135);
      const life = .25 + Math.random() * (broken ? 1.08 : .4);
      this.particles.push({
        x: broken ? Math.cos(angle) * RADIUS * .65 : 0,
        y: broken ? Math.sin(angle) * RADIUS * .65 : RADIUS,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life, max: life, size: 1 + Math.random() * (broken ? 6 : 3),
        color: clash ? (i % 3 ? '#ff6689' : '#fff3c2') : palette[i % 4],
      });
    }
    if (!clash) {
      const label = broken ? '+' + (event.points + PHYSICS.clearBonus) :
        event.combo > 1 ? '+' + event.points + '  ×' + event.combo : '+' + event.points;
      this.popups.push({ label, life: 1, color: palette[3] });
    }
  }

  advance(dt, game) {
    this.clock += dt;
    if (game.phase === 'title') this.rotation += dt * .33;
    else this.rotation = game.rotation;
    if (game.phase === 'paused') return;
    if (this.broken) this.broken += dt;
    this.flash = Math.max(0, this.flash - dt * 2.8);
    this.shake = Math.max(0, this.shake - dt * 28);
    for (const particle of this.particles) {
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += dt * 72;
      particle.life -= dt;
    }
    for (const popup of this.popups) popup.life -= dt;
    this.particles = this.particles.filter(({ life }) => life > 0);
    this.popups = this.popups.filter(({ life }) => life > 0);
  }

  backdrop(palette) {
    const { ctx, width, height, background } = this;
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, '#080e23');
    gradient.addColorStop(.66, '#161736');
    gradient.addColorStop(1, '#070c1d');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    if (background.naturalWidth) {
      const scale = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.globalAlpha = .46;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const shade = ctx.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, '#060a1cea');
    shade.addColorStop(.42, '#0c112d62');
    shade.addColorStop(.72, '#100f2c50');
    shade.addColorStop(1, '#060a1cf7');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);

    const nebula = ctx.createRadialGradient(width * .5, this.centerY, 0, width * .5, this.centerY, width * .8);
    nebula.addColorStop(0, palette[1] + '65');
    nebula.addColorStop(1, palette[0] + '00');
    ctx.fillStyle = nebula;
    ctx.fillRect(0, 0, width, height);

    for (const star of this.stars) {
      const x = star.x * width;
      const y = star.y * height;
      ctx.globalAlpha = .17 + .50 * (.5 + .5 * Math.sin(this.clock * 1.2 + star.phase));
      ctx.fillStyle = star.size > 1 ? palette[3] : '#e0eaff';
      ctx.fillRect(x, y, star.size, star.size);
      if (star.size > 1.8) {
        ctx.fillRect(x - 3, y + .55, 7, .65);
        ctx.fillRect(x + .55, y - 3, .65, 7);
      }
    }
    ctx.globalAlpha = 1;
  }

  rings(palette, front, title) {
    const { ctx } = this;
    ctx.save();
    ctx.rotate(-.27);
    for (let i = 0; i < 6; i += 1) {
      const radius = 119 + i * 8;
      ctx.beginPath();
      ctx.ellipse(0, 0, radius, radius * .35, 0, front ? 0 : Math.PI, front ? Math.PI : TAU);
      ctx.strokeStyle = palette[2] + (title ? ['5f', '87', '50', '36', '64', '24'][i] : '25');
      ctx.lineWidth = i === 1 ? 2 : .75;
      ctx.stroke();
    }
    if (front && title) {
      const angle = this.clock * .50 % TAU;
      const x = 151 * Math.cos(angle);
      const y = 53 * Math.sin(angle);
      ctx.shadowColor = palette[2];
      ctx.shadowBlur = 10;
      circle(ctx, x, y, 2.4);
      ctx.fillStyle = palette[3];
      ctx.fill();
    }
    ctx.restore();
  }

  globe(game, palette, title) {
    const { ctx } = this;

    ctx.save();
    const glow = ctx.createRadialGradient(0, 0, RADIUS * .78, 0, 0, RADIUS * 1.52);
    glow.addColorStop(0, palette[2] + 'a0');
    glow.addColorStop(.35, palette[1] + '55');
    glow.addColorStop(1, palette[1] + '00');
    ctx.fillStyle = glow;
    circle(ctx, 0, 0, RADIUS * 1.52);
    ctx.fill();

    this.rings(palette, false, title);
    for (const blade of game.knives) {
      ctx.save();
      ctx.rotate(blade.angle + this.rotation - Math.PI / 2);
      ctx.translate(0, RADIUS - 9);
      knife(ctx, '#fbd381', blade.obstacle, .82);
      ctx.restore();
    }

    circle(ctx, 0, 0, RADIUS);
    ctx.save();
    ctx.clip();
    if (!this.surfaces.has(game.stage)) this.surfaces.set(game.stage, makeSurface(palette, game.stage));
    ctx.save();
    ctx.rotate(this.rotation);
    ctx.drawImage(this.surfaces.get(game.stage), -RADIUS, -RADIUS, RADIUS * 2, RADIUS * 2);
    ctx.restore();

    const light = ctx.createRadialGradient(-37, -53, 3, -16, -19, 126);
    light.addColorStop(0, palette[3] + 'be');
    light.addColorStop(.28, palette[2] + '51');
    light.addColorStop(.61, '#09103112');
    light.addColorStop(1, '#010716ee');
    ctx.fillStyle = light;
    ctx.fillRect(-RADIUS, -RADIUS, RADIUS * 2, RADIUS * 2);
    const side = ctx.createLinearGradient(-RADIUS, -RADIUS, RADIUS - 10, RADIUS);
    side.addColorStop(0, '#00000000');
    side.addColorStop(.64, '#00000000');
    side.addColorStop(1, '#010617a8');
    ctx.fillStyle = side;
    ctx.fillRect(-RADIUS, -RADIUS, RADIUS * 2, RADIUS * 2);

    ctx.rotate(this.rotation);
    const crackCount = Math.floor(game.hits / game.level.throws * 6);
    for (let i = 0; i < crackCount; i += 1) {
      ctx.save();
      ctx.rotate(i * 2.399);
      ctx.beginPath();
      ctx.moveTo(0, -100);
      ctx.lineTo(-10, -79);
      ctx.lineTo(2, -66);
      ctx.lineTo(-12, -49);
      ctx.lineTo(-5, -32);
      ctx.moveTo(2, -66);
      ctx.lineTo(20, -60);
      ctx.lineTo(25, -46);
      ctx.strokeStyle = palette[3] + 'ac';
      ctx.lineWidth = .85;
      ctx.shadowColor = palette[2];
      ctx.shadowBlur = 10;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    const atmosphere = ctx.createLinearGradient(-75, -85, 70, 85);
    atmosphere.addColorStop(0, palette[3]);
    atmosphere.addColorStop(.5, palette[2] + '35');
    atmosphere.addColorStop(1, palette[2] + '9d');
    circle(ctx, 0, 0, RADIUS);
    ctx.strokeStyle = atmosphere;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    this.rings(palette, true, title);
    ctx.restore();
  }

  shatteredGlobe(game, palette) {
    const { ctx, broken } = this;
    const texture = this.surfaces.get(game.stage);
    if (texture && broken < .65) {
      const travel = this.reduceMotion.matches ? 0 : broken * 115;
      for (let i = 1; i < FRACTURES.length; i += 1) {
        const start = FRACTURES[i - 1];
        const end = FRACTURES[i];
        const bearing = this.rotation + (start + end) / 2;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - broken / .65);
        ctx.translate(Math.cos(bearing) * travel, Math.sin(bearing) * travel + travel * broken * .55);
        ctx.rotate(this.rotation + travel * (i % 2 ? 1 : -1) * .003);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(start + .12) * 48, Math.sin(start + .12) * 48);
        ctx.arc(0, 0, RADIUS, start, end);
        ctx.lineTo(Math.cos(end + .12) * 48, Math.sin(end + .12) * 48);
        ctx.closePath();
        ctx.save();
        ctx.clip();
        ctx.drawImage(texture, -RADIUS, -RADIUS, RADIUS * 2, RADIUS * 2);
        ctx.restore();
        ctx.strokeStyle = palette[3];
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, (broken - .18) * 3.4));
    ctx.rotate(-.49);
    const aura = ctx.createRadialGradient(0, 0, 10, 0, 0, 108);
    aura.addColorStop(0, palette[2] + '85');
    aura.addColorStop(1, palette[1] + '00');
    circle(ctx, 0, 0, 108);
    ctx.fillStyle = aura;
    ctx.fill();
    ctx.translate(0, -61);
    knife(ctx, game.stage ? palette[2] : '#fbd381', false, 2.15);
    ctx.restore();
  }

  launcher(game, palette) {
    const { ctx } = this;
    const gap = (this.launchY - this.centerY) / this.scale;
    const ready = game.flight === null;
    const line = ctx.createLinearGradient(0, RADIUS + 15, 0, gap + 12);
    line.addColorStop(0, palette[2] + '70');
    line.addColorStop(1, '#fbdb8f00');
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 7]);
    ctx.beginPath();
    ctx.moveTo(0, RADIUS + 17);
    ctx.lineTo(0, gap);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#fbd381a0';
    ctx.beginPath();
    ctx.moveTo(-11, RADIUS + 22);
    ctx.lineTo(-11, RADIUS + 16);
    ctx.lineTo(11, RADIUS + 16);
    ctx.lineTo(11, RADIUS + 22);
    ctx.stroke();

    ctx.save();
    const progress = ready ? 0 : Math.min(1, game.flight / PHYSICS.flightTime);
    ctx.translate(0, gap - (gap - RADIUS + 9) * progress);
    if (!ready) {
      const trail = ctx.createLinearGradient(0, 25, 0, 120);
      trail.addColorStop(0, '#fff4cfdf');
      trail.addColorStop(1, '#ffcb6000');
      polygon(ctx, [[-4, 19], [4, 19], [1, 118], [-1, 118]], trail);
    }
    knife(ctx, '#fbd381', false, 1.08);
    ctx.restore();
  }

  effects(palette) {
    const { ctx } = this;
    if (this.flash > 0) {
      const y = this.broken ? 0 : RADIUS;
      ctx.globalAlpha = this.flash * .8;
      circle(ctx, 0, y, this.broken ? 140 + 65 * (1 - this.flash) : 9 + 25 * (1 - this.flash));
      ctx.strokeStyle = this.collision ? '#ff6689' : palette[3];
      ctx.lineWidth = this.broken ? 2 : 1;
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.globalAlpha = p.life / p.max;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size * .55);
    }
    ctx.textAlign = 'center';
    ctx.font = '800 18px system-ui';
    for (const popup of this.popups) {
      ctx.globalAlpha = Math.min(1, popup.life * 3);
      ctx.fillStyle = popup.color;
      ctx.fillText(popup.label, 0, RADIUS + 55 - (1 - popup.life) * 64);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    this.advance(dt, game);
    const { ctx } = this;
    const palette = PALETTES[game.level.palette];
    const title = game.phase === 'title';
    const centerY = title ? this.height * .45 : this.centerY;
    const scale = title ? Math.min(this.scale, this.height / 830) : this.scale;
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.backdrop(palette);
    ctx.save();
    const shake = this.reduceMotion.matches ? 0 : this.shake;
    ctx.translate(this.centerX + Math.sin(this.clock * 183) * shake,
      centerY + Math.cos(this.clock * 227) * shake * .66);
    ctx.scale(scale, scale);
    if (this.broken) this.shatteredGlobe(game, palette);
    else this.globe(game, palette, title);
    if (game.phase === 'playing' || game.phase === 'paused') this.launcher(game, palette);
    this.effects(palette);
    ctx.restore();
  }
}
