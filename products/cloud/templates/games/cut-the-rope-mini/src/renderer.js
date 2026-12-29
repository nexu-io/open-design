import { BOARD, PALETTE as P, PHYSICS } from './config.js';

const { width: W, height: H } = BOARD;
const TAU = Math.PI * 2;

function linear(ctx, x, y, x2, y2, colors) {
  const gradient = ctx.createLinearGradient(x, y, x2, y2);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function oval(ctx, x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function star(ctx, x, y, size, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.sin(time * 1.8) * .14);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5 - Math.PI / 2;
    const r = i % 2 ? size * .51 : size;
    const px = Math.cos(a) * r, py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.shadowColor = '#7e4129b0';
  ctx.shadowOffsetY = 3;
  ctx.shadowBlur = 6;
  ctx.fillStyle = linear(ctx, 0, -size, 0, size, ['#fff8be', '#ffd462', '#ff9d32']);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = '#fff5b9';
  ctx.stroke();
  oval(ctx, -size * .14, -size * .29, size * .10, size * .16, '#fffbed');
  ctx.restore();
}

function shine(ctx, x, y, size, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#fff1c4';
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.quadraticCurveTo(size * .11, -size * .12, size * .72, 0);
  ctx.quadraticCurveTo(size * .11, size * .12, 0, size);
  ctx.quadraticCurveTo(-size * .11, size * .12, -size * .72, 0);
  ctx.quadraticCurveTo(-size * .11, -size * .12, 0, -size);
  ctx.fill();
  ctx.restore();
}

function rope(ctx, pin, ball) {
  const dx = ball.x - pin.x, dy = ball.y - pin.y;
  const length = Math.hypot(dx, dy);
  const sag = Math.min(24, Math.max(0, (pin.length ?? length) - length) * .65);
  ctx.save();
  ctx.translate(pin.x, pin.y);
  ctx.rotate(Math.atan2(dy, dx));
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(length / 2, sag, length, 0);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#553725';
  ctx.lineWidth = 6.3;
  ctx.shadowColor = '#45241791';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 2.5;
  ctx.stroke();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 4.4;
  ctx.strokeStyle = '#c38b54';
  ctx.stroke();
  ctx.lineWidth = 2.1;
  ctx.setLineDash([2.3, 3.4]);
  ctx.strokeStyle = '#ffdd9b';
  ctx.stroke();
  ctx.restore();
}

function metal(ctx, x, y, radius, peg = false) {
  ctx.save();
  ctx.shadowColor = '#59341a94';
  ctx.shadowBlur = radius * .5;
  ctx.shadowOffsetY = 3;
  oval(ctx, x, y, radius, radius, linear(ctx, x, y - radius, x, y + radius, ['#f8d291', '#b36937', '#5d3240']));
  ctx.shadowColor = 'transparent';
  oval(ctx, x, y - .6, radius * .71, radius * .71, linear(ctx, x, y - radius, x, y + radius, ['#663743', '#f6ad65', '#8c533a']));
  if (peg) {
    oval(ctx, x, y - 1, radius * .46, radius * .46, linear(ctx, x, y - radius / 2, x, y + radius / 2, ['#ffecaa', '#c27742']));
    oval(ctx, x - radius * .14, y - radius * .23, radius * .15, radius * .09, '#fff1be');
  } else {
    ctx.beginPath();
    ctx.moveTo(x - 2.4, y + 2);
    ctx.lineTo(x + 2.4, y - 2);
    ctx.strokeStyle = '#543336';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  ctx.restore();
}

function candy(ctx, x, y, radius, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.shadowColor = '#5d222b94';
  ctx.shadowOffsetY = 5;
  ctx.shadowBlur = 10;
  oval(ctx, 0, 0, radius + 1, radius + 1, '#7e293c');
  ctx.shadowColor = 'transparent';
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.clip();
  ctx.fillStyle = linear(ctx, 0, -radius, 0, radius, ['#fff7d4', '#ffe2b0', '#e68868']);
  ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
  ctx.fillStyle = linear(ctx, 0, -radius, 0, radius, ['#ffac91', P.coral, '#a43454']);
  for (let i = -2; i <= 2; i++) {
    const side = i * radius * .65;
    ctx.beginPath();
    ctx.moveTo(side - radius * .45, -radius);
    ctx.bezierCurveTo(side + radius * .5, -radius * .2, side + radius * .48, radius * .43, side + radius * .04, radius);
    ctx.lineTo(side + radius * .41, radius);
    ctx.bezierCurveTo(side + radius * .87, radius * .38, side + radius * .74, -radius * .45, side - radius * .10, -radius);
    ctx.fill();
  }
  const glass = ctx.createRadialGradient(-radius * .34, -radius * .48, 0, 0, 0, radius);
  glass.addColorStop(0, '#ffffffbc');
  glass.addColorStop(.42, '#fff3df26');
  glass.addColorStop(.75, '#ffffff00');
  glass.addColorStop(1, '#651b365e');
  oval(ctx, 0, 0, radius, radius, glass);
  ctx.rotate(-.52);
  oval(ctx, -radius * .06, -radius * .65, radius * .35, radius * .10, '#fffcdece');
  oval(ctx, radius * .40, -radius * .58, radius * .07, radius * .05, '#fff9d6');
  ctx.restore();
}

function creature(ctx, x, y, scale, gaze, time, happy) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  oval(ctx, 0, 24, 49, 10, '#4d2c3752');
  const fin = linear(ctx, 0, -26, 0, 21, ['#ffab8a', '#d46173', '#7c455e']);
  for (const dir of [-1, 1]) {
    ctx.save();
    ctx.scale(dir, 1);
    ctx.beginPath();
    ctx.moveTo(29, -25);
    ctx.bezierCurveTo(37, -31, 47, -32, 46, -25);
    ctx.bezierCurveTo(45, -20, 42, -19, 44, -17);
    ctx.bezierCurveTo(48, -21, 53, -18, 49, -12);
    ctx.bezierCurveTo(47, -9, 43, -8, 46, -5);
    ctx.bezierCurveTo(51, -7, 52, 0, 46, 4);
    ctx.quadraticCurveTo(39, 10, 29, 6);
    ctx.fillStyle = fin;
    ctx.fill();
    ctx.restore();
  }

  ctx.beginPath();
  ctx.moveTo(-34, 18);
  ctx.bezierCurveTo(-48, 9, -42, -18, -32, -29);
  ctx.bezierCurveTo(-25, -38, -8, -41, 0, -35);
  ctx.bezierCurveTo(15, -42, 33, -33, 38, -18);
  ctx.bezierCurveTo(43, -6, 45, 15, 35, 20);
  ctx.quadraticCurveTo(26, 27, 18, 20);
  ctx.quadraticCurveTo(10, 31, 1, 23);
  ctx.quadraticCurveTo(-10, 31, -19, 22);
  ctx.quadraticCurveTo(-29, 27, -34, 18);
  ctx.closePath();
  ctx.fillStyle = linear(ctx, -8, -38, 2, 26, [P.mint, P.teal, P.shell]);
  ctx.fill();
  ctx.strokeStyle = '#164b50';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  oval(ctx, -12, -32, 11, 2.8, '#b2fbd18a');
  oval(ctx, 3, -31, 3, 1.5, '#b2fbd18a');

  const blink = Math.sin(time * 2.4 + 1) > .99;
  for (const dir of [-1, 1]) {
    oval(ctx, dir * 18, -19, 10, 9.4, '#176966');
    oval(ctx, dir * 18, -19.6, 8.4, blink ? 1.3 : 8, '#fff3c4');
    if (!blink) {
      const dx = Math.max(-3, Math.min(3, gaze * .05));
      oval(ctx, dir * 18 + dx, -21, 4.1, 4.8, '#253039');
      oval(ctx, dir * 18 + dx - 1.4, -22.7, 1.4, 1.4, '#fff8ed');
    }
    oval(ctx, dir * 31, -7, 4.6, 2, '#ef9893aa');
  }

  const opening = happy ? 6.5 : 12;
  oval(ctx, 0, .5, 27, opening + 3, '#85edbcbc');
  oval(ctx, 0, 0, 25, opening, linear(ctx, 0, -opening, 0, opening, ['#231c2c', '#48253a', '#652b47']));
  oval(ctx, 3, opening * .57, 10, opening * .37, '#e47991');
  ctx.fillStyle = '#fff3c4';
  for (const side of [-1, 1]) {
    const left = side * 13 - 2.5;
    ctx.beginPath();
    ctx.moveTo(left, -opening * .76);
    ctx.lineTo(left + 5, -opening * .78);
    ctx.quadraticCurveTo(left + 2.8, -opening * .11, left + 1.5, -opening * .34);
    ctx.fill();
  }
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
    this.trails = [];
    this.shake = 0;
    this.time = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(rect.width * ratio));
    this.canvas.height = Math.max(1, Math.round(rect.height * ratio));
  }

  reset() {
    this.particles.length = this.popups.length = this.trails.length = 0;
    this.shake = 0;
  }

  trail(x1, y1, x2, y2) {
    this.trails.push({ x1, y1, x2, y2, life: .15 });
    if (this.trails.length > 35) this.trails.shift();
  }

  effect({ type, x, y, value, combo }) {
    const starHit = type === 'star';
    const won = type === 'victory';
    const cut = type === 'cut';
    if (starHit || won) {
      const label = starHit ? `+${value}${combo > 1 ? '  ×' + combo : ''}` : '+500';
      this.popups.push({ x, y, label, life: .78 });
    }
    this.shake = this.reduced ? 0 : Math.max(this.shake, won ? 3 : cut ? 1.3 : 2);
    const count = this.reduced ? 4 : won ? 30 : starHit ? 15 : cut ? 8 : 9;
    const colors = won ? [P.mint, P.honey, P.coral] : starHit ? [P.honey, P.cream] : cut ? [P.brass, P.cream] : [P.coral, P.cream];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const speed = 24 + Math.random() * (won ? 140 : 88);
      this.particles.push({
        x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 18,
        life: .3 + Math.random() * .48, size: 1.4 + Math.random() * 3.1,
        color: colors[i % colors.length],
      });
    }
  }

  advance(dt) {
    if (!this.reduced) this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 14);
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 160 * dt;
    }
    for (const list of [this.particles, this.popups, this.trails]) {
      for (let i = list.length - 1; i >= 0; i--) {
        list[i].life -= dt;
        if (list[i].life <= 0) list.splice(i, 1);
      }
    }
  }

  draw(game) {
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    const bg = this.background;
    if (bg.complete && bg.naturalWidth) {
      const scale = Math.max(W / bg.naturalWidth, H / bg.naturalHeight);
      const w = bg.naturalWidth * scale, h = bg.naturalHeight * scale;
      ctx.drawImage(bg, (W - w) / 2, (H - h) / 2, w, h);
    } else {
      ctx.fillStyle = linear(ctx, 0, 0, W, H, ['#63504c', '#eac289', '#b8794c', '#4b383a']);
      ctx.fillRect(0, 0, W, H);
    }
    ctx.fillStyle = linear(ctx, 0, 0, 0, H, ['#4f283932', '#a1572c0a', '#431d3038']);
    ctx.fillRect(0, 0, W, H);
    if (game.phase === 'title') {
      this.drawTitle();
      return;
    }

    ctx.save();
    ctx.translate(Math.sin(this.time * 160) * this.shake, Math.cos(this.time * 141) * this.shake * .6);
    const ball = game.candy;
    const mouth = game.mouth;
    if (game.level.motion) {
      const [amplitude] = game.level.motion;
      const [x] = game.level.mouth;
      ctx.fillStyle = '#57353c90';
      ctx.beginPath();
      ctx.roundRect(x - amplitude - 16, mouth.y + 19, amplitude * 2 + 32, 8, 4);
      ctx.fill();
    }
    creature(ctx, mouth.x, mouth.y, mouth.width / 26, ball.x - mouth.x, this.time, game.phase === 'victory');
    for (const peg of game.level.pegs ?? []) metal(ctx, ...peg, true);
    for (const pin of game.ropes) {
      if (!pin.cut) rope(ctx, pin, ball);
      metal(ctx, pin.x, pin.y, 8);
    }
    game.stars.forEach((item, i) => {
      if (item.caught) return;
      star(ctx, item.x, item.y, 13, this.time + i);
      shine(ctx, item.x + 14, item.y - 13, 4, .45 + Math.sin(this.time * 3 + i) * .24);
    });
    if (game.phase !== 'victory') candy(ctx, ball.x, ball.y, PHYSICS.radius, ball.angle);
    if (game.phase === 'playing' && game.levelIndex === 0 && !game.cuts) this.drawGuide(ball);
    this.drawEffects();
    ctx.restore();
  }

  drawTitle() {
    const ctx = this.ctx, t = this.time;
    const halo = ctx.createRadialGradient(180, 241, 24, 180, 241, 155);
    halo.addColorStop(0, '#fff4b77a');
    halo.addColorStop(1, '#ffe5a900');
    oval(ctx, 180, 241, 155, 155, halo);
    ctx.save();
    ctx.strokeStyle = '#fff0bf75';
    ctx.lineWidth = 1.2;
    for (const size of [118, 127]) {
      ctx.beginPath();
      ctx.arc(180, 241, size, Math.PI * .12, Math.PI * 1.88);
      ctx.stroke();
    }
    ctx.setLineDash([2, 6]);
    ctx.beginPath();
    ctx.arc(180, 241, 140, Math.PI * .17, Math.PI * 1.83);
    ctx.stroke();
    ctx.restore();

    const angle = Math.sin(t * 1.55) * .29;
    const pin = { x: 180, y: 94 };
    const ball = { x: pin.x + Math.sin(angle) * 128, y: pin.y + Math.cos(angle) * 128 };
    creature(ctx, 180, 332 + Math.sin(t * 2) * 2, 1.16, ball.x - 180, t, false);
    rope(ctx, pin, ball);
    metal(ctx, pin.x, pin.y, 10);
    candy(ctx, ball.x, ball.y, 34, angle * -1.3 - .28);
    [[106, 238, 16], [260, 195, 19], [246, 297, 13]].forEach(([x, y, r], i) => {
      const bob = Math.sin(t * 2 + i * 2) * 4;
      star(ctx, x, y + bob, r, t + i);
      shine(ctx, x + 19, y + bob - 16, 5, .55 + Math.sin(t * 3 + i) * .29);
    });
  }

  drawGuide(ball) {
    const ctx = this.ctx;
    const y = ball.y - 42;
    const offset = Math.sin(this.time * 3) * 5;
    ctx.save();
    ctx.strokeStyle = '#fff7dc';
    ctx.shadowColor = '#6a4142';
    ctx.shadowBlur = 4;
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(ball.x - 34 + offset, y + 8);
    ctx.quadraticCurveTo(ball.x, y - 1, ball.x + 32 + offset, y - 9);
    ctx.lineTo(ball.x + 22 + offset, y - 14);
    ctx.moveTo(ball.x + 32 + offset, y - 9);
    ctx.lineTo(ball.x + 26 + offset, y + 1);
    ctx.stroke();
    ctx.restore();
  }

  drawEffects() {
    const ctx = this.ctx;
    ctx.save();
    for (const trail of this.trails) {
      ctx.globalAlpha = trail.life / .15;
      ctx.beginPath();
      ctx.moveTo(trail.x1, trail.y1);
      ctx.lineTo(trail.x2, trail.y2);
      ctx.lineCap = 'round';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#ffd897';
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fff8e6';
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.globalAlpha = Math.min(1, p.life * 3);
      oval(ctx, p.x, p.y, p.size, p.size * .76, p.color);
    }
    ctx.font = '800 16px system-ui';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3.5;
    for (const p of this.popups) {
      ctx.globalAlpha = Math.min(1, p.life * 4);
      const y = p.y - 14 - (.78 - p.life) * 41;
      const x = Math.max(54, Math.min(W - 54, p.x));
      ctx.strokeStyle = '#623844';
      ctx.strokeText(p.label, x, y);
      ctx.fillStyle = '#ffe49b';
      ctx.fillText(p.label, x, y);
    }
    ctx.restore();
  }
}
