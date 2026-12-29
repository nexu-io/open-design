import { arena, palette } from './config.js';

const { width, height, breach } = arena;
const TAU = Math.PI * 2;
const orbit = Array.from({ length: 72 }, (_, i) => {
  const seed = (i * 43 % 73) / 73;
  return { x: 50 + (i * 97 % 300), y: (i * 137 % height), speed: 8 + seed * 28, size: 0.6 + seed * 1.3 };
});

function path(ctx, points, fill, stroke, lineWidth = 1) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  if (fill) {
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function ellipse(ctx, x, y, rx, ry, fill, stroke, lineWidth = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function gradient(ctx, y1, y2, stops) {
  const fill = ctx.createLinearGradient(0, y1, 0, y2);
  stops.forEach(([at, color]) => fill.addColorStop(at, color));
  return fill;
}

function light(ctx, x, y, radius, color, opacity = 1) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, color);
  fill.addColorStop(1, 'transparent');
  ctx.save();
  ctx.globalAlpha *= opacity;
  ellipse(ctx, x, y, radius, radius, fill);
  ctx.restore();
}

function wing(ctx, colors, side) {
  const [white, edge, medium, shadow] = colors;
  ctx.save();
  ctx.scale(side, 1);
  path(ctx, [[9, -12], [17, -22], [25, -19], [29, -8], [26, 6], [20, 11], [18, 27], [12, 30], [9, 12], [9, -12]],
    gradient(ctx, -22, 27, [[0, white], [.19, medium], [.53, shadow], [1, '#090e22']]), '#070d1c', 1.5);
  path(ctx, [[18, -19], [25, -16], [28, -8], [21, -10], [13, -7]], edge);
  path(ctx, [[24, -6], [27, -3], [24, 6], [20, 9]], shadow);
  path(ctx, [[13, 12], [19, 9], [17, 19], [16, 24], [13, 23]], medium);
  path(ctx, [[22, 11], [26, 7], [27, 16], [22, 24], [20, 23]], '#121a31', edge, .7);
  path(ctx, [[16, -22], [23, -18], [26, -11]], null, white, 1);
  ctx.restore();
}

function hero(ctx, x, z, color, size, rotation, clock) {
  const colors = palette[color];
  const [white, edge, medium, shadow] = colors;
  ctx.save();
  ctx.translate(x, z);
  ctx.scale(size, size);
  ctx.rotate(rotation);
  ellipse(ctx, 0, 27, 29, 9, '#030612bd');
  light(ctx, 0, 18, 40, edge, .19);
  const thrust = 8 + Math.sin(clock * 13 + x) * 3;
  for (const nozzle of [-13, 13]) {
    ctx.save();
    ctx.translate(nozzle, 25);
    path(ctx, [[-4, -2], [4, -2], [2, thrust], [0, thrust + 5], [-2, thrust]], gradient(ctx, -2, thrust + 5, [[0, white], [.28, edge], [1, 'transparent']]));
    ctx.restore();
  }
  wing(ctx, colors, -1);
  wing(ctx, colors, 1);
  path(ctx, [[-19, -6], [-12, -21], [0, -24], [12, -21], [19, -6], [16, 10], [8, 21], [0, 26], [-8, 21], [-16, 10], [-19, -6]],
    gradient(ctx, -24, 26, [[0, white], [.2, medium], [.48, '#1a2942'], [.72, medium], [1, shadow]]), '#0a1226', 1.6);
  path(ctx, [[-15, 0], [-10, 4], [-5, 16], [0, 19], [5, 16], [10, 4], [15, 0], [11, 12], [0, 22], [-11, 12]], medium);
  path(ctx, [[-12, 4], [0, 11], [12, 4], [7, 11], [0, 16], [-7, 11]], edge);
  path(ctx, [[-10, -19], [-7, -26], [0, -30], [7, -26], [10, -19], [10, -9], [5, -4], [-5, -4], [-10, -9], [-10, -19]],
    gradient(ctx, -30, -4, [[0, '#f4fafc'], [.27, white], [.52, medium], [1, shadow]]), '#091122', 1.25);
  path(ctx, [[-9, -17], [-5, -15], [5, -15], [9, -17], [7, -10], [0, -8], [-7, -10]], '#101c2f');
  path(ctx, [[-7, -15], [-3, -13], [3, -13], [7, -15]], null, edge, 1.5);
  path(ctx, [[-5, -23], [0, -26], [4, -24]], null, '#ffffffd9', 1);
  light(ctx, 0, 9, 9, edge, .7);
  path(ctx, [[0, 5], [3, 9], [0, 13], [-3, 9]], white);
  ctx.restore();
}

function robot(ctx, unit, clock) {
  const { x, z, radius, color, kind } = unit;
  const [white, bright, metal, dark] = palette[color];
  const [, steel, shell] = palette.steel;
  ctx.save();
  ctx.translate(x, z);
  ctx.scale(radius / 17, radius / 17);
  const bob = Math.sin(unit.age * 8) * 1.7;
  ellipse(ctx, 0, 16, 19, 5, '#040711be');
  light(ctx, 0, 10, 27, bright, .18);
  ctx.translate(0, bob);
  const spread = kind === 's' ? 5 : 0;
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    path(ctx, [[7, -9], [15, -15], [21 + spread, -10], [22 + spread, 2], [16, 13], [12, 15], [9, 5], [7, -9]],
      gradient(ctx, -15, 15, [[0, steel], [.3, metal], [.48, '#24253c'], [1, dark]]), '#090e20', 1.3);
    path(ctx, [[13, -10], [17, -12], [20 + spread, -8], [20 + spread, -5]], null, bright, 1);
    path(ctx, [[14, 8], [20, 3], [17, 11]], metal);
    if (kind === 'g' || kind === 'l' || kind === 'b') {
      path(ctx, [[15, 5], [19, 4], [18, 15], [16, 19], [13, 16]], shell, '#0d1326');
      path(ctx, [[14, 15], [18, 15]], null, bright, 1.3);
    }
    ctx.restore();
  }
  path(ctx, [[-11, -12], [-6, -17], [6, -17], [11, -12], [14, -3], [12, 8], [6, 15], [-6, 15], [-12, 8], [-14, -3], [-11, -12]],
    gradient(ctx, -17, 15, [[0, steel], [.23, shell], [.57, dark], [.84, metal], [1, '#1a172b']]), '#090e20', 1.4);
  path(ctx, [[-10, -9], [0, -14], [9, -10]], null, '#b5c7df', 1);
  path(ctx, [[-11, 2], [-7, -3], [7, -3], [11, 2], [7, 8], [-7, 8]], '#0b1224');
  light(ctx, 0, 3, 10, bright, .6 + Math.sin(clock * 9) * .1);
  path(ctx, [[-7, 2], [-4, 1], [4, 1], [7, 2], [5, 5], [-5, 5]], unit.flash > 0 ? '#fff' : bright);
  path(ctx, [[-4, 3], [4, 3]], null, white, 1);
  ctx.restore();
  if (unit.hp < unit.maxHp || kind === 'b') {
    const span = radius * 1.55;
    ctx.fillStyle = '#131829';
    ctx.fillRect(x - span / 2, z - radius - 8, span, 3);
    ctx.fillStyle = bright;
    ctx.fillRect(x - span / 2, z - radius - 8, span * unit.hp / unit.maxHp, 3);
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.clock = 0;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.rings = [];
    this.shake = 0;
    this.flash = 0;
    this.banner = null;
  }

  effect(type, data) {
    if (type === 'wave') {
      this.banner = { text: 'WAVE ' + data.wave, life: 1.6 };
      return;
    }
    if (type === 'win' || type === 'loss') return;
    const tint = palette[data.color ?? 'teal'][1];
    if (type === 'kill') {
      this.burst(data.x, data.z, tint, data.kind === 'b' ? 40 : 17, 126);
      this.rings.push({ x: data.x, z: data.z, color: tint, life: .45, max: .45, radius: data.radius * 2.8 });
      this.popups.push({ x: data.x, z: data.z, points: data.points, combo: data.combo, life: 1.13 });
      this.shake = Math.max(this.shake, data.kind === 'b' ? 11 : 2.5);
    } else if (type === 'hit' || type === 'block') {
      this.burst(data.x, data.z, tint, type === 'hit' ? 3 : 11, 88);
    } else if (type === 'shield' || type === 'damage') {
      const color = type === 'damage' ? palette.hostile[1] : tint;
      this.rings.push({ x: data.x, z: data.z, color, life: .55, max: .55, radius: 94 });
      this.burst(data.x, data.z, color, 22, 105);
      if (type === 'damage') {
        this.shake = 9;
        this.flash = .37;
      }
    }
  }

  burst(x, z, color, count, speed) {
    for (let i = 0; i < count && this.particles.length < 360; i++) {
      const angle = Math.random() * TAU;
      const force = speed * (.24 + Math.random());
      const life = .19 + Math.random() * .51;
      this.particles.push({ x, z, vx: Math.cos(angle) * force, vz: Math.sin(angle) * force, life, max: life, color });
    }
  }

  advance(dt, phase) {
    if (phase === 'paused') return;
    this.clock += dt;
    this.flash = Math.max(0, this.flash - dt * 1.8);
    this.shake *= Math.exp(-dt * 12);
    this.rings = this.rings.filter(ring => (ring.life -= dt) > 0);
    this.popups = this.popups.filter(popup => {
      popup.z -= dt * 34;
      return (popup.life -= dt) > 0;
    });
    this.particles = this.particles.filter(particle => {
      particle.x += particle.vx * dt;
      particle.z += particle.vz * dt;
      particle.vz += dt * 42;
      return (particle.life -= dt) > 0;
    });
    if (this.banner && (this.banner.life -= dt) <= 0) this.banner = null;
  }

  resize() {
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const bounds = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.round(bounds.width * pixelRatio) || width;
    this.canvas.height = Math.round(bounds.height * pixelRatio) || height;
  }

  backdrop(isTitle) {
    const { ctx, background, clock } = this;
    ctx.fillStyle = gradient(ctx, 0, height, [[0, '#071324'], [.47, '#12172f'], [1, '#0d202d']]);
    ctx.fillRect(0, 0, width, height);
    if (background.complete && background.naturalWidth) {
      const scale = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
    }
    if (isTitle) {
      light(ctx, 200, 360, 172, '#2967a2', .52);
      light(ctx, 200, 438, 99, '#36b6c2', .26);
    }
    for (const star of orbit) {
      const y = (star.y - clock * star.speed % height + height) % height;
      ctx.globalAlpha = .17 + star.size * .21;
      ctx.fillStyle = star.size > 1.3 ? '#9bfbf6' : '#84abe4';
      ctx.fillRect(star.x, y, star.size, star.size * 1.8);
    }
    ctx.globalAlpha = 1;
  }

  titleScene() {
    const { ctx, clock } = this;
    ctx.save();
    ctx.translate(200, 365);
    for (const [radius, color, phase] of [[94, '#65faff76', 0], [111, '#7cafff39', 2], [124, '#78dbf543', 3.3]]) {
      ellipse(ctx, 0, 0, radius, radius * .84, null, '#71b5e829');
      ctx.beginPath();
      ctx.ellipse(0, 0, radius, radius * .84, 0, phase + clock * .4, phase + clock * .4 + 1.52);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    for (let i = 0; i < 24; i++) {
      const angle = i * TAU / 24;
      path(ctx, [
        [Math.cos(angle) * 116, Math.sin(angle) * 97],
        [Math.cos(angle) * 121, Math.sin(angle) * 102],
      ], null, '#9ceaf478');
    }
    path(ctx, [[-110, 33], [0, -89], [110, 33], [0, 113], [-110, 33]], null, '#6dd3ef38');
    ctx.restore();

    for (const [x, y, color] of [[58, 334, '#a8a9fc'], [338, 379, '#ffa7bd'], [321, 293, '#8af8e7'], [79, 436, '#8af8e7']]) {
      const offset = Math.sin(clock * 2 + x) * 7;
      light(ctx, x, y + offset, 15, color, .34);
      path(ctx, [[x, y + offset - 5], [x + 3, y + offset], [x, y + offset + 5], [x - 3, y + offset]], color);
    }
    const bob = Math.sin(clock * 2.3) * 4;
    hero(ctx, 123, 381 - bob * .6, 'lilac', 1.42, -.25, clock);
    hero(ctx, 277, 381 + bob * .6, 'amber', 1.42, .25, clock);
    hero(ctx, 200, 369 + bob, 'teal', 2.05, 0, clock);
    ellipse(ctx, 200, 447, 113, 11, null, '#6fffee45');
    ellipse(ctx, 200, 447, 83, 5, null, '#6fffee30');
  }

  battlefield(game) {
    const { ctx, clock } = this;
    ctx.fillStyle = gradient(ctx, breach - 16, breach + 17, [[0, 'transparent'], [.53, '#5cf6ea38'], [1, 'transparent']]);
    ctx.fillRect(39, breach - 16, 322, 33);
    ctx.setLineDash([9, 6]);
    ctx.lineDashOffset = -clock * 22;
    path(ctx, [[42, breach], [358, breach]], null, '#70f9ebbb', 1.2);
    ctx.setLineDash([]);

    for (const enemy of game.enemies) robot(ctx, enemy, clock);
    if (game.focusTime > 0 && game.focus?.hp > 0) {
      const { x, z, radius } = game.focus;
      ctx.save();
      ctx.translate(x, z);
      ctx.rotate(clock * .68);
      const r = radius + 8;
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 2);
        path(ctx, [[-r, -r + 9], [-r, -r], [-r + 9, -r]], null, '#a6fff0', 1.6);
      }
      ctx.restore();
    }
    for (const shot of game.shots) {
      const [white, color] = palette[shot.color];
      const end = [shot.x, shot.z];
      const tail = [shot.x - Math.cos(shot.angle) * 14, shot.z - Math.sin(shot.angle) * 14];
      path(ctx, [tail, end], null, color + '70', 5);
      path(ctx, [tail, end], null, white, 1.7);
    }
    for (const bolt of game.bolts) {
      light(ctx, bolt.x, bolt.z, 13, '#ff5e93', .8);
      path(ctx, [[bolt.x - bolt.vx * .051, bolt.z - bolt.vz * .051], [bolt.x, bolt.z]], null, '#ff6997', 3);
      ellipse(ctx, bolt.x, bolt.z, 3.1, 3.1, '#ffe1e9');
    }
    const { x, z, aim } = game.player;
    const tilt = Math.sin(aim + Math.PI / 2) * .34;
    for (const unit of arena.squad) hero(ctx, x + unit.x, z + unit.y, unit.color, unit.x ? .53 : .77, tilt, clock);
    if (game.shield > 0) this.shield(x, z);
    this.effects();
  }

  shield(x, z) {
    const { ctx, clock } = this;
    light(ctx, x, z + 7, 77, '#63eeda', .16);
    const radius = 52 + Math.sin(clock * 8) * 2;
    ellipse(ctx, x, z + 6, radius, radius * .92, '#5dffd111', '#9bfff0', 1.25);
    ctx.save();
    ctx.translate(x, z + 6);
    ctx.rotate(clock * .5);
    ctx.setLineDash([22, 13]);
    ellipse(ctx, 0, 0, radius + 4, radius + 4, null, '#51dddb9c', 1.4);
    ctx.restore();
  }

  effects() {
    const { ctx, rings, particles, popups, banner } = this;
    for (const ring of rings) {
      const alpha = ring.life / ring.max;
      ctx.globalAlpha = alpha;
      const radius = ring.radius * (1 - alpha * .82);
      ellipse(ctx, ring.x, ring.z, radius, radius * .76, null, ring.color, 1.6);
    }
    for (const p of particles) {
      const alpha = p.life / p.max;
      ctx.globalAlpha = alpha;
      path(ctx, [[p.x, p.z], [p.x - p.vx * .043, p.z - p.vz * .043]], null, p.color, 1 + 2.1 * alpha);
    }
    ctx.textAlign = 'center';
    for (const popup of popups) {
      const x = Math.max(72, Math.min(328, popup.x));
      ctx.globalAlpha = Math.min(1, popup.life * 2.8);
      ctx.font = '800 17px system-ui';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#091322';
      ctx.fillStyle = '#edfff8';
      ctx.strokeText('+' + popup.points, x, popup.z);
      ctx.fillText('+' + popup.points, x, popup.z);
      if (popup.combo > 1) {
        ctx.fillStyle = '#ffe197';
        ctx.font = '800 10px system-ui';
        ctx.fillText(popup.combo + '× COMBO', x, popup.z - 15);
      }
    }
    if (banner) {
      ctx.globalAlpha = Math.min(1, banner.life * 2.5);
      ctx.fillStyle = gradient(ctx, 310, 379, [[0, '#08122100'], [.34, '#101f38e6'], [.68, '#101f38e6'], [1, '#08122100']]);
      ctx.fillRect(60, 310, 280, 69);
      ctx.fillStyle = '#b4fff4';
      ctx.font = '850 20px system-ui';
      ctx.fillText(banner.text, 200, 350);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    const { ctx, canvas } = this;
    this.advance(dt, game.phase);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    this.backdrop(game.phase === 'title');
    if (game.phase === 'title') {
      this.titleScene();
      return;
    }
    ctx.save();
    if (this.shake > .15 && !this.reduce) {
      ctx.translate(Math.sin(this.clock * 113) * this.shake, Math.cos(this.clock * 140) * this.shake * .65);
    }
    this.battlefield(game);
    ctx.restore();
    if (this.flash > 0 && !this.reduce) {
      ctx.fillStyle = 'rgba(255, 49, 103, ' + this.flash * .45 + ')';
      ctx.fillRect(0, 0, width, height);
    }
  }
}
