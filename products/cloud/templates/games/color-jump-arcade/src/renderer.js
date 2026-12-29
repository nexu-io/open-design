import { FIELD_WIDTH, GOLD, PALETTE, PHYSICS, TAU } from './config.js';
import { railMatches, wheelAngle } from './game.js';

const CX = FIELD_WIDTH / 2;
const rand = (min, max) => min + Math.random() * (max - min);

function line(ctx, x, y, ex, ey) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(ex, ey);
  ctx.stroke();
}

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function burstShape(ctx, x, y, radius, inner, points, angle) {
  ctx.beginPath();
  for (let point = 0; point < points * 2; point += 1) {
    const length = point % 2 ? inner : radius;
    const a = angle + point * Math.PI / points;
    ctx.lineTo(x + Math.cos(a) * length, y + Math.sin(a) * length);
  }
  ctx.closePath();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.dust = Array.from({ length: 45 }, () => ({
      x: rand(8, FIELD_WIDTH - 8), y: Math.random(), size: rand(.5, 2), drift: rand(4, 19),
    }));
    this.clock = 0;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(clientWidth * ratio);
    this.canvas.height = Math.round(clientHeight * ratio);
    this.scale = this.canvas.width / FIELD_WIDTH;
    this.height = this.canvas.height / this.scale;
  }

  worldY(game, z) {
    return this.height * .735 + game.camera - z;
  }

  effect(event) {
    const { type, z, value, color, combo } = event;
    const palette = PALETTE[color];
    const recipes = {
      hop: [8, 78, palette.face], land: [7, 50, palette.light],
      star: [22, 160, GOLD], clear: [14, 113, palette.face],
      switch: [20, 112, palette.face], shatter: [55, 260, palette.face], win: [58, 246, GOLD],
    };
    const [count, force, tint] = recipes[type];
    for (let i = 0; i < count; i += this.reducedMotion ? 3 : 1) {
      const angle = type === 'hop' ? rand(.3, Math.PI - .3) : rand(0, TAU);
      const speed = rand(.25, 1) * force;
      const life = rand(.24, type === 'shatter' || type === 'win' ? 1.3 : .62);
      this.particles.push({
        x: CX, z, vx: Math.cos(angle) * speed, vz: -Math.sin(angle) * speed,
        life, maxLife: life, size: rand(1.3, type === 'shatter' ? 6.5 : 3.9),
        rotation: angle, spin: rand(-8, 8), tint: i % 5 === 0 ? palette.light : tint,
      });
    }
    if (type === 'star') {
      this.popups.push({ z, life: 1.1, value: '+' + value, label: combo > 1 ? 'COMBO ×' + combo : 'STAR', tint });
    }
    if (!this.reducedMotion) this.shake = Math.max(this.shake, { star: 1.8, clear: 2.6, shatter: 11, win: 5 }[type] ?? 0);
  }

  backdrop(game) {
    const { ctx, height } = this;
    const base = ctx.createLinearGradient(0, 0, FIELD_WIDTH, height);
    base.addColorStop(0, '#241838');
    base.addColorStop(.45, '#302542');
    base.addColorStop(1, '#100e21');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, FIELD_WIDTH, height);
    if (this.background.complete && this.background.naturalWidth) {
      const { naturalWidth: iw, naturalHeight: ih } = this.background;
      const cover = Math.max(FIELD_WIDTH / iw, height / ih);
      const w = iw * cover;
      const h = ih * cover;
      ctx.globalAlpha = .22;
      ctx.drawImage(this.background, (FIELD_WIDTH - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }

    const glow = ctx.createRadialGradient(CX, height * .51, 10, CX, height * .51, height * .58);
    glow.addColorStop(0, '#a683ec27');
    glow.addColorStop(.46, '#5841a41a');
    glow.addColorStop(1, '#090817ad');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, FIELD_WIDTH, height);

    ctx.lineWidth = 1;
    ctx.strokeStyle = '#e0cdff20';
    for (const x of [19.5, FIELD_WIDTH - 19.5]) line(ctx, x, 61, x, height - 70);
    for (let y = 75.5; y < height - 64; y += 28) {
      const mark = Math.round((y - 75.5) / 28) % 4 === 0 ? 8 : 4;
      line(ctx, 20, y, 20 + mark, y);
      line(ctx, FIELD_WIDTH - 20, y, FIELD_WIDTH - 20 - mark, y);
    }

    for (const [index, mote] of this.dust.entries()) {
      const y = ((mote.y * height + game.camera * .26 - this.clock * mote.drift) % height + height) % height;
      ctx.fillStyle = ['#f3d9ff5e', '#b493ff68', '#8ce5ff65'][index % 3];
      circle(ctx, mote.x, y, mote.size);
      ctx.fill();
    }
  }

  wheel(wheel, y, angle, active, hero = false) {
    const { ctx } = this;
    const { radius, colors, width } = wheel;
    const rail = hero ? 21 : PHYSICS.railWidth;
    const gap = hero ? .016 : .009;
    ctx.save();
    ctx.translate(CX, y);
    ctx.globalAlpha = active ? 1 : .44;

    const bloom = ctx.createRadialGradient(0, 0, 4, 0, 0, radius + 63);
    bloom.addColorStop(0, '#cbb1ff08');
    bloom.addColorStop(.57, '#a985fd28');
    bloom.addColorStop(1, '#b582ff00');
    ctx.fillStyle = bloom;
    circle(ctx, 0, 0, radius + 63);
    ctx.fill();

    ctx.lineWidth = 1;
    ctx.strokeStyle = '#e3c8ff38';
    circle(ctx, 0, 0, radius + rail / 2 + 12);
    ctx.stroke();
    ctx.setLineDash([2, 5]);
    circle(ctx, 0, 0, radius - rail / 2 - 9);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let tick = 0; tick < 32; tick += 1) {
      const rotation = tick * TAU / 32;
      const x = Math.cos(rotation);
      const cy = Math.sin(rotation);
      const inner = radius + rail / 2 + 17;
      const outer = inner + (tick % 4 ? 3 : 8);
      line(ctx, x * inner, cy * inner, x * outer, cy * outer);
    }

    ctx.rotate(angle);
    for (const [index, color] of colors.entries()) {
      const palette = PALETTE[color];
      const from = index * width + gap;
      const to = (index + 1) * width - gap;
      const stroke = (size, tint, r = radius) => {
        ctx.lineWidth = size;
        ctx.strokeStyle = tint;
        ctx.beginPath();
        ctx.arc(0, 0, r, from, to);
        ctx.stroke();
      };
      const gloss = ctx.createRadialGradient(0, 0, radius - rail / 2, 0, 0, radius + rail / 2);
      gloss.addColorStop(0, palette.shade);
      gloss.addColorStop(.22, palette.face);
      gloss.addColorStop(.74, palette.face);
      gloss.addColorStop(.83, palette.light);
      gloss.addColorStop(1, palette.shade);

      ctx.shadowColor = '#080517';
      ctx.shadowBlur = 9;
      ctx.shadowOffsetY = 6;
      stroke(rail + 2, '#181229');
      ctx.shadowOffsetY = 0;
      ctx.shadowColor = palette.face;
      ctx.shadowBlur = active ? 14 : 2;
      stroke(rail - 1, gloss);
      ctx.shadowBlur = 0;
      stroke(1, '#fff9', radius + rail * .26);
    }
    ctx.restore();
  }

  star(x, y, size, angle = 0) {
    const { ctx } = this;
    ctx.save();
    ctx.shadowBlur = 23;
    ctx.shadowColor = '#ffba71';
    const gloss = ctx.createLinearGradient(x, y - size, x, y + size);
    gloss.addColorStop(0, '#fffada');
    gloss.addColorStop(.52, GOLD);
    gloss.addColorStop(1, '#e98d4d');
    ctx.fillStyle = gloss;
    burstShape(ctx, x, y, size, size * .34, 4, angle);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#fff0cfbf';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  ball(x, y, color, size) {
    const { ctx } = this;
    const palette = PALETTE[color];
    const sheen = ctx.createRadialGradient(x - size * .29, y - size * .4, 0, x, y, size);
    sheen.addColorStop(0, '#ffffff');
    sheen.addColorStop(.24, palette.light);
    sheen.addColorStop(.59, palette.face);
    sheen.addColorStop(1, palette.shade);
    ctx.save();
    ctx.shadowBlur = 22;
    ctx.shadowColor = palette.face;
    ctx.fillStyle = sheen;
    circle(ctx, x, y, size);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = palette.light;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  pad(y, color) {
    const { ctx } = this;
    const palette = PALETTE[color];
    ctx.save();
    ctx.shadowColor = palette.face;
    ctx.shadowBlur = 13;
    ctx.fillStyle = '#251932';
    ctx.beginPath();
    ctx.roundRect(CX - 37, y + 9, 74, 9, 4);
    ctx.fill();
    ctx.strokeStyle = palette.face;
    line(ctx, CX - 25, y + 9.5, CX + 25, y + 9.5);
    ctx.restore();
  }

  title() {
    const { ctx, height } = this;
    const y = height * .515;
    const radius = Math.min(105, height * .142);
    const phase = this.reducedMotion ? 0 : this.clock;
    const colors = [0, 1, 2, 3, 0, 1, 2, 3];
    const angle = Math.PI / 2 - Math.PI / 8 + phase * .3;

    ctx.save();
    ctx.strokeStyle = '#c8aaff49';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 6]);
    line(ctx, CX, y - radius - 37, CX, y + radius + 56);
    line(ctx, CX - radius - 45, y, CX + radius + 45, y);
    ctx.setLineDash([]);
    ctx.translate(CX, y);
    ctx.rotate(-.44);
    ctx.beginPath();
    ctx.ellipse(0, 0, radius + 53, radius * .58, 0, 0, TAU);
    ctx.stroke();
    ctx.restore();

    this.wheel({ radius, colors, width: TAU / colors.length }, y, angle, true, true);
    this.star(CX, y, 18 + Math.sin(phase * 2.1) * 2, phase * .23);
    const ballY = y + radius + 36 + Math.sin(phase * 2.8) * 6;
    ctx.strokeStyle = '#dfff987e';
    ctx.lineWidth = 1.5;
    line(ctx, CX, ballY + 10, CX, ballY + 32);
    this.ball(CX, ballY, 0, 10);
    for (let index = 0; index < 3; index += 1) {
      const a = phase * (.36 + index * .18) + index * 2.3;
      const x = CX + Math.cos(a) * (radius + 43);
      const py = y + Math.sin(a) * (radius + 22);
      this.star(x, py, 3 + index * .6);
    }
  }

  course(game) {
    const { ctx } = this;
    ctx.save();
    ctx.setLineDash([3, 7]);
    ctx.strokeStyle = '#e7daff43';
    ctx.lineWidth = 1;
    line(ctx, CX + .5, 95, CX + .5, this.height - 56);
    ctx.restore();

    for (const [index, wheel] of game.wheels.entries()) {
      const y = this.worldY(game, wheel.z);
      if (y < -wheel.radius - 50 || y > this.height + wheel.radius + 50) continue;
      const active = index === game.active;
      this.wheel(wheel, y, wheelAngle(wheel, game.time), active);
      if (!wheel.star) this.star(CX, y, active ? 13 : 8, game.time * .36);
      this.pad(this.worldY(game, wheel.pad), wheel.color);
      if (index === game.wheels.length - 1) this.pad(this.worldY(game, wheel.finish), wheel.color);
      if (active) {
        const gateY = y + wheel.radius;
        const aligned = railMatches(wheel, wheel.z - wheel.radius, wheel.color, game.time);
        ctx.strokeStyle = aligned ? PALETTE[wheel.color].light : '#e0cdff54';
        ctx.lineWidth = 1.5;
        line(ctx, CX - 24, gateY, CX - 15, gateY);
        line(ctx, CX + 15, gateY, CX + 24, gateY);
        ctx.fillStyle = PALETTE[wheel.color].light;
        ctx.font = '700 9px system-ui';
        ctx.textAlign = 'right';
        ctx.fillText(String(index + 1).padStart(2, '0'), CX - wheel.radius - 29, y + 3);
      }
    }
    const { player } = game;
    if (game.phase !== 'gameover') {
      const y = this.worldY(game, player.z);
      if (!player.grounded && player.velocity > 20) {
        const gradient = ctx.createLinearGradient(CX, y, CX, y + 35);
        gradient.addColorStop(0, PALETTE[player.color].face);
        gradient.addColorStop(1, '#0000');
        ctx.lineWidth = 3;
        ctx.strokeStyle = gradient;
        line(ctx, CX, y + 3, CX, y + 35);
      }
      this.ball(CX, y, player.color, PHYSICS.ballRadius);
    }
  }

  sparks(game, dt) {
    const { ctx } = this;
    this.particles = this.particles.filter(particle => particle.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.vz -= 105 * dt;
      p.rotation += p.spin * dt;
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.tint;
      ctx.translate(p.x, this.worldY(game, p.z));
      ctx.rotate(p.rotation);
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * .65);
      ctx.restore();
    }
    this.popups = this.popups.filter(popup => popup.life > 0);
    for (const popup of this.popups) {
      popup.life -= dt;
      const y = this.worldY(game, popup.z) - (1.1 - popup.life) * 58;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, popup.life * 3));
      ctx.fillStyle = popup.tint;
      ctx.shadowBlur = 9;
      ctx.shadowColor = '#211425';
      ctx.textAlign = 'left';
      ctx.font = '900 21px system-ui';
      ctx.fillText(popup.value, CX + 18, y);
      ctx.font = '800 8px system-ui';
      ctx.fillText(popup.label, CX + 20, y + 12);
      ctx.restore();
    }
  }

  draw(game, dt) {
    if (!this.scale) return;
    const { ctx } = this;
    this.clock += this.reducedMotion ? 0 : dt;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    this.backdrop(game);
    ctx.save();
    if (this.shake > .1) {
      ctx.translate(rand(-this.shake, this.shake), rand(-this.shake, this.shake) * .65);
      this.shake = Math.max(0, this.shake - dt * 31);
    }
    if (game.phase === 'title') this.title();
    else {
      this.course(game);
      this.sparks(game, game.phase === 'paused' ? 0 : dt);
    }
    ctx.restore();
  }
}
