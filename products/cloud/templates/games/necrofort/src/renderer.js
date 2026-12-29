import { ART, FIELD, CLASSES, ENEMIES, seededRandom } from './config.js';

const { width, height } = FIELD;
const fullTurn = Math.PI * 2;
const random = seededRandom(4417);
const motes = Array.from({ length: 86 }, () => ({
  x: random() * width, y: random() * height, phase: random() * fullTurn, size: 0.5 + random() * 1.8, speed: 7 + random() * 17,
}));
const sentries = [
  ['husk', 1052, 168], ['stalker', 1110, 333], ['thrall', 997, 496],
  ['oracle', 754, 167], ['thrall', 688, 398], ['husk', 1170, 470], ['stalker', 1030, 568],
];

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, fullTurn);
  ctx.fillStyle = fill;
  ctx.fill();
}

function polygon(ctx, points, fill, stroke, line = 1) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = line;
    ctx.stroke();
  }
}

function ring(ctx, x, y, r, color, line = 1) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, fullTurn);
  ctx.lineWidth = line;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function aura(ctx, x, y, r, core) {
  const g = ctx.createRadialGradient(x, y, 1, x, y, r);
  g.addColorStop(0, core);
  g.addColorStop(1, '#0000');
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function steel(ctx, top, bottom, range) {
  const g = ctx.createLinearGradient(0, -range, 0, range);
  g.addColorStop(0, top);
  g.addColorStop(0.32, '#465650');
  g.addColorStop(0.55, '#202b2e');
  g.addColorStop(1, bottom);
  return g;
}

function crystal(ctx, x, y, size, color) {
  polygon(ctx, [[x, y - size], [x + size * 0.55, y], [x, y + size], [x - size * 0.55, y]], color, '#f1ffe1a0');
  polygon(ctx, [[x, y - size], [x + size * 0.55, y], [x, y + size]], '#152b306e');
}

function seal(ctx, x, y, radius, color, title) {
  ctx.save();
  ctx.translate(x, y);
  aura(ctx, 0, 0, radius * 1.27, title ? '#57847177' : '#5b8d6421');
  ctx.globalAlpha = title ? 0.58 : 0.28;
  ring(ctx, 0, 0, radius, color, 2);
  ring(ctx, 0, 0, radius - 9, color, 0.8);
  ring(ctx, 0, 0, radius * 0.69, color, 1.1);
  ring(ctx, 0, 0, radius * 0.36, color, 1);
  for (let i = 0; i < 32; i++) {
    ctx.save();
    ctx.rotate(fullTurn * i / 32);
    const r = radius - 22;
    ctx.strokeStyle = color;
    ctx.lineWidth = i % 4 ? 1 : 1.8;
    ctx.beginPath();
    ctx.moveTo(0, -r - 5);
    ctx.lineTo(0, -r + 5);
    ctx.moveTo(-4, -r - (i % 3 ? 2 : 5));
    ctx.lineTo(4, -r + (i % 3 ? 2 : 5));
    ctx.stroke();
    if (i % 4 === 0) crystal(ctx, 0, -radius, 6, color);
    ctx.restore();
  }
  ctx.rotate(Math.PI / 4);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  const r = radius * 0.49;
  ctx.strokeRect(-r, -r, 2 * r, 2 * r);
  ctx.rotate(Math.PI / 4);
  ctx.strokeRect(-r, -r, 2 * r, 2 * r);
  ctx.restore();
}

function drawEnemy(ctx, enemy) {
  const { x, y, def, kind } = enemy;
  const { size, color, glow } = def;
  const bulk = kind === 'husk' || kind === 'sentinel';
  const caster = !!def.cast;
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 4, 8, size * 1.22, size * 0.84, '#020509ac');
  if (caster || enemy.hit > 0) aura(ctx, 0, 0, size * 2.7, `${glow}55`);
  ctx.rotate(enemy.angle);
  const step = Math.sin(enemy.stride) * size * 0.22;
  ellipse(ctx, -size * 0.58 + step, -size * 0.48, size * 0.64, size * 0.23, '#201923');
  ellipse(ctx, -size * 0.58 - step, size * 0.48, size * 0.64, size * 0.23, '#201923');
  const armor = enemy.hit > 0 ? '#fff4e7' : steel(ctx, color, '#351820', size);
  if (caster) {
    polygon(ctx, [[-size * 1.45, -size], [2, -size * .76], [size * .7, 0], [1, size * .76],
      [-size * 1.45, size], [-size, .22 * size]], '#382835', glow, 1);
  }
  polygon(ctx, [[-size * .85, -.62 * size], [1, -size * .79], [size * .65, -.4 * size],
    [size * .55, .43 * size], [-size * .2, size * .82], [-size * .83, size * .6]], armor, '#100f17', 1.5);
  for (const side of [-1, 1]) {
    const sideY = side * size * (bulk ? 0.95 : 0.66);
    polygon(ctx, [[-.32 * size, sideY * .86], [.13 * size, sideY * 1.33], [.81 * size + step * side, sideY],
      [.43 * size, sideY * .65]], armor, '#201820', 1.2);
    if (bulk) polygon(ctx, [[0, sideY], [size * 0.68, sideY * 1.52], [size * 0.7, sideY * .75]], color);
  }
  ellipse(ctx, size * .4, 0, size * .52, size * .45, enemy.hit > 0 ? '#fff9dc' : color);
  ellipse(ctx, size * .58, 0, size * .42, size * .29, '#39202a');
  ellipse(ctx, size * .72, -size * .16, size * .17, size * .079, glow);
  ellipse(ctx, size * .72, size * .16, size * .17, size * .079, glow);
  ctx.restore();
  if (enemy.maxHp && (enemy.hp < enemy.maxHp || kind === 'sentinel')) {
    ctx.fillStyle = '#090910';
    ctx.fillRect(x - size, y - size - 10, size * 2, 3);
    ctx.fillStyle = glow;
    ctx.fillRect(x - size, y - size - 10, size * 2 * Math.max(0, enemy.hp / enemy.maxHp), 3);
  }
  if (caster && enemy.cast < 0.46) ring(ctx, x, y, size + 8, glow, 1.4);
}

function drawPlayer(ctx, p, kit, clock, hero = false) {
  const color = kit.color;
  const t = hero ? clock : clock * (p.dashLeft > 0 ? 1.5 : 1);
  ctx.save();
  ctx.translate(p.x, p.y);
  if (hero) ctx.scale(2.55, 2.55);
  if (p.invulnerable > 0 && !p.dashLeft) ctx.globalAlpha = 0.56 + Math.abs(Math.sin(t * 24)) * 0.44;
  ellipse(ctx, 3, 9, 26, 17, '#010508c0');
  aura(ctx, 0, 0, hero ? 69 : 44, `${color}40`);
  ring(ctx, 0, 0, 25 + Math.sin(t * 3) * 1.4, `${color}65`, 1);
  ctx.rotate(p.facing);
  const flick = Math.sin(t * 5) * 3;
  const cape = ctx.createLinearGradient(-28, 0, 13, 0);
  cape.addColorStop(0, '#10181c');
  cape.addColorStop(.59, '#21544c');
  cape.addColorStop(1, '#83b294');
  polygon(ctx, [[9, -9], [-13, -14], [-34, -17 + flick], [-27, -5], [-38, 5 + flick],
    [-26, 8], [-35, 17 + flick * .6], [-11, 13], [8, 8]], cape, '#7ac5a38c', 1.05);
  polygon(ctx, [[-32, -12 + flick], [-7, -6], [-21, -3]], '#94e9bc3e');
  polygon(ctx, [[-32, 11 + flick], [-7, 7], [-20, 4]], '#050d12bb');
  const metal = steel(ctx, '#c6e5ce', '#26332f', 14);
  for (const side of [-1, 1]) {
    const offset = kit.id === 'strider' ? flick : 0;
    polygon(ctx, [[-8, side * 8], [-2 + offset, side * 19], [7, side * 17], [11, side * 10]], metal, '#101c20', 1.4);
    polygon(ctx, [[-1, side * 16], [6, side * 15], [9, side * 11]], '#e0e8ae');
  }
  ellipse(ctx, 3, 0, 12, 11, '#15232a');
  polygon(ctx, [[-8, -6], [-1, -11], [9, -8], [15, 0], [9, 8], [-1, 11], [-8, 6]], metal, '#9aaf9c', 1.2);
  polygon(ctx, [[6, -7], [13, -3], [15, 0], [13, 3], [6, 7], [9, 0]], '#111b23');
  ellipse(ctx, 11, -3.5, 2.9, 1, color);
  ellipse(ctx, 11, 3.5, 2.9, 1, color);
  ctx.rotate((p.aim ?? p.facing) - p.facing);
  if (kit.id === 'hexer') {
    crystal(ctx, 25, 0, 9, color);
    ring(ctx, 25, 0, 14, `${color}90`);
  } else {
    polygon(ctx, [[11, -3], [27, -4], [34, -1], [34, 2], [17, 4], [10, 2]], metal, '#b3c8af', 1);
    polygon(ctx, [[19, -4], [24, -11], [34, -6], [27, -5], [26, 5], [34, 6], [24, 11], [19, 4]], '#aaad7d', '#e2e6bb', 1);
    ellipse(ctx, 32, 0, 4.5, 2, color);
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.floor = document.createElement('canvas');
    this.floor.width = width;
    this.floor.height = height;
    this.background = new Image();
    this.background.addEventListener('load', () => { this.floorStyle = ''; });
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.waves = [];
    this.clock = 0;
    this.shake = 0;
    this.damage = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const scale = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(rect.width * scale);
    this.canvas.height = Math.round(rect.height * scale);
  }

  paintFloor(title, tint) {
    const state = title ? 'title' : tint;
    if (this.floorStyle === state) return;
    this.floorStyle = state;
    const ctx = this.floor.getContext('2d');
    const base = ctx.createLinearGradient(0, 0, width, height);
    base.addColorStop(0, ART.ink);
    base.addColorStop(.56, ART.moss);
    base.addColorStop(1, '#10151c');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    if (this.background.naturalWidth) {
      const ratio = Math.max(width / this.background.naturalWidth, height / this.background.naturalHeight);
      const w = this.background.naturalWidth * ratio;
      const h = this.background.naturalHeight * ratio;
      ctx.save();
      ctx.globalAlpha = title ? 0.39 : 0.34;
      ctx.drawImage(this.background, (width - w) / 2, (height - h) / 2, w, h);
      ctx.restore();
    }
    const lane = title ? 902 : width / 2;
    const shade = ctx.createRadialGradient(lane, height * .48, 40, lane, height * .48, title ? 700 : 720);
    shade.addColorStop(0, '#0b1c201e');
    shade.addColorStop(.62, '#090f19a0');
    shade.addColorStop(1, '#060a11f0');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);
    if (title) {
      aura(ctx, 895, 336, 395, '#5fbb9152');
      aura(ctx, 1120, 510, 200, '#802a3c51');
    }
    seal(ctx, lane, title ? 356 : 360, title ? 216 : 199, tint, title);
    if (title) return;
    ctx.strokeStyle = '#77928835';
    ctx.lineWidth = 2;
    ctx.strokeRect(39, 39, width - 78, height - 78);
    ctx.strokeStyle = '#9abda14a';
    ctx.lineWidth = 1;
    ctx.strokeRect(46, 46, width - 92, height - 92);
    for (const x of [47, width - 47]) {
      for (const y of [47, height - 47]) {
        aura(ctx, x, y, 93, '#d6a36552');
        crystal(ctx, x, y, 9, ART.gold);
      }
    }
  }

  burst(event, count, speed, color, lift = 0) {
    for (let i = 0; i < count && this.particles.length < 520; i++) {
      const angle = event.angle === undefined ? Math.random() * fullTurn : event.angle + (Math.random() - .5) * .8;
      const velocity = speed * (.22 + Math.random() * .78);
      const life = .18 + Math.random() * .52;
      this.particles.push({
        x: event.x, y: event.y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity - lift,
        life, max: life, size: 1 + Math.random() * 3, color,
      });
    }
  }

  popup(event, text, color, size = 15) {
    if (this.popups.length < 36) this.popups.push({ x: event.x, y: event.y - 18, text, color, size, life: .85 });
  }

  consume(event) {
    const { type, color } = event;
    if (type === 'start') {
      this.particles.length = this.popups.length = this.waves.length = 0;
      this.damage = this.shake = 0;
      this.burst(event, 36, 150, ART.soul);
    } else if (type === 'fire') this.burst(event, 4, 120, color);
    else if (type === 'hit') {
      this.burst(event, 4, 88, color);
      this.popup(event, String(event.amount), '#ffe3c4', 12);
    } else if (type === 'kill') {
      this.burst(event, event.large ? 38 : 17, 178, color, 16);
      this.popup(event, `+${event.points}${event.combo >= 3 ? `  ×${event.combo}` : ''}`, ART.soul);
      this.shake = Math.max(this.shake, event.large ? 12 : 2);
    } else if (type === 'collect') this.burst(event, 5, 90, '#96ffc0');
    else if (type === 'dash') this.burst(event, 17, 190, '#b9fff0');
    else if (type === 'hurt') {
      this.burst(event, 14, 145, '#ff7568');
      this.damage = .62;
      this.shake = 9;
    } else if (type === 'spawn' || type === 'sentinel') {
      this.burst(event, type === 'sentinel' ? 35 : 8, 100, color);
    } else if (type === 'nova' || type === 'blast' || type === 'equip') {
      this.waves.push({ ...event, size: event.size ?? 110, color: type === 'blast' ? '#ff8d66' : '#a3ffba', life: .48 });
      this.shake = 6;
    }
  }

  lineProjectile(ctx, shot, color, energy = false) {
    ctx.strokeStyle = `${color}44`;
    ctx.lineWidth = energy ? 10 : 7;
    ctx.beginPath();
    ctx.moveTo(shot.x - shot.vx * .031, shot.y - shot.vy * .031);
    ctx.lineTo(shot.x, shot.y);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ellipse(ctx, shot.x, shot.y, energy ? 5 : 3, energy ? 5 : 3, '#fff5cb');
  }

  playfield(ctx, game) {
    for (const hazard of game.hazards) {
      const pulse = .45 + Math.sin(hazard.life * 18) * .19;
      ctx.globalAlpha = hazard.life > .55 ? pulse : hazard.life;
      aura(ctx, hazard.x, hazard.y, hazard.size * 1.35, '#ff5138b0');
      ring(ctx, hazard.x, hazard.y, hazard.size, '#ffa071', 2);
      ring(ctx, hazard.x, hazard.y, hazard.size * Math.min(1, Math.max(.08, (2.2 - hazard.life) / 1.65)), '#ff704f', 3);
      ctx.globalAlpha = 1;
    }
    for (const drop of game.drops) {
      const bob = Math.sin(this.clock * 4 + drop.x * .055) * 2.8;
      const color = drop.heal ? '#ff947f' : '#8ff8ab';
      ellipse(ctx, drop.x, drop.y + 4, 7, 3, '#081117b0');
      ellipse(ctx, drop.x, drop.y + bob, 10, 10, `${color}2c`);
      crystal(ctx, drop.x, drop.y + bob, drop.value > 1 ? 7 : 5, color);
    }
    for (const enemy of game.enemies) drawEnemy(ctx, enemy);
    for (const shot of game.shots) this.lineProjectile(ctx, shot, game.kit.color);
    for (const bolt of game.bolts) this.lineProjectile(ctx, bolt, '#f290fa', true);
    const p = game.player;
    if (p.dashLeft > 0) {
      for (let i = 1; i <= 4; i++) {
        ctx.globalAlpha = (.42 - i * .075);
        drawPlayer(ctx, { ...p, x: p.x - p.dashX * i * 12, y: p.y - p.dashY * i * 12 }, game.kit, this.clock);
      }
      ctx.globalAlpha = 1;
    }
    drawPlayer(ctx, p, game.kit, this.clock);
    for (const wisp of game.getOrbit()) {
      aura(ctx, wisp.x, wisp.y, 29, '#b278fcb0');
      crystal(ctx, wisp.x, wisp.y, 11, '#d3a9ff');
    }
  }

  drawTitle(ctx, kit) {
    const c = this.clock;
    for (const [kind, x, y] of sentries) {
      const t = c * .9 + x / 27;
      const def = ENEMIES[kind];
      const dx = Math.cos(t) * 12;
      const dy = Math.sin(t) * 10;
      ctx.save();
      ctx.translate(x + dx, y + dy);
      ctx.scale(1.48, 1.48);
      ctx.globalAlpha = .81;
      drawEnemy(ctx, { x: 0, y: 0, def, kind, angle: Math.atan2(335 - y, 893 - x), stride: t * 4.7, cast: 1 });
      ctx.restore();
    }
    for (let i = 0; i < 3; i++) {
      const a = c * .43 + fullTurn * i / 3;
      const x = 894 + Math.cos(a) * 144;
      const y = 355 + Math.sin(a) * 132;
      aura(ctx, x, y, 31, '#97ffb074');
      crystal(ctx, x, y, 9, kit.color);
    }
    drawPlayer(ctx, { x: 894, y: 355 + Math.sin(c * 1.4) * 4, facing: -0.61 + Math.sin(c * .68) * .13 }, kit, c, true);
  }

  drawEffects(ctx, dt) {
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - dt * 2.8;
      p.vy *= 1 - dt * 2.8;
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ellipse(ctx, p.x, p.y, p.size, p.size * .62, p.color);
    }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const wave of this.waves) {
      wave.life -= dt;
      const f = Math.max(0, wave.life / .48);
      ctx.globalAlpha = f;
      const r = Math.max(1, wave.size * (1 - f * .64));
      ring(ctx, wave.x, wave.y, r, wave.color, 3 + f * 4);
      ring(ctx, wave.x, wave.y, r * .83, wave.color);
    }
    this.waves = this.waves.filter(wave => wave.life > 0);
    ctx.textAlign = 'center';
    for (const pop of this.popups) {
      pop.life -= dt;
      pop.y -= dt * 26;
      ctx.globalAlpha = Math.max(0, Math.min(1, pop.life * 3));
      ctx.font = `800 ${pop.size}px system-ui`;
      ctx.strokeStyle = '#101419';
      ctx.lineWidth = 3;
      ctx.strokeText(pop.text, pop.x, pop.y);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
    }
    this.popups = this.popups.filter(pop => pop.life > 0);
    ctx.globalAlpha = 1;
  }

  draw(game, dt, classIndex, gesture) {
    const title = game.phase === 'title';
    const { ctx, canvas } = this;
    if (!canvas.width || !canvas.height) return;
    this.clock += dt;
    this.damage = Math.max(0, this.damage - dt);
    this.shake = Math.max(0, this.shake - dt * 33);
    const tint = title ? '#a0e9bb' : game.zone.tint;
    this.paintFloor(title, tint);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.drawImage(this.floor, 0, 0);
    ctx.save();
    if (!this.reduced && this.shake) ctx.translate(Math.sin(this.clock * 153) * this.shake, Math.cos(this.clock * 117) * this.shake * .6);
    for (const mote of motes) {
      const x = mote.x + Math.cos(this.clock * .53 + mote.phase) * 19;
      const y = (mote.y - this.clock * mote.speed + (Math.floor(this.clock * mote.speed / height) + 1) * height) % height;
      ctx.globalAlpha = .22 + .34 * (1 + Math.sin(this.clock * 2.3 + mote.phase)) / 2;
      ellipse(ctx, x, y, mote.size, mote.size * .7, mote.size > 1.65 ? ART.gold : tint);
    }
    ctx.globalAlpha = 1;
    if (title) this.drawTitle(ctx, CLASSES[classIndex]);
    else {
      this.playfield(ctx, game);
      this.drawEffects(ctx, dt);
    }
    ctx.restore();
    if (this.damage) {
      ctx.globalAlpha = this.damage * .68;
      ctx.strokeStyle = '#e94550';
      ctx.lineWidth = 11;
      ctx.strokeRect(4, 4, width - 8, height - 8);
      ctx.globalAlpha = 1;
    }
    if (gesture?.dragged) {
      ellipse(ctx, gesture.x, gesture.y, 43, 43, '#0a171f92');
      ring(ctx, gesture.x, gesture.y, 43, '#a9ffb66e', 2);
      ellipse(ctx, gesture.x + gesture.dx * 32, gesture.y + gesture.dy * 32, 13, 13, '#a9ffb68f');
    }
  }
}
