import { CAPACITY, PALETTE, POUR_TIME } from './config.js';
import { isPure } from './game.js';

const TWO_PI = Math.PI * 2;
const clamp = (value) => Math.min(1, Math.max(0, value));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const vessel = new Path2D('M-18 3H18V22C18 32 28 34 29 46L30 117Q30 133 16 135H-16Q-30 133-30 117L-29 46C-28 34-18 32-18 22Z');
const inside = new Path2D('M-15 4H15V23C15 34 24 36 25 47L26 116Q26 129 15 130H-15Q-26 129-26 116L-25 47C-24 36-15 34-15 23Z');
const hero = [
  { offset: -77, y: 8, angle: -.22, size: .97, colors: 'TTBB' },
  { offset: 79, y: 10, angle: .21, size: .91, colors: 'AARR' },
  { offset: 0, y: -18, angle: -.045, size: 1.14, colors: 'PPRP' }
];

function ellipse(ctx, x, y, rx, ry) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TWO_PI);
  ctx.fill();
}

function sparkle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x + 1, y - 1, x + radius, y);
  ctx.quadraticCurveTo(x + 1, y + 1, x, y + radius);
  ctx.quadraticCurveTo(x - 1, y + 1, x - radius, y);
  ctx.quadraticCurveTo(x - 1, y - 1, x, y - radius);
  ctx.fill();
}

function mark(ctx, type, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = ctx.strokeStyle = '#fff9e9d9';
  ctx.lineWidth = 1.35;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  switch (type) {
    case 'dot': ellipse(ctx, 0, 0, 2, 2); break;
    case 'ring': ctx.arc(0, 0, 2.7, 0, TWO_PI); ctx.stroke(); break;
    case 'diamond': ctx.moveTo(0, -3); ctx.lineTo(3, 0); ctx.lineTo(0, 3); ctx.lineTo(-3, 0); ctx.closePath(); ctx.stroke(); break;
    case 'dash': ctx.moveTo(-3, 0); ctx.lineTo(3, 0); ctx.stroke(); break;
    case 'cross': ctx.moveTo(-3, 0); ctx.lineTo(3, 0); ctx.moveTo(0, -3); ctx.lineTo(0, 3); ctx.stroke(); break;
    case 'waves': ctx.moveTo(-3, -1.5); ctx.lineTo(3, -1.5); ctx.moveTo(-3, 1.5); ctx.lineTo(3, 1.5); ctx.stroke(); break;
    case 'leaf': ctx.ellipse(0, 0, 3.6, 1.7, -.65, 0, TWO_PI); ctx.stroke(); break;
    case 'triangle': ctx.moveTo(0, -3); ctx.lineTo(3, 2); ctx.lineTo(-3, 2); ctx.closePath(); ctx.stroke(); break;
  }
  ctx.restore();
}

function drawBottle(ctx, { x, y, scale, angle = 0 }, contents, options = {}) {
  const { time = 0, active = false, pure = false, marks = true, wave = 1 } = options;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(angle);

  const glass = ctx.createLinearGradient(-30, 0, 30, 0);
  glass.addColorStop(0, '#75659356');
  glass.addColorStop(.16, '#faf5ff95');
  glass.addColorStop(.48, '#ffffff38');
  glass.addColorStop(.79, '#e6d0f577');
  glass.addColorStop(1, '#735a9468');
  ctx.shadowColor = active ? '#9652d1a0' : '#35224345';
  ctx.shadowBlur = active ? 18 : 12;
  ctx.shadowOffsetY = active ? 1 : 6;
  ctx.fillStyle = glass;
  ctx.fill(vessel);
  ctx.shadowBlur = ctx.shadowOffsetY = 0;

  ctx.save();
  ctx.clip(inside);
  let base = 130;
  const merged = [];
  for (const layer of contents) {
    if (merged.at(-1)?.color === layer.color) merged.at(-1).amount += layer.amount;
    else merged.push({ ...layer });
  }
  for (const [index, { color, amount }] of merged.entries()) {
    const ink = PALETTE[color];
    const depth = amount * 19;
    if (depth < .01) continue;
    const line = base - depth;
    const swell = Math.sin(time * 2.4 + index + x * .04) * Math.min(depth * .2, wave);
    const liquid = ctx.createLinearGradient(-15, line, 24, base);
    liquid.addColorStop(0, ink.light);
    liquid.addColorStop(.27, ink.body);
    liquid.addColorStop(1, ink.dark);
    ctx.beginPath();
    ctx.moveTo(-35, line);
    ctx.bezierCurveTo(-12, line + 5 + swell, 12, line - 4 + swell, 35, line);
    ctx.lineTo(35, base + 5);
    ctx.lineTo(-35, base + 5);
    ctx.closePath();
    ctx.fillStyle = liquid;
    ctx.fill();
    ctx.fillStyle = ink.light + 'a8';
    ellipse(ctx, 0, line + swell * .4, 28, Math.min(depth * .26, 2.1));
    if (marks) {
      for (let unit = 0; unit + .65 <= amount; unit++) mark(ctx, ink.mark, 0, base - 10 - unit * 19);
    }
    if (depth > 10) {
      ctx.fillStyle = '#fff8';
      ellipse(ctx, 13, base - depth * .49, 1.25, 1.25);
      ellipse(ctx, -13, base - depth * .73, .8, .8);
    }
    base = line;
  }
  const specular = ctx.createLinearGradient(-24, 0, -9, 0);
  specular.addColorStop(0, '#ffffffb6');
  specular.addColorStop(1, '#ffffff00');
  ctx.fillStyle = specular;
  ctx.beginPath();
  ctx.roundRect(-23, 37, 13, 75, 6);
  ctx.fill();
  ctx.fillStyle = '#ffffff66';
  ctx.beginPath();
  ctx.roundRect(20, 49, 2.5, 65, 2);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = active ? '#9455cc' : pure ? '#fff5cc' : '#69517e80';
  ctx.lineWidth = active ? 2 : 1.25;
  ctx.stroke(vessel);
  ctx.strokeStyle = '#fff9';
  ctx.lineWidth = 1.15;
  ctx.beginPath();
  ctx.moveTo(-22, 115);
  ctx.quadraticCurveTo(-23, 129, -11, 131);
  ctx.lineTo(13, 131);
  ctx.stroke();
  ctx.fillStyle = '#d9c5e9e6';
  ctx.beginPath();
  ctx.roundRect(-21, -1, 42, 8, 4);
  ctx.fill();
  ctx.strokeStyle = '#ffffffbb';
  ctx.stroke();
  ctx.fillStyle = '#614c7b7d';
  ellipse(ctx, 0, 1.5, 16.5, 2.2);
  ctx.fillStyle = '#fff9';
  ellipse(ctx, -8, .5, 6, .9);
  ctx.restore();
}

const layers = (colors) => [...colors].map((color) => ({ color, amount: 1 }));

export class Renderer {
  constructor(canvas, frame) {
    this.canvas = canvas;
    this.frame = frame;
    this.ctx = canvas.getContext('2d');
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.clear();
    this.resize();
  }

  clear() {
    this.particles = [];
    this.popups = [];
    this.rejection = null;
    this.shake = 0;
  }

  resize() {
    const { width, height, left } = this.canvas.getBoundingClientRect();
    const frame = this.frame.getBoundingClientRect();
    this.width = width;
    this.height = height;
    this.boardWidth = frame.width;
    this.offset = frame.left - left;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
  }

  layout(total) {
    const narrow = this.boardWidth < 360;
    const columns = total <= 4 ? total : total <= 8 || narrow ? Math.ceil(total / 2) : 5;
    const rows = Math.ceil(total / columns);
    const gap = Math.min(82, (this.boardWidth - 24) / columns);
    const top = Math.max(157, this.height * .285);
    const bottom = Math.max(top + 105, this.height * .835);
    const rowHeight = (bottom - top) / rows;
    const scale = Math.min(1.15, (gap - 8) / 62, (rowHeight - 26) / 140);
    return Array.from({ length: total }, (_, index) => {
      const row = Math.floor(index / columns);
      const rowLength = Math.min(columns, total - row * columns);
      const x = this.offset + this.boardWidth / 2 + (index % columns - (rowLength - 1) / 2) * gap;
      const y = top + rowHeight * (row + .5) - 70 * scale;
      return { x, y, scale, gap };
    });
  }

  reject(index) {
    this.rejection = { index, start: this.time };
  }

  land({ index, color, earned, completed, combo }, game) {
    const point = this.layout(game.bottles.length)[index];
    const palette = PALETTE[color];
    this.popups.push({
      index, text: combo > 1 ? '+' + earned + '  ×' + combo : '+' + earned, time: 0, completed
    });
    if (this.reduced.matches) return;
    const amount = completed ? 24 : 8;
    for (let i = 0; i < amount; i++) {
      this.particles.push({
        x: point.x, y: point.y + 8, vx: (Math.random() - .5) * (completed ? 210 : 125),
        vy: -30 - Math.random() * 100, life: .3 + Math.random() * .45,
        age: 0, radius: 1 + Math.random() * 2.2, color: i % 2 ? palette.body : palette.light
      });
    }
    if (completed) this.shake = .16;
  }

  draw(game, dt) {
    if (!this.width || !this.height) return;
    if (game.phase !== 'paused') this.time += dt;
    const visualTime = this.reduced.matches ? 0 : this.time;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.background(visualTime);
    if (game.phase === 'title') {
      this.title(visualTime);
      return;
    }
    const positions = this.layout(game.bottles.length);
    ctx.save();
    const effectDt = game.phase === 'paused' ? 0 : dt;
    this.shake = Math.max(0, this.shake - effectDt);
    if (this.shake) ctx.translate(Math.sin(this.shake * 180) * this.shake * 16, 0);
    this.board(game, positions, visualTime);
    this.effects(effectDt, positions);
    ctx.restore();
  }

  background(time) {
    const { ctx, width, height, image } = this;
    const backdrop = ctx.createLinearGradient(0, 0, width * .35, height);
    backdrop.addColorStop(0, '#fff4df');
    backdrop.addColorStop(.56, '#e8e8f6');
    backdrop.addColorStop(1, '#d5c0e3');
    ctx.fillStyle = backdrop;
    ctx.fillRect(0, 0, width, height);
    if (image.naturalWidth) {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const cropWidth = width / scale;
      const cropHeight = height / scale;
      ctx.globalAlpha = .65;
      ctx.drawImage(image, (image.naturalWidth - cropWidth) / 2,
        (image.naturalHeight - cropHeight) / 2, cropWidth, cropHeight, 0, 0, width, height);
      ctx.globalAlpha = 1;
    }
    const x = width / 2;
    const y = height * .48;
    const radius = Math.max(1, Math.min(width * .68, height * .41));
    const halo = ctx.createRadialGradient(x, y, 0, x, y, radius);
    halo.addColorStop(0, '#fff5fdad');
    halo.addColorStop(.65, '#f6ddff3b');
    halo.addColorStop(1, '#e4c7fc00');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < 22; i++) {
      const px = x + Math.sin(i * 9.7) * Math.min(width * .49, 320);
      const py = height * (.1 + ((i * 17) % 31) / 40) + Math.sin(time * .8 + i) * 5;
      ctx.fillStyle = i % 4 ? '#fff9' : '#9b78b83f';
      ellipse(ctx, px, py, i % 3 + .45, i % 3 + .45);
    }
  }

  title(time) {
    const { ctx, width, height, boardWidth } = this;
    const x = width / 2;
    const scale = Math.min(1.26, boardWidth / 290, height / 590);
    const y = height * (height < 590 ? .55 : .50);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 126);
    glow.addColorStop(0, '#dfb8f9b5');
    glow.addColorStop(.8, '#e9c9fd31');
    glow.addColorStop(1, '#eacbff00');
    ctx.fillStyle = glow;
    ellipse(ctx, 0, 0, 126, 126);
    ctx.strokeStyle = '#a481b84d';
    ctx.lineWidth = .75;
    ctx.beginPath();
    ctx.ellipse(0, 6, 118, 91, -.25, 0, TWO_PI);
    ctx.stroke();
    ctx.strokeStyle = '#fffe';
    ctx.beginPath();
    ctx.ellipse(0, 6, 126, 74, .16, .14, 2.76);
    ctx.stroke();
    ctx.filter = 'blur(7px)';
    ctx.fillStyle = '#5333693c';
    ellipse(ctx, 0, 83, 105, 11);
    ctx.filter = 'none';
    for (const [i, bottle] of hero.entries()) {
      drawBottle(ctx, {
        x: bottle.offset, y: bottle.y - 65 + Math.sin(time * 1.5 + i * 1.6) * 3,
        angle: bottle.angle, scale: bottle.size
      }, layers(bottle.colors), { time, marks: false });
    }
    for (const [i, [sx, sy, r]] of [[-116, -44, 8], [103, -47, 12], [-99, 63, 6], [117, 41, 5], [66, -83, 5], [-50, -87, 4]].entries()) {
      ctx.fillStyle = i % 2 ? '#fffef2' : '#a76cd2b5';
      sparkle(ctx, sx, sy, r * (.83 + Math.sin(time * 2 + i) * .17));
    }
    ctx.restore();
  }

  board(game, positions, time) {
    const { ctx } = this;
    const animation = game.animation;
    const progress = animation ? clamp(animation.elapsed / POUR_TIME) : 0;
    const flowing = clamp((progress - .29) / .45);
    const activePositions = positions.map((position, index) => {
      const picked = index === game.selected;
      const rejectAge = this.time - (this.rejection?.start ?? -1);
      const rattle = !this.reduced.matches && this.rejection?.index === index && rejectAge < .28;
      return {
        ...position,
        x: position.x + (rattle ? Math.sin(rejectAge * 58) * (1 - rejectAge / .28) * 4 : 0),
        y: position.y - (picked ? 9 * position.scale : 0)
      };
    });
    const draw = (index, pose) => {
      const contents = layers(game.bottles[index]);
      if (animation?.from === index) {
        let remaining = animation.amount * flowing;
        for (let i = contents.length - 1; i >= 0 && remaining > 0; i--) {
          const taken = Math.min(remaining, 1);
          contents[i].amount -= taken;
          remaining -= taken;
        }
      }
      if (animation?.to === index) contents.push({ color: animation.color, amount: animation.amount * flowing });
      const pure = isPure(game.bottles[index]);
      drawBottle(ctx, pose, contents, {
        time, active: game.selected === index, pure, wave: animation?.to === index ? 4 : 1
      });
    };

    for (const [index, position] of activePositions.entries()) {
      const { x, y, scale } = position;
      ctx.fillStyle = '#58417424';
      ellipse(ctx, x, positions[index].y + 140 * scale, 27 * scale, 4 * scale);
      if (animation?.from !== index) draw(index, position);
      if (isPure(game.bottles[index]) && animation?.from !== index) {
        ctx.fillStyle = '#5f3a86';
        ellipse(ctx, x + 24 * scale, y + 16 * scale, 8, 8);
        ctx.strokeStyle = '#fff4d8';
        ctx.lineWidth = 1.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x + 24 * scale - 3.2, y + 16 * scale);
        ctx.lineTo(x + 24 * scale - 1, y + 16 * scale + 2.2);
        ctx.lineTo(x + 24 * scale + 3.2, y + 16 * scale - 2.2);
        ctx.stroke();
      }
    }
    if (!animation) return;

    const from = activePositions[animation.from];
    const to = activePositions[animation.to];
    const direction = Math.sign(to.x - from.x) || 1;
    const travel = ease(Math.min(clamp(progress / .29), clamp((1 - progress) / .22)));
    const pose = {
      x: mix(from.x, to.x - direction * 8 * to.scale, travel),
      y: mix(from.y, to.y - 29 * to.scale, travel),
      scale: from.scale,
      angle: direction * 1.86 * travel
    };
    if (flowing > 0 && flowing < 1) {
      const { light, body } = PALETTE[animation.color];
      const end = to.y + (130 - (game.bottles[animation.to].length + animation.amount * flowing) * (76 / CAPACITY)) * to.scale;
      ctx.strokeStyle = body;
      ctx.lineWidth = 5 * to.scale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pose.x, pose.y + 1);
      ctx.quadraticCurveTo(to.x + direction * 7, to.y + 1, to.x, end);
      ctx.stroke();
      ctx.strokeStyle = light;
      ctx.lineWidth *= .43;
      ctx.stroke();
    }
    draw(animation.from, pose);
  }

  effects(dt, positions) {
    const { ctx } = this;
    for (const particle of this.particles) {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += dt * 230;
      ctx.globalAlpha = clamp(1 - particle.age / particle.life);
      ctx.fillStyle = particle.color;
      sparkle(ctx, particle.x, particle.y, particle.radius);
    }
    this.particles = this.particles.filter((particle) => particle.age < particle.life);
    for (const popup of this.popups) {
      popup.time += dt;
      const point = positions[popup.index];
      const y = point.y - 7 - (this.reduced.matches ? 0 : popup.time * 27);
      ctx.globalAlpha = clamp((.95 - popup.time) * 3);
      ctx.font = (popup.completed ? '750 16px' : '700 13px') + ' system-ui';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#fcf5fff0';
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeText(popup.text, point.x, y);
      ctx.fillStyle = '#63338a';
      ctx.fillText(popup.text, point.x, y);
    }
    this.popups = this.popups.filter((popup) => popup.time < .95);
    ctx.globalAlpha = 1;
  }
}
