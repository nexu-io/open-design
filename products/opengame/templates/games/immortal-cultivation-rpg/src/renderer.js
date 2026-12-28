import { PALETTE } from './config.js';

const TAU = Math.PI * 2;
const paths = new Map();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function shape(ctx, data, fill, stroke, width = 1) {
  if (!paths.has(data)) paths.set(data, new Path2D(data));
  const path = paths.get(data);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(path);
  }
  if (stroke) {
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke(path);
  }
}

function grade(ctx, x1, y1, x2, y2, ...colors) {
  const gradient = ctx.createLinearGradient(x1, y1, x2, y2);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function aura(ctx, x, y, radius, color) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
  glow.addColorStop(0, color);
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function ellipse(ctx, x, y, rx, ry, fill, stroke) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function diamond(ctx, x, y, width, height, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - height);
  ctx.lineTo(x + width, y);
  ctx.lineTo(x, y + height);
  ctx.lineTo(x - width, y);
  ctx.closePath();
  ctx.fill();
}

function seal(ctx, x, y, radius, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(time * 0.09);
  ctx.lineWidth = 1;
  ellipse(ctx, 0, 0, radius, radius, null, '#d4faac72');
  ellipse(ctx, 0, 0, radius * 0.92, radius * 0.92, null, '#d4faac32');
  for (let i = 0; i < 12; i += 1) {
    ctx.rotate(TAU / 12);
    diamond(ctx, 0, -radius, i % 3 === 0 ? 4 : 1.5, i % 3 === 0 ? 7 : 3, i % 3 === 0 ? '#fce3a7' : '#c8f6c481');
    if (i % 3 === 0) shape(ctx, 'M-7 -5H7M0 -10V9', null, '#ebfcd24d');
  }
  ctx.restore();
}

function cultivator(ctx, x, y, size, wave, rank, forge) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const edge = '#092b27';
  const trim = rank > 2 ? '#fae3a4' : '#85d8b2';
  const cloth = grade(ctx, -73, -27, 63, -117, '#074239', '#20795e', '#a0dac0');
  const silk = grade(ctx, -58, -107, 44, -15, '#fff4d2', '#a4dfbc', '#327966');
  const hair = grade(ctx, -45, -175, 36, -82, '#37655a', '#132a2b', '#060f16');
  const skin = grade(ctx, -13, -151, 25, -112, '#fff1cd', '#e5ad87', '#a45d54');

  ctx.save();
  ctx.rotate(wave * 0.07);
  shape(ctx, 'M-12 -158C-41 -174 -50 -203 -89 -176C-110 -159 -96 -123 -115 -108C-96 -108 -83 -118 -80 -139C-74 -169 -46 -156 -31 -144Z', hair, '#b1e8bc4f');
  shape(ctx, 'M-43 -163Q-68 -188 -92 -165Q-101 -153 -98 -139', null, '#78b9a47f', 2);
  ctx.restore();
  shape(ctx, 'M-19 -126C-33 -129 -41 -113 -55 -101L-81 -58Q-81 -45 -68 -43L-41 -54L-57 -33L-82 -18L-92 -6Q-55 4 -15 -3L47 -4L77 -11L63 -22L39 -39L28 -65L52 -74L60 -107L41 -118L26 -104Z', cloth, edge, 2.5);
  shape(ctx, 'M-22 -121L4 -83L34 -111L47 -107L17 -65L39 -20Q5 -2 -46 -9L-30 -26L-12 -68L-36 -104Z', silk, edge, 1.6);
  shape(ctx, 'M-33 -104L-10 -76L18 -62M36 -108L6 -83L-7 -70M-51 -36L-65 -17L-85 -10M25 -42L50 -17L71 -12', null, trim, 2);
  shape(ctx, 'M-41 -57Q-12 -72 29 -71L34 -60Q-10 -61 -42 -49Z', '#183c32', trim, 1.2);
  diamond(ctx, -6, -61, 7, 8, trim);
  shape(ctx, 'M-4 -54Q-5 -39 -15 -32M-8 -54Q-10 -43 -23 -39', null, '#f2d892', 2);
  shape(ctx, 'M-47 -99L-51 -74L-30 -70L-33 -57L-70 -57L-76 -67L-62 -90Z', silk, edge, 2);
  shape(ctx, 'M-35 -71Q-22 -80 -13 -75L1 -78Q6 -74 -1 -70L-13 -65L-33 -61Z', skin, edge, 1.5);
  shape(ctx, 'M34 -104L46 -98L50 -83L72 -92L79 -81L55 -65L41 -68L28 -86Z', cloth, trim, 1.7);
  shape(ctx, 'M70 -90L74 -100L82 -102L89 -95L83 -86L76 -84Z', skin, edge, 1.2);
  shape(ctx, 'M-20 -143Q-18 -155 0 -155Q20 -151 23 -137L27 -129L20 -126Q16 -114 8 -109L1 -100L-15 -119L-23 -125Z', skin, edge, 1.6);
  shape(ctx, 'M-30 -124Q-42 -151 -20 -167Q1 -181 19 -164Q30 -154 24 -140L17 -145L8 -151Q-2 -137 -18 -132L-15 -119L-25 -111Z', hair, edge, 1.6);
  shape(ctx, 'M-30 -144Q-22 -163 1 -166M-21 -137Q-7 -143 -2 -153M7 -139L17 -140M11 -132L17 -133', null, '#0b2728', 1.5);
  shape(ctx, 'M-27 -149Q-18 -166 2 -167', null, '#a0d6ba72', 2);
  shape(ctx, 'M-23 -164Q-30 -177 -18 -184Q-7 -189 -4 -172L12 -172L14 -167L-20 -165Z', hair, trim, 1.4);
  shape(ctx, 'M-13 -170L25 -175', null, '#ffe0a4', 2.5);
  diamond(ctx, 26, -175, 4, 6, '#ffe6b2');
  shape(ctx, 'M77 -93L97 -114M77 -108L93 -92', null, '#ffdf90', 3);
  shape(ctx, 'M87 -106L125 -157L136 -159L135 -148L94 -99Z', grade(ctx, 95, -103, 132, -156, '#2bc59c', '#edfff1', '#73e6b7'), edge, 1.5);
  shape(ctx, 'M89 -105L131 -154', null, '#f0ffe5', 1.7);
  ctx.rotate(0.02 * wave);
  shape(ctx, 'M-61 -49Q-93 -44 -109 -65Q-86 -50 -73 -57M-21 -5Q-3 -11 9 -24L15 -34Q9 -5 -10 3', null, '#75dfb773', 2);
  if (forge) {
    const light = forge > 3 ? PALETTE.gold : PALETTE.jade;
    diamond(ctx, 120, -141, 2.5, 7, light);
    diamond(ctx, 134, -161, 3, 9, light);
  }
  ctx.restore();
}

function guardian(ctx, x, y, size, stage, time, attacking) {
  ctx.save();
  ctx.translate(x + attacking * 2, y + Math.sin(time * 2.2) * 4);
  ctx.scale(size, size);
  const hue = stage.hue;
  const light = `hsl(${hue} 92% 83%)`;
  const ink = `hsl(${hue} 47% 13%)`;
  const shell = grade(ctx, -52, -130, 51, -23, light, `hsl(${hue} 54% 38%)`, ink);
  const veil = grade(ctx, 0, -153, 0, -8, `hsl(${hue} 60% 62% / .86)`, `hsl(${hue} 57% 24% / .88)`, 'transparent');
  ctx.lineJoin = 'round';
  aura(ctx, 0, -71, 91, `hsl(${hue} 80% 55% / .31)`);
  shape(ctx, 'M-37 -89Q-81 -51 -56 -25Q-46 -13 -63 -4Q-27 -11 -30 -30Q-8 6 18 2Q39 -1 50 -19Q29 -9 25 -30Q58 -16 79 -44Q55 -34 49 -59L33 -108Z', veil, `hsl(${hue} 70% 75% / .42)`);
  if (stage.form === 'serpent') {
    shape(ctx, 'M-8 -32C-28 1 64 -11 54 -40C48 -58 21 -52 21 -71C52 -72 81 -51 66 -31C45 2 -17 7 -39 -20Q-47 -41 -31 -62Z', shell, ink, 2);
    shape(ctx, 'M-53 -105L-21 -121L12 -117L35 -99L29 -77L8 -60L-18 -66L-27 -79L-42 -76Z', shell, ink, 2);
  } else if (stage.form === 'roc') {
    shape(ctx, 'M-22 -80Q-73 -101 -88 -143Q-98 -103 -75 -75L-59 -68L-83 -80L-69 -51L-53 -48L-66 -54Q-59 -30 -26 -25L-9 -46L24 -37Q62 -43 85 -99L66 -89Q72 -113 65 -138Q45 -101 21 -81Z', shell, ink, 2);
    shape(ctx, 'M-42 -100L-24 -123L3 -130L28 -110L23 -82L0 -58L-16 -71L-12 -92L-39 -84L-51 -89Z', shell, ink, 2);
  } else {
    const crown = stage.form === 'crown';
    const fox = stage.form === 'fox';
    const horns = crown ? 'M-43 -112L-58 -161L-27 -145L-12 -171L6 -151L28 -173L37 -145L61 -161L47 -111Z'
      : fox ? 'M-40 -99L-65 -151L-32 -140L-15 -119L15 -120L41 -156L55 -142L45 -93Z'
      : 'M-43 -83Q-75 -111 -57 -150Q-53 -123 -31 -122L35 -122Q52 -127 55 -153Q70 -123 52 -101L44 -80Z';
    shape(ctx, horns, shell, ink, 2);
    shape(ctx, 'M-52 -105L-30 -124L12 -130L39 -117L52 -100L45 -74L27 -58L17 -38L-2 -49L-19 -40L-31 -62L-45 -77Z', shell, ink, 2);
    shape(ctx, 'M-46 -99L-31 -117L-10 -121L-29 -103L-36 -86L-21 -71M39 -111L22 -116L31 -104L44 -96M-30 -65L-8 -77L3 -86L9 -76L26 -64L17 -56L-8 -57L-16 -51Z', null, light, 1.4);
  }
  ctx.shadowBlur = 13;
  ctx.shadowColor = light;
  shape(ctx, 'M-37 -96L-14 -91L-17 -85L-31 -87ZM10 -94L34 -101L29 -90L14 -86Z', light);
  diamond(ctx, -2, -110, 4, 9, light);
  ctx.shadowBlur = 0;
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.ripples = [];
    this.time = 0;
    this.shake = 0;
    this.motes = Array.from({ length: 41 }, (_, i) => ({
      x: Math.sin(i * 5.1) * 0.5 + 0.5,
      y: Math.cos(i * 4.3) * 0.5 + 0.5,
      size: 1 + i % 4 * 0.45,
    }));
  }

  resize() {
    this.w = this.canvas.clientWidth;
    this.h = this.canvas.clientHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
  }

  layout(title) {
    const size = title
      ? Math.min(this.w / 340, this.h / (this.h <= 580 ? 775 : 690))
      : Math.min(this.w / 520, this.h / 900);
    const titleFloor = Math.min(this.h * 0.694, this.h - (this.h <= 580 ? 218 : 249));
    return {
      size, floor: title ? titleFloor : this.h * 0.65,
      hero: this.w * (title ? 0.48 : 0.30), enemy: this.w * 0.74,
    };
  }

  effect(type, value, combo) {
    if (type === 'start') {
      this.particles.length = this.popups.length = this.ripples.length = this.shake = 0;
      return;
    }
    const { hero, enemy, floor, size } = this.layout(false);
    const onEnemy = type === 'hit';
    const x = onEnemy ? enemy : hero;
    const y = floor - 105 * size;
    const heavy = type === 'breakthrough' || type === 'victory';
    const color = onEnemy || heavy ? PALETTE.gold : type === 'hurt' ? PALETTE.damage : PALETTE.jade;
    const count = reducedMotion.matches ? 0 : heavy ? 40 : onEnemy ? 23 : 13;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const burst = 40 + Math.random() * (heavy ? 200 : 114);
      const life = 0.29 + Math.random() * 0.52;
      this.particles.push({ x, y, vx: Math.cos(angle) * burst, vy: Math.sin(angle) * burst, life, max: life, size: 1 + Math.random() * 3, color });
    }
    if (this.particles.length > 280) this.particles.splice(0, this.particles.length - 280);
    const notes = {
      meditate: combo > 1 ? `+${value} Qi  ·  ×${combo}` : `+${value} Qi`,
      forge: 'Relic equipped', breakthrough: 'Realm ascended',
      hit: combo ? `CRIT −${value}` : `−${value}`, hurt: `−${value}`,
      victory: `+${value} score`,
    };
    if (notes[type]) {
      this.popups.push({ x, y: type === 'victory' ? floor + 49 : y - 11, text: notes[type], color, life: 0.78 });
      if (this.popups.length > 16) this.popups.shift();
    }
    if (!reducedMotion.matches && (onEnemy || heavy || type === 'battle' || type === 'forge')) {
      this.ripples.push({ x, y, color, life: 0.38, slash: onEnemy });
      if (this.ripples.length > 14) this.ripples.shift();
      this.shake = Math.max(this.shake, heavy || combo === true ? 7 : onEnemy ? 3 : 0);
    }
  }

  drawBackground(ctx, title, hue) {
    const { w, h } = this;
    ctx.fillStyle = grade(ctx, 0, 0, w, h, '#071b18', '#294951', '#071914');
    ctx.fillRect(0, 0, w, h);
    const bg = this.background;
    if (bg.naturalWidth) {
      const scale = Math.max(w / bg.naturalWidth, h / bg.naturalHeight);
      const width = bg.naturalWidth * scale;
      const height = bg.naturalHeight * scale;
      ctx.drawImage(bg, (w - width) * 0.62, (h - height) * 0.50, width, height);
    }
    ctx.fillStyle = grade(ctx, 0, 0, 0, h, '#031410ed', title ? '#06201a6b' : '#071d1880', '#06181261', '#071812', '#06130f');
    ctx.fillRect(0, 0, w, h);
    aura(ctx, w * 0.54, h * 0.51, w * 0.57, `hsl(${hue} 80% 74% / .24)`);
    const shade = ctx.createRadialGradient(w / 2, h * 0.47, w * 0.20, w / 2, h * 0.47, h * 0.62);
    shade.addColorStop(0, 'transparent');
    shade.addColorStop(1, '#020c0be8');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
  }

  drawEffects(ctx, dt) {
    this.particles = this.particles.filter((p) => (p.life -= dt) > 0);
    this.popups = this.popups.filter((p) => (p.life -= dt) > 0);
    this.ripples = this.ripples.filter((p) => (p.life -= dt) > 0);
    for (const p of this.ripples) {
      const progress = 1 - p.life / 0.38;
      ctx.globalAlpha = (1 - progress) * 0.86;
      ctx.lineWidth = (1 - progress) * 4 + 1;
      if (p.slash) {
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, 34 + progress * 31, 8 + progress * 20, -0.74, 0, Math.PI * 1.39);
        ctx.strokeStyle = p.color;
        ctx.stroke();
      } else {
        ellipse(ctx, p.x, p.y, 15 + progress * 75, 12 + progress * 52, null, p.color);
      }
    }
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 145 * dt;
      ctx.globalAlpha = p.life / p.max;
      diamond(ctx, p.x, p.y, p.size, p.size * 1.75, p.color);
    }
    ctx.font = '800 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    for (const p of this.popups) {
      p.y -= 51 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 4);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = '#091812e6';
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    const { ctx, w, h, dpr } = this;
    const title = game.phase === 'title';
    const motion = reducedMotion.matches ? 0 : this.time;
    const { hero, enemy, floor, size } = this.layout(title);
    this.time += dt;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawBackground(ctx, title, game.stage.hue);
    ctx.save();
    this.shake = Math.max(0, this.shake - dt * 29);
    if (this.shake) ctx.translate(Math.sin(this.time * 87) * this.shake, Math.cos(this.time * 71) * this.shake * 0.55);
    for (const [i, mote] of this.motes.entries()) {
      const x = w * mote.x + Math.sin(i + motion * 0.7) * 10;
      const y = h * ((mote.y - motion * 0.018 % 1 + 1) % 1);
      const alpha = 0.18 + (Math.sin(i + motion * 1.8) + 1) * 0.22;
      if (i % 4 === 0) aura(ctx, x, y, 8, `rgb(173 255 185 / ${alpha * 0.33})`);
      diamond(ctx, x, y, mote.size * 0.6, mote.size, `rgb(202 250 179 / ${alpha})`);
    }

    const haloY = floor - size * (title ? 104 : 97);
    aura(ctx, hero, haloY, size * 145, '#8dffc66b');
    seal(ctx, hero + (title ? 8 : 0), haloY, (title ? 91 : 75) * size, motion);
    ctx.lineWidth = 1;
    ellipse(ctx, hero, floor, size * 101, size * 18, '#10291b9e', '#9ef8b663');
    ellipse(ctx, hero, floor, size * 75, size * 11, '#071815b8', '#e8eeac49');

    if (!title && game.enemyHealth > 0) {
      ellipse(ctx, enemy, floor, size * 79, size * 14, '#060b127c', `hsl(${game.stage.hue} 90% 75% / .31)`);
      guardian(ctx, enemy, floor - 4, size * 1.08, game.stage, motion, game.playerZ);
    }
    const breathing = Math.sin(motion * 2.1);
    ctx.globalAlpha = game.health > 0 ? 1 : 0.36;
    cultivator(ctx, hero + game.playerX * size, floor + breathing * 2, size, breathing, game.rank, game.forge);
    ctx.globalAlpha = 1;
    if (!title) this.drawEffects(ctx, dt);
    ctx.restore();

    ctx.strokeStyle = '#e8dea37b';
    ctx.lineWidth = 1;
    for (const x of [16, w - 16]) {
      for (const y of [16, h - 16]) diamond(ctx, x, y, 2, 4, '#f0daa17b');
    }
  }
}
