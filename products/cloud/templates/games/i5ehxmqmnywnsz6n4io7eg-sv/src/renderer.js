import { MATERIALS, PALETTES, WORLD } from './config.js';

const { width, tile, left, columns } = WORLD;
const seeded = seed => {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
};

function polygon(ctx, coordinates, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  for (let i = 0; i < coordinates.length; i += 2) {
    if (!i) ctx.moveTo(coordinates[i], coordinates[i + 1]);
    else ctx.lineTo(coordinates[i], coordinates[i + 1]);
  }
  ctx.closePath();
  ctx.fill();
}

function gradient(ctx, y, height, colors) {
  const fill = ctx.createLinearGradient(0, y, 0, y + height);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function round(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function jewel(ctx, x, y, size, color, shimmer) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.shadowColor = color;
  ctx.shadowBlur = 11 + shimmer * 6;
  polygon(ctx, [-10, -5, -5, -11, 5, -11, 10, -5, 8, 3, 0, 12, -8, 3], color);
  ctx.shadowBlur = 0;
  polygon(ctx, [-10, -5, -4, -6, 0, 12, -8, 3], '#271c435c');
  polygon(ctx, [10, -5, 4, -6, 0, 12, 8, 3], '#29194986');
  polygon(ctx, [-4, -6, -5, -11, 5, -11, 4, -6], '#ffffffe0');
  polygon(ctx, [-4, -6, 4, -6, 0, 12], '#ffffff54');
  ctx.globalAlpha = .42 + .5 * shimmer;
  polygon(ctx, [3, -15, 4, -11, 8, -10, 4, -9, 3, -5, 2, -9, -2, -10, 2, -11], '#fffce6');
  ctx.restore();
}

function blockSprite(palette, kind, variant) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = tile * 2;
  const ctx = sprite.getContext('2d');
  ctx.scale(2, 2);
  const solid = kind === '#';
  const hard = kind === 'h' || kind === 'j';
  const colors = solid ? ['#6d6077', '#40384e', '#241e32'] : hard ? [palette.rock[0], palette.rock[2]] : palette.rock;
  const cut = variant % 3;
  round(ctx, 1, 3, 48, 47, 7, '#100c19');
  polygon(ctx, [2, 7, 7 + cut, 2, 43, 3, 48, 10 + cut, 47, 43, 42, 48, 6, 46, 2, 39],
    gradient(ctx, 2, 46, colors));
  polygon(ctx, [2, 7, 7 + cut, 2, 43, 3, 46, 7, 12, 7, 5, 13], '#f2ac8d55');
  polygon(ctx, [48, 10, 47, 43, 42, 48, 6, 46, 4, 41, 36, 42, 42, 36], '#2010296e');
  polygon(ctx, [5, 20, 18, 12 + cut, 39, 16, 26, 25, 15, 27], '#ffc99813');
  polygon(ctx, [5, 39, 20, 28, 28, 34, 41, 28, 37, 40, 21, 44], '#2413292c');
  for (let i = 0; i < 14; i += 1) {
    const x = 6 + seeded(i + variant * 68) * 37;
    const y = 9 + seeded(i + variant * 22 + 86) * 33;
    ctx.fillStyle = i % 3 ? '#2b182a50' : '#f2ac8d70';
    ctx.fillRect(x, y, i % 3 + 1, 1);
  }
  if (solid || hard) {
    polygon(ctx, [4, 34, 18, 22, 26, 24, 46, 9, 47, 17, 27, 34, 18, 30, 4, 41], solid ? '#c4afcf43' : '#ffc9984b');
    if (solid) {
      ctx.strokeStyle = '#c6afd469';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.roundRect(11, 11, 28, 28, 5);
      ctx.stroke();
      polygon(ctx, [25, 17, 31, 23, 25, 30, 19, 23], '#e9d6e37f');
    }
  }
  return sprite;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.camera = 0;
    this.height = 693;
    this.particles = [];
    this.labels = [];
    this.shake = 0;
    this.cache = new Map();
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
  }

  resize() {
    const { canvas } = this;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const pixelRatio = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(rect.width * pixelRatio);
    canvas.height = Math.round(rect.height * pixelRatio);
    this.height = width * rect.height / rect.width;
  }

  reset(mine) {
    this.camera = this.anchor(mine) - mine.player.y;
    this.particles.length = this.labels.length = 0;
    this.shake = 0;
  }

  anchor(mine) {
    if (mine.phase !== 'title') return this.height * .39;
    return Math.min(this.height * .81, Math.max(this.height * .62, this.previewTop ?? 0));
  }

  pointer(event) {
    const rect = this.canvas.getBoundingClientRect();
    const scale = width / rect.width;
    return { x: (event.clientX - rect.left) * scale, y: (event.clientY - rect.top) * scale - this.camera };
  }

  impact(event, palette) {
    const { row, col, gem, broken, points, combo } = event;
    const x = left + (col + .5) * tile;
    const y = (row + .5) * tile;
    this.burst(x, y, gem ? event.kind === 'j' ? palette.rare : palette.gem : palette.rim, broken ? 14 : 7);
    if (broken) {
      this.shake = gem ? 5 : 2.5;
      this.labels.push({ x, y: y - 9, text: gem ? `+${points} GEM` : `+${points}`, color: gem ? palette.gem : '#ffe1a5', life: .8 });
      if (combo > 1 && (gem || combo % 3 === 0)) {
        this.labels.push({ x, y: y + 12, text: `${combo}× COMBO`, color: '#ffbb75', life: .92, small: true });
      }
    }
  }

  burst(x, y, color, count) {
    for (let i = 0; i < count; i += 1) {
      this.particles.push({
        x, y, color, vx: (Math.random() - .5) * 265, vy: -Math.random() * 170,
        size: 1.5 + Math.random() * 4, life: .25 + Math.random() * .34,
      });
    }
  }

  draw(mine, now, dt) {
    const { ctx, canvas, height } = this;
    const palette = PALETTES[mine.level.palette];
    const time = this.reduced ? 0 : now / 1000;
    const target = this.anchor(mine) - mine.player.y;
    this.camera += (target - this.camera) * Math.min(1, dt * 9);
    this.shake = Math.max(0, this.shake - dt * 23);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    this.backdrop(palette, time, mine.phase === 'title');
    ctx.save();
    const shake = this.reduced ? 0 : this.shake;
    ctx.translate(Math.sin(time * 157) * shake, this.camera + Math.cos(time * 123) * shake * .65);
    this.field(mine, palette, time);
    this.miner(mine.player, mine.swing, time);
    this.effects(dt);
    ctx.restore();

    const vignette = ctx.createRadialGradient(width / 2, height * .57, width * .22, width / 2, height * .57, height * .64);
    vignette.addColorStop(0, '#100c1900');
    vignette.addColorStop(1, '#090711b0');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  backdrop(palette, time, title) {
    const { ctx, height, background } = this;
    ctx.fillStyle = gradient(ctx, 0, height, ['#1b1421', palette.sky, '#342236', '#171021']);
    ctx.fillRect(0, 0, width, height);
    if (background.complete && background.naturalWidth) {
      const scale = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.globalAlpha = .24;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const haze = ctx.createRadialGradient(width / 2, height * .68, 4, width / 2, height * .68, height * .51);
    haze.addColorStop(0, title ? '#e58b535c' : '#d4885557');
    haze.addColorStop(.5, '#9d527026');
    haze.addColorStop(1, '#1c152400');
    ctx.fillStyle = haze;
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < 11; i += 1) {
      const x = (i % 2 ? width : 0) + (i % 2 ? -1 : 1) * seeded(i + 100) * 72;
      const y = seeded(i + 90) * height;
      polygon(ctx, [i % 2 ? width : 0, y - 61, x, y - 15, x + (i % 2 ? -14 : 14), y + 10, i % 2 ? width : 0, y + 63],
        i % 3 ? '#130e1e75' : '#6b455550');
    }
    for (let i = 0; i < 46; i += 1) {
      const y = (seeded(i + 420) * height - time * (4 + i % 6) % height + height) % height;
      const x = seeded(i + 50) * width + Math.sin(time * .7 + i) * 10;
      ctx.globalAlpha = .08 + .23 * seeded(i + 3);
      ctx.fillStyle = '#ffd490';
      ctx.fillRect(x, y, i % 7 === 0 ? 2 : 1, i % 7 === 0 ? 2 : 1);
    }
    ctx.globalAlpha = 1;
  }

  field(mine, palette, time) {
    const { ctx, height, camera } = this;
    const start = Math.max(0, Math.floor(-camera / tile));
    const end = Math.min(mine.grid.length, Math.ceil((height - camera) / tile));
    const floor = mine.floor;
    const right = left + columns * tile;
    ctx.fillStyle = gradient(ctx, 0, Math.max(tile, floor), ['#2e202c', '#231827', '#15101f']);
    ctx.fillRect(left - 6, 0, columns * tile + 12, floor);
    ctx.fillStyle = palette.rim;
    ctx.globalAlpha = .5;
    ctx.fillRect(left - 6, 0, 2, floor);
    ctx.fillRect(right + 4, 0, 2, floor);
    ctx.globalAlpha = 1;

    for (let row = start; row < end; row += 1) {
      const y = row * tile;
      ctx.fillStyle = row % 5 ? '#bf8f6a64' : '#ffd09d';
      const mark = row % 5 ? 4 : 9;
      ctx.fillRect(10 - mark, y, mark, 1);
      ctx.fillRect(right + 9, y, mark, 1);
      for (let col = 0; col < columns; col += 1) {
        const block = mine.cell(row, col);
        const x = left + col * tile;
        const variant = (row * 7 + col * 3) % 5;
        if (!block) {
          polygon(ctx, [x + 9, y + 9, x + 41, y + 4, x + 35, y + 12, x + 17, y + 17], '#ffb28c12');
          continue;
        }
        const { kind, hits } = block;
        const id = `${mine.level.palette}/${kind}/${variant}`;
        if (!this.cache.has(id)) this.cache.set(id, blockSprite(palette, kind, variant));
        ctx.drawImage(this.cache.get(id), x, y, tile, tile);
        if (kind === 'g' || kind === 'j') {
          jewel(ctx, x + 25, y + 25, kind === 'g' ? 25 : 22, kind === 'g' ? palette.gem : palette.rare,
            .5 + Math.sin(time * 3 + row * 2 + col) * .47);
        }
        if (hits < MATERIALS[kind].hits) {
          ctx.strokeStyle = '#261727';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x + 29, y + 3);
          ctx.lineTo(x + 15, y + 17);
          ctx.lineTo(x + 27, y + 22);
          ctx.lineTo(x + 15, y + 45);
          ctx.stroke();
        }
      }
    }

    if (start === 0) {
      const ledge = gradient(ctx, -4, 9, [palette.rim, '#422b38']);
      round(ctx, 9, -3, width - 18, 7, 3, ledge);
      this.beacon(44, -5, '#ffb975', time);
      this.beacon(width - 44, -5, '#ffb975', time + 1);
      if (mine.phase === 'title') {
        jewel(ctx, 88, -18, 29, palette.gem, .4 + Math.sin(time * 3) * .35);
        jewel(ctx, 303, -16, 24, palette.rare, .4 + Math.cos(time * 3) * .35);
      }
    }

    if (end === mine.grid.length) {
      const color = mine.quotaMet ? '#9affd3' : '#ffc15b';
      round(ctx, 14, floor, width - 28, 44, 8, gradient(ctx, floor, 44, ['#604756', '#302336']));
      ctx.fillStyle = color;
      ctx.fillRect(left, floor, columns * tile, 3);
      for (let x = 28; x < width - 30; x += 21) {
        polygon(ctx, [x, floor + 8, x + 9, floor + 8, x + 1, floor + 16, x - 8, floor + 16], '#f5ab5863');
      }
      ctx.font = '800 10px system-ui';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffedd3';
      ctx.fillText('EXTRACTION LIFT', width / 2, floor + 32);
    }

    const firstStrike = mine.score === 0 && mine.index === 0 ? { row: 0, col: 3 } : null;
    const reachable = mine.phase === 'playing' && mine.player.speed === 0 && mine.reach(mine.target ?? firstStrike);
    if (reachable && reachable.row >= 0) {
      ctx.strokeStyle = '#ffd891ab';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(left + reachable.col * tile + 4, reachable.row * tile + 4, tile - 8, tile - 8, 5);
      ctx.stroke();
    }
  }

  beacon(x, y, color, time) {
    const { ctx } = this;
    round(ctx, x - 5, y - 14, 10, 14, 3, '#4f3140');
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 13 + Math.sin(time * 2) * 4;
    round(ctx, x - 3, y - 13, 6, 6, 2, color);
    ctx.restore();
  }

  miner(player, swing, time) {
    const { ctx } = this;
    const bob = !player.speed ? Math.sin(time * 3) * .9 : 0;
    const x = player.x;
    const y = player.y + bob;
    const glow = ctx.createRadialGradient(x + player.facing * 10, y - 33, 1, x, y - 29, 83);
    glow.addColorStop(0, '#ffcc6975');
    glow.addColorStop(.42, '#ffab5433');
    glow.addColorStop(1, '#ffab5400');
    ctx.fillStyle = glow;
    ctx.fillRect(x - 85, y - 113, 170, 168);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(player.facing, 1);
    ctx.fillStyle = '#100b20a6';
    ctx.beginPath();
    ctx.ellipse(0, 0, 20, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    round(ctx, -16, -29, 11, 22, 4, gradient(ctx, -29, 22, ['#b47559', '#5b3445']));
    round(ctx, -10, -15, 8, 15, 3, '#442b3c');
    round(ctx, 3, -15, 8, 15, 3, '#492d3c');
    round(ctx, -12, -5, 12, 5, 2, '#241a2a');
    round(ctx, 3, -5, 13, 5, 2, '#241a2a');
    round(ctx, -11, -31, 23, 22, 5, gradient(ctx, -31, 22, ['#eea056', '#aa543e', '#793747']));
    round(ctx, -8, -25, 3, 14, 1, '#ffe095');
    round(ctx, -10, -43, 26, 18, 6, gradient(ctx, -43, 18, ['#73473f', '#322337']));
    round(ctx, -5, -40, 17, 10, 4, gradient(ctx, -40, 10, ['#d2f0df', '#75a7ae', '#464967']));
    round(ctx, 0, -38, 7, 1.5, 1, '#edfff1');
    round(ctx, -13, -53, 30, 20, 8, gradient(ctx, -53, 20, ['#ffe393', '#ef9d46', '#ae533d']));
    round(ctx, -15, -38, 36, 4, 2, '#f5aa54');
    round(ctx, -6, -51, 4, 10, 2, '#ffedaf');
    round(ctx, 12, -47, 9, 9, 3, '#633747');
    ctx.save();
    ctx.shadowBlur = 13;
    ctx.shadowColor = '#fff0af';
    round(ctx, 15, -45, 5, 5, 2, '#fff4c0');
    ctx.restore();
    ctx.translate(9, -20);
    ctx.rotate(swing > 0 ? -.85 + Math.sin(swing * 15) * -1.5 : -.28);
    round(ctx, 0, -2, 23, 4, 2, '#a76f50');
    polygon(ctx, [17, -2, 22, -12, 25, -7, 25, 6, 21, 11, 21, 0], '#c6dbe1');
    round(ctx, 1, -4, 8, 8, 3, '#f4bd7e');
    ctx.restore();
  }

  effects(dt) {
    const { ctx } = this;
    for (const item of this.particles) {
      const travel = this.reduced ? 0 : dt;
      item.life -= dt;
      item.x += item.vx * travel;
      item.y += item.vy * travel;
      item.vy += travel * 490;
      ctx.globalAlpha = Math.min(1, Math.max(0, item.life * 3));
      polygon(ctx, [item.x, item.y - item.size, item.x + item.size, item.y, item.x + 1, item.y + item.size, item.x - item.size, item.y + 1], item.color);
    }
    this.particles = this.particles.filter(item => item.life > 0);
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#251629';
    for (const item of this.labels) {
      item.life -= dt;
      if (!this.reduced) item.y -= dt * 66;
      ctx.globalAlpha = Math.min(1, Math.max(0, item.life * 3));
      ctx.font = item.small ? '850 11px system-ui' : '900 15px system-ui';
      ctx.fillStyle = item.color;
      ctx.strokeText(item.text, item.x, item.y);
      ctx.fillText(item.text, item.x, item.y);
    }
    ctx.globalAlpha = 1;
    this.labels = this.labels.filter(item => item.life > 0);
  }
}
