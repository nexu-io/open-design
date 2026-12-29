import { FIELD, FLIGHT, PALETTES, clamp } from './config.js';
import { objectX } from './game.js';

const { width: W, height: H, anchor } = FIELD;
const TAU = Math.PI * 2;
const stars = Array.from({ length: 92 }, (_, i) => ({
  x: (i * 129.517 + 53) % W, y: (i * 81.413 + 11) % H,
  size: i % 12 === 0 ? 2.2 : i % 3 ? 0.75 : 1.2, phase: i * 2.4,
}));
const bursts = {
  launch: ['#79efff', '#f9ffff', 22, 8],
  ring: ['#ffcf70', '#fff5d0', 27, 7],
  bumper: ['#79efff', '#b6d6ff', 18, 7],
  boost: ['#82f9ff', '#fff0ac', 26, 9],
  hit: ['#ff558a', '#ffb198', 21, 12],
  win: ['#ffd477', '#9bfff7', 48, 9],
  loss: ['#94b8ee', '#8c81d2', 14, 3],
};

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function ellipse(ctx, x, y, rx, ry, rotation = 0, start = 0, end = TAU) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, start, end);
}

function halo(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'transparent');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function spark(ctx, x, y, size, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size * .21, y - size * .20);
  ctx.lineTo(x + size * .68, y);
  ctx.lineTo(x + size * .21, y + size * .20);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x - size * .21, y + size * .20);
  ctx.lineTo(x - size * .68, y);
  ctx.lineTo(x - size * .21, y - size * .20);
  ctx.closePath();
  ctx.fill();
}

function orb(ctx, x, y, r, time) {
  halo(ctx, x, y, r * 2.5, '#62e6ff7a');
  const surface = ctx.createRadialGradient(x - r * .33, y - r * .42, 0, x, y, r);
  surface.addColorStop(0, '#ffffff');
  surface.addColorStop(.19, '#e0ffff');
  surface.addColorStop(.4, '#84faff');
  surface.addColorStop(.72, '#1b8fd9');
  surface.addColorStop(.9, '#17265b');
  surface.addColorStop(1, '#8af2ff');
  circle(ctx, x, y, r);
  ctx.fillStyle = surface;
  ctx.fill();
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 3; i++) {
    ctx.strokeStyle = ['#f4ffffaf', '#7effff85', '#648cffcc'][i];
    ctx.lineWidth = r * (.023 + i * .014);
    ellipse(ctx, x, y + r * (i - 1) * .25, r * 1.11, r * .29, -.55 + Math.sin(time * 1.3 + i) * .12, .05, Math.PI - .14);
    ctx.stroke();
  }
  ctx.restore();
  ellipse(ctx, x - r * .32, y - r * .47, r * .36, r * .13, -.44);
  ctx.fillStyle = '#ffffffc9';
  ctx.fill();
  spark(ctx, x + r * .66, y + r * .35, r * .31, '#d1fcff');
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.trail = [];
    this.trailTime = 0;
    this.shake = 0;
    this.flash = 0;
  }

  burst(event) {
    const [color, highlight, count, shake] = bursts[event.type];
    this.shake = this.reduced ? 0 : Math.max(this.shake, shake);
    this.flash = this.reduced ? 0 : (event.type === 'hit' ? .34 : .16);
    this.flashColor = color;
    for (let i = 0; i < (this.reduced ? 6 : count); i++) {
      const angle = Math.random() * TAU;
      const speed = 30 + Math.random() * 150;
      const life = .28 + Math.random() * .48;
      this.particles.push({
        x: event.x, z: event.z, vx: Math.cos(angle) * speed, vz: Math.sin(angle) * speed,
        life, max: life, size: 1 + Math.random() * 3.6, color: i % 3 ? color : highlight,
      });
    }
    if (this.particles.length > 180) this.particles.splice(0, this.particles.length - 180);
    if (event.points || event.label) this.popups.push({ ...event, color: highlight, life: 1.05 });
  }

  advance(game, dt) {
    if (game.phase === 'paused') return;
    this.shake = Math.max(0, this.shake - dt * 35);
    this.flash = Math.max(0, this.flash - dt * 1.2);
    if (game.launched && game.phase === 'playing' && !this.reduced) {
      this.trailTime += dt;
      if (this.trailTime >= .019) {
        this.trailTime %= .019;
        this.trail.push({ x: game.ball.x, z: game.ball.z, life: .26 });
      }
    }
    for (const item of this.trail) item.life -= dt;
    for (const item of this.popups) item.life -= dt;
    for (const item of this.particles) {
      item.life -= dt;
      item.x += item.vx * dt;
      item.z += item.vz * dt;
      item.vz -= 88 * dt;
    }
    this.trail = this.trail.filter(item => item.life > 0);
    this.particles = this.particles.filter(item => item.life > 0);
    this.popups = this.popups.filter(item => item.life > 0);
  }

  draw(game, time, dt) {
    const { ctx, canvas } = this;
    if (this.reduced) time = 0;
    this.advance(game, dt);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    const palette = PALETTES[game.stage.palette];
    const title = game.phase === 'ready';
    this.sky(palette, time, game.camera, title);
    if (title) {
      this.titleArt(time, palette);
      return;
    }
    const screenY = z => anchor + game.camera - z;
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(time * 68) * this.shake, Math.cos(time * 93) * this.shake * .45);
    this.course(game, palette, screenY, time);
    this.effects(screenY);
    if (!game.launched) this.pad(game, screenY(0), time);
    orb(ctx, game.ball.x, screenY(game.ball.z), FLIGHT.radius, time);
    ctx.restore();
    if (this.flash) {
      ctx.globalAlpha = this.flash;
      halo(ctx, game.ball.x, screenY(game.ball.z), 140, this.flashColor);
      ctx.globalAlpha = 1;
    }
    const hudShade = ctx.createLinearGradient(0, 0, 0, 111);
    hudShade.addColorStop(0, '#080f20ed');
    hudShade.addColorStop(.63, '#080f20d9');
    hudShade.addColorStop(1, '#080f2000');
    ctx.fillStyle = hudShade;
    ctx.fillRect(0, 0, W, 111);
  }

  sky(palette, time, camera, title) {
    const { ctx, background } = this;
    const base = ctx.createLinearGradient(0, 0, 0, H);
    base.addColorStop(0, palette.top);
    base.addColorStop(1, palette.bottom);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, W, H);
    if (background.complete && background.naturalWidth) {
      const scale = Math.max(W / background.naturalWidth, H / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.globalAlpha = title ? .77 : .65;
      ctx.drawImage(background, (W - w) / 2, (H - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    halo(ctx, W * .51, title ? H * .27 : H * .49, 288, palette.glow + (title ? '41' : '24'));
    for (const star of stars) {
      const y = (star.y + camera * (.10 + star.size * .055)) % H;
      ctx.globalAlpha = .32 + .29 * (1 + Math.sin(time * 1.7 + star.phase));
      if (star.size > 2) spark(ctx, star.x, y, 3.7, palette.glow);
      else {
        ctx.fillStyle = '#d5eaff';
        ctx.fillRect(star.x, y, star.size, star.size);
      }
    }
    ctx.globalAlpha = 1;
    if (!title) {
      for (const side of [FIELD.wall - 5, W - FIELD.wall + 5]) {
        ctx.fillStyle = palette.glow + '30';
        ctx.fillRect(side, 0, 1, H);
        for (let y = camera % 64 - 64; y < H; y += 64) {
          ctx.fillStyle = palette.glow + '4e';
          ctx.fillRect(side - 3, y, 7, 2);
          ctx.fillStyle = palette.glow + '25';
          ctx.fillRect(side - 2, y + 22, 5, 1);
          ctx.fillRect(side - 2, y + 43, 5, 1);
        }
      }
    }
  }

  titleArt(time, palette) {
    const { ctx } = this;
    const x = 183, y = 170 + Math.sin(time * 1.55) * 4;
    halo(ctx, 155, 175, 143, '#36bcff4d');
    halo(ctx, 251, 142, 122, '#aa76ff34');
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-.40);
    for (let i = 0; i < 3; i++) {
      ellipse(ctx, 0, 0, 109 + i * 11, 42 + i * 7);
      ctx.lineWidth = i === 0 ? 1.6 : 1;
      ctx.strokeStyle = ['#a9efffb0', '#a5cafd53', '#8fbbff2d'][i];
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 6; i++) {
      const ribbon = ctx.createLinearGradient(88, 306, x + 20, y - 25);
      ribbon.addColorStop(0, '#4676fd00');
      ribbon.addColorStop(.47, i % 2 ? '#637aff75' : '#14e9ff92');
      ribbon.addColorStop(.84, i % 2 ? '#b7ceff' : '#a9fffa');
      ribbon.addColorStop(1, '#ffffff');
      ctx.strokeStyle = ribbon;
      ctx.lineCap = 'round';
      ctx.lineWidth = [13, 7, 3.7, 2.4, 1.5, 1][i];
      ctx.beginPath();
      ctx.moveTo(27 + i * 11, 291 + i * 4);
      ctx.bezierCurveTo(114, 275 + i * 5, 106 + i * 10, y + 61, x + 8 + i * 2, y - 4);
      ctx.stroke();
    }
    ctx.restore();
    orb(ctx, x, y, 48, time * .68);

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-.40);
    const glow = ctx.createLinearGradient(-112, 0, 116, 0);
    glow.addColorStop(0, '#73e2ff00');
    glow.addColorStop(.52, '#8effff');
    glow.addColorStop(.87, '#fff3b9');
    glow.addColorStop(1, '#fff3b920');
    ellipse(ctx, 0, 0, 109, 42, 0, .04, Math.PI - .03);
    ctx.shadowColor = palette.glow;
    ctx.shadowBlur = 10;
    ctx.strokeStyle = glow;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-.40);
    for (let i = 0; i < 3; i++) {
      const angle = time * (.23 + i * .064) + [3.42, .72, 2.41][i];
      const px = Math.cos(angle) * (109 + i * 11), py = Math.sin(angle) * (42 + i * 7);
      halo(ctx, px, py, 13, i === 1 ? '#ffd9829c' : '#7aecff9c');
      spark(ctx, px, py, i === 1 ? 9 : 5, i === 1 ? '#fff2bc' : '#d7faff');
    }
    ctx.restore();
    spark(ctx, 71, 132, 10, '#a8dbff');
    spark(ctx, 287, 207, 7, '#fff3c2');
    spark(ctx, 269, 105, 5, '#b3dcff');
  }

  course(game, palette, y, time) {
    const { ctx } = this;
    const finish = y(game.stage.goal);
    if (finish > -25 && finish < H + 25) {
      const gradient = ctx.createLinearGradient(24, 0, W - 24, 0);
      gradient.addColorStop(0, 'transparent');
      gradient.addColorStop(.5, '#a1f9ff');
      gradient.addColorStop(1, 'transparent');
      ctx.fillStyle = gradient;
      ctx.fillRect(24, finish, W - 48, 2);
      ctx.fillStyle = '#c8faff';
      ctx.textAlign = 'center';
      ctx.font = '800 11px system-ui';
      ctx.fillText('O R B I T   L I N E', W / 2, finish - 12);
    }
    for (const ring of game.rings) {
      const sy = y(ring.z);
      if (sy < -28 || sy > H + 28) continue;
      this.ring(objectX(ring, game.time), sy, ring.width, ring.used, time + ring.z * .035, palette.accent);
    }
    for (const [nodes, storm] of [[game.bumpers, false], [game.storms, true]]) {
      for (const node of nodes) {
        const sy = y(node.z);
        if (sy < -48 || sy > H + 48) continue;
        this.node(objectX(node, game.time), sy, node.radius, storm, node.cooldown, time);
      }
    }
  }

  ring(x, y, width, used, time, accent) {
    const { ctx } = this;
    const rx = width / 2 + 3;
    const ry = 10;
    ctx.save();
    if (used) ctx.globalAlpha = .24;
    if (!used) halo(ctx, x, y, rx + 23, accent + '37');
    ellipse(ctx, x, y + 4, rx, ry);
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#151a38';
    ctx.stroke();
    const rim = ctx.createLinearGradient(0, y - 12, 0, y + 13);
    rim.addColorStop(0, '#c77b4f');
    rim.addColorStop(.44, '#fff4c4');
    rim.addColorStop(.72, accent);
    rim.addColorStop(1, '#9e4e49');
    ellipse(ctx, x, y, rx, ry);
    ctx.lineWidth = 5.5;
    ctx.strokeStyle = rim;
    ctx.stroke();
    ellipse(ctx, x, y + 1, rx - 1, ry - 1, 0, .16, Math.PI - .16);
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = '#fff4c4';
    ctx.stroke();
    if (!used) {
      spark(ctx, x, y - 2, 6 + Math.sin(time * 4) * 1.1, '#ffedb5');
      spark(ctx, x + rx - 4, y - 3, 4, '#fff8df');
      ctx.fillStyle = accent + 'ae';
      ctx.fillRect(x - 1, y + 19, 2, 3);
      ctx.fillRect(x - 1, y + 25, 2, 2);
    }
    ctx.restore();
  }

  node(x, y, r, storm, cooldown, time) {
    const { ctx } = this;
    const glow = storm ? '#ff538d' : '#63e7ff';
    halo(ctx, x, y, r * 1.85, glow + (cooldown ? '8f' : '47'));
    circle(ctx, x, y + 5, r + 1.5);
    ctx.fillStyle = '#060e28';
    ctx.fill();
    const metal = ctx.createLinearGradient(0, y - r, 0, y + r);
    metal.addColorStop(0, storm ? '#ffc3d4' : '#d4ffff');
    metal.addColorStop(.21, glow);
    metal.addColorStop(.60, storm ? '#762848' : '#2555a2');
    metal.addColorStop(1, storm ? '#f8477a' : '#70e8ff');
    circle(ctx, x, y, r);
    ctx.fillStyle = metal;
    ctx.fill();
    circle(ctx, x, y, r - 4);
    ctx.fillStyle = storm ? '#35142f' : '#102345';
    ctx.fill();
    const center = ctx.createRadialGradient(x - r * .19, y - r * .23, 1, x, y, r * .74);
    center.addColorStop(0, storm ? '#ffabbd' : '#ceffff');
    center.addColorStop(.43, glow);
    center.addColorStop(1, storm ? '#681c4b' : '#253879');
    circle(ctx, x, y, r * .65);
    ctx.fillStyle = center;
    ctx.fill();
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = storm ? '#ffdde7' : '#e6fdff';
    for (let i = 0; i < 3; i++) {
      const rotation = i * TAU / 3 + (storm ? time * 1.65 : -.9);
      ellipse(ctx, x, y, r - 2.5, r - 2.5, 0, rotation, rotation + .39);
      ctx.stroke();
    }
    if (storm) {
      ctx.beginPath();
      ctx.moveTo(x + 3, y - 9);
      ctx.lineTo(x - 4, y + 1);
      ctx.lineTo(x + 3, y + 1);
      ctx.lineTo(x - 2, y + 8);
      ctx.stroke();
    } else {
      spark(ctx, x, y, r * .4, '#eaffff');
    }
  }

  pad(game, y, time) {
    const { ctx } = this;
    const x = game.ball.x;
    halo(ctx, x, y + 11, 47, '#47e6ff68');
    for (const [dy, width, height, color] of [[16, 35, 9, '#0b152e'], [12, 36, 8, '#284675'], [8, 33, 7, '#78d8ff'], [8, 24, 4, '#0e2c52']]) {
      ellipse(ctx, x, y + dy, width, height);
      ctx.fillStyle = color;
      ctx.fill();
    }
    const angle = game.launchAngle;
    for (let i = 1; i <= 7; i++) {
      const d = 20 + i * 10;
      const pulse = .61 + Math.sin(time * 7 - i * .5) * .18;
      ctx.globalAlpha = pulse - i * .045;
      spark(ctx, x + Math.sin(angle) * d, y - Math.cos(angle) * d, i === 7 ? 5 : 3.2, '#c1ffff');
    }
    ctx.globalAlpha = 1;
  }

  effects(y) {
    const { ctx } = this;
    for (const dot of this.trail) {
      ctx.globalAlpha = dot.life * 2;
      circle(ctx, dot.x, y(dot.z), 2 + dot.life * 32);
      ctx.fillStyle = dot.life > .17 ? '#aafcff' : '#497fff';
      ctx.fill();
    }
    for (const dot of this.particles) {
      ctx.globalAlpha = dot.life / dot.max;
      spark(ctx, dot.x, y(dot.z), dot.size, dot.color);
    }
    for (const popup of this.popups) {
      const x = clamp(popup.x, 67, W - 67);
      const sy = clamp(y(popup.z) - 25 - (1.05 - popup.life) * 38, 93, H - 60);
      ctx.globalAlpha = Math.min(1, popup.life * 2.8);
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#091129';
      ctx.fillStyle = popup.color;
      if (popup.points) {
        ctx.font = 'italic 900 21px system-ui';
        ctx.strokeText(`+${popup.points}`, x, sy);
        ctx.fillText(`+${popup.points}`, x, sy);
      }
      if (popup.label) {
        ctx.font = '800 10px system-ui';
        const labelY = sy + (popup.points ? 14 : 0);
        ctx.strokeText(popup.label, x, labelY);
        ctx.fillText(popup.label, x, labelY);
      }
    }
    ctx.globalAlpha = 1;
  }
}
