import { palettes, settings, tau } from './config.js';

const noteNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const spriteSize = 160;
const ringRadius = 66;

function surface(width, height = width) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function ring(color) {
  const canvas = surface(spriteSize);
  const ctx = canvas.getContext('2d');
  const center = spriteSize / 2;
  ctx.translate(center, center);
  ctx.beginPath();
  ctx.arc(0, 0, ringRadius, 0, tau);
  ctx.fillStyle = '#160a2b09';
  ctx.fill();
  ctx.strokeStyle = '#05030d80';
  ctx.lineWidth = 4.5;
  ctx.stroke();
  ctx.shadowColor = color;
  ctx.shadowBlur = 6;
  const enamel = ctx.createLinearGradient(-48, -56, 55, 55);
  enamel.addColorStop(0, '#fff4ff');
  enamel.addColorStop(0.16, color);
  enamel.addColorStop(0.46, color + 'ae');
  enamel.addColorStop(0.75, color + '55');
  enamel.addColorStop(1, color);
  ctx.strokeStyle = enamel;
  ctx.lineWidth = 2.1;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.arc(0, 0, ringRadius - 1.7, 3.66, 4.78);
  ctx.lineWidth = 0.95;
  ctx.strokeStyle = '#fff2ff86';
  ctx.stroke();
  return canvas;
}

function paintDust(ctx, width, height) {
  let seed = 18793;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const count = Math.min(220, Math.floor(width * height / 3800));
  for (let i = 0; i < count; i++) {
    const x = random() * width;
    const y = random() * height;
    const bright = random() > 0.965;
    ctx.fillStyle = bright ? '#dcc1fa80' : '#cab1ed45';
    ctx.fillRect(x, y, bright ? 1.5 : 0.8, bright ? 1.5 : 0.8);
    if (bright) {
      ctx.fillStyle = '#d9b7fd34';
      ctx.fillRect(x - 2.5, y + 0.5, 6, 0.5);
      ctx.fillRect(x + 0.5, y - 2.5, 0.5, 6);
    }
  }
}

export class SpiralRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = surface(1);
    this.sprites = new Map();
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, settings.maxPixelRatio);
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.wide = window.matchMedia('(min-aspect-ratio: 5/4)').matches;
    this.canvas.width = this.backdrop.width = Math.max(1, Math.round(this.width * pixelRatio));
    this.canvas.height = this.backdrop.height = Math.max(1, Math.round(this.height * pixelRatio));
    this.scaleX = this.canvas.width / this.width;
    this.scaleY = this.canvas.height / this.height;
    this.paintBackdrop();
  }

  setBackground(image) {
    this.backgroundImage = image;
    this.paintBackdrop();
  }

  paintBackdrop() {
    const { width, height, backdrop, scaleX, scaleY, backgroundImage, wide } = this;
    const ctx = backdrop.getContext('2d');
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    ctx.fillStyle = '#0c0814';
    ctx.fillRect(0, 0, width, height);
    if (backgroundImage) {
      const scale = Math.max(width / backgroundImage.naturalWidth, height / backgroundImage.naturalHeight);
      const w = backgroundImage.naturalWidth * scale;
      const h = backgroundImage.naturalHeight * scale;
      ctx.globalAlpha = 0.12;
      ctx.drawImage(backgroundImage, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }

    const x = width * (wide ? 0.68 : 0.53);
    const y = height * 0.49;
    const light = ctx.createRadialGradient(x, y, 0, x, y, Math.max(width * 0.57, height * 0.54));
    light.addColorStop(0, '#38205591');
    light.addColorStop(0.45, '#24143970');
    light.addColorStop(1, '#0c0814ed');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, width, height);
    paintDust(ctx, width, height);
  }

  render(game) {
    const { ctx, width, height, scaleX, scaleY, wide } = this;
    const { phase, mode, angle, pace, reducedMotion } = game;
    const palette = palettes[mode.palette];
    if (!this.sprites.has(mode.palette)) this.sprites.set(mode.palette, palette.map(ring));
    const sprites = this.sprites.get(mode.palette);
    const ready = phase === 'ready';
    const artSize = Math.min(width * (wide ? 0.295 : 0.46), height * (ready ? 0.32 : 0.46));
    const coilSize = artSize * (ready && !wide && height <= 610 ? 0.68 : 1);
    const centerX = width * (ready && wide ? 0.685 : 0.5);
    const centerY = height * (ready && !wide ? 0.508 : 0.5);
    const shakeX = Math.sin(game.time * 103) * game.shake;
    const shakeY = Math.cos(game.time * 91) * game.shake;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0);
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    ctx.save();
    ctx.translate(shakeX, shakeY);
    this.halo(centerX + (game.x - 0.5) * width, centerY + (game.z - 0.5) * height, coilSize, palette, angle);
    ctx.globalCompositeOperation = 'screen';
    for (let i = game.layers.length - 1; i >= 0; i--) {
      const t = i / (game.layers.length - 1);
      const layer = game.layers[i];
      const twist = angle - t * mode.turns * tau;
      const orbit = coilSize * (0.18 + 0.82 * t) * (mode.spread + pace * 0.13);
      const radius = coilSize * (0.10 + 0.39 * Math.sin(Math.PI * (0.12 + 0.8 * t)));
      const x = centerX + (layer.x - 0.5) * width + Math.cos(twist) * orbit;
      const y = centerY + (layer.z - 0.5) * height + Math.sin(twist) * orbit * 0.89;
      const scale = radius * spriteSize / ringRadius;
      const flatten = 0.67 + 0.26 * Math.sin(twist + t * 1.2) ** 2;
      const stripe = Math.min(sprites.length - 1, Math.floor(t * sprites.length));
      ctx.globalAlpha = (0.25 + 0.52 * Math.sin(Math.PI * (0.1 + t * 0.8))) * (i % 6 === 0 ? 1 : 0.77);
      const cos = Math.cos(twist * 0.49);
      const sin = Math.sin(twist * 0.49);
      ctx.setTransform(scaleX * cos, scaleY * sin, -scaleX * sin, scaleY * cos, scaleX * (x + shakeX), scaleY * (y + shakeY));
      ctx.drawImage(sprites[stripe], -scale / 2, -scale * flatten / 2, scale, scale * flatten);
    }
    ctx.restore();
    this.effects(game, palette, reducedMotion);
  }

  halo(x, y, size, palette, angle) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.38);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 1.5);
    glow.addColorStop(0, palette[2] + '2b');
    glow.addColorStop(0.58, palette[1] + '13');
    glow.addColorStop(1, palette[1] + '00');
    ctx.fillStyle = glow;
    ctx.fillRect(-size * 1.5, -size * 1.5, size * 3, size * 3);
    ctx.lineWidth = 0.65;
    ctx.strokeStyle = palette[1] + '46';
    for (const [radius, start, sweep] of [[1.02, 0.35, 2.45], [1.02, 3.18, 2.26], [1.12, 1.15, 1.04], [1.12, 3.73, 1.56]]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, size * radius, size * radius * 0.8, 0, start, start + sweep);
      ctx.stroke();
    }
    ctx.fillStyle = palette[4] + 'aa';
    for (const offset of [0, 2.41, 4.55]) {
      const point = angle * 0.24 + offset;
      ctx.beginPath();
      ctx.arc(Math.cos(point) * size * 1.02, Math.sin(point) * size * 0.816, 1.5, 0, tau);
      ctx.fill();
    }
    ctx.restore();
  }

  effects(game, palette, reducedMotion) {
    const { ctx, width, height } = this;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = palette[4];
    for (const particle of game.particles) {
      ctx.globalAlpha = (1 - particle.age / particle.life) ** 2;
      const x = particle.x * width + particle.dx * particle.age;
      const y = particle.z * height + particle.dz * particle.age;
      ctx.beginPath();
      ctx.arc(x, y, particle.size * (1 - particle.age / particle.life * 0.6), 0, tau);
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.font = '600 12px system-ui';
    for (const label of game.labels) {
      ctx.globalAlpha = Math.min(label.age * 15, (1 - label.age / 0.85) * 1.35);
      const y = label.z * height - 22 - label.age * (reducedMotion ? 0 : 35);
      ctx.fillText(noteNames[label.midi % 12] + (Math.floor(label.midi / 12) - 1), label.x * width, y);
    }
    ctx.restore();
  }
}
