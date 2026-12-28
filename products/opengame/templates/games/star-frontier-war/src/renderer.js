import { COLORS, FIELD, SECTORS, clamp } from './config.js';

const { width, height } = FIELD;
const TAU = Math.PI * 2;

function polygon(ctx, points, paint, edge) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = paint;
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.stroke();
  }
}

function linear(ctx, x, y, endX, endY, stops) {
  const gradient = ctx.createLinearGradient(x, y, endX, endY);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

function halo(ctx, x, y, radius, inner, outer = '#00000000') {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(1, outer);
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function stroke(ctx, points, paint, size = 1) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.strokeStyle = paint;
  ctx.lineWidth = size;
  ctx.stroke();
}

function engine(ctx, x, y, time, size = 1, color = '#62e8ff') {
  const length = (20 + Math.sin(time * 63 + x) * 4) * size;
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 11;
  const exhaust = linear(ctx, 0, y, 0, y + length, [[0, '#ffffff'], [0.19, color], [1, '#2453ef00']]);
  polygon(ctx, [[x - 4 * size, y], [x + 4 * size, y], [x + 2 * size, y + length * 0.6],
    [x, y + length], [x - 2 * size, y + length * 0.6]], exhaust);
  ctx.restore();
}

function cruiser(ctx, x, y, scale, time, bank = 0, power = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(bank * 0.15);
  ctx.scale(scale, scale);
  ctx.lineWidth = 0.55;
  engine(ctx, 0, 23, time, 1.27);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    engine(ctx, 15, 17, time, 0.82);
    const wing = linear(ctx, 10, -14, 34, 25, [[0, '#e4f8ff'], [0.24, '#8cb9da'], [0.53, '#355b83'], [0.8, '#172b4c'], [1, '#7796b2']]);
    polygon(ctx, [[4, -13], [12, -14], [19, -5], [29, 6], [35, 22], [27, 20], [19, 12], [8, 19]], wing, '#8cacc8');
    polygon(ctx, [[9, -9], [18, 0], [28, 13], [31, 19], [20, 14], [12, 7]], '#214467', '#7591ae');
    polygon(ctx, [[14, -9], [18, -4], [23, 4], [20, 3], [16, -2]], '#e3f8ff');
    stroke(ctx, [[20, 2], [26, 10], [28, 15]], power > 2 ? COLORS.brass : COLORS.ice, 1.3);
    const turret = linear(ctx, 11, 0, 20, 0, [[0, '#172b49'], [0.45, '#cfedff'], [0.67, '#719caf'], [1, '#284967']]);
    polygon(ctx, [[12, -17], [17, -17], [18, 10], [16, 18], [12, 18], [11, 9]], turret, '#8ab5c8');
    polygon(ctx, [[12, -18], [13, -23], [17, -23], [17, -16]], '#daefff', '#b5dfee');
    ctx.fillStyle = COLORS.brass;
    ctx.fillRect(13, 5, 4, 1.8);
    ctx.restore();
  }

  const hull = linear(ctx, -11, -8, 12, -1, [[0, '#385374'], [0.38, '#d8e9f4'], [0.48, '#f7fdff'], [0.65, '#97bed4'], [1, '#2d4c71']]);
  polygon(ctx, [[0, -32], [7, -23], [11, -9], [9, 11], [13, 20], [6, 25], [-6, 25], [-13, 20], [-9, 11], [-11, -9], [-7, -23]], hull, '#b4d9ef');
  polygon(ctx, [[0, -23], [6, -13], [4, 1], [0, 6], [-4, 1], [-6, -13]], '#102440', '#53799b');
  polygon(ctx, [[0, -20], [4, -12], [2.8, -2], [-2.8, 0], [-3.6, -12]], linear(ctx, 0, -20, 0, 0, [[0, '#e1ffff'], [0.44, '#50d6ed'], [1, '#1b4b91']]));
  polygon(ctx, [[-6, 13], [6, 13], [5, 22], [-5, 22]], '#28435e', '#7db4cc');
  stroke(ctx, [[-3, 20], [3, 20]], '#a9ffff', 1);
  ctx.restore();
}

function alien(ctx, enemy, time) {
  const boss = enemy.type === 'boss';
  const broad = enemy.type === 'warden' || boss;
  const scale = enemy.r / 23;
  ctx.save();
  ctx.translate(enemy.x, enemy.y);
  ctx.scale(scale, scale);
  engine(ctx, 0, -9, time, 0.9, enemy.color);
  ctx.lineWidth = 0.62;
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    const wing = linear(ctx, 4, 17, 19, -17, [[0, enemy.color], [0.38, '#634d86'], [0.62, '#211e41'], [1, '#8795ba']]);
    const tip = broad ? 30 : 24;
    polygon(ctx, [[3, 13], [12, 14], [tip, 5], [tip - 1, -12], [18, -5], [14, -18], [6, -11]], enemy.flash ? '#f8edff' : wing, '#b9acd5');
    polygon(ctx, [[8, 8], [14, 8], [tip - 4, 2], [19, -1], [13, 3]], '#17152e', enemy.color);
    stroke(ctx, [[14, 8], [tip - 4, 2]], enemy.color, 1.55);
    if (broad) {
      polygon(ctx, [[12, 5], [21, 7], [19, 17], [13, 22], [12, 13]], '#453b66', '#9c89ba');
      stroke(ctx, [[15, 18], [18, 13]], '#ffe1ff', 1.1);
    }
    ctx.restore();
  }
  const armor = linear(ctx, -13, 0, 13, 0, [[0, '#33264e'], [0.52, '#ada3cd'], [1, '#302043']]);
  polygon(ctx, [[0, -16], [9, -8], [10, 4], [7, 13], [0, 21], [-7, 13], [-10, 4], [-9, -8]], enemy.flash ? '#ffffff' : armor, '#c4b2d5');
  ctx.shadowColor = enemy.color;
  ctx.shadowBlur = 8;
  polygon(ctx, [[0, -7], [5, 1], [0, 12], [-5, 1]], enemy.color, '#ffeefb');
  ctx.restore();
}

function bolt(ctx, shot) {
  ctx.save();
  ctx.translate(shot.x, shot.y);
  ctx.rotate(-Math.atan2(shot.vx, shot.vy));
  ctx.shadowColor = shot.friendly ? COLORS.plasma : COLORS.hostile;
  ctx.shadowBlur = shot.heavy ? 11 : 7;
  const length = shot.friendly ? 17 : shot.heavy ? 11 : 7;
  const color = shot.friendly ? '#7af5ff' : shot.heavy ? '#ff88b4' : '#ffa46c';
  polygon(ctx, [[0, length * 0.46], [shot.r * 0.55, 0], [0, -length], [-shot.r * 0.55, 0]], color);
  stroke(ctx, [[0, 1], [0, length * 0.35]], '#fff5f2', 1.5);
  ctx.restore();
}

function core(ctx, drop, time) {
  ctx.save();
  ctx.translate(drop.x, drop.y);
  ctx.rotate(time * 1.5);
  halo(ctx, 0, 0, 44, '#ffc16b67');
  polygon(ctx, [[0, -16], [13, -5], [10, 12], [-10, 12], [-13, -5]], '#3f2b28', COLORS.brass);
  polygon(ctx, [[0, -10], [5, -1], [0, 9], [-5, -1]], '#ffdc91', '#fff5d0');
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.time = 0;
    this.particles = [];
    this.labels = [];
    this.shake = 0;
    this.flash = 0;
    this.stars = Array.from({ length: 91 }, (_, index) => ({
      x: (index * 173.43) % width,
      y: (index * 137.57) % height,
      speed: 12 + (index % 9) ** 2 * 1.26,
      size: index % 13 === 0 ? 1.7 : 0.55 + (index % 5) * 0.13,
    }));
    this.resize();
  }

  resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.canvas.clientWidth * ratio);
    this.canvas.height = Math.round(this.canvas.clientHeight * ratio);
  }

  clearEffects() {
    this.particles.length = 0;
    this.labels.length = 0;
    this.shake = 0;
    this.flash = 0;
  }

  backdrop(ctx, game) {
    const hue = game.sector.hue;
    const background = linear(ctx, 0, 0, 0, height, [[0, '#0c1530'], [0.5, '#151933'], [1, '#070c1c']]);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    if (this.image.naturalWidth > 0) {
      const cover = Math.max(this.canvas.width / this.image.naturalWidth, this.canvas.height / this.image.naturalHeight);
      const w = this.image.naturalWidth * cover * width / this.canvas.width;
      const h = this.image.naturalHeight * cover * height / this.canvas.height;
      ctx.drawImage(this.image, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = game.phase === 'title' ? '#070c22a6' : '#070d236e';
    ctx.fillRect(0, 0, width, height);
    halo(ctx, width * 0.5, height * 0.48, 235, hue + '24');
    halo(ctx, width * 0.79, height * 0.64, 165, '#835de132');
    halo(ctx, width * 0.18, height * 0.4, 125, '#397ff23a');

    const offset = game.phase === 'title' ? this.time : game.time * 2.4;
    ctx.fillStyle = '#b9eaff';
    for (const star of this.stars) {
      const y = (star.y + offset * star.speed) % height;
      const alpha = 0.16 + (Math.sin(star.x + offset * 1.7) + 1) * 0.23;
      ctx.globalAlpha = alpha;
      ctx.fillRect(star.x, y, star.size, star.size + star.speed * (game.phase === 'title' ? 0.012 : 0.063));
    }
    ctx.globalAlpha = 1;
  }

  hangar(ctx, game) {
    const x = width / 2;
    const y = 345;
    const hue = game.sector.hue;
    halo(ctx, x, y, 155, hue + '35');
    ctx.save();
    ctx.translate(x, y);
    ctx.lineWidth = 0.8;
    for (const radius of [70, 101, 118]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, radius, radius * 0.86, -0.28, 0, TAU);
      ctx.strokeStyle = hue + (radius === 101 ? '72' : '38');
      ctx.stroke();
    }
    ctx.rotate(this.time * 0.14);
    for (let i = 0; i < 48; i++) {
      const angle = i * TAU / 48;
      const big = i % 6 === 0;
      const r = big ? 110 : 114;
      stroke(ctx, [[Math.cos(angle) * r, Math.sin(angle) * r], [Math.cos(angle) * 119, Math.sin(angle) * 119]],
        hue + (big ? 'c1' : '45'), big ? 1.5 : 0.7);
    }
    ctx.restore();

    for (const side of [-1, 1]) {
      const spy = Math.sin(this.time * 1.2 + side) * 5;
      ctx.save();
      ctx.globalAlpha = 0.42;
      cruiser(ctx, x + side * 114, y + 61 + spy, 0.76, this.time, side * 0.37);
      ctx.restore();
    }
    const hover = Math.sin(this.time * 1.9) * 6;
    ctx.save();
    ctx.shadowColor = '#060a19';
    ctx.shadowBlur = 19;
    ctx.shadowOffsetY = 10;
    cruiser(ctx, x, y + hover, 2.84, this.time, Math.sin(this.time) * 0.28, 4);
    ctx.restore();

    const lineY = 486;
    stroke(ctx, [[x - 65, lineY], [x - 43, lineY]], hue + '84');
    stroke(ctx, [[x + 43, lineY], [x + 65, lineY]], hue + '84');
    ctx.fillStyle = '#c4e6f4';
    ctx.font = '750 10px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('RIM CRUISER', x, lineY + 3);
  }

  ingest(events) {
    for (const event of events) {
      const { type, x, y } = event;
      const explosion = type === 'burst' || type === 'boss-down' || type === 'damage';
      const count = type === 'boss-down' ? 76 : explosion ? 23 : type === 'supply' ? 19 : type === 'spark' ? 2 : 0;
      const color = event.color || (type === 'supply' ? COLORS.brass : COLORS.hostile);
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const speed = explosion ? 34 + Math.random() * 245 : 26 + Math.random() * 105;
        const life = explosion ? 0.27 + Math.random() * 0.58 : 0.18 + Math.random() * 0.27;
        this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
          life, maxLife: life, size: 1 + Math.random() * (explosion ? 3.7 : 1.9),
          color: i % 4 === 0 ? '#fff3bf' : color });
      }
      if (explosion || type === 'supply') {
        const life = type === 'boss-down' ? 1.15 : 0.48;
        this.particles.push({ x, y, ring: true, life, maxLife: life, color, size: type === 'boss-down' ? 214 : 50 });
      }
      if (explosion) {
        this.shake = Math.max(this.shake, type === 'boss-down' ? 14 : type === 'damage' ? 10 : 2.8);
        this.flash = Math.max(this.flash, type === 'damage' ? 0.29 : type === 'boss-down' ? 0.20 : 0);
      }
      if (event.points || event.label) {
        const text = event.label || '+' + event.points + (event.combo > 1 ? '  ·  ' + event.combo + '×' : '');
        this.labels.push({ x: clamp(x, 55, width - 55), y, text, color: event.label ? COLORS.brass : '#e2faff', life: 1.1 });
      }
    }
    if (this.particles.length > 420) this.particles.splice(0, this.particles.length - 420);
  }

  effects(ctx, dt) {
    this.particles = this.particles.filter(p => {
      p.life -= dt;
      if (p.life <= 0) return false;
      const alpha = p.life / p.maxLife;
      ctx.globalAlpha = alpha;
      if (p.ring) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4 + (1 - alpha) * p.size, 0, TAU);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 3 * alpha;
        ctx.stroke();
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        stroke(ctx, [[p.x - p.vx * 0.023, p.y - p.vy * 0.023], [p.x, p.y]], p.color, p.size * alpha);
      }
      return true;
    });
    ctx.textAlign = 'center';
    ctx.font = '800 15px system-ui';
    ctx.shadowColor = '#090f26';
    ctx.shadowBlur = 5;
    this.labels = this.labels.filter(label => {
      label.life -= dt;
      if (label.life <= 0) return false;
      label.y -= 29 * dt;
      ctx.globalAlpha = Math.min(1, label.life * 2);
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, label.x, label.y);
      return true;
    });
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  banner(ctx, banner) {
    if (banner.time <= 0) return;
    const y = height * 0.41;
    ctx.globalAlpha = Math.min(1, banner.time * 2.4);
    ctx.fillStyle = linear(ctx, 0, 0, width, 0, [[0, '#101a3000'], [0.5, '#101a30e8'], [1, '#101a3000']]);
    ctx.fillRect(0, y - 23, width, 58);
    ctx.textAlign = 'center';
    ctx.fillStyle = COLORS.ice;
    ctx.font = '750 10px system-ui';
    ctx.fillText(banner.caption, width / 2, y - 5);
    ctx.fillStyle = COLORS.alloy;
    ctx.font = '850 23px system-ui';
    ctx.fillText(banner.title, width / 2, y + 21);
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    if (!this.canvas.width || !this.canvas.height) return;
    const ctx = this.ctx;
    const motion = game.phase === 'paused' ? 0 : dt;
    this.time += motion;
    this.shake = Math.max(0, this.shake - motion * 34);
    this.flash = Math.max(0, this.flash - motion * 1.3);
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    this.backdrop(ctx, game);
    if (game.phase === 'title') {
      this.hangar(ctx, game);
      return;
    }

    ctx.save();
    if (this.shake && motion) {
      ctx.translate(Math.sin(this.time * 122) * this.shake, Math.cos(this.time * 94) * this.shake * 0.55);
    }
    for (const drop of game.drops) core(ctx, drop, this.time);
    for (const shot of game.shots) bolt(ctx, shot);
    for (const enemy of game.enemies) alien(ctx, enemy, this.time);
    const p = game.player;
    if (p.hull > 0 && (p.immunity <= 0 || Math.floor(p.immunity * 16) % 2 === 0)) {
      cruiser(ctx, p.x, p.y, 0.79, this.time, p.bank, p.power);
    }
    this.effects(ctx, motion);
    ctx.restore();
    if (this.flash > 0) {
      ctx.fillStyle = 'rgba(255,130,157,' + this.flash + ')';
      ctx.fillRect(0, 0, width, height);
    }
    if (game.phase === 'playing') this.banner(ctx, game.banner);
  }
}
