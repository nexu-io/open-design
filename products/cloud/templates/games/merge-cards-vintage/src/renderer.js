import { FIRST_DEAL_HINT, HAND, PALETTE, TABLE, VIEW } from './config.js';

const { gold, cream, muted, felt } = PALETTE;
const { width: W, height: H } = VIEW;
const { x: TX, y: TY, size, slot, gap } = TABLE;
const pitch = slot + gap;
const boardWidth = size * pitch - gap;
const serif = 'Georgia, "Times New Roman", serif';
const sans = 'system-ui, sans-serif';
const ranks = [
  ['#335749', 'club'], ['#883d37', 'heart'], ['#284b53', 'spade'], ['#8c5831', 'diamond'],
  ['#634665', 'club'], ['#8d4234', 'heart'], ['#223c39', 'spade'], ['#865521', 'diamond'],
];

export function cellAt(x, y) {
  const column = Math.floor((x - TX) / pitch);
  const row = Math.floor((y - TY) / pitch);
  if (column < 0 || column >= size || row < 0 || row >= size) return -1;
  return (x - TX) % pitch <= slot && (y - TY) % pitch <= slot ? row * size + column : -1;
}

function center(index) {
  return [TX + index % size * pitch + slot / 2, TY + Math.floor(index / size) * pitch + slot / 2];
}

function box(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function linear(ctx, x, y, toX, toY, stops) {
  const gradient = ctx.createLinearGradient(x, y, toX, toY);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

function print(ctx, text, x, y, font, color, align = 'center') {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function diamond(ctx, x, y, width, height) {
  ctx.moveTo(x, y - height);
  ctx.lineTo(x + width, y);
  ctx.lineTo(x, y + height);
  ctx.lineTo(x - width, y);
  ctx.closePath();
}

function suit(ctx, name, x, y, scale, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  if (name === 'spade') ctx.rotate(Math.PI);
  ctx.fillStyle = color;
  ctx.beginPath();
  if (name === 'diamond') {
    diamond(ctx, 0, 0, 8, 11);
  } else if (name === 'club') {
    for (const [cx, cy] of [[0, -5], [-5, 1], [5, 1]]) {
      ctx.moveTo(cx + 5, cy);
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
    }
    ctx.moveTo(0, 0);
    ctx.lineTo(4, 10);
    ctx.lineTo(-4, 10);
  } else {
    ctx.moveTo(0, 9);
    ctx.bezierCurveTo(-19, -3, -6, -16, 0, -5);
    ctx.bezierCurveTo(6, -16, 19, -3, 0, 9);
  }
  ctx.fill();
  if (name === 'spade') {
    ctx.beginPath();
    ctx.moveTo(0, 1);
    ctx.lineTo(4, -10);
    ctx.lineTo(-4, -10);
    ctx.fill();
  }
  ctx.restore();
}

function face(ctx, x, y, w, h, rank, angle = 0, ornate = false) {
  const [ink, pip] = ranks[(rank - 1) % ranks.length];
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(w / 100, h / 138);
  const paper = linear(ctx, -50, -69, 50, 69, [[0, '#fffae5'], [.44, '#f5e2bc'], [1, '#cea573']]);
  ctx.shadowColor = '#030906a0';
  ctx.shadowBlur = ornate ? 19 : 8;
  ctx.shadowOffsetY = ornate ? 10 : 4;
  box(ctx, -50, -69, 100, 138, 9, paper, '#ffedc6');
  ctx.shadowColor = 'transparent';

  box(ctx, -45, -64, 90, 128, 6, null, '#945f3770');
  box(ctx, -42, -61, 84, 122, 5, null, '#945f3730');

  if (ornate) {
    ctx.fillStyle = ink + '15';
    ctx.strokeStyle = ink + '55';
    ctx.beginPath();
    diamond(ctx, 0, 0, 34, 49);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    diamond(ctx, 0, 0, 29, 42);
    ctx.stroke();
    for (let i = 0; i < 8; i += 1) {
      const a = i * Math.PI / 4;
      suit(ctx, 'diamond', Math.cos(a) * 24, Math.sin(a) * 32, .24, ink);
    }
    suit(ctx, pip, 0, -1, 2.05, ink);
    suit(ctx, pip, -31, -30, .53, ink);
    suit(ctx, pip, 31, 30, .53, ink);
  } else {
    suit(ctx, pip, 0, -5, 3.1, ink + '12');
    print(ctx, rank, 0, -8, 'bold 59px ' + serif, ink);
    suit(ctx, pip, 0, 35, 1.08, ink);
  }
  print(ctx, rank, -31, -48, 'bold 18px ' + serif, ink);
  ctx.rotate(Math.PI);
  print(ctx, rank, -31, -48, 'bold 18px ' + serif, ink);
  ctx.restore();
}

function cardBack(ctx, x, y, w, h, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(w / 100, h / 138);
  const back = linear(ctx, -50, -69, 50, 69, [[0, '#52785c'], [1, '#15342a']]);
  box(ctx, -50, -69, 100, 138, 9, back, '#d4aa6c');
  box(ctx, -44, -63, 88, 126, 6, null, '#e9bd7690');
  box(ctx, -40, -59, 80, 118, 4, null, '#e9bd7660');
  ctx.lineWidth = 1;
  for (let i = 0; i < 5; i += 1) {
    ctx.beginPath();
    diamond(ctx, 0, 0, 10 + i * 5, 16 + i * 8);
    ctx.stroke();
  }
  suit(ctx, 'diamond', 0, 0, .85, gold);
  ctx.restore();
}

function grain() {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 128;
  const ctx = tile.getContext('2d');
  const pixels = ctx.createImageData(128, 128);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const shade = Math.random() > .5 ? 255 : 0;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = shade;
    pixels.data[i + 3] = Math.random() * 14;
  }
  ctx.putImageData(pixels, 0, 0);
  return tile;
}

function frame(ctx, x, y, w, h) {
  ctx.lineWidth = 1;
  box(ctx, x, y, w, h, 22, null, '#d9aa675e');
  box(ctx, x + 5, y + 5, w - 10, h - 10, 17, null, '#d9aa6727');
  for (const dx of [0, w]) {
    for (const dy of [0, h]) suit(ctx, 'diamond', x + dx, y + dy, .38, '#c6945d');
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.texture = this.ctx.createPattern(grain(), 'repeat');
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popup = null;
    this.impact = null;
    this.rejected = null;
  }

  reject(index, now) {
    this.rejected = { index, time: now };
  }

  resize(width, height) {
    this.ratio = Math.min(devicePixelRatio || 1, 2);
    this.width = width;
    this.height = height;
    this.canvas.width = Math.round(width * this.ratio);
    this.canvas.height = Math.round(height * this.ratio);
    this.scale = Math.min(width / W, height / H);
    this.left = (width - W * this.scale) / 2;
    this.top = (height - H * this.scale) / 2;
    const ctx = this.ctx;
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.wash = ctx.createRadialGradient(width / 2, height * .35, 5, width / 2, height / 2, Math.max(width, height) * .56);
    this.wash.addColorStop(0, '#142d24a3');
    this.wash.addColorStop(.6, '#0b231bdc');
    this.wash.addColorStop(1, '#06130eef');
  }

  point(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left - this.left) / this.scale, y: (event.clientY - rect.top - this.top) / this.scale };
  }

  burst(move, now) {
    const [x, y] = center(move.index);
    const combo = move.merges.length;
    this.impact = { index: move.index, combo, time: now };
    this.popup = { x, y, combo, points: move.points, time: now };
    if (this.reduced) return;
    for (const [step, merge] of move.merges.entries()) {
      const [fromX, fromY] = center(merge.from);
      const delay = step * .045;
      for (let i = 0; i < 11; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 30 + Math.random() * 120;
        this.particles.push({ fromX, fromY, x, y, angle, speed, delay, time: now, life: .34 + Math.random() * .3 });
      }
    }
    this.particles = this.particles.slice(-135);
  }

  backgroundLayer(ctx) {
    const { width, height, background } = this;
    ctx.fillStyle = felt;
    ctx.fillRect(0, 0, width, height);
    if (background.naturalWidth) {
      const scale = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = this.wash;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = this.texture;
    ctx.fillRect(0, 0, width, height);
  }

  title(ctx, clock) {
    const halo = ctx.createRadialGradient(195, 194, 22, 195, 194, 177);
    halo.addColorStop(0, '#ad804e58');
    halo.addColorStop(1, '#ad804e00');
    ctx.fillStyle = halo;
    ctx.fillRect(10, 50, 370, 260);
    ctx.strokeStyle = '#e9bd7635';
    for (const radius of [102, 112, 125]) {
      ctx.beginPath();
      ctx.arc(195, 191, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let i = 0; i < 30; i += 1) {
      const angle = i * Math.PI / 15;
      const radius = 110 + (i * 17) % 67;
      const glow = (Math.sin(clock * 1.5 + i * 1.7) + 1) / 2;
      ctx.globalAlpha = .15 + glow * .55;
      suit(ctx, 'diamond', 195 + Math.cos(angle) * radius, 189 + Math.sin(angle) * radius * .8,
        i % 4 === 0 ? .43 : .17, gold);
    }
    ctx.globalAlpha = 1;
    const drift = Math.sin(clock * 1.4) * 4;
    cardBack(ctx, 195, 201, 106, 146, -.06);
    face(ctx, 128, 210 + drift, 108, 148, 2, -.36, true);
    face(ctx, 262, 210 + drift, 108, 148, 4, .36, true);
    face(ctx, 195, 189 + drift, 119, 163, 3, -.045 + drift * .004, true);
    box(ctx, 22, 301, 346, 370, 20, linear(ctx, 0, 301, 0, 671, [[0, '#10251e15'], [.4, '#10251e90'], [1, '#10251e35']]));
    this.rule(ctx, 195, 691, 52);
  }

  rule(ctx, x, y, span) {
    ctx.strokeStyle = '#e9bd766b';
    ctx.beginPath();
    ctx.moveTo(x - span, y);
    ctx.lineTo(x - 10, y);
    ctx.moveTo(x + 10, y);
    ctx.lineTo(x + span, y);
    ctx.stroke();
    suit(ctx, 'diamond', x, y, .38, gold);
  }

  drawBoard(ctx, game, now, input) {
    const age = this.impact ? now - this.impact.time : 1;
    const shake = !this.reduced && this.impact?.combo > 1 && age < .22
      ? Math.sin(age * 86) * (1 - age / .22) * Math.min(5, this.impact.combo * 1.8) : 0;
    ctx.save();
    ctx.translate(shake, 0);
    const tableFill = linear(ctx, 20, TY - 12, 370, TY + boardWidth, [[0, '#315447'], [.6, '#172e25'], [1, '#0b1e18']]);
    ctx.shadowColor = '#040d0aa0';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 7;
    box(ctx, TX - 12, TY - 12, boardWidth + 24, boardWidth + 24, 22, tableFill);
    ctx.shadowColor = 'transparent';
    frame(ctx, TX - 12, TY - 12, boardWidth + 24, boardWidth + 24);
    ctx.lineWidth = 1;

    game.board.forEach((rank, index) => {
      const [x, y] = center(index);
      const selected = input.hover === index || input.cursor === index;
      const legal = game.canPlace(index);
      const hint = game.level === 0 && game.turn === 0 && index === FIRST_DEAL_HINT;
      const rejected = this.rejected?.index === index && now - this.rejected.time < .85;
      const outline = rejected || (selected && !legal) ? '#e78d79' : selected || hint ? '#ffe1a0' : '#d8ae7730';
      const fill = rank < 0 ? '#0b1814' : hint ? '#3b4a31' : '#0d241d';
      box(ctx, x - slot / 2, y - slot / 2, slot, slot, 9, fill, outline);
      if (rank === -1) {
        suit(ctx, 'diamond', x, y, 1.6, '#d8ae7727');
        return;
      }
      if (!rank) {
        suit(ctx, 'diamond', x, y, hint ? 1 : .55, hint || (selected && legal) ? gold : '#d8ae773d');
        return;
      }
      const pulse = this.impact?.index === index && age < .3 && !this.reduced ? Math.sin(age / .3 * Math.PI) : 0;
      face(ctx, x, y, 52 + 8 * pulse, 68 + 8 * pulse, rank, 0);
      if (this.impact?.index === index && age < .45 && this.impact.combo) {
        ctx.globalAlpha = (1 - age / .45) * .8;
        box(ctx, x - 34, y - 34, 68, 68, 9, null, gold);
        ctx.globalAlpha = 1;
      }
    });
    ctx.restore();
  }

  drawHand(ctx, game, now, input) {
    const x = HAND.x;
    const y = HAND.y;
    box(ctx, 26, 612, 338, 124, 14, '#11271fee', '#d6a96844');
    print(ctx, 'IN HAND', x, 624, '700 9px ' + sans, gold);
    const cardY = y + HAND.height / 2;
    if (game.card) {
      cardBack(ctx, x + 5, cardY + 2, 64, 85, .11);
      ctx.globalAlpha = input.drag ? .38 : 1;
      face(ctx, x, cardY, HAND.width, HAND.height, game.card, -.07);
      ctx.globalAlpha = 1;
    }
    const nextX = 154;
    print(ctx, 'NEXT', nextX, 624, '700 9px ' + sans, muted);
    if (game.nextCard) face(ctx, nextX, cardY + 5, 48, 64, game.nextCard);
    else suit(ctx, 'diamond', nextX, cardY + 5, .6, '#d8ae7744');
    ctx.strokeStyle = '#d8ae7730';
    ctx.beginPath();
    ctx.moveTo(193, 635);
    ctx.lineTo(193, 716);
    ctx.stroke();
    print(ctx, 'Make a ' + game.stage.target, 211, 654, '23px ' + serif, cream, 'left');
    print(ctx, 'Matching neighbors', 211, 681, '12px ' + sans, muted, 'left');
    print(ctx, 'merge into a chain.', 211, 700, '12px ' + sans, muted, 'left');
    const rejected = this.rejected && now - this.rejected.time < 1.6;
    const hint = game.level === 0 && game.turn === 0;
    const prompt = rejected ? 'Choose an open space or a matching card'
      : hint ? 'Tap the highlighted space to start a chain' : 'Tap a space or drag from your hand';
    print(ctx, prompt, 195, 763, '12px ' + sans, rejected ? '#f2ae99' : hint ? gold : muted);
    if (input.drag && game.card) {
      ctx.globalAlpha = .92;
      face(ctx, input.drag.x, input.drag.y - 16, 57, 76, game.card, -.08);
      ctx.globalAlpha = 1;
    }
  }

  effects(ctx, now) {
    this.particles = this.particles.filter(particle => now - particle.time < particle.life + particle.delay);
    for (const p of this.particles) {
      const time = now - p.time - p.delay;
      if (time < 0) continue;
      const flight = Math.min(1, time / .13);
      const x = p.fromX + (p.x - p.fromX) * flight + Math.cos(p.angle) * time * p.speed;
      const y = p.fromY + (p.y - p.fromY) * flight + Math.sin(p.angle) * time * p.speed + 65 * time * time;
      ctx.globalAlpha = 1 - time / p.life;
      suit(ctx, 'diamond', x, y, .3, cream);
    }
    ctx.globalAlpha = 1;
    if (!this.popup) return;
    const age = now - this.popup.time;
    if (age > .95) return;
    const { x, y, points, combo } = this.popup;
    const offset = this.reduced ? 28 : 28 + age * 55;
    ctx.globalAlpha = Math.min(1, (1 - age / .95) * 2);
    ctx.shadowColor = '#0b1a14';
    ctx.shadowBlur = 7;
    const label = combo > 1 ? '×' + combo + ' COMBO  +' + points : '+' + points;
    print(ctx, label, Math.max(87, Math.min(W - 87, x)), y - offset, 'bold 18px ' + serif, cream);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  draw(game, now, input, showResult) {
    const ctx = this.ctx;
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.backgroundLayer(ctx);
    ctx.translate(this.left, this.top);
    ctx.scale(this.scale, this.scale);
    frame(ctx, 11, 11, W - 22, H - 22);
    if (game.phase === 'title') {
      this.title(ctx, this.reduced ? 0 : now);
      return;
    }
    print(ctx, 'THE TABLE', 30, 236, '700 10px ' + sans, gold, 'left');
    this.drawBoard(ctx, game, now, input);
    this.drawHand(ctx, game, now, input);
    this.effects(ctx, now);
    if (showResult) {
      ctx.fillStyle = '#06130ec0';
      ctx.fillRect(-this.left / this.scale, -this.top / this.scale, this.width / this.scale, this.height / this.scale);
    }
  }
}
