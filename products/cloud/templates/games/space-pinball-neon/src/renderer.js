import { WIDTH, HEIGHT, BALL_RADIUS, SPAWN, PALETTES, RAILS, SLINGS, FLIP_LENGTH, RAMPS } from './config.js';

const TAU = Math.PI * 2;
const FONT = 'system-ui, sans-serif';
const stars = Array.from({ length: 66 }, (_, i) => ({
  x: (i * 149.77 + 19) % WIDTH,
  y: (i * 83.63 + 47) % 553 + 48,
  radius: i % 9 === 0 ? 1.2 : .55,
  phase: i * 1.43,
}));

function dot(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function line(ctx, points, color, width) {
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function label(ctx, text, x, y, size, color, weight = 750) {
  ctx.font = weight + ' ' + size + 'px ' + FONT;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.fillText(text, x, y);
}

function orb(ctx, x, y, radius, tint) {
  const glossy = ctx.createRadialGradient(x - radius * .33, y - radius * .43, 0, x, y, radius);
  glossy.addColorStop(0, '#fff');
  glossy.addColorStop(.22, '#e9fffe');
  glossy.addColorStop(.48, tint);
  glossy.addColorStop(.83, '#5967c4');
  glossy.addColorStop(1, '#1a1649');
  dot(ctx, x, y, radius, glossy);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.layer = document.createElement('canvas');
    this.layerCtx = this.layer.getContext('2d', { alpha: false });
    this.bg = new Image();
    this.bg.onload = () => { this.baked = null; };
    this.bg.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.clear();
  }

  clear() {
    this.sparkles = [];
    this.popups = [];
    this.trail = [];
    this.shake = 0;
    this.lastBall = null;
  }

  event(kind, event, game) {
    if (kind === 'flip') return;
    const palette = PALETTES[game.stage.palette];
    const color = kind === 'bumper' ? palette.hot : kind === 'drain' ? '#ff719c' : palette.primary;
    const count = { rail: 3, shot: 7, launch: 12, sling: 13, bumper: 23, ramp: 28, drain: 18, win: 48 }[kind] ?? 0;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 25 + Math.random() * (kind === 'win' ? 220 : 130);
      const life = .22 + Math.random() * .55;
      this.sparkles.push({ x: event.x, y: event.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life, color, radius: 1 + Math.random() * 2 });
    }
    if (event.points) {
      const caption = kind === 'bumper' && event.combo > 1 ? 'COMBO ' + event.combo : event.label;
      this.popups.push({ x: Math.min(281, Math.max(65, event.x)), y: event.y - 20, caption, points: event.points, color, life: .85 });
    }
    if (!this.reduced.matches) this.shake = Math.max(this.shake, { bumper: 2.7, ramp: 4, drain: 3, win: 5 }[kind] ?? 0);
  }

  resize() {
    const ratio = Math.min(2, devicePixelRatio || 1);
    const width = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
    if (this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.width = this.layer.width = width;
    this.canvas.height = this.layer.height = height;
    this.baked = null;
  }

  bake(stage, palette) {
    const ctx = this.layerCtx;
    ctx.setTransform(this.layer.width / WIDTH, 0, 0, this.layer.height / HEIGHT, 0, 0);
    ctx.lineJoin = ctx.lineCap = 'round';
    const backing = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    backing.addColorStop(0, '#0b0821');
    backing.addColorStop(.53, palette.void);
    backing.addColorStop(1, '#070719');
    ctx.fillStyle = backing;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.bg.naturalWidth) {
      const scale = Math.max(WIDTH / this.bg.naturalWidth, HEIGHT / this.bg.naturalHeight);
      const w = this.bg.naturalWidth * scale, h = this.bg.naturalHeight * scale;
      ctx.globalAlpha = .67;
      ctx.drawImage(this.bg, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const well = ctx.createRadialGradient(170, 318, 12, 170, 318, 280);
    well.addColorStop(0, palette.secondary + '45');
    well.addColorStop(.43, palette.void + '80');
    well.addColorStop(1, '#080717af');
    ctx.fillStyle = well;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    this.drawOrbit(ctx, palette);
    this.drawRails(ctx, palette);
    this.drawRamps(ctx, stage, palette);
    const drain = ctx.createLinearGradient(0, 553, 0, 607);
    drain.addColorStop(0, '#06071600');
    drain.addColorStop(1, '#060716');
    ctx.fillStyle = drain;
    ctx.fillRect(93, 551, 155, 56);
    for (const x of [147, 170, 193]) line(ctx, [x - 5, 568, x, 572, x + 5, 568], '#b394e377', 1.5);
    label(ctx, 'D R A I N', 170, 587, 7, '#9d8db7', 750);
    line(ctx, [62, 610, 298, 610], '#8374ce3b', 1);
    this.baked = stage;
  }

  drawOrbit(ctx, palette) {
    ctx.save();
    ctx.translate(170, 378);
    const ground = ctx.createRadialGradient(-16, -28, 7, 0, 0, 56);
    ground.addColorStop(0, palette.secondary + '68');
    ground.addColorStop(.62, '#31215a');
    ground.addColorStop(1, '#10102d');
    dot(ctx, 0, 0, 55, ground);
    ctx.strokeStyle = palette.secondary + '54';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.rotate(-.34);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(0, 0, 75 + i * 5, 17 + i * 4, 0, 0, Math.PI);
      ctx.strokeStyle = palette.primary + ['70', '45', '25'][i];
      ctx.stroke();
    }
    ctx.restore();
    label(ctx, 'O R B I T   C O R E', 170, 398, 8, '#ccc4f9ae');
    line(ctx, [161, 365, 170, 356, 179, 365, 170, 374, 161, 365], palette.primary + '9e', 1.2);
    dot(ctx, 170, 365, 2.4, palette.primary);
    for (const x of [111, 143, 175, 207, 239]) {
      line(ctx, [x - 5, 127, x + 5, 127], palette.secondary + '92', 2);
    }
  }

  drawRails(ctx, palette) {
    ctx.fillStyle = '#0c0e29';
    ctx.beginPath();
    ctx.moveTo(311, 187);
    ctx.lineTo(332, 164);
    ctx.lineTo(343, 203);
    ctx.lineTo(343, 594);
    ctx.lineTo(308, 594);
    ctx.closePath();
    ctx.fill();
    ctx.shadowColor = palette.secondary;
    ctx.shadowBlur = 9;
    for (const rail of RAILS) line(ctx, rail, '#231b44', 8);
    ctx.shadowBlur = 0;
    for (const rail of RAILS) {
      line(ctx, rail, '#5c4b87', 3.8);
      line(ctx, rail, '#bbb0ffbf', 1.15);
      dot(ctx, rail[0], rail[1], 1.45, palette.primary);
    }
    line(ctx, [325, 188, 324, 486], palette.secondary + '65', 1);
    for (let y = 235; y <= 475; y += 34) line(ctx, [320, y + 4, 325, y, 330, y + 4], palette.primary + '7b', 1.4);
  }

  drawRamps(ctx, stage, palette) {
    RAMPS.forEach(({ x, low, high, left }) => {
      const railX = left ? 40 : 299, edge = x + (left ? 1 : -1) * stage.ramp * .40;
      ctx.fillStyle = palette.primary + '15';
      ctx.fillRect(Math.min(railX, edge), high - 13, Math.abs(edge - railX), low - high + 30);
      line(ctx, [edge - (left ? 8 : -8), low + 16, edge, low, edge, high + 3, edge - (left ? 10 : -10), high - 13], palette.primary + '84', 1.8);
      for (let y = high + 13; y < low + 5; y += 15) line(ctx, [x - 4, y + 3, x, y, x + 4, y + 3], palette.primary + 'aa', 1.5);
      label(ctx, '×', x, high - 11, 14, palette.primary);
    });
  }

  bumper(ctx, b, palette, time) {
    const color = [palette.primary, palette.secondary, palette.hot][b.tone];
    const flash = Math.max(0, (b.flash - .13) / .33);
    const r = b.radius;
    const halo = ctx.createRadialGradient(b.x, b.y, r * .64, b.x, b.y, r + 16 + flash * 10);
    halo.addColorStop(0, color + '65');
    halo.addColorStop(1, color + '00');
    dot(ctx, b.x, b.y, r + 16 + flash * 10, halo);
    dot(ctx, b.x, b.y + 4, r + 1, '#090717');
    dot(ctx, b.x, b.y, r, '#241c4b');
    ctx.strokeStyle = flash > .45 ? '#fff' : color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(b.x, b.y, r - 4.5, time * .45 + b.tone * 2, time * .45 + b.tone * 2 + Math.PI * 1.63);
    ctx.strokeStyle = color + 'b0';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    const sheen = ctx.createLinearGradient(0, b.y - r, 0, b.y + r);
    sheen.addColorStop(0, color + 'cd');
    sheen.addColorStop(.45, palette.void);
    sheen.addColorStop(1, '#11102e');
    dot(ctx, b.x, b.y, r * .66, sheen);
    ctx.beginPath();
    ctx.arc(b.x, b.y, r * .71, 3.48, 5.1);
    ctx.strokeStyle = '#f5ffffc6';
    ctx.lineWidth = 1.35;
    ctx.stroke();
    const size = r * .31;
    line(ctx, [b.x - size, b.y, b.x, b.y - size, b.x + size, b.y, b.x, b.y + size, b.x - size, b.y], color, 1.25);
    dot(ctx, b.x, b.y, 2.3 + flash * 1.5, flash > .2 ? '#fff' : color);
  }

  drawSlings(ctx, game, palette) {
    SLINGS.forEach(([ax, ay, bx, by, cx, cy], i) => {
      const hot = game.slingTime[i] > 0;
      const color = i ? palette.secondary : palette.hot;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(cx, cy);
      ctx.closePath();
      const face = ctx.createLinearGradient(ax, ay, bx, by);
      face.addColorStop(0, color + '77');
      face.addColorStop(1, '#291d4e');
      ctx.fillStyle = hot ? color : face;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();
      line(ctx, [ax, ay + 13, (ax + bx) / 2, by - 8, (ax + cx) / 2, cy - 5], '#f8d6ff99', 1.2);
      for (const [x, y] of [[ax, ay], [bx, by], [cx, cy]]) dot(ctx, x, y, 2, '#fcf7ff');
    });
  }

  drawArm(ctx, arm, palette, index, demoAngle) {
    const color = index ? palette.hot : palette.primary;
    ctx.save();
    ctx.translate(arm.x, arm.y);
    ctx.rotate(demoAngle ?? arm.angle);
    ctx.shadowColor = '#080411';
    ctx.shadowBlur = 9;
    line(ctx, [0, 3, FLIP_LENGTH, 3], '#0c0824', 15);
    const metal = ctx.createLinearGradient(0, -8, 0, 8);
    metal.addColorStop(0, '#edfffb');
    metal.addColorStop(.29, color);
    metal.addColorStop(.58, '#453781');
    metal.addColorStop(1, color);
    ctx.shadowColor = color;
    ctx.shadowBlur = 9;
    line(ctx, [0, 0, FLIP_LENGTH, 0], metal, 14);
    ctx.shadowBlur = 0;
    line(ctx, [8, -2.4, FLIP_LENGTH - 1, -2.4], '#ffffffbd', 1.1);
    dot(ctx, 0, 0, 9.5, '#221941');
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = color;
    ctx.stroke();
    dot(ctx, 0, 0, 3.5, color);
    ctx.restore();
  }

  plunger(ctx, game, palette, time) {
    const charge = game.charge;
    const x = SPAWN.x, y = SPAWN.y + charge * 27;
    line(ctx, [x, y + 8, x, 584], '#49406d', 5);
    for (let i = 0; i < 6; i++) {
      const coil = y + 13 + i * (585 - y - 13) / 6;
      line(ctx, [x - 7, coil + 2, x + 7, coil], charge > i / 6 ? palette.primary : '#8e77bb', 2);
    }
    line(ctx, [x - 10, 586, x + 10, 586], '#a48aca', 4);
    if (game.mode !== 'playing' || game.ball.mode !== 'waiting') return;
    const glow = .70 + .23 * Math.sin(time * 4);
    ctx.globalAlpha = glow;
    label(ctx, charge > .02 ? 'RELEASE TO FIRE' : 'PULL DOWN TO LAUNCH', 248, 582, 8.2, palette.primary);
    line(ctx, [278, 567, 291, 567, 302, 554], palette.primary + 'b5', 1);
    ctx.globalAlpha = 1;
  }

  drawEffects(ctx, dt) {
    this.sparkles = this.sparkles.filter(particle => {
      particle.life -= dt;
      if (particle.life <= 0) return false;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 105 * dt;
      ctx.globalAlpha = particle.life / particle.max;
      line(ctx, [particle.x, particle.y, particle.x - particle.vx * .024, particle.y - particle.vy * .024], particle.color, particle.radius);
      return true;
    });
    this.popups = this.popups.filter(p => {
      p.life -= dt;
      if (p.life <= 0) return false;
      p.y -= dt * 43;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.shadowColor = '#060412';
      ctx.shadowBlur = 6;
      label(ctx, '+' + p.points, p.x, p.y, 19, '#fff', 900);
      label(ctx, p.caption, p.x, p.y + 12, 8, p.color, 850);
      ctx.shadowBlur = 0;
      return true;
    });
    ctx.globalAlpha = 1;
  }

  draw(game, dt, time) {
    this.resize();
    const ctx = this.ctx;
    const palette = PALETTES[game.stage.palette];
    if (this.baked !== game.stage) this.bake(game.stage, palette);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.layer, 0, 0);
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    ctx.lineCap = ctx.lineJoin = 'round';
    this.shake *= Math.exp(-dt * 17);
    ctx.save();
    if (this.shake > .12) ctx.translate(Math.sin(time * 153) * this.shake, Math.cos(time * 106) * this.shake * .55);
    for (const star of stars) {
      ctx.globalAlpha = .16 + (1 + Math.sin(time * 1.8 + star.phase)) * .23;
      dot(ctx, star.x, star.y, star.radius, star.radius > 1 ? palette.primary : '#dad5ff');
    }
    ctx.globalAlpha = 1;
    for (const bumper of game.bumpers) this.bumper(ctx, bumper, palette, time);
    if (game.boostTime > 0) {
      ctx.globalAlpha = .45 + Math.sin(time * 9) * .22;
      for (const ramp of RAMPS) line(ctx, [ramp.x, ramp.low, ramp.x, ramp.high], palette.primary, 2.5);
      ctx.globalAlpha = 1;
    }
    this.drawSlings(ctx, game, palette);
    game.flippers.forEach((arm, i) => {
      const preview = game.mode === 'title' && !this.reduced.matches;
      const demoAngle = preview ? arm.rest + (arm.active - arm.rest) * Math.pow(Math.max(0, Math.sin(time * 2.3 + i * 2.1)), 14) * .6 : undefined;
      this.drawArm(ctx, arm, palette, i, demoAngle);
    });
    this.plunger(ctx, game, palette, time);
    const ball = game.ball;
    if (ball.mode === 'waiting' || ball !== this.lastBall) this.trail = [];
    if (game.mode === 'playing' && ball.mode !== 'waiting') {
      const last = this.trail.at(-1);
      if (!last || Math.hypot(ball.x - last.x, ball.y - last.y) > 3) this.trail.push({ x: ball.x, y: ball.y });
      if (this.trail.length > 10) this.trail.shift();
    }
    this.lastBall = ball;
    if (game.mode === 'title' && !this.reduced.matches) {
      for (let i = 8; i >= 0; i--) {
        const t = time * .67 - i * .047;
        const x = 172 + Math.sin(t) * 127, y = 325 + Math.cos(t) * 193;
        if (i) dot(ctx, x, y, (9 - i) * .68, palette.primary + '50');
        else orb(ctx, x, y, 6.5, palette.primary);
      }
    } else if (game.mode !== 'gameover') {
      this.trail.forEach(({ x, y }, i) => {
        ctx.globalAlpha = (i + 1) / this.trail.length * .34;
        dot(ctx, x, y, 1 + i * .57, palette.primary);
      });
      ctx.globalAlpha = 1;
      ctx.shadowColor = palette.primary;
      ctx.shadowBlur = 15;
      orb(ctx, ball.x, ball.y + (ball.mode === 'waiting' ? game.charge * 27 : 0), BALL_RADIUS, palette.primary);
      ctx.shadowBlur = 0;
    }
    this.drawEffects(ctx, dt);
    ctx.restore();
  }
}
