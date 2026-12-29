import { BOARD, RULES, TRAY, VIEW, number, randomFrom } from './config.js';

const TAU = Math.PI * 2;
const { width: WIDTH, height: HEIGHT } = VIEW;

function gradient(ctx, x1, y1, x2, y2, stops) {
  const fill = ctx.createLinearGradient(x1, y1, x2, y2);
  for (const [at, color] of stops) fill.addColorStop(at, color);
  return fill;
}

function glow(ctx, x, y, radius, color) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, color);
  fill.addColorStop(1, color.slice(0, 7) + '00');
  ctx.fillStyle = fill;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function star(ctx, x, y, size) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * .17, y - size * .17, x + size * .68, y);
  ctx.quadraticCurveTo(x + size * .17, y + size * .16, x, y + size);
  ctx.quadraticCurveTo(x - size * .16, y + size * .17, x - size * .68, y);
  ctx.quadraticCurveTo(x - size * .17, y - size * .16, x, y - size);
  ctx.fill();
}

function rounded(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function aurora(ctx, level, width, height) {
  const { light, horizon, flow } = level;
  for (let band = 0; band < 7; band++) {
    const y = height * (.27 + band * .026);
    ctx.beginPath();
    ctx.moveTo(-20, y + 27 * flow);
    ctx.bezierCurveTo(width * .27, y - height * .62 * flow / 2, width * .58, y + height * .37 * flow, width + 20, y - 42 * flow);
    ctx.bezierCurveTo(width * .66, y + height * .31 * flow + 15, width * .23, y - height * .32 * flow + 29, -20, y + 27 * flow + 8);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx, 0, y - 40, width, y + 48, [[0, light + '00'], [.27, light + '37'], [.55, horizon + '23'], [.78, light + '40'], [1, light + '04']]);
    ctx.fill();
    ctx.strokeStyle = light + '22';
    ctx.lineWidth = .6;
    ctx.stroke();
  }
}

function orb(ctx, level, width, height) {
  const [nx, ny, scale] = level.orb;
  const x = nx * width;
  const y = ny * height;
  const radius = scale * height;
  glow(ctx, x, y, radius * 2.75, level.light + '62');
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.clip();
  ctx.fillStyle = gradient(ctx, x - radius, y - radius, x + radius, y + radius, [[0, '#fff7dd'], [.35, level.light], [.8, level.horizon], [1, level.shade]]);
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  for (let i = -8; i < 9; i++) {
    const lineY = y + i * radius / 8;
    ctx.beginPath();
    ctx.moveTo(x - radius, lineY - radius * .18);
    ctx.bezierCurveTo(x - radius * .1, lineY + radius * .26, x + radius * .42, lineY - radius * .1, x + radius, lineY + radius * .24);
    ctx.strokeStyle = i % 3 ? '#fff2dd26' : level.shade + '50';
    ctx.lineWidth = i % 3 ? .85 : 2;
    ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.strokeStyle = level.light + 'ac';
  ctx.lineWidth = .9;
  ctx.stroke();

  if (level.scene !== 'orbit') return;
  for (let i = 0; i < 8; i++) {
    ctx.beginPath();
    ctx.ellipse(x, y, radius * (1.38 + i * .11), radius * (.28 + i * .047), -.34, 0, Math.PI);
    ctx.strokeStyle = i % 3 ? level.light + '8c' : '#fff8dd';
    ctx.lineWidth = i % 3 ? 1.2 : 2.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(x, y, radius * (1.38 + i * .11), radius * (.28 + i * .047), -.34, Math.PI + .9, TAU - .9);
    ctx.globalAlpha = .56;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

function terrain(ctx, level, width, height, random) {
  const angular = ['ridge', 'forest', 'coast'].includes(level.scene);
  const layers = level.scene === 'orbit' ? 2 : 5;
  for (let layer = 0; layer < layers; layer++) {
    const points = Array.from({ length: 10 }, (_, i) => [
      (i - 1) * width / 7,
      height * (.62 + layer * .077 + (random() - .58) * (angular ? .43 : .22)),
    ]);
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i];
      const [prevX, prevY] = points[i - 1];
      if (angular) ctx.lineTo(x, y);
      else ctx.bezierCurveTo((x + prevX) / 2, prevY, (x + prevX) / 2, y, x, y);
    }
    ctx.strokeStyle = level.light + ['42', '4e', '65', '47', '34'][layer];
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.lineTo(width + 60, height + 20);
    ctx.lineTo(-60, height + 20);
    ctx.closePath();
    const top = [level.horizon, level.shade, level.horizon, level.shade, level.ink][layer];
    ctx.fillStyle = gradient(ctx, 0, height * (.39 + layer * .09), width * .6, height, [[0, top], [.55, layer < 3 ? level.shade : level.ink], [1, level.ink]]);
    ctx.fill();
    if (angular) {
      for (let i = 1; i < points.length - 1; i += 2) {
        const [x, y] = points[i];
        const [rx, ry] = points[i + 1];
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(rx, ry);
        ctx.lineTo(x + (rx - x) * .29, Math.min(height + 8, Math.max(y, ry) + 39));
        ctx.closePath();
        ctx.fillStyle = level.light + '13';
        ctx.fill();
      }
    }
  }
}

function foreground(ctx, level, width, height, random) {
  const { scene, light, ink, shade } = level;
  if (scene === 'city') {
    for (let i = 0; i < 32; i++) {
      const x = i * 12 - 16;
      const h = 18 + random() * (i % 5 ? 63 : 108);
      const w = 8 + random() * 10;
      const y = height - 21 - h;
      ctx.fillStyle = i % 2 ? ink : shade;
      ctx.fillRect(x, y, w, h + 21);
      ctx.fillStyle = light + 'aa';
      for (let row = y + 4; row < height - 15; row += 7) {
        if (random() < .63) ctx.fillRect(x + 3, row, w * .34, 1.2);
      }
    }
  } else if (scene === 'forest' || scene === 'reef') {
    for (let i = 0; i < 46; i++) {
      const x = random() * width;
      const baseY = height * (.84 + random() * .19);
      const size = 8 + random() * (scene === 'forest' ? 45 : 35);
      ctx.fillStyle = i % 3 ? ink : shade;
      ctx.strokeStyle = light + '55';
      if (scene === 'forest') {
        ctx.beginPath();
        ctx.moveTo(x, baseY - size);
        for (let tier = 1; tier <= 3; tier++) {
          ctx.lineTo(x + size * tier * .085, baseY - size * (1 - tier * .26));
          ctx.lineTo(x + size * tier * .025, baseY - size * (1 - tier * .26));
        }
        ctx.lineTo(x + 1, baseY);
        ctx.lineTo(x - size * .27, baseY - size * .2);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = .55;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(x, baseY);
        ctx.bezierCurveTo(x - size * .45, baseY - size * .4, x + size * .55, baseY - size * .7, x + size * .14, baseY - size);
        ctx.lineWidth = random() * 2 + 1;
        ctx.stroke();
        ctx.fillStyle = light + 'a2';
        star(ctx, x + size * .14, baseY - size, 1.5 + random() * 2.5);
      }
    }
  } else {
    for (let i = 0; i < 65; i++) {
      const y = height * (.69 + random() * .30);
      const x = random() * width;
      ctx.fillStyle = light + (i % 9 ? '32' : 'b4');
      ctx.fillRect(x, y, 1 + random() * 21, i % 9 ? .85 : 1.4);
    }
  }
}

function createPainting(level) {
  const surface = document.createElement('canvas');
  surface.width = BOARD.width * 2;
  surface.height = BOARD.height * 2;
  const ctx = surface.getContext('2d');
  const { width, height } = BOARD;
  const random = randomFrom(level.seed * 93241);
  ctx.scale(2, 2);
  ctx.fillStyle = gradient(ctx, 0, 0, width * .18, height, [[0, level.sky], [.65, level.horizon], [1, level.ink]]);
  ctx.fillRect(0, 0, width, height);
  aurora(ctx, level, width, height);
  for (let i = 0; i < 140; i++) {
    const x = random() * width;
    const y = random() * height * .84;
    ctx.fillStyle = i % 5 ? level.light + '75' : '#fff9db';
    if (i % 15 === 0) {
      glow(ctx, x, y, 9, level.light + '57');
      ctx.fillStyle = '#fff8dc';
      star(ctx, x, y, 2 + random() * 4);
    } else {
      const size = .35 + random() * 1.35;
      ctx.fillRect(x, y, size, size);
    }
  }
  orb(ctx, level, width, height);
  terrain(ctx, level, width, height, random);
  foreground(ctx, level, width, height, random);
  // Fine stipple softens large gradients without adding an image dependency.
  for (let i = 0; i < 4400; i++) {
    ctx.fillStyle = i % 3 ? '#fff9dc0b' : '#11102417';
    ctx.fillRect(random() * width, random() * height, .6, .6);
  }
  return surface;
}

function pieceShape(piece) {
  const { w, h, edges } = piece;
  const depth = Math.min(w, h) * RULES.edgeDepth;
  const corners = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  const shape = new Path2D();
  shape.moveTo(...corners[0]);
  for (let i = 0; i < 4; i++) {
    const [x, y] = corners[i];
    const [nx, ny] = corners[(i + 1) % 4];
    const dx = nx - x;
    const dy = ny - y;
    if (edges[i]) {
      const normal = edges[i] * depth / Math.hypot(dx, dy);
      const at = (t, lift) => [x + dx * t + dy * normal * lift, y + dy * t - dx * normal * lift];
      shape.lineTo(...at(.36, 0));
      shape.bezierCurveTo(...at(.47, 0), ...at(.39, .33), ...at(.36, .55));
      shape.bezierCurveTo(...at(.32, 1.15), ...at(.68, 1.15), ...at(.64, .55));
      shape.bezierCurveTo(...at(.61, .33), ...at(.53, 0), ...at(.64, 0));
    }
    shape.lineTo(nx, ny);
  }
  shape.closePath();
  return shape;
}

export class Renderer {
  image = new Image();
  time = 0;
  effects = [];
  returns = new Map();
  shake = 0;
  reveal = 0;
  art = null;
  cut = new WeakMap();

  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.image.src = './assets/bg.jpg';
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    const random = randomFrom(29143);
    this.dust = Array.from({ length: 32 }, () => [random() * WIDTH, random() * HEIGHT, random(), random() * TAU]);
    this.sizing = new ResizeObserver(() => this.resize());
    this.sizing.observe(canvas);
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * ratio));
    this.canvas.height = Math.max(1, Math.round(rect.height * ratio));
  }

  reset() {
    this.effects = [];
    this.returns.clear();
    this.shake = this.reveal = 0;
  }

  path(piece) {
    if (!this.cut.has(piece)) this.cut.set(piece, pieceShape(piece));
    return this.cut.get(piece);
  }

  hit(pieces, x, y) {
    const ctx = this.ctx;
    ctx.save();
    ctx.resetTransform();
    const found = pieces.find(piece => ctx.isPointInPath(this.path(piece),
      (x - piece.homeX) / piece.scale, (y - piece.homeY) / piece.scale));
    ctx.restore();
    return found;
  }

  feedback(event, color) {
    if (event.type === 'return') {
      if (!this.motion.matches) this.returns.set(event.piece.id, { ...event, time: this.time });
      return;
    }
    const { piece, points, combo, type } = event;
    const won = type === 'win';
    if (won) this.effects = [];
    else if (this.effects.length >= 3) this.effects.shift();
    const stars = this.motion.matches ? [] : Array.from({ length: won ? 55 : 17 }, (_, i) => {
      const angle = i * 2.39996;
      const speed = 28 + Math.random() * (won ? 155 : 76);
      return { vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 15, size: 1 + Math.random() * (won ? 5 : 3), life: .36 + Math.random() * .6 };
    });
    this.effects.push({ x: piece.x, y: piece.y, points, combo, color, stars, age: 0 });
    this.shake = this.motion.matches ? 0 : won ? .3 : .115;
    if (won) this.reveal = this.motion.matches ? 0 : 1.15;
  }

  background(ctx, level) {
    ctx.fillStyle = gradient(ctx, 0, 0, WIDTH, HEIGHT, [[0, '#18253c'], [.46, '#182037'], [1, '#0a0e1b']]);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.image.naturalWidth) {
      const scale = Math.max(WIDTH / this.image.naturalWidth, HEIGHT / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      ctx.drawImage(this.image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
      ctx.fillStyle = gradient(ctx, 0, 0, 0, HEIGHT, [[0, '#0d1429cb'], [.43, '#17172ab9'], [1, '#0a0e1cf5']]);
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
    glow(ctx, WIDTH * .72, 214, 290, level.horizon + '41');
    glow(ctx, WIDTH * .18, 490, 260, level.sky + '61');
    for (const [x, y, size, offset] of this.dust) {
      const drift = this.motion.matches ? 0 : this.time;
      ctx.globalAlpha = .14 + .29 * (.5 + .5 * Math.sin(drift * 1.3 + offset));
      ctx.fillStyle = level.light;
      const rise = drift * (size + .5) * 5 % HEIGHT;
      star(ctx, x + Math.sin(drift * .25 + offset) * 7, (y - rise + HEIGHT) % HEIGHT, 1 + size * 2);
    }
    ctx.globalAlpha = 1;
  }

  framing(ctx, level, x, y, width, height) {
    glow(ctx, x + width / 2, y + height / 2, width * .8, level.horizon + '65');
    ctx.save();
    ctx.shadowColor = '#050813cc';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    rounded(ctx, x - 10, y - 10, width + 20, height + 20, 16,
      gradient(ctx, x, y, x + width, y + height, [[0, '#f4d19c'], [.19, '#866a75'], [.46, '#372e4b'], [.73, '#c7a282'], [1, '#584352']]));
    ctx.restore();
    rounded(ctx, x - 5, y - 5, width + 10, height + 10, 10, '#14172e', '#f8d8a462');
    rounded(ctx, x, y, width, height, 6, '#0a1125');
  }

  sweep(ctx, level, x, y, w, h, phase, opacity) {
    const center = x + phase * (w + 240) - 120;
    const shine = gradient(ctx, center - 54, y, center + 54, y + 34, [[0, '#fff9db00'], [.49, level.light + 'c3'], [.52, '#fffdecdc'], [1, '#fff9db00']]);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 6);
    ctx.clip();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = opacity;
    ctx.fillStyle = shine;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  title(ctx, game) {
    const { level } = game;
    const x = 46, y = 96, w = 328, h = 292;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f0d69e';
    ctx.font = '600 11px system-ui';
    ctx.letterSpacing = '3px';
    ctx.fillText('LUMINOUS GALLERY', WIDTH / 2, 44);
    ctx.letterSpacing = '0px';
    ctx.fillStyle = '#e6cda194';
    star(ctx, WIDTH / 2, 64, 7);
    this.framing(ctx, level, x, y, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 6);
    ctx.clip();
    ctx.drawImage(this.art, x, y, w, h);
    ctx.restore();
    if (!this.motion.matches) this.sweep(ctx, level, x, y, w, h, (this.time % 7) / 7, .24);
    ctx.textAlign = 'left';
    ctx.font = '600 10px system-ui';
    ctx.fillStyle = '#fff1c8';
    rounded(ctx, x + 10, y + 10, 57, 22, 5, '#17142bdd');
    ctx.fillStyle = '#fff1c8';
    ctx.fillText('NO. ' + number(game.levelIndex + 1), x + 19, y + 25);
  }

  tile(ctx, piece, x, y, scale, options = {}) {
    const { w, h } = piece;
    const path = this.path(piece);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    if (options.ghost) {
      ctx.lineWidth = 1.05;
      ctx.strokeStyle = options.preview ? '#fff6dc69' : '#e4d8c14a';
      ctx.stroke(path);
      ctx.restore();
      return;
    }
    if (options.loose) {
      ctx.shadowColor = options.active ? '#d9f9ffb0' : '#02030dc9';
      ctx.shadowBlur = options.active ? 15 : 10;
      ctx.shadowOffsetY = options.active ? 2 : 5;
      ctx.fillStyle = '#141324';
      ctx.fill(path);
      ctx.shadowColor = 'transparent';
    }
    ctx.save();
    ctx.clip(path);
    ctx.drawImage(this.art, BOARD.x - piece.x, BOARD.y - piece.y, BOARD.width, BOARD.height);
    if (options.loose) {
      ctx.fillStyle = gradient(ctx, -w / 2, -h / 2, w / 4, h / 2, [[0, '#fff3c857'], [.29, '#ffffff08'], [.65, '#ffffff00'], [1, '#110c2847']]);
      ctx.fillRect(-w, -h, w * 2, h * 2);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#13132887';
      ctx.stroke(path);
    }
    ctx.restore();
    ctx.strokeStyle = options.active ? '#fff4c6' : options.loose ? '#ffebbecc' : '#ffedbe56';
    ctx.lineWidth = options.active ? 2.35 : options.loose ? 1.55 : .75;
    ctx.stroke(path);
    ctx.restore();
  }

  board(ctx, game, selection) {
    const { x, y, width, height } = BOARD;
    const { level } = game;
    this.framing(ctx, level, x, y, width, height);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 6);
    ctx.clip();
    const won = game.phase === 'win';
    ctx.globalAlpha = won ? 1 : game.preview ? .77 : .20;
    ctx.drawImage(this.art, x, y, width, height);
    ctx.globalAlpha = 1;
    if (!won) {
      for (const piece of game.pieces) {
        this.tile(ctx, piece, piece.x, piece.y, 1, piece.placed ? {} : { ghost: true, preview: game.preview });
      }
    }
    ctx.restore();
    if (won) {
      if (this.reveal) this.sweep(ctx, level, x, y, width, height, 1 - this.reveal / 1.15, .6);
      return;
    }
    rounded(ctx, TRAY.x - 7, TRAY.y - 4, TRAY.width + 14, TRAY.height + 8, 15, '#080e20a8', '#efdcaf23');
    for (const piece of game.visiblePieces) {
      if (game.drag?.piece === piece) continue;
      const flight = this.returns.get(piece.id);
      const t = flight ? Math.min(1, (this.time - flight.time) / .23) : 1;
      if (t === 1 && flight) this.returns.delete(piece.id);
      const decay = (1 - t) ** 3;
      this.tile(ctx, piece,
        piece.homeX + (flight ? (flight.fromX - piece.homeX) * decay : 0),
        piece.homeY + (flight ? (flight.fromY - piece.homeY) * decay : 0),
        piece.scale + (1 - piece.scale) * decay,
        { loose: true, active: piece.id === selection });
    }
    if (game.drag) {
      const { piece, x: dragX, y: dragY } = game.drag;
      if (game.canSnap()) {
        glow(ctx, piece.x, piece.y, Math.max(piece.w, piece.h) * .82, level.light + '76');
        this.tile(ctx, piece, piece.x, piece.y, 1, { active: true });
      }
      this.tile(ctx, piece, dragX, dragY, 1, { loose: true, active: true });
    }
  }

  bursts(ctx, dt) {
    for (const effect of this.effects) {
      effect.age += dt;
      const { x, y, age, stars, points, combo, color } = effect;
      for (const particle of stars) {
        if (age >= particle.life) continue;
        ctx.globalAlpha = 1 - age / particle.life;
        ctx.fillStyle = color;
        star(ctx, x + particle.vx * age, y + particle.vy * age + 43 * age * age, particle.size);
      }
      ctx.globalAlpha = Math.min(1, (1.1 - age) * 3);
      ctx.font = '750 17px system-ui';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#171326';
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.fillStyle = '#fff2bc';
      const label = '+' + points + (combo > 1 ? '  ×' + combo : '');
      const rise = this.motion.matches ? 18 : 10 + age * 44;
      ctx.strokeText(label, x, y - rise);
      ctx.fillText(label, x, y - rise);
    }
    ctx.globalAlpha = 1;
    this.effects = this.effects.filter(effect => effect.age < 1.1);
  }

  render(game, dt, selection) {
    const ctx = this.ctx;
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt);
    this.reveal = Math.max(0, this.reveal - dt);
    if (this.currentArt !== game.level) {
      this.art = createPainting(game.level);
      this.currentArt = game.level;
    }
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    this.background(ctx, game.level);
    ctx.save();
    ctx.translate(Math.sin(this.shake * 97) * this.shake * 9, Math.cos(this.shake * 113) * this.shake * 6);
    if (game.phase === 'ready') this.title(ctx, game);
    else this.board(ctx, game, selection);
    this.bursts(ctx, dt);
    ctx.restore();
  }
}
