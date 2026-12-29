import { COLS, ROWS, CREATURES, TIMING } from './config.js';
import { column, row } from './game.js';

const TAU = Math.PI * 2;
const ease = amount => 1 - (1 - amount) ** 2;
const mix = (first, second, amount) => first + (second - first) * amount;

function gradient(ctx, top, bottom, colors) {
  const fill = ctx.createLinearGradient(0, top, 0, bottom);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function oval(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function shape(ctx, fill, draw, outline) {
  ctx.beginPath();
  draw(ctx);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline) {
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = outline;
    ctx.stroke();
  }
}

function eyes(ctx, positions, size = 6) {
  for (const [x, y] of positions) {
    oval(ctx, x, y + 1, size + 1, size + 2, '#24345278');
    oval(ctx, x, y, size, size + 1, '#fffaf0');
    oval(ctx, x + 1.3, y + .9, size * .61, size * .77, '#13263e');
    oval(ctx, x + 2.1, y - size * .24, size * .24, size * .26, 'white');
  }
}

function smile(ctx, x, y, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(x, y, 4, .22, Math.PI - .22);
  ctx.stroke();
}

function fish(ctx, kind, colors, paint) {
  const blue = kind === 1;
  const body = path => path.ellipse(51, 48, 30, blue ? 23 : 21, -.12, 0, TAU);
  shape(ctx, blue ? '#ffcc58' : paint, path => {
    path.moveTo(34, 48);
    path.quadraticCurveTo(12, 24, 10, 34);
    path.quadraticCurveTo(15, 48, 9, 61);
    path.quadraticCurveTo(10, 72, 34, 52);
  }, colors.ink);
  shape(ctx, paint, path => {
    path.moveTo(33, 34); path.quadraticCurveTo(37, 16, 54, 18);
    path.quadraticCurveTo(53, 28, 67, 30);
  }, colors.ink);
  shape(ctx, paint, body, colors.ink);
  ctx.save();
  ctx.beginPath(); body(ctx); ctx.clip();
  ctx.strokeStyle = blue ? '#253cb5' : '#953b46';
  ctx.lineWidth = blue ? 13 : 11;
  ctx.beginPath();
  ctx.moveTo(23, 25);
  ctx.quadraticCurveTo(47, 37, 34, 72);
  if (!blue) { ctx.moveTo(47, 24); ctx.quadraticCurveTo(61, 43, 55, 71); }
  ctx.stroke();
  ctx.strokeStyle = blue ? '#639dff' : '#fff0d6';
  ctx.lineWidth = blue ? 4 : 7;
  ctx.stroke();
  ctx.restore();
  oval(ctx, 42, 33, 13, 3, '#fff7e4aa', -.3);
  shape(ctx, paint, path => {
    path.moveTo(51, 51); path.quadraticCurveTo(34, 51, 39, 61);
    path.quadraticCurveTo(49, 64, 54, 54);
  }, colors.ink);
  eyes(ctx, [[65, 44]], 7);
  oval(ctx, 71, 56, 4, 2, '#ff8a9aac');
  smile(ctx, 75, 51, colors.ink);
}

function star(ctx, colors, paint) {
  const points = Array.from({ length: 10 }, (_, index) => {
    const angle = index * TAU / 10 - Math.PI / 2;
    const reach = index % 2 ? 18 : 34;
    return [48 + Math.cos(angle) * reach, 49 + Math.sin(angle) * reach];
  });
  shape(ctx, paint, path => {
    points.forEach(([x, y], index) => {
      const previous = points[(index + 9) % 10];
      const next = points[(index + 1) % 10];
      const start = [mix(x, previous[0], .24), mix(y, previous[1], .24)];
      const end = [mix(x, next[0], .24), mix(y, next[1], .24)];
      if (index === 0) path.moveTo(...start);
      else path.lineTo(...start);
      path.quadraticCurveTo(x, y, ...end);
    });
  }, colors.ink);
  oval(ctx, 47, 29, 3, 7, '#fff2eea9', .1);
  for (const [x, y] of [[32, 43], [66, 44], [31, 62], [64, 63]]) oval(ctx, x, y, 2, 2.5, '#fff2ddae');
  eyes(ctx, [[41, 48], [55, 48]], 5);
  smile(ctx, 48, 54, colors.ink);
}

function turtle(ctx, colors, paint) {
  for (const [x, y, angle] of [[22, 28, .7], [41, 69, .5], [24, 64, -.6], [62, 33, -.7]]) {
    oval(ctx, x, y, 13, 6, colors.ink, angle);
    oval(ctx, x, y - 1, 12, 5, paint, angle);
  }
  shape(ctx, paint, path => path.ellipse(66, 47, 19, 16, .1, 0, TAU), colors.ink);
  shape(ctx, gradient(ctx, 24, 70, ['#e8f992', '#74c05e', '#30855e']), path => path.ellipse(39, 48, 26, 23, -.12, 0, TAU), colors.ink);
  shape(ctx, '#9ade6a', path => {
    path.moveTo(35, 32); path.lineTo(49, 34); path.lineTo(55, 47);
    path.lineTo(46, 59); path.lineTo(32, 57); path.lineTo(26, 44);
  }, '#48a160');
  oval(ctx, 35, 35, 10, 3, '#fcffcfac', -.33);
  eyes(ctx, [[73, 44]], 6);
  oval(ctx, 75, 53, 3, 2, '#ff9f99aa');
  smile(ctx, 77, 52, colors.ink);
}

function jelly(ctx, colors, paint) {
  for (const [index, x] of [29, 41, 53, 65].entries()) {
    ctx.beginPath();
    ctx.moveTo(x - 2, 50);
    ctx.bezierCurveTo(x + 12, 62, x - 11, 68, x + (index % 2 ? 5 : 0), 79 - index % 2 * 4);
    ctx.strokeStyle = colors.ink; ctx.lineWidth = 7; ctx.stroke();
    ctx.strokeStyle = colors.base; ctx.lineWidth = 4.3; ctx.stroke();
  }
  shape(ctx, paint, path => {
    path.moveTo(18, 51); path.bezierCurveTo(16, 9, 79, 7, 79, 51);
    path.quadraticCurveTo(75, 63, 66, 57);
    path.quadraticCurveTo(57, 65, 48, 58);
    path.quadraticCurveTo(37, 66, 30, 57);
    path.quadraticCurveTo(21, 62, 18, 51);
  }, colors.ink);
  oval(ctx, 38, 29, 12, 4, '#fff2ffb9', -.38);
  eyes(ctx, [[40, 48], [56, 48]], 5.4);
  oval(ctx, 32, 53, 3, 2, '#ff9cb8b9');
  oval(ctx, 64, 53, 3, 2, '#ff9cb8b9');
  smile(ctx, 48, 52, colors.ink);
}

function shell(ctx, colors, paint) {
  shape(ctx, paint, path => {
    path.moveTo(42, 72); path.bezierCurveTo(19, 66, 7, 44, 18, 35);
    path.quadraticCurveTo(17, 24, 29, 23); path.quadraticCurveTo(33, 17, 42, 20);
    path.quadraticCurveTo(48, 13, 56, 20); path.quadraticCurveTo(65, 17, 70, 25);
    path.quadraticCurveTo(81, 25, 81, 36); path.bezierCurveTo(91, 46, 72, 68, 55, 72);
  }, colors.ink);
  ctx.strokeStyle = '#bd653666';
  ctx.lineWidth = 2.4;
  for (const x of [22, 33, 48, 63, 75]) {
    ctx.beginPath(); ctx.moveTo(x, x === 48 ? 24 : 31);
    ctx.quadraticCurveTo(mix(x, 48, .38), 56, mix(x, 48, .82), 68); ctx.stroke();
  }
  oval(ctx, 35, 29, 9, 3, '#fff6d1bb', -.4);
  eyes(ctx, [[40, 49], [56, 49]], 5);
  smile(ctx, 48, 54, colors.ink);
}

function sprite(kind) {
  const art = document.createElement('canvas');
  art.width = art.height = 192;
  const ctx = art.getContext('2d');
  ctx.scale(2, 2);
  ctx.lineJoin = ctx.lineCap = 'round';
  const colors = CREATURES[kind];
  const paint = gradient(ctx, 18, 74, [colors.light, colors.base, colors.dark]);
  if (kind < 2) fish(ctx, kind, colors, paint);
  else [star, turtle, jelly, shell][kind - 2](ctx, colors, paint);
  return art;
}

function pearl(ctx, x, y, radius) {
  const shine = ctx.createRadialGradient(x - radius * .29, y - radius * .34, radius * .02, x, y, radius);
  shine.addColorStop(0, '#fffdf4');
  shine.addColorStop(.35, '#ffeabd');
  shine.addColorStop(.76, '#dd9ef7');
  shine.addColorStop(1, '#748be8');
  oval(ctx, x, y, radius, radius, shine);
  oval(ctx, x - radius * .21, y - radius * .3, radius * .32, radius * .19, '#fff8ed', -.5);
}

function bubble(ctx, x, y, size, opacity) {
  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.beginPath(); ctx.arc(x, y, size, 0, TAU);
  ctx.fillStyle = '#85e9ff20'; ctx.fill();
  ctx.lineWidth = Math.max(.7, size * .09);
  ctx.strokeStyle = '#acefff'; ctx.stroke();
  oval(ctx, x - size * .32, y - size * .38, size * .27, size * .12, '#e1ffff', -.66);
  ctx.restore();
}

function sparkle(ctx, x, y, radius, color) {
  shape(ctx, color, path => {
    path.moveTo(x, y - radius); path.lineTo(x + radius * .23, y - radius * .23);
    path.lineTo(x + radius * .73, y); path.lineTo(x + radius * .23, y + radius * .23);
    path.lineTo(x, y + radius); path.lineTo(x - radius * .23, y + radius * .23);
    path.lineTo(x - radius * .73, y); path.lineTo(x - radius * .23, y - radius * .23);
  });
}

export class ReefRenderer {
  constructor(canvas, mascots, boardSpace) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.mascots = mascots.getContext('2d');
    this.boardSpace = boardSpace;
    this.sprites = CREATURES.map((_, index) => sprite(index));
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.background = new Image();
    this.background.src = new URL('../assets/bg.jpg', import.meta.url).href;
    this.ambientTime = 0;
    this.bubbles = Array.from({ length: 32 }, (_, index) => ({
      x: (index * .618033) % 1, offset: (index * .4621) % 1,
      size: 2 + (index % 7) * .8, speed: .026 + (index % 6) * .006,
    }));
    this.reset();
    this.resize();
  }

  reset() {
    this.effects = [];
    this.shake = 0;
  }

  resize() {
    const area = this.canvas.getBoundingClientRect();
    this.width = area.width;
    this.height = area.height;
    if (!area.width || !area.height) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(area.width * ratio);
    this.canvas.height = Math.round(area.height * ratio);
    this.ctx.setTransform(this.canvas.width / area.width, 0, 0, this.canvas.height / area.height, 0, 0);
    this.shade = gradient(this.ctx, 0, area.height, ['#042d3e22', '#02374a0c', '#041a2be5']);
    this.fallback = gradient(this.ctx, 0, area.height, ['#117f9f', '#096374', '#063048', '#061b34']);
    const space = this.boardSpace.getBoundingClientRect();
    const availableHeight = space.height || area.height * .58;
    this.cell = Math.max(1, Math.min((space.width || area.width - 30) / COLS, (availableHeight - 12) / ROWS, 62));
    this.left = (area.width - this.cell * COLS) / 2;
    this.top = (space.height ? space.top - area.top : area.height * .28) + (availableHeight - this.cell * ROWS) / 2;
  }

  center(index) {
    return [this.left + (column(index) + .5) * this.cell, this.top + (row(index) + .5) * this.cell];
  }

  hit(clientX, clientY) {
    const area = this.canvas.getBoundingClientRect();
    const x = Math.floor((clientX - area.left - this.left) / this.cell);
    const y = Math.floor((clientY - area.top - this.top) / this.cell);
    return x >= 0 && x < COLS && y >= 0 && y < ROWS ? y * COLS + x : null;
  }

  drawIcon(canvas, kind) {
    const ctx = canvas.getContext('2d');
    if (kind === 'pearl') pearl(ctx, canvas.width / 2, canvas.height / 2, canvas.width * .30);
    else ctx.drawImage(this.sprites[kind], 0, 0, canvas.width, canvas.height);
  }

  consume(event) {
    if (event.type !== 'clear') return;
    const { pieces, blasts, combo, points, pulse, reward, center } = event;
    this.shake = this.reduced.matches ? 0 : Math.min(8, 1.3 + combo + blasts.length * 2 + (pulse ? 3 : 0));
    for (const piece of pieces) {
      const [x, y] = this.center(piece.index);
      for (let bit = 0; bit < (this.reduced.matches ? 2 : 8); bit++) {
        const angle = bit / 8 * TAU + Math.random() * .55;
        const speed = 20 + Math.random() * 77;
        this.effects.push({
          type: 'bit', x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 18,
          life: .37 + Math.random() * .31, time: 0, size: 1.5 + Math.random() * 3.4,
          color: piece.pearl ? '#ffe9b6' : CREATURES[piece.kind].light, bubble: bit % 3 === 0,
        });
      }
      if (piece.pearl) this.effects.push({ type: 'pearl', x, y, time: 0, life: .65 });
    }
    const visibleBlasts = pulse && center !== null ? [...blasts, { index: center, boost: 'burst' }] : blasts;
    for (const blast of visibleBlasts) {
      const [x, y] = this.center(blast.index);
      this.effects.push({ type: blast.boost, x, y, time: 0, life: .44 });
    }
    const [x, y] = this.center(pieces[Math.floor(pieces.length / 2)].index);
    this.effects.push({
      type: 'score', x, y, time: 0, life: .8, label: combo > 1 ? `${combo}× COMBO  +${points}` : `+${points}`,
    });
    if (reward) {
      const [boostX, boostY] = this.center(reward.index);
      this.effects.push({ type: 'score', x: boostX, y: boostY + 26, time: 0, life: .98, label: 'BOOSTER!' });
    }
  }

  water() {
    const { ctx, width, height, background } = this;
    ctx.fillStyle = this.fallback;
    ctx.fillRect(0, 0, width, height);
    if (background.naturalWidth) {
      const fit = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = fit * background.naturalWidth;
      const h = fit * background.naturalHeight;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = this.shade;
    ctx.fillRect(0, 0, width, height);
    for (let index = 0; index < 4; index++) {
      const x = width * (.56 + .1 * index) + Math.sin(this.ambientTime * .5 + index) * width * .05;
      const beam = gradient(ctx, 0, height * .64, ['#c0ffff23', '#c0ffff00']);
      shape(ctx, beam, path => {
        path.moveTo(x, 0); path.lineTo(x + width * .045, 0);
        path.lineTo(x - width * .27, height * .64); path.lineTo(x - width * .52, height * .64);
      });
    }
    for (const fleck of this.bubbles) {
      const y = height * (1 - (fleck.offset + this.ambientTime * fleck.speed) % 1);
      const x = width * fleck.x + Math.sin(y * .026 + fleck.offset * 12) * 9;
      bubble(ctx, x, y, fleck.size, .15 + fleck.offset * .33);
    }
  }

  hero() {
    const ctx = this.mascots;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 330, 155);
    const glow = ctx.createRadialGradient(165, 79, 6, 165, 79, 120);
    glow.addColorStop(0, '#8af5d79c');
    glow.addColorStop(1, '#72cfff00');
    oval(ctx, 165, 79, 120, 74, glow);
    for (const [x, y, radius] of [[52, 83, 11], [39, 53, 5], [87, 29, 7], [270, 49, 10], [287, 74, 5], [252, 24, 4], [118, 19, 4]]) {
      bubble(ctx, x, y + Math.sin(this.ambientTime * 1.3 + x) * 4, radius, .85);
    }
    for (const [kind, x, y, size, angle, flip] of [[2, 73, 102, 91, -.31, 1], [1, 248, 83, 125, .22, -1], [0, 157, 75, 176, -.12, 1]]) {
      ctx.save();
      ctx.translate(x, y + Math.sin(this.ambientTime * 1.8 + kind * 2) * 5);
      ctx.rotate(angle); ctx.scale(flip, 1);
      ctx.shadowColor = '#073a57bb'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
      ctx.drawImage(this.sprites[kind], -size / 2, -size / 2, size, size);
      ctx.restore();
    }
    sparkle(ctx, 101, 47, 6, '#fff3b7');
    sparkle(ctx, 223, 30, 7, '#fff4c8');
    sparkle(ctx, 284, 108, 6, '#a1fff4');
  }

  tileFrame(x, y, size, fill, stroke) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(x - size / 2, y - size / 2, size, size, size * .19);
    ctx.fillStyle = fill; ctx.fill();
    if (stroke) { ctx.lineWidth = 1; ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  board(game) {
    const { ctx, cell, left, top } = this;
    const time = this.ambientTime;
    const transition = game.transition;
    const progress = transition ? Math.min(1, transition.time / transition.duration) : 0;
    ctx.save();
    ctx.translate(Math.sin(time * 104) * this.shake, Math.cos(time * 88) * this.shake * .45);
    const edge = 5;
    ctx.beginPath();
    ctx.roundRect(left - edge, top - edge, cell * COLS + edge * 2, cell * ROWS + edge * 2, 18);
    ctx.fillStyle = gradient(ctx, top, top + cell * ROWS, ['#003756de', '#051d35f5']);
    ctx.shadowColor = '#001b2c'; ctx.shadowBlur = 17; ctx.shadowOffsetY = 6;
    ctx.fill(); ctx.shadowBlur = ctx.shadowOffsetY = 0;
    ctx.lineWidth = 1.2; ctx.strokeStyle = '#b1f7ff66'; ctx.stroke();
    const surface = gradient(ctx, -.5 * cell, .5 * cell, ['#2372895e', '#08273db5']);
    const pearlSurface = gradient(ctx, -.5 * cell, .5 * cell, ['#736bd1c9', '#61419988']);
    const hinted = !transition && !game.armed && game.selected === null && game.idle >= TIMING.hint ? game.hint : null;
    const cursor = this.canvas.matches(':focus-visible') ? game.cursor : null;
    for (let index = 0; index < game.board.length; index++) {
      const [x, y] = this.center(index);
      const rock = game.mask[index] === '#';
      const hasPearl = game.pearls.has(index);
      const selected = game.selected === index;
      ctx.save(); ctx.translate(x, y);
      this.tileFrame(0, 0, cell - 3, rock ? '#041829a0' : hasPearl ? pearlSurface : surface, rock ? '#85d4e51a' : '#a4ecf735');
      if (selected || hinted?.includes(index)) {
        ctx.globalAlpha = selected ? 1 : .65 + .23 * Math.sin(time * 5);
        this.tileFrame(0, 0, cell - 4, selected ? '#fcffab4c' : '#c0ffff30', selected ? '#fff4b1' : '#affef1');
        ctx.globalAlpha = 1;
      }
      if (cursor === index && !selected) this.tileFrame(0, 0, cell - 7, '#0000', '#e5ffff');
      if (rock) {
        oval(ctx, -cell * .1, cell * .1, cell * .22, cell * .14, '#286381', -.2);
        oval(ctx, cell * .12, cell * .1, cell * .17, cell * .12, '#366580', .21);
        oval(ctx, -cell * .14, cell * .045, cell * .12, cell * .044, '#71a3b5', -.25);
      }
      if (hasPearl) pearl(ctx, -cell * .31, cell * .31, cell * .115);
      ctx.restore();
    }
    ctx.save();
    ctx.beginPath();
    game.mask.forEach((mark, index) => {
      if (mark !== '#') ctx.rect(left + column(index) * cell, top + row(index) * cell, cell, cell);
    });
    ctx.clip();
    for (const [index, tile] of game.board.entries()) {
      if (!tile) continue;
      let [x, y] = this.center(index);
      let size = cell * 1.08;
      let opacity = 1;
      if ((transition?.type === 'swap' || transition?.type === 'reject') && (index === transition.a || index === transition.b)) {
        const [endX, endY] = this.center(index === transition.a ? transition.b : transition.a);
        x = mix(x, endX, ease(progress)); y = mix(y, endY, ease(progress));
      } else if (transition?.type === 'fall') {
        y += (transition.offsets.get(index) ?? 0) * cell * (1 - progress ** 2);
      } else if (transition?.type === 'clear' && transition.cells.has(index)) {
        size *= 1 + Math.sin(progress * Math.PI) * .36;
        opacity = 1 - progress;
      } else if (transition?.type === 'shuffle') {
        opacity = progress;
      }
      ctx.save(); ctx.globalAlpha = opacity;
      if (tile.boost) {
        bubble(ctx, x, y, cell * .39, .94);
        sparkle(ctx, x + cell * .28, y - cell * .29, cell * .14, '#fff0a7');
        if (tile.boost !== 'burst') {
          const horizontal = tile.boost === 'row';
          oval(ctx, x, y, cell * (horizontal ? .42 : .08), cell * (horizontal ? .08 : .42), '#9cf8ffb7');
        }
      }
      ctx.shadowColor = '#00182caa'; ctx.shadowBlur = 3; ctx.shadowOffsetY = 2;
      ctx.drawImage(this.sprites[tile.kind], x - size / 2, y - size / 2, size, size);
      ctx.restore();
    }
    ctx.restore();
    if (game.armed) {
      ctx.beginPath(); ctx.roundRect(left - edge, top - edge, cell * COLS + edge * 2, cell * ROWS + edge * 2, 18);
      ctx.strokeStyle = '#fff3b7'; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.restore();
  }

  drawEffects(dt) {
    const { ctx, cell } = this;
    ctx.lineJoin = 'round';
    for (const effect of this.effects) {
      effect.time += dt;
      const phase = effect.time / effect.life;
      if (phase >= 1) continue;
      const { type, x, y } = effect;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (1 - phase) * 1.8);
      if (type === 'bit') {
        const travel = this.reduced.matches ? 0 : effect.time;
        const bx = x + effect.vx * travel;
        const by = y + effect.vy * travel + 54 * travel ** 2;
        if (effect.bubble) bubble(ctx, bx, by, effect.size * (1 + phase), .9);
        else sparkle(ctx, bx, by, effect.size, effect.color);
      } else if (type === 'score') {
        ctx.font = `900 ${Math.max(13, cell * .36)}px system-ui`;
        ctx.textAlign = 'center';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#10334d';
        ctx.fillStyle = '#fff0a6';
        const labelX = Math.max(76, Math.min(this.width - 76, x));
        const labelY = y - ease(phase) * 32;
        ctx.strokeText(effect.label, labelX, labelY);
        ctx.fillText(effect.label, labelX, labelY);
      } else if (type === 'pearl') {
        pearl(ctx, x, y - ease(phase) * 26, cell * (.16 + phase * .06));
      } else if (type === 'burst') {
        bubble(ctx, x, y, cell * (.16 + ease(phase) * 2.15), .83);
      } else {
        const length = cell * (1 + ease(phase) * COLS);
        ctx.globalAlpha *= .77;
        oval(ctx, x, y, type === 'row' ? length : cell * .14, type === 'row' ? cell * .14 : length, '#b7fbff');
      }
      ctx.restore();
    }
    this.effects = this.effects.filter(effect => effect.time < effect.life);
  }

  draw(game, dt) {
    if (!this.width || !this.height) return;
    if (!this.reduced.matches) this.ambientTime += dt;
    if (game.phase === 'playing') this.shake *= Math.max(0, 1 - dt * 13);
    this.water();
    if (game.phase === 'title') this.hero();
    else {
      this.board(game);
      this.drawEffects(game.phase === 'paused' ? 0 : dt);
    }
  }
}
