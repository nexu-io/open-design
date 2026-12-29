import { FIELD, H, PALETTE as C, TUNING as T, W } from './config.js';

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (value, high) => Math.max(0, Math.min(high, value));

function line(ctx, x, y, endX, endY) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(endX, endY);
  ctx.stroke();
}

function ring(ctx, x, y, r, start = 0, end = TAU) {
  ctx.beginPath();
  ctx.arc(x, y, r, start, end);
  ctx.stroke();
}

function solid(ctx, color, x, y, r) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.backdrop = new Image();
    this.backdrop.src = './assets/bg.jpg';
    this.blend = 0;
    this.clock = 0;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.rings = [];
    this.labels = [];
    this.kick = 0;
    this.damage = 0;
  }

  resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  spray(x, y, color, count, power, angle, kind = 'spark') {
    for (let i = 0; i < count && this.particles.length < 520; i++) {
      const a = angle === undefined ? Math.random() * TAU : angle + (Math.random() - 0.5) * 1.9;
      const v = power * (0.25 + 0.75 * Math.random());
      const life = 0.16 + Math.random() * (kind === 'smoke' ? 0.57 : 0.61);
      this.particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, color, kind, life, max: life,
        size: 1 + Math.random() * (kind === 'smoke' ? 15 : 4),
      });
    }
  }

  ripple(event, color, size, life) {
    this.rings.push({ x: event.x, y: event.y, color, size, life, max: life });
  }

  text(event, copy, color, lift = 24) {
    this.labels.push({ x: event.x, y: event.y - lift, copy, color, life: 0.73 });
  }

  consume(events) {
    for (const e of events) {
      const count = this.reduced ? 0.42 : 1;
      const spray = (color, amount, power, angle, kind) => this.spray(e.x, e.y, color, Math.ceil(amount * count), power, angle, kind);
      switch (e.kind) {
        case 'shot':
          spray(e.friendly ? C.gold : C.enemy, 5, 190, e.angle);
          spray(C.brass, e.gear === 'scatter' ? 2 : 1, 125, e.angle + 1.4, 'case');
          if (e.friendly) this.kick = Math.max(this.kick, e.gear === 'scatter' ? 4.3 : 1.6);
          break;
        case 'hit':
          spray(C.gold, 10, 230);
          this.text(e, String(e.amount), C.gold, 30 + Math.random() * 15);
          this.kick = Math.max(this.kick, 2.4);
          break;
        case 'damage':
          spray(C.enemy, 13, 245);
          this.text(e, '-' + e.amount, C.enemy);
          this.damage = 0.62;
          this.kick = 6;
          break;
        case 'cover':
          spray(C.brass, 5, 145);
          break;
        case 'break':
          spray(C.cover, 23, 265, undefined, 'chip');
          spray(C.floor, 12, 85, undefined, 'smoke');
          this.ripple(e, C.brass, 62, 0.3);
          this.kick = 5;
          break;
        case 'blast':
          spray(C.gold, 30, 410);
          spray(C.enemy, 23, 320, undefined, 'chip');
          spray(C.floor, 28, 134, undefined, 'smoke');
          this.ripple(e, C.gold, T.grenadeRadius, 0.37);
          this.kick = 10;
          break;
        case 'down':
          spray(e.friendly ? C.enemy : C.player, 22, 255);
          this.ripple(e, e.friendly ? C.enemy : C.player, 65, 0.41);
          if (e.friendly) this.text(e, 'ELIMINATED', C.white, 52);
          this.kick = Math.max(this.kick, 5);
          break;
        case 'pickup': {
          const items = { med: ['HEALTH', C.med], armor: ['ARMOR', C.armor], scatter: ['SCATTERGUN', C.gold] };
          const [copy, color] = items[e.type];
          spray(color, 11, 150);
          this.text(e, copy, color);
          this.ripple(e, color, 48, 0.36);
          break;
        }
        case 'dash':
          spray(C.player, 12, 175, undefined, 'smoke');
          this.ripple(e, C.player, 49, 0.25);
          break;
      }
    }
  }

  tick(dt, running) {
    this.clock += dt;
    if (this.backdrop.complete && this.backdrop.naturalWidth) this.blend = Math.min(1, this.blend + dt * 2.1);
    if (!running) return;
    this.kick = Math.max(0, this.kick - dt * 27);
    this.damage = Math.max(0, this.damage - dt * 1.75);
    this.particles = this.particles.filter(p => {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - dt * 2;
      p.vy *= 1 - dt * 2;
      return p.life > 0;
    });
    this.rings = this.rings.filter(r => (r.life -= dt) > 0);
    this.labels = this.labels.filter(l => {
      l.life -= dt;
      l.y -= dt * 40;
      return l.life > 0;
    });
  }

  arena() {
    const c = this.ctx;
    const floor = c.createLinearGradient(0, 0, W, H);
    floor.addColorStop(0, C.ink);
    floor.addColorStop(0.48, C.floor);
    floor.addColorStop(1, '#121e25');
    c.fillStyle = floor;
    c.fillRect(-20, -20, W + 40, H + 40);
    c.fillStyle = C.concrete;
    c.fillRect(88, 84, 1104, 552);
    c.fillStyle = floor;
    c.fillRect(110, 107, 1060, 506);
    c.strokeStyle = '#b6d8e326';
    c.lineWidth = 1;
    for (let x = 115; x <= 1180; x += 64) line(c, x, 107, x, 613);
    for (let y = 110; y <= 613; y += 63) line(c, 110, y, 1170, y);
    for (let x = 143; x < 1160; x += 160) {
      c.fillStyle = '#ffbd7350';
      c.fillRect(x, 78, 38, 4);
      c.fillRect(x, 638, 38, 4);
    }
    if (this.blend) {
      c.save();
      c.globalAlpha = this.blend;
      c.translate(W / 2, H / 2);
      const portrait = this.backdrop.naturalHeight > this.backdrop.naturalWidth;
      if (portrait) c.rotate(Math.PI / 2);
      const targetW = portrait ? H : W;
      const targetH = portrait ? W : H;
      const scale = Math.max(targetW / this.backdrop.naturalWidth, targetH / this.backdrop.naturalHeight);
      const width = this.backdrop.naturalWidth * scale;
      const height = this.backdrop.naturalHeight * scale;
      c.drawImage(this.backdrop, -width / 2, -height / 2, width, height);
      c.restore();
    }
    const shade = c.createRadialGradient(647, 345, 140, 647, 345, 690);
    shade.addColorStop(0, '#050c1014');
    shade.addColorStop(0.72, '#050c1048');
    shade.addColorStop(1, '#05090cbd');
    c.fillStyle = shade;
    c.fillRect(-20, -20, W + 40, H + 40);
    c.strokeStyle = '#e7f9f12d';
    c.lineWidth = 1;
    c.setLineDash([7, 10]);
    c.strokeRect(FIELD.left, FIELD.top, FIELD.right - FIELD.left, FIELD.bottom - FIELD.top);
    c.setLineDash([]);
    c.strokeStyle = '#eef7fb38';
    c.lineWidth = 3;
    for (const [x, y, sx, sy] of [[116, 112, 1, 1], [1164, 112, -1, 1], [116, 608, 1, -1], [1164, 608, -1, -1]]) {
      line(c, x, y, x + 21 * sx, y);
      line(c, x, y, x, y + 21 * sy);
    }
  }

  cover(box) {
    const c = this.ctx;
    const { w, h, hp, maxHp } = box;
    c.save();
    c.translate(box.x - w / 2, box.y - h / 2);
    if (hp <= 0) {
      c.fillStyle = '#0d171b63';
      c.fillRect(0, 4, w, h);
      for (let i = 0; i < 13; i++) {
        const x = (i * 29 + 9) % w, y = (i * 19 + 4) % h;
        c.fillStyle = i % 2 ? '#697474' : '#2e3a3b';
        c.fillRect(x, y, 7 + i % 5, 4);
      }
      c.restore();
      return;
    }
    c.fillStyle = '#08101480';
    c.fillRect(6, 12, w + 4, h + 7);
    c.fillStyle = '#121f23';
    c.fillRect(-3, -3, w + 6, h + 9);
    const metal = c.createLinearGradient(0, 0, w * 0.2, h);
    metal.addColorStop(0, '#849396');
    metal.addColorStop(0.12, '#54666c');
    metal.addColorStop(0.85, '#33464b');
    metal.addColorStop(1, '#19282e');
    c.fillStyle = metal;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = '#d6e0de79';
    c.lineWidth = 1.5;
    line(c, 3, 4, w - 4, 4);
    c.strokeStyle = '#111e21';
    c.strokeRect(6, 8, w - 12, h - 19);
    c.fillStyle = '#d59b5b';
    c.fillRect(0, h - 8, w, 5);
    c.strokeStyle = '#172429';
    c.lineWidth = 3;
    for (let x = 4; x < w; x += 13) line(c, x - 3, h - 3, x + 2, h - 8);
    for (const x of [10, w - 10]) {
      solid(c, '#172429', x, 12, 3);
      solid(c, '#172429', x, h - 14, 3);
    }
    if (hp < maxHp) {
      c.strokeStyle = '#172429';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(w * 0.33, 10);
      c.lineTo(w * 0.43, h * 0.38);
      c.lineTo(w * 0.37, h * 0.55);
      c.lineTo(w * 0.67, h - 11);
      c.stroke();
      c.fillStyle = '#141d20';
      c.fillRect(0, -10, w, 3);
      c.fillStyle = C.gold;
      c.fillRect(0, -10, w * hp / maxHp, 3);
    }
    c.restore();
  }

  actor(actor, friendly, animation = 0) {
    const c = this.ctx;
    const team = friendly ? C.player : actor.color;
    const stride = Math.sin(actor.stride + animation) * 4;
    c.save();
    c.translate(actor.x, actor.y);
    c.scale(friendly ? 1 : actor.role === 'ace' ? 1.17 : 1, friendly ? 1 : actor.role === 'ace' ? 1.17 : 1);
    if (actor.hp <= 0) {
      c.rotate(actor.angle + 0.9);
      c.fillStyle = '#11181aa8';
      c.beginPath();
      c.ellipse(0, 0, 20, 11, 0, 0, TAU);
      c.fill();
      c.restore();
      return;
    }
    c.fillStyle = '#080d10a8';
    c.beginPath();
    c.ellipse(4, 7, 23, 16, 0.2, 0, TAU);
    c.fill();
    c.strokeStyle = team;
    c.globalAlpha = 0.55;
    c.lineWidth = 2;
    ring(c, 0, 0, 25, 0.16, 2.87);
    c.globalAlpha = 1;
    c.rotate(actor.angle);
    if (actor.dash > 0) {
      c.strokeStyle = '#78fce797';
      c.lineWidth = 3;
      for (let i = -1; i <= 1; i++) line(c, -19, i * 12, -61 + Math.abs(i) * 9, i * 12);
    }
    c.fillStyle = '#0b171b';
    c.fillRect(-19 - stride, -9, 20, 7);
    c.fillRect(-19 + stride, 4, 20, 7);
    c.fillStyle = friendly ? '#206667' : '#653d39';
    c.beginPath();
    c.roundRect(-15, -15, 25, 30, 8);
    c.fill();
    c.fillStyle = team;
    c.fillRect(-7, -15, 11, 4);
    c.fillRect(-7, 11, 11, 4);
    const heavy = actor.gear === 'scatter' || actor.gear === 'lob';
    const barrel = actor.gear === 'rail' ? 31 : heavy ? 28 : 25;
    c.fillStyle = '#101b20';
    c.fillRect(7, -5, barrel - 5, heavy ? 10 : 8);
    c.fillStyle = '#bacdce';
    c.fillRect(16, -4, barrel - 11, 2);
    c.fillStyle = team;
    c.fillRect(barrel - 3, -4, 5, heavy ? 8 : 6);
    solid(c, '#0c191d', -1, 0, 11);
    solid(c, actor.hurt > 0.1 ? C.white : friendly ? '#7abdc2' : '#a88e86', 0, -1, 8);
    c.fillStyle = '#152a31';
    c.fillRect(4, -6, 4, 11);
    c.fillStyle = team;
    c.fillRect(7, -4, 2, 8);
    if (actor.flash > 0) {
      c.globalAlpha = actor.flash / 0.085;
      c.fillStyle = C.gold;
      c.beginPath();
      c.moveTo(barrel, 0);
      c.lineTo(barrel + 12, -9);
      c.lineTo(barrel + 10, -3);
      c.lineTo(barrel + 38, 0);
      c.lineTo(barrel + 11, 4);
      c.lineTo(barrel + 15, 9);
      c.closePath();
      c.fill();
      solid(c, C.white, barrel + 5, 0, 4);
    }
    c.restore();
    if (!friendly && actor.hp < actor.maxHp) {
      c.fillStyle = '#101a1e';
      c.fillRect(actor.x - 18, actor.y - 35, 36, 4);
      c.fillStyle = team;
      c.fillRect(actor.x - 18, actor.y - 35, 36 * actor.hp / actor.maxHp, 4);
    }
    if (actor.windup > 0) {
      c.strokeStyle = team;
      c.globalAlpha = 0.65;
      c.lineWidth = 2;
      ring(c, actor.x, actor.y, 32, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - actor.windup / 0.47));
      c.setLineDash([7, 10]);
      if (actor.gear === 'rail') line(c, actor.x, actor.y, actor.x + Math.cos(actor.angle) * 850, actor.y + Math.sin(actor.angle) * 850);
      c.setLineDash([]);
      c.globalAlpha = 1;
    }
  }

  target(point, color) {
    const c = this.ctx;
    c.save();
    c.translate(point.x, point.y);
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.globalAlpha = 0.64;
    const extent = 29 + Math.sin(this.clock * 5) * 2;
    for (let i = 0; i < 4; i++) {
      c.rotate(Math.PI / 2);
      c.beginPath();
      c.moveTo(-extent, -extent + 10);
      c.lineTo(-extent, -extent);
      c.lineTo(-extent + 10, -extent);
      c.stroke();
    }
    c.restore();
  }

  pickup(drop) {
    const c = this.ctx;
    const color = { med: C.med, armor: C.armor, scatter: C.gold }[drop.kind];
    const pulse = Math.sin(this.clock * 4 + drop.x) * 2;
    c.save();
    c.translate(drop.x, drop.y);
    c.strokeStyle = color;
    c.globalAlpha = 0.43;
    ring(c, 0, 0, 20 + pulse);
    c.globalAlpha = 1;
    c.translate(0, -4 + pulse);
    c.rotate(Math.PI / 4);
    c.fillStyle = '#162a2d';
    c.fillRect(-10, -10, 20, 20);
    c.strokeRect(-10, -10, 20, 20);
    c.rotate(-Math.PI / 4);
    c.fillStyle = color;
    if (drop.kind === 'med') {
      c.fillRect(-7, -2, 14, 4);
      c.fillRect(-2, -7, 4, 14);
    } else if (drop.kind === 'armor') {
      c.beginPath();
      c.moveTo(-6, -5);
      c.lineTo(6, -5);
      c.lineTo(6, 2);
      c.lineTo(0, 8);
      c.lineTo(-6, 2);
      c.closePath();
      c.fill();
    } else {
      c.fillRect(-7, -2, 14, 4);
      c.fillRect(-5, 1, 4, 5);
    }
    c.restore();
  }

  grenade(grenade) {
    const c = this.ctx;
    const progress = clamp(grenade.age / grenade.fuse, 1);
    const color = grenade.friendly ? C.gold : C.enemy;
    c.strokeStyle = color;
    c.lineWidth = 1.5;
    c.globalAlpha = 0.38 + progress * 0.5;
    c.setLineDash([6, 9]);
    ring(c, grenade.x, grenade.y, T.grenadeRadius);
    c.setLineDash([]);
    ring(c, grenade.x, grenade.y, 19, -Math.PI / 2, -Math.PI / 2 + progress * TAU);
    c.globalAlpha = 1;
    const x = lerp(grenade.fromX, grenade.x, progress);
    const ground = lerp(grenade.fromY, grenade.y, progress);
    const y = ground - Math.sin(progress * Math.PI) * 85;
    solid(c, '#0a141a8e', x, ground, 7);
    solid(c, color, x, y, 6);
    solid(c, C.white, x + 1, y - 1, 2);
  }

  effects() {
    const c = this.ctx;
    for (const item of this.rings) {
      const age = 1 - item.life / item.max;
      c.globalAlpha = (1 - age) * 0.86;
      c.strokeStyle = item.color;
      c.lineWidth = 4 * (1 - age) + 1;
      ring(c, item.x, item.y, item.size * (0.12 + Math.sqrt(age) * 0.88));
    }
    for (const p of this.particles) {
      const alpha = p.life / p.max;
      c.globalAlpha = p.kind === 'smoke' ? alpha * 0.26 : alpha;
      if (p.kind === 'spark') {
        c.strokeStyle = p.color;
        c.lineWidth = 2.4 * alpha;
        line(c, p.x, p.y, p.x - p.vx * 0.038, p.y - p.vy * 0.038);
      } else if (p.kind === 'smoke') {
        solid(c, p.color, p.x, p.y, p.size * (2 - alpha));
      } else {
        c.save();
        c.translate(p.x, p.y);
        c.rotate(p.x * 0.18);
        c.fillStyle = p.color;
        c.fillRect(0, 0, p.size + 2, p.kind === 'case' ? 2.2 : p.size * 0.65);
        c.restore();
      }
    }
    c.textAlign = 'center';
    c.font = '800 16px system-ui';
    for (const l of this.labels) {
      c.globalAlpha = Math.min(1, l.life * 4);
      c.lineWidth = 5;
      c.strokeStyle = '#162027';
      c.strokeText(l.copy, l.x, l.y);
      c.fillStyle = l.color;
      c.fillText(l.copy, l.x, l.y);
    }
    c.globalAlpha = 1;
  }

  attract(game) {
    const c = this.ctx;
    const t = this.reduced ? 0 : this.clock;
    const a = { ...game.player, x: 755 + Math.sin(t * 0.83) * 25, y: 457 + Math.cos(t * 1.1) * 24 };
    const b = { ...game.enemies[0], x: 1020 + Math.cos(t * 0.72) * 24, y: 246 + Math.sin(t * 0.90) * 26 };
    a.angle = Math.atan2(b.y - a.y, b.x - a.x);
    b.angle = a.angle + Math.PI;
    const beat = (t * 1.1) % 1;
    if (!this.reduced && beat < 0.56) {
      const progress = 0.13 + beat * 1.2;
      const x = lerp(a.x, b.x, progress), y = lerp(a.y, b.y, progress);
      c.strokeStyle = C.gold;
      c.lineWidth = 2;
      line(c, x, y, x - 48, y + 34);
      a.flash = beat < 0.07 ? 0.073 : 0;
    }
    this.target(b, b.color);
    this.actor(a, true, t * 3);
    this.actor(b, false, t * 3);
  }

  draw(game, stick) {
    const c = this.ctx;
    c.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    c.save();
    if (this.kick > 0 && game.phase === 'playing' && !this.reduced) {
      c.translate(Math.sin(this.clock * 178) * this.kick, Math.cos(this.clock * 141) * this.kick * 0.72);
    }
    this.arena();
    if (game.phase === 'title') {
      for (const box of game.cover) this.cover(box);
      this.attract(game);
    } else {
      for (const drop of game.drops) this.pickup(drop);
      for (const actor of [game.player, ...game.enemies]) this.actor(actor, actor === game.player);
      for (const box of game.cover) this.cover(box);
      for (const grenade of game.grenades) this.grenade(grenade);
      for (const bullet of game.bullets) {
        c.strokeStyle = bullet.friendly ? C.gold : C.enemy;
        c.lineWidth = bullet.friendly ? 2.4 : 3;
        line(c, bullet.x, bullet.y, bullet.x - bullet.vx * 0.025, bullet.y - bullet.vy * 0.025);
        solid(c, C.white, bullet.x, bullet.y, 1.5);
      }
      const target = game.player.hp > 0 && game.target();
      if (target && (target.hp === undefined || target.hp > 0)) this.target(target, game.mode === 'lock' ? C.gold : C.player);
      this.effects();
      if (stick && game.phase === 'playing') {
        c.strokeStyle = '#a9f9ed78';
        c.lineWidth = 2.5;
        ring(c, stick.x, stick.y, 54);
        solid(c, '#7af6de88', stick.x + stick.dx * 54, stick.y + stick.dy * 54, 15);
      }
    }
    c.restore();
    if (this.damage > 0) {
      const danger = c.createRadialGradient(W / 2, H / 2, 260, W / 2, H / 2, 700);
      danger.addColorStop(0, '#ff533300');
      danger.addColorStop(1, '#ff533384');
      c.globalAlpha = this.damage;
      c.fillStyle = danger;
      c.fillRect(0, 0, W, H);
      c.globalAlpha = 1;
    }
  }
}
