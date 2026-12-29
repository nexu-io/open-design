import { PALETTES, RULES } from './config.js';

const INK = '#28192e';
const GOLD = '#ffe2a0';

function rounded(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function ellipse(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x, y, x2, y2, top, bottom) {
  const color = ctx.createLinearGradient(x, y, x2, y2);
  color.addColorStop(0, top);
  color.addColorStop(1, bottom);
  return color;
}

function spark(ctx, x, y, r, fill) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + r * .12, y - r * .12, x + r * .68, y);
  ctx.quadraticCurveTo(x + r * .12, y + r * .15, x, y + r);
  ctx.quadraticCurveTo(x - r * .12, y + r * .15, x - r * .68, y);
  ctx.quadraticCurveTo(x - r * .12, y - r * .12, x, y - r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function cheese(ctx, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-43, 4);
  ctx.lineTo(15, -33);
  ctx.quadraticCurveTo(38, -26, 47, -6);
  ctx.lineTo(44, 23);
  ctx.quadraticCurveTo(-3, 39, -43, 27);
  ctx.closePath();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#713849';
  ctx.stroke();
  ctx.fillStyle = gradient(ctx, 0, -15, 0, 34, '#ffca63', '#d77a36');
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-43, 4);
  ctx.lineTo(15, -33);
  ctx.quadraticCurveTo(38, -26, 47, -6);
  ctx.quadraticCurveTo(5, 11, -43, 4);
  ctx.fillStyle = gradient(ctx, -18, -28, 23, 12, '#fff5b7', '#ffc951');
  ctx.fill();
  ellipse(ctx, 13, -13, 10, 4.7, '#e8a146', -.23);
  ellipse(ctx, 13, -11, 8, 3.3, '#f0b354', -.23);
  ellipse(ctx, -13, -2, 6, 2.6, '#edae48', -.23);
  ellipse(ctx, -18, 18, 7, 5, '#ae5b36', .14);
  ellipse(ctx, -18, 20, 5.4, 3, '#cd7b40', .14);
  ellipse(ctx, 19, 18, 5, 4, '#bb6435', -.2);
  ctx.restore();
}

function mouse(ctx, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-41, 28);
  ctx.bezierCurveTo(-67, 45, -93, 29, -82, 17);
  ctx.bezierCurveTo(-77, 11, -69, 15, -70, 20);
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#89465e';
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#f394a3';
  ctx.stroke();
  ellipse(ctx, -22, 14, 36, 27, gradient(ctx, -32, -5, -14, 42, '#edabb2', '#b86586'), -.35);
  ellipse(ctx, -32, 21, 19, 13, '#f4bec0', -.35);
  ellipse(ctx, -22, 39, 12, 5, '#f293a2', -.12);
  ellipse(ctx, 22, 34, 12, 5, '#f69fa7', .1);
  ellipse(ctx, 22, -23, 17, 22, gradient(ctx, 22, -42, 22, -1, '#fbbbc6', '#c7718e'), .42);
  ellipse(ctx, 22, -24, 11, 15, '#f194a4', .42);
  ctx.beginPath();
  ctx.moveTo(-35, 0);
  ctx.bezierCurveTo(-35, -27, -6, -33, 12, -20);
  ctx.bezierCurveTo(26, -12, 33, 1, 54, 5);
  ctx.bezierCurveTo(58, 9, 52, 17, 42, 21);
  ctx.bezierCurveTo(8, 37, -29, 31, -35, 0);
  ctx.fillStyle = gradient(ctx, -20, -24, 26, 32, '#ffe9d8', '#d98fa4');
  ctx.fill();
  ellipse(ctx, -17, -18, 18, 22, gradient(ctx, -24, -36, -10, 0, '#ffd8d1', '#d8879c'), -.37);
  ellipse(ctx, -17, -18, 12, 15, gradient(ctx, -18, -29, -10, -3, '#ee8da1', '#ffc5bc'), -.37);
  ellipse(ctx, -22, -26, 5, 2, '#ffd3cc', -.45);
  ellipse(ctx, 21, -2, 4.4, 5.6, '#43263d');
  ellipse(ctx, 22, -4, 1.4, 1.5, '#fff3e3');
  ellipse(ctx, 23, 11, 8, 4, '#ef9eaa', -.12);
  ellipse(ctx, 54, 7, 6, 4.2, '#72324e', -.2);
  ellipse(ctx, 55, 6, 2, 1, '#e4949b', -.2);
  ctx.beginPath();
  ctx.moveTo(36, 12);
  ctx.lineTo(50, 13);
  ctx.moveTo(35, 16);
  ctx.lineTo(48, 19);
  ctx.strokeStyle = '#985768';
  ctx.lineWidth = .85;
  ctx.stroke();
  ctx.restore();
}

function insignia(ctx, id, x, y, r, fill) {
  ctx.fillStyle = fill;
  ctx.strokeStyle = fill;
  ctx.lineWidth = Math.max(1, r * .32);
  ctx.lineCap = 'round';
  switch (id) {
    case 0: ellipse(ctx, x, y, r * .65, r * .65, fill); break;
    case 1: spark(ctx, x, y, r * 1.25, fill); break;
    case 2: rounded(ctx, x - r * .66, y - r * .66, r * 1.32, r * 1.32, r * .25, fill); break;
    case 3:
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r, y);
      ctx.fill();
      break;
    default:
      ctx.beginPath();
      ctx.moveTo(x - r * .65, y);
      ctx.lineTo(x + r * .65, y);
      if (id !== 4) {
        ctx.moveTo(x, y - r * .65);
        ctx.lineTo(x, y + r * .65);
      }
      if (id === 6) {
        ctx.moveTo(x - r * .42, y - r * .42);
        ctx.lineTo(x + r * .42, y + r * .42);
      }
      ctx.stroke();
  }
}

export class PantryRenderer {
  constructor(canvas, hero, board) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.hero = hero;
    this.board = board;
    this.backdrop = document.createElement('canvas');
    this.image = new Image();
    this.image.addEventListener('load', () => this.paintBackdrop());
    this.image.src = './assets/bg.jpg';
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.clear();
  }

  clear() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.blocked = null;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = rect.width;
    this.height = rect.height;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.backdrop.width = this.canvas.width;
    this.backdrop.height = this.canvas.height;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.paintBackdrop();
  }

  paintBackdrop() {
    if (!this.width || !this.height) return;
    const ctx = this.backdrop.getContext('2d');
    const { width: w, height: h } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, 0, w, h, '#faede0', '#d3acb4');
    ctx.fillRect(0, 0, w, h);
    if (this.image.naturalWidth) {
      const scale = Math.max(w / this.image.width, h / this.image.height);
      const iw = this.image.width * scale, ih = this.image.height * scale;
      ctx.globalAlpha = .48;
      ctx.drawImage(this.image, (w - iw) / 2, (h - ih) / 2, iw, ih);
      ctx.globalAlpha = 1;
    }
    const glow = ctx.createRadialGradient(w / 2, h * .42, 60, w / 2, h * .45, Math.max(w * .49, h * .62));
    glow.addColorStop(0, '#fff5df75');
    glow.addColorStop(1, '#995c771c');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.beginPath();
    for (let y = 14; y < h; y += 17) {
      for (let x = 10; x < w; x += 17) {
        ctx.rect(x + (y % 2 ? 4 : 0), y, 1, 1);
      }
    }
    ctx.fillStyle = '#4f2a4b22';
    ctx.fill();
    if (w > 540) {
      const edge = Math.min(228, w / 2);
      rounded(ctx, w / 2 - edge, 0, edge * 2, h, 0, '#fff4e64a');
      ctx.fillStyle = '#6b3b4814';
      ctx.fillRect(w / 2 - edge - 1, 0, 1, h);
      ctx.fillRect(w / 2 + edge, 0, 1, h);
    }
  }

  layout(size) {
    const rect = this.board.getBoundingClientRect();
    const bounds = this.canvas.getBoundingClientRect();
    const pad = Math.max(6, rect.width * .029);
    return {
      x: rect.left - bounds.left + pad, y: rect.top - bounds.top + pad, pad,
      step: Math.max(0, rect.width - pad * 2) / size, side: rect.width, size,
    };
  }

  cellCenter(grid, cell) {
    return [grid.x + (cell % grid.size + .5) * grid.step, grid.y + (Math.floor(cell / grid.size) + .5) * grid.step];
  }

  drawHero() {
    const rect = this.hero.getBoundingClientRect();
    if (rect.height < 1) return;
    const ctx = this.ctx;
    const { width: w, height: h } = rect;
    ctx.save();
    ctx.translate(rect.left, rect.top);
    ctx.shadowColor = '#59253947';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    rounded(ctx, 0, 0, w, h, 26, '#41283d');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    const panel = ctx.createRadialGradient(w * .54, h * .22, 0, w * .52, h * .4, Math.max(w * .7, h));
    panel.addColorStop(0, '#81475c');
    panel.addColorStop(.65, '#432840');
    panel.addColorStop(1, '#2e2239');
    rounded(ctx, 0, 0, w, h, 26, panel);
    ctx.clip();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#ffd3a43d';
    ctx.beginPath();
    ctx.roundRect(7.5, 7.5, w - 15, h - 15, 19);
    ctx.stroke();
    const scale = Math.min(w / 320, h / 235);
    ctx.translate(w / 2, h / 2);
    ctx.scale(scale, scale);
    const t = this.motion.matches ? 0 : this.time;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(0, -2, 58 + i * 19, 0, Math.PI * 2);
      ctx.strokeStyle = i % 2 ? '#f0b48330' : '#f0b48323';
      ctx.stroke();
    }
    for (let i = 0; i < 36; i++) {
      const x = Math.sin(i * 85.15) * 143;
      const y = Math.cos(i * 26.8) * 100;
      ctx.globalAlpha = .42 + .29 * Math.sin(i + t * 1.6);
      if (i % 5 === 0) spark(ctx, x, y, 3 + i % 4, GOLD);
      else ellipse(ctx, x, y, 1, 1, '#ffc394');
    }
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(-134, 44);
    ctx.bezierCurveTo(-95, 91, -25, 67, 19, 53);
    ctx.bezierCurveTo(76, 35, 114, 56, 135, 21);
    ctx.setLineDash([3, 7]);
    ctx.strokeStyle = '#ffca86a8';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
    ellipse(ctx, -30, 45, 71, 12, '#29192b6b');
    ellipse(ctx, 78, 40, 48, 8, '#29192b75');
    cheese(ctx, 78, 12 + Math.sin(t * 2.5 + 1) * 3, 1.03);
    mouse(ctx, -35, 3 + Math.sin(t * 2.5) * 3, 1.06);
    spark(ctx, 56, -27, 11, '#ffe8ac');
    spark(ctx, 105, -15, 6, '#fff3cc');
    spark(ctx, -76, -44, 5, '#ffd6a0');
    ctx.restore();
  }

  drawBoard(game) {
    const ctx = this.ctx;
    const grid = this.layout(game.level.size);
    const { x, y, pad, step, size, side } = grid;
    if (!step) return;
    ctx.save();
    if (!this.motion.matches) {
      ctx.translate(Math.sin(this.time * 91) * this.shake, Math.cos(this.time * 76) * this.shake * .6);
    }
    ctx.shadowColor = '#44233d69';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 9;
    rounded(ctx, x - pad, y - pad, side, side, 20, '#362238');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    rounded(ctx, x - pad, y - pad, side, side - 3, 20, gradient(ctx, x, y, x + side, y + side, '#6a465e', '#32243b'));
    rounded(ctx, x - 3, y - 3, step * size + 6, step * size + 6, 13, '#281e32');
    const gap = Math.max(2, step * .05);
    for (let cell = 0; cell < size ** 2; cell++) {
      const col = cell % size, row = Math.floor(cell / size);
      const xx = x + col * step + gap / 2, yy = y + row * step + gap / 2;
      const tile = step - gap;
      const owner = game.owners[cell];
      const color = PALETTES[owner];
      const even = (col + row) % 2 === 0;
      rounded(ctx, xx, yy + 1, tile, tile - 1, 8, '#251a2e');
      const fill = gradient(ctx, xx, yy, xx, yy + tile, even ? '#514051' : '#49394d', even ? '#412f44' : '#3b2c40');
      rounded(ctx, xx, yy, tile, tile - 2, Math.min(8, tile * .19), fill);
      if (color) {
        ctx.globalAlpha = .21;
        rounded(ctx, xx, yy, tile, tile - 2, Math.min(8, tile * .19), color.base);
        ctx.globalAlpha = 1;
      }
      if (owner === -1) {
        const [cx, cy] = this.cellCenter(grid, cell);
        ellipse(ctx, cx, cy, 1.5, 1.5, '#ae8b9f72');
      }
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    game.routes.forEach((route, id) => {
      if (route.length < 2) return;
      const palette = PALETTES[id];
      const stroke = (color, width, offset) => {
        ctx.beginPath();
        route.forEach((cell, i) => {
          const [cx, cy] = this.cellCenter(grid, cell);
          if (i === 0) ctx.moveTo(cx, cy + offset);
          else ctx.lineTo(cx, cy + offset);
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, step * width);
        ctx.stroke();
      };
      stroke(INK, .29, step * .043);
      stroke(palette.dark, .31, 0);
      stroke(palette.base, .225, -step * .012);
      ctx.globalAlpha = .52;
      stroke(palette.light, .063, -step * .046);
      ctx.globalAlpha = 1;
    });

    game.level.pairs.forEach((pair, id) => {
      const palette = PALETTES[id];
      pair.forEach((cell, end) => {
        const [cx, cy] = this.cellCenter(grid, cell);
        const radius = step * .338;
        ellipse(ctx, cx, cy + step * .048, radius * 1.02, radius, '#21182ba8');
        ellipse(ctx, cx, cy, radius, radius, palette.dark);
        ellipse(ctx, cx, cy - step * .021, radius * .94, radius * .91, gradient(ctx, cx, cy - radius, cx, cy + radius, palette.light, palette.base));
        ellipse(ctx, cx - radius * .33, cy - radius * .63, radius * .29, radius * .1, '#fff9e49c', -.3);
        if (end === 0) mouse(ctx, cx - radius * .03, cy + radius * .06, radius / 66);
        else cheese(ctx, cx, cy + radius * .07, radius / 65);
        insignia(ctx, id, cx + radius * .56, cy + radius * .49, Math.max(2.2, radius * .19), palette.dark);
      });
    });
    if (game.active >= 0) {
      const [cx, cy] = this.cellCenter(grid, game.position);
      const pulse = this.motion.matches ? 0 : Math.sin(this.time * 7) * .033;
      ctx.beginPath();
      ctx.arc(cx, cy, step * (.38 + pulse), 0, Math.PI * 2);
      ctx.strokeStyle = PALETTES[game.active].light;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (this.keyboardCell >= 0) {
      const [cx, cy] = this.cellCenter(grid, this.keyboardCell);
      const inset = step * .43;
      ctx.beginPath();
      ctx.roundRect(cx - inset, cy - inset, inset * 2, inset * 2, 7);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fff4d4';
      ctx.stroke();
    }
    if (this.blocked) {
      const [cx, cy] = this.cellCenter(grid, this.blocked.cell);
      ctx.globalAlpha = this.blocked.life * .75;
      rounded(ctx, cx - step * .43, cy - step * .43, step * .86, step * .86, 8, '#ff9a94');
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  burst(event, data, size) {
    if (event === 'bump') {
      this.blocked = { cell: data.cell, life: .65 };
      this.shake = this.motion.matches ? 0 : 1.7;
      return;
    }
    if (event !== 'link' && event !== 'win') return;
    const grid = this.layout(size);
    const [x, y] = this.cellCenter(grid, data.cell);
    const win = event === 'win';
    const light = win ? GOLD : PALETTES[data.id].light;
    if (!this.motion.matches) {
      const count = win ? 75 : 18;
      for (let i = 0; i < count; i++) {
        const angle = i * 2.39996;
        const speed = (win ? 68 : 25) + Math.random() * (win ? 200 : 95);
        const colors = ['#ffdc91', '#ffa7a2', '#a7e7d0', '#d7b4f3'];
        this.particles.push({
          x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 52,
          life: (win ? .65 : .34) + Math.random() * .65, r: 2 + Math.random() * 3,
          color: win ? colors[i % colors.length] : light,
        });
      }
      this.particles = this.particles.slice(-RULES.particleLimit);
      this.shake = win ? 4 : 1;
    }
    this.popups.push({
      x, y: win ? y - 23 : y, life: win ? .76 : .71, color: light,
      text: win ? `+${RULES.clearBonus} FULL BOARD` : `+${RULES.routePoints}${data.combo > 1 ? `  •  ×${data.combo} STREAK` : ''}`,
    });
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    this.shake *= Math.exp(-dt * 13);
    if (this.blocked) {
      this.blocked.life -= dt * 2.8;
      if (this.blocked.life <= 0) this.blocked = null;
    }
    this.particles = this.particles.filter(p => p.life > 0);
    this.popups = this.popups.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 135 * dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, p.life * 2.3));
      spark(ctx, p.x, p.y, p.r, p.color);
    }
    for (const p of this.popups) {
      p.life -= dt;
      if (!this.motion.matches) p.y -= 40 * dt;
      ctx.font = '800 12px system-ui';
      ctx.textAlign = 'center';
      ctx.globalAlpha = Math.min(1, Math.max(0, p.life * 4));
      const width = ctx.measureText(p.text).width + 14;
      const x = Math.min(this.width - width / 2 - 4, Math.max(width / 2 + 4, p.x));
      rounded(ctx, x - width / 2, p.y - 18, width, 23, 8, '#412942');
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, x, p.y - 2);
    }
    ctx.globalAlpha = 1;
  }

  render(game, dt) {
    this.time += dt;
    this.ctx.drawImage(this.backdrop, 0, 0, this.width, this.height);
    if (game.phase === 'ready') this.drawHero();
    else this.drawBoard(game);
    this.drawEffects(dt);
  }
}
