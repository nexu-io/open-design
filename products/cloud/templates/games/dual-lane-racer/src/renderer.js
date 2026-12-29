import { COLORS, TRACK } from './config.js';

const { width: W, height: H, horizon, carY, lanes } = TRACK;
const paints = [COLORS.cyan, COLORS.pink];
const center = W / 2;
const roadEdges = [20, 198, 202, 380];
const viewEnd = 1.66;

function polygon(ctx, vertices, fill, stroke, lineWidth = 1) {
  ctx.beginPath();
  vertices.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function gradient(ctx, x, y, endX, endY, ...colors) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function glow(ctx, x, y, radius, inner) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, inner);
  light.addColorStop(1, 'transparent');
  ctx.fillStyle = light;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

const projectY = (depth) => horizon + (carY - horizon) * depth * (0.28 + 0.72 * depth);
const roadScale = (y) => 0.11 + (y - horizon) / (carY - horizon) * 0.89;
const roadX = (x, y) => center + (x - center) * roadScale(y);
const seeded = (n) => {
  const value = Math.sin(n * 72.413 + 19.7) * 43758.5453;
  return value - Math.floor(value);
};

function stripe(ctx, x, y1, y2, width, fill) {
  polygon(ctx, [
    [roadX(x - width / 2, y1), y1], [roadX(x + width / 2, y1), y1],
    [roadX(x + width / 2, y2), y2], [roadX(x - width / 2, y2), y2],
  ], fill);
}

function skyline(ctx, baseline, step, dark, lit, seed) {
  for (let x = -8; x < W; x += step) {
    const plot = x + seed;
    const height = 8 + seeded(plot) * (step * 3.4);
    const width = step * (0.65 + seeded(plot + 2) * 0.33);
    const y = baseline - height;
    ctx.fillStyle = dark;
    ctx.fillRect(x, y, width, height);
    if (seeded(plot + 7) > 0.64) ctx.fillRect(x + width * 0.55, y - 6, 1, 7);
    ctx.fillStyle = lit;
    for (let row = y + 4; row < baseline - 2; row += 5) {
      for (let col = x + 2; col < x + width - 1; col += 4) {
        if (seeded(row * col + seed) > 0.59) ctx.fillRect(col, row, 1.4, 1.3);
      }
    }
  }
}

function drawBackdrop(ctx, photo) {
  ctx.fillStyle = gradient(ctx, 0, 0, 0, H, '#180f30', '#27204b', '#100d24');
  ctx.fillRect(0, 0, W, H);
  if (photo.naturalWidth) {
    const cover = (height) => {
      const scale = Math.max(W / photo.naturalWidth, height / photo.naturalHeight);
      const w = photo.naturalWidth * scale;
      const h = photo.naturalHeight * scale;
      ctx.drawImage(photo, (W - w) / 2, (height - h) / 2, w, h);
    };
    cover(H);
    cover(horizon + 20);
  } else {
    ctx.fillStyle = gradient(ctx, 0, 0, 0, horizon, '#131c43', '#412e62', '#b15e68', '#f4a85d');
    ctx.fillRect(0, 0, W, horizon + 18);
    glow(ctx, center, horizon - 8, 113, '#ffc67f');
    ctx.fillStyle = '#ffbb70';
    ctx.beginPath();
    ctx.arc(center, horizon - 4, 46, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = gradient(ctx, 0, 0, 0, 370, '#100a27bc', '#18112c4d', '#341d3a10', '#1b112b81');
  ctx.fillRect(0, 0, W, 370);

  polygon(ctx, [[0, 294], [31, 279], [67, 293], [112, 288], [167, 322], [221, 327],
    [276, 306], [327, 279], [363, 292], [400, 273], [400, 382], [0, 382]], '#553052');
  polygon(ctx, [[0, 314], [43, 297], [77, 303], [124, 319], [160, 312], [201, 329],
    [248, 316], [286, 309], [331, 312], [375, 294], [400, 301], [400, 379], [0, 379]], '#302241');
  skyline(ctx, 346, 9, '#382741', '#ee9e6863', 17);
  skyline(ctx, 356, 15, '#201930', '#ffad7a85', 78);

  ctx.fillStyle = gradient(ctx, 0, 338, 0, H, '#20182e', '#181329', '#0c1022');
  ctx.fillRect(0, 350, W, H - 350);
}

function drawRoad(ctx, motion) {
  const base = projectY(viewEnd);
  const asphalt = gradient(ctx, 0, horizon, 0, H, '#4e3455', '#201e38', '#101523', '#131b2d');
  for (let side = 0; side < 2; side++) {
    const [left, right] = roadEdges.slice(side * 2, side * 2 + 2);
    const color = paints[side].mid;
    polygon(ctx, [[roadX(left - 9, horizon), horizon], [roadX(right + 9, horizon), horizon],
      [roadX(right + 9, base), base], [roadX(left - 9, base), base]], '#151326');
    polygon(ctx, [[roadX(left, horizon), horizon], [roadX(right, horizon), horizon],
      [roadX(right, base), base], [roadX(left, base), base]], asphalt);

    for (const edge of [left, right]) {
      stripe(ctx, edge, horizon, base, 12, color + '13');
      stripe(ctx, edge, horizon, base, 4, color + '35');
      stripe(ctx, edge, horizon, base, 1.1, color + 'b2');
    }

    const divider = (lanes[side][0] + lanes[side][1]) / 2;
    stripe(ctx, divider, horizon, base, 21, '#b6a5e008');
    for (let mark = 0; mark < 15; mark++) {
      const z = ((mark + motion) % 15) / 9.2;
      const y = projectY(z);
      const tail = projectY(z + 0.048);
      stripe(ctx, divider, y, tail, 2.2, '#bcc6ee57');
      const edge = side === 0 ? left - 4 : right + 4;
      stripe(ctx, edge, y, projectY(z + 0.019), 2.5, color + 'ed');
    }

    for (let mark = 0; mark < 11; mark++) {
      const z = ((mark + motion * 0.64) % 11) / 7;
      const y = projectY(z);
      const x = roadX(side === 0 ? left - 24 : right + 24, y);
      if (x < -4 || x > W + 4) continue;
      const scale = roadScale(y);
      ctx.fillStyle = '#413651';
      ctx.fillRect(x, y - 31 * scale, Math.max(0.5, 2 * scale), 31 * scale);
      glow(ctx, x, y - 31 * scale, 12 * scale, '#ffc38663');
      ctx.fillStyle = '#ffe5ad';
      ctx.fillRect(x - 3 * scale, y - 31 * scale, 7 * scale, Math.max(0.8, 1.7 * scale));
    }
  }
}

function drawCar(ctx, car, color, y, time) {
  ctx.save();
  ctx.translate(car.x, y);
  const energy = 0.8 + Math.sin(time * 47) * 0.12;
  const exhaust = gradient(ctx, 0, 21, 0, 115, color.mid + '76', color.mid + '24', 'transparent');
  for (const side of [-1, 1]) {
    const x = side * 11;
    polygon(ctx, [[x - 5, 23], [x + 5, 23], [x + 1, 27 + 80 * energy], [x - 1, 27 + 80 * energy]], exhaust);
  }
  ctx.rotate(car.tilt);
  glow(ctx, 0, 4, 43, color.mid + '4d');
  ctx.fillStyle = '#080713b8';
  ctx.beginPath();
  ctx.ellipse(2, 7, 26, 38, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#070a14';
  for (const x of [-21, 13]) {
    for (const wheelY of [-22, 12]) {
      ctx.beginPath();
      ctx.roundRect(x, wheelY, 8, 17, 3);
      ctx.fill();
    }
  }

  polygon(ctx, [[-14, -31], [-8, -35], [8, -35], [14, -31], [19, -17], [18, 4], [22, 19],
    [19, 31], [13, 34], [-13, 34], [-19, 31], [-22, 19], [-18, 4], [-19, -17]],
    gradient(ctx, -20, -10, 19, 22, color.dark, color.mid, color.shade), color.light + '85');
  polygon(ctx, [[-13, -29], [13, -29], [15, -17], [10, -10], [-10, -10], [-15, -17]],
    gradient(ctx, 0, -30, 0, -10, color.light, color.mid, color.dark));
  polygon(ctx, [[-13, -14], [13, -14], [11, 1], [8, 7], [-8, 7], [-11, 1]],
    gradient(ctx, -10, -16, 9, 10, '#95b8df', '#273451', '#090b1d'), color.shade);
  polygon(ctx, [[-8, -12], [5, -12], [-1, -2], [-10, 1]], '#e6f4ff42');

  polygon(ctx, [[-8, 7], [8, 7], [11, 19], [-11, 19]],
    gradient(ctx, 0, 5, 0, 23, color.light, color.mid, color.dark));
  polygon(ctx, [[-11, 18], [11, 18], [15, 27], [-15, 27]], '#151d35', color.shade);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    polygon(ctx, [[14, -14], [17, -12], [17, 4], [14, 12], [11, 6]], color.light + '7a');
    polygon(ctx, [[16, 10], [20, 18], [17, 25], [12, 23]], color.shade);
    polygon(ctx, [[9, -28], [14, -28], [16, -21], [11, -22]], '#f8fcff');
    polygon(ctx, [[8, 26], [18, 24], [18, 28], [8, 30]], '#ff486d');
    ctx.fillStyle = '#ffd7d1';
    ctx.fillRect(11, 26, 6, 1.2);
    ctx.restore();
  }
  ctx.fillStyle = color.light + 'ab';
  ctx.fillRect(-0.8, -31, 1.6, 13);
  ctx.fillRect(-0.8, 8, 1.6, 9);
  ctx.fillStyle = '#161728';
  ctx.fillRect(-16, 29, 32, 3);
  ctx.fillStyle = color.dark;
  ctx.fillRect(-15, 32, 30, 2);
  ctx.restore();
}

function drawObject(ctx, kind, x, y, scale, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  if (kind === 'fuel') {
    const pulse = 0.88 + 0.12 * Math.cos(time * 6 + x * 0.06);
    ctx.scale(pulse, pulse);
    glow(ctx, 0, 1, 30, '#ffbc455e');
    ctx.fillStyle = gradient(ctx, 0, -19, 0, 19, '#98703a', '#5e381d', '#22192a');
    ctx.strokeStyle = COLORS.fuel;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#fff6b0a0';
    ctx.beginPath();
    ctx.arc(0, 0, 12, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    polygon(ctx, [[1, -9], [-6, 2], [-1, 2], [-2, 9], [7, -2], [2, -2]], '#fff2ad');
  } else {
    glow(ctx, 0, 3, 36, '#ff633a52');
    polygon(ctx, [[-24, -7], [24, -7], [28, 13], [-28, 13]], '#110c1b');
    polygon(ctx, [[-23, -11], [23, -11], [25, 5], [-25, 5]],
      gradient(ctx, 0, -11, 0, 5, '#ffb16a', '#e96043', '#8c314c'), '#ffae85', 1.5);
    for (const stripeX of [-19, -6, 7]) {
      polygon(ctx, [[stripeX + 6, -9], [stripeX + 12, -9], [stripeX + 4, 3], [stripeX - 2, 3]], '#351e31');
    }
    ctx.fillStyle = '#ffd3a8';
    ctx.fillRect(-23, -8, 2.5, 9);
    ctx.fillRect(21, -8, 2.5, 9);
    ctx.fillStyle = '#75304b';
    ctx.fillRect(-19, 5, 38, 5);
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = W * 2;
    this.backdrop.height = H * 2;
    const bg = this.backdrop.getContext('2d', { alpha: false });
    bg.scale(2, 2);
    this.photo = new Image();
    this.photo.addEventListener('load', () => drawBackdrop(bg, this.photo));
    drawBackdrop(bg, this.photo);
    this.photo.src = './assets/bg.jpg';
    this.time = 0;
    this.roadTime = 0;
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.resize();
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(bounds.width * ratio));
    this.canvas.height = Math.max(1, Math.round(bounds.height * ratio));
  }

  react(event) {
    const { type, side, x } = event;
    if (type === 'start') {
      this.particles.length = 0;
      this.popups.length = 0;
      this.shake = 0;
      this.roadTime = 0;
      return;
    }

    const color = type === 'fuel' ? COLORS.fuel : type === 'barrier' || type === 'miss' ? COLORS.hazard : paints[side]?.mid;
    const isShift = type === 'shift';
    const isWin = type === 'win';
    const count = this.reducedMotion.matches ? 0 : isWin ? 48 : isShift ? 7 : 25;
    for (let index = 0; index < count; index++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 35 + Math.random() * (isShift ? 90 : 230);
      const life = 0.23 + Math.random() * (isWin ? 1.15 : 0.48);
      this.particles.push({
        x: isWin ? W * (0.28 + Math.random() * 0.44) : x,
        y: isWin ? carY - Math.random() * 140 : carY + (isShift ? 23 : 0),
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - (isWin ? 100 : 20),
        life, max: life, size: 1 + Math.random() * 3,
        color: isWin ? [COLORS.fuel, COLORS.cyan.mid, COLORS.pink.mid][index % 3] : color,
      });
    }
    if (type === 'fuel') this.popups.push({ x, y: carY - 34, life: 0.83, ...event });
    if (type === 'barrier' || type === 'miss') this.shake = type === 'barrier' ? 11 : 5;
  }

  draw(game, dt) {
    const { ctx, canvas } = this;
    const title = game.phase === 'title';
    const moving = title || game.phase === 'playing';
    const reduced = this.reducedMotion.matches;
    const animationStep = game.phase === 'paused' ? 0 : dt;
    this.time += animationStep;
    if (moving && (!title || !reduced)) this.roadTime += dt * (title ? 3.1 : game.stage.speed / 28);
    this.shake = Math.max(0, this.shake - dt * 37);
    this.particles = this.particles.filter((spark) => spark.life > 0);
    this.popups = this.popups.filter((popup) => popup.life > 0);

    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, W, H);
    ctx.save();
    if (this.shake && !reduced) ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake * 0.5);
    drawRoad(ctx, this.roadTime);
    if (title) {
      drawObject(ctx, 'fuel', roadX(lanes[0][1], 428), 428, 0.72, this.time);
      drawObject(ctx, 'barrier', roadX(lanes[1][0], 443), 443, 0.70, this.time);
      drawObject(ctx, 'fuel', roadX(lanes[1][1], 382), 382, 0.46, this.time);
    } else {
      for (let index = game.objects.length - 1; index >= 0; index--) {
        const object = game.objects[index];
        if (object.resolved) continue;
        const depth = 1 + (game.elapsed - object.time) / game.stage.sight;
        if (depth < 0 || depth > 1.15) continue;
        const y = projectY(depth);
        const scale = 0.2 + 0.8 * depth;
        drawObject(ctx, object.kind, roadX(lanes[object.side][object.lane], y), y, scale, this.time);
      }
    }

    const guide = title ? 508 : carY;
    for (const [side, car] of game.cars.entries()) {
      const displayCar = title ? { x: car.x, tilt: side === 0 ? -0.075 : 0.075 } : car;
      drawCar(ctx, displayCar, paints[side], guide + (title && side === 1 ? 12 : 0), reduced ? 0 : this.time);
    }

    for (const spark of this.particles) {
      spark.life -= animationStep;
      spark.x += spark.vx * animationStep;
      spark.y += spark.vy * animationStep;
      spark.vy += animationStep * 160;
      ctx.globalAlpha = Math.max(0, spark.life / spark.max);
      ctx.fillStyle = spark.color;
      ctx.fillRect(spark.x, spark.y, spark.size, spark.size * 1.7);
    }
    ctx.textAlign = 'center';
    ctx.shadowColor = '#100a22';
    ctx.shadowBlur = 6;
    for (const popup of this.popups) {
      popup.life -= animationStep;
      popup.y -= reduced ? 0 : 32 * animationStep;
      ctx.globalAlpha = Math.max(0, Math.min(1, popup.life * 3));
      ctx.font = '800 16px system-ui, sans-serif';
      ctx.fillStyle = COLORS.fuel;
      ctx.fillText('+' + popup.points, popup.x, popup.y);
      if (popup.combo > 1) {
        ctx.font = '800 9px system-ui, sans-serif';
        ctx.fillStyle = '#fff4d7';
        ctx.fillText(popup.combo + '× COMBO', popup.x, popup.y + 15);
      }
    }
    ctx.restore();
  }
}
