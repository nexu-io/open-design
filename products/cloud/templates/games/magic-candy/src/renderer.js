import { CANDIES } from './config.js';

const TAU = Math.PI * 2;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function rounded(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function radial(ctx, x, y, r, inner, outer = 'transparent') {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(1, outer);
  return gradient;
}

function sparkle(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x + radius * .13, y - radius * .14, x + radius * .7, y);
  ctx.quadraticCurveTo(x + radius * .13, y + radius * .14, x, y + radius);
  ctx.quadraticCurveTo(x - radius * .13, y + radius * .14, x - radius * .7, y);
  ctx.quadraticCurveTo(x - radius * .13, y - radius * .14, x, y - radius);
  ctx.fill();
}

function silhouette(ctx, shape) {
  ctx.beginPath();
  if (shape === 'round') {
    ctx.ellipse(0, 0, 1, .91, 0, 0, TAU);
  } else if (shape === 'square') {
    ctx.roundRect(-.9, -.84, 1.8, 1.68, .48);
  } else {
    const count = shape === 'diamond' ? 4 : 6;
    const points = Array.from({ length: count }, (_, index) => {
      const angle = index * TAU / count - Math.PI / 2;
      return [Math.cos(angle) * 1.17, Math.sin(angle) * 1.02];
    });
    const middle = ([x, y], [u, v]) => [(x + u) / 2, (y + v) / 2];
    ctx.moveTo(...middle(points.at(-1), points[0]));
    points.forEach(([x, y], index) => ctx.arcTo(x, y, ...middle(points[index], points[(index + 1) % count]), .27));
    ctx.closePath();
  }
}

function stamp(ctx, mark) {
  const line = (a, b, c, d) => { ctx.moveTo(a, b); ctx.lineTo(c, d); };
  ctx.beginPath();
  switch (mark) {
    case 'heart':
      ctx.moveTo(0, .34);
      ctx.bezierCurveTo(-.15, .18, -.51, -.03, -.32, -.25);
      ctx.quadraticCurveTo(-.19, -.42, 0, -.21);
      ctx.quadraticCurveTo(.19, -.42, .32, -.25);
      ctx.bezierCurveTo(.51, -.03, .15, .18, 0, .34);
      break;
    case 'ring':
      ctx.arc(0, 0, .27, 0, TAU);
      break;
    case 'star':
      for (let i = 0; i < 10; i += 1) {
        const angle = i * TAU / 10 - Math.PI / 2;
        const radius = i % 2 ? .17 : .37;
        ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
      }
      ctx.closePath();
      break;
    case 'moon':
      ctx.arc(.015, 0, .31, -.95, 1.18, true);
      ctx.quadraticCurveTo(-.17, .11, .196, -.252);
      break;
    case 'sun':
      ctx.arc(0, 0, .16, 0, TAU);
      for (let i = 0; i < 8; i += 1) {
        const a = i * TAU / 8;
        line(Math.cos(a) * .25, Math.sin(a) * .25, Math.cos(a) * .34, Math.sin(a) * .34);
      }
      break;
    case 'drop':
      ctx.moveTo(0, -.38);
      ctx.bezierCurveTo(.71, .47, -.71, .47, 0, -.38);
      break;
    case 'bolt':
      ctx.moveTo(.14, -.36);
      ctx.lineTo(-.28, .03);
      ctx.lineTo(-.034, .03);
      ctx.lineTo(-.14, .36);
      ctx.lineTo(.29, -.095);
      ctx.lineTo(.065, -.095);
      ctx.closePath();
      break;
    case 'leaf':
      ctx.moveTo(-.25, .25);
      ctx.quadraticCurveTo(-.38, -.29, .28, -.28);
      ctx.quadraticCurveTo(.25, .34, -.25, .25);
      line(-.25, .25, .085, -.08);
      break;
    case 'cross':
      line(-.27, 0, .27, 0);
      line(0, -.27, 0, .27);
      break;
    case 'bars':
      for (const x of [-.2, 0, .2]) line(x, -.22, x, .22);
      break;
  }
  ctx.stroke();
}

function candy(ctx, x, y, radius, palette, angle = 0, depth = .12) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(radius, radius);
  ctx.translate(0, depth);
  silhouette(ctx, palette.shape);
  ctx.fillStyle = palette.deep;
  ctx.shadowColor = '#170b33b8';
  ctx.shadowBlur = radius * .34;
  ctx.shadowOffsetY = radius * .13;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.translate(0, -depth);

  const glaze = ctx.createLinearGradient(-.65, -.92, .5, .9);
  glaze.addColorStop(0, palette.light);
  glaze.addColorStop(.45, palette.face);
  glaze.addColorStop(.8, palette.face);
  glaze.addColorStop(1, palette.deep);
  silhouette(ctx, palette.shape);
  ctx.fillStyle = glaze;
  ctx.fill();
  ctx.lineWidth = .045;
  ctx.strokeStyle = '#fff7f88f';
  ctx.stroke();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = radial(ctx, -.34, -.47, 1.15, '#fffbefbe');
  ctx.fillRect(-1.2, -1.1, 2.4, 2.2);
  ctx.fillStyle = '#fff9ee9e';
  ctx.beginPath();
  ctx.ellipse(-.34, -.58, .35, .105, -.39, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ffffffbb';
  ctx.beginPath();
  ctx.ellipse(-.68, -.37, .078, .05, -.85, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.translate(0, .025);
  ctx.lineWidth = .105;
  ctx.strokeStyle = palette.deep;
  stamp(ctx, palette.mark);
  ctx.translate(0, -.03);
  ctx.lineWidth = .063;
  ctx.strokeStyle = palette.light;
  stamp(ctx, palette.mark);
  ctx.restore();
}

const ORBITS = [
  [-.37, .67, .14, 3, -.42],
  [-.22, .30, .19, 0, -.31],
  [.31, .56, .17, 2, .21],
  [.05, .52, .255, 1, .18],
];

export class CandyRenderer {
  constructor(canvas, board, frame, hero) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.boardElement = board;
    this.frameElement = frame;
    this.heroElement = hero;
    this.scenery = document.createElement('canvas');
    this.art = new Image();
    this.art.onload = () => this.paintScenery();
    this.art.src = './assets/bg.jpg';
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.clock = 0;
    this.shake = 0;
    this.particles = [];
    this.popups = [];
    this.stars = Array.from({ length: 58 }, (_, index) => ({
      x: ((index * 47 + 13) % 149) / 149,
      y: ((index * 83 + 7) % 157) / 157,
      r: index % 7 === 0 ? 3.3 : 1.15,
      offset: index * 2.4,
    }));
    this.resize();
  }

  resize() {
    this.bounds = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, this.bounds.width);
    this.height = Math.max(1, this.bounds.height);
    this.ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.ceil(this.width * this.ratio);
    this.canvas.height = Math.ceil(this.height * this.ratio);
    this.ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.paintScenery();
    this.measure();
  }

  measure() {
    const relative = (element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: x - this.bounds.x, y: y - this.bounds.y, width, height };
    };
    this.board = relative(this.boardElement);
    this.frame = relative(this.frameElement);
    this.hero = relative(this.heroElement);
  }

  paintScenery() {
    const { width: w, height: h, ratio } = this;
    if (!w || !h) return;
    this.scenery.width = this.canvas.width;
    this.scenery.height = this.canvas.height;
    const ctx = this.scenery.getContext('2d');
    ctx.scale(ratio, ratio);
    const twilight = ctx.createLinearGradient(0, 0, 0, h);
    twilight.addColorStop(0, '#251b48');
    twilight.addColorStop(.51, '#6a3e73');
    twilight.addColorStop(.84, '#d27376');
    twilight.addColorStop(1, '#f7a780');
    ctx.fillStyle = twilight;
    ctx.fillRect(0, 0, w, h);
    if (this.art.complete && this.art.naturalWidth) {
      const scale = Math.max(w / this.art.naturalWidth, h / this.art.naturalHeight);
      const cw = scale * this.art.naturalWidth;
      const ch = scale * this.art.naturalHeight;
      ctx.drawImage(this.art, (w - cw) / 2, (h - ch) / 2, cw, ch);
    }
    const tint = ctx.createLinearGradient(0, 0, 0, h);
    tint.addColorStop(0, '#1d13375c');
    tint.addColorStop(.55, '#49223e40');
    tint.addColorStop(1, '#21122fda');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = radial(ctx, w / 2, h * .72, Math.max(w * .65, h * .62), 'transparent', '#21142a92');
    ctx.fillRect(0, 0, w, h);
  }

  center(cell, size) {
    const step = this.board.width / size;
    return [
      this.board.x + (cell % size + .5) * step,
      this.board.y + (Math.floor(cell / size) + .5) * step,
    ];
  }

  cellAt(clientX, clientY, size) {
    if (!this.board.width) return -1;
    const scale = size / this.board.width;
    const x = Math.floor((clientX - this.bounds.x - this.board.x) * scale);
    const y = Math.floor((clientY - this.bounds.y - this.board.y) * scale);
    return x >= 0 && x < size && y >= 0 && y < size ? y * size + x : -1;
  }

  event(event, game) {
    const { type, pair, cell } = event;
    if (type === 'start') {
      this.shake = 0;
      this.particles.length = 0;
      this.popups.length = 0;
      return;
    }
    if (type !== 'link' && type !== 'win' && type !== 'loss') return;
    const position = type === 'link' ? this.center(cell, game.stage.size)
      : [this.board.x + this.board.width / 2, this.board.y + this.board.height / 2];
    const [x, y] = position;
    const colors = type === 'link' ? [CANDIES[pair].light, CANDIES[pair].face, '#fff2ce']
      : CANDIES.map(({ light }) => light);
    if (type === 'link' && event.points > 0) {
      this.popups.push({ cell, age: 0, color: colors[0], text: event.combo > 1 ? `+${event.points}  ×${event.combo}` : `+${event.points}` });
    }
    if (this.motion.matches) return;
    this.shake = type === 'link' ? 2 : 6;
    const count = type === 'win' ? 66 : type === 'loss' ? 12 : 19;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 24 + Math.random() * (type === 'win' ? 190 : 110);
      this.particles.push({
        x, y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 25,
        color: colors[i % colors.length], r: 1 + Math.random() * 4,
        age: 0, life: .38 + Math.random() * .55,
      });
    }
  }

  paintStars(ctx) {
    for (const { x, y, r, offset } of this.stars) {
      ctx.globalAlpha = .19 + .28 * (1 + Math.sin(this.clock * 1.35 + offset)) / 2;
      sparkle(ctx, x * this.width, y * this.height, r, '#ffdfb7');
    }
    ctx.globalAlpha = 1;
  }

  paintHero(ctx) {
    const { x, y, width, height } = this.hero;
    const scale = Math.min(height * 1.43, width * .78);
    const cx = x + width / 2;
    const cy = y + height * .52;
    ctx.fillStyle = radial(ctx, cx, cy, scale * .65, '#f59fc04d');
    ctx.fillRect(cx - scale, cy - scale, scale * 2, scale * 2);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-.2);
    for (let i = 0; i < 2; i += 1) {
      ctx.beginPath();
      ctx.ellipse(0, 0, scale * (.61 + .04 * i), scale * (.22 + i * .05), 0, .18, 5.75);
      ctx.strokeStyle = i ? '#ffd99551' : '#ffe7b28c';
      ctx.lineWidth = i ? 1 : 1.35;
      ctx.stroke();
    }
    ctx.restore();
    for (const [mx, my, radius, pair, angle] of ORBITS) {
      const wave = Math.sin(this.clock * 1.7 + pair * 1.8);
      candy(ctx, cx + mx * scale, y + my * height + wave * 3, scale * radius, CANDIES[pair], angle + wave * .05);
    }
    for (let i = 0; i < 9; i += 1) {
      const angle = i * TAU / 9 + .1;
      const pulse = .75 + .25 * Math.sin(this.clock * 2 + i);
      sparkle(ctx, cx + Math.cos(angle) * scale * .61, cy + Math.sin(angle) * height * .44, (i % 3 + 2) * pulse, '#ffeac4');
    }
  }

  paintBoard(ctx, game) {
    const { x, y, width } = this.board;
    const { size } = game.stage;
    const step = width / size;
    if (!step) return;

    const frame = this.frame;
    const lacquer = ctx.createLinearGradient(0, frame.y, frame.width * .8, frame.y + frame.height);
    lacquer.addColorStop(0, '#57305bed');
    lacquer.addColorStop(1, '#281935f8');
    rounded(ctx, frame.x, frame.y, frame.width, frame.height, 23);
    ctx.fillStyle = lacquer;
    ctx.fill();

    ctx.save();
    if (!this.motion.matches) {
      ctx.translate(Math.sin(this.clock * 95) * this.shake, Math.cos(this.clock * 113) * this.shake * .5);
    }
    rounded(ctx, x, y, width, width, 13);
    ctx.fillStyle = '#20162e';
    ctx.fill();
    ctx.save();
    ctx.clip();
    const gutter = Math.max(1.35, step * .025);
    for (let cell = 0; cell < size * size; cell += 1) {
      const [cx, cy] = this.center(cell, size);
      const pair = game.owners[cell];
      const px = cx - step / 2 + gutter;
      const py = cy - step / 2 + gutter;
      rounded(ctx, px, py, step - gutter * 2, step - gutter * 2, Math.min(11, step * .17));
      ctx.fillStyle = (cell % size + Math.floor(cell / size)) % 2 ? '#3a2649' : '#432a51';
      ctx.fill();
      if (pair >= 0) {
        ctx.fillStyle = `${CANDIES[pair].face}25`;
        ctx.fill();
      }
      ctx.strokeStyle = '#ffedff1c';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    game.paths.forEach((path, pair) => {
      if (path.length < 2) return;
      const colors = CANDIES[pair];
      const linked = game.isLinked(path, pair);
      ctx.beginPath();
      ctx.moveTo(...this.center(path[0], size));
      for (const cell of path.slice(1)) ctx.lineTo(...this.center(cell, size));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = step * .38;
      ctx.strokeStyle = colors.deep;
      ctx.shadowColor = `${colors.face}8c`;
      ctx.shadowBlur = linked ? 9 : 4;
      ctx.stroke();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = step * .27;
      ctx.strokeStyle = colors.face;
      ctx.stroke();
      ctx.lineWidth = Math.max(1, step * .068);
      ctx.strokeStyle = `${colors.light}ab`;
      ctx.stroke();
    });

    for (let cell = 0; cell < size * size; cell += 1) {
      const pair = game.endpoints[cell];
      if (pair < 0) continue;
      const [cx, cy] = this.center(cell, size);
      const colors = CANDIES[pair];
      if (game.active === pair) {
        const r = step * (.425 + .023 * Math.sin(this.clock * 6));
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, TAU);
        ctx.strokeStyle = colors.light;
        ctx.lineWidth = 1.65;
        ctx.stroke();
      }
      candy(ctx, cx, cy - step * .024, step * .315, colors, pair % 2 ? .07 : -.07);
      if (game.isLinked(game.paths[pair], pair)) sparkle(ctx, cx + step * .265, cy - step * .27, step * .105, '#fff4d2');
    }
    if (game.active >= 0 && game.endpoints[game.cursor] < 0) {
      const [cx, cy] = this.center(game.cursor, size);
      ctx.beginPath();
      ctx.arc(cx, cy, step * .12, 0, TAU);
      ctx.fillStyle = CANDIES[game.active].light;
      ctx.fill();
    }
    if (this.keyboardFocus != null) {
      const [cx, cy] = this.center(this.keyboardFocus, size);
      rounded(ctx, cx - step * .46, cy - step * .46, step * .92, step * .92, step * .13);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffebae';
      ctx.stroke();
    }
    ctx.restore();
    ctx.restore();
  }

  clearEffects() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
  }

  paintEffects(ctx, dt, size) {
    this.particles = this.particles.filter(({ age, life }) => age < life);
    for (const particle of this.particles) {
      particle.age += dt;
      particle.x += particle.dx * dt;
      particle.y += particle.dy * dt;
      particle.dy += 95 * dt;
      ctx.globalAlpha = clamp(1 - particle.age / particle.life, 0, 1);
      sparkle(ctx, particle.x, particle.y, particle.r, particle.color);
    }
    this.popups = this.popups.filter(({ age }) => age < .88);
    ctx.font = '900 17px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    for (const score of this.popups) {
      score.age += dt;
      const [x, y] = this.center(score.cell, size);
      const lift = this.motion.matches ? 0 : score.age * 35;
      ctx.globalAlpha = clamp((.9 - score.age) * 2, 0, 1);
      ctx.strokeStyle = '#44244e';
      ctx.strokeText(score.text, x, y - 15 - lift);
      ctx.fillStyle = score.color;
      ctx.fillText(score.text, x, y - 15 - lift);
    }
    ctx.globalAlpha = 1;
  }

  render(game, dt) {
    if (!this.motion.matches) this.clock += dt;
    const { ctx } = this;
    this.shake = Math.max(0, this.shake - dt * 36);
    ctx.drawImage(this.scenery, 0, 0, this.width, this.height);
    this.paintStars(ctx);
    if (game.phase === 'ready') {
      this.paintHero(ctx);
    } else {
      this.paintBoard(ctx, game);
      this.paintEffects(ctx, dt, game.stage.size);
    }
  }
}
