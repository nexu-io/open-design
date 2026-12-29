import { PALETTE } from './config.js';

const heroButtons = [
  ['R', null, 'C'],
  ['R', 'P', 'C'],
  [null, 'G', 'G'],
];

function round(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function line(ctx, x, y, toX, toY) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(toX, toY);
  ctx.stroke();
}

function gradient(ctx, y, end, colors) {
  const paint = ctx.createLinearGradient(0, y, 0, end);
  for (const [offset, color] of colors) paint.addColorStop(offset, color);
  return paint;
}

function circle(ctx, x, y, radius, fill) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function swatchTexture(ctx) {
  const tile = document.createElement('canvas');
  tile.width = 32;
  tile.height = 32;
  const ink = tile.getContext('2d');
  for (let i = 0; i < 32; i += 4) {
    ink.fillStyle = '#622d3d13';
    ink.fillRect(i, 0, 1, 32);
    ink.fillRect(0, i + 2, 32, 1);
    ink.fillStyle = '#fff9ee62';
    ink.fillRect(i + 1, 0, 1, 32);
    ink.fillRect(0, i + 3, 32, 1);
  }
  return ctx.createPattern(tile, 'repeat');
}

function fabric(ctx, x, y, size, weave, title) {
  const radius = size * .085;
  const lip = size * .026;
  ctx.save();
  ctx.shadowColor = '#5c2f4863';
  ctx.shadowBlur = size * .087;
  ctx.shadowOffsetY = size * .053;
  round(ctx, x, y, size, size, radius);
  ctx.fillStyle = gradient(ctx, y, y + size, [[0, '#e8a1a7'], [.54, '#c87286'], [1, '#ad5a70']]);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = '#ffe1d8a0';
  ctx.lineWidth = 1;
  ctx.stroke();
  round(ctx, x + lip, y + lip, size - lip * 2, size - lip * 2, radius - lip / 2);
  ctx.fillStyle = gradient(ctx, y, y + size, title
    ? [[0, '#fff3df'], [.48, '#f9dec7'], [1, '#f2caaa']]
    : [[0, '#fff6e6'], [.55, '#f8e5ce'], [1, '#f2d5be']]);
  ctx.fill();
  ctx.fillStyle = weave;
  ctx.fill();
  ctx.strokeStyle = '#8a3f512e';
  ctx.stroke();
  round(ctx, x + lip * 1.85, y + lip * 1.85, size - lip * 3.7, size - lip * 3.7, radius * .72);
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#a45b68a6';
  ctx.stroke();
  ctx.restore();
}

function buttonFace(ctx, color) {
  const { light, mid, dark, thread, holes } = PALETTE[color];
  const shade = ctx.createRadialGradient(-.32, -.55, .06, 0, 0, 1.1);
  shade.addColorStop(0, light);
  shade.addColorStop(.49, mid);
  shade.addColorStop(1, dark);
  circle(ctx, 0, .11, 1, dark);
  circle(ctx, 0, 0, 1, shade);

  ctx.beginPath();
  ctx.arc(0, 0, .87, 0, Math.PI * 2);
  ctx.lineWidth = .065;
  ctx.strokeStyle = gradient(ctx, -.87, .87, [[0, '#ffffffa8'], [.42, '#ffffff22'], [1, dark]]);
  ctx.stroke();
  circle(ctx, 0, 0, .64, gradient(ctx, -.7, .64, [[0, dark], [.36, mid], [1, light]]));
  circle(ctx, 0, -.025, .57, shade);

  for (const y of (holes === 2 ? [0] : [-.17, .17])) {
    for (const x of [-.21, .21]) {
      circle(ctx, x, y + .035, .12, light);
      circle(ctx, x, y, .105, '#321f31');
    }
    ctx.lineCap = 'round';
    ctx.lineWidth = .09;
    ctx.strokeStyle = dark;
    line(ctx, -.2, y + .04, .2, y + .04);
    ctx.lineWidth = .058;
    ctx.strokeStyle = thread;
    line(ctx, -.21, y, .21, y);
  }

  ctx.beginPath();
  ctx.ellipse(-.3, -.7, .31, .07, -.37, 0, Math.PI * 2);
  ctx.fillStyle = '#fff9e2cb';
  ctx.fill();
  circle(ctx, .11, -.796, .036, '#fff9e2ad');
}

function buttonSprite(color) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 144;
  const ink = sprite.getContext('2d');
  ink.translate(72, 66);
  ink.scale(51, 51);
  ink.shadowColor = '#54273772';
  ink.shadowBlur = 11;
  ink.shadowOffsetY = 6;
  circle(ink, 0, .14, 1.02, PALETTE[color].dark);
  ink.shadowColor = 'transparent';
  buttonFace(ink, color);
  return sprite;
}

function paintButton(ctx, sprite, x, y, radius, rotation = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  const scale = radius / 51;
  ctx.drawImage(sprite, -72 * scale, -66 * scale, 144 * scale, 144 * scale);
  ctx.restore();
}

function shears(ctx, x, y, size, rotation, opening, compact = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.scale(size, size);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.rotate(side * opening);
    ctx.shadowColor = '#421d39a0';
    ctx.shadowBlur = compact ? 3 : 8;
    ctx.shadowOffsetY = 2;
    ctx.beginPath();
    ctx.moveTo(-.2, -.055);
    ctx.quadraticCurveTo(.23, -.13, 1.02, -.012);
    ctx.quadraticCurveTo(.85, .065, -.14, .102);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx, -.12, .12, [[0, '#8a747e'], [.36, '#fffaff'], [.51, '#c5bbc6'], [.77, '#797587'], [1, '#e8dae0']]);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = .013;
    ctx.strokeStyle = '#fff8f4';
    ctx.stroke();

    ctx.lineWidth = .087;
    ctx.lineCap = 'round';
    ctx.strokeStyle = gradient(ctx, -.29, .29, [[0, '#fff1bd'], [.3, '#c48245'], [.48, '#ffdc88'], [1, '#936041']]);
    line(ctx, -.065, .02, -.42, side * .12);
    ctx.beginPath();
    ctx.ellipse(-.57, side * .15, .2, .135, side * -.18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = .019;
    ctx.strokeStyle = '#fff0b5';
    ctx.stroke();
    ctx.restore();
  }
  circle(ctx, 0, 0, .07, '#6d4d49');
  circle(ctx, -.005, -.008, .049, '#eac38d');
  ctx.strokeStyle = '#785546';
  ctx.lineWidth = .012;
  line(ctx, -.027, .008, .018, -.023);
  ctx.restore();
}

function sparkle(ctx, x, y, r, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + r * .16, y - r * .16, x + r, y);
  ctx.quadraticCurveTo(x + r * .16, y + r * .16, x, y + r);
  ctx.quadraticCurveTo(x - r * .16, y + r * .16, x - r, y);
  ctx.quadraticCurveTo(x - r * .16, y - r * .16, x, y - r);
  ctx.fillStyle = color;
  ctx.fill();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = new Image();
    this.backdrop.src = './assets/bg.jpg';
    this.weave = swatchTexture(this.ctx);
    this.sprites = Object.fromEntries(Object.keys(PALETTE).map(color => [color, buttonSprite(color)]));
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.effects = [];
    this.clock = 0;
    this.shake = 0;
  }

  resize(scene, hero, board) {
    this.width = scene.width;
    this.height = scene.height;
    const scale = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(scene.width * scale);
    this.canvas.height = Math.round(scene.height * scale);
    this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
    this.hero = { y: hero.top - scene.top, height: hero.height };
    this.board = { y: board.top - scene.top, height: board.height };
    this.background = null;
  }

  layout(size) {
    const side = Math.max(1, Math.min(this.width - 38, 396, this.board.height - 16));
    const x = (this.width - side) / 2;
    const y = this.board.y + (this.board.height - side) / 2;
    const inset = side * .083;
    return { side, x, y, size, cell: (side - inset * 2) / size, left: x + inset, top: y + inset };
  }

  point(index, size) {
    const { left, top, cell } = this.layout(size);
    return { x: left + (index % size + .5) * cell, y: top + (Math.floor(index / size) + .5) * cell };
  }

  backdropLayer() {
    const hasArt = this.backdrop.complete && this.backdrop.naturalWidth > 0;
    if (this.background && this.hasArt === hasArt) return this.background;
    const canvas = document.createElement('canvas');
    const { width, height } = this;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = gradient(ctx, 0, height, [[0, '#fbede4'], [.52, '#efd1c8'], [1, '#e4aeb9']]);
    ctx.fillRect(0, 0, width, height);
    if (hasArt) {
      const scale = Math.max(width / this.backdrop.naturalWidth, height / this.backdrop.naturalHeight);
      const w = this.backdrop.naturalWidth * scale;
      const h = this.backdrop.naturalHeight * scale;
      ctx.globalAlpha = .43;
      ctx.drawImage(this.backdrop, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = gradient(ctx, 0, height, [[0, '#fff0e4ad'], [.52, '#edbfad45'], [1, '#be60756d']]);
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = this.weave;
    ctx.globalAlpha = .34;
    ctx.fillRect(0, 0, width, height);
    this.hasArt = hasArt;
    this.background = canvas;
    return canvas;
  }

  drawHero() {
    const { ctx, width, hero, clock } = this;
    const size = Math.max(1, Math.min(width * .68, hero.height * .76));
    if (size < 28) return;
    const bob = this.reduced ? 0 : Math.sin(clock * 1.45) * 3;
    const cx = width * .47;
    const cy = hero.y + hero.height * .49;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(size / 250, size / 250);
    ctx.translate(0, bob);

    ctx.save();
    ctx.rotate(.16);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-175, 78);
    ctx.bezierCurveTo(-100, 147, -103, 24, 48, 107);
    ctx.strokeStyle = '#af6a6554';
    ctx.lineWidth = 23;
    ctx.stroke();
    ctx.translate(0, -2);
    ctx.strokeStyle = '#fae1ae';
    ctx.lineWidth = 20;
    ctx.stroke();
    for (let i = 0; i < 9; i++) {
      ctx.strokeStyle = '#a77864';
      ctx.lineWidth = 1;
      line(ctx, -169 + i * 5, 82 + i * 2, -166 + i * 5, 77 + i * 2);
    }
    ctx.restore();

    ctx.save();
    ctx.rotate(-.135);
    fabric(ctx, -125, -125, 250, this.weave, true);
    ctx.strokeStyle = '#b56c7630';
    ctx.setLineDash([2, 4]);
    for (let i = -1; i <= 1; i++) {
      line(ctx, -99, i * 65, 99, i * 65);
      line(ctx, i * 65, -99, i * 65, 99);
    }
    ctx.setLineDash([]);
    heroButtons.forEach((row, y) => row.forEach((color, x) => {
      if (color) paintButton(ctx, this.sprites[color], (x - 1) * 65, (y - 1) * 65, 25, (x - y) * .35);
    }));
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(122, -88);
    ctx.bezierCurveTo(176, -142, 170, -62, 137, -62);
    ctx.bezierCurveTo(104, -62, 146, -115, 179, -104);
    ctx.strokeStyle = '#b75b73a6';
    ctx.lineWidth = 1.7;
    ctx.stroke();
    paintButton(ctx, this.sprites.P, -139, 93, 15, .4);
    paintButton(ctx, this.sprites.R, 151, -67, 16, -.4);
    shears(ctx, 104, 69, 79, -1.92, .24);

    const twinkle = this.reduced ? 1 : .82 + Math.sin(clock * 2.9) * .18;
    sparkle(ctx, -134, -90, 10 * twinkle, '#fff8e4');
    sparkle(ctx, 131, -13, 10 * twinkle, '#fff6e3');
    sparkle(ctx, 152, 79, 6 * twinkle, '#fff9e4');
    sparkle(ctx, -116, 131, 5, '#fff3db');
    ctx.restore();
  }

  drawBoard(game, interaction) {
    const { ctx } = this;
    const { board } = game;
    const size = board.length;
    const { x, y, side, cell } = this.layout(size);
    ctx.save();
    if (!this.reduced && this.shake > 0) {
      ctx.translate(Math.sin(this.clock * 133) * this.shake, Math.cos(this.clock * 111) * this.shake * .45);
    }
    fabric(ctx, x, y, side, this.weave, false);
    const marked = interaction.cells.length > 0 ? interaction.cells : interaction.hint;
    if (marked.length) {
      const a = this.point(marked[0], size);
      const b = this.point(marked.at(-1), size);
      ctx.save();
      ctx.strokeStyle = interaction.cells.length ? '#a66a3e' : '#a14f6a';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      line(ctx, a.x, a.y, b.x, b.y);
      ctx.restore();
    }
    board.forEach((row, rowIndex) => row.forEach((color, col) => {
      const index = rowIndex * size + col;
      const { x, y } = this.point(index, size);
      if (!color) {
        circle(ctx, x, y, Math.max(1.4, cell * .035), '#a063662b');
      } else {
        paintButton(ctx, this.sprites[color], x, y, cell * .326, (index % 5 - 2) * .23);
      }
      if (marked.includes(index) || interaction.anchor === index || interaction.cursor === index) {
        ctx.strokeStyle = interaction.cursor === index ? '#843253' : '#a96a40';
        ctx.lineWidth = interaction.cursor === index ? 2 : 2.4;
        ctx.beginPath();
        ctx.arc(x, y, cell * .421, 0, Math.PI * 2);
        ctx.stroke();
      }
    }));

    if (interaction.shears && !this.reduced) {
      const { x, y, angle } = interaction.shears;
      shears(ctx, x + 8, y + 10, Math.min(36, cell * .64), angle, .27, true);
    }
    ctx.restore();
  }

  cutEffect(event, size) {
    const first = this.point(event.cells[0], size);
    const last = this.point(event.cells.at(-1), size);
    const radius = this.layout(size).cell * .326;
    const light = PALETTE[event.color].light;
    const life = this.reduced ? .34 : .57;
    this.effects.push({ type: 'slash', first, last, age: 0, life: .24 });
    for (const index of event.cells) {
      const { x, y } = this.point(index, size);
      if (!this.reduced) {
        this.effects.push({ type: 'button', x, y, color: event.color, radius, vx: (Math.random() - .5) * 78,
          vy: -95 - Math.random() * 42, spin: (Math.random() - .5) * 9, age: 0, life });
        for (let i = 0; i < 7; i++) {
          const angle = i * Math.PI * 2 / 7 + Math.random() * .5;
          const speed = 22 + Math.random() * 91;
          this.effects.push({ type: 'spark', x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 32,
            color: i % 2 ? light : '#fff8cf', age: 0, life: .24 + Math.random() * .3 });
        }
      }
    }
    this.effects.push({ type: 'score', x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 - 12,
      text: event.combo > 1 ? `+${event.points}  ·  ×${event.combo} combo` : `+${event.points}`,
      age: 0, life: .85 });
    if (!this.reduced) this.shake = Math.min(5, 1 + event.cells.length * .75);
  }

  drawEffects(dt) {
    const { ctx } = this;
    this.shake = Math.max(0, this.shake - dt * 24);
    this.effects = this.effects.filter(effect => (effect.age += dt) < effect.life);
    for (const effect of this.effects) {
      const { type, age, life } = effect;
      const ratio = age / life;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (1 - ratio) * 1.75);
      if (type === 'slash') {
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#fff4c8';
        ctx.lineWidth = 5 * (1 - ratio) + 1;
        line(ctx, effect.first.x, effect.first.y, effect.last.x, effect.last.y);
      } else if (type === 'score') {
        ctx.font = '800 17px system-ui';
        ctx.textAlign = 'center';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#fff4e5';
        ctx.fillStyle = '#823452';
        const y = effect.y - (this.reduced ? 0 : age * 45);
        ctx.strokeText(effect.text, effect.x, y);
        ctx.fillText(effect.text, effect.x, y);
      } else {
        const x = effect.x + effect.vx * age;
        const y = effect.y + effect.vy * age + age * age * 155;
        if (type === 'button') paintButton(ctx, this.sprites[effect.color], x, y, effect.radius * (1 - ratio * .43), age * effect.spin);
        else sparkle(ctx, x, y, 3.7 * (1 - ratio) + .6, effect.color);
      }
      ctx.restore();
    }
  }

  frame(game, interaction, dt) {
    if (!this.width || !this.height) return;
    this.clock += dt;
    this.ctx.drawImage(this.backdropLayer(), 0, 0, this.width, this.height);
    if (game.phase === 'title') this.drawHero();
    else this.drawBoard(game, interaction);
    this.drawEffects(dt);
  }
}
