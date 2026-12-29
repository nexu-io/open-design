import { FIELD, FLOWERS } from './config.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;
const MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');

function ramp(ctx, x, y, x2, y2, ...colors) {
  const gradient = ctx.createLinearGradient(x, y, x2, y2);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function ellipse(ctx, x, y, rx, ry, fill, rotation = 0) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
  ctx.fill();
}

function rect(ctx, x, y, width, height, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function leaf(ctx, x, y, angle, length, width, light, dark, vein = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(length * 0.28, -width, length * 0.76, -width, length, 0);
  ctx.bezierCurveTo(length * 0.68, width * 0.63, length * 0.19, width * 0.72, 0, 0);
  ctx.fillStyle = ramp(ctx, 0, -width, 0, width, light, dark);
  ctx.fill();
  if (vein) {
    ctx.beginPath();
    ctx.moveTo(2, 0);
    ctx.quadraticCurveTo(length * 0.52, -width * 0.24, length * 0.91, 0);
    ctx.strokeStyle = '#e1ee9d55';
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }
  ctx.restore();
}

function petal(ctx, angle, inner, radius, breadth, colors) {
  ctx.save();
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, -inner);
  ctx.bezierCurveTo(-breadth, -radius * 0.53, -breadth * 0.94, -radius * 1.02, 0, -radius);
  ctx.bezierCurveTo(breadth * 0.94, -radius * 1.02, breadth, -radius * 0.53, 0, -inner);
  ctx.fillStyle = ramp(ctx, -breadth, -radius, breadth * 0.7, -inner, ...colors);
  ctx.fill();
  ctx.restore();
}

function ring(ctx, count, inner, radius, breadth, colors, offset = 0) {
  for (let i = 0; i < count; i++) petal(ctx, offset + i * TAU / count, inner, radius, breadth, colors);
}

function drawHead(ctx, flower) {
  const { bright, pale, shade, shape } = flower;
  switch (shape) {
    case 'rose':
      ellipse(ctx, 0, 1, 16, 14, shade);
      ring(ctx, 6, -4, 17, 12, [pale, bright, shade], 0.28);
      ring(ctx, 5, -2, 11, 8, [pale, bright, shade], 0.65);
      ring(ctx, 3, -2, 6, 4, [pale, bright, shade], 1.1);
      break;
    case 'sun':
    case 'marigold': {
      const sun = shape === 'sun';
      ring(ctx, sun ? 13 : 11, 5, 19, sun ? 4.9 : 7, [pale, bright, shade]);
      ring(ctx, sun ? 12 : 9, 4, 15, 4.7, [pale, bright, shade], 0.24);
      if (!sun) ring(ctx, 7, 1, 9, 4, [pale, bright, shade], 0.4);
      ellipse(ctx, 0, 0, sun ? 7.6 : 2.3, sun ? 7.6 : 2.3,
        ramp(ctx, -5, -6, 5, 7, sun ? '#a97034' : pale, sun ? '#482a1b' : shade));
      if (sun) {
        for (let i = 0; i < 19; i++) {
          const radius = Math.sqrt(i) * 1.35;
          ellipse(ctx, Math.cos(i * 2.4) * radius, Math.sin(i * 2.4) * radius, 0.59, 0.54, '#ffd8799e');
        }
      }
      break;
    }
    case 'tulip':
      for (const angle of [-0.68, 0.68, 0]) petal(ctx, angle, -9, 17, 10, [pale, bright, shade]);
      petal(ctx, -0.2, -11, 11.5, 10, [pale, bright, shade]);
      petal(ctx, 0.35, -11, 10, 9, [bright, shade]);
      break;
    default: {
      const iris = shape === 'iris';
      ring(ctx, iris ? 3 : 6, -1, 19, iris ? 12 : 6.8, [pale, bright, shade], 0.3);
      ring(ctx, iris ? 3 : 6, -1, iris ? 13 : 12, iris ? 8 : 3.2, [pale, bright], 0.82);
      ellipse(ctx, 0, 0, 4, 4, '#ffe394');
      if (!iris) ring(ctx, 5, 2, 7.5, 1.4, ['#fff5a3', '#d77e40'], 0.4);
    }
  }
}

function makeSurface(width, height) {
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  return surface;
}

function makeFlower(flower) {
  const sprite = makeSurface(144, 188);
  const ctx = sprite.getContext('2d');
  ctx.scale(3, 3);
  ctx.translate(24, 23);
  ctx.beginPath();
  ctx.moveTo(0, 34);
  ctx.quadraticCurveTo(4, 15, 0, 2);
  ctx.lineWidth = 3.3;
  ctx.strokeStyle = ramp(ctx, -1, 0, 3, 0, '#8fa950', '#375231');
  ctx.stroke();
  leaf(ctx, 1, 27, -2.67, 15, 5.7, '#a8bf62', '#39552b', true);
  leaf(ctx, 2, 23, -0.56, 14, 5.2, '#d1d977', '#4d742f', true);
  ctx.shadowColor = '#2b192265';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 2;
  drawHead(ctx, flower);
  return sprite;
}

function flowerAt(ctx, sprite, x, y, scale, tilt = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(scale, scale);
  ctx.drawImage(sprite, -24, -23, 48, 188 / 3);
  ctx.restore();
}

function branches(ctx, x, y, tilt, size, pale, dark) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(size, size);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(7, -48, 0, -112);
  ctx.lineWidth = 2;
  ctx.strokeStyle = dark;
  ctx.stroke();
  for (let i = 0; i < 6; i++) {
    const side = i % 2 ? 1 : -1;
    leaf(ctx, 4, -19 - i * 14, side > 0 ? -0.61 : -2.53,
      33 - i * 2.4, 10 - i * 0.72, pale, dark, true);
  }
  leaf(ctx, 1, -91, -1.57, 27, 7, pale, dark, true);
  ctx.restore();
}

function greenhouse(ctx, image, title) {
  ctx.fillStyle = ramp(ctx, 0, 0, 0, H, '#244d3d', '#849356', '#19382d');
  ctx.fillRect(0, 0, W, H);
  if (image.naturalWidth) {
    const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.globalAlpha = 0.62;
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = title
    ? ramp(ctx, 0, 0, 0, H, '#102f2be8', '#38694d9e', '#112c25fb')
    : ramp(ctx, 0, 0, 0, H, '#214638e8', '#d0b46aba', '#1a4238eb');
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(26, 643);
  ctx.lineTo(26, 238);
  ctx.bezierCurveTo(26, 94, 116, 61, 200, 48);
  ctx.bezierCurveTo(284, 61, 374, 94, 374, 238);
  ctx.lineTo(374, 643);
  ctx.closePath();
  ctx.fillStyle = title
    ? ramp(ctx, 0, 55, 0, 643, '#a8bb683c', '#cacc711c', '#152c2244')
    : ramp(ctx, 0, 55, 0, 643, '#fff7b17d', '#fff4b95c', '#335d4355');
  ctx.fill();
  ctx.strokeStyle = title ? '#dce1aa49' : '#fff5b66b';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.clip();

  const sunlight = ctx.createRadialGradient(230, 155, 1, 230, 155, 240);
  sunlight.addColorStop(0, title ? '#fff0a45d' : '#fff5adb8');
  sunlight.addColorStop(1, '#fff3a300');
  ctx.fillStyle = sunlight;
  ctx.fillRect(0, 0, W, 520);

  ctx.beginPath();
  for (const x of [83, 142, 200, 258, 317]) {
    ctx.moveTo(x, 61);
    ctx.lineTo(x, 644);
  }
  for (const y of [222, 355, 488]) {
    ctx.moveTo(26, y);
    ctx.lineTo(374, y);
  }
  ctx.strokeStyle = title ? '#e7d99026' : '#fff3c04d';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();

  for (let i = 0; i < 10; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side < 0 ? 3 + i * 4 : 397 - i * 4;
    branches(ctx, x, 725, side * (0.12 + i % 3 * 0.32), 1.25 + i % 3 * 0.34,
      title ? '#617f459e' : '#61834da6', '#193f35a8');
  }
  branches(ctx, 13, 17, 2.63, 1.21, '#74975a8c', '#2b58409c');
  branches(ctx, 381, 56, -2.45, 1.0, '#77935a85', '#315844a4');

  ctx.strokeStyle = '#f5e2a843';
  ctx.lineWidth = 1;
  ctx.strokeRect(12.5, 12.5, W - 25, H - 25);
}

function shelf(ctx, x, y, width) {
  ctx.save();
  ctx.shadowColor = '#2637287d';
  ctx.shadowBlur = 13;
  ctx.shadowOffsetY = 9;
  rect(ctx, x + 10, y + 10, width - 20, 15, 5, '#694331');
  ctx.restore();
  rect(ctx, x, y, width, 18, 6, ramp(ctx, x, y, x, y + 18, '#f0c083', '#b57243', '#75442e'));
  rect(ctx, x + 3, y + 1, width - 6, 7, 4, ramp(ctx, x, y, x + width, y + 6, '#f4cb8f', '#b77b4c', '#e9aa67'));
  ctx.lineWidth = 0.8;
  for (let i = 0; i < 7; i++) {
    const start = x + 13 + i * (width - 30) / 7;
    ctx.beginPath();
    ctx.moveTo(start, y + 10 + i % 3 * 2);
    ctx.quadraticCurveTo(start + 13, y + 13, start + 23, y + 11 + i % 2 * 3);
    ctx.strokeStyle = i % 2 ? '#ffdd9d60' : '#64392360';
    ctx.stroke();
  }
  ellipse(ctx, x + 8, y + 12, 2, 2, '#6c4633');
  ellipse(ctx, x + width - 8, y + 12, 2, 2, '#6c4633');
}

function drawPot(ctx, x, y, active, blocked, empty) {
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 0, 4, 42, 6.8, '#4e2e2665');
  if (active) {
    ctx.shadowColor = blocked ? '#f38d7a' : '#fff59b';
    ctx.shadowBlur = 16;
    ellipse(ctx, 0, -40, 54, 13, blocked ? '#ee9080' : '#f9e7a0');
    ctx.shadowBlur = 0;
  }
  ctx.beginPath();
  ctx.moveTo(-47, -39);
  ctx.lineTo(-38, -8);
  ctx.quadraticCurveTo(-35, 1, -27, 2);
  ctx.quadraticCurveTo(0, 9, 28, 2);
  ctx.quadraticCurveTo(36, 0, 38, -9);
  ctx.lineTo(47, -39);
  ctx.closePath();
  ctx.fillStyle = ramp(ctx, -45, -35, 39, 6, '#e3a47b', '#b46b52', '#7b433b', '#522d2a');
  ctx.fill();
  ellipse(ctx, 0, -40, 51, 10, ramp(ctx, 0, -50, 0, -31, '#f8cea0', '#a9644c'));
  ellipse(ctx, 0, -41, 44, 6.4, ramp(ctx, 0, -48, 0, -35, '#4a2923', '#81533a'));
  for (let i = 0; i < 3; i++) {
    ellipse(ctx, (i - 1) * 18, -15, 2.65, 2.65, empty ? '#f4bd938c' : '#ffc696a8');
  }
  ctx.restore();
}

const LAYOUT_POINTS = {
  1: [386], 2: [320, 467], 3: [274, 402, 530], 4: [276, 381, 486, 591]
};

export function boardLayout(count) {
  const rows = LAYOUT_POINTS[Math.ceil(count / 3)];
  return rows.flatMap((y, row) => {
    const columns = Math.min(3, count - row * 3);
    return Array.from({ length: columns }, (_, col) => ({ x: W / 2 + (col - (columns - 1) / 2) * 116, y }));
  });
}

export function flowerPosition(pot, slot) {
  return { x: pot.x + (slot - 1) * 28, y: pot.y - 62 - (slot === 1 ? 10 : 5) };
}

export class GardenRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.sprites = Object.fromEntries(Object.entries(FLOWERS).map(([id, flower]) => [id, makeFlower(flower)]));
    this.image = new Image();
    this.image.addEventListener('load', () => this.refreshScene());
    this.image.src = './assets/bg.jpg';
    this.time = 0;
    this.reset();
    this.resize();
  }

  reset() {
    this.particles = [];
    this.labels = [];
    this.rings = [];
    this.landings = new Map();
    this.shake = 0;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(height * dpr));
    if (this.scenes && pixelWidth === this.canvas.width && pixelHeight === this.canvas.height) return;
    this.canvas.width = pixelWidth;
    this.canvas.height = pixelHeight;
    this.refreshScene();
  }

  refreshScene() {
    this.scenes = [true, false].map(title => {
      const image = makeSurface(this.canvas.width, this.canvas.height);
      const ctx = image.getContext('2d');
      ctx.scale(image.width / W, image.height / H);
      greenhouse(ctx, this.image, title);
      return image;
    });
  }

  pickFlower(pots, point) {
    const layout = boardLayout(pots.length);
    let nearest = 24;
    let hit = null;
    pots.forEach((pot, from) => pot.forEach((flower, slot) => {
      const pos = flowerPosition(layout[from], slot);
      const distance = Math.hypot(point.x - pos.x, (point.y - pos.y - 5) * 0.79);
      if (distance < nearest) {
        nearest = distance;
        hit = { from, slot, flower };
      }
    }));
    return hit;
  }

  pickPot(count, { x, y }) {
    let nearest = 58;
    let hit = -1;
    boardLayout(count).forEach((pot, index) => {
      const distance = Math.abs(y - (pot.y - 42));
      if (Math.abs(x - pot.x) <= 56 && distance < nearest) {
        nearest = distance;
        hit = index;
      }
    });
    return hit;
  }

  react(event, count) {
    const pot = boardLayout(count)[event.to];
    if (event.type === 'plant') {
      this.landings.set(event.to, { slot: event.slot, at: this.time });
    } else if (event.type === 'match') {
      this.burst(pot.x, pot.y - 53, event.flower, event.chain);
      this.labels.push({ x: pot.x, y: pot.y - 80, born: this.time,
        text: event.chain > 1 ? `×${event.chain} COMBO  +${event.points}` : `+${event.points}` });
    } else if (event.type === 'win') {
      for (const [index, x] of [54, 131, 200, 269, 346].entries()) {
        this.burst(x, 259 + index % 2 * 142, Object.keys(FLOWERS)[index], 2);
      }
    }
  }

  burst(x, y, flower, chain) {
    const palette = FLOWERS[flower];
    this.rings.push({ x, y, born: this.time, color: palette.pale });
    this.shake = MOTION.matches ? 0 : Math.min(7, 2 + chain);
    const count = MOTION.matches ? 7 : 24 + chain * 3;
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * TAU;
      const speed = 43 + Math.random() * 150;
      this.particles.push({ x, y, vx: Math.cos(theta) * speed, vy: Math.sin(theta) * speed - 41,
        angle: theta, size: 1.8 + Math.random() * 3.7, life: 0.47 + Math.random() * 0.57,
        duration: 1.05, color: [palette.pale, palette.bright, '#fff1b4'][i % 3] });
    }
  }

  drawAtmosphere(ctx, title) {
    for (let i = 0; i < 27; i++) {
      const drift = MOTION.matches ? 0 : this.time;
      const x = (i * 73.19 + drift * (5 + i % 3)) % (W + 20) - 10;
      const y = (i * 47.81 + H - drift * (8 + i % 5) % H) % H;
      const glow = 0.28 + Math.sin(drift * 1.7 + i) * 0.16;
      ctx.globalAlpha = glow;
      ellipse(ctx, x, y, i % 6 === 0 ? 3.8 : 1.35, i % 6 === 0 ? 3.8 : 1.35, '#fff3b1');
    }
    ctx.globalAlpha = 1;
    if (!title) return;

    const sway = MOTION.matches ? 0 : Math.sin(this.time * 1.4) * 0.024;
    const aura = ctx.createRadialGradient(200, 180, 20, 200, 180, 105);
    aura.addColorStop(0, '#ffeea670');
    aura.addColorStop(1, '#ffeea600');
    ellipse(ctx, 200, 180, 107, 108, aura);
    ctx.strokeStyle = '#fbe7ac76';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(200, 175, 86, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = '#fbe7ac36';
    ctx.beginPath();
    ctx.arc(200, 175, 92, 0, TAU);
    ctx.stroke();
    branches(ctx, 193, 249, -0.55 + sway, 1.01, '#bfc275', '#356349');
    branches(ctx, 211, 247, 0.54 + sway, 1.03, '#b4ca77', '#3e6944');
    flowerAt(ctx, this.sprites.I, 154, 184, 1.5, -0.33 + sway);
    flowerAt(ctx, this.sprites.T, 246, 182, 1.72, 0.27 + sway);
    flowerAt(ctx, this.sprites.S, 213, 147, 2.18, 0.19 + sway);
    flowerAt(ctx, this.sprites.R, 184, 176, 2.24, -0.21 + sway);
    flowerAt(ctx, this.sprites.L, 222, 208, 1.29, 0.1 + sway);
    leaf(ctx, 206, 240, -2.83, 47, 11, '#b2c577', '#386741', true);
    leaf(ctx, 197, 241, -0.28, 46, 10, '#d6d281', '#507747', true);
    ellipse(ctx, 200, 244, 6, 4, '#f4cf85');
  }

  drawBoard(ctx, game, held, hover, keyboard) {
    const layout = boardLayout(game.pots.length);
    layout.forEach(({ x, y }, index) => {
      if (index % 3 !== 0) return;
      const length = Math.min(3, layout.length - index);
      const width = length * 116 - 4;
      shelf(ctx, (W - width) / 2, y + 2, width);
    });
    game.pots.forEach((pot, index) => {
      const position = layout[index];
      const active = hover === index || keyboard?.pot === index;
      drawPot(ctx, position.x, position.y, active, active && held && pot.length === FIELD.capacity, !pot.length);
      pot.forEach((flower, slot) => {
        if (held?.from === index && held.slot === slot) return;
        const { x, y } = flowerPosition(position, slot);
        const landing = this.landings.get(index);
        const age = landing?.slot === slot ? this.time - landing.at : 1;
        const spring = age < 0.27 && !MOTION.matches ? Math.sin(age * 23) * (1 - age / 0.27) : 0;
        if (keyboard?.pot === index && keyboard.slot === slot && !held) {
          ellipse(ctx, x, y, 19, 19, '#fff3a96e');
        }
        flowerAt(ctx, this.sprites[flower], x, y - spring * 8, 0.88 + spring * 0.1, (slot - 1) * 0.12);
      });
    });
    if (held) {
      const origin = flowerPosition(layout[held.from], held.slot);
      ellipse(ctx, origin.x, origin.y, 16, 16, '#ffeca34b');
      const point = held.point || { x: origin.x, y: origin.y - 8 };
      ctx.save();
      ctx.shadowColor = '#14281c9e';
      ctx.shadowBlur = 11;
      ctx.shadowOffsetY = 6;
      flowerAt(ctx, this.sprites[held.flower], point.x, point.y, 1.07, -0.14);
      ctx.restore();
    }
  }

  drawEffects(ctx, dt) {
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 190 * dt;
      p.angle += dt * 4;
      ctx.globalAlpha = Math.max(0, p.life / p.duration);
      ellipse(ctx, p.x, p.y, p.size, p.size * 0.48, p.color, p.angle);
    }
    this.rings = this.rings.filter(ring => this.time - ring.born < 0.45);
    for (const ring of this.rings) {
      const progress = (this.time - ring.born) / 0.45;
      ctx.globalAlpha = (1 - progress) * 0.83;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 2.6 * (1 - progress) + 0.2;
      ctx.beginPath();
      ctx.ellipse(ring.x, ring.y, 10 + 52 * progress, 6 + 29 * progress, 0, 0, TAU);
      ctx.stroke();
    }
    this.labels = this.labels.filter(label => this.time - label.born < 1.05);
    for (const label of this.labels) {
      const age = this.time - label.born;
      const x = Math.min(W - 73, Math.max(73, label.x));
      const y = label.y - (MOTION.matches ? 13 : age * 37);
      ctx.globalAlpha = Math.min(1, (1.05 - age) * 4);
      ctx.font = '800 17px system-ui';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#26382c';
      ctx.fillStyle = '#fff0a8';
      ctx.strokeText(label.text, x, y);
      ctx.fillText(label.text, x, y);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt, held, hover, keyboard) {
    this.time += dt;
    const title = game.phase === 'title';
    const { ctx, canvas } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.scenes[title ? 0 : 1], 0, 0);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    this.drawAtmosphere(ctx, title);
    if (title) return;
    this.shake = Math.max(0, this.shake - dt * 31);
    ctx.save();
    ctx.translate(Math.sin(this.time * 146) * this.shake, Math.cos(this.time * 110) * this.shake * 0.47);
    this.drawBoard(ctx, game, held, hover, keyboard);
    this.drawEffects(ctx, dt);
    ctx.restore();
  }
}
