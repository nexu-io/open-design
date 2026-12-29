import { BOARD, PALETTES } from './config.js';
import { clamp } from './game.js';

const { width, height, left, right } = BOARD;
const font = 'system-ui, sans-serif';

function panel(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function orb(ctx, x, y, radius, colors) {
  const shine = ctx.createRadialGradient(x - radius * 0.4, y - radius * 0.48, 0, x, y, radius);
  colors.forEach((color, index) => shine.addColorStop(index / (colors.length - 1), color));
  ctx.fillStyle = shine;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function gradient(ctx, y, end, colors) {
  const fill = ctx.createLinearGradient(0, y, 0, end);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function label(ctx, value, x, y, color, size = 12) {
  ctx.fillStyle = color;
  ctx.font = '750 ' + size + 'px ' + font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

export class PlinkoRenderer {
  constructor(canvas, board) {
    this.canvas = canvas;
    this.board = board;
    this.layout = board.closest('.layout');
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.plate = document.createElement('canvas');
    this.effects = [];
    this.pops = [];
    this.hits = [];
    this.bucket = null;
    this.recoil = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.image = new Image();
    this.image.onload = () => this.drawBackdrop();
    this.image.src = new URL('../assets/bg.jpg', import.meta.url).href;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  resize() {
    const { width: w, height: h } = this.canvas.getBoundingClientRect();
    if (!w || !h) return;
    this.w = w;
    this.h = h;
    this.pixelRatio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * this.pixelRatio);
    this.canvas.height = Math.round(h * this.pixelRatio);
    this.drawBackdrop();
  }

  drawBackdrop() {
    if (!this.w || !this.h) return;
    const { w, h, pixelRatio, image } = this;
    this.backdrop.width = this.canvas.width;
    this.backdrop.height = this.canvas.height;
    const ctx = this.backdrop.getContext('2d');
    ctx.scale(pixelRatio, pixelRatio);
    ctx.fillStyle = gradient(ctx, 0, h, ['#293e34', '#1a2c26', '#0e1c17']);
    ctx.fillRect(0, 0, w, h);
    if (image.naturalWidth) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const sw = image.naturalWidth * scale;
      const sh = image.naturalHeight * scale;
      ctx.drawImage(image, (w - sw) / 2, (h - sh) * 0.94, sw, sh);
    }
    const wash = ctx.createLinearGradient(0, 0, w, h);
    wash.addColorStop(0, '#102620ed');
    wash.addColorStop(0.49, '#1b322ad9');
    wash.addColorStop(1, '#0a211dcc');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w * 0.72, h * 0.46, 15, w * 0.72, h * 0.46, Math.max(w, h) * 0.57);
    glow.addColorStop(0, '#a9c68e2b');
    glow.addColorStop(1, '#07171165');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#bdccaa29';
    for (let x = 13; x < w; x += 24) {
      for (let y = 13; y < h; y += 24) ctx.fillRect(x, y, 1, 1);
    }
  }

  clearEffects() {
    this.effects = [];
    this.pops = [];
    this.hits = [];
    this.bucket = null;
    this.recoil = 0;
  }

  buildPlate(game, density) {
    this.platePegs = game.pegs;
    this.plateDensity = density;
    this.plate.width = Math.round(width * density);
    this.plate.height = Math.round(height * density);
    const ctx = this.plate.getContext('2d');
    ctx.scale(density, density);
    const palette = PALETTES[game.stage.palette];

    ctx.shadowColor = '#04110ddd';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 9;
    panel(ctx, 8, 7, width - 16, height - 16, 23, '#14251e');
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    panel(ctx, 8, 6, width - 16, height - 16, 23, gradient(ctx, 6, height, ['#536155', '#2b3c32', '#14261f']), '#899480');
    panel(ctx, 16, 13, width - 32, height - 31, 18, gradient(ctx, 10, height, ['#283b32', '#1c3028', '#304239']), '#9cab8d55');
    panel(ctx, 30, 27, width - 60, height - 60, 14, gradient(ctx, 27, 511, [palette.shade, palette.chamber, palette.shade]), '#a6b69a52');

    ctx.save();
    ctx.clip();
    const glow = ctx.createRadialGradient(320, 217, 15, 320, 217, 310);
    glow.addColorStop(0, palette.glow + '22');
    glow.addColorStop(1, palette.shade + '00');
    ctx.fillStyle = glow;
    ctx.fillRect(30, 27, width - 60, height - 60);
    ctx.strokeStyle = palette.glow + '17';
    ctx.beginPath();
    for (let x = 44; x < right; x += 23) { ctx.moveTo(x, 37); ctx.lineTo(x, 519); }
    ctx.stroke();
    ctx.strokeStyle = palette.glow + '26';
    ctx.setLineDash([2, 7]);
    ctx.beginPath();
    for (let y = 93; y < 470; y += 34) { ctx.moveTo(44, y); ctx.lineTo(right, y); }
    ctx.stroke();
    ctx.restore();

    panel(ctx, 51, 46, 538, 15, 7, '#091812', palette.glow + '46');
    ctx.strokeStyle = palette.glow + '36';
    ctx.beginPath();
    for (let x = 83; x <= 558; x += 19) { ctx.moveTo(x, 51); ctx.lineTo(x, 56); }
    ctx.stroke();

    for (const peg of game.pegs) {
      orb(ctx, peg.x, peg.y + 2, peg.r + 3, ['#0a1918', '#0a19187a', '#0b171800']);
      orb(ctx, peg.x, peg.y, peg.r + 0.5, ['#faf4d2', palette.edge, '#426052', '#172f27']);
      panel(ctx, peg.x - 2.6, peg.y - 3.7, 3, 1.4, 0.7, '#fff7dcbb');
    }
    const bucketWidth = (right - left) / game.stage.rewards.length;
    game.stage.rewards.forEach((reward, index) => {
      const x = left + bucketWidth * index;
      const edge = index === 0 || index === game.stage.rewards.length - 1;
      const fill = edge ? ['#9c7342', '#654929', '#483522'] : ['#355146', '#24382e', '#1a2d26'];
      panel(ctx, x + 2, 464, bucketWidth - 4, 49, 7, gradient(ctx, 465, 514, fill), edge ? '#deb571' : '#8caa8970');
      panel(ctx, x + 7, 469, bucketWidth - 14, 2, 1, edge ? '#ffda945e' : '#b7d4ae46');
      label(ctx, reward, x + bucketWidth / 2, 490, edge ? '#ffe1a3' : '#dceace', edge ? 19 : 16);
    });
    for (const x of [23, 617]) {
      for (const y of [21, 515]) {
        orb(ctx, x, y, 4.2, ['#aeba94', '#566453', '#101f1a']);
        panel(ctx, x - 2, y - 0.5, 4, 1, 0.5, '#192a21');
      }
    }
  }

  handle(event) {
    if (event.kind === 'pin') {
      if (this.hits.length < 36) this.hits.push({ ...event, life: 0.17 });
      return;
    }
    if (event.kind !== 'land') return;
    this.bucket = { index: event.index, edge: event.edge, life: 0.25 };
    if (!event.combo || this.reduced.matches) return;
    if (event.edge) this.recoil = 0.19;
    this.pops.push({ ...event, x: clamp(event.x, 98, 542), life: 0.9 });
    for (let index = 0; index < (event.edge ? 18 : 7) && this.effects.length < 170; index += 1) {
      const life = 0.27 + Math.random() * 0.55;
      this.effects.push({
        x: event.x, y: event.y, vx: (Math.random() - 0.5) * 200,
        vy: -45 - Math.random() * 160, life, full: life, size: 1 + Math.random() * 2.7,
        color: index % 2 ? '#ffe5a0' : '#c5edb3',
      });
    }
  }

  draw(game, dt) {
    if (!this.w || !this.h) return;
    const { ctx, pixelRatio } = this;
    const rect = this.board.getBoundingClientRect();
    const scale = rect.width / width;
    const density = Math.max(0.6, Math.round(scale * pixelRatio * 8) / 8);
    if (this.platePegs !== game.pegs || density !== this.plateDensity) this.buildPlate(game, density);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, this.w, this.h);
    this.recoil = Math.max(0, this.recoil - dt);
    const shake = Math.sin(this.recoil * 150) * this.recoil * 12;
    ctx.save();
    if (this.layout.scrollHeight > this.layout.clientHeight) {
      const clip = this.layout.getBoundingClientRect();
      ctx.beginPath();
      ctx.rect(0, clip.top, this.w, clip.height);
      ctx.clip();
    }
    ctx.translate(rect.left + shake, rect.top);
    ctx.scale(scale, scale);
    ctx.drawImage(this.plate, 0, 0, width, height);

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(30, 27, width - 60, height - 60, 14);
    ctx.clip();
    const aim = game.aim;
    const beam = ctx.createLinearGradient(0, 58, 0, 154);
    beam.addColorStop(0, '#e7f9b72b');
    beam.addColorStop(1, '#e7f9b700');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(aim - 4, 59);
    ctx.lineTo(aim + 4, 59);
    ctx.lineTo(aim + 22, 154);
    ctx.lineTo(aim - 22, 154);
    ctx.fill();
    panel(ctx, aim - 14, 47, 28, 13, 6, '#415448', '#bbcfad');
    orb(ctx, aim, 54, 4.6, ['#fff8d2', '#d8e6a4', '#6e8d65']);

    const bucket = this.bucket;
    if (bucket && bucket.life > 0) {
      bucket.life -= dt;
      const w = (right - left) / game.stage.rewards.length;
      ctx.globalAlpha = Math.max(0, bucket.life / 0.25) * 0.75;
      panel(ctx, left + bucket.index * w + 2, 464, w - 4, 49, 7, bucket.edge ? '#ed9f413f' : '#c0ff9b49', bucket.edge ? '#ffda82' : '#c0ed96');
      ctx.globalAlpha = 1;
    }

    this.hits = this.hits.filter(hit => (hit.life -= dt) > 0);
    for (const hit of this.hits) {
      ctx.globalAlpha = hit.life / 0.17;
      orb(ctx, hit.x, hit.y, 12, ['#ffffd4', '#d2ef8d8c', '#b4dd8400']);
    }
    ctx.globalAlpha = 1;
    for (const ball of game.balls) {
      const gold = ball.phase < 0.27;
      const colors = gold ? ['#fffbdc', '#f4d692', '#bd7c39', '#654223'] : ['#f9ffe9', '#bde9b3', '#669b7e', '#2a574f'];
      if (!this.reduced.matches) {
        ball.trail.forEach((point, index) => {
          ctx.globalAlpha = (1 - index / 6) * 0.34;
          orb(ctx, point.x, point.y, 5 - index * 0.55, [colors[1], colors[2], colors[2] + '00']);
        });
      }
      ctx.globalAlpha = 1;
      orb(ctx, ball.x, ball.y + 1, 13, [colors[2] + '88', colors[2] + '00']);
      orb(ctx, ball.x, ball.y, BOARD.radius + 1, colors);
    }
    this.effects = this.effects.filter(part => (part.life -= dt) > 0);
    for (const part of this.effects) {
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.vy += 220 * dt;
      ctx.globalAlpha = part.life / part.full;
      ctx.fillStyle = part.color;
      ctx.fillRect(part.x, part.y, part.size, part.size);
    }
    this.pops = this.pops.filter(pop => (pop.life -= dt) > 0);
    for (const pop of this.pops) {
      ctx.globalAlpha = Math.min(1, pop.life * 3);
      ctx.shadowColor = '#09160f';
      ctx.shadowBlur = 5;
      const y = pop.y - 36 - (0.9 - pop.life) * 70;
      label(ctx, '+' + pop.value, pop.x, y, pop.edge ? '#ffd583' : '#efffd7', 23);
      if (pop.combo > 1) label(ctx, 'COMBO ×' + pop.combo, pop.x, y + 19, '#ffdc94', 11);
    }
    ctx.restore();
    ctx.restore();
  }
}
