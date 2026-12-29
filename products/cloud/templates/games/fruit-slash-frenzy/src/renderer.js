import { FIELD, FRUIT, RULES } from './config.js';

const TAU = Math.PI * 2;
const font = 'system-ui, sans-serif';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const random = (min, max) => min + Math.random() * (max - min);

function ellipse(ctx, x, y, rx, ry, color, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function path(ctx, color, draw) {
  ctx.beginPath();
  draw();
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function bodyGradient(ctx, palette) {
  const fill = ctx.createRadialGradient(-0.37, -0.52, 0.03, 0.04, 0.07, 1.11);
  fill.addColorStop(0, palette.light);
  fill.addColorStop(0.49, palette.base);
  fill.addColorStop(1, palette.dark);
  return fill;
}

function leaf(ctx, x, y, rotation, color, length = 0.72) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  path(ctx, color, () => {
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(-0.22, -0.37, 0, -length);
    ctx.quadraticCurveTo(0.25, -0.43, 0, 0);
  });
  ctx.beginPath();
  ctx.moveTo(0, -0.06);
  ctx.quadraticCurveTo(0.045, -0.3, 0, -length * 0.86);
  ctx.strokeStyle = '#e7ffa550';
  ctx.lineWidth = 0.023;
  ctx.stroke();
  ctx.restore();
}

function fruitBody(ctx, type) {
  const palette = FRUIT[type];
  const fill = bodyGradient(ctx, palette);
  if (type === 'p') {
    for (let i = -2; i <= 2; i++) leaf(ctx, i * 0.1, -0.72, i * 0.43, i % 2 ? '#328651' : '#6ab65c', 1 - Math.abs(i) * 0.16);
    ellipse(ctx, 0, 0.1, 0.79, 1, fill);
    ctx.save();
    ctx.clip();
    for (let row = -2; row <= 3; row++) {
      for (let column = -2; column <= 2; column++) {
        const x = column * 0.38 + (row % 2) * 0.19;
        const y = row * 0.32 + 0.03;
        path(ctx, '#9d4e2455', () => {
          ctx.moveTo(x, y - 0.19);
          ctx.lineTo(x + 0.20, y);
          ctx.lineTo(x, y + 0.20);
          ctx.lineTo(x - 0.20, y);
        });
        ellipse(ctx, x - 0.04, y - 0.045, 0.052, 0.034, '#fff5a782', -0.25);
      }
    }
    ctx.restore();
  } else if (type === 'w') {
    ellipse(ctx, 0, 0, 1, 0.85, fill);
    ctx.save();
    ctx.clip();
    for (let i = -2; i <= 2; i++) {
      const x = i * 0.41;
      path(ctx, '#103d318a', () => {
        ctx.moveTo(x - 0.2, -1);
        ctx.bezierCurveTo(x + 0.32, -0.57, x - 0.42, 0.34, x + 0.22, 1);
        ctx.lineTo(x + 0.44, 1);
        ctx.bezierCurveTo(x - 0.18, 0.1, x + 0.48, -0.51, x - 0.06, -1);
      });
    }
    ctx.restore();
  } else if (type === 'b') {
    ctx.beginPath();
    ctx.moveTo(0.16, -0.73);
    ctx.bezierCurveTo(0.30, -1.4, 0.78, -1.14, 0.79, -1.59);
    ctx.strokeStyle = '#ffd296';
    ctx.lineWidth = 0.09;
    ctx.lineCap = 'round';
    ctx.stroke();
    ellipse(ctx, 0.23, -0.76, 0.32, 0.19, '#607476');
    ellipse(ctx, 0, 0.04, 0.98, 0.98, fill);
    ellipse(ctx, 0.79, -1.53, 0.26, 0.26, '#ff742646');
    path(ctx, '#fff19c', () => {
      ctx.moveTo(0.79, -1.79);
      ctx.lineTo(0.87, -1.61);
      ctx.lineTo(1.05, -1.53);
      ctx.lineTo(0.88, -1.46);
      ctx.lineTo(0.79, -1.29);
      ctx.lineTo(0.71, -1.45);
      ctx.lineTo(0.53, -1.53);
      ctx.lineTo(0.71, -1.62);
    });
  } else {
    if (type === 'o') leaf(ctx, -0.05, -0.79, 0.76, '#448a45', 0.70);
    ellipse(ctx, 0, 0, 1, 0.92, fill);
    for (let i = 0; i < 27; i++) {
      const angle = i * 2.399;
      const radius = 0.26 + (i % 12) * 0.058;
      ellipse(ctx, Math.cos(angle) * radius, Math.sin(angle) * radius * 0.83, 0.022, 0.015, i % 2 ? '#88321e42' : '#fff2bb63', angle);
    }
  }
  ellipse(ctx, -0.31, -0.42, type === 'p' ? 0.31 : 0.38, 0.12, '#fffde34a', -0.52);
  ellipse(ctx, -0.46, -0.31, 0.085, 0.038, '#fffde396', -0.6);
}

function cutFace(ctx, type) {
  const palette = FRUIT[type];
  ellipse(ctx, 0, 0, 1, 0.93, palette.dark);
  ellipse(ctx, 0, -0.035, 0.96, 0.87, palette.base);
  ellipse(ctx, 0, -0.06, 0.88, 0.79, palette.rind);
  const pulp = ctx.createRadialGradient(-0.35, -0.35, 0, 0.02, 0.06, 0.88);
  pulp.addColorStop(0, palette.juice);
  pulp.addColorStop(1, palette.flesh);
  ellipse(ctx, 0, -0.057, 0.80, 0.72, pulp);
  if (type === 'o' || type === 'l') {
    ctx.strokeStyle = palette.rind;
    ctx.lineWidth = 0.025;
    for (let i = 0; i < 9; i++) {
      const a = i * TAU / 9;
      ctx.beginPath();
      ctx.moveTo(0, -0.055);
      ctx.lineTo(Math.cos(a) * 0.80, Math.sin(a) * 0.72 - 0.055);
      ctx.stroke();
      ellipse(ctx, Math.cos(a + 0.29) * 0.48, Math.sin(a + 0.29) * 0.42 - 0.06, 0.12, 0.02, '#fffbd350', a + 0.29);
    }
    ellipse(ctx, 0, -0.06, 0.105, 0.092, palette.rind);
  } else if (type === 'w') {
    for (let i = 0; i < 15; i++) {
      const angle = i * 2.4;
      const radius = i % 2 ? 0.55 : 0.33;
      ellipse(ctx, Math.cos(angle) * radius, Math.sin(angle) * radius - 0.07, 0.027, 0.063, '#512532', angle + Math.PI / 2);
    }
    ellipse(ctx, -0.38, -0.4, 0.23, 0.06, '#ffd4c788', -0.49);
  } else {
    ellipse(ctx, 0, -0.06, 0.22, 0.18, palette.rind);
    for (let i = 0; i < 12; i++) {
      const angle = i * TAU / 12;
      ellipse(ctx, Math.cos(angle) * 0.48, Math.sin(angle) * 0.42 - 0.06, 0.16, 0.017, '#ed933f80', angle);
    }
  }
}

function drawFruit(ctx, x, y, radius, angle, type, cut = false, squash = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(radius, radius * squash);
  ellipse(ctx, 0.10, 0.18, 1.03, 0.93, '#05262240');
  if (cut) cutFace(ctx, type);
  else fruitBody(ctx, type);
  ctx.restore();
}

const titleFruit = [
  { x: -164, y: 100, r: 62, angle: -0.35, type: 'l', cut: true, squash: 0.91 },
  { x: 127, y: -110, r: 91, angle: 0.48, type: 'p' },
  { x: -63, y: -37, r: 143, angle: -0.31, type: 'w', cut: true, squash: 0.81 },
  { x: 121, y: 110, r: 77, angle: 0.26, type: 'o', cut: true, squash: 0.83 },
  { x: -142, y: -146, r: 27, angle: -0.45, type: 'l' },
];

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.image = new Image();
    this.image.addEventListener('load', () => this.paintBackdrop());
    this.image.src = './assets/bg.jpg';
    this.effects = [];
    this.trail = [];
    this.clock = 0;
    this.shake = 0;
    this.flash = 0;
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = this.backdrop.width = Math.round(this.width * this.dpr);
    this.canvas.height = this.backdrop.height = Math.round(this.height * this.dpr);
    this.scale = Math.min(this.width / FIELD.width, this.height / FIELD.height);
    this.left = (this.width - FIELD.width * this.scale) / 2;
    this.top = (this.height - FIELD.height * this.scale) / 2;
    this.paintBackdrop();
  }

  paintBackdrop() {
    const { width, height, dpr, image } = this;
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const base = ctx.createLinearGradient(0, 0, width, height);
    base.addColorStop(0, '#133d3e');
    base.addColorStop(0.52, '#337c67');
    base.addColorStop(1, '#173e40');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    if (image.naturalWidth) {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      const horizon = width > height ? 0.16 : 0.49;
      ctx.globalAlpha = 0.74;
      ctx.drawImage(image, (width - w) / 2, (height - h) * horizon, w, h);
      ctx.globalAlpha = 1;
    }
    const shade = ctx.createLinearGradient(0, 0, width * 0.65, height);
    shade.addColorStop(0, '#103b37b5');
    shade.addColorStop(0.50, '#1e745275');
    shade.addColorStop(1, '#083d38c5');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);
  }

  point(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: (clientX - rect.left - this.left) / this.scale, y: (clientY - rect.top - this.top) / this.scale };
  }

  resetEffects() {
    this.effects = [];
    this.trail = [];
    this.shake = this.flash = 0;
  }

  blade(from, to) {
    this.trail.push({ from, to, age: 0 });
    if (this.trail.length > 28) this.trail.shift();
  }

  react(event) {
    if (event.kind !== 'cut' && event.kind !== 'bomb') return;
    const { object, kind } = event;
    const { x, y, type, radius, vx, vy } = object;
    const bomb = kind === 'bomb';
    const palette = FRUIT[type];
    this.shake = Math.max(this.shake, bomb ? 19 : event.combo >= RULES.comboMinimum ? 7 : 2.5);
    this.flash = bomb ? 0.64 : this.flash;
    this.effects.push({ kind: 'ring', x, y, radius, color: palette.juice, age: 0, life: bomb ? 0.49 : 0.29 });
    this.effects.push({
      kind: 'text', x, y: y - 24, age: 0, life: 0.87,
      color: bomb ? '#ffc591' : event.combo >= RULES.comboMinimum ? '#eeff89' : '#fff8df',
      label: bomb ? 'BOMB!  −1 STRIKE' : event.combo >= RULES.comboMinimum ? event.combo + '× COMBO  +' + event.points : '+' + event.points,
      size: bomb || event.combo >= RULES.comboMinimum ? 34 : 26,
    });
    const count = reducedMotion.matches ? 7 : bomb ? 38 : 17;
    for (let i = 0; i < count; i++) {
      const angle = random(0, TAU);
      const speed = random(55, bomb ? 565 : 390);
      this.effects.push({
        kind: 'drop', x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 85,
        radius: random(2, bomb ? 10 : 7), color: i % 3 ? palette.juice : '#fff2bf',
        age: 0, life: random(0.28, 0.69),
      });
    }
    if (!bomb) {
      for (const side of [-1, 1]) {
        this.effects.push({
          kind: 'half', type, radius, x, y, age: 0, life: 0.64,
          vx: vx * 0.62 - Math.sin(event.direction) * side * 150,
          vy: vy * 0.30 + Math.cos(event.direction) * side * 150 - 50,
          angle: event.direction, spin: side * 3.1, side,
        });
      }
    }
    if (this.effects.length > 240) this.effects.splice(0, this.effects.length - 240);
  }

  titleArt(time) {
    const { ctx, width, height } = this;
    const portrait = width <= height;
    const scale = portrait ? Math.min(width / 490, height / 750) : Math.min(width / 1280, height / 720) * 1.15;
    ctx.save();
    ctx.translate(width * (portrait ? 0.52 : 0.736), height * (portrait ? 0.322 : 0.51));
    ctx.scale(scale, scale);
    const halo = ctx.createRadialGradient(0, 0, 16, 0, 0, 280);
    halo.addColorStop(0, '#d3ffa479');
    halo.addColorStop(0.65, '#9de49038');
    halo.addColorStop(1, '#8cf8a000');
    ellipse(ctx, 0, 0, 280, 280, halo);
    for (const [width, alpha, offset] of [[248, 0.25, 0], [272, 0.11, 12]]) {
      ctx.beginPath();
      ctx.ellipse(offset, 4, width, width * 0.56, -0.62, 0, TAU);
      ctx.strokeStyle = 'rgba(224,255,180,' + alpha + ')';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    for (let i = 0; i < 43; i++) {
      const angle = i * 2.399 + time * (i % 2 ? 0.055 : -0.04);
      const radius = 155 + (i % 10) * 12;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius * 0.85;
      ctx.globalAlpha = 0.42 + 0.3 * Math.sin(i + time * 1.25);
      ellipse(ctx, x, y, 2 + i % 5 * 0.9, 1.3 + i % 4, i % 3 ? '#e7ff9d' : '#ff9378', angle);
    }
    ctx.globalAlpha = 1;
    titleFruit.forEach((fruit, index) => {
      const lift = Math.sin(time * 1.85 + index * 1.45) * 9;
      drawFruit(ctx, fruit.x, fruit.y + lift, fruit.r, fruit.angle + lift * 0.008, fruit.type, fruit.cut, fruit.squash);
    });
    const slash = ctx.createLinearGradient(-239, 160, 259, -150);
    slash.addColorStop(0, '#e9ffe000');
    slash.addColorStop(0.38, '#eaffabbb');
    slash.addColorStop(0.70, '#fff8c7');
    slash.addColorStop(1, '#e9ffe000');
    path(ctx, slash, () => {
      ctx.moveTo(-243, 165);
      ctx.bezierCurveTo(-153, 100, 91, -72, 253, -146);
      ctx.bezierCurveTo(112, -73, -64, 71, -243, 165);
    });
    ctx.restore();
  }

  drawEffects(dt) {
    const { ctx } = this;
    this.effects = this.effects.filter(effect => {
      effect.age += dt;
      const life = 1 - effect.age / effect.life;
      if (life <= 0) return false;
      ctx.globalAlpha = Math.min(life * 1.8, 1);
      const { x, y } = effect;
      if (effect.kind === 'ring') {
        ctx.beginPath();
        ctx.arc(x, y, effect.radius * (2.12 - life), 0, TAU);
        ctx.strokeStyle = effect.color;
        ctx.lineWidth = 4 * life;
        ctx.stroke();
      } else if (effect.kind === 'text') {
        ctx.font = '900 ' + effect.size + 'px ' + font;
        ctx.lineJoin = 'round';
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#193a2b';
        ctx.lineWidth = 6;
        ctx.fillStyle = effect.color;
        const textY = y - effect.age * 82;
        ctx.strokeText(effect.label, x, textY);
        ctx.fillText(effect.label, x, textY);
      } else {
        effect.x += effect.vx * dt;
        effect.y += effect.vy * dt;
        effect.vy += dt * (effect.kind === 'half' ? 920 : 640);
        if (effect.kind === 'half') {
          drawFruit(ctx, x, y, effect.radius * 0.79, effect.angle + effect.spin * effect.age, effect.type, true, 0.47 + Math.sin(effect.age * 4 + effect.side) * 0.17);
        } else {
          const r = effect.radius * (0.45 + life * 0.55);
          ellipse(ctx, x, y, r * 1.9, r, effect.color, Math.atan2(effect.vy, effect.vx));
          if (r > 3) ellipse(ctx, x - r * 0.35, y - r * 0.29, r * 0.52, r * 0.20, '#fff9dda0');
        }
      }
      return true;
    });
    this.trail = this.trail.filter(({ age }) => age < RULES.bladeLife);
    for (const segment of this.trail) {
      segment.age += dt;
      const life = Math.max(0, 1 - segment.age / RULES.bladeLife);
      const { from, to } = segment;
      const angle = Math.atan2(to.y - from.y, to.x - from.x);
      const ox = Math.sin(angle) * 10 * life;
      const oy = -Math.cos(angle) * 10 * life;
      ctx.globalAlpha = life;
      path(ctx, '#eaffad85', () => {
        ctx.moveTo(from.x, from.y);
        ctx.quadraticCurveTo((from.x + to.x) / 2 + ox, (from.y + to.y) / 2 + oy, to.x, to.y);
        ctx.quadraticCurveTo((from.x + to.x) / 2 - ox, (from.y + to.y) / 2 - oy, from.x, from.y);
      });
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.strokeStyle = '#fffbd2';
      ctx.lineWidth = Math.max(1, 4 * life);
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    const { ctx, width, height, dpr, left, top, scale } = this;
    this.clock += dt;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, width, height);
    if (game.phase === 'title') {
      this.titleArt(reducedMotion.matches ? 0 : this.clock);
      return;
    }
    const motionDt = game.phase === 'paused' ? 0 : dt;
    this.shake = Math.max(0, this.shake - motionDt * 75);
    this.flash = Math.max(0, this.flash - motionDt * 3.4);
    const shake = reducedMotion.matches ? 0 : this.shake * scale;
    ctx.save();
    ctx.translate(left + Math.sin(this.clock * 117) * shake, top + Math.cos(this.clock * 139) * shake * 0.62);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.rect(0, 0, FIELD.width, FIELD.height);
    ctx.clip();
    for (const { x, y, radius, angle, type } of game.objects) drawFruit(ctx, x, y, radius, angle, type);
    this.drawEffects(motionDt);
    ctx.restore();
    if (this.flash > 0 && !reducedMotion.matches) {
      ctx.fillStyle = 'rgba(255,134,78,' + this.flash * 0.27 + ')';
      ctx.fillRect(0, 0, width, height);
    }
  }
}
