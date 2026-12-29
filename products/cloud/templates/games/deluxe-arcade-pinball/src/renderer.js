import { WIDTH, HEIGHT, INK, PHYSICS as P, RAILS, SLINGS, RAMPS, flipperTip } from './config.js';
import { rampPosition } from './game.js';

const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function line(ctx, points, color, width) {
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function disc(ctx, x, y, radius, fill, stroke, width = 1) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function linear(ctx, x, y, endX, endY, stops) {
  const gradient = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([position, color]) => gradient.addColorStop(position, color));
  return gradient;
}

function radial(ctx, x, y, inner, outer, stops, ox = x, oy = y) {
  const gradient = ctx.createRadialGradient(x, y, inner, ox, oy, outer);
  stops.forEach(([position, color]) => gradient.addColorStop(position, color));
  return gradient;
}

function metal(ctx, points, radius) {
  const light = [[0, '#4a2f58'], [.19, '#f7c7ae'], [.41, '#8c5d7e'], [.65, '#f4b689'], [1, '#502945']];
  line(ctx, points.map(([x, y]) => [x + 1, y + 4]), '#080817', radius * 2 + 4);
  line(ctx, points, linear(ctx, 24, 115, 360, 625, light), radius * 2);
  line(ctx, points.map(([x, y]) => [x, y - 1.3]), '#fff0ca81', 1);
}

function diamond(ctx, x, y, width, height, fill, border) {
  ctx.beginPath();
  ctx.moveTo(x, y - height);
  ctx.lineTo(x + width, y);
  ctx.lineTo(x, y + height);
  ctx.lineTo(x - width, y);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (border) { ctx.strokeStyle = border; ctx.lineWidth = 1; ctx.stroke(); }
}

function text(ctx, value, x, y, size, color, weight = 750) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}

function rampLine(ctx, ramp, color, width, offset = 0) {
  const points = ramp.path;
  ctx.beginPath();
  ctx.moveTo(points[0][0] + offset, points[0][1]);
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nextX, nextY] = points[i + 1];
    ctx.quadraticCurveTo(x + offset, y, (x + nextX) / 2 + offset, (y + nextY) / 2);
  }
  ctx.lineTo(points.at(-1)[0] + offset, points.at(-1)[1]);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function drawBackplate(ctx, image) {
  ctx.fillStyle = linear(ctx, 0, 0, 390, 694, [[0, '#24122e'], [.45, '#100c21'], [1, '#26152f']]);
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (image.naturalWidth) {
    const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    ctx.drawImage(image, (WIDTH - width) / 2, (HEIGHT - height) / 2, width, height);
  }
  ctx.fillStyle = radial(ctx, 180, 343, 55, 415, [[0, '#7d305044'], [.56, '#27143824'], [1, '#090614e6']]);
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  ctx.roundRect(14, 12, 362, 90, 13);
  ctx.fillStyle = linear(ctx, 0, 12, 0, 102, [[0, '#1e172a'], [.46, '#110e1e'], [1, '#21162b']]);
  ctx.fill();
  ctx.strokeStyle = '#ba8c813a';
  ctx.stroke();
  for (const [x, y] of [[23, 21], [367, 21], [23, 93], [367, 93]]) {
    disc(ctx, x, y, 2.4, '#38263c', '#987487');
    line(ctx, [[x - 1, y + 1], [x + 1, y - 1]], '#f5c1a277', 1);
  }

  const surface = new Path2D();
  surface.moveTo(25, 615);
  surface.lineTo(25, 227);
  surface.bezierCurveTo(24, 153, 91, 116, 159, 116);
  surface.lineTo(233, 116);
  surface.bezierCurveTo(308, 116, 365, 152, 366, 227);
  surface.lineTo(366, 610);
  surface.quadraticCurveTo(366, 630, 344, 630);
  surface.lineTo(46, 630);
  surface.quadraticCurveTo(25, 630, 25, 615);
  ctx.save();
  ctx.shadowColor = '#080611';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = '#180e24a8';
  ctx.fill(surface);
  ctx.restore();
  ctx.save();
  ctx.clip(surface);
  ctx.fillStyle = radial(ctx, 177, 347, 26, 355, [[0, '#50203a8c'], [.53, '#2813307d'], [1, '#120e23ba']]);
  ctx.fillRect(0, 110, 390, 525);

  for (let x = 20; x < 380; x += 8) {
    for (let y = 115; y < 632; y += 8) {
      ctx.fillStyle = (x + y) % 16 === 7 ? '#ffbcab19' : '#120d2316';
      ctx.fillRect(x, y, 1, 1);
    }
  }

  for (const side of [-1, 1]) {
    const x = (value) => 179 + value * side;
    for (const offset of [0, 10, 20]) {
      line(ctx, [[x(7), 154 + offset], [x(96), 244 + offset], [x(96), 313 + offset], [x(123), 352 + offset], [x(123), 412 + offset], [x(81), 467 + offset], [x(81), 522 + offset]], '#db73964a', offset === 0 ? 2 : 1);
    }
    for (const y of [291, 349, 406]) diamond(ctx, x(133), y, 3, 11, '#f695ad55');
  }

  for (const radius of [25, 44, 65, 87, 108]) disc(ctx, 179, 339, radius, null, '#f2b99229');
  for (let i = 0; i < 32; i++) {
    const angle = TAU * i / 32;
    const inner = i % 4 === 0 ? 112 : 116;
    line(ctx, [[179 + Math.cos(angle) * inner, 339 + Math.sin(angle) * inner], [179 + Math.cos(angle) * 121, 339 + Math.sin(angle) * 121]], '#e9c79544', 1);
  }
  diamond(ctx, 179, 348, 72, 120, '#ad61731a', '#e2a89355');
  diamond(ctx, 179, 348, 60, 102, null, '#e2a89333');
  for (const [x, y] of [[179, 222], [179, 474], [104, 348], [254, 348]]) diamond(ctx, x, y, 4, 6, '#e4ae8d88');
  ctx.restore();

  line(ctx, [[348, 605], [348, 237]], '#ffd19c21', 18);
  line(ctx, [[350, 585], [350, 250]], '#ffc98c59', 1);
  for (let y = 365; y <= 570; y += 20) diamond(ctx, 350, y, 3, 5, '#f0b58846');
  for (const rail of RAILS) metal(ctx, rail.points, rail.radius);

  ctx.fillStyle = linear(ctx, 0, 616, 0, 655, [[0, '#0c0915'], [.4, '#1a1326'], [1, '#0b0915']]);
  ctx.fillRect(148, 619, 94, 33);
  line(ctx, [[148, 620], [163, 639], [226, 639], [242, 620]], '#ab785b96', 2);
  for (let x = 162; x <= 231; x += 7) line(ctx, [[x, 641], [x, 649]], '#775270ab', 1);
  line(ctx, [[22, 651], [144, 651]], '#c5838966', 1);
  line(ctx, [[246, 651], [368, 651]], '#c5838966', 1);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backplate = document.createElement('canvas');
    this.image = new Image();
    this.image.onload = () => this.cacheBackplate();
    this.image.src = './assets/bg.jpg';
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.clearEffects();
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const density = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(rect.width * density));
    this.canvas.height = Math.max(1, Math.round(rect.height * density));
    this.cacheBackplate();
  }

  cacheBackplate() {
    this.backplate.width = this.canvas.width;
    this.backplate.height = this.canvas.height;
    const ctx = this.backplate.getContext('2d');
    ctx.setTransform(this.backplate.width / WIDTH, 0, 0, this.backplate.height / HEIGHT, 0, 0);
    ctx.lineJoin = ctx.lineCap = 'round';
    drawBackplate(ctx, this.image);
  }

  clearEffects() {
    this.particles = [];
    this.popups = [];
    this.trail = [];
    this.shake = 0;
  }

  react(event) {
    const { type, x, y, value, combo } = event;
    const color = INK[event.color] ?? INK.ice;
    if (value) {
      const label = type === 'ramp' ? 'RAMP' : type === 'bank' ? 'BANK BONUS' : '';
      this.popups.push({ x: clamp(x, 68, 300), y, color, life: .88, label, value: `+${value.toLocaleString()} ${combo > 1 ? '  ×' + combo : ''}`.trim() });
    }
    if (type === 'save') this.popups.push({ x, y, color, life: .88, label: 'BALL SAVED' });
    if ((!value && !['strike', 'launch', 'win'].includes(type)) || this.reducedMotion) return;
    const count = type === 'win' ? 45 : type === 'ramp' ? 23 : value ? 13 : 7;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 30 + Math.random() * 125;
      const life = .24 + Math.random() * .45;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, total: life, size: 1 + Math.random() * 2.1, color });
    }
    if (['bumper', 'ramp', 'win'].includes(type)) this.shake = type === 'bumper' ? 2 : 3.7;
  }

  effects(dt, ball, phase, serving) {
    this.shake = Math.max(0, this.shake - dt * 13);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 135 * dt;
    }
    for (const popup of this.popups) {
      popup.life -= dt;
      if (!this.reducedMotion) popup.y -= 36 * dt;
    }
    this.particles = this.particles.filter(p => p.life > 0);
    this.popups = this.popups.filter(p => p.life > 0);
    if (phase === 'playing' && !serving && !this.reducedMotion) {
      this.trail.unshift({ x: ball.x, y: ball.y });
      this.trail.length = Math.min(6, this.trail.length);
    } else if (phase !== 'paused') this.trail = [];
  }

  draw(game, dt, time) {
    const ctx = this.ctx;
    this.effects(game.phase === 'paused' ? 0 : dt, game.ball, game.phase, game.serveTime > 0);
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    ctx.drawImage(this.backplate, 0, 0, WIDTH, HEIGHT);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.save();
    if (this.shake > 0 && game.phase !== 'paused') ctx.translate(Math.sin(time * 120) * this.shake, Math.cos(time * 97) * this.shake * .55);

    const idle = game.phase === 'title';
    const cycle = game.phase === 'paused' || this.reducedMotion ? 0 : time;
    if (idle) {
      text(ctx, 'DELUXE  /  ARCADE', 195, 44, 12, INK.brass, 850);
      text(ctx, 'STEEL BALL PINBALL', 195, 70, 13, INK.cream, 800);
    }
    this.drawLamps(ctx, cycle);
    RAMPS.forEach((ramp, index) => this.drawRamp(ctx, ramp, game.rampLights[index] || (idle ? (Math.sin(cycle * 2.1 + index * 2) + 1) * .2 : 0)));
    game.bumpers.forEach((bumper, i) => this.drawBumper(ctx, bumper, idle ? (Math.sin(cycle * 2.4 + i * 1.8) + 1) * .17 : 0));
    game.stage.posts.forEach(([x, y]) => {
      disc(ctx, x, y + 3, 9, '#0e091b');
      disc(ctx, x, y, 8, '#5e395f', '#a778a0', 1.5);
      disc(ctx, x - 1, y - 1, 4, '#241831', '#e1afbea3');
    });
    game.targets.forEach((target, i) => this.drawTarget(ctx, target, i));
    SLINGS.forEach((sling, index) => this.drawSling(ctx, sling, game.slings[index]));
    game.flippers.forEach(flipper => this.drawFlipper(ctx, flipper));
    this.drawInserts(ctx, game, cycle);

    if (idle) this.drawBall(ctx, rampPosition(RAMPS[Math.floor(cycle / 2.1) % RAMPS.length], (cycle % 2.1) / 2.1), true);
    else if (game.phase !== 'gameover') this.drawBall(ctx, game.ball, !!game.ramp);

    this.drawEffects(ctx);
    ctx.restore();
  }

  drawLamps(ctx, time) {
    for (const x of [17, 374]) {
      for (let i = 0; i < 11; i++) {
        const y = 130 + 48 * i;
        const color = x === 17 ? INK.coral : INK.ice;
        ctx.globalAlpha = .45 + .42 * Math.sin(time * 3 - i * .6) ** 2;
        line(ctx, [[x, y], [x, y + 15]], color, 2.5);
        ctx.globalAlpha = .23;
        line(ctx, [[x, y], [x, y + 15]], color, 6);
      }
    }
    ctx.globalAlpha = 1;
  }

  drawRamp(ctx, ramp, flash) {
    const color = INK[ramp.color];
    rampLine(ctx, ramp, color + (flash > .1 ? '58' : '23'), flash > .1 ? 48 : 40);
    rampLine(ctx, ramp, '#100c23', 34);
    rampLine(ctx, ramp, color + (flash > .1 ? '70' : '39'), 25);
    rampLine(ctx, ramp, '#1f1633', 20);
    rampLine(ctx, ramp, color, 2, -13);
    rampLine(ctx, ramp, color + 'c0', 2, 13);
    for (let i = 0; i < 3; i++) {
      const y = ramp.y - 3 - i * 8;
      line(ctx, [[ramp.x - 8, y + 3], [ramp.x, y - 3], [ramp.x + 8, y + 3]], color, 1.5);
    }
    text(ctx, 'RAMP', ramp.x, ramp.y + 14, 8, color, 850);
  }

  drawBumper(ctx, { x, y, r, color, flash }, idleGlow) {
    const tint = INK[color];
    const glow = Math.max(flash * 6, idleGlow);
    disc(ctx, x, y, r + 12, radial(ctx, x, y, r - 4, r + 12, [[0, tint + (glow > .35 ? 'c0' : '60')], [1, tint + '00']]));
    disc(ctx, x + 1, y + 5, r + 1, '#0c0818');
    disc(ctx, x, y, r, linear(ctx, x, y - r, x, y + r, [[0, '#ffe8d1'], [.32, tint], [.7, '#3a2247'], [1, tint]]), '#160e28', 2);
    disc(ctx, x, y, r - 5, '#24172f', tint, 1.5);
    disc(ctx, x, y, r - 8, radial(ctx, x - r * .28, y - r * .45, 0, r * 1.43, [[0, '#fff4db'], [.22, tint], [.7, '#5b2e5d'], [1, '#21142b']]), '#f5c4bd80');
    for (let i = 0; i < 6; i++) {
      const angle = i * TAU / 6;
      disc(ctx, x + Math.cos(angle) * (r - 3), y + Math.sin(angle) * (r - 3), 1.3, '#fff0d7');
    }
    diamond(ctx, x, y, r * .23, r * .39, glow > .35 ? '#fff6db' : '#2b173d', '#fff2d5');
    if (glow > .45) disc(ctx, x, y, r + 8 * (1 - glow), null, tint, 2);
  }

  drawTarget(ctx, target, index) {
    const { x, y, lit, flash } = target;
    diamond(ctx, x, y + 3, 14, 13, '#0e0919');
    if (flash > 0) disc(ctx, x, y, 22, radial(ctx, x, y, 5, 22, [[0, '#ffd18b87'], [1, '#ffd18b00']]));
    diamond(ctx, x, y, 13, 12, lit ? '#ffba6e' : '#4b2847', lit ? '#fff4d2' : '#b48285');
    text(ctx, String(index + 1), x, y + 3.5, 9, lit ? '#31172a' : '#e1b4b9');
  }

  drawSling(ctx, sling, flash) {
    ctx.beginPath();
    for (const [x, y] of sling.points) ctx.lineTo(x, y);
    ctx.fillStyle = linear(ctx, 0, 451, 0, 537, [[0, '#372347'], [.72, flash ? '#ff9bb6' : '#763754'], [1, '#261933']]);
    ctx.fill();
    metal(ctx, sling.points, 3);
    disc(ctx, sling.x, sling.y, 3.5, flash ? '#fff0bd' : '#ff819c', '#fdc0ba66');
  }

  drawFlipper(ctx, flipper) {
    const tip = flipperTip(flipper);
    const bar = [[flipper.x, flipper.y], [tip.x, tip.y]];
    const power = flipper.angle < 0;
    line(ctx, bar.map(([x, y]) => [x + 1, y + 5]), '#0b0816', 19);
    line(ctx, bar, power ? '#ff859e' : '#842f5c', 17);
    line(ctx, bar, linear(ctx, 0, flipper.y - 23, 0, flipper.y + 22, [[0, '#fff6cf'], [.44, '#fabb86'], [1, '#8f395e']]), 11);
    line(ctx, bar.map(([x, y]) => [x, y - 2]), '#fff2c8a6', 2);
    disc(ctx, flipper.x, flipper.y, 9, '#3a2640', '#ffc997', 2);
    disc(ctx, flipper.x - 1, flipper.y - 1, 3.1, '#dcb1a1');
  }

  drawInserts(ctx, game, time) {
    if (game.phase === 'title') return;
    const activeSave = game.saveTime > 0;
    const label = game.serveTime > 0 ? 'TAP TO LAUNCH' : activeSave ? 'BALL SAVE' : game.comboTime > 0 && game.combo > 1 ? 'COMBO ×' + game.combo : '';
    if (label) {
      const color = activeSave ? INK.ice : INK.brass;
      diamond(ctx, 179, 495, 63, 16, '#24152d', color + '70');
      ctx.globalAlpha = activeSave ? .76 + .24 * Math.sin(time * 7) ** 2 : 1;
      text(ctx, label, 179, 498, 10, color);
      ctx.globalAlpha = 1;
    }
    for (let i = 0; i < game.stage.balls; i++) {
      const x = 179 + (i - (game.stage.balls - 1) / 2) * 13;
      disc(ctx, x, 519, 3.5, game.balls > i ? INK.brass : '#2f203c', '#dfac9b80');
    }
  }

  drawBall(ctx, { x, y }, raised) {
    for (let i = this.trail.length - 1; i > 0; i--) {
      const point = this.trail[i];
      if (Math.hypot(point.x - x, point.y - y) > 95) continue;
      ctx.globalAlpha = .25 * (1 - i / this.trail.length);
      disc(ctx, point.x, point.y, P.radius - i * .6, INK.ice);
    }
    ctx.globalAlpha = 1;
    disc(ctx, x + (raised ? 5 : 2), y + (raised ? 7 : 4), P.radius + 1, '#0a0819b0');
    disc(ctx, x, y, P.radius, radial(ctx, x - 2, y - 3, 0, P.radius + 1, [[0, '#ffffff'], [.26, '#e6f4ff'], [.55, '#95a4c4'], [.83, '#363b65'], [1, '#b1c9e4']], x, y), '#f4e3ed', .8);
    disc(ctx, x - 2.1, y - 2.8, 1.7, '#ffffff');
  }

  drawEffects(ctx) {
    for (const p of this.particles) {
      ctx.globalAlpha = p.life / p.total;
      line(ctx, [[p.x, p.y], [p.x - p.vx * .035, p.y - p.vy * .035]], p.color, p.size);
    }
    for (const popup of this.popups) {
      ctx.globalAlpha = Math.min(1, popup.life * 3.2);
      ctx.shadowColor = '#0a0715';
      ctx.shadowBlur = 5;
      if (popup.label) text(ctx, popup.label, popup.x, popup.y - (popup.value ? 15 : 0), 10, popup.color, 900);
      if (popup.value) text(ctx, popup.value, popup.x, popup.y, 15, popup.color, 900);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
  }
}
