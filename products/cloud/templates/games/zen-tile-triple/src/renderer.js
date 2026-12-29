import { BOARD, PALETTE, SYMBOLS } from './config.js';

const TAU = Math.PI * 2;

function round(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function gradient(ctx, x, y, endX, endY, stops) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([n, color]) => fill.addColorStop(n, color));
  return fill;
}

function drawSymbol(ctx, kind, x, y, size) {
  const { id, ink } = SYMBOLS[kind];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 32, size / 32);
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = 2.15;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const path = (draw, fill = false) => {
    ctx.beginPath();
    draw();
    if (fill) ctx.fill();
    else ctx.stroke();
  };
  const line = (x, y, x2, y2) => path(() => {
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
  });

  switch (id) {
    case 'leaf':
      path(() => {
        ctx.moveTo(-8, 8);
        ctx.bezierCurveTo(-15, -2, -2, -12, 12, -11);
        ctx.bezierCurveTo(11, 1, 4, 12, -8, 8);
      });
      line(-12, 12, 7, -6);
      line(-1, 2, -2, -4);
      break;
    case 'sun':
      path(() => ctx.arc(0, 0, 6, 0, TAU));
      for (let i = 0; i < 8; i++) {
        const dx = Math.cos(i * TAU / 8);
        const dy = Math.sin(i * TAU / 8);
        line(dx * 10, dy * 10, dx * 13, dy * 13);
      }
      break;
    case 'wave':
      [-7, 0, 7].forEach(y => path(() => {
        ctx.moveTo(-12, y + 1);
        ctx.bezierCurveTo(-8, y - 6, -4, y - 6, 0, y + 1);
        ctx.bezierCurveTo(4, y + 8, 8, y + 8, 12, y + 1);
      }));
      break;
    case 'lotus':
      path(() => {
        ctx.moveTo(0, 10);
        ctx.bezierCurveTo(-10, 5, -8, -5, 0, -12);
        ctx.bezierCurveTo(8, -5, 10, 5, 0, 10);
      });
      path(() => {
        ctx.moveTo(-6, 0);
        ctx.quadraticCurveTo(-9, -4, -13, -4);
        ctx.quadraticCurveTo(-15, 10, 0, 10);
        ctx.quadraticCurveTo(15, 10, 13, -4);
        ctx.quadraticCurveTo(9, -4, 6, 0);
      });
      break;
    case 'moon':
      path(() => {
        ctx.arc(0, 0, 11, -1.25, 1.25, true);
        ctx.bezierCurveTo(-8, 5, -8, -4, 3.5, -10.4);
      });
      line(7, -5, 7, 1);
      line(4, -2, 10, -2);
      break;
    case 'stone':
      [[0, -8, 4, 3], [0, -1, 7, 3], [0, 7, 11, 3.5]].forEach(([x, y, w, h]) =>
        path(() => ctx.ellipse(x, y, w, h, 0, 0, TAU)));
      break;
    case 'wind':
      path(() => {
        ctx.moveTo(-12, -4);
        ctx.lineTo(4, -4);
        ctx.bezierCurveTo(13, -4, 11, -14, 5, -11);
        ctx.quadraticCurveTo(3, -10, 3, -8);
      });
      path(() => {
        ctx.moveTo(-9, 2);
        ctx.lineTo(9, 2);
        ctx.bezierCurveTo(16, 2, 15, 11, 10, 11);
        ctx.quadraticCurveTo(6, 11, 6, 7);
      });
      line(-12, 8, -1, 8);
      break;
    case 'spark':
      path(() => {
        ctx.moveTo(0, -12);
        ctx.quadraticCurveTo(2, -2, 12, 0);
        ctx.quadraticCurveTo(2, 2, 0, 12);
        ctx.quadraticCurveTo(-2, 2, -12, 0);
        ctx.quadraticCurveTo(-2, -2, 0, -12);
      });
      break;
  }
  ctx.restore();
}

const spriteMargin = 12;
function tileSprite(kind, blocked) {
  const sprite = document.createElement('canvas');
  const size = BOARD.tile;
  const extent = size + spriteMargin * 2 + BOARD.thickness;
  sprite.width = extent * 3;
  sprite.height = extent * 3;
  const ctx = sprite.getContext('2d');
  ctx.scale(3, 3);
  ctx.translate(spriteMargin, spriteMargin);

  ctx.shadowColor = blocked ? '#0a201d90' : '#081913bc';
  ctx.shadowBlur = blocked ? 3 : 8;
  ctx.shadowOffsetY = blocked ? 2 : 4;
  round(ctx, 0, 4, size, size + BOARD.thickness - 4, 10, gradient(ctx, 0, 0, size, size, [
    [0, blocked ? '#435850' : '#bcb98c'], [1, blocked ? '#253e37' : '#8d724a'],
  ]));
  ctx.shadowColor = 'transparent';

  const color = SYMBOLS[kind];
  round(ctx, 0, 0, size, size, 10, gradient(ctx, 0, 0, size, size, [
    [0, blocked ? '#8caa96' : '#fffef3'],
    [.56, blocked ? '#6f8c7b' : '#f9efcf'],
    [1, blocked ? '#577668' : color.light],
  ]), blocked ? '#bdd7c259' : '#fffcdd');
  round(ctx, 3, 3, size - 6, size - 6, 8, null, blocked ? '#254a413a' : '#916b3829');

  if (!blocked) {
    const shine = ctx.createRadialGradient(13, 4, 0, 13, 4, 35);
    shine.addColorStop(0, '#ffffffd6');
    shine.addColorStop(1, '#ffffff00');
    round(ctx, 3, 3, size - 6, size - 6, 8, shine);
  }
  ctx.globalAlpha = blocked ? .54 : 1;
  drawSymbol(ctx, kind, size / 2, size / 2, size * .58);
  return sprite;
}

const trayX = slot => BOARD.trayX + slot * BOARD.trayPitch;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.sprites = SYMBOLS.map((_, kind) => [tileSprite(kind, false), tileSprite(kind, true)]);
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.time = 0;
    this.reset();
    this.resize();
  }

  reset() {
    this.motions = new Map();
    this.effects = [];
    this.particles = [];
    this.popups = [];
    this.blocked = null;
    this.shake = 0;
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const ratio = Math.min(devicePixelRatio || 1, 2.5);
    this.width = width;
    this.height = height;
    this.canvas.width = Math.max(1, Math.round(width * ratio));
    this.canvas.height = Math.max(1, Math.round(height * ratio));
    this.ratio = ratio;
    this.scale = Math.min(width / BOARD.width, height / BOARD.height) || 1;
    this.left = (width - BOARD.width * this.scale) / 2;
    this.top = (height - BOARD.height * this.scale) / 2;
  }

  coordinates(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.left) / this.scale,
      y: (clientY - rect.top - this.top) / this.scale,
    };
  }

  tile(kind, x, y, size, blocked = false) {
    const factor = size / BOARD.tile;
    const extent = (BOARD.tile + spriteMargin * 2 + BOARD.thickness) * factor;
    this.ctx.drawImage(this.sprites[kind][Number(blocked)],
      x - spriteMargin * factor, y - spriteMargin * factor, extent, extent);
  }

  drawBackground() {
    const ctx = this.ctx;
    const { width, height } = this;
    const fog = gradient(ctx, 0, 0, width * .7, height, [[0, '#547e62'], [.48, PALETTE.jade], [1, PALETTE.deep]]);
    ctx.fillStyle = fog;
    ctx.fillRect(0, 0, width, height);
    const image = this.background;
    if (image.naturalWidth) {
      const cover = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * cover;
      const h = image.naturalHeight * cover;
      ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    }
    const tint = gradient(ctx, 0, 0, 0, height, [[0, '#12362d26'], [.5, '#0e342d12'], [1, '#041b18aa']]);
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, width, height);
    const vignette = ctx.createRadialGradient(width * .5, height * .41, width * .15, width * .5, height * .41, height * .62);
    vignette.addColorStop(0, '#082b1d00');
    vignette.addColorStop(1, '#051a15a8');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  ambient() {
    const ctx = this.ctx;
    ctx.fillStyle = PALETTE.gold;
    const time = this.reduced ? 0 : this.time;
    for (let i = 0; i < 19; i++) {
      const x = 18 + (i * 83.3) % 365 + 12 * Math.sin(i * 2 + time * .38);
      const y = 42 + ((i * 117.5 - time * (5 + i % 5)) % 683 + 683) % 683;
      ctx.globalAlpha = .15 + .12 * Math.sin(i + time);
      ctx.beginPath();
      ctx.arc(x, y, 1 + i % 3 * .42, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  title() {
    const ctx = this.ctx;
    const time = this.reduced ? 0 : this.time;
    const x = BOARD.width / 2;
    const y = this.height / this.scale < 800 ? 193 : 222;
    ctx.save();
    ctx.translate(x, y);
    const halo = ctx.createRadialGradient(0, 0, 16, 0, 0, 153);
    halo.addColorStop(0, '#e4f8ad70');
    halo.addColorStop(.53, '#beeeb136');
    halo.addColorStop(1, '#c0ebb000');
    ctx.fillStyle = halo;
    ctx.fillRect(-153, -153, 306, 306);

    ctx.lineWidth = .8;
    [97, 108].forEach((radius, i) => {
      ctx.strokeStyle = i ? '#e2f6c853' : '#f9e2ab9c';
      ctx.setLineDash(i ? [1, 6] : []);
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, TAU);
      ctx.stroke();
    });
    ctx.setLineDash([]);
    for (let i = 0; i < 4; i++) {
      const angle = time * .21 + i * TAU / 4 + .4;
      const r = i % 2 ? 97 : 108;
      ctx.save();
      ctx.translate(Math.cos(angle) * r, Math.sin(angle) * r);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = PALETTE.gold;
      ctx.fillRect(-2.5, -2.5, 5, 5);
      ctx.restore();
    }
    [[1, -54, -7, -.37, 68], [2, 56, -4, .32, 68], [0, 0, -4, -.045, 93]].forEach(([kind, x, y, angle, size], i) => {
      ctx.save();
      ctx.translate(x, y + Math.sin(time * 1.7 + i * 1.2) * 5);
      ctx.rotate(angle);
      this.tile(kind, -size / 2, -size / 2, size);
      ctx.restore();
    });
    ctx.restore();
  }

  label(text, x, y, color = PALETTE.ivory, align = 'left') {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
  }

  board(game, focusedId, hoveredId) {
    const ctx = this.ctx;
    const open = game.tiles.filter(tile => game.isOpen(tile)).length;

    round(ctx, 27, 156, 346, 386, 23, '#12392b45', '#e1efbd62');
    round(ctx, 40, 168, 320, 362, 16, null, '#e1efbd24');
    ctx.fillStyle = '#16362ddd';
    ctx.beginPath();
    ctx.roundRect(38, 141, 114, 22, 6);
    ctx.roundRect(257, 141, 105, 22, 6);
    ctx.fill();
    this.label(game.remaining + ' TILES LEFT', 48, 156);
    this.label(open + ' EXPOSED', 351, 156, PALETTE.mint, 'right');

    game.tiles.forEach(tile => {
      if (tile.taken) return;
      const open = game.isOpen(tile);
      const blocked = this.blocked?.id === tile.id ? Math.max(0, 1 - (this.time - this.blocked.start) * 4) : 0;
      const offset = blocked && !this.reduced ? Math.sin(blocked * 26) * blocked * 3 : 0;
      const highlighted = open && (focusedId === tile.id || hoveredId === tile.id);
      this.tile(tile.kind, tile.x + offset, tile.y - (highlighted ? 3 : 0), BOARD.tile, !open);
      if (highlighted || blocked) {
        ctx.lineWidth = 2;
        round(ctx, tile.x + offset + 1, tile.y + (highlighted ? -2 : 1), BOARD.tile - 2, BOARD.tile - 2,
          9, null, highlighted ? '#ffef9c' : '#ffd794');
        ctx.lineWidth = 1;
      }
    });
  }

  tray(game) {
    const ctx = this.ctx;
    const { trayY, trayTile, slots } = BOARD;
    this.label('MATCH TRAY', 27, trayY - 19);
    this.label(game.tray.length + ' / ' + slots + ' SLOTS', 373, trayY - 19,
      game.tray.length >= 5 ? PALETTE.gold : PALETTE.mint, 'right');
    round(ctx, 19, trayY - 8, 362, 64, 16, gradient(ctx, 0, trayY, 0, trayY + 60,
      [[0, '#173f33f8'], [1, '#0b2520f8']]), '#e0eeb261');

    for (let slot = 0; slot < slots; slot++) {
      const x = trayX(slot);
      const filled = slot < game.tray.length;
      round(ctx, x, trayY, trayTile, trayTile + 4, 8, '#071e19', filled ? '#f6d48f88' : '#bfdabd35');
      if (!filled) {
        ctx.save();
        ctx.translate(x + trayTile / 2, trayY + trayTile / 2);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#b3deaf33';
        ctx.fillRect(-2, -2, 4, 4);
        ctx.restore();
      }
    }

    game.tray.forEach((tile, slot) => {
      if (!this.motions.has(tile.id)) this.tile(tile.kind, trayX(slot), trayY, trayTile);
    });
    for (const motion of this.motions.values()) {
      const { x, y, size } = this.motionPosition(motion);
      const vanish = motion.dissolve ? Math.max(0, (this.time - motion.end) / .18) : 0;
      ctx.globalAlpha = 1 - Math.min(vanish, 1);
      this.tile(motion.kind, x, y - vanish * 8, size + vanish * 6);
      ctx.globalAlpha = 1;
    }
  }

  motionPosition(motion) {
    const t = Math.min(1, (this.time - motion.start) / (motion.end - motion.start));
    const eased = 1 - (1 - t) ** 3;
    return {
      x: motion.from.x + (motion.x - motion.from.x) * eased,
      y: motion.from.y + (motion.y - motion.from.y) * eased - motion.arc * Math.sin(Math.PI * t),
      size: motion.from.size + (BOARD.trayTile - motion.from.size) * eased,
    };
  }

  feedback(event, game) {
    if (event.type === 'blocked') {
      this.blocked = { id: event.tile.id, start: this.time };
      return;
    }
    const actual = new Map(game.tray.map((tile, index) => [tile.id, index]));
    event.placed.forEach((tile, index) => {
      const picking = tile.id === event.tile.id;
      const priorSlot = event.previous.indexOf(tile);
      const motion = this.motions.get(tile.id);
      const dissolve = !actual.has(tile.id);
      const target = dissolve ? index : actual.get(tile.id);
      if (!picking && !motion && priorSlot === target && !dissolve) return;
      const from = motion ? this.motionPosition(motion) : picking ?
        { x: tile.x, y: tile.y, size: BOARD.tile } :
        { x: trayX(priorSlot), y: BOARD.trayY, size: BOARD.trayTile };
      this.motions.set(tile.id, {
        kind: tile.kind, from, x: trayX(target), y: BOARD.trayY, dissolve,
        start: this.time, end: this.time + (this.reduced ? .055 : .20),
        arc: picking && !this.reduced ? 34 : 0,
      });
    });
    if (event.type === 'match') {
      this.effects.push({
        at: this.time + (this.reduced ? .055 : .20),
        x: trayX(event.slot - 1) + BOARD.trayTile / 2,
        y: BOARD.trayY + BOARD.trayTile / 2,
        color: SYMBOLS[event.tile.kind].light,
        text: event.combo > 1 ? '+' + event.points + '  ·  ' + event.combo + '× COMBO' : '+' + event.points,
      });
    }
  }

  advance(dt) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 19);
    for (const [id, motion] of this.motions) {
      if (this.time >= motion.end + (motion.dissolve ? .18 : 0)) this.motions.delete(id);
    }
    this.effects = this.effects.filter(effect => {
      if (effect.at > this.time) return true;
      this.popups.push({ ...effect, age: 0 });
      if (this.reduced) return false;
      this.shake = 3;
      for (let i = 0; i < 25; i++) {
        const angle = Math.random() * TAU;
        const speed = 29 + Math.random() * 146;
        this.particles.push({
          x: effect.x, y: effect.y, vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 31, life: .28 + Math.random() * .46,
          age: 0, size: 1.5 + Math.random() * 3.6, color: i % 3 ? effect.color : PALETTE.gold,
        });
      }
      return false;
    });
    this.particles = this.particles.filter(p => {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 180 * dt;
      return p.age < p.life;
    });
    this.popups = this.popups.filter(p => (p.age += dt) < .85);
  }

  drawEffects() {
    const ctx = this.ctx;
    this.particles.forEach(p => {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.age * 5 + p.vx);
      ctx.globalAlpha = (1 - p.age / p.life) ** 1.5;
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.restore();
    });
    this.popups.forEach(p => {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (.85 - p.age) * 4);
      const x = Math.max(84, Math.min(316, p.x));
      const y = p.y - 46 - (this.reduced ? 0 : p.age * 52);
      ctx.font = '800 15px system-ui, sans-serif';
      const width = ctx.measureText(p.text).width + 28;
      round(ctx, x - width / 2, y - 22, width, 30, 15, '#102e25f5', '#f6d48faa');
      ctx.textAlign = 'center';
      ctx.fillStyle = PALETTE.gold;
      ctx.fillText(p.text, x, y - 2);
      ctx.restore();
    });
  }

  draw(game, focusedId, hoveredId) {
    const ctx = this.ctx;
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.drawBackground();
    ctx.save();
    ctx.translate(this.left, this.top);
    ctx.scale(this.scale, this.scale);
    this.ambient();
    if (game.phase === 'ready') {
      this.title();
    } else {
      ctx.translate(Math.sin(this.time * 118) * this.shake, Math.cos(this.time * 97) * this.shake * .55);
      this.board(game, focusedId, hoveredId);
      this.tray(game);
      this.drawEffects();
    }
    ctx.restore();
  }
}
