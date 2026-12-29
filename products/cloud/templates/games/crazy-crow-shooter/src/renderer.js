import { CROWS, FIELD, PALETTE, RULES } from './config.js';
import { createCrow, moveCrow } from './game.js';

const { width: W, height: H } = FIELD;
const TAU = 2 * Math.PI;
const paths = {
  tail: new Path2D('M-11 5 Q-34 -2 -59 15 Q-58 23 -49 21 Q-58 29 -47 29 Q-49 36 -38 32 Q-22 25 -11 15Z'),
  wing: new Path2D('M-7 8 C-21 1 -42 -10 -66 -36 Q-72 -42 -73 -35 Q-74 -25 -60 -10 Q-76 -22 -75 -13 Q-74 -4 -59 7 Q-73 1 -70 10 Q-65 18 -49 20 Q-62 21 -55 27 Q-41 34 -13 21 Q-4 17 -7 8Z'),
  body: new Path2D('M-35 8 C-31 -4 -12 -9 9 -8 Q11 -26 25 -29 Q40 -31 46 -17 Q50 -3 41 7 C37 23 19 30 0 27 Q-23 28 -35 8Z'),
  beak: new Path2D('M35 -9 Q48 -15 58 -5 Q65 1 64 7 Q56 13 35 5 Q30 0 35 -9Z'),
  tuft: new Path2D('M13 -21 Q4 -29 1 -39 Q12 -38 18 -29 Q14 -38 17 -43 Q26 -41 28 -30 Q35 -39 41 -37 L36 -25Z'),
  feather: new Path2D('M-10 1 Q-3 -7 11 -1 Q5 8 -10 1Z')
};

function gradient(ctx, x, y, x2, y2, stops) {
  const fill = ctx.createLinearGradient(x, y, x2, y2);
  stops.forEach(([offset, color]) => fill.addColorStop(offset, color));
  return fill;
}

function ellipse(ctx, x, y, rx, ry, color, angle = 0) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fill();
}

function stroke(ctx, color, width, draw) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  draw(ctx);
  ctx.stroke();
}

function seeded(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function crow(ctx, bird, time, size = 1) {
  const look = CROWS[bird.type];
  const [light, middle, dark] = look.feathers;
  const flap = Math.sin(time * (bird.type === 'swift' ? 21 : 15) + bird.phase);
  const wing = gradient(ctx, -48, -32, -22, 28, [[0, light], [0.6, middle], [1, dark]]);
  ctx.save();
  ctx.translate(bird.x, bird.y);
  ctx.rotate(bird.angle);
  ctx.scale(size * bird.facing, size);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#101924';
  ctx.lineWidth = 2;
  ctx.fillStyle = dark;
  ctx.fill(paths.tail);
  ctx.stroke(paths.tail);

  ctx.save();
  ctx.translate(7, -8);
  ctx.rotate(0.69 - flap * 0.55);
  ctx.scale(0.88, 0.72);
  ctx.fillStyle = wing;
  ctx.fill(paths.wing);
  ctx.stroke(paths.wing);
  ctx.restore();

  ctx.fillStyle = gradient(ctx, -6, -30, 9, 32, [[0, light], [0.46, middle], [1, dark]]);
  ctx.fill(paths.tuft);
  ctx.stroke(paths.tuft);
  ctx.fill(paths.body);
  ctx.stroke(paths.body);
  ellipse(ctx, 8, 13, 25, 9, '#a1abc522', -0.18);
  stroke(ctx, look.rim, 1.4, p => {
    p.moveTo(15, -23); p.quadraticCurveTo(27, -32, 39, -22);
  });
  ellipse(ctx, 31, -13, 10, 11, '#fff8dd', -0.12);
  ellipse(ctx, 35, -12, 4.7, 6.3, '#101b2e');
  ellipse(ctx, 36.5, -15, 1.7, 1.9, '#ffffff');
  stroke(ctx, '#273146', 3.7, p => {
    p.moveTo(20, -20); p.quadraticCurveTo(28, -24, 38, -20);
  });
  ctx.fillStyle = gradient(ctx, 39, -12, 51, 10, [[0, '#fff0a5'], [0.48, '#ffb34f'], [1, '#bc5f2e']]);
  ctx.fill(paths.beak);
  ctx.strokeStyle = '#713e30';
  ctx.lineWidth = 1.4;
  ctx.stroke(paths.beak);
  stroke(ctx, '#7b402a', 1.3, p => {
    p.moveTo(42, 0); p.quadraticCurveTo(52, 6, 63, 5);
  });
  ellipse(ctx, 48, -4.5, 2, 0.9, '#a0562e', 0.35);
  stroke(ctx, '#e7a35c', 2.4, p => {
    p.moveTo(4, 21); p.quadraticCurveTo(1, 33, 14, 29);
    p.moveTo(13, 21); p.quadraticCurveTo(13, 33, 24, 27);
  });

  ctx.save();
  ctx.translate(-5, 5);
  ctx.rotate(0.08 + flap * 0.43);
  ctx.scale(0.86, 0.78 + 0.19 * flap);
  ctx.fillStyle = wing;
  ctx.strokeStyle = '#131e30';
  ctx.fill(paths.wing);
  ctx.stroke(paths.wing);
  stroke(ctx, '#d6dfed55', 1.6, p => {
    p.moveTo(-9, 10); p.quadraticCurveTo(-35, 2, -64, -26);
    p.moveTo(-18, 16); p.quadraticCurveTo(-38, 16, -58, 5);
  });
  ctx.restore();

  if (bird.type === 'guard' && bird.health === 2) {
    stroke(ctx, '#ffd19aab', 2.5, p => {
      p.moveTo(11, -23); p.quadraticCurveTo(27, -38, 44, -22);
    });
  }
  if (bird.type === 'gold') {
    const pulse = 0.5 + 0.5 * Math.sin(time * 12);
    ellipse(ctx, -34, -25, 2 + pulse * 2, 2 + pulse * 2, PALETTE.flare);
    ellipse(ctx, 15, 36, 1.4 + pulse, 1.4 + pulse, PALETTE.flare);
  }
  if (bird.hitFlash > 0) {
    ctx.globalAlpha = bird.hitFlash * 4;
    ctx.fillStyle = '#fff4c7';
    ctx.fill(paths.body);
  }
  ctx.restore();
}

function drawApple(ctx, x, y, r, light) {
  const color = gradient(ctx, x - r * 0.6, y - r, x + r, y + r, [
    [0, light ? '#ffbd73' : '#d48960'], [0.38, light ? '#e97352' : '#a8564c'], [1, '#613443']
  ]);
  ellipse(ctx, x, y + r * 0.12, r, r * 0.95, color, -0.15);
  ellipse(ctx, x - r * 0.32, y - r * 0.3, r * 0.27, r * 0.13, '#ffe0a580', -0.56);
  stroke(ctx, '#433038', Math.max(1, r * 0.17), p => {
    p.moveTo(x, y - r * 0.63); p.lineTo(x + r * 0.16, y - r * 1.1);
  });
  ellipse(ctx, x + r * 0.4, y - r * 1.04, r * 0.37, r * 0.14, '#809263', -0.48);
}

function drawTree(ctx, x, y, scale, seed, near = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, Math.abs(scale));
  const random = seeded(seed);
  const canopy = near ? ['#183533', '#2f5350', '#3b5c4f', '#576d55'] : ['#3a5650', '#4d6659', '#617160'];
  const bark = gradient(ctx, -16, -60, 24, -65, [[0, '#16282b'], [0.65, '#433c37'], [1, '#82604e']]);
  ctx.lineCap = 'round';
  stroke(ctx, bark, 17, p => {
    p.moveTo(-11, 27); p.bezierCurveTo(9, -25, -15, -56, 9, -103);
  });
  stroke(ctx, bark, 8, p => {
    p.moveTo(1, -50); p.quadraticCurveTo(13, -66, 55, -84);
    p.moveTo(-1, -37); p.quadraticCurveTo(-19, -62, -48, -68);
    p.moveTo(5, -70); p.quadraticCurveTo(5, -94, -32, -120);
  });
  for (let i = 0; i < 40; i++) {
    const angle = random() * TAU;
    const radius = Math.sqrt(random());
    const px = Math.cos(angle) * radius * 71 + 5;
    const py = Math.sin(angle) * radius * 49 - 100;
    const r = 7 + random() * 21;
    ellipse(ctx, px, py, r, r * 0.64, canopy[Math.floor(random() * canopy.length)], random() - 0.5);
    if (near && i % 4 === 0) ellipse(ctx, px + 2, py - r * 0.42, r * 0.58, r * 0.1, '#b3bd773b', -0.18);
  }
  if (near) {
    for (let i = 0; i < 9; i++) {
      drawApple(ctx, -50 + random() * 116, -125 + random() * 62, 3 + random() * 5, true);
    }
  }
  ctx.restore();
}

function drawRidge(ctx, y, color, points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, y);
  points.forEach(([x, offset, controlX, controlY]) => ctx.quadraticCurveTo(controlX, y + controlY, x, y + offset));
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();
}

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.reducedMotion = reducedMotion;
    this.scene = document.createElement('canvas');
    this.scene.width = W * 2;
    this.scene.height = H * 2;
    this.backdrop = new Image();
    this.backdrop.onload = () => this.paintScene();
    this.backdrop.src = './assets/bg.jpg';

    const random = seeded(3274);
    this.motes = Array.from({ length: 36 }, () => ({
      x: random() * W, y: 120 + random() * 620, radius: 0.6 + random() * 2, phase: random() * TAU
    }));
    this.attract = ['crest', 'skim', 'glide'].map((route, i) => createCrow(i === 1 ? 'swift' : 'scout', route, 0.57, i * 2));
    this.clear();
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * density));
    this.canvas.height = Math.max(1, Math.round(rect.height * density));
    this.paintScene();
  }

  clear() {
    this.particles = [];
    this.popups = [];
    this.rings = [];
    this.falling = [];
    this.shake = 0;
    this.damage = 0;
  }

  paintScene() {
    const ctx = this.scene.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, 0, 0, H, [
      [0, PALETTE.skyTop], [0.44, PALETTE.skyMiddle], [0.7, PALETTE.skyHorizon], [1, PALETTE.ground]
    ]);
    ctx.fillRect(0, 0, W, H);
    if (this.backdrop.complete && this.backdrop.naturalWidth) {
      const { naturalWidth, naturalHeight } = this.backdrop;
      const scale = Math.max(this.canvas.width / naturalWidth, this.canvas.height / naturalHeight);
      const width = naturalWidth * scale * W / this.canvas.width;
      const height = naturalHeight * scale * H / this.canvas.height;
      ctx.globalAlpha = 0.58;
      ctx.drawImage(this.backdrop, (W - width) / 2, (H - height) / 2, width, height);
      ctx.globalAlpha = 1;
    }

    const sun = ctx.createRadialGradient(304, 252, 24, 304, 252, 220);
    sun.addColorStop(0, '#ffd484b8');
    sun.addColorStop(0.53, '#ffac6961');
    sun.addColorStop(1, '#ff956000');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 26, W, 600);
    ellipse(ctx, 304, 252, 57, 55, gradient(ctx, 280, 201, 317, 305, [[0, '#fff0b5'], [1, '#f7b772']]));
    stroke(ctx, '#fff6cf8c', 1.25, p => { p.arc(304, 252, 57, 3.6, 5.6); });

    const random = seeded(7311);
    for (let i = 0; i < 24; i++) {
      const x = random() * W;
      const y = 110 + random() * 408;
      ellipse(ctx, x, y, 16 + random() * 89, 0.5 + random() * 3.7, '#ffd6a525', -0.025);
    }

    drawRidge(ctx, 515, '#7e776c', [[155, 14, 88, -60], [310, 23, 224, -18], [450, -24, 390, 19]]);
    drawRidge(ctx, 553, '#5e6b62', [[174, 14, 93, -8], [339, -16, 257, 21], [450, 6, 411, -32]]);
    for (let i = 0; i < 12; i++) drawTree(ctx, 12 + 41 * i, 573 + random() * 49, 0.24 + random() * 0.28, i * 293);

    drawRidge(ctx, 620, gradient(ctx, 0, 590, 0, H, [[0, '#52655c'], [0.38, '#32483e'], [1, '#15282b']]),
      [[180, 42, 97, -3], [331, 1, 263, 70], [450, -2, 408, -16]]);
    ctx.fillStyle = gradient(ctx, 232, 624, 294, 783, [[0, '#ba967151'], [1, '#cd956442']]);
    ctx.beginPath();
    ctx.moveTo(246, 626);
    ctx.bezierCurveTo(138, 660, 289, 679, 188, 800);
    ctx.lineTo(387, 800);
    ctx.bezierCurveTo(353, 708, 205, 662, 251, 627);
    ctx.fill();

    drawTree(ctx, 30, 672, 1.26, 18, true);
    drawTree(ctx, 421, 682, -1.46, 29, true);
    drawTree(ctx, -21, 377, 1.73, 104, true);
    drawTree(ctx, 492, 398, -1.58, 721, true);

    ctx.lineCap = 'round';
    for (let i = 0; i < 120; i++) {
      const x = random() * W;
      const y = 659 + random() * 150;
      const blade = 4 + random() * 28;
      stroke(ctx, i % 4 === 0 ? '#9198626b' : '#1a3435', 0.8 + random() * 2, p => {
        p.moveTo(x, y);
        p.quadraticCurveTo(x + 3, y - blade * 0.7, x + (random() - 0.5) * 24, y - blade);
      });
    }
    const vignette = ctx.createRadialGradient(225, 350, 155, 225, 421, 490);
    vignette.addColorStop(0, '#13203200');
    vignette.addColorStop(1, '#0a1724a8');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
  }

  event(name, data) {
    if (name === 'shot') {
      this.shake = this.reducedMotion ? 0 : data.hit ? 5.4 : 3;
      this.rings.push({ ...data, color: data.hit ? '#ffdf86' : '#f4d6b9', age: 0, large: false });
    } else if (name === 'hit' || name === 'crack') {
      const defeated = name === 'hit';
      const look = CROWS[data.type];
      if (defeated) this.falling.push({ ...data, age: 0, vx: data.facing * 64, vy: -105 });
      this.popups.push({
        x: data.x, y: data.y - 27, age: 0, color: data.type === 'gold' ? '#ffe17b' : '#fff3d5',
        label: '+' + data.points, sub: data.multiplier > 1 ? '×' + data.multiplier + ' COMBO' : ''
      });
      this.rings.push({ ...data, color: look.rim, age: 0, large: true });
      const count = this.reducedMotion ? 6 : defeated ? 18 : 10;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const speed = 90 + Math.random() * 250;
        const feather = defeated && i % 3 === 0;
        this.particles.push({
          x: data.x, y: data.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40,
          angle, age: 0, life: 0.29 + Math.random() * 0.48, feather,
          color: feather ? look.feathers[i % look.feathers.length] : i % 2 ? look.rim : PALETTE.flare
        });
      }
    } else if (name === 'escape') {
      this.damage = 0.55;
    } else if (name === 'clean') {
      this.popups.push({ x: W / 2, y: 666, age: 0, color: '#cdf3ad', label: 'Clean reload', sub: '+' + RULES.cleanBonus });
    }
  }

  effects(dt) {
    this.shake = Math.max(0, this.shake - dt * 22);
    this.damage = Math.max(0, this.damage - dt);
    for (const p of [...this.particles, ...this.falling]) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += (p.feather ? 175 : 390) * dt;
      p.angle += dt * 4;
      p.age += dt;
    }
    this.particles = this.particles.filter(p => p.age < p.life);
    this.falling = this.falling.filter(p => p.age < 0.75);
    this.rings = this.rings.filter(p => (p.age += dt) < 0.32);
    this.popups = this.popups.filter(p => (p.age += dt) < 0.85);
  }

  draw(game, time, dt, showAim) {
    const { canvas, ctx } = this;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    if (game.phase !== 'paused') this.effects(dt);
    ctx.drawImage(this.scene, 0, 0, W, H);
    ctx.save();
    if (this.shake) {
      ctx.translate(Math.sin(time * 104) * this.shake, Math.cos(time * 116) * this.shake * 0.65);
      ctx.drawImage(this.scene, -6, -6, W + 12, H + 12);
    }
    for (const mote of this.motes) {
      const pulse = Math.sin(time * 1.8 + mote.phase);
      const x = mote.x + Math.sin(time * 0.65 + mote.phase) * 12;
      const y = mote.y + Math.cos(time * 0.55 + mote.phase) * 8;
      ctx.globalAlpha = 0.25 + pulse * 0.21;
      ellipse(ctx, x, y, mote.radius * 2, mote.radius * 2, '#ffc37958');
      ellipse(ctx, x, y, mote.radius, mote.radius, '#fff1bb');
    }
    ctx.globalAlpha = 1;

    if (game.phase === 'title') {
      this.attract.forEach((bird, i) => {
        bird.age = (time * 0.66 + i * 2.5) % bird.duration;
        moveCrow(bird, 0);
        ctx.globalAlpha = 0.4 + i * 0.1;
        crow(ctx, bird, time, 0.42 + i * 0.1);
      });
      ctx.globalAlpha = 1;
      ctx.shadowColor = '#1d243cac';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 12;
      crow(ctx, { type: 'scout', x: 228, y: 232 + Math.sin(time * 2.4) * 9, angle: -0.13, facing: 1, phase: 0 }, time * 0.34, 2.28);
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
    } else {
      for (const bird of this.falling) {
        ctx.globalAlpha = 1 - bird.age / 0.75;
        crow(ctx, bird, time, CROWS[bird.type].radius / 38);
      }
      ctx.globalAlpha = 1;
      for (const bird of game.crows) crow(ctx, bird, time, CROWS[bird.type].radius / 38);
    }

    for (const p of this.particles) {
      ctx.globalAlpha = 1 - p.age / p.life;
      if (p.feather) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.fill(paths.feather);
        ctx.restore();
      } else {
        ellipse(ctx, p.x, p.y, 2.9, 1.35, p.color, p.angle);
      }
    }
    for (const p of this.rings) {
      ctx.globalAlpha = 0.9 * (1 - p.age / 0.32);
      const radius = 4 + p.age * (p.large ? 150 : 54);
      stroke(ctx, p.color, p.large ? 2.4 : 1.6, c => c.arc(p.x, p.y, radius, 0, TAU));
      if (p.age < 0.07) ellipse(ctx, p.x, p.y, p.large ? 17 : 7, p.large ? 17 : 7, '#fff5c7a8');
    }
    for (const p of this.popups) {
      ctx.globalAlpha = Math.min(1, (0.85 - p.age) * 3.8);
      const x = Math.max(45, Math.min(W - 45, p.x));
      const y = p.y - 48 * p.age;
      ctx.textAlign = 'center';
      ctx.font = '900 23px system-ui, sans-serif';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = PALETTE.shade;
      ctx.fillStyle = p.color;
      ctx.strokeText(p.label, x, y);
      ctx.fillText(p.label, x, y);
      if (p.sub) {
        ctx.font = '850 11px system-ui, sans-serif';
        ctx.strokeText(p.sub, x, y + 14);
        ctx.fillText(p.sub, x, y + 14);
      }
    }
    ctx.restore();
    if (this.damage) {
      ctx.strokeStyle = 'rgba(255, 119, 90, ' + this.damage * 0.76 + ')';
      ctx.lineWidth = 12;
      ctx.strokeRect(0, 0, W, H);
    }
    if (showAim && game.phase === 'playing') {
      stroke(ctx, '#fff4cbd9', 1.5, p => p.arc(game.aim.x, game.aim.y, 12, 0, TAU));
      ellipse(ctx, game.aim.x, game.aim.y, 2, 2, '#fff4cb');
    }
  }
}
