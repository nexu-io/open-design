import { FIELD as F, PALETTE } from './config.js';
import { trace } from './game.js';

const TAU = Math.PI * 2;
const mix = (a, b, weight) => a + (b - a) * weight;
const between = (a, b) => mix(a, b, Math.random());

function ellipse(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x0, y0, x1, y1, stops) {
  const fill = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [at, color] of stops) fill.addColorStop(at, color);
  return fill;
}

function ribbon(ctx, fill, path) {
  ctx.beginPath();
  path(ctx);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function star(ctx, x, y, size, fill) {
  ribbon(ctx, fill, path => {
    path.moveTo(x, y - size);
    path.quadraticCurveTo(x + size * .13, y - size * .18, x + size * .68, y);
    path.quadraticCurveTo(x + size * .13, y + size * .18, x, y + size);
    path.quadraticCurveTo(x - size * .13, y + size * .18, x - size * .68, y);
    path.quadraticCurveTo(x - size * .13, y - size * .18, x, y - size);
  });
}

function leaf(ctx, x, y, length, angle, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ribbon(ctx, color, path => {
    path.moveTo(0, 0);
    path.quadraticCurveTo(length * .48, -length * .28, length, 0);
    path.quadraticCurveTo(length * .44, length * .19, 0, 0);
  });
  ctx.strokeStyle = '#c6ec8b46';
  ctx.lineWidth = .85;
  ctx.beginPath();
  ctx.moveTo(3, 0);
  ctx.quadraticCurveTo(length * .5, -length * .045, length * .84, 0);
  ctx.stroke();
  ctx.restore();
}

function cane(ctx, x, y, length, width, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const fill = gradient(ctx, 0, 0, width, 0, [
    [0, '#173d30'], [.24, '#598d40'], [.42, '#a7ca65'], [.57, '#81b24d'], [1, '#214d38'],
  ]);
  ctx.beginPath();
  ctx.roundRect(0, 0, width, length, width * .42);
  ctx.fillStyle = fill;
  ctx.fill();
  for (let joint = 12; joint < length - 5; joint += width * 3.3) {
    ellipse(ctx, width / 2, joint, width * .54, width * .14, '#284a31');
    ellipse(ctx, width / 2, joint - 1.3, width * .48, width * .075, '#bbd27d');
  }
  ctx.restore();
}

function panda(ctx, x, y, scale, { cub = false, blink = false, angle = 0 } = {}) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const ink = gradient(ctx, -20, -36, 24, 44, [[0, '#344548'], [.62, '#202a36'], [1, '#131d2b']]);
  const fur = gradient(ctx, -26, -47, 27, 26, [[0, '#fffce9'], [.52, '#fff9e5'], [1, '#d8d7bd']]);
  if (!cub) {
    ctx.save();
    ctx.rotate(-.38);
    cane(ctx, 32, -42, 115, 8, -.12);
    ctx.restore();
    ellipse(ctx, 0, 63, 46, 9, '#15372d54');
    ellipse(ctx, 0, 26, 37, 36, ink);
    ellipse(ctx, -3, 29, 27, 24, fur);
    ellipse(ctx, -23, 52, 15, 11, ink, -.23);
    ellipse(ctx, 22, 53, 15, 11, ink, .26);
    ellipse(ctx, -24, 53, 7, 4, '#c69895', -.22);
    ellipse(ctx, 23, 54, 7, 4, '#c69895', .23);
    const silk = gradient(ctx, -36, 14, 27, 45, [[0, '#ff9b58'], [.45, '#e74537'], [1, '#8e2934']]);
    ribbon(ctx, silk, path => {
      path.moveTo(-29, 12);
      path.quadraticCurveTo(-40, 22, -60, 19);
      path.lineTo(-53, 32);
      path.lineTo(-64, 43);
      path.quadraticCurveTo(-34, 41, -17, 23);
      path.quadraticCurveTo(6, 37, 29, 19);
      path.lineTo(22, 10);
    });
    ellipse(ctx, -25, 28, 9, 7, '#ed5d40', -.45);
    ellipse(ctx, 35, 27, 11, 15, ink, .36);
    ellipse(ctx, -35, 30, 9, 12, ink, -.43);
  }
  ctx.rotate(angle * .11);
  ellipse(ctx, -28, -36, 16, 17, ink, -.29);
  ellipse(ctx, 28, -36, 16, 17, ink, .29);
  ellipse(ctx, -29, -39, 8, 8, '#657377');
  ellipse(ctx, 29, -39, 8, 8, '#657377');
  ellipse(ctx, 0, -13, 42, 34, fur);
  ellipse(ctx, -17, -14, 11, 14, ink, .37);
  ellipse(ctx, 17, -14, 11, 14, ink, -.37);
  for (const eye of [-16, 16]) {
    if (blink) {
      ellipse(ctx, eye, -15, 4.6, 1.3, '#e0e8cd');
    } else {
      ellipse(ctx, eye, -15, 5.8, 7.1, '#ffffee');
      ellipse(ctx, eye + angle * 2, -14, 3.85, 5.15, '#26352d');
      ellipse(ctx, eye - 1.5 + angle * 2, -16.5, 1.75, 1.85, '#fffdf7');
    }
  }
  ellipse(ctx, -26, .5, 7, 3.9, '#f3a69c93', -.14);
  ellipse(ctx, 26, .5, 7, 3.9, '#f3a69c93', .14);
  ellipse(ctx, 0, 2, 6.2, 4.4, '#2d363b');
  ellipse(ctx, -1.2, .8, 2.2, .8, '#718082');
  ctx.beginPath();
  ctx.moveTo(-8, 7);
  ctx.quadraticCurveTo(0, 17, 8, 7);
  ctx.lineWidth = 2.15;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#4f4540';
  ctx.stroke();
  ctx.restore();
}

function paintBubble(ctx, color, cub) {
  const tone = PALETTE[color];
  const fill = ctx.createRadialGradient(-6, -9, 2, 2, 3, 23);
  fill.addColorStop(0, tone.light);
  fill.addColorStop(.45, tone.mid);
  fill.addColorStop(1, tone.dark);
  ellipse(ctx, 0, 2.4, 18.3, 18.1, '#092a2b72');
  ellipse(ctx, 0, 0, 18.7, 18.7, fill);
  ctx.beginPath();
  ctx.arc(0, 0, 18.1, 0, TAU);
  ctx.strokeStyle = tone.rim;
  ctx.lineWidth = 1.15;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 14.8, .24, 1.58);
  ctx.strokeStyle = '#ffffff67';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  if (cub) {
    ellipse(ctx, 0, 1, 12.9, 12.9, '#fffcda82');
    panda(ctx, 0, 5, .26, { cub: true });
    star(ctx, 11, -9, 4, '#fff7b1');
  } else {
    const ink = '#fff9d998';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.65;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (tone.mark === 'spark') star(ctx, .5, 1, 7, ink);
    else if (tone.mark === 'sun') {
      ctx.beginPath();
      ctx.arc(1, 1.5, 4, 0, TAU);
      for (let index = 0; index < 6; index++) {
        const angle = index * TAU / 6;
        ctx.moveTo(1 + Math.cos(angle) * 6, 1.5 + Math.sin(angle) * 6);
        ctx.lineTo(1 + Math.cos(angle) * 7.4, 1.5 + Math.sin(angle) * 7.4);
      }
      ctx.stroke();
    } else if (tone.mark === 'wave') {
      ctx.beginPath();
      ctx.moveTo(-6, 3);
      ctx.quadraticCurveTo(-2, -4, 2, 1);
      ctx.quadraticCurveTo(5, 4, 7, -1);
      ctx.stroke();
    } else if (tone.mark === 'leaf') {
      ellipse(ctx, 1, 1, 3.7, 6.8, ink, .75);
    } else {
      ribbon(ctx, ink, path => {
        path.moveTo(1, -5.8); path.lineTo(6.3, .7); path.lineTo(1, 7); path.lineTo(-4.4, .7);
      });
    }
  }
  ellipse(ctx, -7.5, -10.8, 5.1, 2.45, '#fffef3dc', -.53);
  ellipse(ctx, -12.8, -6.5, 1.65, 1.15, '#fffef3bc', -.57);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.time = 0;
    this.shake = 0;
    this.kick = 0;
    this.particles = [];
    this.labels = [];
    this.sprites = new Map();
    for (const color of Object.keys(PALETTE)) {
      for (const cub of [false, true]) {
        const sprite = document.createElement('canvas');
        sprite.width = sprite.height = 96;
        const brush = sprite.getContext('2d');
        brush.translate(48, 48);
        brush.scale(2, 2);
        paintBubble(brush, color, cub);
        this.sprites.set(color + Number(cub), sprite);
      }
    }
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 3);
    this.canvas.width = Math.max(1, Math.round(width * ratio));
    this.canvas.height = Math.max(1, Math.round(height * ratio));
  }

  bubble({ x, y, color, cub = false }, scale = 1) {
    const size = 48 * scale;
    this.ctx.drawImage(this.sprites.get(color + Number(cub)), x - size / 2, y - size / 2, size, size);
  }

  backgroundLayer(title) {
    const ctx = this.ctx;
    const { width: w, height: h } = F;
    ctx.fillStyle = gradient(ctx, 0, 0, w, h, [[0, '#54ab8b'], [.51, '#a6e0b6'], [1, '#266650']]);
    ctx.fillRect(0, 0, w, h);
    const image = this.background;
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * scale;
      const ih = image.naturalHeight * scale;
      ctx.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, h, title
      ? [[0, '#073d38af'], [.21, '#286e526a'], [.48, '#258b6330'], [.66, '#257b5450'], [1, '#0e3d32f5']]
      : [[0, '#0b4c47bd'], [.32, '#317d6c83'], [.68, '#2d7d675c'], [1, '#164b3edb']]);
    ctx.fillRect(0, 0, w, h);
    for (let index = 0; index < 18; index++) {
      const x = 12 + (index * 73.7) % 365 + Math.sin(this.time * .39 + index) * 6;
      const y = h - (index * 51.3 + this.time * (5 + index % 4)) % h;
      star(ctx, x, y, 1.8 + index % 3, index % 2 ? '#faffcead' : '#fff2a188');
    }
  }

  bamboo(title) {
    const ctx = this.ctx;
    for (const side of [0, 1]) {
      ctx.save();
      if (side) {
        ctx.translate(F.width, 0);
        ctx.scale(-1, 1);
      }
      if (title) {
        cane(ctx, 5, 234, 460, 11, .035);
        cane(ctx, 17, 330, 190, 6, .12);
        for (const [x, y, length, angle] of [
          [4, 280, 67, -.73], [6, 297, 68, -.1], [9, 307, 52, .48],
          [8, 436, 72, -.44], [8, 461, 58, -.83], [10, 467, 65, .2],
          [6, 525, 58, -.22], [7, 544, 46, .46], [0, 635, 61, -.46],
        ]) leaf(ctx, x, y, length, angle + Math.sin(this.time + y) * .05, y % 3 === 0 ? '#8abb58' : '#3e8750');
      } else {
        cane(ctx, 3, 108, 438, 16);
        cane(ctx, -9, 135, 381, 10);
        leaf(ctx, 9, 483, 26, -.37, '#709e50');
        leaf(ctx, 8, 525, 35, .26, '#77a952');
      }
      ctx.restore();
    }
  }

  titleArt() {
    const ctx = this.ctx;
    const bob = Math.sin(this.time * 2.6);
    const halo = ctx.createRadialGradient(195, 330, 10, 195, 330, 137);
    halo.addColorStop(0, '#fffcc7a3');
    halo.addColorStop(.7, '#fdf7ae48');
    halo.addColorStop(1, '#e8ffc100');
    ellipse(ctx, 195, 330, 137, 137, halo);
    ctx.beginPath();
    ctx.arc(195, 330, 108, 0, TAU);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#fff5bf65';
    ctx.stroke();
    ellipse(ctx, 195, 460, 133, 23, '#1753429c');
    ellipse(ctx, 195, 454, 117, 19, '#4b9f6a');
    ellipse(ctx, 195, 451, 99, 12, '#bad17a72');
    for (const [x, length, angle] of [[116, 44, -2.55], [120, 34, -1.95], [268, 42, -.6], [261, 36, -1.27]]) {
      leaf(ctx, x, 451, length, angle, '#9dcc65');
    }
    panda(ctx, 197, 334 + bob * 4, 1.92, { blink: this.time % 4.4 > 4.25, angle: bob * .35 });
    for (const [x, y, size, color, cub] of [
      [94, 327, 1.13, 'r'], [290, 321, 1.53, 'b', true], [63, 391, .72, 'm'],
      [309, 391, 1, 'p'], [278, 248, .62, 'y'], [111, 258, .53, 'b'],
    ]) this.bubble({ x, y: y + Math.sin(this.time * 2 + x) * 6, color, cub }, size);
    star(ctx, 117, 291, 10, '#fff6bc');
    star(ctx, 275, 366, 8, '#fff6bc');
    star(ctx, 83, 360, 5, '#fff6bc');
  }

  field(game) {
    const ctx = this.ctx;
    ctx.fillStyle = gradient(ctx, 0, 116, 0, F.danger, [[0, '#134c4370'], [.56, '#174b4447'], [1, '#cff3b214']]);
    ctx.beginPath();
    ctx.roundRect(19, 101, 352, 406, 13);
    ctx.fill();
    const danger = [...game.board.values()].some(bubble => bubble.y > F.danger - 85);
    ctx.strokeStyle = danger ? '#ffaf83ce' : '#f0e5a080';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 7]);
    ctx.beginPath();
    ctx.moveTo(21, F.danger);
    ctx.lineTo(369, F.danger);
    ctx.stroke();
    ctx.setLineDash([]);
    this.bamboo(false);
    for (const bubble of game.board.values()) this.bubble(bubble);
    if (game.aiming && !game.projectile && game.phase === 'playing') this.guide(game);
    this.launcher(game);
    const shot = game.projectile;
    if (shot) this.bubble(shot, 1.04);
  }

  guide(game) {
    const ctx = this.ctx;
    const path = trace(game.board, game.angle);
    let nextDot = 25;
    for (const { x, y, toX, toY, distance } of path.segments) {
      while (nextDot < distance) {
        const fraction = nextDot / distance;
        ellipse(ctx, mix(x, toX, fraction), mix(y, toY, fraction), 2.35, 2.35, '#fff7c9d9');
        nextDot += 13;
      }
      nextDot -= distance;
    }
    if (path.cell) {
      ctx.globalAlpha = .48;
      this.bubble({ ...path.cell, color: game.current }, .96);
      ctx.globalAlpha = 1;
    }
  }

  launcher(game) {
    const ctx = this.ctx;
    ellipse(ctx, 195, 624, 104, 17, '#0e4c3e71');
    ellipse(ctx, 195, 619, 91, 14, '#579f70');
    leaf(ctx, 127, 619, 45, -2.78, '#75b678');
    leaf(ctx, 263, 618, 47, -.44, '#75b678');
    panda(ctx, 195, 573 + this.kick * 5, .78, { blink: this.time % 4.9 > 4.75, angle: game.angle });
    const x = F.shooterX;
    const y = F.shooterY + this.kick * 4;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(game.angle);
    ellipse(ctx, 0, 2, 27, 25, '#123d37c0');
    ctx.beginPath();
    ctx.arc(0, 0, 23, .1, Math.PI - .1);
    ctx.strokeStyle = '#ecc477';
    ctx.lineWidth = 5;
    ctx.stroke();
    star(ctx, 0, -27, 5, '#fff0a9');
    ctx.restore();
    if (!game.projectile) this.bubble({ x, y, color: game.current });
    const fill = gradient(ctx, 279, 566, 279, 619, [[0, '#276756d9'], [1, '#174739e8']]);
    ellipse(ctx, 280, 588, 24, 24, fill);
    this.bubble({ x: 280, y: 585, color: game.next }, .64);
    ctx.fillStyle = '#e4f2bd';
    ctx.font = '800 9px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('NEXT', 280, 609);
  }

  react(event) {
    if (event.type === 'start') {
      this.particles.length = this.labels.length = 0;
      this.shake = this.kick = 0;
    }
    if (event.type === 'shoot') this.kick = 1;
    if (event.type === 'bounce' || event.type === 'land') {
      this.burst(event, event.type === 'bounce' ? 8 : 5);
    }
    if (event.type !== 'pop') return;
    this.shake = Math.min(6, 2 + event.combo + event.rescued.length);
    event.popped.forEach(bubble => this.burst(bubble, 13));
    event.dropped.forEach(bubble => this.particles.push({
      ...bubble, kind: 'drop', vx: between(-60, 60), vy: between(-95, -25), age: 0, life: .86,
    }));
    event.rescued.forEach(bubble => {
      this.particles.push({ ...bubble, kind: 'cub', vx: between(-25, 25), vy: -61, age: 0, life: 1.4 });
      this.burst(bubble, 12, true);
    });
    const labelY = Math.max(160, event.y);
    const suffix = event.combo > 1 ? '  ×' + event.combo : '';
    this.labels.push({ x: Math.max(78, Math.min(312, event.x)), y: labelY, text: '+' + event.points + suffix, age: 0, life: 1.08 });
    if (event.rescued.length) {
      this.labels.push({ x: Math.max(78, Math.min(312, event.x)), y: labelY + 26, text: 'Cub rescued' + (event.rescued.length > 1 ? ' ×' + event.rescued.length : ''), age: 0, life: 1.22 });
    }
    if (this.particles.length > 300) this.particles.splice(0, this.particles.length - 300);
  }

  burst(bubble, count, gold = false) {
    const tone = PALETTE[bubble.color];
    const total = this.reducedMotion ? Math.ceil(count / 3) : count;
    for (let index = 0; index < total; index++) {
      const angle = between(0, TAU);
      const speed = between(32, 145);
      this.particles.push({
        x: bubble.x, y: bubble.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        size: between(1.7, 4.3), fill: gold ? '#ffeb9c' : index % 2 ? tone.light : tone.mid,
        kind: 'spark', age: 0, life: between(.25, .68),
      });
    }
  }

  effects(dt) {
    const ctx = this.ctx;
    this.particles = this.particles.filter(particle => particle.age + dt < particle.life);
    for (const particle of this.particles) {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      if (particle.kind !== 'cub') particle.vy += (particle.kind === 'drop' ? 620 : 145) * dt;
      ctx.globalAlpha = Math.min(1, (particle.life - particle.age) * 3.8);
      if (particle.kind === 'spark') star(ctx, particle.x, particle.y, particle.size, particle.fill);
      if (particle.kind === 'drop') this.bubble({ ...particle, cub: false }, .89);
      if (particle.kind === 'cub') {
        panda(ctx, particle.x, particle.y, .37, { cub: true });
        star(ctx, particle.x - 17, particle.y + 9, 4, '#fff0ae');
      }
    }
    this.labels = this.labels.filter(label => label.age + dt < label.life);
    for (const label of this.labels) {
      label.age += dt;
      ctx.globalAlpha = Math.min(1, (label.life - label.age) * 4);
      ctx.font = '900 18px system-ui';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#204a3e';
      ctx.fillStyle = '#fff3a5';
      const y = label.y - label.age * 37;
      ctx.strokeText(label.text, label.x, y);
      ctx.fillText(label.text, label.x, y);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    const ctx = this.ctx;
    if (game.phase !== 'paused') this.time += dt * (this.reducedMotion ? .35 : 1);
    const title = game.phase === 'title';
    ctx.setTransform(this.canvas.width / F.width, 0, 0, this.canvas.height / F.height, 0, 0);
    this.backgroundLayer(title);
    if (title) {
      this.bamboo(true);
      this.titleArt();
      return;
    }
    const step = game.phase === 'paused' ? 0 : dt;
    this.shake = Math.max(0, this.shake - step * 26);
    this.kick = Math.max(0, this.kick - step * 7);
    ctx.save();
    if (this.shake && !this.reducedMotion) {
      ctx.translate(Math.sin(this.time * 97) * this.shake, Math.cos(this.time * 127) * this.shake * .45);
    }
    this.field(game);
    this.effects(step);
    ctx.restore();
  }
}
