import { ENEMIES, HEIGHT, HEROES, PALETTE, WIDTH } from './config.js';

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;

function rng(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function ellipse(ctx, x, y, rx, ry, fill, stroke, line = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = line; ctx.stroke(); }
}

function polygon(ctx, points, fill, stroke, size = 1) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = size; ctx.stroke(); }
}

function gradient(ctx, y0, y1, ...colors) {
  const fill = ctx.createLinearGradient(0, y0, 0, y1);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function glow(ctx, x, y, radius, color) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, color);
  fill.addColorStop(1, '#0000');
  ctx.fillStyle = fill;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function trace(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
}

function pathGap(x, y, points) {
  let closest = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
    closest = Math.min(closest, Math.hypot(x - a.x - t * dx, y - a.y - t * dy));
  }
  return closest;
}

function pine(ctx, x, y, size, tint) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ellipse(ctx, 4, -1, 23, 8, '#030d12b8');
  polygon(ctx, [[-3, 1], [0, -43], [4, -1]], '#654e41');
  for (let i = 0; i < 3; i += 1) {
    const tip = -60 + i * 12;
    const width = 13 + i * 4;
    polygon(ctx, [[0, tip], [width, tip + 28], [4, tip + 24], [-width, tip + 31]], gradient(ctx, tip, tip + 32, tint, '#143932', '#0b2828'));
    polygon(ctx, [[0, tip], [4, tip + 22], [-width, tip + 31]], '#a4ebbd22');
  }
  ctx.restore();
}

function spriteHero(ctx, hero, time) {
  const { x, y, kind, aim, flash, rank } = hero;
  const { color, shade } = HEROES[kind];
  const bob = Math.sin(time * 3 + x) * 1.3;
  const facing = Math.cos(aim) < -.1 ? -1 : 1;
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 2, 1, 21, 9, '#051310a0');
  if (rank) {
    for (let i = 0; i < rank; i += 1) {
      const px = (i - (rank - 1) / 2) * 7;
      polygon(ctx, [[px, 7], [px + 2.8, 10], [px, 13], [px - 2.8, 10]], PALETTE.gold);
    }
  }
  ctx.translate(0, -10 + bob);
  ctx.scale(facing, 1);
  const armor = gradient(ctx, -22, 10, color, shade, '#13282c');
  polygon(ctx, [[-9, -12], [-13, -8], [-17, 11], [-6, 8], [4, 11], [14, 8], [11, -10], [5, -14]], shade, '#102323', 2);
  ellipse(ctx, -5, 7, 4.2, 4.5, '#20272a');
  ellipse(ctx, 5, 7, 4.2, 4.5, '#20272a');
  polygon(ctx, [[-11, -12], [0, -15], [11, -12], [8, 6], [-7, 6]], armor, '#142525', 1.2);
  polygon(ctx, [[-8, -1], [9, -1], [8, 3], [-8, 3]], '#172a27');
  polygon(ctx, [[0, -2], [3, 1], [0, 4], [-3, 1]], '#efc078');
  if (kind === 'mage') {
    ellipse(ctx, 1, -17, 6.5, 7.5, '#edc8a4');
    polygon(ctx, [[-13, -19], [11, -20], [15, -23], [-11, -24], [-5, -27], [-1, -40], [6, -33], [7, -24]], armor, '#1c243d', 1.3);
    ellipse(ctx, 4, -17, 1, 1.2, '#202633');
    polygon(ctx, [[-3, -14], [3, -14], [6, -17], [6, -8], [1, -6]], '#f1e3cf');
    trace(ctx, [{ x: 15, y: 9 }, { x: 20, y: -22 }]);
    ctx.strokeStyle = '#d49e67'; ctx.lineWidth = 2.5; ctx.stroke();
    glow(ctx, 20, -25, flash ? 20 : 10, '#b5a1ffae');
    polygon(ctx, [[20, -31], [24, -25], [20, -20], [16, -25]], '#e2d7ff', color);
  } else if (kind === 'archer') {
    ellipse(ctx, 1, -20, 10, 11, armor, '#142525', 1.4);
    polygon(ctx, [[-8, -19], [1, -26], [9, -20], [7, -12], [0, -10], [-5, -13]], '#e2ae81');
    polygon(ctx, [[-11, -19], [-4, -30], [4, -32], [11, -19], [2, -23], [-7, -15]], armor, '#213b33');
    ellipse(ctx, 5, -18, 1.2, 1.4, '#27342c');
    ctx.beginPath(); ctx.moveTo(10, -17); ctx.quadraticCurveTo(29, -5, 12, 8);
    ctx.strokeStyle = '#e8b371'; ctx.lineWidth = 2.6; ctx.stroke();
    trace(ctx, [{ x: 10, y: -17 }, { x: flash ? 4 : 12, y: -4 }, { x: 12, y: 8 }]);
    ctx.strokeStyle = '#f7dfb2'; ctx.lineWidth = .9; ctx.stroke();
  } else {
    ellipse(ctx, 0, -21, 10.5, 11, gradient(ctx, -33, -11, '#fff1cf', '#d5a880', '#65483d'), '#322723', 1.4);
    polygon(ctx, [[-8, -22], [10, -23], [7, -16], [-6, -15]], '#3d3835');
    polygon(ctx, [[-6, -21], [8, -22], [6, -19], [-6, -18]], '#ffbd7c');
    polygon(ctx, [[-1, -30], [-6, -36], [-1, -39], [7, -32], [4, -27]], '#dc765c');
    polygon(ctx, [[-14, -11], [-6, -8], [-7, 3], [-13, 9], [-20, 2], [-21, -8]], '#9d5c46', '#f3ca95', 1.3);
    polygon(ctx, [[12, 2], [20, -21], [24, -25], [23, -17], [16, 4]], gradient(ctx, -23, 4, '#fff7dc', '#9ea9a6'), '#776153');
  }
  if (flash) glow(ctx, 11, -6, 17, color + '70');
  ctx.restore();
}

function spriteEnemy(ctx, enemy) {
  const base = ENEMIES[enemy.kind];
  const size = base.radius;
  const jump = Math.abs(Math.sin(enemy.age * (enemy.kind === 'runner' ? 15 : 8))) * 4;
  ctx.save();
  ctx.translate(enemy.x, enemy.y);
  ellipse(ctx, 0, 1, size + 3, size * .46, '#030f17aa');
  ctx.translate(0, -size * .7 - jump);
  const facing = enemy.dx < 0 ? -1 : 1;
  ctx.scale(facing, 1);
  if (enemy.slow) glow(ctx, 0, 0, 25, '#80d2ff99');
  const body = gradient(ctx, -size, size, enemy.hit ? '#fff7e9' : base.color, base.color, '#273438');
  switch (enemy.kind) {
    case 'guard':
    case 'boss':
      polygon(ctx, [[-size, 2], [-size * 1.08, -size * .7], [-size * .66, -size * .46], [-size * .35, -size], [size * .45, -size], [size * .76, -size * .4], [size, -size * .72], [size, 3], [size * .65, size * .68], [-size * .62, size * .68]], body, '#231e2a', 2);
      polygon(ctx, [[-size * .7, -size * .1], [size * .72, -size * .24], [size * .61, size * .18], [-size * .65, size * .25]], '#211b26');
      polygon(ctx, [[-2, -5], [6, -7], [4, -3], [-2, -2]], '#fff0b6');
      break;
    default:
      polygon(ctx, [[-size, -3], [-size, -size], [-size * .35, -size * .58], [size * .4, -size * .65], [size * .8, -size * 1.05], [size, 0], [size * .56, size * .64], [-size * .7, size * .7]], body, '#17342d', 1.6);
      ellipse(ctx, 3, -1, 2.2, 3, '#20392c');
      ellipse(ctx, 3.7, -2, .7, 1, '#fff1d5');
      break;
  }
  ctx.restore();
  if (enemy.hp < enemy.maxHp || enemy.kind === 'boss') {
    const width = size * 1.9;
    const y = enemy.y - size * 1.84 - 8;
    ctx.fillStyle = '#111922';
    ctx.fillRect(enemy.x - width / 2 - 1, y - 1, width + 2, 5);
    ctx.fillStyle = enemy.kind === 'boss' ? '#ff9b78' : '#d2e58b';
    ctx.fillRect(enemy.x - width / 2, y, Math.max(0, width * enemy.hp / enemy.maxHp), 3);
  }
}

function drawGate(ctx, x, y, color) {
  ctx.save();
  ctx.translate(x, y + 12);
  ellipse(ctx, 0, 1, 43, 15, '#040d13a0');
  glow(ctx, 0, -12, 47, color + '47');
  const masonry = gradient(ctx, -49, 11, '#b4a388', '#6c7770', '#304940', '#203732');
  polygon(ctx, [[-33, 5], [-33, -30], [-24, -37], [-15, -35], [0, -50], [15, -35], [24, -37], [33, -30], [33, 5]], masonry, '#182c2c', 2.5);
  polygon(ctx, [[-17, 6], [-17, -14], [-11, -25], [0, -31], [11, -25], [17, -14], [17, 6]], '#172123', '#ac9a79', 2);
  polygon(ctx, [[-12, 5], [-12, -14], [-7, -22], [0, -26], [7, -22], [12, -14], [12, 5]], '#706048', '#2b3735', 1.4);
  for (const side of [-1, 1]) {
    ctx.save(); ctx.scale(side, 1);
    for (const y of [-26, -15, -4]) {
      trace(ctx, [{ x: 19, y }, { x: 31, y: y + 2 }]);
      ctx.strokeStyle = '#263737'; ctx.lineWidth = 1.2; ctx.stroke();
    }
    polygon(ctx, [[24, -31], [32, -29], [32, -12], [28, -15], [24, -13]], '#327463', '#b5b78c', 1);
    glow(ctx, 21, -18, 14, '#ffcc7177');
    ellipse(ctx, 21, -18, 2, 4, '#ffe7a3');
    ctx.restore();
  }
  polygon(ctx, [[0, -45], [4, -41], [0, -37], [-4, -41]], color, '#e5e8c2');
  ctx.restore();
}

function portal(ctx, position, color, time) {
  const { x, y } = position;
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 0, 1, 30, 12, '#0a1919d9');
  ellipse(ctx, 0, -10, 24, 18, '#274440', '#8d9e79', 2);
  ellipse(ctx, 0, -10, 19, 14, '#11272d', color, 1.6);
  glow(ctx, 0, -8, 36 + Math.sin(time * 2) * 3, color + '69');
  for (let i = 0; i < 7; i += 1) {
    const angle = i * TAU / 7 + time * .6;
    ellipse(ctx, Math.cos(angle) * 17, -10 + Math.sin(angle) * 11, 1.8, 1.2, color);
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.layer = document.createElement('canvas');
    this.background = new Image();
    this.background.onload = () => { this.map = null; };
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.time = 0;
    this.shake = 0;
    this.density = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const random = rng(97);
    this.motes = Array.from({ length: 46 }, () => [random() * WIDTH, 174 + random() * 454, 1 + random() * 1.6, random() * TAU]);
  }

  resize() {
    const density = Math.min(devicePixelRatio || 1, 2);
    const scale = Math.max(1, Math.min(2, this.canvas.clientWidth * density / WIDTH));
    if (Math.abs(this.density - scale) < .01) return;
    this.density = scale;
    this.canvas.width = this.layer.width = Math.round(WIDTH * scale);
    this.canvas.height = this.layer.height = Math.round(HEIGHT * scale);
    this.map = null;
  }

  clear() {
    this.particles.length = 0;
    this.shake = 0;
  }

  buildMap(stage, index) {
    const ctx = this.layer.getContext('2d');
    ctx.setTransform(this.layer.width / WIDTH, 0, 0, this.layer.height / HEIGHT, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, HEIGHT, '#233850', '#255247', '#0e2426');
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.background.naturalWidth) {
      const fit = Math.max(WIDTH / this.background.naturalWidth, HEIGHT / this.background.naturalHeight);
      const w = this.background.naturalWidth * fit;
      const h = this.background.naturalHeight * fit;
      ctx.drawImage(this.background, (WIDTH - w) * .77, (HEIGHT - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(ctx, 80, 695, '#122a3500', '#173731c4', '#0d2625f5', '#081819e8');
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    const random = rng(1641 + index * 37);
    for (let i = 0; i < 26; i += 1) {
      const x = random() * WIDTH;
      const y = 213 + random() * 405;
      glow(ctx, x, y, 28 + random() * 65, i % 3 ? '#6b8e4038' : stage.color + '40');
    }
    for (let i = 0; i < 1700; i += 1) {
      const x = random() * WIDTH;
      const y = 208 + random() * 450;
      const gap = pathGap(x, y, stage.points);
      if (gap < 25 || stage.pads.some((pad) => Math.hypot(pad.x - x, pad.y - y) < 26)) continue;
      const r = random();
      if (r < .42) {
        const size = 1 + random() * 2;
        polygon(ctx, [[x - 3, y], [x - 5, y - size * 2], [x, y - size], [x + 3, y - size * 3], [x + 1, y + 1]], i % 2 ? '#708e5479' : '#468b6f85');
      } else {
        ellipse(ctx, x, y, .6 + r * 3.5, r * 1.5, r > .94 ? '#e3cc7d94' : '#7cba7d29');
      }
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    trace(ctx, stage.points);
    for (const [width, color] of [[55, '#092224b9'], [49, '#66976c66'], [43, '#353c35'], [37, '#796b52'], [31, '#8b7b5e']]) {
      ctx.lineWidth = width; ctx.strokeStyle = color; ctx.stroke();
    }
    for (let i = 0; i < 2000; i += 1) {
      const x = random() * WIDTH;
      const y = 194 + random() * 431;
      const gap = pathGap(x, y, stage.points);
      if (gap > 17) continue;
      const rx = 1.5 + random() * 4.5;
      ellipse(ctx, x, y, rx, rx * .28, i % 3 ? '#342f2731' : '#dfc68a50');
    }
    trace(ctx, stage.points);
    ctx.setLineDash([3, 12]);
    ctx.lineWidth = 1.4; ctx.strokeStyle = '#f9d6a36b'; ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i < 68; i += 1) {
      const x = random() * WIDTH;
      const y = 227 + random() * 425;
      if (pathGap(x, y, stage.points) < 40 || stage.pads.some((pad) => Math.hypot(pad.x - x, pad.y - y + 10) < 46)) continue;
      if (i % 4) {
        pine(ctx, x, y, .29 + random() * .57, i % 3 ? '#42785c' : '#639463');
      } else {
        ellipse(ctx, x + 4, y + 1, 12, 4, '#101f20');
        polygon(ctx, [[x - 11, y], [x - 6, y - 10], [x + 2, y - 14], [x + 11, y - 5], [x + 9, y + 3]], gradient(ctx, y - 14, y + 3, '#799989', '#31554e', '#203d38'));
      }
    }
    drawGate(ctx, stage.points.at(-1).x, stage.points.at(-1).y, stage.color);
    this.map = stage;
  }

  addText(x, y, text, color) {
    this.particles.push({ x, y, text, color, life: .92, span: .92, vx: 0, vy: -36 });
  }

  burst(x, y, color, amount) {
    if (this.reduced) amount = Math.ceil(amount / 3);
    for (let i = 0; i < amount; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 26 + Math.random() * 102;
      const life = .22 + Math.random() * .31;
      this.particles.push({ x, y, color, life, span: life, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, size: 1 + Math.random() * 2.5 });
    }
  }

  react(event) {
    const { type, x, y, tx, ty, kind } = event;
    if (type === 'attack') {
      const color = HEROES[kind].color;
      this.particles.push({ x, y: y - 15, tx, ty: ty - 8, color, kind, life: .24, span: .24 });
      this.burst(tx, ty - 8, color, kind === 'mage' ? 8 : 4);
    } else if (type === 'deploy' || type === 'upgrade') {
      this.burst(x, y - 12, HEROES[kind].color, 19);
      if (type === 'upgrade') this.addText(x, y - 31, 'UPGRADED', PALETTE.gold);
    } else if (type === 'defeat') {
      this.burst(x, y - 8, ENEMIES[kind].color, 13);
      this.addText(x, y - 15, '+' + event.points + (event.combo > 1 ? '  ×' + event.combo : ''), PALETTE.gold);
    } else if (type === 'breach') {
      this.burst(x, y - 8, '#ff8573', 23);
      this.addText(x, y - 14, 'GATE HIT', '#ffab8b');
      this.shake = this.reduced ? 0 : .32;
    }
    if (this.particles.length > 480) this.particles.splice(0, this.particles.length - 480);
  }

  draw(game, dt, picked, slot) {
    this.resize();
    if (this.map !== game.stage) this.buildMap(game.stage, game.level);
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt);
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    ctx.drawImage(this.layer, 0, 0, WIDTH, HEIGHT);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.shake * 106) * 16 * this.shake, Math.cos(this.shake * 81) * 10 * this.shake);
    const { stage } = game;
    const time = this.reduced ? 0 : this.time;
    portal(ctx, stage.points[0], stage.color, time);
    for (const [x, y, size, phase] of this.motes) {
      const wave = Math.sin(time * 1.8 + phase);
      ctx.globalAlpha = .35 + wave * .3;
      const fx = x + Math.sin(phase + time * .43) * 13;
      const fy = y + Math.cos(phase + time * .72) * 10;
      ellipse(ctx, fx, fy, size, size, stage.color);
    }
    ctx.globalAlpha = 1;

    const title = game.phase === 'title';
    const selected = game.heroes[slot];
    if (selected || (picked && stage.pads[slot])) {
      const point = selected ?? stage.pads[slot];
      const base = HEROES[selected?.kind ?? picked];
      const radius = selected ? selected.stats.range : base.range;
      ellipse(ctx, point.x, point.y, radius, radius, base.color + '17', base.color + '86', 1.4);
    }
    stage.pads.forEach((pad, index) => {
      const { x, y } = pad;
      const hero = game.heroes[index];
      const active = index === slot;
      const color = active ? PALETTE.gold : hero ? HEROES[hero.kind].color : stage.color;
      ellipse(ctx, x, y + 4, 23, 13, '#051618d7');
      ellipse(ctx, x, y + 1, 21, 13, '#263c39', '#14272a', 2);
      ellipse(ctx, x, y - 2, 20, 11, gradient(ctx, y - 13, y + 10, '#73917b', '#39564c'), color + (active ? 'ff' : '88'), active ? 2 : 1.2);
      ellipse(ctx, x, y - 2, 14, 7, '#182f2e', '#97b5927d');
      if (!hero) {
        const mark = active ? PALETTE.gold : color + 'bb';
        trace(ctx, [{ x: x - 4, y: y - 2 }, { x: x + 4, y: y - 2 }]);
        ctx.strokeStyle = mark; ctx.lineWidth = 1.5; ctx.stroke();
        trace(ctx, [{ x, y: y - 6 }, { x, y: y + 2 }]); ctx.stroke();
      }
    });

    const units = [...game.heroes.filter(Boolean), ...game.enemies];
    if (title) {
      const preview = ['archer', 'mage', 'knight'];
      preview.forEach((kind, index) => {
        units.push({ ...stage.pads[[5, 3, 4][index]], kind, aim: index ? -.3 : -2, rank: index + 1 });
      });
      const segments = game.route.segments;
      for (let j = 0; j < 4; j += 1) {
        const step = (time * .62 + j * .45 + 2) % (segments.length - 1);
        const s = segments[Math.floor(step)];
        units.push({ x: lerp(s.start.x, s.end.x, step % 1), y: lerp(s.start.y, s.end.y, step % 1), kind: j === 3 ? 'guard' : 'wisp', age: time + j, dx: s.end.x - s.start.x, hp: 1, maxHp: 1 });
      }
    }
    units.sort((a, b) => a.y - b.y);
    for (const unit of units) {
      if (unit.kind in HEROES) spriteHero(ctx, unit, time);
      else spriteEnemy(ctx, unit);
    }
    this.drawParticles(ctx, dt);
    ctx.restore();
  }

  drawParticles(ctx, dt) {
    this.particles = this.particles.filter((particle) => {
      particle.life -= dt;
      if (particle.life <= 0) return false;
      const fade = particle.life / particle.span;
      const { x, y, tx, ty, color } = particle;
      ctx.globalAlpha = Math.min(1, fade * 1.5);
      if (particle.text) {
        ctx.font = '800 14px system-ui';
        ctx.textAlign = 'center';
        ctx.fillStyle = color;
        ctx.strokeStyle = '#141d22'; ctx.lineWidth = 3;
        ctx.strokeText(particle.text, x, y); ctx.fillText(particle.text, x, y);
        particle.y += particle.vy * dt;
      } else if (tx !== undefined) {
        const travel = Math.min(1, (1 - fade) * 2.5);
        if (particle.kind === 'archer') {
          trace(ctx, [{ x: lerp(x, tx, Math.max(0, travel - .31)), y: lerp(y, ty, Math.max(0, travel - .31)) }, { x: lerp(x, tx, travel), y: lerp(y, ty, travel) }]);
          ctx.strokeStyle = color; ctx.lineWidth = 2.2; ctx.stroke();
        } else if (particle.kind === 'mage') {
          glow(ctx, tx, ty, 29, color + 'a0');
          ellipse(ctx, tx, ty, 5 + (1 - fade) * 21, 3 + (1 - fade) * 15, null, color, 2);
        } else {
          const direction = Math.atan2(ty - y, tx - x) + (1 - fade) * 1.4;
          ctx.beginPath();
          ctx.arc(tx, ty, 9 + travel * 11, direction - 1.22, direction + .65);
          ctx.strokeStyle = color;
          ctx.lineWidth = 2.8 * fade;
          ctx.stroke();
        }
      } else {
        ellipse(ctx, x, y, particle.size, particle.size * .72, color);
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.vy += 95 * dt;
      }
      return true;
    });
    ctx.globalAlpha = 1;
  }
}
