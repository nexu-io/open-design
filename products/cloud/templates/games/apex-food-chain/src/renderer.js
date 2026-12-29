import { BIOMES, HEIGHT, PICKUPS, TIERS, WIDTH, clamp } from './config.js';

const TAU = Math.PI * 2;
const path = (drawing) => new Path2D(drawing);

// Each silhouette, fin set, and marking is authored in the same local coordinate space.
const FORMS = [
  ['M-34 0Q-12-37 17-21Q42-16 42 0Q42 20 18 24Q-15 34-34 0Z', 'M-23 1Q-41-18-59-8Q-51 3-62 13Q-40 15-23 1Z', 'M-12-14Q-2-23 10-17M-13 14Q2 23 12 16'],
  ['M-36 0Q-13-34 17-25Q39-21 44-3Q50 14 29 24Q-1 38-36 0Z', 'M-27 0Q-45-31-66-25L-58 0L-66 26Q-45 28-27 0ZM-19-17Q-12-40 16-36L13-19ZM-2 14Q-8 38 17 28L27 12Z', 'M-21-11Q-15 0-21 12M-10-18Q-1-4-8 7'],
  ['M-43 1Q-17-15 7-19Q40-23 53-3Q47 13 20 17Q-17 19-43 1Z', 'M-37 0L-66-29Q-55-1-66 23ZM-16-11L11-38L35-27L21-13ZM-8 9L3 34L31 13Z', 'M-29 0Q3-13 38-9M-5 10Q10 11 23 6'],
  ['M-38 0Q-17-37 17-30Q50-26 49 3Q47 31 14 33Q-16 34-38 0Z', 'M-25 0Q-63-48-75-32Q-60-14-71 0Q-63 10-74 34Q-56 44-25 0ZM-25-15Q-20-41 11-45L24-23ZM-13 18Q-7 49 28 38L32 20Z', 'M-20-13Q-2-11-8 23M-10-23Q13-15 7 22M-50-21L-34-5M-51 20L-34 6'],
  ['M-44 1Q-25-28-7-25Q31-33 48-11Q59 5 42 20Q10 34-44 1Z', 'M-34 0L-61-24L-54-9L-68 0L-54 9L-61 25ZM-30-13L-25-37L-11-24L-4-45L9-29L23-41L30-24L41-29L40-15ZM-13 17L-7 37L18 25Z', 'M-24-11L-16 10M-13-17L-4 13M0-20L9 15'],
  ['M-67 9Q-52-21-26-10Q-9-5 3-15Q39-39 53-12Q66 8 46 18Q19 33-9 17Q-43-3-67 9Z', 'M-65 9L-76 26Q-66 20-57 8ZM-30-9Q-13-24 3-20Q30-51 41-25L26-16ZM1 16Q18 39 42 21Z', 'M-43-3Q-19-5-2 7Q16 17 36 12M12-11Q22-22 36-20'],
  ['M-50 0Q-30-15-9-18Q8-49 17-52Q32-20 50-7Q58 0 49 9Q32 22 15 50Q7 48-11 19Q-36 13-50 0Z', 'M-34-4Q-56-9-78 0Q-86 4-90 16Q-69 1-45 8ZM18-13L51-19L46-5ZM20 13L49 20L45 7Z', 'M-15-10Q8-24 14-39M-16 10Q7 25 13 37M7-13Q17-9 21-5M7 13Q17 9 21 6'],
  ['M-49 0Q-21-27 16-25Q42-24 58-7Q62-1 54 3Q46 5 43 11Q30 24 7 24Q-24 24-49 0Z', 'M-41 0Q-61-9-70-41Q-75-28-68-3Q-68 10-80 27Q-56 25-41 0ZM-18-17L-5-45Q13-41 20-22ZM-4 15L-16 45Q5 37 24 16Z', 'M7-14L5 3M14-13L12 3M21-12L19 2M34 8Q45 8 53 4'],
  ['M-51 0Q-20-33 20-28Q47-27 60-11Q72 3 56 8Q44 10 37 23Q17 31-4 25Q-33 22-51 0Z', 'M-41 0Q-65-5-71-42L-83-48Q-80-17-69 0Q-72 14-85 34Q-55 30-41 0ZM-30-16L-28-33L-12-25L-5-52L10-32L22-46L31-25L46-36L47-18ZM-11 13L-27 48Q-7 45 11 29L29 19Z', 'M-21-10Q-12-6-9 9M-8-15Q0-8 3 6M6-19Q15-12 18 2M33 10Q48 13 57 6'],
].map(([body, fins, marks]) => ({ body: path(body), fins: path(fins), marks: path(marks) }));

function ellipse(ctx, x, y, rx, ry) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
}

function line(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.stroke();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.imageReady = 0;
    this.time = 0;
    this.flash = 0;
    this.shake = 0;
    this.fx = [];
    this.popups = [];
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.motes = Array.from({ length: 44 }, (_, i) => ({
      x: (i * 67.19) % WIDTH, y: (i * 109.93) % HEIGHT, size: .75 + (i % 7) * .28, seed: i * 1.91,
    }));
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (width !== this.canvas.width || height !== this.canvas.height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  resetEffects() {
    this.fx.length = 0;
    this.popups.length = 0;
    this.flash = 0;
    this.shake = 0;
  }

  receive(event) {
    const { type, x, y, color, label } = event;
    const burst = { bite: 9, pickup: 16, hit: 19, boost: 13, clear: 58, boss: 14, open: 10 };
    if (type === 'clear') this.flash = this.reduced ? .18 : .48;
    if (type === 'hit' || type === 'boss' || type === 'clear') this.shake = this.reduced ? 0 : type === 'hit' ? 9 : 5;
    if (label && type !== 'stage') {
      this.popups.push({ x: clamp(x, 61, WIDTH - 61), y: y - 21, label, color, life: type === 'clear' ? 1.1 : .83 });
    }
    const count = this.reduced ? Math.min(5, burst[type] || 0) : burst[type] || 0;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 25 + Math.random() * (type === 'clear' ? 240 : 115);
      const life = .3 + Math.random() * .48;
      this.fx.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life,
        color: color || '#caffd4', radius: 1.4 + Math.random() * 3.2, orb: type === 'bite' && i < 4,
      });
    }
  }

  backdrop(biome, dt) {
    const ctx = this.ctx;
    const gradient = ctx.createLinearGradient(0, 0, WIDTH * .3, HEIGHT);
    gradient.addColorStop(0, biome.top);
    gradient.addColorStop(1, biome.bottom);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.image.naturalWidth) {
      this.imageReady = Math.min(1, this.imageReady + dt * 2.6);
      const s = Math.max(WIDTH / this.image.naturalWidth, HEIGHT / this.image.naturalHeight);
      const w = this.image.naturalWidth * s;
      const h = this.image.naturalHeight * s;
      ctx.save();
      ctx.globalAlpha = this.imageReady * (biome.id === 'reef' ? .87 : biome.id === 'river' ? .59 : .46);
      ctx.filter = biome.filter;
      ctx.drawImage(this.image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
      ctx.restore();
    }
    ctx.globalAlpha = .24;
    ctx.fillStyle = biome.tint;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.globalAlpha = 1;

    if (biome.id !== 'reef') this.flora(biome);

    const wash = ctx.createRadialGradient(WIDTH * .54, HEIGHT * .4, 82, WIDTH * .5, HEIGHT * .47, HEIGHT * .65);
    wash.addColorStop(0, 'transparent');
    wash.addColorStop(1, '#020d24d9');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.translate(277, -40);
    ctx.rotate(.39 + Math.sin(this.time * .28) * .045);
    for (let i = 0; i < 4; i++) {
      const x = (i - 1) * 59;
      const ray = ctx.createLinearGradient(x - 20, 0, x + 40, 0);
      ray.addColorStop(0, 'transparent');
      ray.addColorStop(.53, biome.id === 'abyss' ? '#969bff18' : '#b4ffcf21');
      ray.addColorStop(1, 'transparent');
      ctx.fillStyle = ray;
      ctx.fillRect(x - 20, 0, 60, HEIGHT * .84);
    }
    ctx.restore();

    for (const mote of this.motes) {
      const x = mote.x + Math.sin(this.time * .56 + mote.seed) * 15;
      const y = (mote.y - this.time * (5 + mote.size * 3) % HEIGHT + HEIGHT) % HEIGHT;
      ctx.globalAlpha = .21 + (1 + Math.sin(this.time * 1.6 + mote.seed)) * .17;
      ctx.fillStyle = biome.motes;
      ellipse(ctx, x, y, mote.size, mote.size);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  flora(biome) {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = biome.id === 'river' ? .67 : .54;
    ctx.strokeStyle = biome.flora;
    ctx.fillStyle = biome.flora;
    ctx.lineCap = 'round';
    for (let i = 0; i < 16; i++) {
      const side = i % 2 ? 1 : -1;
      const x = side > 0 ? WIDTH - (i * 7) % 32 : (i * 7) % 34;
      const y = HEIGHT - (i * 31) % 170;
      const height = 27 + i % 6 * 13;
      ctx.lineWidth = biome.id === 'river' ? 4.5 : 2;
      const end = x + Math.sin(this.time * .37 + i) * 12 - side * 15;
      ctx.beginPath();
      ctx.moveTo(x, y + 39);
      ctx.quadraticCurveTo(x - side * 34, y + 3, end, y - height);
      ctx.stroke();
      for (let j = 0; j < 3; j++) {
        const lx = end + j * side * 4;
        const ly = y - height + j * 15;
        if (biome.id === 'river') {
          const spread = 12 - j * 2;
          ctx.save();
          ctx.translate(lx, ly);
          ctx.rotate(side * (.6 + j * .9));
          ctx.beginPath();
          ctx.moveTo(-spread, 0);
          ctx.quadraticCurveTo(1, -11, spread, 0);
          ctx.quadraticCurveTo(2, 7, -spread, 0);
          ctx.fill();
          ctx.restore();
        } else {
          ctx.shadowColor = '#b5a4ff';
          ctx.shadowBlur = 9;
          ellipse(ctx, lx, ly, 2.4, 2.4);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }
    }
    ctx.restore();
  }

  fish(entity, { player = false, danger = false, boss = false, hero = false } = {}) {
    const ctx = this.ctx;
    const { tier, x, y, angle, radius } = entity;
    const colors = TIERS[tier];
    const form = FORMS[tier];
    const s = radius / 32;
    const tail = this.reduced ? 1 : .92 + Math.sin(this.time * (hero ? 3.5 : 10) + x * .08) * .08;
    const chomp = (entity.chomp || 0) / .24;
    const flip = Math.cos(angle) < 0 ? -1 : 1;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(s * (1 + chomp * .15), flip * s * (1 - chomp * .15));

    const fin = ctx.createLinearGradient(-70, -38, 30, 38);
    fin.addColorStop(0, colors.shade);
    fin.addColorStop(.55, colors.body);
    fin.addColorStop(1, colors.shade);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#071f38c9';
    ctx.lineWidth = hero ? 1.4 : 2.3;
    ctx.fillStyle = fin;
    ctx.save();
    ctx.scale(tail, 1);
    ctx.fill(form.fins);
    ctx.stroke(form.fins);
    if (hero || tier >= 3) {
      ctx.clip(form.fins);
      ctx.strokeStyle = colors.light;
      ctx.globalAlpha *= .34;
      ctx.lineWidth = 1.1;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(-43, i * 2);
        ctx.quadraticCurveTo(-59, i * 6 - 4, -86, i * 21);
        ctx.stroke();
      }
      line(ctx, [[-25, -12], [-6, -33], [10, -17], [21, -30], [38, -17]]);
      line(ctx, [[-18, 39], [1, 28], [23, 18]]);
    }
    ctx.restore();

    if (hero || player || boss) {
      ctx.shadowColor = colors.body;
      ctx.shadowBlur = hero ? 18 : 8;
    }
    const body = ctx.createLinearGradient(-11, -31, 13, 30);
    body.addColorStop(0, colors.light);
    body.addColorStop(.34, colors.body);
    body.addColorStop(1, colors.shade);
    ctx.fillStyle = body;
    ctx.fill(form.body);
    ctx.shadowBlur = 0;
    ctx.stroke(form.body);

    ctx.save();
    ctx.clip(form.body);
    ctx.strokeStyle = colors.light;
    ctx.globalAlpha *= .57;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.stroke(form.marks);
    ctx.globalAlpha = .44;
    ellipse(ctx, 8, -19, 19, 3.4);
    ctx.fillStyle = '#fff9dc';
    ctx.fill();
    if (tier >= 7) {
      ctx.globalAlpha = .48;
      ctx.fillStyle = colors.light;
      ctx.fill(path('M-47 4Q-19 14 8 10Q29 6 56 6Q42 28 17 31Q-12 27-47 4Z'));
      ctx.globalAlpha = .26;
      for (let i = 0; i < 8; i++) {
        ellipse(ctx, -35 + i * 8.1, i % 2 ? 1 : -3, 1.8, 1.2);
        ctx.fill();
      }
    }
    ctx.restore();

    const eyeX = tier >= 7 ? 37 : tier === 6 ? 32 : 26;
    const eyeY = tier === 6 ? -5 : -8;
    ellipse(ctx, eyeX, eyeY, tier >= 7 ? 7 : 8.5, 9.2);
    ctx.fillStyle = danger ? '#ffd494' : '#fff9db';
    ctx.fill();
    ellipse(ctx, eyeX + 2, eyeY, 4.8, 6.3);
    ctx.fillStyle = '#091f33';
    ctx.fill();
    ellipse(ctx, eyeX + 3, eyeY - 3, 1.7, 1.8);
    ctx.fillStyle = '#fff';
    ctx.fill();
    if (chomp > .05) {
      ellipse(ctx, tier >= 7 ? 52 : 39, 8, 7 + chomp * 4, 2 + chomp * 7);
      ctx.fillStyle = '#172336';
      ctx.fill();
    }
    ctx.restore();
  }

  titleFish() {
    const ctx = this.ctx;
    for (let i = 0; i < 9; i++) {
      const offset = this.time * (8 + i % 3) + i * 57;
      const x = (offset % (WIDTH + 54)) - 26;
      const y = 265 + ((i * 47) % 177) + Math.sin(this.time + i) * 8;
      ctx.globalAlpha = .36 + (i % 3) * .11;
      this.fish({ x, y, tier: i % 4, angle: Math.sin(this.time + i) * .17, radius: 4 + i % 4 });
    }
    ctx.globalAlpha = 1;
    const float = this.reduced ? 0 : Math.sin(this.time * 1.32) * 7;
    const x = 207;
    const y = 380 + float;
    const aura = ctx.createRadialGradient(x, y, 16, x, y, 160);
    aura.addColorStop(0, '#6df9ca72');
    aura.addColorStop(.57, '#56bbad2e');
    aura.addColorStop(1, 'transparent');
    ctx.fillStyle = aura;
    ctx.fillRect(21, 205, WIDTH - 42, 345);

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-.25);
    ctx.strokeStyle = '#d1ffe15c';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 9]);
    ellipse(ctx, 0, 0, 147, 79);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#bffbdd7c';
    ctx.beginPath();
    ctx.ellipse(0, 0, 151, 83, 0, .35, 1.58);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, 151, 83, 0, 3.4, 4.25);
    ctx.stroke();
    ctx.restore();

    this.fish({ x: 308, y: 435 + float * .7, tier: 2, radius: 12, angle: -.58 }, { hero: true });
    this.fish({ x: 80, y: 311 - float * .5, tier: 3, radius: 11, angle: -.25 }, { hero: true });
    this.fish({ x: 222, y, tier: 8, radius: 69, angle: -.36 }, { hero: true });
    for (let i = 0; i < 7; i++) {
      const a = i * 1.11 + this.time * .09;
      const sx = x + Math.cos(a) * (80 + i * 11);
      const sy = y + Math.sin(a) * 70;
      ctx.globalAlpha = .52 + Math.sin(this.time * 3 + i) * .34;
      this.star(sx, sy, 4 + i % 3, '#e3ffd1');
    }
    ctx.globalAlpha = 1;
  }

  star(x, y, r, color) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r * .25, y - r * .23);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x + r * .25, y + r * .23);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r * .25, y + r * .23);
    ctx.lineTo(x - r, y);
    ctx.lineTo(x - r * .25, y - r * .23);
    ctx.closePath();
    ctx.fill();
  }

  chevrons(entity, count, color) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(clamp(entity.x, 18, WIDTH - 18), Math.max(15, entity.y - entity.radius - 15));
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * 12;
      line(ctx, [[x - 4, -3], [x, 1], [x + 4, -3]]);
    }
    ctx.restore();
  }

  pickup(item) {
    const ctx = this.ctx;
    const color = PICKUPS[item.kind].color;
    const y = item.y + Math.sin(this.time * 3 + item.x) * 4;
    ctx.save();
    ctx.translate(item.x, y);
    ctx.globalAlpha = item.time < 2 ? .54 + Math.sin(this.time * 13) * .4 : 1;
    ctx.shadowColor = color;
    ctx.shadowBlur = 13;
    ellipse(ctx, 0, 0, 13, 13);
    ctx.fillStyle = '#0d334a';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = color;
    if (item.kind === 'speed') ctx.fill(path('M2-9L-6 1H-1L-3 9L7-2H2Z'));
    if (item.kind === 'shield') ctx.fill(path('M0-8L7-5V0Q6 5 0 8Q-6 5-7 0V-5Z'));
    if (item.kind === 'magnet') {
      ctx.lineWidth = 3.5;
      ctx.stroke(path('M-5-6V1A5 5 0 0 0 5 1V-6'));
    }
    ctx.restore();
  }

  arena(game) {
    const ctx = this.ctx;
    const p = game.player;
    if (game.target) {
      ctx.strokeStyle = '#deffcc71';
      ctx.lineWidth = 1;
      ellipse(ctx, game.target.x, game.target.y, 8, 8);
      ctx.stroke();
      this.star(game.target.x, game.target.y, 3, '#e6ffca');
    }
    for (const food of game.prey) {
      this.fish(food);
      if (food.tier === 0) this.star(food.x - 10, food.y + 2, 2.2, '#e8ffb7');
    }
    for (const enemy of game.hunters) {
      this.fish(enemy, { danger: true });
      this.chevrons(enemy, 2, '#ff868c');
    }
    for (const item of game.pickups) this.pickup(item);
    if (game.boss?.marks > 0) this.drawBoss(game.boss);

    if (p.boost > 0) {
      ctx.strokeStyle = '#ecffd484';
      ctx.lineWidth = 2.6;
      for (let i = -1; i <= 1; i++) {
        const x = p.x + Math.sin(p.angle) * i * 8;
        const y = p.y - Math.cos(p.angle) * i * 8;
        line(ctx, [[x, y], [x - Math.cos(p.angle) * (40 + i * 8), y - Math.sin(p.angle) * (40 + i * 8)]]);
      }
    }
    ctx.save();
    if (p.grace > 0 && p.grace < 1.34 && !this.reduced) ctx.globalAlpha = .64 + Math.sin(this.time * 29) * .32;
    ctx.strokeStyle = p.shield ? '#99f7ff' : '#ecffadba';
    ctx.lineWidth = p.shield ? 2.6 : 1.2;
    ellipse(ctx, p.x, p.y, p.radius + 9, p.radius + 9);
    ctx.stroke();
    if (p.magnet > 0) {
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#ecadff8c';
      ctx.setLineDash([3, 7]);
      const r = p.radius + 25 + Math.sin(this.time * 5) * 5;
      ellipse(ctx, p.x, p.y, r, r);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    this.fish(p, { player: true });
    this.star(p.x, p.y - p.radius - 16, 4.8, '#f5ffc9');
    ctx.restore();
  }

  drawBoss(boss) {
    const ctx = this.ctx;
    const open = boss.phase === 'open';
    ctx.save();
    if (boss.phase === 'aim') {
      ctx.setLineDash([6, 7]);
      ctx.strokeStyle = '#ff9f9fb3';
      ctx.lineWidth = 1.7;
      line(ctx, [[boss.x, boss.y], [boss.x + Math.cos(boss.angle) * 210, boss.y + Math.sin(boss.angle) * 210]]);
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = open ? '#fff09d' : '#ff827793';
    ctx.lineWidth = open ? 3 : 1.4;
    const r = boss.radius + 11 + (this.reduced ? 0 : Math.sin(this.time * 5) * 3);
    ellipse(ctx, boss.x, boss.y, r, r);
    ctx.stroke();
    this.fish(boss, { boss: true, danger: !open });
    this.chevrons(boss, boss.marks, open ? '#fff4a5' : '#ff817e');
    ctx.restore();
  }

  effects(dt, player) {
    const ctx = this.ctx;
    this.fx = this.fx.filter((f) => {
      f.life -= dt;
      if (f.life <= 0) return false;
      if (f.orb && f.life < f.max * .65) {
        f.vx += (player.x - f.x) * dt * 9;
        f.vy += (player.y - f.y) * dt * 9;
      }
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      const alpha = f.life / f.max;
      ctx.globalAlpha = alpha;
      this.star(f.x, f.y, f.radius * (.6 + alpha * .4), f.color);
      return true;
    });
    this.popups = this.popups.filter((p) => {
      p.life -= dt;
      p.y -= dt * 36;
      if (p.life <= 0) return false;
      ctx.globalAlpha = clamp(p.life * 4, 0, 1);
      ctx.font = '800 14px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#102c38';
      ctx.strokeText(p.label, p.x, p.y);
      ctx.fillStyle = p.color || '#efffc9';
      ctx.fillText(p.label, p.x, p.y);
      return true;
    });
    ctx.globalAlpha = 1;
    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - dt * 1.35);
      ctx.fillStyle = '#edffd6';
      ctx.globalAlpha = this.flash;
      ctx.fillRect(-12, -12, WIDTH + 24, HEIGHT + 24);
      ctx.globalAlpha = 1;
    }
  }

  draw(game, dt) {
    const ctx = this.ctx;
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 40);
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    this.backdrop(BIOMES[game.biome], dt);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.time * 111) * this.shake, Math.cos(this.time * 97) * this.shake * .64);
    if (game.state === 'title') this.titleFish();
    else this.arena(game);
    this.effects(dt, game.player);
    ctx.restore();
  }
}
