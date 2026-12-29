import { RULES, VIEW } from './config.js';

const { width: W, height: H, lanes, riderX } = VIEW;
const colors = {
  gold: '#ffd76a', cream: '#fff3cd', lime: '#dbff8e', ink: '#243728',
  deep: '#193627', brown: '#543626', cyan: '#a3ffe0', danger: '#ff7555',
};
const laneMetrics = [0.88, 0.97, 1.05];
const pxPerMeter = 10.8;
const hash = (value) => {
  const wave = Math.sin(value * 127.1 + 78.233) * 43758.5453;
  return wave - Math.floor(wave);
};

function polygon(ctx, color, ...points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath();
  ctx.fill();
}

function line(ctx, color, width, ...points) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.stroke();
}

function ellipse(ctx, color, x, y, w, h) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, w, h, 0, 0, 2 * Math.PI);
  ctx.fill();
}

function round(ctx, color, x, y, w, h, radius) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
}

function gradient(ctx, x1, y1, x2, y2, ...colors) {
  const ramp = ctx.createLinearGradient(x1, y1, x2, y2);
  colors.forEach((color, index) => ramp.addColorStop(index / (colors.length - 1), color));
  return ramp;
}

function tree(ctx, x, y, size, color, light) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  polygon(ctx, color, -5, 2, 5, 2, 4, -86, -3, -86);
  polygon(ctx, color, 0, -135, 21, -96, 13, -98, 35, -58, 24, -62, 51, -19, 26, -26, 35, -12, -36, -15, -25, -25, -51, -18, -23, -62, -35, -58, -13, -99, -21, -96);
  polygon(ctx, light, 0, -128, -8, -96, 9, -100, 0, -88, -18, -62, 6, -67, -10, -38, -29, -26, -12, -61, -24, -57);
  ctx.restore();
}

function grass(ctx, x, y, size, color) {
  polygon(ctx, color, x - size, y, x - size * 1.25, y - size * 0.78, x - size * 0.28, y - size * 0.3,
    x + size * 0.06, y - size * 1.12, x + size * 0.35, y - size * 0.3,
    x + size * 1.25, y - size * 0.7, x + size * 0.72, y);
}

function rushMark(ctx, x, y, color, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  polygon(ctx, color, -12, -8, -5, -8, 5, 0, -5, 8, -12, 8, -2, 0);
  polygon(ctx, color, 1, -8, 8, -8, 18, 0, 8, 8, 1, 8, 11, 0);
  ctx.restore();
}

function drawCrate(ctx) {
  round(ctx, '#301f20', -28, -50, 57, 52, 5);
  polygon(ctx, '#986243', -27, -48, -15, -57, 37, -57, 27, -48);
  polygon(ctx, '#61382d', 27, -48, 37, -57, 37, -10, 27, 1);
  round(ctx, gradient(ctx, 0, -48, 0, 0, '#da9853', '#905038'), -26, -48, 53, 49, 4);
  round(ctx, '#774227', -20, -42, 41, 37, 3);
  for (let slat = 0; slat < 3; slat++) {
    round(ctx, slat % 2 ? '#b5723c' : '#c08446', -18, -40 + slat * 11, 37, 10, 2);
  }
  polygon(ctx, '#e8b36d', -21, -37, -14, -44, 23, -11, 17, -5);
  polygon(ctx, '#d09254', -22, -12, 14, -43, 22, -36, -16, -4);
  line(ctx, '#ffdc98', 2, -22, -47, 23, -47);
  for (const x of [-22, 22]) {
    ellipse(ctx, '#553629', x, -42, 2, 2);
    ellipse(ctx, '#553629', x, -6, 2, 2);
  }
}

function drawBarrier(ctx) {
  polygon(ctx, '#3b2b29', -37, 0, -26, -57, 20, -57, 39, 0);
  polygon(ctx, '#9d6550', -26, -57, -14, -65, 27, -65, 20, -57);
  polygon(ctx, '#63463b', 20, -57, 27, -65, 47, -7, 39, 0);
  polygon(ctx, gradient(ctx, 0, -56, 0, 0, '#e58c61', '#93563d'), -26, -55, 19, -55, 37, -3, -35, -3);
  round(ctx, '#482f2c', -24, -42, 49, 27, 5);
  for (let i = 0; i < 3; i++) {
    const x = -24 + i * 17;
    polygon(ctx, '#fbc367', x, -19, x + 13, -39, x + 22, -39, x + 9, -19);
  }
  line(ctx, '#ffb48e', 2, -21, -55, 17, -55);
}

function drawBeam(ctx, time) {
  for (const x of [-37, 37]) {
    round(ctx, '#2e3333', x - 8, -74, 16, 76, 4);
    round(ctx, '#68746a', x - 6, -68, 6, 65, 2);
    round(ctx, '#d56f52', x - 11, -78, 22, 20, 3);
    round(ctx, '#ffd278', x - 6, -74, 12, 4, 2);
  }
  const pulse = Math.sin(time * 12) * 0.1 + 0.83;
  ctx.save();
  ctx.globalAlpha = pulse;
  round(ctx, '#ff773c30', -49, -73, 98, 24, 10);
  round(ctx, '#ff824c', -40, -64, 80, 8, 4);
  round(ctx, '#fff1af', -37, -62, 74, 3, 2);
  ctx.restore();
}

function drawBoost(ctx, time) {
  const y = -42 + Math.sin(time * 5) * 5;
  ellipse(ctx, '#e0ff8250', 0, y, 31, 31);
  polygon(ctx, '#237857', 0, y - 26, 24, y - 12, 24, y + 13, 0, y + 28, -24, y + 13, -24, y - 12);
  polygon(ctx, '#c4fb80', 0, y - 25, 21, y - 12, 21, y + 11, 0, y + 25, -21, y + 11, -21, y - 12);
  polygon(ctx, gradient(ctx, 0, y - 22, 0, y + 22, '#affb70', '#298e60'), 0, y - 21, 17, y - 10, 17, y + 10, 0, y + 21, -17, y + 10, -17, y - 10);
  polygon(ctx, '#fff9cd', 4, y - 17, -11, y + 2, -2, y + 2, -7, y + 17, 12, y - 3, 2, y - 3);
  ellipse(ctx, '#fffad5', 12, y - 13, 3, 2);
}

function boot(ctx, hipX, hipY, kneeX, kneeY, footX, footY, far) {
  line(ctx, '#293d3a', 15, hipX, hipY, kneeX, kneeY, footX, footY);
  line(ctx, far ? '#3f6057' : '#6b8c72', 5, hipX, hipY - 2, kneeX, kneeY - 2, footX, footY - 5);
  line(ctx, '#693c2a', 16, footX, footY - 2, footX + 10, footY - 1);
  line(ctx, far ? '#d68540' : '#ffbc58', 9, footX, footY - 4, footX + 11, footY - 4);
  line(ctx, '#ffe2a0', 3, footX + 3, footY - 6, footX + 11, footY - 6);
}

function runner(ctx, x, y, scale, time, pose) {
  const stride = Math.sin(time * 20);
  const bounce = pose.air || pose.slide ? 0 : Math.cos(time * 40) * 2;
  const swing = pose.air ? 0.7 : stride;
  ctx.save();
  ctx.translate(x, y + bounce);
  ctx.scale(scale, scale);
  if (pose.slide) {
    ctx.translate(5, -1);
    ctx.rotate(-0.61);
    ctx.translate(0, 2);
    ctx.scale(1.03, 0.72);
  }

  line(ctx, '#492e2a', 13, 5, -68, 23 + swing * 9, -53, 39 + swing * 9, -60);
  line(ctx, '#d67936', 7, 9, -65, 23 + swing * 9, -54, 34 + swing * 9, -58);
  boot(ctx, -5, -43, -12 - swing * 18, -22, -14 - swing * 28, pose.air ? -15 : -4, true);
  boot(ctx, 0, -42, -4 + swing * 21, -22, -6 + swing * 26, pose.air ? -8 : -3, false);

  const flutter = Math.sin(time * 16) * 9;
  polygon(ctx, '#9f482c', -2, -72, -27, -67, -50, -69 + flutter, -92, -54 + flutter, -69, -52 + flutter, -83, -39 + flutter, -44, -52, -14, -56);
  polygon(ctx, '#f47a3e', -6, -71, -32, -63, -54, -65 + flutter, -92, -54 + flutter, -61, -56 + flutter, -44, -57, -13, -61);
  line(ctx, '#ffc263', 2, -79, -55 + flutter, -54, -62 + flutter, -32, -61);

  polygon(ctx, '#492d28', 1, -78, 25, -71, 29, -60, 11, -40, -14, -40, -18, -53, -9, -74);
  polygon(ctx, gradient(ctx, -10, -75, 21, -40, '#ffd071', '#f49b43', '#b9512c'), 0, -75, 22, -69, 25, -59, 9, -43, -12, -43, -14, -53, -8, -70);
  polygon(ctx, '#ffe89b', 4, -73, 20, -67, 18, -61, 7, -63, -2, -59, -8, -63);
  line(ctx, '#794632', 6, -13, -45, 8, -45);
  round(ctx, '#c0ff8b', -5, -48, 10, 6, 2);
  line(ctx, '#63332a', 14, -7, -67, -19 - swing * 9, -55, -5 - swing * 13, -49);
  line(ctx, '#f29447', 8, -8, -68, -19 - swing * 9, -56, -7 - swing * 13, -50);
  ellipse(ctx, '#ffd080', -5 - swing * 13, -49, 6, 5);

  ellipse(ctx, '#402d27', 16, -85, 21, 19);
  ellipse(ctx, gradient(ctx, 1, -105, 20, -66, '#ffe197', '#ed9248', '#9d4d2f'), 16, -87, 20, 17);
  polygon(ctx, '#f6c383', 12, -80, 36, -84, 37, -75, 28, -69, 12, -73);
  polygon(ctx, '#8b482e', 5, -99, 15, -103, 28, -102, 35, -96, 23, -95, 17, -98, 11, -91);
  line(ctx, '#ffdc86', 3, 4, -96, 15, -100, 24, -99);
  polygon(ctx, '#243c33', 3, -91, 37, -94, 42, -89, 35, -79, 18, -79, 9, -83, 3, -83);
  polygon(ctx, gradient(ctx, 13, -93, 29, -79, '#f0ff94', '#8bda71', '#369169'), 12, -89, 37, -91, 38, -88, 32, -82, 19, -82);
  line(ctx, '#f7ffbb', 2, 18, -88, 28, -89, 30, -87);
  ellipse(ctx, '#b65c36', 5, -86, 6, 7);
  ellipse(ctx, '#ffd27e', 4, -88, 3, 3);
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.clock = 0;
    this.dust = 0;
    this.motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
  }

  resize() {
    const scale = Math.min(2, Math.max(0.5, this.canvas.clientWidth * (window.devicePixelRatio || 1) / W));
    this.canvas.width = Math.round(W * scale);
    this.canvas.height = Math.round(H * scale);
  }

  reset() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
    this.dust = 0;
  }

  burst(x, y, color, count, strength, shape = 'spark') {
    for (let index = 0; index < count; index++) {
      if (this.particles.length >= 280) this.particles.shift();
      const angle = Math.random() * Math.PI * 2;
      const speed = strength * (0.25 + Math.random() * 0.75);
      const life = 0.24 + Math.random() * 0.55;
      this.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 50,
        life, max: life, color, shape, size: 2 + Math.random() * 6, angle,
      });
    }
  }

  event({ type, y, award, combo }) {
    if (type === 'start') this.reset();
    const effects = {
      smash: [colors.gold, 22, 210, 5, 'chip'], pickup: [colors.lime, 24, 170, 3],
      clear: [colors.cyan, 10, 120, 0], fall: [colors.cream, 14, 170, 7],
      boost: [colors.lime, 25, 200, 4], hit: [colors.danger, 22, 210, 10],
      jump: [colors.cream, 9, 150, 0], slide: [colors.cream, 12, 125, 0],
      loss: [colors.danger, 22, 190, 8], win: [colors.gold, 45, 320, 6],
    };
    if (effects[type]) {
      const [color, count, strength, shake, shape] = effects[type];
      this.burst(riderX + 10, y - 26, color, this.motion ? count : Math.ceil(count / 3), strength, shape);
      if (this.motion) this.shake = Math.max(this.shake, shake);
    }
    if (award) {
      const label = { smash: 'CRATE SMASH', pickup: 'TURBO', clear: 'GAP CLEAR' }[type];
      this.popups.push({ x: riderX + 45, y: y - 95, life: 1.05, text: `+${award}`, label: combo > 1 ? `×${combo} COMBO` : label, color: effects[type][0] });
    }
  }

  landscape(palette, offset) {
    const c = this.ctx;
    c.fillStyle = gradient(c, 0, 0, 0, H, palette.sky, palette.haze, palette.shadow);
    c.fillRect(0, 0, W, H);
    const image = this.background;
    if (image.complete && image.naturalWidth > 0) {
      const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const dw = image.naturalWidth * scale;
      const dh = image.naturalHeight * scale;
      c.drawImage(image, (W - dw) / 2, (H - dh) * 0.43, dw, dh);
    }
    c.fillStyle = gradient(c, 0, 0, 0, H, palette.sky + '63', palette.haze + '12', palette.shadow + 'bb');
    c.fillRect(0, 0, W, H);
    const sun = c.createRadialGradient(1000, 103, 12, 1000, 103, 295);
    sun.addColorStop(0, palette.accent + '60');
    sun.addColorStop(1, palette.accent + '00');
    c.fillStyle = sun;
    c.fillRect(0, 0, W, H);

    for (let depth = 0; depth < 2; depth++) {
      const spacing = depth ? 113 : 74;
      const shift = offset * (depth ? 0.22 : 0.1);
      const start = Math.floor(shift / spacing) - 2;
      const tint = depth ? palette.shadow + 'cf' : palette.sky + 'b8';
      for (let index = start; index < start + Math.ceil(W / spacing) + 4; index++) {
        const seed = index + depth * 193;
        const x = index * spacing - shift + hash(seed + 0.2) * spacing * 0.65;
        const y = (depth ? 366 : 289) + hash(seed + 0.5) * 25;
        tree(c, x, y, (depth ? 0.82 : 0.52) + hash(seed) * 0.62, tint, palette.turf + '30');
      }
    }
    c.fillStyle = gradient(c, 0, 315, 0, H, '#19382b00', palette.shadow, '#101f1c');
    c.fillRect(0, 315, W, H - 315);
    for (let i = 0; i < 29; i++) {
      const x = ((hash(i + 61) * W - offset * (0.12 + hash(i) * 0.19)) % W + W) % W;
      const y = 60 + hash(i + 35) * 580 + Math.sin(this.clock * 1.2 + i) * 9;
      const radius = 0.75 + hash(i + 209) * 2.7;
      ellipse(c, i % 6 ? palette.accent + '92' : '#fff4c9d0', x, y, radius, radius * 0.5);
    }
  }

  ledge(left, right, y, offset, palette, lane, broken) {
    if (right - left < 1) return;
    const c = this.ctx;
    c.save();
    c.beginPath();
    c.rect(left, y - 13, right - left, 67);
    c.clip();
    c.fillStyle = gradient(c, 0, y - 9, 0, y + 55, palette.earth, '#4b4939', palette.shadow);
    c.fillRect(left, y - 9, right - left, 60);
    c.fillStyle = '#171e1880';
    c.fillRect(left, y + 15, right - left, 6);
    c.fillStyle = palette.turf;
    c.fillRect(left, y - 9, right - left, 11);
    c.fillStyle = gradient(c, 0, y - 10, 0, y + 11, palette.accent + 'af', palette.turf, '#4c6b39');
    c.fillRect(left, y - 10, right - left, 20);
    c.fillStyle = '#efffac47';
    c.fillRect(left, y - 9, right - left, 2);
    const phase = offset % 112;
    for (let x = Math.floor(left / 112) * 112 - phase - 112; x < right + 20; x += 112) {
      const seed = Math.round((x + offset) / 112) + lane * 273;
      polygon(c, '#f4d78624', x + 7, y + 7, x + 34, y + 6, x + 50, y + 25, x + 28, y + 31, x + 1, y + 23);
      polygon(c, '#121e183d', x + 52, y + 27, x + 90, y + 17, x + 105, y + 23, x + 91, y + 42, x + 59, y + 39);
      line(c, '#c7cc8950', 2, x + 8, y + 13, x + 24, y + 12, x + 34, y + 17);
      const tuft = x + 11 + 88 * hash(seed);
      grass(c, tuft, y + 2, 5 + hash(seed + 1) * 7, palette.turf);
      ellipse(c, palette.accent + 'ae', tuft + 15, y - 5, 3, 1.3);
      if (seed % 4 === 0) rushMark(c, x + 60, y + 13, palette.accent + '71', 0.56);
    }
    if (broken) {
      polygon(c, '#202e264b', right - 18, y - 6, right - 2, y - 6, right - 2, y + 50, right - 15, y + 22, right - 8, y + 14);
    }
    c.restore();
  }

  finish(x, y, palette) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    for (const dx of [-38, 38]) {
      round(c, palette.shadow, dx - 7, -98, 14, 100, 3);
      round(c, palette.turf, dx - 3, -98, 4, 95, 2);
    }
    round(c, '#fff5d0', -47, -100, 94, 23, 3);
    for (let row = 0; row < 2; row++) {
      for (let column = 0; column < 9; column++) {
        if ((column + row) % 2 === 0) round(c, '#293c31', -45 + 10 * column, -98 + row * 9, 10, 9, 0);
      }
    }
    c.restore();
  }

  track(game, lane, preview, offset) {
    const c = this.ctx;
    const y = lanes[lane];
    const palette = game.track.palette;
    const scale = laneMetrics[lane];
    const origin = preview ? 680 : riderX;
    const distance = preview ? 0 : game.z;
    const project = (z) => origin + (z - distance) * pxPerMeter * scale;
    const items = preview ? previewItems : game.track.obstacles;
    let left = -24;
    for (const item of items) {
      if (item.type !== 'gap') continue;
      const x = project(item.z);
      const end = project(item.z + item.width);
      if (end < left || x > W + 24) continue;
      this.ledge(left, x, y, offset, palette, lane, true);
      c.fillStyle = gradient(c, 0, y - 9, 0, y + 53, '#141f1dcc', '#121f243b');
      c.fillRect(x, y - 9, end - x, 62);
      line(c, palette.accent + '85', 2, x - 2, y - 8, x - 2, y + 12);
      line(c, palette.accent + '85', 2, end + 2, y - 8, end + 2, y + 12);
      left = end;
    }
    this.ledge(left, W + 24, y, offset, palette, lane, false);

    if (!preview && Math.abs(project(game.track.length) - W / 2) < W / 2 + 80) {
      this.finish(project(game.track.length), y, palette);
    }
    items.forEach((item, index) => {
      if (item.lane !== lane) return;
      if (!preview && game.collected.has(index)) return;
      const x = project(item.z);
      if (x < -75 || x > W + 75) return;
      c.save();
      c.translate(x, y - 6);
      c.scale(scale, scale);
      ellipse(c, '#17251f6e', 0, 5, 37, 8);
      if (item.type === 'crate') drawCrate(c);
      if (item.type === 'boost') drawBoost(c, this.clock + item.z);
      if (item.type === 'barrier') drawBarrier(c);
      if (item.type === 'beam') drawBeam(c, this.clock);
      c.restore();
    });
  }

  hero(game, preview, dt) {
    const c = this.ctx;
    const scale = preview ? 1.91 : 0.96 + (game.y - lanes[1]) / 1200;
    const y = preview ? lanes[1] : game.y;
    const height = preview ? 11 + Math.sin(this.clock * 3) * 5 : game.height;
    const x = preview ? 875 : riderX;
    const going = preview || game.phase === 'playing';
    const slide = !preview && game.slide > 0;
    const speeding = preview || game.boost > 0;
    const fall = game.fall > 0 ? 1 - game.fall / RULES.gapRespawn : 0;

    ellipse(c, '#12271d74', x + 10, y + 2, (45 - Math.min(24, height * 0.45)) * scale, 9 * scale);
    if (speeding && !fall) {
      c.save();
      const aura = c.createRadialGradient(x, y - 46 * scale, 6, x, y - 46 * scale, 120 * scale);
      aura.addColorStop(0, '#fbef8167');
      aura.addColorStop(1, '#e4fb7e00');
      c.fillStyle = aura;
      c.fillRect(x - 120 * scale, y - 168 * scale, 240 * scale, 245 * scale);
      for (let i = 0; i < 11; i++) {
        const travel = (this.clock * (this.motion ? 1.95 : 0.23) + hash(i)) % 1;
        const dx = (30 + travel * 235) * scale;
        const dy = (hash(i + 30) * 89 - 79) * scale;
        c.globalAlpha = (1 - travel) * 0.8;
        line(c, i % 3 === 0 ? colors.cream : colors.lime, 1.5 + hash(i + 36) * 3,
          x - dx, y + dy, x - dx - (19 + hash(i + 14) * 49) * scale, y + dy + 4);
      }
      c.restore();
    }
    c.save();
    if (!preview && game.invulnerable > 0 && this.motion && Math.floor(this.clock * 23) % 2 === 0) c.globalAlpha = 0.53;
    if (fall) c.globalAlpha *= 1 - fall;
    if (game.phase === 'loss') c.globalAlpha *= 0.72;
    const animation = going ? (preview ? this.clock : game.elapsed) : game.elapsed;
    runner(c, x, y - height + fall * 99, scale * (1 - fall * 0.25), animation, { air: height > 22, slide });
    c.restore();

    if (going && height < 8 && !fall) {
      this.dust += dt;
      if (this.dust >= (this.motion ? 0.05 : 0.15)) {
        this.dust = 0;
        this.burst(x - 19, y - 3, speeding ? colors.lime : game.track.palette.accent, 2, 87, 'dust');
      }
    }
  }

  effects(dt) {
    const c = this.ctx;
    for (let index = this.particles.length - 1; index >= 0; index--) {
      const particle = this.particles[index];
      particle.life -= dt;
      if (particle.life <= 0) {
        this.particles.splice(index, 1);
        continue;
      }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += (particle.shape === 'dust' ? -15 : 310) * dt;
      c.save();
      c.globalAlpha = particle.life / particle.max;
      c.translate(particle.x, particle.y);
      c.rotate(particle.shape === 'chip' ? particle.angle + particle.life * 9 : particle.angle);
      if (particle.shape === 'dust') ellipse(c, particle.color, 0, 0, particle.size, particle.size * .7);
      else round(c, particle.color, 0, 0, particle.size * (particle.shape === 'chip' ? 1 : 2.5), particle.size * .55, 1);
      c.restore();
    }
    for (let index = this.popups.length - 1; index >= 0; index--) {
      const popup = this.popups[index];
      popup.life -= dt;
      if (popup.life <= 0) {
        this.popups.splice(index, 1);
        continue;
      }
      popup.y -= dt * 44;
      c.save();
      c.globalAlpha = Math.min(1, popup.life * 3.2);
      c.shadowColor = '#14251d';
      c.shadowBlur = 7;
      c.fillStyle = popup.color;
      c.font = 'italic 950 34px system-ui';
      c.fillText(popup.text, popup.x, popup.y);
      c.font = '850 14px system-ui';
      c.fillText(popup.label, popup.x + 2, popup.y + 18);
      c.restore();
    }
  }

  draw(game, dt) {
    const preview = game.phase === 'ready';
    if (game.phase !== 'paused') this.clock += dt;
    const offset = preview ? this.clock * (this.motion ? 152 : 25) : game.z * pxPerMeter;
    const c = this.ctx;
    c.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    this.landscape(game.track.palette, offset);
    c.save();
    this.shake = Math.max(0, this.shake - dt * 34);
    if (this.shake) c.translate(Math.sin(this.clock * 157) * this.shake, Math.cos(this.clock * 103) * this.shake * 0.48);
    const heroLane = preview ? 1 : Math.max(0, Math.min(2, Math.round((game.y - lanes[0]) / (lanes[1] - lanes[0]))));
    for (let lane = 0; lane < lanes.length; lane++) {
      this.track(game, lane, preview, offset * laneMetrics[lane]);
      if (lane === heroLane) this.hero(game, preview, dt);
    }
    this.effects(game.phase === 'paused' ? 0 : dt);
    c.restore();

    const frame = c.createRadialGradient(690, 330, 300, 690, 330, 760);
    frame.addColorStop(0, '#0a1d1200');
    frame.addColorStop(1, '#091a159e');
    c.fillStyle = frame;
    c.fillRect(0, 0, W, H);
  }
}

const previewItems = [
  { z: 18, lane: 0, type: 'boost' }, { z: 31, lane: 0, type: 'crate' },
  { z: 36, lane: 1, type: 'crate' }, { z: 45, lane: 1, type: 'beam' },
  { z: 18, lane: 2, type: 'boost' }, { z: 31, lane: 2, type: 'barrier' },
  { z: 53, lane: -1, type: 'gap', width: 8 },
];
