import { HOSTS, money, PALETTE } from './config.js';

const TAU = Math.PI * 2;

function fill(ctx, color, path) {
  ctx.beginPath();
  path();
  ctx.fillStyle = color;
  ctx.fill();
}

function rect(ctx, x, y, w, h, r, color) {
  fill(ctx, color, () => ctx.roundRect(x, y, w, h, r));
}

function oval(ctx, x, y, rx, ry, color, angle = 0) {
  fill(ctx, color, () => ctx.ellipse(x, y, rx, ry, angle, 0, TAU));
}

function shape(ctx, color, draw) {
  fill(ctx, color, () => {
    draw(ctx);
    ctx.closePath();
  });
}

function stroke(ctx, color, width, draw) {
  ctx.beginPath();
  draw(ctx);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
}

function gradient(ctx, x, y, endX, endY, ...colors) {
  const paint = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
  return paint;
}

function glow(ctx, x, y, radius, color) {
  const paint = ctx.createRadialGradient(x, y, 0, x, y, radius);
  paint.addColorStop(0, color);
  paint.addColorStop(1, 'transparent');
  oval(ctx, x, y, radius, radius, paint);
}

function cover(ctx, image, x, y, w, h) {
  const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  ctx.drawImage(image, x + (w - width) / 2, y + (h - height) / 2, width, height);
}

function drawWindow(ctx, bg, x, y, w, h) {
  rect(ctx, x - 4, y - 4, w + 8, h + 8, 11, '#c889ed36');
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.clip();
  rect(ctx, x, y, w, h, 0, gradient(ctx, x, y, x + w, y + h, '#754687', '#203c51', '#151c31'));
  if (bg.naturalWidth) {
    ctx.globalAlpha = 0.65;
    cover(ctx, bg, x, y, w, h);
    ctx.globalAlpha = 1;
  }
  rect(ctx, x, y, w, h, 0, gradient(ctx, x, y, x + w, y + h, '#4d29765c', '#17102727', '#1a163ad9'));
  shape(ctx, '#ffe3ff26', p => {
    p.moveTo(x + w * 0.24, y); p.lineTo(x + w * 0.52, y);
    p.lineTo(x, y + h * 0.82); p.lineTo(x, y + h * 0.42);
  });
  rect(ctx, x + w * 0.49, y, 3, h, 0, '#31213b');
  rect(ctx, x, y + h * 0.63, w, 3, 0, '#31213b');
  ctx.restore();
}

function drawRoom(ctx, bg, w, h, t, accent, lights) {
  rect(ctx, 0, 0, w, h, 0, gradient(ctx, 0, 0, w, h, '#221933', '#452650', '#1a142b'));
  glow(ctx, w * 0.52, h * 0.32, Math.max(w, h) * 0.63, accent + (lights ? '78' : '50'));
  const rigX = w * 0.47;
  const rigY = Math.max(23, h * 0.13);
  shape(ctx, gradient(ctx, rigX, rigY, rigX, h * 0.9, accent + '40', accent + '00'), p => {
    p.moveTo(rigX - 39, rigY); p.lineTo(rigX + 39, rigY);
    p.lineTo(rigX + 140, h * 0.9); p.lineTo(rigX - 140, h * 0.9);
  });
  rect(ctx, 15, h * 0.15, w - 30, 2, 1, '#dbaaff25');
  rect(ctx, 15, h * 0.84, w - 30, 2, 1, '#dbaaff25');
  stroke(ctx, '#2b1c39', 2, p => {
    p.moveTo(rigX - 33, 0); p.lineTo(rigX - 33, rigY);
    p.moveTo(rigX + 33, 0); p.lineTo(rigX + 33, rigY);
  });
  rect(ctx, rigX - 45, rigY - 6, 90, 9, 4, '#251833');
  ctx.shadowBlur = lights ? 22 : 13;
  ctx.shadowColor = accent;
  rect(ctx, rigX - 38, rigY, 76, 3, 2, accent);
  ctx.shadowBlur = 0;
  drawWindow(ctx, bg, w * 0.69, h * 0.18, w * 0.25, h * 0.61);
  const left = w * 0.07;
  const top = h * 0.29;
  rect(ctx, left, top, 83, 28, 6, '#21142e');
  ctx.shadowBlur = 12;
  ctx.shadowColor = PALETTE.pink;
  oval(ctx, left + 13, top + 14, 2.5, 2.5, PALETTE.pink);
  ctx.font = '800 9px system-ui';
  ctx.fillStyle = '#ffb1cd';
  ctx.fillText('ON AIR', left + 25, top + 17);
  ctx.shadowBlur = 0;
  for (let i = 0; i < 6; i++) {
    const bar = 3 + (Math.sin(t * 4 + i * 1.6) + 1) * 6;
    rect(ctx, left + i * 8 + 4, top + 65 - bar, 4, bar, 2, accent + 'b0');
  }
  for (let i = 0; i < 9; i++) {
    const x = (i * 71 + 38) % w;
    const y = (h * 0.18 + i * 31 - t * (4 + i % 3) % h + h) % h;
    oval(ctx, x, y, 1.1 + i % 2 * 0.7, 1.1 + i % 2 * 0.7, accent + '62');
  }
}

function drawHost(ctx, t, accent, host, pulse) {
  const look = HOSTS[host];
  const skin = gradient(ctx, -43, -85, 44, 31, ...look.skin);
  const hair = gradient(ctx, -53, -107, 51, -19, ...look.hair);
  const jacket = gradient(ctx, -70, 20, 68, 122, accent, '#7252ad', '#392c65');
  oval(ctx, 0, 99, 104, 23, '#110d2166');
  rect(ctx, -75, -15, 150, 126, 43, gradient(ctx, 0, -15, 0, 115, '#302445', '#171021'));
  stroke(ctx, '#bd8ce57d', 2, p => p.roundRect(-75, -15, 150, 126, 43));
  ctx.save();
  ctx.translate(0, Math.sin(t * 2.1) * 2 - pulse * 4);
  oval(ctx, -2, -47, 57, 67, look.hair[2], -0.08);
  shape(ctx, jacket, p => {
    p.moveTo(-23, 20); p.bezierCurveTo(-67, 19, -84, 42, -83, 88);
    p.quadraticCurveTo(0, 116, 85, 89); p.bezierCurveTo(81, 44, 62, 22, 22, 20);
  });
  stroke(ctx, '#f7dcff75', 1.4, p => {
    p.moveTo(-28, 23); p.quadraticCurveTo(-72, 28, -78, 63);
    p.moveTo(32, 24); p.quadraticCurveTo(64, 31, 72, 55);
  });
  shape(ctx, '#29213f', p => {
    p.moveTo(-28, 22); p.quadraticCurveTo(0, 51, 27, 23); p.lineTo(40, 96); p.lineTo(-34, 96);
  });
  rect(ctx, -19, -6, 38, 41, 15, look.skin[2]);
  oval(ctx, 0, -36, 46, 54, skin, -0.03);
  oval(ctx, -43, -28, 9, 13, look.skin[1], -0.3);
  oval(ctx, 43, -28, 8, 12, look.skin[2], 0.3);
  shape(ctx, hair, p => {
    p.moveTo(-48, -30); p.bezierCurveTo(-74, -69, -45, -113, -4, -111);
    p.bezierCurveTo(31, -120, 61, -92, 57, -63); p.quadraticCurveTo(55, -40, 44, -25);
    p.quadraticCurveTo(43, -59, 21, -69); p.quadraticCurveTo(-1, -77, -6, -87);
    p.quadraticCurveTo(-18, -54, -43, -49); p.lineTo(-47, -29);
  });
  stroke(ctx, '#e0abe27d', 2, p => {
    p.moveTo(-53, -65); p.quadraticCurveTo(-43, -99, -10, -101);
    p.moveTo(5, -103); p.quadraticCurveTo(28, -102, 42, -86);
  });
  const blink = t % 4.35 > 4.19;
  for (const side of [-1, 1]) {
    const x = side * 19;
    stroke(ctx, '#673c52', 2.6, p => {
      p.moveTo(x - 6, -47); p.quadraticCurveTo(x, -50, x + 6, -46);
    });
    oval(ctx, x, -36, 4.7, blink ? 0.9 : 6, '#37253d');
    if (!blink) oval(ctx, x + 1.3, -38, 1.55, 1.55, '#fff4e8');
    oval(ctx, side * 29, -25, 7, 3, '#ec819581');
  }
  stroke(ctx, '#d28a83', 1.4, p => { p.moveTo(1, -33); p.lineTo(4, -25); p.lineTo(0, -24); });
  shape(ctx, '#98455f', p => {
    p.moveTo(-9, -17); p.quadraticCurveTo(1, -15, 11, -19); p.quadraticCurveTo(6, 3 + pulse * 4, -9, -17);
  });
  stroke(ctx, '#ffede5', 1.7, p => { p.moveTo(-5, -16); p.quadraticCurveTo(2, -15, 8, -17); });
  stroke(ctx, '#261b39', 6, p => p.arc(0, -57, 53, Math.PI, TAU));
  stroke(ctx, '#bda6e6', 2, p => p.arc(0, -58, 52, Math.PI * 1.04, Math.PI * 1.96));
  for (const side of [-1, 1]) {
    rect(ctx, side * 49 - 7, -50, 14, 29, 6, '#302445');
    rect(ctx, side * 52 - 3, -46, 6, 21, 3, accent);
    stroke(ctx, '#fff5ff57', 1.4, p => { p.moveTo(side * 58, 42); p.quadraticCurveTo(side * 52, 62, side * 55, 77); });
  }
  if (host) {
    oval(ctx, 26, 49, 5, 5, PALETTE.lime);
    stroke(ctx, '#303047', 1.4, p => { p.moveTo(23, 49); p.lineTo(25, 51); p.lineTo(29, 47); });
  }
  ctx.restore();
}

function drawDesk(ctx, t, accent, mic) {
  shape(ctx, gradient(ctx, 0, 80, 0, 120, '#70507f', '#392845'), p => {
    p.moveTo(-220, 102); p.lineTo(-150, 78); p.lineTo(141, 78); p.lineTo(220, 105); p.lineTo(220, 148); p.lineTo(-220, 148);
  });
  rect(ctx, -220, 105, 440, 7, 1, '#95719f');
  rect(ctx, -220, 111, 440, 30, 1, gradient(ctx, 0, 112, 0, 145, '#30213a', '#191227'));
  rect(ctx, -81, 86, 91, 11, 3, '#20182d');
  for (let i = 0; i < 11; i++) rect(ctx, -77 + i * 7.6, 89, 5, 3, 1, i % 3 === 0 ? accent : '#8a739d');
  rect(ctx, -122, 66, 20, 25, 5, '#ed96b7');
  stroke(ctx, '#ed96b7', 3, p => p.arc(-102, 76, 7, -Math.PI / 2, Math.PI / 2));
  oval(ctx, -112, 67, 9, 3.6, '#573246');
  stroke(ctx, '#ffeef46b', 1.2, p => {
    p.moveTo(-113, 59); p.quadraticCurveTo(-121, 53 + Math.sin(t * 2) * 3, -111, 46);
  });
  stroke(ctx, '#21182c', 8, p => { p.moveTo(150, 94); p.lineTo(127, 20); p.lineTo(74, 30); });
  stroke(ctx, '#a18bb4', 2, p => { p.moveTo(149, 92); p.lineTo(126, 20); p.lineTo(74, 29); });
  oval(ctx, 126, 20, 6, 6, '#30243b');
  oval(ctx, 126, 20, 2.3, 2.3, accent);
  ctx.save();
  ctx.translate(62, 31);
  ctx.rotate(-0.24);
  rect(ctx, -9, -17, 18, 38, 8, gradient(ctx, -9, 0, 9, 0, '#242034', '#76658a', '#33283f'));
  for (let i = 0; i < 4; i++) rect(ctx, -5, -12 + i * 4, 10, 1, 1, '#e3c8f49f');
  oval(ctx, 0, 13, 2, 2, mic ? PALETTE.lime : PALETTE.pink);
  ctx.restore();
}

export class StudioRenderer {
  constructor(canvas, broadcast) {
    this.canvas = canvas;
    this.broadcast = broadcast;
    this.ctx = canvas.getContext('2d');
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.time = 0;
    this.shake = 0;
    this.pulse = 0;
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.resize = () => this.measure();
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(canvas);
    this.observer.observe(broadcast);
    this.measure();
  }

  measure() {
    const box = this.canvas.getBoundingClientRect();
    const scene = this.broadcast.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(box.width * ratio);
    this.canvas.height = Math.round(box.height * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.box = box;
    this.scene = { x: scene.x - box.x, y: scene.y - box.y, w: scene.width, h: scene.height };
  }

  reset() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
    this.pulse = 0;
  }

  react(event) {
    const { x, y, w, h } = this.scene;
    const big = event.type !== 'stream' || event.combo % 5 === 0;
    const color = event.type === 'collect' ? PALETTE.lime : event.type === 'upgrade' ? PALETTE.mint : PALETTE.pink;
    const px = x + w * (event.type === 'collect' ? 0.73 : 0.58);
    const py = y + h * (event.type === 'collect' ? 0.77 : 0.63);
    if (!this.motion.matches) {
      this.pulse = 1;
      if (big) this.shake = 1;
      for (let i = 0; i < (big ? 22 : 6); i++) {
        const angle = Math.random() * TAU;
        const speed = 24 + Math.random() * 108;
        this.particles.push({ x: px, y: py, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40, life: 0.4 + Math.random() * 0.45, color, size: 2 + Math.random() * 4 });
      }
    }
    if (this.popups.length >= 5) this.popups.shift();
    const label = event.type === 'upgrade' ? (event.id === 'topic' ? 'TREND BOOST' : 'STUDIO UPGRADED') : '+' + money(event.amount);
    const detail = event.type === 'stream' ? (big ? event.combo + ' HIT COMBO' : 'GIFT') : event.type === 'collect' ? 'COLLECTED' : '';
    this.popups.push({ x: Math.min(x + w - 76, px) + (Math.random() - 0.5) * 23, y: py, label, detail, color, life: 0.86 });
  }

  draw(game, dt) {
    const ctx = this.ctx;
    const { width, height } = this.box;
    const { x, y, w, h } = this.scene;
    const still = this.motion.matches;
    if (!still) this.time += dt;
    const t = this.time;
    rect(ctx, 0, 0, width, height, 0, gradient(ctx, 0, 0, width, height, PALETTE.plum, PALETTE.night, '#110d1e'));
    if (this.bg.naturalWidth) {
      ctx.globalAlpha = 0.10;
      cover(ctx, this.bg, 0, 0, width, height);
      ctx.globalAlpha = 1;
    }
    if (w <= 0 || h <= 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 20);
    ctx.clip();
    ctx.translate(x, y);
    drawRoom(ctx, this.bg, w, h, t, game.stage.accent, game.levels.lights);
    const scale = Math.min(w / 345, h / 247) * (game.phase === 'title' ? 1.09 : 1);
    ctx.save();
    ctx.translate(w * 0.49 + Math.sin(t * 84) * this.shake * 4, h * 0.53);
    ctx.scale(scale, scale);
    drawHost(ctx, t, game.stage.accent, game.levels.host, this.pulse);
    drawDesk(ctx, t, game.stage.accent, game.levels.mic);
    ctx.restore();
    rect(ctx, 0, h * 0.64, w, h * 0.36, 0, gradient(ctx, 0, h * 0.64, 0, h, '#100a2000', '#110b25aa'));
    ctx.restore();
    this.drawEffects(dt, still);
  }

  drawEffects(dt, still) {
    const ctx = this.ctx;
    this.pulse = Math.max(0, this.pulse - dt * 4.7);
    this.shake = Math.max(0, this.shake - dt * 7);
    this.particles = this.particles.filter(p => p.life > 0);
    this.popups = this.popups.filter(p => p.life > 0);
    ctx.save();
    const { x, y, w, h } = this.scene;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 20);
    ctx.clip();
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 95 * dt;
      ctx.globalAlpha = Math.max(0, p.life);
      shape(ctx, p.color, path => {
        path.moveTo(p.x, p.y - p.size); path.lineTo(p.x + p.size * 0.65, p.y);
        path.lineTo(p.x, p.y + p.size); path.lineTo(p.x - p.size * 0.65, p.y);
      });
    }
    ctx.textAlign = 'center';
    for (const p of this.popups) {
      p.life -= dt;
      if (!still) p.y -= dt * 35;
      ctx.globalAlpha = Math.min(1, Math.max(0, p.life) * 4);
      rect(ctx, p.x - 65, p.y - 18, 130, p.detail ? 37 : 25, 8, '#21142eea');
      ctx.fillStyle = p.color;
      ctx.font = '850 13px system-ui';
      ctx.fillText(p.label, p.x, p.y - 1);
      if (p.detail) {
        ctx.fillStyle = PALETTE.cream;
        ctx.font = '750 8px system-ui';
        ctx.fillText(p.detail, p.x, p.y + 12);
      }
    }
    ctx.restore();
  }
}
