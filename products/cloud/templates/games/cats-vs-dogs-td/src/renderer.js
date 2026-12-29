import { FIELD, PALETTE } from './config.js';
import { clamp, makeShot, shotPoint } from './game.js';

const { width: W, height: H, fenceZ } = FIELD;
const TWO_PI = Math.PI * 2;
const shadow = '#243e2c38';

function ellipse(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TWO_PI);
  ctx.fillStyle = fill;
  ctx.fill();
}

function shape(ctx, color, points, border, lineWidth = 2) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) {
    if (point.length === 2) ctx.lineTo(...point);
    else ctx.bezierCurveTo(...point);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (border) {
    ctx.lineJoin = 'round';
    ctx.strokeStyle = border;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function stroke(ctx, color, width, draw) {
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  draw(ctx);
  ctx.stroke();
}

function gradient(ctx, y1, y2, ...colors) {
  const paint = ctx.createLinearGradient(0, y1, 0, y2);
  colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
  return paint;
}

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function flower(ctx, x, y, size, color) {
  stroke(ctx, '#548054', size * 0.23, c => {
    c.moveTo(x - size * 0.38, y + size * 1.9); c.quadraticCurveTo(x - 1, y + size, x, y);
  });
  for (let i = 0; i < 5; i++) {
    const a = i * TWO_PI / 5;
    ellipse(ctx, x + Math.cos(a) * size * 0.56, y + Math.sin(a) * size * 0.56, size * 0.49, size * 0.32, color, a);
  }
  ellipse(ctx, x, y, size * 0.39, size * 0.37, '#f4bb54');
}

function bush(ctx, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 0, 9, 56, 11, shadow);
  const fill = gradient(ctx, -40, 7, '#bbd979', '#719959', '#496f4d');
  ellipse(ctx, -28, -5, 26, 22, fill);
  ellipse(ctx, 4, -17, 29, 30, fill);
  ellipse(ctx, 31, -3, 24, 21, fill);
  for (let i = 0; i < 8; i++) {
    ellipse(ctx, i * 11 - 38, -11 - Math.sin(i / 7 * Math.PI) * 19, 5, 2, '#e7f2a066', -0.55);
  }
  ctx.restore();
}

function kennel(ctx, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 3, 6, 46, 10, shadow);
  shape(ctx, '#ad6349', [[20, -50], [52, -41], [52, -6], [20, 1]]);
  shape(ctx, gradient(ctx, -50, 3, '#f5b273', '#c58050'), [[-35, -48], [-3, -76], [24, -48], [24, 2], [-35, 2]], '#8a543f');
  shape(ctx, '#4d3b3e', [[-18, 2], [-18, -23], [-17, -40, 7, -40, 10, -22], [10, 2]]);
  shape(ctx, '#ad5149', [[-5, -81], [26, -76], [60, -44], [22, -46]], '#784447');
  stroke(ctx, '#ffac79', 7, c => { c.moveTo(-41, -47); c.lineTo(-5, -80); c.lineTo(26, -48); });
  stroke(ctx, '#facc91', 2, c => { c.moveTo(-39, -49); c.lineTo(-5, -80); });
  ellipse(ctx, -5, -51, 6, 3.3, '#fff0bf');
  ctx.restore();
}

function pot(ctx, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 2, 3, 35, 8, shadow);
  for (const [dx, dy, a] of [[-15, -29, .7], [13, -26, -.6], [-17, -45, .8], [17, -43, -.7], [0, -52, 1.4]]) {
    ellipse(ctx, dx, dy, 16, 7, gradient(ctx, dy - 8, dy + 8, '#c8df79', '#51895a'), a);
  }
  stroke(ctx, '#608152', 3, c => { c.moveTo(1, -18); c.quadraticCurveTo(-6, -38, 1, -53); });
  shape(ctx, gradient(ctx, -26, 2, '#efac72', '#aa6348'), [[-24, -24], [24, -24], [17, -1], [10, 5, -10, 5, -17, -1]], '#905741');
  ellipse(ctx, 0, -24, 26, 6, '#df9671');
  ellipse(ctx, 0, -25, 20, 3, '#7b6247');
  ctx.restore();
}

function yard(ctx) {
  shape(ctx, gradient(ctx, 170, H, '#b6d588', '#9dbb68', '#618f5e', '#41664f'), [
    [0, 224], [76, 167, 142, 201, 199, 221], [266, 255, 325, 170, 390, 204], [W, H], [0, H],
  ]);
  shape(ctx, '#e1e5a657', [[358, 204], [343, 248, 228, 280, 217, 359], [151, 438, 123, 553, 168, 694], [2, 694],
    [-44, 514, 74, 447, 192, 354], [226, 288, 287, 256, 337, 203]]);
  shape(ctx, '#dbe6a249', [[0, 262], [71, 216, 144, 235, 187, 260], [88, 249, 42, 287, 0, 291]]);
  shape(ctx, '#42795038', [[390, 352], [273, 388, 264, 453, 390, 473]]);
  shape(ctx, '#d2e69a35', [[10, 484], [111, 469, 166, 539, 276, 542], [148, 540, 61, 497, 0, 530]]);
  const random = seeded(322);
  for (let i = 0; i < 420; i++) {
    const x = random() * W;
    const y = 232 + random() * 465;
    const size = 0.5 + random() * (y / 145);
    if (i % 30 === 0) flower(ctx, x, y, size * .86, i % 60 ? '#fff1be' : '#ffd1a0');
    else ellipse(ctx, x, y, size, size * .28, i % 2 ? '#e9fbb24c' : '#385f4638', -0.32);
  }
  bush(ctx, -8, 229, .8);
  bush(ctx, 61, 208, .68);
  bush(ctx, 124, 213, .5);
  bush(ctx, 383, 219, .95);
  kennel(ctx, 333, 227);
  pot(ctx, 28, 413, 1.04);
  pot(ctx, 369, 450, 1.18);
  bush(ctx, -9, 538, .78);
  bush(ctx, 395, 555, .9);
  for (const [x, y, size, color] of [[14, 478, 6, '#fcf0b8'], [33, 489, 4, '#f8ab8c'], [365, 501, 5, '#fff1c4'],
    [348, 517, 4, '#ef9f7c'], [27, 552, 5, '#ffdca0'], [379, 559, 6, '#fef0bf']]) flower(ctx, x, y, size, color);
}

function fence(ctx, height) {
  const base = fenceZ;
  shape(ctx, shadow, [[0, base - 9], [W, base - 9], [W, base + 18], [0, base + 15]]);
  const top = base - height;
  for (let i = 0; i < 18; i++) {
    const x = i * 24 - 12;
    const y = top + [1, 3, 0, 4, 2][i % 5];
    const fill = gradient(ctx, y, base + 2, i % 3 ? '#f9cd91' : '#f6bc79', '#d69861', '#ab704e');
    shape(ctx, fill, [[x, base - 1], [x, y + 8], [x + 10, y], [x + 20, y + 8], [x + 20, base + 1]], '#90654a', 1.4);
    stroke(ctx, '#fff1b486', 1.2, c => { c.moveTo(x + 3, base - 8); c.lineTo(x + 3, y + 10); c.lineTo(x + 10, y + 4); });
  }
  for (const y of [top + 23, base - 13]) {
    ctx.fillStyle = gradient(ctx, y, y + 8, '#ffd59d', '#bf8658', '#956141');
    ctx.fillRect(0, y, W, 8);
    for (let x = 22; x < W; x += 47) ellipse(ctx, x, y + 4, 1.65, 1.65, '#8f6047');
  }
  for (const x of [43, 194, 346]) {
    const y = top - 8;
    shape(ctx, gradient(ctx, y, base + 5, '#ffe1a8', '#d79b65', '#b67950'),
      [[x - 7, base + 4], [x - 7, y + 6], [x, y], [x + 8, y + 6], [x + 8, base + 4]], '#94684a', 1.8);
    stroke(ctx, '#fff1b9a0', 1.5, c => { c.moveTo(x - 4, base - 1); c.lineTo(x - 4, y + 8); c.lineTo(x, y + 4); });
  }
}

function mascot(ctx, u, scale, time, { charging, tense, hurt } = {}) {
  const cat = u.side === 'cat';
  const [light, mid, dark] = cat ? PALETTE.cat : PALETTE.dog;
  const rim = cat ? '#513d36' : '#473b38';
  const bob = hurt ? -Math.sin(hurt * 8) * 4 : Math.sin(time * 2.7 + (cat ? 0 : 2)) * 1.4;
  ctx.save();
  ctx.translate(u.x, u.z);
  ellipse(ctx, 2, 3, 39 * scale, 8 * scale, shadow);
  ellipse(ctx, 1, 1, 29 * scale, 5 * scale, '#213c2c44');
  ctx.scale((cat ? 1 : -1) * scale, scale);
  ctx.translate(0, bob);
  if (charging) ctx.rotate(-0.1);
  const tail = Math.sin(time * 4) * 5;
  stroke(ctx, rim, 15, c => { c.moveTo(-16, -17); c.quadraticCurveTo(-52, -14, -44, -42 + tail); });
  stroke(ctx, mid, 11, c => { c.moveTo(-16, -17); c.quadraticCurveTo(-52, -14, -44, -42 + tail); });
  stroke(ctx, light, 3, c => { c.moveTo(-34, -23); c.quadraticCurveTo(-46, -26, -43, -40 + tail); });
  const fur = gradient(ctx, -88, -2, light, mid, dark);
  shape(ctx, fur, [[-23, -6], [-33, -24, -23, -49, 0, -46], [24, -48, 34, -21, 26, -5], [17, 4, -11, 4, -23, -6]], rim, 2.4);
  ellipse(ctx, 4, -19, 19, 17, cat ? '#ffda9b' : '#d9a776');
  for (const x of [-15, 17]) {
    ellipse(ctx, x, -4, 15, 7, rim);
    ellipse(ctx, x, -5, 13, 6, mid);
    stroke(ctx, dark, 1.2, c => { c.moveTo(x + 3, -4); c.lineTo(x + 3, -1); });
  }
  if (cat) {
    shape(ctx, fur, [[-34, -62], [-39, -78, -44, -96, -34, -99], [-23, -98, -16, -88, -11, -85],
      [0, -89, 10, -90, 20, -86], [30, -99, 38, -100, 41, -93], [46, -84, 41, -71, 39, -64],
      [48, -44, 29, -31, 8, -31], [-19, -29, -40, -41, -34, -62]], rim, 2.5);
    shape(ctx, '#e59989', [[-33, -77], [-36, -85, -37, -93, -32, -93], [-27, -92, -23, -86, -21, -83]]);
    shape(ctx, '#e59989', [[25, -84], [33, -93, 38, -95, 38, -89], [38, -85, 36, -80, 36, -76]]);
    stroke(ctx, '#b56445', 2.6, c => {
      c.moveTo(-4, -86); c.lineTo(0, -76); c.moveTo(3, -86); c.lineTo(6, -78); c.moveTo(10, -85); c.lineTo(12, -76);
    });
  } else {
    shape(ctx, fur, [[-34, -63], [-37, -79, -22, -92, 2, -89], [25, -91, 40, -78, 41, -59],
      [45, -40, 28, -31, 4, -31], [-23, -30, -40, -45, -34, -63]], rim, 2.5);
    const ears = gradient(ctx, -88, -43, '#986a56', '#63443e', '#49383a');
    shape(ctx, ears, [[-19, -87], [-39, -91, -47, -74, -46, -53], [-44, -41, -34, -38, -28, -51],
      [-24, -62, -27, -75, -19, -87]], rim);
    shape(ctx, ears, [[26, -85], [40, -93, 52, -74, 48, -55], [47, -47, 40, -43, 37, -54],
      [36, -65, 35, -76, 26, -85]], rim);
    ellipse(ctx, -5, -67, 14, 15, '#76504355', -.12);
  }
  ellipse(ctx, 15, -48, 23, 13, cat ? '#fff0cc' : '#eac397', -0.07);
  ellipse(ctx, -17, -52, 7, 3, cat ? '#ed8e75' : '#a3604d');
  const blink = (time + (cat ? 0 : 1.6)) % 5.1 > 4.92;
  for (const [x, y] of [[-7, -64], [21, -64]]) {
    if (blink || hurt) {
      stroke(ctx, rim, 2.25, c => { c.moveTo(x - 4, y); c.quadraticCurveTo(x, y + 3, x + 4, y); });
    } else {
      ellipse(ctx, x, y, 6, 7.5, '#fff2ce');
      ellipse(ctx, x + 2, y + 1, 3.7, 5.7, cat ? '#284e46' : '#442f34');
      ellipse(ctx, x + 3, y - 1.5, 1.45, 1.6, '#fff9e9');
    }
  }
  ellipse(ctx, 9, -53, cat ? 4.3 : 6.2, cat ? 3 : 4, cat ? '#aa615b' : '#59403b');
  ellipse(ctx, 10, -54, 1.6, .8, '#ffe6bd');
  stroke(ctx, rim, 1.6, c => { c.moveTo(9, -50); c.quadraticCurveTo(14, -42, 20, -48); });
  if (cat) stroke(ctx, '#6b5046', 1.1, c => {
    c.moveTo(-17, -50); c.lineTo(-31, -54); c.moveTo(-17, -47); c.lineTo(-32, -46);
    c.moveTo(30, -50); c.lineTo(42, -53); c.moveTo(31, -47); c.lineTo(42, -46);
  });
  shape(ctx, cat ? '#387f71' : '#cc634b', [[-22, -37], [-8, -29, 14, -31, 27, -37], [24, -24], [11, -20, -6, -22, -20, -29]], rim, 1.7);
  ellipse(ctx, 12, -23, 6, 6, '#a26541');
  ellipse(ctx, 12, -24, 4.5, 4.5, '#ffdc7b');
  if (tense || charging) projectile(ctx, cat ? -21 : -24, -28, cat ? 'cat' : 'dog', cat ? 'tin' : null, -0.5, .85);
  ctx.restore();
}

function projectile(ctx, x, y, owner, item, angle, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  if (owner === 'dog') {
    shape(ctx, gradient(ctx, -10, 10, '#fff0b8', '#ce925e'), [[-8, -3], [-18, -13, -21, 0, -14, 1], [-19, 10, -8, 13, -6, 4],
      [7, 4], [12, 13, 21, 7, 15, 0], [21, -9, 10, -12, 7, -4]], '#8e6346', 1.5);
  } else if (item === 'tin') {
    shape(ctx, gradient(ctx, -9, 10, '#ffeb8c', '#f7944e', '#b95a48'), [[-11, -6], [10, -6], [12, 5], [6, 10, -9, 9, -12, 5]], '#744938', 1.5);
    ellipse(ctx, -1, -6, 11, 4, '#ffe299');
    ellipse(ctx, 1, -6, 5, 1.7, '#b78256');
  } else {
    ellipse(ctx, 0, 0, 9, 9, item === 'sock' ? '#4f847b' : '#a9554f');
    ellipse(ctx, 0, -1, 8, 8, gradient(ctx, -8, 8, item === 'sock' ? '#b0ffdc' : '#ffd297', item === 'sock' ? '#56bba2' : '#f4906d', item === 'sock' ? '#45827d' : '#c45f62'));
    stroke(ctx, item === 'sock' ? '#e8ffe5' : '#ffe1ab', 1.2, c => {
      c.moveTo(-6, 1); c.quadraticCurveTo(-1, -5, 5, -4); c.moveTo(-5, 5); c.quadraticCurveTo(1, -1, 7, -1);
    });
  }
  ctx.restore();
}

export class SiegeRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.time = 0;
    this.clear();
    this.cachedYard = document.createElement('canvas');
    this.cachedYard.width = W * 2;
    this.cachedYard.height = H * 2;
    const ctx = this.cachedYard.getContext('2d');
    ctx.scale(2, 2);
    yard(ctx);
  }

  clear() {
    this.particles = [];
    this.popups = [];
    this.hurt = { cat: 0, dog: 0 };
    this.shake = 0;
  }

  react(event) {
    if (event.type !== 'impact' && event.type !== 'heal') return;
    const color = event.type === 'heal' ? PALETTE.mint : event.hit ? PALETTE.gold : '#fff1c0';
    const y = event.z - (event.h || 0);
    const x = clamp(event.x, 12, W - 12);
    const life = event.direct ? 0.88 : 0.65;
    for (let i = 0; i < (event.hit ? 28 : 16); i++) {
      this.particles.push({ x, y, vx: (Math.random() - .5) * 205, vy: -30 - Math.random() * 133,
        life: life * (.5 + Math.random() * .5), max: life, size: 1.8 + Math.random() * 4.5, color, star: i % 4 === 0 });
    }
    this.popups.push({ x: clamp(x, 67, W - 67), y: y - (event.hit ? 64 : 28), life: .95, color, text: event.text, points: event.points });
    if (event.target) this.hurt[event.target] = .44;
    if (event.hit) this.shake = event.direct ? 6 : 3;
  }

  draw(game, dt) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 21);
    for (const side of ['cat', 'dog']) this.hurt[side] = Math.max(0, this.hurt[side] - dt);
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, H, '#81b4b2', '#d4ebae', '#527b58');
    ctx.fillRect(0, 0, W, H);
    if (this.background.complete && this.background.naturalWidth) {
      const scale = Math.max(W / this.background.naturalWidth, H / this.background.naturalHeight);
      const w = this.background.naturalWidth * scale;
      const h = this.background.naturalHeight * scale;
      ctx.drawImage(this.background, (W - w) / 2, (H - h) / 2, w, h);
    }
    ctx.save();
    const shakeX = Math.sin(this.time * 89) * this.shake;
    const shakeY = Math.cos(this.time * 71) * this.shake * .48;
    ctx.translate(shakeX, shakeY);
    ctx.drawImage(this.cachedYard, 0, 0, W, H);
    const title = game.phase === 'title';
    const point = game.shot && shotPoint(game.shot, game.shot.t);
    if (point) ellipse(ctx, point.x, point.z, 8 + point.h / 25, 3, '#27443350');
    if (!title) mascot(ctx, game.dog, .92, this.time, { tense: game.turn === 'counter', hurt: this.hurt.dog });
    fence(ctx, game.stage.fence);
    if (title) {
      mascot(ctx, { side: 'cat', x: 85, z: 568 }, 1.27, this.time, { tense: true });
      mascot(ctx, { side: 'dog', x: 305, z: 574 }, 1.23, this.time, { tense: true });
      const wave = this.time * 2;
      projectile(ctx, 195 + Math.cos(wave) * 22, 527 + Math.sin(wave) * 11, 'cat', null, wave, 1.15);
    } else {
      mascot(ctx, game.cat, 1.13, this.time, { charging: game.turn === 'charge', hurt: this.hurt.cat });
      if (game.turn === 'charge') {
        const shot = makeShot(game.cat, game.dog, game.power, game.wind, game.armed);
        const calibrated = game.armed === 'sock';
        for (let t = .105; t < (calibrated ? 1.5 : .42); t += .06) {
          const dot = shotPoint(shot, t);
          if (dot.h <= 0) break;
          ellipse(ctx, dot.x, dot.z - dot.h, 3.6 - Math.min(2.1, t * 1.6), 3.6 - Math.min(2.1, t * 1.6),
            calibrated ? '#bcffe1' : '#fff0b7');
        }
      }
    }
    if (point) {
      for (let i = 6; i >= 1; i--) {
        const prev = shotPoint(game.shot, Math.max(0, game.shot.t - i * .023));
        ctx.globalAlpha = (7 - i) / 10;
        ellipse(ctx, prev.x, prev.z - prev.h, (7 - i) * .77, (7 - i) * .77, game.shot.owner === 'cat' ? '#ffe6a0' : '#fbb88b');
      }
      ctx.globalAlpha = 1;
      projectile(ctx, point.x, point.z - point.h, game.shot.owner, game.shot.item, game.shot.t * 10);
    }
    for (let i = 0; i < 20; i++) {
      const x = (i * 93.33 + this.time * (5 + Math.abs(game.wind) * .13)) % (W + 20) - 10;
      const y = 139 + (i * 69.23 % 415) + Math.sin(this.time * 1.3 + i) * 7;
      ellipse(ctx, x, y, i % 3 ? 1.6 : 2.3, 1.15, i % 3 ? '#fff5b875' : '#fcffccac', -.7);
    }
    this.drawEffects(dt);
    ctx.restore();
    ctx.fillStyle = gradient(ctx, 537, H, '#16342e00', '#14382e8f', '#122d26ec');
    ctx.fillRect(0, 537, W, H - 537);
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    this.particles = this.particles.filter(p => {
      p.life -= dt;
      if (p.life <= 0) return false;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 245 * dt;
      ctx.globalAlpha = p.life / p.max;
      if (p.star) shape(ctx, p.color, [[p.x - p.size, p.y], [p.x, p.y - p.size * 1.6], [p.x + p.size, p.y], [p.x, p.y + p.size * 1.6]]);
      else ellipse(ctx, p.x, p.y, p.size, p.size * .7, p.color, .5);
      return true;
    });
    this.popups = this.popups.filter(p => {
      p.life -= dt;
      if (p.life <= 0) return false;
      p.y -= dt * 31;
      ctx.globalAlpha = Math.min(1, p.life * 4);
      ctx.font = '900 18px system-ui';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = PALETTE.ink;
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
      if (p.points > 0) {
        const label = '+' + p.points + ' PTS';
        ctx.font = '850 11px system-ui';
        ctx.strokeText(label, p.x, p.y + 15);
        ctx.fillText(label, p.x, p.y + 15);
      }
      return true;
    });
    ctx.globalAlpha = 1;
  }
}
