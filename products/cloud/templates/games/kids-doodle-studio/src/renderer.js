import { BRUSHES, LEVELS, PAGE, PALETTE } from './config.js';

const { width: W, height: H, grid } = PAGE;
const INK = '#345647';
const TAU = Math.PI * 2;
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const layouts = new Map();

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d');
}

export function geometry(index) {
  if (layouts.has(index)) return layouts.get(index);
  const tester = surface(1, 1);
  const sheet = LEVELS[index];
  const paths = sheet.regions.map(region => new Path2D(region.path));
  const lines = (sheet.lines ?? []).map(line => new Path2D(line.path));
  const hit = (x, y) => {
    for (let i = paths.length - 1; i >= 0; i--) {
      if (tester.isPointInPath(paths[i], x, y)) return i;
    }
    return -1;
  };
  const samples = paths.map(() => []);
  for (let y = grid / 2; y < H; y += grid) {
    for (let x = grid / 2; x < W; x += grid) {
      const id = hit(x, y);
      if (id >= 0) samples[id].push({ x, y });
    }
  }
  const layout = { paths, lines, samples, hit };
  layouts.set(index, layout);
  return layout;
}

function sizeCanvas(canvas) {
  const box = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(box.width * ratio));
  const height = Math.max(1, Math.round(box.height * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return { width, height, ratio };
}

function round(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
}

function sparkle(ctx, x, y, radius, points = 4) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = i * Math.PI / points - Math.PI / 2;
    const r = i % 2 ? radius * .36 : radius;
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
}

function glaze(ctx, x, y, color) {
  const gradient = ctx.createRadialGradient(x - 13, y - 22, 0, x, y + 6, 108);
  gradient.addColorStop(0, '#ffffffa0');
  gradient.addColorStop(.46, '#ffffff02');
  gradient.addColorStop(1, '#233f3229');
  ctx.fillStyle = color;
  return gradient;
}

function paintPaper(ctx, width, height) {
  const light = ctx.createLinearGradient(0, 0, width * .55, height);
  light.addColorStop(0, '#fffef3');
  light.addColorStop(.55, '#fffae8');
  light.addColorStop(1, '#f3eacd');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, width, height);
  for (let y = 12; y < height; y += 17) {
    for (let x = 12; x < width; x += 17) {
      ctx.fillStyle = (x + y) % 3 === 0 ? '#9eaa8122' : '#94896320';
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

export class Renderer {
  constructor(paper, backdrop) {
    this.paper = paper;
    this.ctx = paper.getContext('2d');
    this.bg = backdrop;
    this.background = new Image();
    this.background.addEventListener('load', () => this.paintBackdrop());
    this.background.src = './assets/bg.jpg';
    this.effects = [];
    this.labels = [];
    this.shake = 0;
    this.age = 0;
    this.view = { scale: 1, x: 0, y: 0 };
    new ResizeObserver(() => this.resize()).observe(paper);
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  paintBackdrop() {
    const { width, height } = sizeCanvas(this.bg);
    const ctx = this.bg.getContext('2d');
    const wash = ctx.createLinearGradient(0, 0, width, height);
    wash.addColorStop(0, '#1e4c40');
    wash.addColorStop(.55, '#64856c');
    wash.addColorStop(1, '#173d35');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, width, height);
    if (this.background.naturalWidth) {
      const scale = Math.max(width / this.background.width, height / this.background.height);
      const w = this.background.width * scale;
      const h = this.background.height * scale;
      ctx.globalAlpha = .42;
      ctx.drawImage(this.background, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const edge = ctx.createRadialGradient(width / 2, height * .45, height * .18,
      width / 2, height * .45, Math.max(width, height) * .7);
    edge.addColorStop(0, '#183d2f00');
    edge.addColorStop(1, '#0d2c25ba');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, width, height);
  }

  resize() {
    const { width, height, ratio } = sizeCanvas(this.paper);
    const scale = Math.min(width / W, height / H);
    this.view = { scale, x: (width - W * scale) / 2, y: (height - H * scale) / 2 };
    this.textures = surface(width, height);
    this.textures.save();
    this.textures.scale(ratio, ratio);
    // Draw the grid in CSS pixels to retain the same density on high-resolution screens.
    paintPaper(this.textures, width / ratio, height / ratio);
    this.textures.restore();
    if (this.bg.width !== Math.round(this.bg.clientWidth * ratio) ||
        this.bg.height !== Math.round(this.bg.clientHeight * ratio) || !this.paintedBackdrop) {
      this.paintBackdrop();
      this.paintedBackdrop = true;
    }
  }

  point(clientX, clientY) {
    const rect = this.paper.getBoundingClientRect();
    const { x, y, scale } = this.view;
    return {
      x: ((clientX - rect.left) * this.paper.width / rect.width - x) / scale,
      y: ((clientY - rect.top) * this.paper.height / rect.height - y) / scale,
    };
  }

  clearPaint(game) {
    this.version = game.paperVersion;
    this.layers = new Map();
    this.strokeIndex = 0;
    this.dabIndex = 0;
    this.compositionDirty = true;
    if (this.level !== game.level) {
      this.level = game.level;
      this.preview = this.compose(game, true);
    }
  }

  inkLayer(game, stroke, dab) {
    const { id, x, y } = dab;
    if (stroke.tool === 'eraser' && !this.layers.has(id)) return;
    if (!this.layers.has(id)) {
      const layer = surface(W * 2, H * 2);
      layer.scale(2, 2);
      if (id >= 0) layer.clip(game.layout.paths[id]);
      this.layers.set(id, layer);
    }
    const ctx = this.layers.get(id);
    const color = PALETTE[stroke.color][1];
    ctx.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
    if (stroke.tool === 'fill') {
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, W, H);
      return;
    }
    const radius = BRUSHES[stroke.tool];
    if (stroke.tool === 'stamp') {
      sparkle(ctx, x, y, radius, 5);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = .9;
      ctx.strokeStyle = '#2545376b';
      ctx.stroke();
    } else {
      round(ctx, x, y, radius);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }

  compose(game, preview, canvas) {
    const ctx = canvas ?? surface(W * 2, H * 2);
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const { sheet, layout } = game;

    if (this.layers.has(-1) && !preview) ctx.drawImage(this.layers.get(-1).canvas, 0, 0, W, H);

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.fillStyle = '#70774620';
    ctx.beginPath();
    ctx.ellipse(170, 292, 94, 11, 0, 0, TAU);
    ctx.fill();

    layout.paths.forEach((path, id) => {
      const region = sheet.regions[id];
      const color = preview ? PALETTE[region.color][1] : '#fffdf0';
      const gradient = glaze(ctx, region.x, region.y, color);
      ctx.shadowColor = '#304d3336';
      ctx.shadowBlur = 7;
      ctx.shadowOffsetY = 3;
      ctx.fill(path);
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      if (!preview && this.layers.has(id)) ctx.drawImage(this.layers.get(id).canvas, 0, 0, W, H);
      ctx.fillStyle = gradient;
      ctx.fill(path);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.6;
      ctx.stroke(path);
      if (preview && id % 2 === 0) {
        ctx.save();
        ctx.clip(path);
        ctx.fillStyle = '#ffffff91';
        ctx.beginPath();
        ctx.ellipse(region.x - 7, region.y - 10, 7, 2.7, -.32, 0, TAU);
        ctx.fill();
        round(ctx, region.x + 3, region.y - 11, 1.6);
        ctx.fill();
        ctx.restore();
      }
    });
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;
    layout.lines.forEach(path => ctx.stroke(path));
    (sheet.dots ?? []).forEach(dot => {
      ctx.fillStyle = INK;
      round(ctx, dot.x, dot.y, 3.1);
      ctx.fill();
      ctx.fillStyle = '#fff9e6';
      round(ctx, dot.x - .8, dot.y - 1, .85);
      ctx.fill();
    });
    return ctx;
  }

  updatePaint(game) {
    while (this.strokeIndex < game.history.length || game.stroke) {
      const stroke = game.history[this.strokeIndex] ?? game.stroke;
      while (this.dabIndex < stroke.dabs.length) {
        this.inkLayer(game, stroke, stroke.dabs[this.dabIndex++]);
        this.compositionDirty = true;
      }
      if (this.strokeIndex === game.history.length) return;
      this.strokeIndex++;
      this.dabIndex = 0;
    }
  }

  effect(type, data) {
    if (type === 'dab' && data.tool === 'eraser') return;
    const color = PALETTE[data.color][1];
    const size = type === 'finish' ? 54 : type === 'color' ? 15 : 3;
    if (!motion.matches) {
      for (let i = 0; i < size; i++) {
        const angle = Math.random() * TAU;
        const speed = (32 + Math.random() * 110) * (type === 'finish' ? 1.55 : 1);
        const life = .34 + Math.random() * .55;
        this.effects.push({
          x: data.x, y: data.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 30,
          color: type === 'finish' ? PALETTE[i % PALETTE.length][1] : color,
          life, max: life, radius: 1.5 + Math.random() * 3.8, star: i % 3 === 0,
        });
      }
      if (this.effects.length > 180) this.effects.splice(0, this.effects.length - 180);
    }
    if (type === 'color') {
      if (this.labels.length >= 4) this.labels.shift();
      this.labels.push({ x: Math.max(65, Math.min(W - 65, data.x)), y: Math.max(32, data.y - 12),
        life: .9, text: data.combo > 1 ? `${data.combo} in a row` : '+100' });
    }
    if (type !== 'dab' && !motion.matches) this.shake = type === 'finish' ? 4 : 1.4;
  }

  decorations(ctx, game) {
    const t = motion.matches ? 0 : this.age;
    const dots = [[39, 112, 9], [285, 99, 10], [292, 255, 8], [46, 259, 6], [226, 74, 6], [90, 302, 7]];
    ctx.fillStyle = '#375c4d';
    ctx.font = '800 9px system-ui';
    ctx.letterSpacing = '2px';
    ctx.fillText('THE COLOR CLUB', 22, 27);
    ctx.letterSpacing = '0px';
    ctx.textAlign = 'right';
    ctx.fillText(String(game.level + 1).padStart(2, '0'), W - 22, 27);
    ctx.textAlign = 'center';
    ctx.font = '700 11px system-ui';
    ctx.fillStyle = '#547362';
    ctx.fillText(game.sheet.subtitle, W / 2, 329);
    ctx.textAlign = 'left';
    dots.forEach(([x, y, r], i) => {
      const drift = Math.sin(t * 1.9 + i) * 2;
      sparkle(ctx, x, y + drift, r);
      ctx.fillStyle = PALETTE[(game.sheet.accent + i) % PALETTE.length][1];
      ctx.globalAlpha = .7;
      ctx.fill();
      ctx.globalAlpha = 1;
    });
  }

  frame(game, dt, cursor) {
    this.age += dt;
    const ctx = this.ctx;
    const { x, y, scale } = this.view;
    if (this.version !== game.paperVersion) {
      this.clearPaint(game);
      this.effects.length = 0;
      this.labels.length = 0;
      this.shake = 0;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.textures.canvas, 0, 0);
    ctx.setTransform(scale, 0, 0, scale, x, y);
    this.decorations(ctx, game);
    if (game.phase === 'title') {
      const sway = motion.matches ? 0 : Math.sin(this.age * 1.8) * 3;
      ctx.drawImage(this.preview.canvas, 0, sway, W, H);
      return;
    }
    this.updatePaint(game);
    if (this.compositionDirty) {
      this.art = this.compose(game, false, this.art);
      this.compositionDirty = false;
    }
    this.shake = Math.max(0, this.shake - dt * 12);
    const offset = Math.sin(this.age * 125) * this.shake;
    ctx.drawImage(this.art.canvas, offset, 0, W, H);

    if (cursor && game.phase === 'playing') {
      round(ctx, cursor.x, cursor.y, game.tool === 'fill' ? 9 : BRUSHES[game.tool]);
      ctx.strokeStyle = '#345647a0';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (game.phase === 'paused') dt = 0;
    this.effects = this.effects.filter(p => p.life > 0);
    this.effects.forEach(p => {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 105 * dt;
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      if (p.star) sparkle(ctx, p.x, p.y, p.radius);
      else round(ctx, p.x, p.y, p.radius);
      ctx.fillStyle = p.color;
      ctx.fill();
    });
    this.labels = this.labels.filter(label => label.life > 0);
    this.labels.forEach(label => {
      label.life -= dt;
      label.y -= motion.matches ? 0 : dt * 35;
      ctx.globalAlpha = Math.max(0, Math.min(1, label.life * 3));
      ctx.font = '900 16px system-ui';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#fffbe8';
      ctx.fillStyle = INK;
      ctx.textAlign = 'center';
      ctx.strokeText(label.text, label.x, label.y);
      ctx.fillText(label.text, label.x, label.y);
    });
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
  }
}
