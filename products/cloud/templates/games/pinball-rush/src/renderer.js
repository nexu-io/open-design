import { HEIGHT, WIDTH, apronRail, flipper, inlays, innerRail, outerRail, shooter, slings } from './config.js';
import { flipperTip } from './game.js';

const TAU = Math.PI * 2;

function line(ctx, points, color, width = 1, closed = false) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  if (closed) ctx.closePath();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function disc(ctx, x, y, radius, fill) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function ring(ctx, x, y, radius, color, width = 1, start = 0, end = TAU) {
  ctx.beginPath();
  ctx.arc(x, y, radius, start, end);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function vertical(ctx, y, end, colors) {
  const gradient = ctx.createLinearGradient(0, y, 0, end);
  colors.forEach(([at, color]) => gradient.addColorStop(at, color));
  return gradient;
}

function text(ctx, value, x, y, size, color, weight = 800) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}

function drawMetalRail(ctx, route, tint, width = 9) {
  line(ctx, route, '#03040d', width + 6);
  line(ctx, route, '#302846', width);
  line(ctx, route, '#8881a3', width * 0.56);
  line(ctx, route, '#211d37', width * 0.35);
  line(ctx, route, tint + 'b8', 1.2);
}

export class PinballRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.board = document.createElement('canvas');
    this.background = new Image();
    this.background.onload = () => { this.cachedLevel = null; };
    this.background.src = './assets/bg.jpg';
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
    this.clear();
  }

  clear() {
    this.particles = [];
    this.popups = [];
    this.trail = [];
    this.shake = 0;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const density = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(bounds.width * density));
    this.canvas.height = Math.max(1, Math.round(bounds.height * density));
    this.board.width = this.canvas.width;
    this.board.height = this.canvas.height;
    this.cachedLevel = null;
  }

  event(event, palette) {
    if (event.type === 'launch') this.trail = [];
    if (!event.x || ['start', 'launch'].includes(event.type)) return;
    const color = event.color || (event.type === 'target' ? palette.hot : palette.main);
    const count = this.reducedMotion ? 4 : event.points ? 15 : 8;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 30 + Math.random() * 180;
      const life = 0.24 + Math.random() * 0.42;
      this.particles.push({ x: event.x, y: event.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life, color, size: 1 + Math.random() * 2.4 });
    }
    if (event.points) {
      this.popups.push({
        x: event.x, y: event.y - 23, life: 0.95, color,
        label: event.type === 'bank' ? `BANK +${event.points}` : `+${event.points}`,
        combo: event.multiplier > 1 ? `${event.multiplier}× COMBO` : '',
      });
    }
    if (!this.reducedMotion) this.shake = Math.max(this.shake, event.type === 'bank' ? 6 : event.points ? 3.2 : 1.6);
  }

  paintBoard(level) {
    const ctx = this.board.getContext('2d');
    ctx.setTransform(this.board.width / WIDTH, 0, 0, this.board.height / HEIGHT, 0, 0);
    const p = level.palette;
    ctx.fillStyle = vertical(ctx, 0, HEIGHT, [[0, '#111a32'], [.63, '#141027'], [1, '#090811']]);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.background.naturalWidth) {
      const image = this.background;
      const scale = Math.max(WIDTH / image.width, HEIGHT / image.height);
      ctx.drawImage(image, (WIDTH - image.width * scale) / 2, (HEIGHT - image.height * scale) / 2, image.width * scale, image.height * scale);
    }

    const points = [...outerRail.slice(0, -1), [381, 660], [333, 685], [68, 685], [29, 650]];
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fillStyle = vertical(ctx, 80, 685, [[0, '#13132cbf'], [.47, p.dark + '9c'], [1, '#151027e2']]);
    ctx.fill();
    ctx.save();
    ctx.clip();

    const bloom = ctx.createRadialGradient(187, 270, 16, 187, 280, 270);
    bloom.addColorStop(0, p.main + '28');
    bloom.addColorStop(0.7, p.dark + '3c');
    bloom.addColorStop(1, '#05051836');
    ctx.fillStyle = bloom;
    ctx.fillRect(25, 75, 360, 615);
    for (let x = 40; x <= 360; x += 14) {
      for (let y = 100; y <= 690; y += 14) disc(ctx, x, y, 0.7, '#e0d0ff24');
    }

    const crest = [[187, 156], [299, 241], [291, 357], [187, 446], [83, 357], [75, 241]];
    line(ctx, crest, p.main + '50', 1.6, true);
    line(ctx, [[187, 169], [285, 247], [278, 350], [187, 427], [96, 350], [89, 247]], p.cool + '24', 1, true);
    const circuit = [[41, 410], [63, 389], [63, 307], [89, 281], [89, 171], [121, 140], [128, 112]];
    line(ctx, circuit, p.cool + '49', 1.2);
    line(ctx, circuit.map(([x, y]) => [374 - x, y]), p.main + '5c', 1.2);
    line(ctx, [[59, 567], [145, 648], [229, 648], [315, 567]], p.hot + '47', 1.2);
    line(ctx, [[71, 578], [145, 654], [229, 654], [303, 578]], p.cool + '31');
    for (const x of [52, 321]) {
      for (let i = 0; i < 5; i++) line(ctx, [[x - 5, 197 + i * 13], [x + 5, 189 + i * 13]], p.cool + '47', 2);
    }
    text(ctx, 'R U S H', 187, 403, 18, '#e4caff57', 950);
    text(ctx, 'B O N U S   L A N E', 187, 465, 8, '#d4c6f976');
    text(ctx, 'D R A I N', 187, 664, 8, '#ad9dc778');
    ctx.restore();

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.fillStyle = vertical(ctx, 150, 630, [[0, p.cool + '26'], [.78, '#06091a'], [1, p.main + '32']]);
    ctx.fillRect(348, 166, 30, 469);
    drawMetalRail(ctx, outerRail, p.main);
    drawMetalRail(ctx, innerRail, p.cool, 7);
    drawMetalRail(ctx, apronRail, p.cool, 7);
    for (const route of slings) {
      ctx.beginPath();
      route.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
      ctx.fillStyle = vertical(ctx, 444, 540, [[0, '#100920'], [.6, p.dark], [1, '#151025']]);
      ctx.fill();
      drawMetalRail(ctx, route, p.hot, 4);
      line(ctx, route.slice(0, 3), p.hot, 2.2);
    }
    for (const [x, y] of [...level.posts, [100, 80], [298, 80], [39, 497], [333, 495]]) {
      disc(ctx, x, y + 2, 9, '#050514');
      disc(ctx, x, y, 7, vertical(ctx, y - 7, y + 7, [[0, '#f0eaff'], [.38, '#9089ac'], [1, '#2d254c']]));
      ring(ctx, x, y, 6, '#e0d6ff70');
      line(ctx, [[x - 2, y + 2], [x + 2, y - 2]], '#211d35', 1.4);
    }
    this.cachedLevel = level;
  }

  draw(game, clock, dt) {
    if (this.cachedLevel !== game.level) this.paintBoard(game.level);
    const ctx = this.ctx;
    const p = game.level.palette;
    const title = game.phase === 'title';
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    ctx.drawImage(this.board, 0, 0, WIDTH, HEIGHT);
    ctx.save();
    if (this.shake > 0.08) {
      ctx.translate(Math.cos(clock * 153) * this.shake, Math.sin(clock * 131) * this.shake * .65);
      this.shake *= Math.exp(-dt * 16);
    }
    const motion = this.reducedMotion ? 0 : clock;
    for (const [i, [x, y]] of inlays.entries()) {
      const active = title ? Math.sin(motion * 4 - i * 1.6) > 0.15 : game.combo > i + 1 && game.time - game.lastHit < 2.65;
      this.lamp(x, y, p.cool, active);
    }
    for (const [i, bumper] of game.bumpers.entries()) {
      const shine = title ? .2 + .2 * Math.sin(motion * 3.5 - i * 1.8) : Math.max(0, bumper.flashUntil - game.time) * 4;
      this.bumper(bumper, shine);
    }
    for (const target of game.targets) this.target(target, p, title || target.lit || target.flashUntil > game.time);
    for (const paddle of game.flippers) this.paddle(paddle, p);

    this.shooter(game.ball.mode === 'loaded', motion, p);
    if (title) {
      this.ball(302 + Math.sin(motion * 1.6) * 15, 179 + Math.cos(motion * 1.6) * 23);
    } else if (game.phase !== 'gameover') {
      const ball = game.ball;
      if (ball.mode !== 'loaded' && dt > 0 && game.phase === 'playing' && !this.reducedMotion) {
        const last = this.trail[0];
        if (!last || Math.hypot(last.x - ball.x, last.y - ball.y) > 3) {
          this.trail.unshift({ x: ball.x, y: ball.y });
          if (this.trail.length > 7) this.trail.pop();
        }
        this.trail.forEach(({ x, y }, i) => disc(ctx, x, y, 6 - i * .73, p.cool + ['66', '50', '40', '32', '22', '15', '0a'][i]));
      }
      this.ball(ball.x, ball.y);
    }
    this.effects(game.phase === 'paused' ? 0 : dt);
    ctx.restore();
  }

  lamp(x, y, color, active) {
    const ctx = this.ctx;
    ring(ctx, x, y, 11, '#594a75', 2);
    disc(ctx, x, y, 9, active ? color + 'b8' : '#211a36');
    line(ctx, [[x - 4, y + 2], [x, y - 2], [x + 4, y + 2]], active ? '#fff' : color + '65', 1.5);
  }

  bumper({ x, y, radius: r, color }, shine) {
    const ctx = this.ctx;
    const halo = ctx.createRadialGradient(x, y, r * .65, x, y, r * (1.85 + shine * .4));
    halo.addColorStop(0, color + (shine > .45 ? 'a5' : '56'));
    halo.addColorStop(1, color + '00');
    disc(ctx, x, y, r * 2.35, halo);
    disc(ctx, x, y + 5, r + 5, '#05040ecb');
    disc(ctx, x, y + 2, r + 3, vertical(ctx, y - r, y + r, [[0, '#e9e3fa'], [.25, '#696281'], [.62, '#2d2544'], [1, '#0a0815']]));
    disc(ctx, x, y, r, '#140e28');
    ring(ctx, x, y, r - 2, color, 2.5 + shine * 2);
    ring(ctx, x, y, r - 6, color + '36', 1);
    const cap = ctx.createRadialGradient(x - r * .23, y - r * .37, 1, x, y, r * .83);
    cap.addColorStop(0, shine > .45 ? '#fff3ff' : '#c1addf');
    cap.addColorStop(.25, color);
    cap.addColorStop(.65, '#422b5d');
    cap.addColorStop(1, '#171027');
    disc(ctx, x, y - 1, r * .68, cap);
    ring(ctx, x, y - 1, r * .65, '#ffffffba', 1.45, 3.65, 5.3);
    ring(ctx, x, y, r + .4, '#ffffff99', 1, 3.55, 5.35);
    line(ctx, [[x + 2, y - 9], [x - 4, y], [x + 3, y], [x - 1, y + 9]], '#fff3ff', 1.65);
  }

  target({ x, y }, palette, active) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#060511bc';
    ctx.fillRect(-10, -8, 21, 22);
    ctx.fillStyle = vertical(ctx, -9, 10, [[0, active ? palette.hot : '#806a9c'], [.53, active ? palette.dark : '#312446'], [1, '#100a1e']]);
    ctx.fillRect(-9, -9, 18, 18);
    ctx.strokeStyle = active ? '#ffe6ff' : '#bc9bd1';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-8, -8, 16, 16);
    ctx.fillStyle = active ? '#fff3ff' : palette.hot;
    ctx.fillRect(-2, -2, 4, 4);
    ctx.restore();
  }

  paddle(paddle, palette) {
    const ctx = this.ctx;
    const tip = flipperTip(paddle);
    const { x, y } = paddle;
    const color = paddle.side === 1 ? palette.main : palette.cool;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(tip.y - y, tip.x - x));
    const r = flipper.radius;
    const n = flipper.length;
    const shape = () => {
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(n, -r + 2);
      ctx.arc(n, 0, r - 2, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(0, r);
      ctx.arc(0, 0, r, Math.PI / 2, Math.PI * 1.5);
      ctx.closePath();
    };
    shape();
    ctx.shadowBlur = 15;
    ctx.shadowColor = color + '80';
    ctx.fillStyle = vertical(ctx, -r, r, [[0, '#fcf2ff'], [.26, color], [.48, '#6e4a91'], [.72, palette.dark], [1, '#140b28']]);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    line(ctx, [[8, -4], [n - 3, -3]], '#ffefff9e', 1.45);
    disc(ctx, 0, 0, 4.2, '#151026');
    ring(ctx, 0, 0, 4, '#f0eaffad', 1);
    ctx.restore();
  }

  shooter(loaded, time, palette) {
    const ctx = this.ctx;
    const { x, y } = shooter;
    const glow = loaded ? .62 + .3 * Math.sin(time * 6) : .3;
    ctx.save();
    ctx.globalAlpha = glow;
    for (let i = 0; i < 4; i++) line(ctx, [[x - 6, 580 - i * 12], [x, 575 - i * 12], [x + 6, 580 - i * 12]], palette.cool, 1.75);
    ctx.restore();
    for (let i = 0; i < 4; i++) line(ctx, [[x - 8, y + 11 + i * 4], [x + 7, y + 13 + i * 4]], '#bbb1d3', 2);
  }

  ball(x, y) {
    const ctx = this.ctx;
    disc(ctx, x + 2, y + 4, 10, '#050510c4');
    const chrome = ctx.createRadialGradient(x - 2.8, y - 3.8, 0.8, x + 1.4, y + 1.2, 9.5);
    chrome.addColorStop(0, '#fff');
    chrome.addColorStop(.25, '#e1f7ff');
    chrome.addColorStop(.49, '#89a1cb');
    chrome.addColorStop(.68, '#3a3f66');
    chrome.addColorStop(.84, '#d39ce4');
    chrome.addColorStop(1, '#272743');
    disc(ctx, x, y, 8, chrome);
    ring(ctx, x, y, 7.6, '#eff4ff9c', .8);
    disc(ctx, x - 3, y - 3, 1.5, '#fff');
  }

  effects(dt) {
    const ctx = this.ctx;
    this.particles = this.particles.filter(p => p.life > dt);
    this.popups = this.popups.filter(p => p.life > dt);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 175 * dt;
      ctx.globalAlpha = p.life / p.max;
      line(ctx, [[p.x, p.y], [p.x - p.vx * .026, p.y - p.vy * .026]], p.color, p.size);
    }
    for (const p of this.popups) {
      p.life -= dt;
      p.y -= 34 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.shadowColor = '#080318';
      ctx.shadowBlur = 6;
      text(ctx, p.label, p.x, p.y, 18, '#fff2ff', 950);
      if (p.combo) text(ctx, p.combo, p.x, p.y + 16, 10, p.color, 900);
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }
}
