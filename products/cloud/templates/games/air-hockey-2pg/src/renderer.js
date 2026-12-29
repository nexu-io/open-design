import { PALETTE, TABLE } from './config.js';
import { clamp } from './game.js';

const { width, height, puckRadius, malletRadius } = TABLE;
const cx = width / 2;
const cy = height / 2;

function rounded(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function ellipse(ctx, x, y, rx, ry, fill, stroke) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function gradient(ctx, x1, y1, x2, y2, colors) {
  const paint = ctx.createLinearGradient(x1, y1, x2, y2);
  colors.forEach(([stop, color]) => paint.addColorStop(stop, color));
  return paint;
}

function paintTable(ctx, goal) {
  ctx.save();
  ctx.shadowColor = '#020512d9';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 15;
  rounded(ctx, -16, -21, width + 32, height + 42, 24, '#0a1424');
  ctx.restore();
  const frame = gradient(ctx, -13, 0, width + 13, height, [[0, '#526079'], [.34, '#101b31'], [.75, '#253a4f'], [1, '#3f5c6c']]);
  rounded(ctx, -15, -19, width + 30, height + 38, 22, frame, '#bfdcec60');
  rounded(ctx, -10, -13, width + 20, height + 26, 18, '#081220', '#030914');

  const ice = gradient(ctx, 0, 0, width * .35, height, [[0, '#2d304e'], [.48, '#132b45'], [1, '#113e49']]);
  rounded(ctx, 0, 0, width, height, 9, ice, '#7599b1a0');
  ctx.save();
  ctx.clip();
  const reflection = gradient(ctx, 6, 0, width - 6, 0, [[0, '#080d2484'], [.11, '#c5d8ff29'], [.48, '#8ecfff08'], [.92, '#c5ecff1f'], [1, '#04091868']]);
  ctx.fillStyle = reflection;
  ctx.fillRect(0, 0, width, height);

  ctx.beginPath();
  for (let y = 7; y < height; y += 9) {
    for (let x = 7; x < width; x += 9) {
      ctx.moveTo(x + .7, y);
      ctx.arc(x, y, .7, 0, Math.PI * 2);
    }
  }
  ctx.fillStyle = '#c4e9ff31';
  ctx.fill();

  ctx.lineWidth = 1;
  rounded(ctx, 13, 13, width - 26, height - 26, 3, null, '#abcde742');
  ctx.beginPath();
  ctx.moveTo(1, cy);
  ctx.lineTo(width - 1, cy);
  ctx.strokeStyle = '#a9dcf37d';
  ctx.stroke();
  for (const radius of [46, 67]) ellipse(ctx, cx, cy, radius, radius, radius === 46 ? '#1b324cd3' : null, '#b1e5fb70');
  ctx.fillStyle = '#daefffa0';
  ctx.font = '800 13px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('AIR / HK', cx, cy);
  for (const [y, color] of [[0, PALETTE.pink], [height, PALETTE.ice]]) {
    const inward = y === 0 ? 1 : -1;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, y, goal * .67, 67, 0, y === 0 ? 0 : Math.PI, y === 0 ? Math.PI : Math.PI * 2);
    ctx.strokeStyle = color + '6e';
    ctx.stroke();
    for (const x of [58, width - 58]) {
      ellipse(ctx, x, y + inward * 145, 16, 16, null, color + '42');
      ellipse(ctx, x, y + inward * 145, 2, 2, color + 'a3');
    }
  }
  ctx.restore();

  for (const [y, color] of [[0, PALETTE.pink], [height, PALETTE.ice]]) {
    const up = y === 0;
    ctx.lineWidth = 1;
    rounded(ctx, cx - goal / 2, y + (up ? -18 : 0), goal, 18, 5, '#07111f', color + 'ae');
    const net = gradient(ctx, 0, y - 9, 0, y + 10, [[0, color + '25'], [.5, '#131b2a'], [1, color + '25']]);
    ctx.fillStyle = net;
    ctx.fillRect(cx - goal / 2 + 6, y + (up ? -15 : 2), goal - 12, 13);
    for (let x = cx - goal / 2 + 8; x < cx + goal / 2 - 4; x += 8) {
      ctx.fillStyle = color + '46';
      ctx.fillRect(x, y + (up ? -14 : 3), 1, 10);
    }
    ctx.save();
    ctx.shadowBlur = 11;
    ctx.shadowColor = color;
    for (const x of [5, cx + goal / 2 + 10]) {
      rounded(ctx, x, y + (up ? -4 : 1), cx - goal / 2 - 15, 3, 2, color);
    }
    ctx.restore();
  }
  for (const x of [-11, width + 7]) {
    for (const y of [27, 99, height - 103, height - 31]) rounded(ctx, x, y, 4, 4, 2, '#85a2b9');
    rounded(ctx, x, cy - 26, 4, 52, 2, '#81f7f5a6');
  }
}

function disc(ctx, piece, radius, colors, isPuck = false) {
  const { x, y } = piece;
  const rim = gradient(ctx, x, y - radius, x, y + radius + 5, [[0, colors[1]], [.6, colors[2]], [1, '#070b16']]);
  const face = ctx.createRadialGradient(x - radius * .35, y - radius * .6, 1, x, y, radius * 1.15);
  face.addColorStop(0, colors[0]);
  face.addColorStop(.6, colors[1]);
  face.addColorStop(1, colors[2]);
  ellipse(ctx, x + 4, y + 9, radius * 1.12, radius * .85, '#03081573');
  ellipse(ctx, x, y + 4, radius, radius, rim, '#040b19');
  ellipse(ctx, x, y, radius, radius, face, isPuck ? '#aec7e3a6' : colors[0]);
  ellipse(ctx, x, y, radius * .74, radius * .74, null, '#0c172a7f');
  if (isPuck) {
    ellipse(ctx, x, y, radius * .35, radius * .35, '#5f70843d', '#a8c6dddd');
    return;
  }
  ellipse(ctx, x, y + 2, radius * .47, radius * .47, colors[2]);
  ellipse(ctx, x, y - 1, radius * .44, radius * .44, face, colors[0]);
  ellipse(ctx, x - radius * .16, y - radius * .26, radius * .14, radius * .05, '#ffffffab');
}

export class RinkRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.rink = document.createElement('canvas');
    this.rink.width = (width + 84) * 2;
    this.rink.height = (height + 100) * 2;
    this.photo = new Image();
    this.photo.onload = () => this.paintBackdrop();
    this.photo.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.trail = [];
    this.trailTimer = 0;
    this.shake = this.flash = 0;
    this.flashSide = 'player';
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    this.w = bounds.width;
    this.h = bounds.height;
    this.ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = this.backdrop.width = Math.max(1, Math.round(this.w * this.ratio));
    this.canvas.height = this.backdrop.height = Math.max(1, Math.round(this.h * this.ratio));
    this.paintBackdrop();
  }

  paintBackdrop() {
    if (!this.w || !this.h) return;
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    const { w, h } = this;
    ctx.fillStyle = gradient(ctx, 0, 0, w * .7, h, [[0, '#101b39'], [.48, '#593744'], [1, '#091c2b']]);
    ctx.fillRect(0, 0, w, h);
    if (this.photo.naturalWidth) {
      const fit = Math.max(w / this.photo.naturalWidth, h / this.photo.naturalHeight);
      const dw = this.photo.naturalWidth * fit;
      const dh = this.photo.naturalHeight * fit;
      ctx.drawImage(this.photo, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, h, [[0, '#080d1dc4'], [.53, '#131a375f'], [1, '#071120ef']]);
    ctx.fillRect(0, 0, w, h);
    const vignette = ctx.createRadialGradient(w / 2, h * .48, Math.min(w, h) * .19, w / 2, h * .49, Math.hypot(w, h) * .53);
    vignette.addColorStop(0, '#080e1900');
    vignette.addColorStop(1, '#080b1bc7');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
  }

  point(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    return { x: (clientX - bounds.left - this.left) / this.scale, y: (clientY - bounds.top - this.top) / this.scale };
  }

  cue(event) {
    const { type, x, y, power = .6, side } = event;
    const color = side === 'rival' ? PALETTE.pink : type === 'rail' ? PALETTE.white : PALETTE.ice;
    if (type === 'goal') {
      this.flash = 1;
      this.flashSide = side;
      this.shake = this.reduced ? 0 : 9;
      this.trail = [];
      this.popups.push({
        text: side === 'rival' ? 'CPU SCORES' : event.streak > 1 ? event.streak + ' GOAL STREAK' : 'GOAL +1',
        sub: event.rally >= 3 ? event.rally + ' SHOT RALLY' : '',
        color, x: clamp(x, 106, width - 106), y: side === 'rival' ? height - 113 : 112, life: 1.18,
      });
    } else if (type === 'hit' && power > .82 && !this.reduced) {
      this.shake = Math.max(this.shake, 2.6);
    }
    const count = type === 'goal' ? 46 : type === 'hit' ? Math.ceil(5 + power * 9) : 5;
    if (this.reduced) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 36 + Math.random() * (type === 'goal' ? 240 : 96);
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, color, life: .19 + Math.random() * .44, size: 1 + Math.random() * 2.8 });
    }
  }

  render(game, time, dt) {
    const { ctx } = this;
    if (!this.w || !this.h) return;
    const demo = game.phase === 'title';
    const topMargin = demo ? Math.max(87, this.h * .17) : Math.min(126, this.h * .31);
    const bottomMargin = demo ? Math.max(105, this.h * .14) : 63;
    this.scale = Math.max(.1, Math.min((this.w - 40) / width, (this.h - topMargin - bottomMargin) / height, 1.16));
    this.left = (this.w - width * this.scale) / 2;
    this.top = (this.h - height * this.scale - topMargin - bottomMargin) / 2 + topMargin;
    if (this.goal !== game.stage.goal) {
      this.goal = game.stage.goal;
      const rink = this.rink.getContext('2d');
      rink.resetTransform();
      rink.clearRect(0, 0, this.rink.width, this.rink.height);
      rink.setTransform(2, 0, 0, 2, 84, 88);
      paintTable(rink, this.goal);
    }
    const motion = this.reduced ? 0 : time;
    const puck = demo ? { x: cx + 123 * Math.sin(motion * 1.6), y: cy + 158 * Math.sin(motion * 2.1 + .3) } : game.puck;
    const player = demo ? { x: cx + 91 * Math.cos(motion * 1.6 + .2), y: height - 106 + 30 * Math.sin(motion * 2.1) } : game.player;
    const rival = demo ? { x: cx + 98 * Math.cos(motion * 1.6 + 1.2), y: 149 + 19 * Math.sin(motion * 2.1 + 2) } : game.rival;
    const shake = this.shake * Math.sin(time * 152);
    this.shake = Math.max(0, this.shake - dt * 29);
    ctx.resetTransform();
    ctx.drawImage(this.backdrop, 0, 0);
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ctx.translate(this.left + shake, this.top + shake * .4);
    ctx.scale(this.scale, this.scale);
    ctx.lineWidth = 1;
    ctx.drawImage(this.rink, -42, -44, width + 84, height + 100);

    this.flash = Math.max(0, this.flash - dt * 1.65);
    if (this.flash) {
      ctx.globalAlpha = this.flash * .72;
      const y = this.flashSide === 'rival' ? height : 0;
      const color = this.flashSide === 'rival' ? PALETTE.pink : PALETTE.ice;
      ellipse(ctx, cx, y, this.goal * .68, 15, color + '57', color);
      ctx.globalAlpha = 1;
    }

    if (!this.reduced && (demo || game.phase === 'playing')) {
      this.trailTimer += dt;
      if (this.trailTimer > .022) {
        if (demo || Math.hypot(puck.vx, puck.vy) > 270) this.trail.push({ x: puck.x, y: puck.y, life: .16 });
        this.trailTimer = 0;
      }
    }
    for (const mark of this.trail) {
      mark.life -= dt;
      if (mark.life <= 0) continue;
      ctx.globalAlpha = mark.life * 2.9;
      ellipse(ctx, mark.x, mark.y, 3 + mark.life * 23, 3 + mark.life * 23, '#c6fbff');
    }
    this.trail = this.trail.filter(mark => mark.life > 0);
    ctx.globalAlpha = 1;

    disc(ctx, rival, malletRadius, PALETTE.roseMallet);
    disc(ctx, player, malletRadius, PALETTE.tealMallet);
    disc(ctx, puck, puckRadius, PALETTE.puck, true);
    if (!demo && game.phase === 'playing' && game.serve) {
      const progress = 1 - game.serve / TABLE.serveDelay;
      ellipse(ctx, cx, cy, 17 + progress * 15, 17 + progress * 15, null, '#d5fff197');
    }
    this.paintEffects(ctx, dt);
  }

  paintEffects(ctx, dt) {
    for (const spark of this.particles) {
      spark.life -= dt;
      if (spark.life <= 0) continue;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.vy += 110 * dt;
      ctx.globalAlpha = Math.min(1, spark.life * 2.6);
      ctx.fillStyle = spark.color;
      ctx.fillRect(spark.x, spark.y, spark.size, spark.size);
    }
    this.particles = this.particles.filter(spark => spark.life > 0);
    ctx.textAlign = 'center';
    for (const popup of this.popups) {
      popup.life -= dt;
      if (popup.life <= 0) continue;
      ctx.globalAlpha = Math.min(1, popup.life * 4);
      const y = popup.y - (this.reduced ? 0 : (1.18 - popup.life) * 29);
      ctx.fillStyle = popup.color;
      ctx.strokeStyle = '#0a1528';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.font = 'italic 950 25px system-ui';
      ctx.strokeText(popup.text, popup.x, y);
      ctx.fillText(popup.text, popup.x, y);
      ctx.font = '850 11px system-ui';
      ctx.fillText(popup.sub, popup.x, y + 16);
    }
    this.popups = this.popups.filter(popup => popup.life > 0);
    ctx.globalAlpha = 1;
  }
}
