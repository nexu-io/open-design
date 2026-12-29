import { MONSTERS, MODES } from './config.js';

const TAU = Math.PI * 2;
const mix = (from, to, share) => from + (to - from) * share;

function ellipse(ctx, x, y, rx, ry, color, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function rounded(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function gradient(ctx, y, end, colors) {
  const fill = ctx.createLinearGradient(0, y, 0, end);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function sparkle(ctx, x, y, size, color) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = Math.PI / 4 * i;
    const radius = i % 2 ? size * .27 : size;
    ctx.lineTo(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
  }
  ctx.fillStyle = color;
  ctx.fill();
}

function monsterSprite(monster, kind) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 256;
  const ctx = sprite.getContext('2d');
  ctx.scale(2.56, 2.56);
  const fill = gradient(ctx, 12, 91, [monster.light, monster.base, monster.base, monster.shade]);
  const rim = gradient(ctx, 12, 93, ['#ffffffae', monster.shade]);
  ellipse(ctx, 50, 89, 36, 7, '#0b122a82');
  ctx.fillStyle = monster.shade;
  for (const x of [32, 68]) ellipse(ctx, x, 83, 13, 9, monster.shade, (x - 50) / 45);
  ctx.beginPath();
  ctx.moveTo(12, 58);
  ctx.bezierCurveTo(10, 41, 13, 29, 25, 23);
  if (kind === 0 || kind === 4) {
    ctx.quadraticCurveTo(22, 1, 33, 9);
    ctx.quadraticCurveTo(42, 15, 43, 19);
    ctx.quadraticCurveTo(51, 17, 57, 19);
    ctx.quadraticCurveTo(77, 0, 76, 13);
    ctx.lineTo(74, 24);
  } else if (kind === 1) {
    ctx.quadraticCurveTo(29, 13, 45, 20);
    ctx.quadraticCurveTo(43, 3, 59, 9);
    ctx.quadraticCurveTo(72, 5, 65, 21);
    ctx.lineTo(75, 25);
  } else if (kind === 2) {
    ctx.bezierCurveTo(31, 4, 40, 19, 47, 17);
    ctx.bezierCurveTo(61, 3, 68, 15, 76, 26);
  } else if (kind === 3) {
    ctx.quadraticCurveTo(34, 18, 41, 20);
    ctx.quadraticCurveTo(53, 17, 57, 6);
    ctx.quadraticCurveTo(67, 7, 66, 20);
    ctx.lineTo(77, 25);
  } else {
    ctx.quadraticCurveTo(30, 4, 42, 20);
    ctx.quadraticCurveTo(50, 1, 62, 20);
    ctx.quadraticCurveTo(79, 9, 78, 29);
  }
  ctx.bezierCurveTo(89, 33, 92, 43, 88, 64);
  ctx.bezierCurveTo(89, 83, 73, 89, 50, 89);
  ctx.bezierCurveTo(26, 89, 10, 81, 12, 58);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = rim;
  ctx.stroke();
  ctx.save();
  ctx.clip();
  ellipse(ctx, 39, 29, 15, 5, '#ffffff62', -.29);
  ellipse(ctx, 24, 36, 4, 2, '#ffffffb3', -.5);
  ellipse(ctx, 77, 71, 16, 5, '#fff5d320', -.6);
  ctx.restore();

  const eyes = kind === 4 ? [[50, 50, 12]] : [[37, 48, kind === 2 ? 8 : 7], [63, 48, kind === 0 ? 8 : 7]];
  for (const [x, y, width] of eyes) {
    ellipse(ctx, x, y, width + 2, width + 4, '#fff6e9');
    ellipse(ctx, x + 1, y + 1, width * .72, width * .95, monster.ink);
    ellipse(ctx, x - 1, y - 2, 2.4, 2.7, '#fff');
  }
  ellipse(ctx, 27, 62, 6.5, 3.5, kind === 0 ? '#ffe4ab9e' : '#ff879f91', -.12);
  ellipse(ctx, 73, 62, 6.5, 3.5, kind === 0 ? '#ffe4ab9e' : '#ff879f91', .12);
  ctx.beginPath();
  ctx.moveTo(42, 63);
  ctx.quadraticCurveTo(50, 68, 58, 63);
  ctx.quadraticCurveTo(55, 79, 49, 76);
  ctx.quadraticCurveTo(44, 75, 42, 63);
  ctx.fillStyle = monster.ink;
  ctx.fill();
  ellipse(ctx, 51, 73, 3.5, 2, '#ff9a9b');
  return sprite;
}

export class ArcadeRenderer {
  constructor(canvas, boardSlot, mascots, reduced) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.boardSlot = boardSlot;
    this.mascots = mascots;
    this.reduced = reduced;
    this.sprites = MONSTERS.map(monsterSprite);
    this.background = document.createElement('canvas');
    this.image = new Image();
    this.image.addEventListener('load', () => { this.backdropDirty = true; });
    this.image.src = './assets/bg.jpg';
    this.effects = [];
    this.positions = new Map();
    this.shake = 0;
    this.clock = 0;
    this.dust = Array.from({ length: 34 }, (_, i) => ({
      x: (i * .61803398875) % 1,
      y: (i * .347 + .08) % 1,
      size: 1.2 + (i % 6) * .61,
      speed: .012 + (i % 4) * .005,
    }));
  }

  reset() {
    this.effects.length = 0;
    this.positions.clear();
    this.shake = 0;
  }

  resize(game) {
    const box = this.canvas.getBoundingClientRect();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (box.width !== this.width || box.height !== this.height || ratio !== this.ratio) {
      this.width = box.width;
      this.height = box.height;
      this.ratio = ratio;
      this.canvas.width = Math.round(box.width * ratio);
      this.canvas.height = Math.round(box.height * ratio);
      this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      this.backdropDirty = true;
    }

    if (game.phase === 'ready') {
      const region = this.mascots.getBoundingClientRect();
      this.hero = { y: region.top - box.top + region.height * .54, height: region.height };
      return;
    }
    const region = this.boardSlot.getBoundingClientRect();
    const rows = game.board.length;
    const cols = game.board[0].length;
    const rim = game.stage.mode === 'link' ? .72 : .36;
    const size = Math.max(1, Math.min((region.width - 8) / (cols + rim * 2), (region.height - 14) / (rows + rim * 2), 63));
    this.layout = {
      x: region.left - box.left + (region.width - cols * size) / 2,
      y: region.top - box.top + (region.height - rows * size) / 2,
      size, rows, cols, rim,
    };
  }

  buildBackdrop() {
    const { width: w, height: h } = this;
    const canvas = this.background;
    canvas.width = this.canvas.width;
    canvas.height = this.canvas.height;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, h, ['#181d3b', '#264e70', '#162544', '#101a32']);
    ctx.fillRect(0, 0, w, h);
    if (this.image.naturalWidth) {
      const scale = Math.max(w / this.image.naturalWidth, h / this.image.naturalHeight);
      const iw = this.image.naturalWidth * scale;
      const ih = this.image.naturalHeight * scale;
      ctx.globalAlpha = .21;
      ctx.drawImage(this.image, (w - iw) / 2, (h - ih) / 2, iw, ih);
      ctx.globalAlpha = 1;
    }
    const bloom = ctx.createRadialGradient(w * .54, h * .4, 5, w * .54, h * .42, Math.max(w * .65, h * .41));
    bloom.addColorStop(0, '#63cde06e');
    bloom.addColorStop(.6, '#5d78b62a');
    bloom.addColorStop(1, '#08132900');
    ctx.fillStyle = bloom;
    ctx.fillRect(0, 0, w, h);
    const vignette = ctx.createLinearGradient(0, 0, 0, h);
    vignette.addColorStop(0, '#130f3260');
    vignette.addColorStop(.43, '#14183800');
    vignette.addColorStop(1, '#0c132ae1');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#dcf4ff14';
    for (let y = 6; y < h; y += 12) {
      for (let x = 6; x < w; x += 12) ctx.fillRect(x, y, 1, 1);
    }
    this.backdropDirty = false;
  }

  drawHero() {
    const { ctx, width: w, clock } = this;
    const { y, height } = this.hero;
    const unit = Math.min(w * .33, height * .63, 146);
    if (unit < 12) return;
    const halo = ctx.createRadialGradient(w / 2, y, 2, w / 2, y, w * .43);
    halo.addColorStop(0, '#84fff879');
    halo.addColorStop(.52, '#71d0f14a');
    halo.addColorStop(1, '#74edfa00');
    ctx.fillStyle = halo;
    ctx.fillRect(0, y - w * .43, w, w * .86);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(w * .5, y + unit * .38, w * (.34 + i * .04), unit * (.25 + i * .07), -.08, 0, TAU);
      ctx.strokeStyle = ['#a9fcff5c', '#87f3fb2f', '#b8f6ff20'][i];
      ctx.lineWidth = i ? 1 : 2;
      ctx.stroke();
    }
    const crew = [[4, .29, -.09, .89, -.24], [1, .73, -.14, .87, .22], [0, .51, .01, 1.22, .03]];
    for (const [color, x, offset, scale, angle] of crew) {
      ctx.save();
      const bob = Math.sin(clock * 2.25 + color) * unit * .042;
      ctx.translate(w * x, y + unit * offset + bob);
      ctx.rotate(angle + Math.sin(clock * 1.6 + color) * .04);
      const size = unit * scale;
      ctx.shadowColor = MONSTERS[color].base;
      ctx.shadowBlur = 19;
      ctx.drawImage(this.sprites[color], -size / 2, -size / 2, size, size);
      ctx.restore();
    }
    for (const [x, offset, size, color] of [[.15, -.45, 10, '#aefdff'], [.80, -.53, 11, '#e5ffaa'], [.15, .34, 5, '#e2c9ff'], [.88, .24, 7, '#fde6ab'], [.38, -.63, 5, '#fbd5f5']]) {
      sparkle(ctx, w * x, y + unit * offset, size * (.84 + Math.sin(clock * 2 + x * 8) * .16), color);
    }
  }

  at(x, y) {
    const { x: left, y: top, size } = this.layout;
    return { x: left + (x + .5) * size, y: top + (y + .5) * size };
  }

  cellAt(clientX, clientY) {
    if (!this.layout) return null;
    const box = this.canvas.getBoundingClientRect();
    const { x, y, size, rows, cols } = this.layout;
    const col = Math.floor((clientX - box.left - x) / size);
    const row = Math.floor((clientY - box.top - y) / size);
    return col >= 0 && col < cols && row >= 0 && row < rows ? { x: col, y: row } : null;
  }

  drawBoard(game, dt, cursor) {
    const { ctx, layout } = this;
    const { x, y, size, rows, cols, rim } = layout;
    const edge = size * rim;
    rounded(ctx, x - edge, y - edge, cols * size + edge * 2, rows * size + edge * 2, 21);
    ctx.fillStyle = gradient(ctx, y - edge, y + rows * size + edge, ['#233c5a', '#12243c', '#0d1930']);
    ctx.shadowColor = '#090f25bb';
    ctx.shadowBlur = 23;
    ctx.shadowOffsetY = 9;
    ctx.fill();
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    ctx.strokeStyle = '#bcf4ff51';
    ctx.lineWidth = 1;
    ctx.stroke();

    const positions = new Map();
    const inset = Math.max(2, size * .06);
    const blend = this.reduced ? 1 : 1 - Math.exp(-dt * 19);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const left = x + col * size + inset / 2;
        const top = y + row * size + inset / 2;
        rounded(ctx, left, top, size - inset, size - inset, size * .19);
        ctx.fillStyle = (row + col) % 2 ? '#0c1d36' : '#142841';
        ctx.fill();
        ctx.strokeStyle = '#84c3e118';
        ctx.stroke();
        const tile = game.board[row][col];
        if (tile) {
          const old = this.positions.get(tile.id) ?? { x: col, y: row };
          positions.set(tile.id, { x: mix(old.x, col, blend), y: mix(old.y, row, blend), tile });
        }
      }
    }
    this.positions = positions;
    ctx.save();
    rounded(ctx, x, y, cols * size, rows * size, 12);
    ctx.clip();
    for (const { x: tx, y: ty, tile } of positions.values()) {
      const point = this.at(tx, ty);
      const width = size * 1.10;
      ctx.drawImage(this.sprites[tile.color], point.x - width / 2, point.y - width / 2, width, width);
    }
    ctx.restore();
    if (game.selection) this.mark(game.selection, MODES[game.stage.mode].accent);
    if (cursor) this.mark(cursor, '#f1fbff', true);
  }

  mark(cell, color, dashed = false, inset = .07) {
    const { x, y } = this.at(cell.x, cell.y);
    const size = this.layout.size;
    const radius = size * (.5 - inset);
    const ctx = this.ctx;
    ctx.save();
    rounded(ctx, x - radius, y - radius, radius * 2, radius * 2, size * .16);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    if (dashed) ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.restore();
  }

  add(effect, duration) {
    this.effects.push({ ...effect, age: 0, duration });
  }

  showHint(cells) {
    if (!cells) return;
    this.effects = this.effects.filter(effect => effect.type !== 'hint');
    this.add({ type: 'hint', cells }, 1.5);
  }

  consume(event) {
    if (event.type === 'refill' && !this.reduced) {
      for (const { id, x, y } of event.fresh) this.positions.set(id, { x, y });
    }
    if (event.type === 'reject') this.add(event, .26);
    if (event.type !== 'clear') return;
    this.effects = this.effects.filter(effect => effect.type !== 'hint');
    const { tiles, combo, path, points } = event;
    if (path) this.add({ type: 'path', path }, .43);
    if (!this.reduced && (tiles.length > 3 || combo > 1)) this.shake = Math.min(6, 1.5 + tiles.length * .4);
    const origin = tiles.reduce((p, tile) => ({ x: p.x + tile.x / tiles.length, y: p.y + tile.y / tiles.length }), { x: 0, y: 0 });
    this.add({ type: 'points', origin, points, combo }, .88);
    for (const tile of tiles) {
      this.add({ type: 'flash', tile }, .3);
      if (this.reduced) continue;
      const color = MONSTERS[tile.color];
      for (let i = 0; i < 7; i++) {
        const angle = i * TAU / 7 + Math.random() * .5;
        const speed = 1 + Math.random() * 2.5;
        this.add({ type: 'spark', tile, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed, color: i % 2 ? color.light : color.base, index: i }, .36 + Math.random() * .26);
      }
    }
    if (this.effects.length > 480) this.effects.splice(0, this.effects.length - 480);
  }

  drawEffects(dt) {
    const { ctx, effects, layout } = this;
    for (const effect of effects) {
      effect.age += dt;
      const t = effect.age / effect.duration;
      if (t >= 1) continue;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (1 - t) * 1.5);
      if (effect.type === 'hint') {
        ctx.globalAlpha = .55 + Math.sin(effect.age * 12) * .4;
        for (const cell of effect.cells) this.mark(cell, '#e7fc83', true);
      } else if (effect.type === 'reject') {
        this.mark(effect.cell, '#ffa9b1');
      } else if (effect.type === 'path') {
        ctx.beginPath();
        for (const cell of effect.path) {
          const p = this.at(cell.x, cell.y);
          ctx.lineTo(p.x, p.y);
        }
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.shadowColor = '#86f7ff';
        ctx.shadowBlur = 12;
        ctx.strokeStyle = '#94f7ff';
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (effect.type === 'points') {
        const p = this.at(effect.origin.x, effect.origin.y);
        const y = p.y - (this.reduced ? 13 : 12 + t * 38);
        ctx.font = '900 21px system-ui';
        ctx.textAlign = 'center';
        ctx.lineWidth = 4;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#172341';
        ctx.fillStyle = '#fff4cb';
        const label = '+' + effect.points.toLocaleString();
        ctx.strokeText(label, p.x, y);
        ctx.fillText(label, p.x, y);
        if (effect.combo > 1) {
          ctx.font = '900 11px system-ui';
          ctx.fillStyle = '#e7fc83';
          ctx.strokeText('×' + effect.combo + ' COMBO', p.x, y + 15);
          ctx.fillText('×' + effect.combo + ' COMBO', p.x, y + 15);
        }
      } else {
        const p = this.at(effect.tile.x, effect.tile.y);
        if (effect.type === 'flash') {
          ctx.beginPath();
          ctx.arc(p.x, p.y, layout.size * (.17 + t * .48), 0, TAU);
          ctx.strokeStyle = MONSTERS[effect.tile.color].light;
          ctx.lineWidth = 3 * (1 - t) + 1;
          ctx.stroke();
        } else {
          const age = effect.age;
          const x = p.x + effect.dx * age * layout.size;
          const y = p.y + (effect.dy * age + 3.9 * age * age) * layout.size;
          if (effect.index % 3 === 0) sparkle(ctx, x, y, 5 * (1 - t) + 1, effect.color);
          else ellipse(ctx, x, y, 1.5 + 2 * (1 - t), 1.5 + 2 * (1 - t), effect.color);
        }
      }
      ctx.restore();
    }
    this.effects = effects.filter(effect => effect.age < effect.duration);
  }

  draw(game, dt, cursor) {
    if (this.backdropDirty) this.buildBackdrop();
    if (!this.reduced) this.clock += dt;
    const { ctx, width, height, clock } = this;
    ctx.drawImage(this.background, 0, 0, width, height);
    this.dust.forEach((particle, i) => {
      const x = (particle.x + Math.sin(clock * .35 + i) * .035) * width;
      const y = ((particle.y + 1 - (clock * particle.speed) % 1) % 1) * height;
      const alpha = .24 + .15 * Math.sin(clock + i);
      if (i % 7 === 0) sparkle(ctx, x, y, particle.size * 1.9, 'rgba(223,251,255,' + alpha + ')');
      else ellipse(ctx, x, y, particle.size, particle.size, 'rgba(161,227,248,' + alpha + ')');
    });
    if (game.phase === 'ready') {
      this.drawHero();
      return;
    }
    ctx.save();
    if (this.shake > .1) {
      ctx.translate(Math.sin(clock * 115) * this.shake, Math.cos(clock * 93) * this.shake * .56);
      this.shake *= Math.exp(-dt * 13);
    }
    this.drawBoard(game, dt, cursor);
    this.drawEffects(dt);
    ctx.restore();
  }
}
