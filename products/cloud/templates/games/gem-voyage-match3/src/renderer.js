import { COLORS, SIZE } from './config.js';
import { colOf, rowOf } from './game.js';

const WIDTH = 390;
const CELL = 43;
const FIELD = CELL * SIZE;
const LEFT = (WIDTH - FIELD) / 2;
const TAU = Math.PI * 2;
const shapes = [
  [[0,-19],[15,-12],[17,5],[8,17],[-8,17],[-17,5],[-15,-12]],
  [[-11,-17],[11,-17],[18,-9],[18,9],[10,17],[-10,17],[-18,9],[-18,-9]],
  [[0,-19],[13,-15],[18,-3],[12,11],[0,18],[-12,11],[-18,-3],[-13,-15]],
  [[0,-19],[16,-10],[16,10],[0,19],[-16,10],[-16,-10]],
  [[0,-19],[19,0],[0,19],[-19,0]],
  [[0,-18],[18,13],[11,18],[-11,18],[-18,13]],
];

function polygon(ctx, points, fill) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function rounded(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function glow(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'transparent');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function star(ctx, x, y, size, color) {
  polygon(ctx, [[x,y-size],[x+size*.22,y-size*.22],[x+size,y],[x+size*.22,y+size*.22],
    [x,y+size],[x-size*.22,y+size*.22],[x-size,y],[x-size*.22,y-size*.22]], color);
}

function jewel(ctx, shape, palette) {
  const { dark, base, light } = palette;
  const inner = shape.map(([x,y]) => [x * .61 - 1, y * .54 - 3]);
  const face = ctx.createLinearGradient(0, -20, 3, 20);
  face.addColorStop(0, light);
  face.addColorStop(.39, base);
  face.addColorStop(1, dark);
  ctx.save();
  ctx.shadowColor = '#03081bcb';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 3;
  polygon(ctx, shape, face);
  ctx.restore();
  for (let i = 0; i < shape.length; i++) {
    const next = (i + 1) % shape.length;
    polygon(ctx, [shape[i], shape[next], inner[next], inner[i]], [
      '#ffffff75', '#ffffff1d', '#10051c34', '#08011764',
      '#140a2a2a', '#ffffff2e', '#ffffff63', '#ffffff44',
    ][i]);
  }
  const table = ctx.createLinearGradient(0, -14, 5, 10);
  table.addColorStop(0, light);
  table.addColorStop(.47, base);
  table.addColorStop(1, dark);
  polygon(ctx, inner, table);
  ctx.strokeStyle = '#fff8';
  ctx.lineWidth = .65;
  ctx.stroke();
  polygon(ctx, [inner[0], inner[1], [1, 0], inner.at(-1)], '#ffffff47');
  star(ctx, -5, -9, 2.9, '#fffffff0');
}

function sprite(shape, palette) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 104;
  const ctx = canvas.getContext('2d');
  ctx.translate(52, 52);
  ctx.scale(2, 2);
  jewel(ctx, shape, palette);
  return canvas;
}

function strokeLine(ctx, x, y, x2, y2, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.art = document.createElement('canvas');
    this.background.addEventListener('load', () => this.paintMap());
    this.gems = COLORS.map((palette, index) => sprite(shapes[index], palette));
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.stars = Array.from({ length: 88 }, (_, index) => ({
      x: (index * 137.508 + 31) % WIDTH,
      y: (index * 73.417 + 19) % 460,
      size: index % 11 === 0 ? 3.2 : .55 + index % 4 * .22,
      angle: index * 2.4,
    }));
    this.reset();
  }

  reset() {
    this.particles = [];
    this.flashes = [];
    this.popups = [];
    this.shake = 0;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.height = height * WIDTH / width;
    this.top = Math.round((this.height - FIELD) * .52);
    this.canvas.parentElement.style.setProperty('--board-top', (this.top / this.height * 100) + '%');
    this.paintMap();
  }

  center(cell) {
    return [LEFT + (colOf(cell) + .5) * CELL, this.top + (rowOf(cell) + .5) * CELL];
  }

  cellAt(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = (clientX - rect.left) * WIDTH / rect.width - LEFT;
    const y = (clientY - rect.top) * this.height / rect.height - this.top;
    if (x < 0 || y < 0 || x >= FIELD || y >= FIELD) return null;
    return Math.floor(y / CELL) * SIZE + Math.floor(x / CELL);
  }

  paintMap() {
    if (!this.height) return;
    this.art.width = WIDTH * 2;
    this.art.height = Math.ceil(this.height * 2);
    const g = this.art.getContext('2d');
    g.scale(2, 2);
    const h = this.height;
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#071023');
    sky.addColorStop(.38, '#173253');
    sky.addColorStop(.66, '#111d3b');
    sky.addColorStop(1, '#070b1c');
    g.fillStyle = sky;
    g.fillRect(0, 0, WIDTH, h);
    if (this.background.naturalWidth) {
      const fit = Math.max(WIDTH / this.background.naturalWidth, h / this.background.naturalHeight);
      const w = this.background.naturalWidth * fit;
      const fittedHeight = this.background.naturalHeight * fit;
      g.globalCompositeOperation = 'soft-light';
      g.globalAlpha = .74;
      g.drawImage(this.background, (WIDTH - w) / 2, (h - fittedHeight) / 2, w, fittedHeight);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
    glow(g, 220, h * .30, 190, '#4e83db51');
    glow(g, 80, h * .39, 162, '#35e1c836');
    glow(g, 321, h * .45, 130, '#a165ed50');

    const y = h * .46;
    polygon(g, [[0,y+22],[40,y-22],[69,y-31],[112,y-71],[129,y-60],[157,y-78],[204,y-32],
      [243,y-57],[277,y-51],[329,y-107],[357,y-85],[390,y-68],[390,h],[0,h]], '#182740');
    polygon(g, [[0,y+18],[57,y-23],[79,y-10],[112,y-71],[130,y-35],[158,y-55],[190,y-10],
      [235,y-23],[275,y-48],[301,y-42],[329,y-107],[341,y-57],[374,y-61],[390,y-48],
      [390,h],[0,h]], '#122035');
    polygon(g, [[0,y+64],[63,y+12],[89,y+28],[115,y+9],[155,y+53],[201,y+47],[246,y+16],
      [272,y+30],[305,y+5],[346,y+26],[390,y+6],[390,h],[0,h]], '#0c152b');
    polygon(g, [[0,y+111],[75,y+77],[120,y+92],[200,y+65],[248,y+88],[320,y+61],
      [390,y+77],[390,h],[0,h]], '#0b1125');

    for (let i = 0; i < 16; i++) {
      const x = (i * 113) % WIDTH;
      const base = y + 70 + (i * 27) % 142;
      const size = 12 + (i * 11) % 34;
      const tint = i % 3 === 0 ? '#292350' : '#142d48';
      polygon(g, [[x-size*.35,base],[x-size*.5,base-size*.66],[x,base-size],
        [x+size*.35,base-size*.44],[x+size*.2,base]], tint);
      polygon(g, [[x,base-size],[x+size*.35,base-size*.44],[x+size*.2,base],
        [x-size*.05,base]], '#52699d30');
    }

    // Compass and shoreline lines are painted once, then reused by every frame.
    g.save();
    g.translate(195, h * .269);
    for (const radius of [76, 103, 109, 131]) {
      g.beginPath();
      g.arc(0, 0, radius, 0, TAU);
      g.lineWidth = radius === 109 ? 1 : .6;
      g.strokeStyle = radius === 109 ? '#e6c19153' : '#a5d0f831';
      g.stroke();
    }
    for (let i = 0; i < 48; i++) {
      const a = i / 48 * TAU;
      const inner = i % 6 ? 107 : 99;
      strokeLine(g, Math.cos(a)*inner, Math.sin(a)*inner, Math.cos(a)*114, Math.sin(a)*114,
        i % 6 ? '#dfca9a45' : '#ffdda19c');
    }
    g.rotate(Math.PI / 4);
    for (let i = 0; i < 4; i++) {
      polygon(g, [[0,-85],[8,-30],[0,-42],[-8,-30]], '#f0c78739');
      g.rotate(Math.PI / 2);
    }
    g.restore();

    g.beginPath();
    g.moveTo(-9, y + 78);
    g.bezierCurveTo(32, y+119, 63, y+70, 81, y+53);
    g.bezierCurveTo(142, y-5, 149, y+54, 213, y+34);
    g.bezierCurveTo(273, y+10, 307, y+42, 397, y-18);
    g.setLineDash([2, 5]);
    g.strokeStyle = '#eac38b8f';
    g.lineWidth = 1.2;
    g.stroke();
    g.setLineDash([]);
    for (const [x, offset] of [[33,92],[81,53],[213,34],[312,24],[362,1]]) {
      glow(g, x, y + offset, 14, '#ffce756d');
      star(g, x, y + offset, 5, '#f7d5a1');
    }
    const vignette = g.createLinearGradient(0, h * .46, 0, h);
    vignette.addColorStop(0, 'transparent');
    vignette.addColorStop(1, '#06091beb');
    g.fillStyle = vignette;
    g.fillRect(0, h * .46, WIDTH, h * .54);
  }

  effect(type, data) {
    if (type === 'reset') { this.reset(); return; }
    if (type !== 'clear') return;
    const { gems, beams, broken, earned, combo, creations } = data;
    if (!this.reduced) {
      for (const { cell, color } of gems) {
        for (let i = 0; i < 5; i++) {
          if (this.particles.length >= 360) break;
          const angle = Math.random() * TAU;
          const speed = 20 + Math.random() * 130;
          this.particles.push({ cell, color: COLORS[color].light, vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 32, time: 0, life: .25 + Math.random() * .43,
            size: 1.3 + Math.random() * 3, crystal: i % 3 === 0 });
        }
      }
      this.shake = beams.length ? 5 : combo > 2 ? 2.5 : this.shake;
    }
    for (const cell of broken) this.flashes.push({ cell, boost: 'seal', time: 0 });
    for (const beam of beams) this.flashes.push({ ...beam, time: 0 });
    const center = gems[Math.floor(gems.length / 2)].cell;
    const names = { row: 'BEAM FORGED', column: 'BEAM FORGED', burst: 'NOVA FORGED', prism: 'PRISM FORGED' };
    const label = names[creations.values().next().value] ?? (combo > 1 ? `CASCADE ×${combo}` : '');
    this.popups.push({ cell: center, earned, label, time: 0 });
  }

  update(dt) {
    this.shake = Math.max(0, this.shake - dt * 13);
    this.particles = this.particles.filter(particle => (particle.time += dt) < particle.life);
    this.flashes = this.flashes.filter(flash => (flash.time += dt) < .47);
    this.popups = this.popups.filter(popup => (popup.time += dt) < .86);
  }

  draw(game, time, cursor) {
    if (!this.height) return;
    const g = this.ctx;
    const h = this.height;
    g.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / h, 0, 0);
    g.drawImage(this.art, 0, 0, WIDTH, h);
    const title = game.phase === 'title';
    for (const starlet of this.stars) {
      const y = starlet.y / 460 * h * .73;
      g.globalAlpha = this.reduced ? .42 : .25 + .29 * (1 + Math.sin(time * 1.25 + starlet.angle)) / 2;
      star(g, starlet.x, y, starlet.size, '#c3e9f8');
    }
    g.globalAlpha = 1;
    if (title) { this.relic(g, time); return; }
    g.fillStyle = '#070d2049';
    g.fillRect(0, 0, WIDTH, h);
    g.save();
    if (this.shake) g.translate(Math.sin(time * 102) * this.shake, Math.sin(time * 137) * this.shake * .55);
    this.drawBoard(g, game, time, cursor);
    this.drawEffects(g);
    g.restore();
  }

  relic(g, time) {
    const y = this.height * .269;
    const pulse = this.reduced ? 0 : Math.sin(time * 1.35);
    glow(g, 195, y, 116, '#63ddff46');
    glow(g, 194, y + 22, 77, '#8569ff69');
    g.save();
    g.translate(195, y + pulse * 5);
    g.rotate(.075 * pulse);
    const crown = [[0,-67],[35,-46],[46,-16],[35,22],[0,65],[-35,22],[-46,-16],[-35,-46]];
    const spectrum = g.createLinearGradient(-46, -57, 45, 60);
    spectrum.addColorStop(0, '#d5fff3');
    spectrum.addColorStop(.34, '#5be7ec');
    spectrum.addColorStop(.63, '#609ee8');
    spectrum.addColorStop(1, '#8d65e8');
    g.shadowColor = '#56cfff92';
    g.shadowBlur = 28;
    polygon(g, crown, spectrum);
    g.shadowBlur = 0;
    const facets = [
      [[[0,-67],[35,-46],[18,-30],[-16,-32]],'#d1fffa'],
      [[[35,-46],[46,-16],[35,22],[24,9],[18,-30]],'#338cae'],
      [[[24,9],[35,22],[0,65],[0,29]],'#4c59af'],
      [[[0,29],[0,65],[-35,22],[-23,9]],'#9ba4f7'],
      [[[-46,-16],[-35,-46],[-16,-32],[-23,9],[-35,22]],'#8bfef2'],
      [[[-16,-32],[18,-30],[24,9],[0,29],[-23,9]],spectrum],
      [[[-16,-32],[18,-30],[1,-1],[-23,9]],'#e5fff771'],
      [[[1,-1],[24,9],[0,29],[-23,9]],'#4c65c268'],
    ];
    for (const [points, fill] of facets) polygon(g, points, fill);
    g.lineWidth = 1;
    g.strokeStyle = '#d0fff2bd';
    g.stroke();
    star(g, -28, -39, 11 + pulse * 2, '#ffffe6');
    star(g, 32, 22, 6, '#d3ffff');
    g.restore();
    for (const [x, offset, size] of [[85,-70,7],[302,-55,5],[84,55,4],[310,56,7],[256,-99,4]]) {
      star(g, x, y + offset, size + pulse, '#e9d7ae');
    }
  }

  drawBoard(g, game, time, cursor) {
    const animation = game.animation;
    const t = animation ? Math.min(1, animation.elapsed / animation.time) : 0;
    const top = this.top;
    g.lineWidth = 1;
    rounded(g, LEFT - 8, top - 8, FIELD + 16, FIELD + 16, 20, '#111e3af5', '#a2cadd42');
    rounded(g, LEFT - 4, top - 4, FIELD + 8, FIELD + 8, 15, '#090f26', '#eec99030');
    for (const [x, y] of [[LEFT-5,top-5],[LEFT+FIELD+5,top-5],[LEFT-5,top+FIELD+5],[LEFT+FIELD+5,top+FIELD+5]]) {
      star(g, x, y, 4, '#f0cb8c');
    }
    for (let cell = 0; cell < game.board.length; cell++) {
      const [x, y] = this.center(cell);
      const sealed = game.seals[cell];
      const hinted = game.hint?.includes(cell);
      const selected = game.selected === cell || cursor === cell;
      const fill = sealed ? (sealed > 1 ? '#4f4376' : '#295773')
        : (rowOf(cell) + colOf(cell)) % 2 ? '#182848' : '#15223d';
      rounded(g, x - 20, y - 20, 40, 40, 7, fill,
        selected ? '#ffe3a2' : sealed ? '#b1dcf3ae' : null);
      if (sealed) {
        for (const side of [-1, 1]) {
          strokeLine(g, x + side * 18, y - 10, x + side * 12, y - 16, '#f5fdffd4');
          strokeLine(g, x + side * 18, y + 10, x + side * 12, y + 16, '#a3e5f9b1');
        }
        if (sealed > 1) {
          star(g, x - 13, y + 12, 3, '#f6e0ff');
          star(g, x + 13, y + 12, 3, '#f6e0ff');
        }
      }
      if (hinted) {
        g.globalAlpha = .63 + (this.reduced ? .25 : Math.sin(time * 7) * .34);
        g.lineWidth = 1.8;
        rounded(g, x - 20, y - 20, 40, 40, 7, null, '#9ffff3');
        g.globalAlpha = 1;
        g.lineWidth = 1;
      }
    }
    g.save();
    g.beginPath();
    g.roundRect(LEFT, top, FIELD, FIELD, 12);
    g.clip();
    for (let cell = 0; cell < game.board.length; cell++) {
      const gem = game.board[cell];
      if (!gem) continue;
      let [x, y] = this.center(cell);
      let scale = game.selected === cell ? 1.06 : .95;
      if (animation && !this.reduced) {
        const { kind, a, b, origins, hits } = animation;
        if ((kind === 'swap' || kind === 'return') && (cell === a || cell === b)) {
          const [destX, destY] = this.center(cell === a ? b : a);
          const eased = t * t * (3 - 2 * t);
          x += (destX - x) * eased;
          y += (destY - y) * eased;
        } else if (kind === 'fall' && origins.has(cell)) {
          y += (origins.get(cell) - rowOf(cell)) * CELL * (1 - t * t);
          if (t > .86) scale *= 1 - Math.sin((t - .86) / .14 * Math.PI) * .1;
        } else if (kind === 'clear' && hits.has(cell)) {
          scale *= (1 + Math.sin(Math.min(1, t * 2) * Math.PI) * .22) * (1 - t ** 2);
          g.globalAlpha = 1 - t;
        } else if (kind === 'shuffle') {
          scale *= .62 + t * .38;
        }
      }
      this.drawGem(g, gem, x, y, scale, time);
      g.globalAlpha = 1;
    }
    g.restore();
  }

  drawGem(g, gem, x, y, scale, time) {
    const width = 52 * scale;
    if (gem.boost === 'prism') {
      const gradient = g.createConicGradient(this.reduced ? 0 : time, x, y);
      for (const [index, hue] of ['#ffe9a6','#a7ffc9','#95e8ff','#acacff','#ffc4f0','#ffe9a6'].entries()) {
        gradient.addColorStop(index / 5, hue);
      }
      glow(g, x, y, 23 * scale, '#f1b4ff93');
      star(g, x, y, 18 * scale, gradient);
      star(g, x, y, 9 * scale, '#fffbea');
      return;
    }
    g.drawImage(this.gems[gem.color], x - width / 2, y - width / 2, width, width);
    if (!gem.boost) return;
    g.shadowColor = COLORS[gem.color].light;
    g.shadowBlur = 8;
    const length = 13 * scale;
    if (gem.boost === 'burst') {
      star(g, x, y, length, '#fff6e0');
    } else {
      const horizontal = gem.boost === 'row';
      const dx = horizontal ? length : 0;
      const dy = horizontal ? 0 : length;
      strokeLine(g, x - dx, y - dy, x + dx, y + dy, '#fffbee', 2.7 * scale);
      star(g, x, y, 5.8 * scale, '#fffcee');
    }
    g.shadowBlur = 0;
  }

  drawEffects(g) {
    for (const flash of this.flashes) {
      const [x, y] = this.center(flash.cell);
      const { time, boost } = flash;
      const strength = 1 - time / .47;
      g.globalAlpha = strength;
      if (boost === 'row' || boost === 'column') {
        const horizontal = boost === 'row';
        const ends = horizontal ? [LEFT, y, LEFT + FIELD, y] : [x, this.top, x, this.top + FIELD];
        strokeLine(g, ...ends, COLORS[flash.color].base, 17 * strength);
        strokeLine(g, ...ends, '#fffbee', 5 * strength);
      } else {
        const radius = boost === 'prism' ? 126 : boost === 'burst' ? 62 : 22;
        glow(g, x, y, radius, boost === 'seal' ? '#c6f4ffa8' : '#edd8ffae');
        g.beginPath();
        g.arc(x, y, 5 + radius * (this.reduced ? .65 : 1 - strength), 0, TAU);
        g.strokeStyle = boost === 'seal' ? '#dafaff' : '#ffddac';
        g.lineWidth = 2 * strength;
        g.stroke();
      }
    }
    for (const p of this.particles) {
      const [cx, cy] = this.center(p.cell);
      const x = cx + p.vx * p.time;
      const y = cy + p.vy * p.time + p.time * p.time * 108;
      g.globalAlpha = 1 - p.time / p.life;
      if (p.crystal) star(g, x, y, p.size * 1.35, p.color);
      else { g.fillStyle = p.color; g.fillRect(x, y, p.size, p.size); }
    }
    g.textAlign = 'center';
    g.lineJoin = 'round';
    for (const popup of this.popups) {
      const [cx, cy] = this.center(popup.cell);
      const x = Math.max(76, Math.min(WIDTH - 76, cx));
      const y = cy - 12 - (this.reduced ? 0 : popup.time * 57);
      g.globalAlpha = Math.min(1, (1 - popup.time / .86) * 2.5);
      g.strokeStyle = '#111631';
      g.lineWidth = 4;
      g.font = '800 18px system-ui';
      const score = '+' + popup.earned.toLocaleString('en-US');
      g.strokeText(score, x, y);
      g.fillStyle = '#fff0be';
      g.fillText(score, x, y);
      if (popup.label) {
        g.font = '800 10px system-ui';
        g.strokeText(popup.label, x, y + 15);
        g.fillStyle = '#a9fff0';
        g.fillText(popup.label, x, y + 15);
      }
    }
    g.globalAlpha = 1;
  }
}
