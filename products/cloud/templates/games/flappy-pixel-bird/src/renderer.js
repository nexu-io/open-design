import { FIELD, FLIGHT, PALETTE, clamp } from './config.js';
import { pipeEdges } from './game.js';

const { width, height, floor, ceiling } = FIELD;
const { pipeWidth, lip, capHeight } = FLIGHT;
const motes = Array.from({ length: 27 }, (_, i) => ({
  x: (i * 113 + 22) % width, y: 66 + i * 179 % 584, speed: 4 + i % 6, size: i % 5 ? 1 : 2,
}));

function polygon(ctx, color, points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath();
  ctx.fill();
}

function bird(ctx, x, y, angle, scale, beat) {
  const [ink, rust, orange, amber, gold, cream, visor, aqua] = PALETTE.bird;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.fillStyle = '#0006';
  ctx.fillRect(-12, 8, 26, 8);
  polygon(ctx, ink, [-16,-4,-12,-4,-12,-10,-6,-10,-6,-13,8,-13,8,-10,14,-10,14,-6,18,-6,18,5,13,5,13,10,6,10,6,13,-7,13,-7,10,-13,10,-13,5,-17,5,-17,-2,-20,-2,-20,-7,-16,-7]);
  polygon(ctx, rust, [-14,-3,-10,-3,-10,-8,-4,-8,-4,-11,7,-11,7,-8,12,-8,12,8,5,8,5,11,-6,11,-6,8,-11,8,-11,4,-15,4]);
  polygon(ctx, amber, [-13,-3,-8,-3,-8,-8,-3,-8,-3,-10,6,-10,6,-7,12,-7,12,4,8,4,8,7,-5,7,-5,5,-11,5,-11,2,-14,2]);
  ctx.fillStyle = gold;
  ctx.fillRect(-5, -8, 10, 3);
  ctx.fillRect(0, 4, 9, 3);
  ctx.fillStyle = cream;
  ctx.fillRect(-4, -8, 5, 2);
  ctx.fillRect(4, 5, 5, 2);
  ctx.fillStyle = ink;
  ctx.fillRect(3, -7, 11, 8);
  ctx.fillStyle = visor;
  ctx.fillRect(5, -6, 8, 6);
  ctx.fillStyle = aqua;
  ctx.fillRect(6, -5, 6, 2);
  ctx.fillStyle = '#e1fff6';
  ctx.fillRect(10, -5, 2, 2);
  ctx.fillStyle = orange;
  ctx.fillRect(12, 1, 6, 3);
  ctx.fillStyle = gold;
  ctx.fillRect(12, 0, 6, 2);
  ctx.translate(-8, beat);
  polygon(ctx, ink, [-7,-1,-4,-4,4,-4,6,-1,6,4,2,7,-4,7,-4,5,-7,5]);
  polygon(ctx, orange, [-6,0,-3,-3,3,-3,5,0,5,3,1,6,-3,6,-3,4,-6,4]);
  ctx.fillStyle = gold;
  ctx.fillRect(-3, -2, 5, 2);
  ctx.fillStyle = amber;
  ctx.fillRect(-5, 1, 8, 2);
  ctx.restore();
}

function pipeSegment(ctx, x, edge, upper) {
  const bodyTop = upper ? -3 : edge + capHeight;
  const bodyBottom = upper ? edge - capHeight : floor;
  const capY = upper ? edge - capHeight : edge;
  const bodyX = x + lip;
  const bodyWidth = pipeWidth - lip * 2;
  const body = ctx.createLinearGradient(bodyX, 0, bodyX + bodyWidth, 0);
  for (const [i, stop] of [0, .14, .29, .38, .66, 1].entries()) body.addColorStop(stop, PALETTE.pipe[i]);
  ctx.fillStyle = '#020d1c90';
  ctx.fillRect(bodyX + 5, bodyTop, bodyWidth + 3, bodyBottom - bodyTop);
  ctx.fillRect(x + 5, capY + 4, pipeWidth, capHeight);
  ctx.fillStyle = body;
  ctx.fillRect(bodyX, bodyTop, bodyWidth, bodyBottom - bodyTop);
  ctx.fillStyle = '#d6ffc530';
  ctx.fillRect(bodyX + 18, bodyTop, 2, bodyBottom - bodyTop);
  ctx.fillStyle = '#07353077';
  ctx.fillRect(bodyX + bodyWidth - 9, bodyTop, 6, bodyBottom - bodyTop);

  const cap = ctx.createLinearGradient(0, capY, 0, capY + capHeight);
  [0, .24, .62, 1].forEach((stop, i) => cap.addColorStop(stop, PALETTE.cap[i]));
  ctx.fillStyle = '#082f2b';
  ctx.fillRect(x, capY, pipeWidth, capHeight);
  ctx.fillStyle = cap;
  ctx.fillRect(x + 2, capY + 1, pipeWidth - 4, capHeight - 3);
  ctx.fillStyle = '#e8ffb7aa';
  ctx.fillRect(x + 6, capY + 3, 23, 2);
  ctx.fillStyle = '#123f3466';
  ctx.fillRect(x + pipeWidth - 14, capY + 4, 7, capHeight - 8);
  ctx.fillStyle = '#dcffc0';
  ctx.fillRect(x + 6, capY + 8, 3, 3);
  ctx.fillRect(x + pipeWidth - 9, capY + 8, 3, 3);
}

function drawPipe(ctx, pipe, seconds, showGate = true) {
  const { top, bottom } = pipeEdges(pipe);
  const x = Math.round(pipe.x);
  pipeSegment(ctx, x, Math.round(top), true);
  pipeSegment(ctx, x, Math.round(bottom), false);

  if (!showGate || pipe.cleared) return;
  const y = Math.round(pipe.y);
  const center = x + pipeWidth / 2;
  ctx.save();
  ctx.globalAlpha = .32 + .12 * Math.sin(seconds * 4);
  ctx.strokeStyle = PALETTE.mint;
  ctx.setLineDash([2, 6]);
  ctx.beginPath();
  ctx.moveTo(center, top + 12);
  ctx.lineTo(center, bottom - 12);
  ctx.stroke();
  ctx.globalAlpha = .8;
  polygon(ctx, PALETTE.mint, [center,y-5,center+5,y,center,y+5,center-5,y]);
  ctx.restore();
}

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.reducedMotion = reducedMotion;
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = width;
    this.backdrop.height = height;
    this.background = new Image();
    this.background.onload = () => this.paintBackdrop();
    this.paintBackdrop();
    this.background.src = './assets/bg.jpg';
    this.clear();
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    PALETTE.sky.forEach((color, i) => sky.addColorStop(i / 2, color));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    const img = this.background;
    if (img.naturalWidth) {
      const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      ctx.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
    }
    const bloom = ctx.createRadialGradient(width / 2, 205, 20, width / 2, 235, 235);
    bloom.addColorStop(0, '#51629c72');
    bloom.addColorStop(.62, '#2a477545');
    bloom.addColorStop(1, '#122a4820');
    ctx.fillStyle = bloom;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#07091920';
    for (let y = 0; y < height; y += 4) ctx.fillRect(0, y, width, 1);
  }

  clear() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
    this.wing = 0;
  }

  react({ type, x, y, combo }) {
    const isFlap = type === 'flap';
    const isHit = type === 'hit';
    const isWin = type === 'win';
    const isPerfect = type === 'perfect';
    const color = isHit ? PALETTE.coral : isPerfect || isWin ? PALETTE.mint : PALETTE.gold;
    if (isFlap) this.wing = .15;
    if (!this.reducedMotion.matches) {
      const count = isFlap ? 5 : isHit || isWin ? 28 : 13;
      for (let i = 0; i < count; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 30 + Math.random() * 125;
        const life = .25 + Math.random() * .42;
        this.particles.push({
          x: x - (isFlap ? 13 : 0), y, vx: Math.cos(angle) * speed - (isFlap ? 100 : 0),
          vy: Math.sin(angle) * speed, size: 2 + Math.random() * 4, life, max: life, color,
        });
      }
      if (isHit || isWin) {
        this.shake = isHit ? .26 : .13;
        this.flash = .16;
      }
    }
    if (type === 'score' || isPerfect) {
      const text = isPerfect ? (combo > 1 ? `PERFECT ×${combo}` : 'PERFECT +1') : '+1';
      this.popups.push({ x, y: y - 25, life: .8, text, color });
    }
  }

  update(dt) {
    this.wing = Math.max(0, this.wing - dt);
    this.shake = Math.max(0, this.shake - dt);
    this.flash = Math.max(0, this.flash - dt);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 130 * dt;
    }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.popups) p.life -= dt;
    this.popups = this.popups.filter(p => p.life > 0);
  }

  resize() {
    const scale = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(this.canvas.clientWidth * scale));
    this.canvas.height = Math.max(1, Math.round(this.canvas.clientHeight * scale));
  }

  draw(game, ambient) {
    const ctx = this.ctx;
    const seconds = this.reducedMotion.matches ? 0 : ambient;
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0);
    this.drawMotes(ctx, seconds);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(ambient * 137) * this.shake * 25, Math.cos(ambient * 111) * this.shake * 17);
    if (game.phase === 'title') {
      this.drawAttract(ctx, seconds);
    } else {
      for (const pipe of game.pipes) drawPipe(ctx, pipe, game.seconds);
      const { x, y, velocity } = game.player;
      const angle = clamp(velocity / 700, -.33, .65);
      bird(ctx, x, y, angle, 1, this.wing ? -2 : 2);
    }
    this.drawFloor(ctx, game.phase === 'title' ? seconds * 20 : game.distance);
    ctx.restore();

    for (const p of this.particles) {
      ctx.globalAlpha = p.life / p.max;
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
    }
    for (const p of this.popups) {
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.font = '900 15px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#071522';
      ctx.fillStyle = p.color;
      const y = p.y - (this.reducedMotion.matches ? 0 : (.8 - p.life) * 45);
      ctx.strokeText(p.text, p.x, y);
      ctx.fillText(p.text, p.x, y);
    }
    ctx.globalAlpha = 1;
    if (this.flash > 0) {
      ctx.fillStyle = `rgba(219, 247, 255, ${this.flash})`;
      ctx.fillRect(0, 0, width, height);
    }
  }

  drawMotes(ctx, seconds) {
    ctx.fillStyle = '#8fe6ff';
    for (const [i, mote] of motes.entries()) {
      ctx.globalAlpha = .19 + (1 + Math.sin(seconds * 2 + i)) * .16;
      ctx.fillRect(mote.x, ceiling + (mote.y - seconds * mote.speed % 620 + 620) % 620, mote.size, mote.size);
    }
    ctx.globalAlpha = 1;
  }

  drawAttract(ctx, seconds) {
    pipeSegment(ctx, -22, 234 + Math.round(Math.sin(seconds * 1.2) * 8), false);
    pipeSegment(ctx, 342, 148 + Math.round(Math.cos(seconds) * 8), true);

    const y = 173 + Math.sin(seconds * 2.45) * 8;
    const x = width / 2;
    ctx.strokeStyle = '#9addf84a';
    ctx.beginPath();
    ctx.arc(x, 172, 79, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#a4edff57';
    ctx.setLineDash([3, 7]);
    ctx.beginPath();
    ctx.arc(x, 172, 91, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i < 9; i += 1) {
      const angle = i * 2.4 + seconds * .37;
      const radius = 55 + i * 4.9;
      const px = Math.round(x + Math.cos(angle) * radius);
      const py = Math.round(172 + Math.sin(angle) * radius);
      ctx.fillStyle = i % 3 ? '#99dfff' : PALETTE.gold;
      ctx.fillRect(px, py, i % 3 ? 2 : 4, i % 3 ? 2 : 4);
    }
    bird(ctx, x, y, -.14 + Math.sin(seconds * 2.45) * .06, 3.4, Math.round(Math.sin(seconds * 13) * 2));
  }

  drawFloor(ctx, distance) {
    ctx.fillStyle = '#0b1325';
    ctx.fillRect(0, floor, width, height - floor + 8);
    ctx.fillStyle = '#376071';
    ctx.fillRect(0, floor, width, 2);
    ctx.fillStyle = '#79d5c8';
    for (let x = -(distance % 36); x < width; x += 36) ctx.fillRect(Math.round(x), floor, 14, 2);
  }
}
