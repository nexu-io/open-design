import { FRUITS, HEIGHT, WIDTH } from './config.js';

const TAU = 2 * Math.PI;

function gradient(ctx, x1, y1, x2, y2, colors) {
  const paint = ctx.createLinearGradient(x1, y1, x2, y2);
  colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
  return paint;
}

function fill(ctx, paint) {
  ctx.fillStyle = paint;
  ctx.fill();
}

function oval(ctx, x, y, rx, ry, paint, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  fill(ctx, paint);
}

function box(ctx, x, y, w, h, r, paint, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  fill(ctx, paint);
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function leaf(ctx, x, y, length, angle, colors = ['#a5bb58', '#416c3e']) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(length * .22, -length * .29, length * .7, -length * .35, length, 0);
  ctx.bezierCurveTo(length * .66, length * .32, length * .22, length * .27, 0, 0);
  fill(ctx, gradient(ctx, 0, -length * .23, length * .6, length * .15, colors));
  ctx.beginPath();
  ctx.moveTo(1, 0);
  ctx.quadraticCurveTo(length * .42, -length * .04, length * .84, 0);
  ctx.lineWidth = Math.max(1, length * .025);
  ctx.strokeStyle = '#eff1a976';
  ctx.stroke();
  ctx.restore();
}

function star(ctx, x, y, size, paint) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * .13, y - size * .13, x + size, y);
  ctx.quadraticCurveTo(x + size * .13, y + size * .13, x, y + size);
  ctx.quadraticCurveTo(x - size * .13, y + size * .13, x - size, y);
  ctx.quadraticCurveTo(x - size * .13, y - size * .13, x, y - size);
  fill(ctx, paint);
}

function fruitImage(fruit, kind) {
  const art = document.createElement('canvas');
  art.width = art.height = 176;
  const ctx = art.getContext('2d');
  ctx.translate(88, 92);
  ctx.scale(1.65, 1.65);

  const body = ctx.createRadialGradient(-17, -21, 2, 1, 4, 48);
  [fruit.light, fruit.mid, fruit.dark].forEach((color, i) => body.addColorStop(i * .5, color));
  ctx.save();
  ctx.shadowColor = '#35291960';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 5;
  ctx.beginPath();
  if (kind === 0) {
    ctx.moveTo(0, -26);
    ctx.bezierCurveTo(34, -42, 49, -11, 27, 16);
    ctx.bezierCurveTo(11, 36, 4, 48, -9, 37);
    ctx.bezierCurveTo(-44, 12, -47, -9, -31, -25);
    ctx.bezierCurveTo(-22, -34, -10, -32, 0, -26);
  } else if (kind === 1) {
    ctx.moveTo(-41, 23);
    ctx.bezierCurveTo(-48, 17, -32, 12, -32, 5);
    ctx.bezierCurveTo(-36, -20, -8, -33, 17, -31);
    ctx.bezierCurveTo(32, -29, 29, -39, 38, -35);
    ctx.bezierCurveTo(45, -32, 37, -23, 39, -13);
    ctx.bezierCurveTo(44, 10, 16, 37, -13, 30);
    ctx.bezierCurveTo(-28, 25, -34, 29, -41, 23);
  } else {
    ctx.ellipse(0, 2, kind === 3 ? 36 : 35, kind === 3 ? 34 : 39, -.26, 0, TAU);
  }
  fill(ctx, kind === 2 ? gradient(ctx, -26, -30, 30, 35, ['#b69447', '#775333', '#3b3930']) : body);
  ctx.restore();

  if (kind === 0) {
    const seeds = [[-23, -12], [-7, -14], [11, -13], [25, -10], [-23, 1], [-10, 3], [8, 3], [22, 6], [-15, 14], [0, 15], [13, 18], [-6, 26], [3, 29]];
    seeds.forEach(([x, y]) => {
      oval(ctx, x, y + 1, 2.2, 3.2, '#ab2842', -.27);
      oval(ctx, x, y, 1.15, 2.2, '#ffe8a5', -.27);
    });
    leaf(ctx, -2, -23, 29, -2.88);
    leaf(ctx, 0, -23, 32, -.58);
    leaf(ctx, -1, -25, 21, -1.8);
    leaf(ctx, -1, -25, 17, .64, ['#8fc95d', '#304b2e']);
    oval(ctx, -24, -18, 8, 2.4, '#fff1d2a8', -.55);
  } else if (kind === 1) {
    for (let i = 0; i < 26; i++) {
      const angle = i * 2.4;
      const radius = Math.sqrt(i / 26);
      const x = Math.cos(angle) * radius * 28;
      const y = Math.sin(angle) * radius * 21;
      oval(ctx, x, y, 1, .85, '#d48c2870');
      oval(ctx, x - .4, y - 1, .75, .75, '#fff1a3a8');
    }
    leaf(ctx, 30, -24, 24, -1.48);
    leaf(ctx, 30, -25, 27, -.6);
    oval(ctx, -11, -17, 15, 4.2, '#fffbd1aa', -.41);
  } else if (kind === 2 || kind === 5) {
    const kiwi = kind === 2;
    oval(ctx, -3, -1, 31, 35, kiwi ? '#c8d67c' : '#ff79c1', -.25);
    oval(ctx, -4, -2, 28, 32, kiwi ? gradient(ctx, -22, -24, 21, 28, ['#e5f6a0', '#a7cd45', '#608f32']) : '#fff0e6', -.25);
    if (kiwi) oval(ctx, -5, -2, 9, 13, '#f8f5bb', -.25);
    for (let i = 0; i < 21; i++) {
      const angle = i * (kiwi ? TAU / 21 : 2.4);
      const spread = kiwi ? .7 + (i % 3) * .11 : .18 + Math.sqrt(i / 21) * .85;
      const x = -4 + Math.cos(angle) * 22 * spread;
      const y = -2 + Math.sin(angle) * 26 * spread;
      if (kiwi) oval(ctx, x * .72 - 1, y * .72, 2.5, .85, '#eaf3a890', angle);
      oval(ctx, x, y, kiwi ? 2.05 : 1.1, 1.05, '#26382b', angle);
    }
    if (!kiwi) {
      leaf(ctx, 25, -19, 19, -1.15);
      leaf(ctx, 26, 18, 17, -.57);
      leaf(ctx, -28, 0, 15, -2.15);
    }
    oval(ctx, -21, -18, 9, 2.2, '#ffffe5b0', -.83);
  } else if (kind === 3) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const angle = -Math.PI / 2 + i * TAU / 10;
      const radius = i % 2 ? 6 : 13;
      ctx.lineTo(7 + Math.cos(angle) * radius, -17 + Math.sin(angle) * radius * .75);
    }
    ctx.closePath();
    fill(ctx, '#403565');
    oval(ctx, 7, -16, 4, 3, '#29284f');
    oval(ctx, -14, -13, 11, 4, '#e4e7ff90', -.85);
    oval(ctx, -23, -4, 2.2, 2, '#e4e7ff80');
  } else {
    oval(ctx, -1, 1, 31, 34, '#ffe0a0', -.26);
    oval(ctx, -1, 1, 27, 30, '#fff0b3', -.26);
    for (let i = 0; i < 8; i++) {
      const angle = i * TAU / 8;
      ctx.beginPath();
      ctx.moveTo(-1, 1);
      ctx.ellipse(-1, 1, 25, 28, -.26, angle + .065, angle + TAU / 8 - .065);
      ctx.closePath();
      fill(ctx, gradient(ctx, -19, -22, 17, 23, ['#ffc650', '#f58c2e', '#dd571c']));
      oval(ctx, Math.cos(angle + .36) * 17 - 1, Math.sin(angle + .36) * 18 + 1, 4.3, 1, '#ffe8a685', angle + .36);
    }
    oval(ctx, -1, 1, 4, 4, '#fff1be');
  }
  return art;
}

const LEAVES = [
  [-12, 139, 80, -.9], [17, 149, 93, -2.02], [-1, 205, 73, -.48],
  [444, 101, 90, 2.65], [436, 115, 99, -1.75], [447, 170, 97, 2.86],
  [-16, 704, 110, -.73], [38, 787, 96, -1.8], [32, 760, 111, -2.57],
  [449, 687, 101, -2.47], [439, 762, 130, -2.83], [411, 795, 99, -1.15],
];

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.reducedMotion = reducedMotion;
    this.art = FRUITS.map(fruitImage);
    this.backdrop = document.createElement('canvas');
    this.effects = [];
    this.age = 0;
    this.cursor = null;
    this.image = new Image();
    this.image.addEventListener('load', () => this.paintBackdrop());
    this.image.src = './assets/bg.jpg';
  }

  resize(density) {
    this.canvas.width = Math.round(WIDTH * density);
    this.canvas.height = Math.round(HEIGHT * density);
    this.ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    this.backdrop.width = this.canvas.width;
    this.backdrop.height = this.canvas.height;
    this.paintBackdrop();
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(this.backdrop.width / WIDTH, 0, 0, this.backdrop.height / HEIGHT, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, 0, 124, HEIGHT, ['#faebc9', '#f5edda', '#a5b889']);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.image.naturalWidth) {
      const scale = Math.max(WIDTH / this.image.naturalWidth, HEIGHT / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      ctx.drawImage(this.image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(ctx, 25, 0, 147, HEIGHT, ['#f8eabe8c', '#fff4c39e', '#e2eabdba', '#667c53d9', '#254737f5']);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const light = ctx.createRadialGradient(225, 263, 30, 225, 263, 315);
    light.addColorStop(0, '#fff7d890');
    light.addColorStop(1, '#fff7d800');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    LEAVES.forEach(([x, y, size, angle], index) => {
      ctx.globalAlpha = index < 6 ? .33 : .63;
      leaf(ctx, x, y, size, angle, index % 2 ? ['#bac674', '#365c46'] : ['#98ab69', '#35634b']);
    });
    ctx.globalAlpha = 1;
  }

  layout(board) {
    const cols = board[0].length - 2;
    const rows = board.length - 2;
    const step = Math.min(83, 371 / (cols + .65), 364 / (rows + .65));
    return { step, left: (WIDTH - cols * step) / 2, top: (830 - rows * step) / 2 };
  }

  point({ x, y }, layout) {
    return { x: layout.left + (x - .5) * layout.step, y: layout.top + (y - .5) * layout.step };
  }

  hit(x, y, board) {
    const { left, top, step } = this.layout(board);
    return { x: Math.floor((x - left) / step), y: Math.floor((y - top) / step) };
  }

  drawFruit(kind, x, y, size, angle = 0) {
    this.ctx.save();
    this.ctx.translate(x, y);
    this.ctx.rotate(angle);
    this.ctx.drawImage(this.art[kind], -size / 2, -size / 2, size, size);
    this.ctx.restore();
  }

  hero(stageIndex) {
    const { ctx } = this;
    const time = this.reducedMotion.matches ? 0 : this.age;
    const glow = ctx.createRadialGradient(220, 322, 24, 220, 322, 181);
    glow.addColorStop(0, '#fffaf0dd');
    glow.addColorStop(.58, '#fff3c972');
    glow.addColorStop(1, '#fff3c900');
    oval(ctx, 220, 319, 196, 128, glow);
    ctx.save();
    ctx.translate(220, 354);
    ctx.rotate(-.11);
    ctx.scale(1, .35);
    const shadow = ctx.createRadialGradient(0, 0, 30, 0, 0, 163);
    shadow.addColorStop(0, '#736d3a72');
    shadow.addColorStop(1, '#74643a00');
    oval(ctx, 0, 87, 163, 116, shadow);
    ctx.restore();

    leaf(ctx, 201, 371, 137, -2.85);
    leaf(ctx, 246, 375, 113, -.42);
    leaf(ctx, 239, 391, 115, -.07, ['#b6c263', '#436b3e']);
    leaf(ctx, 184, 386, 104, 3.1, ['#b8ca66', '#457447']);
    leaf(ctx, 291, 334, 75, -1.19);
    leaf(ctx, 153, 323, 66, -2.36);
    box(ctx, 157, 393, 126, 5, 3, '#ffedbf64');

    this.drawFruit(2, 302, 320 + Math.sin(time * 1.7 + 2) * 5, 171, .30);
    this.drawFruit(1, 132, 316 + Math.sin(time * 1.5) * 5, 169, -.27);
    this.drawFruit(0, 219, 330 + Math.sin(time * 1.7 + .8) * 6, 222, -.09);
    if (stageIndex >= 2) this.drawFruit(stageIndex < 4 ? 3 : stageIndex < 6 ? 4 : 5, 319, 382, 79, .24);
    for (let i = 0; i < 16; i++) {
      const angle = i * 2.4;
      const x = 219 + Math.cos(angle) * (74 + i * 6.2);
      const y = 317 + Math.sin(angle) * (50 + i * 3);
      ctx.globalAlpha = .47 + .36 * Math.sin(time * 2 + i);
      star(ctx, x, y, i % 4 === 0 ? 8 : 3, i % 3 === 0 ? '#d58a38' : '#fffbe7');
    }
    ctx.globalAlpha = 1;
  }

  board(game) {
    const { ctx } = this;
    const layout = this.layout(game.board);
    const { step } = layout;
    ctx.lineWidth = 1;
    ctx.shadowColor = '#3f53354d';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 7;
    box(ctx, 18, 225, 404, 380, 25, gradient(ctx, 0, 225, 62, 605, ['#f2f2d9ef', '#b2c291e8']), '#fff8dc');
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    box(ctx, 26, 233, 388, 364, 19, '#5c763526');

    game.board.forEach((row, y) => row.forEach((kind, x) => {
      if (kind === null) return;
      const { x: cx, y: cy } = this.point({ x, y }, layout);
      const size = step - (step < 55 ? 4 : 6);
      const half = size / 2;
      const radius = Math.min(13, size * .18);
      const focused = game.selected?.x === x && game.selected?.y === y;
      const marked = game.highlight?.pair.some(point => point.x === x && point.y === y);
      const cursor = this.cursor?.x === x - 1 && this.cursor?.y === y - 1;
      const paint = gradient(ctx, cx - half, cy - half, cx + half, cy + half, ['#fffef2', FRUITS[kind].tile]);
      ctx.shadowColor = '#31432449';
      ctx.shadowBlur = focused ? 9 : 4;
      ctx.shadowOffsetY = 2;
      box(ctx, cx - half, cy - half + 2, size, size, radius, focused ? '#a96a31' : '#758853');
      ctx.shadowBlur = ctx.shadowOffsetY = 0;
      ctx.lineWidth = focused || marked || cursor ? 2 : 1;
      box(ctx, cx - half, cy - half, size, size, radius, paint,
        cursor ? '#254f35' : focused || marked ? '#ce742b' : '#fffdf0');
      if (marked) star(ctx, cx + half - 6, cy - half + 6, 5, '#ab5527');
      this.drawFruit(kind, cx, cy, size * (focused ? 1.1 : 1.01));
    }));
  }

  add(event, board) {
    if (!['match', 'miss'].includes(event.type)) return;
    const layout = this.layout(board);
    if (event.type === 'miss') {
      this.effects.push({ ...event, at: this.point(event.point, layout), age: 0, life: .23 });
      return;
    }
    const line = event.path.map(point => {
      const { x, y } = this.point(point, layout);
      // Keep links that use the rim inside the tray's rounded edges.
      return { x: Math.max(31, Math.min(409, x)), y: Math.max(238, Math.min(592, y)) };
    });
    const ends = [line[0], line.at(-1)];
    const sparks = this.reducedMotion.matches ? [] : ends.flatMap(at =>
      Array.from({ length: 13 }, (_, i) => {
        const angle = i * TAU / 13 + Math.random() * .45;
        const speed = 28 + Math.random() * 96;
        return { at, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 20, size: 1.4 + Math.random() * 3.2 };
      }));
    this.effects.push({ ...event, line, ends, sparks, age: 0, life: .84 });
  }

  drawEffects() {
    const { ctx } = this;
    for (const effect of this.effects) {
      if (effect.type === 'miss') {
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ae4b45';
        ctx.globalAlpha = 1 - effect.age / effect.life;
        ctx.beginPath();
        ctx.arc(effect.at.x, effect.at.y, 17 + 43 * effect.age, 0, TAU);
        ctx.stroke();
        continue;
      }
      const color = FRUITS[effect.fruit].juice;
      const [first, last] = effect.ends;
      if (effect.age < .43) {
        ctx.globalAlpha = 1 - effect.age / .43;
        ctx.beginPath();
        effect.line.forEach(({ x, y }, index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.shadowBlur = 11;
        ctx.shadowColor = color;
        ctx.strokeStyle = color;
        ctx.lineWidth = 10;
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#fff8d0';
        ctx.lineWidth = 3;
        ctx.stroke();
        for (const at of effect.ends) star(ctx, at.x, at.y, 17 - effect.age * 21, '#fff9d6');
      }
      ctx.globalAlpha = 1 - effect.age / effect.life;
      for (const { at, dx, dy, size } of effect.sparks) {
        star(ctx, at.x + dx * effect.age, at.y + dy * effect.age + 83 * effect.age ** 2, size, color);
      }
      const { points, combo } = effect;
      const x = Math.min(359, Math.max(81, (first.x + last.x) / 2));
      const y = Math.min(first.y, last.y) - 21 - (this.reducedMotion.matches ? 0 : effect.age * 52);
      const label = combo > 1 ? '+' + points + ' · ×' + combo + ' combo' : '+' + points;
      ctx.font = '800 17px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const w = ctx.measureText(label).width + 21;
      box(ctx, x - w / 2, y - 13, w, 26, 12, '#32503b');
      ctx.fillStyle = '#fff9e2';
      ctx.fillText(label, x, y);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    const { ctx } = this;
    if (game.phase !== 'paused') {
      this.age += dt;
      this.effects = this.effects.filter(effect => (effect.age += dt) < effect.life);
    }
    ctx.drawImage(this.backdrop, 0, 0, WIDTH, HEIGHT);
    if (game.phase === 'title') {
      this.hero(game.stageIndex);
      return;
    }
    ctx.save();
    const match = this.effects.findLast(effect => effect.type === 'match' && effect.age < .16);
    if (match && !this.reducedMotion.matches) {
      ctx.translate(Math.sin(match.age * 94) * (1 - match.age / .16) * 3.5, 0);
    }
    this.board(game);
    this.drawEffects();
    ctx.restore();
  }
}
