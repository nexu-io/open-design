import { BUFFS, FIELD, LEVELS, STRAINS } from './config.js';

const { width, height, breach } = FIELD;
const TAU = Math.PI * 2;
const between = (min, max) => min + Math.random() * (max - min);

function radial(ctx, x, y, radius, stops) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  stops.forEach(([offset, color]) => fill.addColorStop(offset, color));
  return fill;
}

function circle(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
}

function shape(ctx, points, color, edge) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = .9;
    ctx.stroke();
  }
}

function ring(ctx, r, color, size = 1) {
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.lineWidth = size;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function specimenSprite(strain) {
  const canvas = document.createElement('canvas');
  const { radius: r, colors: [light, neon, mid, dark], lobes } = strain;
  const extent = Math.ceil(r * 1.65);
  canvas.width = canvas.height = extent * 4;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  ctx.translate(extent, extent);
  circle(ctx, 2, 5, r * 1.50, radial(ctx, 2, 5, r * 1.5, [[0, '#030619dc'], [.75, '#0306199e'], [1, '#03061900']]));
  circle(ctx, 0, 0, r * 1.58, radial(ctx, 0, 0, r * 1.58, [[0, neon + '88'], [.67, neon + '3c'], [1, neon + '00']]));

  for (let i = 0; i < lobes; i++) {
    ctx.save();
    ctx.rotate(i * TAU / lobes);
    ctx.lineCap = 'round';
    ctx.lineWidth = r * .23;
    ctx.strokeStyle = mid;
    ctx.beginPath();
    ctx.moveTo(0, -r * .67);
    ctx.quadraticCurveTo(r * .07, -r * .89, r * .04, -r * 1.03);
    ctx.stroke();
    circle(ctx, r * .04, -r * 1.04, r * .175, neon);
    circle(ctx, .3, -r * 1.09, r * .071, light);
    ctx.restore();
  }

  const skin = radial(ctx, -r * .28, -r * .38, r * 1.37,
    [[0, light], [.29, neon], [.56, mid], [.82, dark], [1, neon]]);
  circle(ctx, 0, 0, r * .86, skin);
  ring(ctx, r * .82, neon + 'c9', r * .045);
  ring(ctx, r * .59, light + '31', r * .034);
  circle(ctx, r * .08, r * .11, r * .36, dark + 'bb');
  circle(ctx, r * .07, r * .08, r * .29, radial(ctx, r * .03, r * .03, r * .37,
    [[0, light], [.26, neon], [.74, mid], [1, dark]]));
  circle(ctx, -r * .42, -r * .22, r * .12, light + 'b2');
  circle(ctx, r * .49, r * .19, r * .067, light + 'a4');
  circle(ctx, -r * .30, r * .43, r * .057, light + '6b');

  ctx.beginPath();
  ctx.ellipse(-r * .24, -r * .43, r * .29, r * .12, -.43, 0, TAU);
  ctx.fillStyle = light + 'ce';
  ctx.fill();
  return { canvas, extent };
}

function shipArt(ctx, x, y, time, thrust, shield, invincible, rapid) {
  ctx.save();
  ctx.translate(x, y);
  if (invincible && Math.floor(time * 15) % 2) ctx.globalAlpha = .45;
  ctx.fillStyle = radial(ctx, 0, 9, 31, [[0, '#32e9f080'], [.45, '#3799ff36'], [1, '#24e5ed00']]);
  ctx.fillRect(-32, -23, 64, 64);
  ctx.rotate(thrust * .17);
  const flame = (Math.sin(time * 40) + Math.cos(time * 57)) * 2;
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    const jet = ctx.createLinearGradient(0, 8, 0, 35);
    jet.addColorStop(0, '#f8fffc');
    jet.addColorStop(.32, rapid ? '#ffde7d' : '#56f1fb');
    jet.addColorStop(1, '#359aff00');
    shape(ctx, [[5, 10], [14, 9], [9, 29 + flame]], jet);
    const wing = ctx.createLinearGradient(0, -5, 15, 16);
    wing.addColorStop(0, '#c6f7ff');
    wing.addColorStop(.42, '#5283b7');
    wing.addColorStop(1, '#1d244a');
    shape(ctx, [[2, -12], [10, -3], [20, 12], [17, 17], [7, 11]], wing, '#97e9fa');
    shape(ctx, [[14, 5], [19, 11], [17, 14], [14, 12]], '#43ffe3');
    shape(ctx, [[7, -12], [11, -12], [13, 8], [8, 7]], '#233f62', '#76bccc');
    shape(ctx, [[8, -13], [10, -13], [11, -7], [8, -7]], '#a4ffff');
    ctx.restore();
  }
  const armor = ctx.createLinearGradient(-7, -2, 9, 4);
  armor.addColorStop(0, '#77acc9');
  armor.addColorStop(.34, '#eeffff');
  armor.addColorStop(.57, '#a9e6fb');
  armor.addColorStop(1, '#466e9d');
  shape(ctx, [[0, -25], [8, -11], [8, 7], [0, 16], [-8, 7], [-8, -11]], armor, '#e3ffff');
  shape(ctx, [[0, -16], [4, -6], [4, 4], [0, 9], [-4, 4], [-4, -6]], '#145489', '#72fcff');
  shape(ctx, [[0, -13], [-2, -5], [-2, 1], [1, -5]], '#bbfff6');
  if (shield) {
    circle(ctx, 0, 0, 29, radial(ctx, 0, 0, 29, [[0, '#78fff000'], [.78, '#78fff018'], [1, '#78fff05c']]));
    ring(ctx, 26.5 + Math.sin(time * 7), '#8ffff8b0', 1.5);
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = width * 2;
    this.backdrop.height = height * 2;
    this.sprites = Object.fromEntries(Object.entries(STRAINS).map(([type, strain]) => [type, specimenSprite(strain)]));
    this.image = new Image();
    this.image.onload = () => this.paintBackdrop();
    this.image.src = './assets/bg.jpg';
    this.paintBackdrop();
    this.dust = Array.from({ length: 52 }, () => ({
      x: between(3, width - 3), y: between(0, height), speed: between(11, 56), size: between(.5, 1.65)
    }));
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.reset();
    this.resize();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
  }

  resize() {
    const { width: w, height: h } = this.canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(w * density));
    this.canvas.height = Math.max(1, Math.round(h * density));
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    const base = ctx.createLinearGradient(0, 0, width, height);
    base.addColorStop(0, '#1f2c59');
    base.addColorStop(.55, '#121c37');
    base.addColorStop(1, '#161029');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    if (this.image.naturalWidth) {
      const scale = Math.max(width / this.image.naturalWidth, height / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      ctx.globalAlpha = .35;
      ctx.filter = 'grayscale(1) contrast(1.26) brightness(.65)';
      ctx.drawImage(this.image, (width - w) / 2, (height - h) / 2, w, h);
      ctx.filter = 'none';
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = radial(ctx, width / 2, height * .44, 365, [[0, '#385a9b23'], [.58, '#131a32aa'], [1, '#090c20f4']]);
    ctx.fillRect(0, 0, width, height);
    ctx.lineWidth = .7;
    ctx.strokeStyle = '#9cd7ff10';
    ctx.beginPath();
    for (let y = 16; y < height; y += 24) {
      ctx.moveTo(13, y);
      ctx.lineTo(width - 13, y);
    }
    for (let x = 12; x < width; x += 24) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    ctx.stroke();

    for (const x of [12, width - 12]) {
      ctx.fillStyle = '#74e4f228';
      ctx.fillRect(x, 0, 1, height);
      for (let y = 85; y < height; y += 41) {
        ctx.fillStyle = y % 2 ? '#80e8fb6b' : '#8695c340';
        ctx.fillRect(x - 2, y, 5, 2);
      }
    }
  }

  scenery(time, active) {
    const ctx = this.ctx;
    ctx.drawImage(this.backdrop, 0, 0, width, height);
    for (const point of this.dust) {
      const y = (point.y + time * point.speed) % height;
      ctx.fillStyle = point.size > 1.1 ? '#90cafe7a' : '#8ce9f944';
      ctx.fillRect(point.x, y, point.size, point.size * 2);
    }
    if (!active) return;
    for (let x = 18; x < width - 18; x += 9) {
      ctx.fillStyle = '#fbb77950';
      ctx.fillRect(x, breach, 4, 1);
    }
    ctx.fillStyle = '#ffd1a18e';
    ctx.font = '700 7px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('CONTAINMENT LINE', width / 2, breach + 12);
  }

  foe(foe, time) {
    const ctx = this.ctx;
    const { canvas, extent } = this.sprites[foe.type];
    ctx.save();
    ctx.translate(foe.x, foe.y);
    ctx.rotate(foe.phase + foe.age * foe.spin);
    const pulse = 1 + Math.sin(time * 5 + foe.phase) * .035;
    ctx.scale(pulse, pulse);
    ctx.drawImage(canvas, -extent, -extent, extent * 2, extent * 2);
    if (foe.flash > 0) {
      circle(ctx, 0, 0, foe.radius * .85, '#ffffff6b');
    }
    ctx.restore();
    if (foe.hp < foe.maxHp && foe.maxHp > 2) {
      const half = foe.radius * .78;
      ctx.fillStyle = '#10172bdf';
      ctx.fillRect(foe.x - half - 1, foe.y + foe.radius + 5, half * 2 + 2, 4);
      ctx.fillStyle = foe.colors[0];
      ctx.fillRect(foe.x - half, foe.y + foe.radius + 6, half * 2 * foe.hp / foe.maxHp, 2);
    }
  }

  attract(time) {
    const ctx = this.ctx;
    const orbitX = width / 2;
    const orbitY = 323;
    ctx.save();
    ctx.translate(orbitX, orbitY);
    ring(ctx, 82, '#77edff43');
    ring(ctx, 66, '#77edff22');
    ctx.rotate(time * .23);
    ctx.setLineDash([15, 9, 2, 9]);
    ring(ctx, 88, '#77edff58');
    ctx.restore();
    circle(ctx, orbitX, orbitY, 104, radial(ctx, orbitX, orbitY, 104, [[0, '#df68d867'], [.51, '#775ce93f'], [1, '#725aff00']]));

    const orbiters = [
      ['drifter', 92, 319, .76], ['split', 180, 315, 1.57],
      ['dart', 256, 294, .86], ['shell', 238, 369, .71], ['fragment', 117, 370, .8]
    ];
    for (const [type, x, y, scale] of orbiters) {
      const { canvas, extent } = this.sprites[type];
      ctx.save();
      ctx.translate(x + Math.sin(time * .9 + x) * 7, y + Math.cos(time * 1.35 + y) * 8);
      ctx.rotate(time * (x > 180 ? -.24 : .28));
      const size = extent * scale;
      ctx.drawImage(canvas, -size, -size, size * 2, size * 2);
      ctx.restore();
    }
    shipArt(ctx, orbitX + Math.sin(time * .7) * 19, 408 + Math.sin(time * 2.3) * 3, time, 0, false, false, false);
  }

  projectile(shot) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(shot.x, shot.y);
    ctx.rotate(Math.atan2(shot.vx, -shot.vy));
    const light = shot.seeker ? '#ffb5ea' : '#76fff0';
    const trail = ctx.createLinearGradient(0, -8, 0, 14);
    trail.addColorStop(0, '#ffffff');
    trail.addColorStop(.31, light);
    trail.addColorStop(1, light + '00');
    ctx.fillStyle = trail;
    ctx.fillRect(-4, -8, 8, 22);
    ctx.fillStyle = '#f4ffff';
    ctx.fillRect(-1.25, -7, 2.5, 10);
    ctx.restore();
  }

  pickup(drop, time) {
    const ctx = this.ctx;
    const { color } = BUFFS[drop.type];
    ctx.save();
    ctx.translate(drop.x, drop.y);
    circle(ctx, 0, 0, 19, radial(ctx, 0, 0, 19, [[0, color + '9b'], [1, color + '00']]));
    ctx.rotate(time * 1.5);
    shape(ctx, [[0, -11], [10, 0], [0, 11], [-10, 0]], '#162a46', color);
    ctx.rotate(-time * 1.5);
    const marks = {
      repair: [[-1.5, -5], [1.5, -5], [1.5, -1.5], [5, -1.5], [5, 1.5], [1.5, 1.5], [1.5, 5], [-1.5, 5], [-1.5, 1.5], [-5, 1.5], [-5, -1.5], [-1.5, -1.5]],
      rapid: [[1, -7], [-4, .5], [0, .5], [-1, 7], [5, -1], [1, -1]],
      shield: [[0, -5.5], [5, -3.5], [4, 2], [0, 6], [-4, 2], [-5, -3.5]]
    };
    shape(ctx, marks[drop.type], color);
    ctx.restore();
  }

  react(event) {
    const { kind, x, y, color } = event;
    if (kind === 'pop') {
      this.burst(x, y, color, event.size > 25 ? 32 : 19, 170);
      this.shake = Math.max(this.shake, event.size * .105);
      this.popups.push({ x, y: Math.max(43, y), age: 0, color, label: event.combo >= 3
        ? '+' + event.points + '  /  ' + event.combo + ' HIT' : '+' + event.points });
    }
    if (kind === 'hit') this.burst(x, y, color, 3, 75);
    if (kind === 'collect' || kind === 'absorb' || kind === 'damage') {
      const accent = color || (kind === 'damage' ? '#ff796f' : '#80fff0');
      this.burst(x, y, accent, 29, 190);
      this.shake = kind === 'damage' ? 8 : 3;
      if (event.label) this.popups.push({ x, y, age: 0, color: accent, label: event.label });
    }
  }

  burst(x, y, color, count, speed) {
    const available = Math.min(450 - this.particles.length, this.reduced.matches ? Math.ceil(count / 3) : count);
    for (let i = 0; i < available; i++) {
      const angle = between(0, TAU);
      const force = between(speed * .12, speed);
      this.particles.push({ x, y, color, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force,
        size: between(.8, 3.5), age: 0, span: between(.18, .56) });
    }
  }

  effects(dt) {
    const ctx = this.ctx;
    this.particles = this.particles.filter(part => {
      part.age += dt;
      if (part.age >= part.span) return false;
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.vy += 65 * dt;
      ctx.globalAlpha = 1 - part.age / part.span;
      ctx.fillStyle = part.color;
      ctx.fillRect(part.x, part.y, part.size, part.size);
      return true;
    });
    this.popups = this.popups.filter(popup => {
      popup.age += dt;
      if (popup.age >= .82) return false;
      ctx.globalAlpha = Math.min(1, (.82 - popup.age) * 4);
      ctx.font = '900 12px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#101429';
      ctx.fillStyle = popup.color;
      const x = Math.max(40, Math.min(width - 40, popup.x));
      const y = popup.y - 17 - popup.age * 40;
      ctx.strokeText(popup.label, x, y);
      ctx.fillText(popup.label, x, y);
      return true;
    });
    ctx.globalAlpha = 1;
  }

  telemetry(game) {
    const ctx = this.ctx;
    ctx.save();
    ctx.textAlign = 'center';
    if (game.mode === 'playing' && game.waveTime < 1.65) {
      ctx.globalAlpha = Math.min(1, game.waveTime * 8, (1.65 - game.waveTime) * 4);
      const banner = ctx.createLinearGradient(36, 0, width - 36, 0);
      banner.addColorStop(0, '#111b3500');
      banner.addColorStop(.24, '#121c38e8');
      banner.addColorStop(.76, '#121c38e8');
      banner.addColorStop(1, '#111b3500');
      ctx.fillStyle = banner;
      ctx.fillRect(36, 112, width - 72, 38);
      ctx.fillStyle = '#93feed';
      ctx.font = '800 8px system-ui';
      ctx.fillText('DEPLOYING', width / 2, 125);
      ctx.font = '850 15px system-ui';
      ctx.fillStyle = '#effaff';
      ctx.fillText(LEVELS[game.level].name, width / 2, 142);
    }
    ctx.globalAlpha = 1;
    const active = ['rapid', 'shield'].filter(type => game.player[type] > 0);
    active.forEach((type, index) => {
      const buff = BUFFS[type];
      const x = width / 2 + (index - (active.length - 1) / 2) * 92;
      const y = height - 19;
      ctx.font = '800 9px system-ui';
      ctx.fillStyle = buff.color;
      ctx.fillText(buff.label, x, y - 3);
      ctx.fillStyle = '#607b9450';
      ctx.fillRect(x - 30, y + 2, 60, 2);
      ctx.fillStyle = buff.color;
      ctx.fillRect(x - 30, y + 2, 60 * game.player[type] / buff.duration, 2);
    });
    ctx.restore();
  }

  draw(game, time, dt) {
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    const still = this.reduced.matches;
    const visualTime = still ? time * .25 : time;
    this.scenery(visualTime, game.mode !== 'title');
    if (game.mode === 'title') {
      this.attract(visualTime);
      return;
    }

    this.shake = Math.max(0, this.shake - dt * 32);
    ctx.save();
    if (!still && this.shake) ctx.translate(between(-this.shake, this.shake), between(-this.shake, this.shake) * .65);
    for (const foe of game.foes) this.foe(foe, visualTime);
    for (const drop of game.drops) this.pickup(drop, visualTime);
    for (const shot of game.shots) this.projectile(shot);
    this.effects(dt);
    const { x, y, invincible, shield, rapid } = game.player;
    if (game.mode !== 'gameover') {
      const thrust = Math.max(-1, Math.min(1, (game.target.x - x) / 25));
      shipArt(ctx, x, y, visualTime, thrust, shield, invincible, rapid);
    }
    ctx.restore();
    this.telemetry(game);
  }
}
