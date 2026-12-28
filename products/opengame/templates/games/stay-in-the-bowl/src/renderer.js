import { BOARD, PHYSICS, PIECES, clamp } from './config.js';

const TAU = Math.PI * 2;
const FONT = 'system-ui, sans-serif';
const finishColors = ['#fff0b6', '#ffd078', '#ffa889', '#c4fff0', '#c7b5ff'];
const titlePieces = [
  ['mint', -106, -62, -0.4], ['amber', -66, -113, 0.1], ['grape', -14, -137, 0.3],
  ['lemon', 48, -115, -0.2], ['pink', 101, -68, 0.42], ['blue', 35, -2, -0.32], ['plum', -29, 6, 0.16],
];

function fillPath(ctx, color) {
  ctx.fillStyle = color;
  ctx.fill();
}

function strokePath(ctx, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function gradient(ctx, x0, y0, x1, y1, stops) {
  const paint = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [position, color] of stops) paint.addColorStop(position, color);
  return paint;
}

function ellipse(ctx, x, y, rx, ry, paint, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
  fillPath(ctx, paint);
}

function diamond(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x + 0.5, y - 0.5, x + radius * 0.75, y);
  ctx.quadraticCurveTo(x + 0.5, y + 0.5, x, y + radius);
  ctx.quadraticCurveTo(x - 0.5, y + 0.5, x - radius * 0.75, y);
  ctx.quadraticCurveTo(x - 0.5, y - 0.5, x, y - radius);
  fillPath(ctx, color);
}

function pieceOutline(ctx, spec) {
  const r = spec.radius;
  ctx.beginPath();
  if (spec.shape === 'marble') {
    ctx.arc(0, 0, r, 0, TAU);
  } else if (spec.shape === 'bonbon') {
    ctx.roundRect(-r * 0.88, -r * 0.82, r * 1.76, r * 1.64, r * 0.5);
  } else {
    const star = spec.shape === 'star';
    const corners = star ? 10 : 6;
    for (let i = 0; i < corners; i++) {
      const angle = i * TAU / corners - Math.PI / 2;
      const radius = star && i % 2 ? r * 0.63 : r;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
}

function drawPiece(ctx, kind, x, y, rotation, scale = 1, shadow = true) {
  const spec = PIECES[kind];
  const r = spec.radius;
  const [light, bright, body, dark] = spec.colors;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.scale(scale, scale);
  const gloss = ctx.createRadialGradient(-r * 0.35, -r * 0.52, 0, 0, 0, r * 1.15);
  gloss.addColorStop(0, light);
  gloss.addColorStop(0.34, bright);
  gloss.addColorStop(0.74, body);
  gloss.addColorStop(1, dark);

  if (spec.shape === 'bonbon') {
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * r * 0.69, 0);
      ctx.lineTo(side * r * 1.12, -r * 0.47);
      ctx.quadraticCurveTo(side * r * 1.31, 0, side * r * 1.14, r * 0.42);
      ctx.closePath();
      fillPath(ctx, gloss);
      strokePath(ctx, dark, 1);
    }
  }
  pieceOutline(ctx, spec);
  if (shadow) {
    ctx.shadowColor = '#170e2d94';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 4;
  }
  fillPath(ctx, gloss);
  ctx.shadowColor = 'transparent';
  strokePath(ctx, dark, 1.3);
  ctx.clip();
  if (spec.shape === 'marble' || spec.shape === 'bonbon') {
    ctx.beginPath();
    ctx.moveTo(-r * 1.1, r * 0.23);
    ctx.bezierCurveTo(-r * 0.4, r * 0.59, r * 0.03, -r * 0.23, r * 1.04, -r * 0.03);
    strokePath(ctx, bright + 'a0', r * 0.35);
    ctx.beginPath();
    ctx.moveTo(-r * 1.12, r * 0.43);
    ctx.bezierCurveTo(-r * 0.36, r * 0.74, r * 0.1, -r * 0.12, r * 1.04, r * 0.13);
    strokePath(ctx, light + '8c', r * 0.08);
  } else {
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.31, -r * 0.1);
    ctx.lineTo(r * 0.87, r * 0.46);
    ctx.lineTo(0, r * 0.24);
    ctx.lineTo(-r * 0.82, r * 0.5);
    ctx.lineTo(-r * 0.34, -r * 0.1);
    ctx.closePath();
    fillPath(ctx, bright + '78');
    strokePath(ctx, light + '70', 0.9);
  }
  ellipse(ctx, -r * 0.34, -r * 0.48, r * 0.31, r * 0.12, '#fffdf2d9', -0.42);
  ellipse(ctx, r * 0.34, r * 0.53, r * 0.1, r * 0.06, light + '99', -0.35);
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdropCanvas = document.createElement('canvas');
    this.background = new Image();
    this.background.addEventListener('load', () => this.paintBackdrop());
    this.background.src = './assets/bg.jpg';
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.clear();
    this.resize();
  }

  clear() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.pulse = 0;
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    this.width = width || 1;
    this.height = height || 1;
    this.pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * this.pixelRatio);
    this.canvas.height = Math.round(this.height * this.pixelRatio);
    this.scale = Math.min(this.width / BOARD.width, this.height / BOARD.height);
    this.left = (this.width - BOARD.width * this.scale) / 2;
    this.top = (this.height - BOARD.height * this.scale) / 2;
    this.backdropCanvas.width = this.canvas.width;
    this.backdropCanvas.height = this.canvas.height;
    this.paintBackdrop();
  }

  clientToBoardX(clientX) {
    return (clientX - this.canvas.getBoundingClientRect().left - this.left) / this.scale;
  }

  paintBackdrop() {
    const ctx = this.backdropCanvas.getContext('2d', { alpha: false });
    const { width, height } = this;
    ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, 0, 0, height, [[0, '#221a3f'], [0.54, '#a35f62'], [0.72, '#e6a16e'], [1, '#251d3a']]);
    ctx.fillRect(0, 0, width, height);
    if (this.background.naturalWidth && this.background.naturalHeight) {
      const scale = Math.max(width / this.background.naturalWidth, height / this.background.naturalHeight);
      const w = this.background.naturalWidth * scale;
      const h = this.background.naturalHeight * scale;
      ctx.drawImage(this.background, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, height, [[0, '#20163265'], [0.39, '#24173537'], [0.65, '#42213a11'], [1, '#160f29d6']]);
    ctx.fillRect(0, 0, width, height);
    const vignette = ctx.createRadialGradient(width / 2, height * 0.54, Math.min(width, height) * 0.24, width / 2, height * 0.54, Math.hypot(width, height) * 0.55);
    vignette.addColorStop(0, '#22163700');
    vignette.addColorStop(1, '#190d2bc0');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  atmosphere(time, centerY) {
    const ctx = this.ctx;
    const glow = ctx.createRadialGradient(BOARD.center, centerY, 10, BOARD.center, centerY, 247);
    glow.addColorStop(0, '#ffd1a042');
    glow.addColorStop(0.5, '#ffaf8731');
    glow.addColorStop(1, '#ffaf8700');
    ellipse(ctx, BOARD.center, centerY, 247, 247, glow);
    for (let i = 0; i < 29; i++) {
      const baseX = 17 + (i * 83) % 389;
      const x = baseX + Math.sin(i + time * 0.7) * 10;
      const y = 307 + (i * 53) % 298 + Math.sin(time + i * 1.7) * 12;
      ctx.globalAlpha = 0.22 + 0.42 * (0.5 + 0.5 * Math.sin(i + time * 0.9));
      if (i % 6 === 0) diamond(ctx, x, y, 5, '#ffdcaa');
      else ellipse(ctx, x, y, i % 4 === 0 ? 1.65 : 0.85, i % 4 === 0 ? 1.65 : 0.85, '#ffd8ae');
    }
    ctx.globalAlpha = 1;
  }

  pedestal(y) {
    const ctx = this.ctx;
    const shade = ctx.createRadialGradient(BOARD.center, y, 6, BOARD.center, y, 162);
    shade.addColorStop(0, '#100921b3');
    shade.addColorStop(1, '#170b2300');
    ctx.save();
    ctx.translate(0, y);
    ctx.scale(1, 0.22);
    ctx.translate(0, -y);
    ellipse(ctx, BOARD.center, y, 162, 162, shade);
    for (const [radius, alpha] of [[146, '44'], [164, '27'], [183, '1d']]) {
      ctx.beginPath();
      ctx.ellipse(BOARD.center, y, radius, radius * 0.7, 0, 0, TAU);
      strokePath(ctx, '#ffd0a2' + alpha, 3);
    }
    ctx.restore();
  }

  bowlBack(radius, depth) {
    const ctx = this.ctx;
    const lip = 27;
    const base = depth + 7;
    ctx.beginPath();
    ctx.moveTo(-radius * 0.37, base - 13);
    ctx.bezierCurveTo(-radius * 0.39, base + 14, radius * 0.39, base + 14, radius * 0.37, base - 13);
    ctx.closePath();
    fillPath(ctx, gradient(ctx, 0, base - 14, 0, base + 17, [[0, '#e2ae98'], [0.52, '#79475f'], [1, '#3c2346']]));
    ellipse(ctx, 0, 0, radius + 3, 34, gradient(ctx, -radius, -30, radius, 25, [[0, '#ffe5b8'], [0.38, '#fff1d8'], [0.75, '#dc9d8f'], [1, '#8f597a']]));
    ellipse(ctx, 0, -1, radius - 5, lip + 2, gradient(ctx, 0, -33, 0, 30, [[0, '#bd8daf'], [0.30, '#674168'], [0.66, '#392645'], [1, '#1e1934']]));
    ctx.beginPath();
    ctx.ellipse(0, -1, radius - 7, lip, 0, Math.PI * 1.08, Math.PI * 1.81);
    strokePath(ctx, '#ffe0ba65', 1.5);
  }

  bowlFront(radius, depth) {
    const ctx = this.ctx;
    const base = depth + 7;
    const wide = radius + 3;
    ctx.beginPath();
    ctx.moveTo(-wide, 0);
    ctx.bezierCurveTo(-radius * 0.88, base * 0.73, -radius * 0.58, base, 0, base);
    ctx.bezierCurveTo(radius * 0.58, base, radius * 0.88, base * 0.73, wide, 0);
    ctx.bezierCurveTo(radius * 0.86, 41, -radius * 0.86, 41, -wide, 0);
    ctx.closePath();
    fillPath(ctx, gradient(ctx, -radius * 0.7, 12, radius * 0.43, base, [
      [0, '#f5c1a8'], [0.19, '#fbdfc3'], [0.37, '#d9a1ab'], [0.61, '#98678d'], [0.84, '#603a66'], [1, '#42244d'],
    ]));
    ctx.save();
    ctx.clip();

    const sheen = ctx.createRadialGradient(-radius * 0.49, 19, 4, -radius * 0.49, 19, radius);
    sheen.addColorStop(0, '#fff8dc86');
    sheen.addColorStop(1, '#fff8dc00');
    ellipse(ctx, -radius * 0.46, 41, radius, base, sheen, 0.22);
    for (const [r, y, bend, tint, weight] of [
      [radius * 0.92, 36, 49, '#fff2c976', 1.2],
      [radius * 0.8, 59, 43, '#522b5c60', 3.2],
      [radius * 0.8, 60, 43, '#ffd9a5a0', 1.1],
      [radius * 0.65, 76, 33, '#ffd6a47b', 1.1],
    ]) {
      ctx.beginPath();
      ctx.moveTo(-r, y - 9);
      ctx.bezierCurveTo(-r * 0.56, y + bend, r * 0.56, y + bend, r, y - 9);
      strokePath(ctx, tint, weight);
    }
    for (let i = -3; i <= 3; i++) {
      const x = i * radius * 0.156;
      const y = base * 0.72 - 2 - i * i * 1.85;
      diamond(ctx, x, y, i === 0 ? 13 : 7, '#ffddabcc');
      if (i !== 3) ellipse(ctx, x + radius * 0.078, y, 1.5, 1.5, '#ffe3b3b8');
    }
    diamond(ctx, 0, base * 0.72 - 2, 6, '#fff2d2');
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(-wide, 0);
    ctx.bezierCurveTo(-radius * 0.86, 42, radius * 0.86, 42, wide, 0);
    strokePath(ctx, '#75445c', 6);
    strokePath(ctx, gradient(ctx, -radius, 0, radius, 22, [[0, '#f9ccaa'], [0.35, '#fff4da'], [0.74, '#ffd7ab'], [1, '#dd9f8e']]), 3.5);
  }

  drawLiveBowl(game) {
    const ctx = this.ctx;
    const { center, rim } = BOARD;
    const { radius, depth } = game.stage;
    const c = Math.cos(game.angle);
    const s = Math.sin(game.angle);

    ctx.save();
    ctx.translate(center, rim);
    ctx.rotate(game.angle);
    this.bowlBack(radius, depth);

    const aboveRim = [];
    for (const p of game.pieces) {
      const dx = p.x - center;
      const dy = p.y - rim;
      const x = dx * c + dy * s;
      const y = dy * c - dx * s;
      if (Math.abs(x) >= radius || y < -38 || y > depth + 4) {
        aboveRim.push(p);
      } else {
        // Compress the simulated depth to match the illustrated mouth of the bowl.
        const projectedY = y > 0 ? y * 0.27 - 9 : y - (38 + y) * 9 / 38;
        drawPiece(ctx, p.kind, x, projectedY, p.rotation - game.angle, 0.98);
      }
    }
    this.bowlFront(radius, depth);
    ctx.restore();
    for (const p of aboveRim) drawPiece(ctx, p.kind, p.x, p.y, p.rotation);
  }

  aimGuide(game, time, aiming) {
    if (!game.nextPiece || game.phase !== 'playing') return;
    const ctx = this.ctx;
    const { chute, center, aimRange, rim } = BOARD;
    const { aimX } = game;
    const spec = PIECES[game.nextPiece];
    const ready = game.cooldown <= 0;
    const target = rim + Math.sin(game.angle) * (aimX - center);
    ctx.save();
    ctx.globalAlpha = ready ? 1 : 0.57;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(center - aimRange, chute);
    ctx.lineTo(center + aimRange, chute);
    strokePath(ctx, '#ffe6bc38', 1);
    for (const x of [center - aimRange, center, center + aimRange]) diamond(ctx, x, chute, 3, '#ffe4bd99');

    ctx.beginPath();
    ctx.setLineDash([1, 9]);
    ctx.moveTo(aimX, chute + 27);
    ctx.lineTo(aimX, target - 8);
    strokePath(ctx, aiming ? '#fff2cebd' : '#ffdeb268', aiming ? 2.7 : 1.8);
    ctx.setLineDash([]);
    ellipse(ctx, aimX, target - 3, aiming ? 11 : 7, 3, aiming ? '#ffe4aadd' : '#ffe4aa7a');
    ctx.beginPath();
    ctx.arc(aimX, chute, spec.radius + 7, 0, TAU);
    strokePath(ctx, aiming ? '#fff0c7' : '#ffe0af63', 1.4);
    if (!ready) {
      ctx.beginPath();
      ctx.arc(aimX, chute, spec.radius + 7, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - game.cooldown / PHYSICS.dropGap));
      strokePath(ctx, '#ffd18a', 2);
    }
    drawPiece(ctx, game.nextPiece, aimX, chute, Math.sin(time * 2) * 0.12);
    ctx.restore();
  }

  titleBowl(game, time) {
    const ctx = this.ctx;
    const y = BOARD.rim - 6;
    const { radius, depth } = game.stage;
    const angle = Math.sin(time * 1.58) * 0.075;
    ctx.save();
    ctx.translate(BOARD.center, y);
    ctx.rotate(angle);
    this.bowlBack(radius, depth);

    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-radius * 0.91, -22);
    ctx.bezierCurveTo(-radius * 0.8, -160, radius * 0.55, -186, radius * 0.86, -56);
    ctx.setLineDash([1, 7]);
    strokePath(ctx, '#ffdcac73', 2);
    ctx.setLineDash([]);
    titlePieces.forEach(([kind, x, startY, a], i) => {
      const dy = Math.sin(time * 1.75 + i * 0.88) * (i < 5 ? 13 : 4);
      const m = x + Math.sin(time * 1.25 + i) * 6;
      drawPiece(ctx, kind, m, startY + dy, a + time * (i % 2 ? 0.6 : -0.44), i === 2 ? 1.18 : 1.02);
      if (i < 5) diamond(ctx, m + 22, startY + dy - 15, 4 + 2 * Math.sin(i + time * 2), '#fff0c8ae');
    });
    this.bowlFront(radius, depth);
    ctx.restore();
  }

  addEvents(events) {
    for (const event of events) {
      const { type, x, y, kind } = event;
      const reduced = this.reducedMotion.matches;
      if (type === 'drop' || type === 'hold' || type === 'loss') continue;
      if (type === 'catch') {
        this.popups.push({ x: clamp(x, 61, 359), y: Math.min(y - 95, BOARD.rim - 52), age: 0, points: event.points, combo: event.combo });
        this.pulse = 0.41;
      }
      if (type === 'spill' || type === 'win') this.shake = reduced ? 0 : (type === 'spill' ? 0.4 : 0.27);
      if (type === 'clink' && event.strength < 140) continue;
      const count = { clink: 7, catch: 13, spill: 27, win: 64 }[type];
      const speed = { clink: 95, catch: 147, spill: 205, win: 265 }[type];
      if (!count) continue;
      for (let i = 0; i < (reduced ? Math.min(count, 4) : count); i++) {
        const angle = Math.random() * TAU;
        const impulse = speed * (0.38 + Math.random() * 0.64);
        this.particles.push({
          x, y: Math.min(y, BOARD.rim + 22), vx: Math.cos(angle) * impulse, vy: Math.sin(angle) * impulse - speed * 0.45,
          age: 0, life: (type === 'win' ? 0.8 : 0.34) + Math.random() * 0.43, size: 1.4 + Math.random() * 3.4,
          color: kind ? PIECES[kind].colors[i % 3] : finishColors[i % finishColors.length],
        });
      }
    }
  }

  effects(dt) {
    const ctx = this.ctx;
    this.pulse = Math.max(0, this.pulse - dt);
    if (this.pulse) {
      const t = 1 - this.pulse / 0.41;
      ctx.beginPath();
      ctx.ellipse(BOARD.center, BOARD.rim + 101, 109 + t * 67, 12 + t * 14, 0, 0, TAU);
      strokePath(ctx, `rgba(255, 219, 156, ${(1 - t) * 0.5})`, 2);
    }
    this.particles = this.particles.filter((p) => {
      p.age += dt;
      if (p.age >= p.life) return false;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 212 * dt;
      ctx.globalAlpha = 1 - p.age / p.life;
      diamond(ctx, p.x, p.y, p.size, p.color);
      return true;
    });
    this.popups = this.popups.filter((p) => {
      p.age += dt;
      if (p.age > 0.83) return false;
      const y = p.y - p.age * 53;
      ctx.globalAlpha = clamp((0.83 - p.age) * 3.8, 0, 1);
      ctx.font = `850 24px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#251331';
      ctx.strokeText(`+${p.points}`, p.x, y);
      ctx.fillStyle = '#fff0b9';
      ctx.fillText(`+${p.points}`, p.x, y);
      if (p.combo > 1) {
        ctx.font = `800 11px ${FONT}`;
        ctx.strokeText(`${p.combo}× COMBO`, p.x, y - 24);
        ctx.fillStyle = '#ffe198';
        ctx.fillText(`${p.combo}× COMBO`, p.x, y - 24);
      }
      return true;
    });
    ctx.globalAlpha = 1;
  }

  draw(game, time, dt, aiming) {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.backdropCanvas, 0, 0);
    ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    ctx.translate(this.left, this.top);
    ctx.scale(this.scale, this.scale);
    const anim = this.reducedMotion.matches ? 0 : time;
    this.atmosphere(anim, BOARD.rim + 17);
    this.shake = Math.max(0, this.shake - dt);
    if (this.shake) ctx.translate(Math.sin(time * 100) * this.shake * 14, Math.cos(time * 112) * this.shake * 8);
    this.pedestal(BOARD.rim + game.stage.depth + 18);
    if (game.phase === 'ready') this.titleBowl(game, anim);
    else {
      this.drawLiveBowl(game);
      this.aimGuide(game, anim, aiming);
      this.effects(game.phase === 'paused' ? 0 : dt);
    }
  }
}
