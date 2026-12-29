import { FIELD, POWER } from './config.js';

const { width, height, side, ceiling, paddleY, radius } = FIELD;

function rounded(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function circle(ctx, x, y, r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, points, color, lineWidth = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.stroke();
}

function powerGlyph(ctx, name, x, y, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (name) {
    case 'multi':
      circle(ctx, 0, -4, 2, color);
      circle(ctx, -4, 3, 2, color);
      circle(ctx, 4, 3, 2, color);
      break;
    case 'wide':
      line(ctx, [[-6, 0], [6, 0]], color, 1.5);
      line(ctx, [[-3, -3], [-6, 0], [-3, 3]], color, 1.5);
      line(ctx, [[3, -3], [6, 0], [3, 3]], color, 1.5);
      break;
    case 'laser':
      line(ctx, [[2, -6], [-4, 1], [0, 1], [-2, 6], [4, -1], [0, -1], [2, -6]], color, 1.4);
      break;
    case 'fire':
      line(ctx, [[0, -6], [2, -2], [4, 0], [5, 3], [2, 6], [-2, 6], [-5, 3], [-5, 0], [-2, 2], [0, -6]], color, 1.35);
      break;
    case 'slow':
      ctx.beginPath();
      ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.3;
      ctx.stroke();
      line(ctx, [[0, -3], [0, 0], [2.5, 1.5]], color, 1.5);
      break;
  }
  ctx.restore();
}

const IMPACT = {
  brick: [7, 1.2, 20], armor: [6, 1.7, 17], armorBreak: [15, 3.5, 33],
  bumper: [7, 1.3, 15], wall: [3, 0, 0], paddle: [7, 0.8, 16],
  launch: [7, 0, 18], power: [17, 1.5, 42], blast: [30, 6, 83],
  clear: [42, 2.5, 95], lose: [18, 2.5, 44],
};

function gradient(ctx, y, h, stops) {
  const paint = ctx.createLinearGradient(0, y, 0, y + h);
  for (const [position, color] of stops) paint.addColorStop(position, color);
  return paint;
}

function bevel(ctx, x, y, w, h, cut, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + w - cut, y);
  ctx.lineTo(x + w, y + cut);
  ctx.lineTo(x + w, y + h - cut);
  ctx.lineTo(x + w - cut, y + h);
  ctx.lineTo(x + cut, y + h);
  ctx.lineTo(x, y + h - cut);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
}

const SPRITE_PAD = 9;

function brickMaterial({ color, kind, w, h }) {
  const sprite = document.createElement('canvas');
  sprite.width = (w + 2 * SPRITE_PAD) * 3;
  sprite.height = (h + 2 * SPRITE_PAD) * 3;
  const ctx = sprite.getContext('2d');
  ctx.scale(3, 3);
  ctx.translate(SPRITE_PAD, SPRITE_PAD);
  const stops = {
    armor: [[0, '#e3edff'], [.31, '#8097bb'], [.51, '#3d506d'], [.75, '#798fae'], [1, '#34445e']],
    bumper: [[0, '#f3fcff'], [.22, '#adc9df'], [.46, '#446178'], [.49, '#192237'], [.78, '#8bb5ce'], [1, '#394e6a']],
    tnt: [[0, '#ffa570'], [.28, '#d83a46'], [.55, '#602039'], [.8, '#a62839'], [1, '#3a1027']],
    normal: [[0, '#fff9ff'], [.16, color], [.31, color], [.84, '#14142d'], [1, '#080b20']],
  };
  ctx.shadowColor = color + '8f';
  ctx.shadowBlur = 14;
  bevel(ctx, 0, 2, w, h, 3.5, '#090c20');
  ctx.shadowBlur = 0;
  bevel(ctx, 0, 0, w, h, 3.5, gradient(ctx, 0, h, stops[kind]), color + 'a0');
  if (kind === 'normal') {
    bevel(ctx, 2, 2.2, w - 4, h - 6, 2.4, color + 'a8');
    line(ctx, [[3, 4.6], [3, h - 5]], color, 0.8);
  }
  line(ctx, [[4, 2.2], [w - 4, 2.2]], '#ffffffbd', 1.3);
  line(ctx, [[4, h - 1.7], [w - 4, h - 1.7]], '#07091ab0', 1.8);
  line(ctx, [[6, h - 4], [w - 6, h - 4]], color + '91', 0.6);
  if (kind === 'armor' || kind === 'bumper') {
    for (let y = 5; y < h - 3; y += 2) line(ctx, [[4, y], [w - 4, y]], '#edf7ff26', 0.6);
    for (const x of [4.8, w - 4.8]) {
      circle(ctx, x, h / 2, 1.65, '#273951');
      circle(ctx, x - .35, h / 2 - .4, .7, '#edf8ff');
    }
  }
  return sprite;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.materials = new Map();
    this.arena = new Image();
    this.arena.src = './assets/bg.jpg';
    this.reset();
    this.resize();
  }

  reset() {
    this.particles = [];
    this.trails = new Map();
    this.flashes = new Map();
    this.rings = [];
    this.popups = [];
    this.shake = { x: 0, y: 0 };
    this.recoil = 0;
    this.laserKick = 0;
    this.time = 0;
    this.sampleTime = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const scale = Math.min(3, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(rect.width * scale));
    this.canvas.height = Math.max(1, Math.round(rect.height * scale));
  }

  drawArena(accent) {
    const ctx = this.ctx;
    const { naturalWidth: iw, naturalHeight: ih } = this.arena;
    if (iw && ih) {
      const scale = Math.max(width / iw, height / ih);
      const w = iw * scale;
      const h = ih * scale;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.arena, (width - w) / 2, (height - h) / 2, w, h);
    } else {
      ctx.fillStyle = gradient(ctx, 0, height, [[0, '#162442'], [.42, '#080e22'], [1, '#17132e']]);
      ctx.fillRect(0, 0, width, height);
      for (const x of [side - 2, width - side + 2]) {
        ctx.shadowColor = accent;
        ctx.shadowBlur = 14;
        line(ctx, [[x, 40], [x, height]], accent, 2);
      }
      ctx.shadowBlur = 0;
    }

    line(ctx, [[side, height - 40], [side, ceiling + 6], [side + 6, ceiling],
      [width - side - 6, ceiling], [width - side, ceiling + 6], [width - side, height - 40]], '#a5f4ff37');
    line(ctx, [[side + 13, ceiling], [side + 40, ceiling]], accent + 'b0', 1.4);
    line(ctx, [[width - side - 40, ceiling], [width - side - 13, ceiling]], accent + 'b0', 1.4);
    const drift = this.reducedMotion.matches ? 0 : this.time;
    for (let i = 0; i < 22; i += 1) {
      const x = side + 10 + (i * 93.327) % (width - 2 * side - 20);
      const y = (i * 37.83 + drift * (7 + i % 4)) % (height - ceiling - 42);
      ctx.globalAlpha = .18 + .17 * Math.sin(drift * 2 + i);
      circle(ctx, x, height - 43 - y, i % 7 ? .7 : 1.3, accent);
    }
    ctx.globalAlpha = 1;
  }

  addEffects(events) {
    for (const event of events) {
      const { type, x, y, color, nx = 0, ny = -1 } = event;
      if (type === 'laser') this.laserKick = 1;
      if (type === 'paddle') this.recoil = 1;
      if (type === 'armor' || type === 'bumper') this.flashes.set(event.id, this.time);
      const impact = IMPACT[type];
      if (!impact) continue;
      const [count, strength, ring] = impact;
      const reduced = this.reducedMotion.matches;
      if (!reduced && strength >= Math.hypot(this.shake.x, this.shake.y)) {
        this.shake = { x: strength * nx, y: strength * ny };
      }
      if (ring) this.rings.push({ x, y, color, age: 0, radius: ring, fiery: type === 'blast' });
      const amount = reduced ? Math.ceil(count / 3) : count;
      for (let i = 0; i < amount; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 45 + Math.random() * (type === 'blast' ? 220 : 125);
        this.particles.push({
          x, y, vx: Math.cos(angle) * speed + nx * 30, vy: Math.sin(angle) * speed + ny * 30,
          angle, spin: (Math.random() - .5) * 16, age: 0, life: .22 + Math.random() * .47,
          size: 1.4 + Math.random() * 4, color: i % 4 === 0 ? '#fff3de' : color,
        });
      }
      if (type === 'blast') this.popup('TNT BLAST!', x, y - 14, '#ffbb68', true);
      if (type === 'power') this.popup(POWER[event.data].name.toUpperCase() + '!', width / 2, y - 38, color, true);
      if (event.points && (event.combo <= 3 || event.combo % 3 === 0 || type === 'armorBreak')) {
        this.popup('+' + event.points, x, y + 6, '#fff4e8');
      }
      if (event.combo === 4 || (event.combo > 4 && event.combo % 5 === 0)) {
        this.popup(event.combo + 'x COMBO!', width / 2, 445, '#a6fbff', true);
      }
    }
    if (this.particles.length > 440) this.particles.splice(0, this.particles.length - 440);
    if (this.popups.length > 16) this.popups.splice(0, this.popups.length - 16);
  }

  popup(label, x, y, color, large = false) {
    this.popups.push({ label, x: Math.max(65, Math.min(width - 65, x)), y, color, large, age: 0 });
  }

  update(game, dt) {
    this.time += dt;
    const decay = Math.exp(-dt * 15);
    this.shake.x *= decay;
    this.shake.y *= decay;
    this.recoil = Math.max(0, this.recoil - dt * 5);
    this.laserKick = Math.max(0, this.laserKick - dt * 8);
    for (const particle of this.particles) {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 245 * dt;
      particle.angle += particle.spin * dt;
    }
    this.particles = this.particles.filter((particle) => particle.age < particle.life);
    for (const ring of this.rings) ring.age += dt;
    this.rings = this.rings.filter((ring) => ring.age < .46);
    for (const popup of this.popups) popup.age += dt;
    this.popups = this.popups.filter((popup) => popup.age < .85);
    for (const [id, start] of this.flashes) if (this.time - start > .18) this.flashes.delete(id);

    this.sampleTime += dt;
    if (this.sampleTime < 1 / 68 || game.state !== 'playing') return;
    this.sampleTime = 0;
    for (const id of this.trails.keys()) {
      if (!game.balls.some((ball) => ball.id === id)) this.trails.delete(id);
    }
    for (const ball of game.balls) {
      if (ball.attached) continue;
      const trail = this.trails.get(ball.id) ?? [];
      const last = trail[0];
      if (last && Math.hypot(ball.x - last.x, ball.y - last.y) < 1) continue;
      trail.unshift({ x: ball.x, y: ball.y });
      trail.length = Math.min(12, trail.length);
      this.trails.set(ball.id, trail);
    }
  }

  draw(game, dt, events) {
    this.update(game, dt);
    this.addEffects(events);
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    this.drawArena(game.level.accent);

    ctx.save();
    if (!this.reducedMotion.matches) {
      const shake = Math.cos(this.time * 118);
      ctx.translate(shake * this.shake.x, shake * this.shake.y);
    }
    ctx.save();
    if (game.state === 'title') {
      const rows = game.level.rows.length;
      const rowStep = FIELD.brickHeight + FIELD.brickGapY;
      const formationHeight = (rows - 1) * rowStep + FIELD.brickHeight;
      const previewScale = Math.min(1, 182 / formationHeight);
      ctx.translate(width * (1 - previewScale) / 2, FIELD.brickTop * (1 - previewScale));
      ctx.scale(previewScale, previewScale);
    }
    for (const brick of game.bricks) if (brick.alive) this.drawBrick(brick);
    ctx.restore();
    const idle = game.state === 'title' && !this.reducedMotion.matches ? Math.sin(this.time * 1.5) : 0;
    this.drawPaddle(game, idle * 43);
    this.drawBalls(game, idle * 43, idle * 6);
    for (const shot of game.shots) {
      line(ctx, [[shot.x, shot.y], [shot.x, shot.y + 18]], '#ff42a9aa', 5);
      line(ctx, [[shot.x, shot.y], [shot.x, shot.y + 11]], '#fff5ff', 1.5);
    }
    for (const drop of game.drops) {
      const { color } = POWER[drop.name];
      bevel(ctx, drop.x - 12, drop.y - 10, 24, 20, 4, '#151831', color);
      powerGlyph(ctx, drop.name, drop.x, drop.y, color);
    }
    this.drawEffects();
    ctx.restore();
    if (game.state === 'playing') this.drawPowerStatus(game);
  }

  drawBrick(brick) {
    const { id, x, y, w, h, color, kind } = brick;
    const ctx = this.ctx;
    const key = kind + color;
    if (!this.materials.has(key)) this.materials.set(key, brickMaterial(brick));
    ctx.drawImage(this.materials.get(key), x - SPRITE_PAD, y - SPRITE_PAD, w + SPRITE_PAD * 2, h + SPRITE_PAD * 2);
    const time = this.reducedMotion.matches ? 0 : this.time;
    const flash = Math.max(0, 1 - (this.time - (this.flashes.get(id) ?? -1)) / .18);
    if (kind === 'armor' && brick.hp === 1) {
      ctx.globalAlpha = .65 + Math.sin(time * 10 + id) * .24;
      const crack = [[x + 19, y + 2], [x + 13, y + 7], [x + 17, y + 10], [x + 11, y + 16]];
      line(ctx, crack, '#3eb1ff', 3.1);
      line(ctx, crack, '#d6f8ff', .85);
      line(ctx, [[x + 17, y + 10], [x + 23, y + 12]], '#acdfff', .85);
      ctx.globalAlpha = 1;
    }
    if (kind === 'tnt') {
      const energy = .72 + .24 * Math.sin(time * 6 + id * .38);
      ctx.globalAlpha = energy;
      const core = ctx.createRadialGradient(x + w / 2, y + 9, 0, x + w / 2, y + 9, 13);
      core.addColorStop(0, '#ffb554');
      core.addColorStop(1, '#ff4b4900');
      circle(ctx, x + w / 2, y + 9, 13, core);
      line(ctx, [[x + 11, y + 6], [x + 19, y + 12]], '#fff7cb', 1.5);
      line(ctx, [[x + 11, y + 12], [x + 19, y + 6]], '#fff7cb', 1.5);
      ctx.globalAlpha = 1;
    }
    if (flash > 0) {
      ctx.globalAlpha = flash * .83;
      bevel(ctx, x + .5, y + .5, w - 1, h - 1, 3.5, '#f2fcff');
      if (kind === 'bumper') {
        const glint = x + 7 + (1 - flash) * (w - 15);
        line(ctx, [[glint - 4, y + h - 3], [glint + 3, y + 3]], '#fff', 2.6);
      }
      ctx.globalAlpha = 1;
    }
  }

  drawPaddle(game, drift) {
    const ctx = this.ctx;
    const kick = this.reducedMotion.matches ? 0 : Math.sin(this.recoil * Math.PI * 1.35) * this.recoil;
    ctx.save();
    ctx.translate(game.paddle.x + drift, paddleY + 2 * kick);
    ctx.scale(1 + .18 * kick, 1 - .35 * kick);
    const w = game.paddle.width;
    const left = -w / 2;
    const chrome = gradient(ctx, -1, 16, [[0, '#f3fcff'], [.21, '#a0c8df'], [.37, '#557796'],
      [.45, '#141c34'], [.67, '#647899'], [1, '#273349']]);
    ctx.shadowColor = '#50dcff';
    ctx.shadowBlur = 13;
    bevel(ctx, left, 1, w, 13, 5, '#174663');
    ctx.shadowBlur = 0;
    bevel(ctx, left, -1, w, 14, 5, chrome, '#b7dffe');
    bevel(ctx, -w * .27, 2, w * .54, 9, 3, '#113554');
    const core = ctx.createLinearGradient(-w * .24, 0, w * .24, 0);
    core.addColorStop(0, '#2f99ff00');
    core.addColorStop(.5, '#c4ffff');
    core.addColorStop(1, '#2f99ff00');
    rounded(ctx, -w * .24, 4, w * .48, 4, 2, core);
    for (const dx of [-1, 1]) {
      const x = dx * (w / 2 - 7);
      ctx.shadowColor = '#35dcff';
      const pulse = this.reducedMotion.matches ? 1 : .86 + .14 * Math.sin(this.time * 13);
      ctx.shadowBlur = 9 * pulse;
      ctx.globalAlpha = pulse;
      rounded(ctx, x - 3, 3, 6, 7, 2, '#62f4ff');
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      if (game.timers.laser <= 0) continue;
      const y = -9 + 4 * this.laserKick;
      bevel(ctx, x - 4, y, 8, 13, 2, chrome, '#f992df');
      rounded(ctx, x - 1.3, y + 1, 2.6, 7, 1, '#ff86d7');
      if (this.laserKick > .54) circle(ctx, x, y - 1, 1 + 3 * this.laserKick, '#ffe7fd');
    }
    ctx.restore();
  }

  drawBalls(game, drift, hover) {
    const ctx = this.ctx;
    const fiery = game.timers.fire > 0;
    const [core, edge] = fiery ? ['#ffd85b', '#ff552b'] : ['#b8ffff', '#39abff'];
    for (const ball of game.balls) {
      const x = ball.x + drift;
      const y = ball.y + hover;
      if (ball.attached && game.state === 'playing') {
        const angle = game.serveAngle;
        for (let i = 1; i <= 13; i += 1) {
          ctx.globalAlpha = .75 * (1 - i / 15);
          circle(ctx, x + Math.sin(angle) * i * 11, y - Math.cos(angle) * i * 11, 1.85 - i * .06, core);
        }
        ctx.globalAlpha = 1;
      }
      const trail = this.trails.get(ball.id);
      if (!ball.attached && trail?.length && !this.reducedMotion.matches) {
        this.drawRibbon([{ x, y }, ...trail], core, edge);
      }
      const glow = ctx.createRadialGradient(x, y, 2, x, y, 21);
      glow.addColorStop(0, core + 'bb');
      glow.addColorStop(.43, edge + '65');
      glow.addColorStop(1, edge + '00');
      circle(ctx, x, y, 21, glow);
      const orb = ctx.createRadialGradient(x - 1.7, y - 2, .2, x, y, radius + .5);
      orb.addColorStop(0, '#ffffff');
      orb.addColorStop(.46, core);
      orb.addColorStop(1, edge);
      circle(ctx, x, y, radius + .5, orb);
    }
  }

  drawRibbon(points, core, edge) {
    const ctx = this.ctx;
    for (let i = points.length - 2; i >= 0; i -= 1) {
      const a = points[i];
      const b = points[i + 1];
      const tail = points[i + 2] ?? b;
      const head = points[i - 1] ?? a;
      const weight = 1 - i / (points.length - 1);
      ctx.beginPath();
      ctx.moveTo((a.x + head.x) / 2, (a.y + head.y) / 2);
      ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
      if (i === points.length - 2) ctx.quadraticCurveTo(b.x, b.y, tail.x, tail.y);
      ctx.lineCap = 'round';
      ctx.lineWidth = .8 + 12 * weight;
      ctx.strokeStyle = edge;
      ctx.globalAlpha = weight * .39;
      ctx.stroke();
      ctx.lineWidth = .5 + 5 * weight;
      ctx.strokeStyle = core;
      ctx.globalAlpha = weight * .81;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.lineCap = 'butt';
  }

  drawEffects() {
    const ctx = this.ctx;
    for (const ring of this.rings) {
      const p = ring.age / .46;
      ctx.globalAlpha = (1 - p) ** 2 * .88;
      ctx.strokeStyle = ring.fiery ? '#ff7a33' : ring.color;
      ctx.lineWidth = ring.fiery ? 6 * (1 - p) + .7 : 1.35;
      const r = 5 + (1 - (1 - p) ** 2) * ring.radius;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
      ctx.stroke();
      if (ring.fiery) {
        ctx.strokeStyle = '#ffe2a3';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, r * .85 + 1, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    for (const shard of this.particles) {
      const alpha = 1 - shard.age / shard.life;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(shard.x, shard.y);
      ctx.rotate(shard.angle);
      const s = shard.size;
      bevel(ctx, -s / 2, -s / 2, s, s * .8, s * .25, shard.color);
      ctx.globalAlpha *= .55 + .45 * Math.sin(shard.age * 35 + s);
      line(ctx, [[-s / 2, -s / 2], [s / 4, -s / 2]], '#fffdfa', .8);
      ctx.restore();
    }
    for (const popup of this.popups) {
      const motion = this.reducedMotion.matches ? 0 : (1 - Math.exp(-popup.age * 5)) * (popup.large ? 30 : 24);
      ctx.globalAlpha = Math.min(1, (.85 - popup.age) * 3);
      ctx.font = popup.large ? '900 20px system-ui' : '800 12px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = popup.large ? 5 : 3;
      ctx.strokeStyle = '#0c1026';
      ctx.fillStyle = popup.color;
      ctx.strokeText(popup.label, popup.x, popup.y - motion);
      ctx.fillText(popup.label, popup.x, popup.y - motion);
    }
    ctx.globalAlpha = 1;
  }

  drawPowerStatus(game) {
    const ctx = this.ctx;
    const active = Object.keys(game.timers).filter((name) => game.timers[name] > 0);
    for (const [index, name] of active.entries()) {
      const x = width / 2 + (index - (active.length - 1) / 2) * 39;
      const { color, duration } = POWER[name];
      bevel(ctx, x - 17, 722, 34, 20, 5, '#141b30', color + '70');
      powerGlyph(ctx, name, x, 730, color);
      const ratio = game.timers[name] / duration;
      rounded(ctx, x - 12, 738, 24 * ratio, 1.4, .7, color);
    }
  }
}
