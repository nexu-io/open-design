import { FIELD, HEIGHT, PALETTE as C, WIDTH } from './config.js';

const font = 'system-ui, sans-serif';
const tau = Math.PI * 2;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.photo = new Image();
    this.photo.src = './assets/bg.jpg';
    this.time = 0;
    this.wave = 0;
    this.shake = 0;
    this.particles = [];
    this.labels = [];
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const { width, height } = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
  }

  reset() {
    this.particles.length = 0;
    this.labels.length = 0;
    this.wave = 0;
    this.shake = 0;
  }

  react(events, cup) {
    for (const event of events) {
      if (event.type === 'catch') {
        this.wave = Math.min(1, this.wave + 0.25);
        this.burst(event.x, event.y + 4, 4, [C.light, C.aqua, C.blue]);
        if (event.combo % 10 === 0) {
          this.labels.push({ x: cup[0], y: cup[1] - 38, text: event.combo + ' DROP COMBO', life: 1.15 });
        } else if (event.combo === 1 || event.combo % 5 === 0) {
          this.labels.push({ x: event.x, y: event.y - 20, text: '+' + (100 + Math.min(5, Math.floor(event.combo / 5)) * 20), life: 0.85 });
        }
      }
      if (event.type === 'spill') this.burst(event.x, event.y, 5, ['#f8b19b', '#fff8df']);
      if (event.type === 'win') {
        this.shake = this.reduced ? 0 : 6;
        this.burst(cup[0], cup[1] + 5, 65, [C.aqua, C.light, C.lime, '#ffcf85', C.blue]);
      }
      if (event.type === 'loss') this.shake = this.reduced ? 0 : 4;
    }
  }

  burst(x, y, count, colors) {
    if (this.reduced) count = Math.ceil(count / 4);
    for (let i = 0; i < count && this.particles.length < 260; i++) {
      this.particles.push({
        x, y, vx: (Math.random() - 0.5) * (count > 10 ? 490 : 170),
        vy: -40 - Math.random() * (count > 10 ? 385 : 115),
        size: 1.8 + Math.random() * 4.8, life: 0.28 + Math.random() * (count > 10 ? 0.85 : 0.3),
        color: colors[i % colors.length],
      });
    }
  }

  render(game, dt, cursor, pointerMode) {
    if (game.phase === 'playing' || game.phase === 'ready') this.time += dt;
    if (game.phase !== 'paused') {
      this.wave = Math.max(0, this.wave - dt * 1.65);
      this.shake = Math.max(0, this.shake - dt * 18);
      this.particles = this.particles.filter(p => {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 460 * dt;
        return (p.life -= dt) > 0;
      });
      this.labels = this.labels.filter(p => {
        p.y -= dt * 40;
        return (p.life -= dt) > 0;
      });
    }

    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    this.background(game.phase === 'ready');
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.shake * 5) * this.shake, Math.cos(this.shake * 6) * this.shake * 0.55);
    if (game.phase === 'ready') this.demo();
    else this.board(game, cursor, pointerMode);
    ctx.restore();
  }

  linear(x0, y0, x1, y1, stops) {
    const gradient = this.ctx.createLinearGradient(x0, y0, x1, y1);
    for (const [position, color] of stops) gradient.addColorStop(position, color);
    return gradient;
  }

  box(x, y, w, h, r, fill, border) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (border) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = border;
      ctx.stroke();
    }
  }

  ellipse(x, y, rx, ry, color) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, tau);
    ctx.fillStyle = color;
    ctx.fill();
  }

  line(points, width, color) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  text(value, x, y, size, color, weight = 750) {
    const ctx = this.ctx;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = weight + ' ' + size + 'px ' + font;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }

  background(title) {
    const ctx = this.ctx;
    ctx.fillStyle = this.linear(0, 0, WIDTH, HEIGHT, [[0, '#d6f3d8'], [0.52, '#d5f2ea'], [1, '#bfdce4']]);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.photo.naturalWidth) {
      const scale = Math.max(WIDTH / this.photo.width, HEIGHT / this.photo.height);
      const w = this.photo.width * scale;
      const h = this.photo.height * scale;
      ctx.globalAlpha = 0.43;
      ctx.drawImage(this.photo, (WIDTH - w) / 2, (HEIGHT - h) * 0.47, w, h);
      ctx.globalAlpha = 1;
    }
    const halo = ctx.createRadialGradient(928, 321, 20, 928, 321, 545);
    halo.addColorStop(0, title ? '#eaffbead' : '#efffdc82');
    halo.addColorStop(1, '#eeffdb00');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    this.box(24, 22, WIDTH - 48, HEIGHT - 44, 34, null, '#ffffff8a');
  }

  board(game, cursor, pointerMode) {
    const ctx = this.ctx;
    const { left, right, top, bottom } = FIELD;
    ctx.save();
    ctx.shadowColor = '#184c5f20';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 12;
    this.box(left, top - 17, right - left, bottom - top + 32, 30,
      this.linear(0, top, 0, bottom, [[0, '#f5fff6e8'], [1, '#e3f6eff0']]));
    ctx.restore();
    this.box(left, top - 17, right - left, bottom - top + 32, 30, null, '#ffffffdd');
    ctx.fillStyle = '#1d77742d';
    ctx.beginPath();
    for (let y = top + 12; y < bottom - 8; y += 26) {
      for (let x = left + 21; x < right - 12; x += 26) {
        ctx.moveTo(x + 1.05, y);
        ctx.arc(x, y, 1.05, 0, tau);
      }
    }
    ctx.fill();

    if (game.canDraw && game.hint) {
      ctx.setLineDash([7, 12]);
      for (const path of game.level.hint) this.line(path, 5, '#07898082');
      ctx.setLineDash([]);
      for (const [start] of game.level.hint) {
        this.ellipse(...start, 12, 12, '#0a897b30');
        this.ellipse(...start, 4, 4, '#0a897b');
      }
    }

    for (const path of game.level.rails ?? []) this.rail(path, true);
    for (const drain of game.level.drains ?? []) this.drain(...drain);
    for (const stroke of game.strokes) this.rail(stroke.points);
    if (game.active?.points.length > 1) this.rail(game.active.points);
    for (const [x, y] of game.level.sources) this.faucet(x, y, 1, game.mode === 'pour');
    this.glass(...game.level.cup, game.filled / game.level.goal, game.phase === 'win');
    this.paintDrops(game.drops);
    this.effects();

    if (game.canDraw && (pointerMode === 'keyboard' || pointerMode === 'tap')) {
      const [x, y] = cursor;
      this.ellipse(x, y, 12, 12, '#08838040');
      this.ellipse(x, y, 4, 4, C.rail);
      this.line([[x - 19, y], [x - 11, y]], 2, C.rail);
      this.line([[x + 11, y], [x + 19, y]], 2, C.rail);
    }
  }

  demo() {
    const ctx = this.ctx;
    const t = this.reduced ? 0.9 : this.time;
    const float = Math.sin(t * 1.8) * 7;
    this.ellipse(930, 352, 237, 234, '#faffec50');
    for (const radius of [179, 215, 250]) {
      ctx.beginPath();
      ctx.ellipse(930, 352, radius, radius * 0.93, -0.22, 0, tau);
      ctx.lineWidth = radius === 215 ? 2 : 1;
      ctx.strokeStyle = radius === 215 ? '#fafff8d0' : '#4c948d39';
      ctx.stroke();
    }
    for (const [x, y, size] of [[697, 390, 11], [1140, 272, 14], [1060, 159, 9], [1138, 456, 7], [769, 542, 13], [682, 260, 6]]) {
      const offset = Math.sin(t * 2 + x) * 6;
      this.line([[x - size, y + offset], [x + size, y + offset]], 2, '#ffffffed');
      this.line([[x, y + offset - size], [x, y + offset + size]], 2, '#ffffffed');
    }
    this.ellipse(950, 574, 130, 16, '#23525b20');
    this.faucet(792, 211 + float, 1.38, true);
    const slide = [[738, 316 + float], [837, 350 + float], [927, 389 + float]];
    this.rail(slide);
    const drops = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20 + t * 0.73) % 1;
      let x = 792;
      let y = 217 + a * 470;
      if (a >= 0.24 && a < 0.77) {
        x += (a - 0.24) * 255;
        y = 331 + (x - 792) * 0.43;
      } else if (a >= 0.77) {
        x = 927 + (a - 0.77) * 198;
        y = 389 + (a - 0.77) * 271;
      }
      drops.push({ x, y: y + float, vx: 60, vy: a < 0.24 ? 280 : 80, radius: 3 + i % 4 });
    }
    this.paintDrops(drops);
    ctx.save();
    ctx.translate(970, 449 + float);
    ctx.scale(1.43, 1.43);
    this.glass(0, 0, 145, 0.77, true);
    ctx.restore();
  }

  rail(path, fixed = false) {
    const ctx = this.ctx;
    ctx.save();
    ctx.shadowColor = fixed ? '#2348513f' : '#05677165';
    ctx.shadowBlur = fixed ? 8 : 10;
    ctx.shadowOffsetY = 5;
    this.line(path, fixed ? 15 : 12, fixed ? '#416675' : '#075a68');
    ctx.restore();
    this.line(path, fixed ? 10 : 8, fixed ? '#9ebcc3' : '#12adab');
    this.line(path.map(([x, y]) => [x, y - 2]), 2, fixed ? '#f0faf3d8' : '#c6ffdfd9');
    if (fixed) {
      for (const [x, y] of [path[0], path.at(-1)]) this.ellipse(x, y, 3.5, 3.5, '#496c76');
    }
  }

  drain(left, y, right) {
    const ctx = this.ctx;
    const w = right - left;
    ctx.save();
    ctx.shadowColor = '#76433842';
    ctx.shadowOffsetY = 5;
    ctx.shadowBlur = 9;
    this.box(left, y - 2, w, 24, 10, '#aa594e');
    ctx.restore();
    this.box(left, y - 2, w, 16, 8, '#f3a58b', '#ffcfb3');
    for (let x = left + 12; x < right - 10; x += 14) this.line([[x, y + 3], [x - 4, y + 10]], 3, '#7d524b');
    this.text('DRAIN', (left + right) / 2, y + 37, 10, '#824e46', 850);
  }

  faucet(x, y, scale, flowing) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.shadowColor = '#15526056';
    ctx.shadowBlur = 13;
    ctx.shadowOffsetY = 6;
    const metal = this.linear(0, -65, 0, -12, [[0, '#fffadc'], [0.23, '#e6f6b1'], [0.67, '#80c19d'], [1, '#327881']]);
    const shape = [[-64, -50], [-18, -50], [0, -34], [0, -12]];
    this.line(shape, 32, '#285d66');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    this.line(shape, 25, metal);
    this.line([[-62, -56], [-20, -56], [-6, -42]], 4, '#ffffdfd9');
    this.box(-75, -69, 20, 38, 8, this.linear(-75, 0, -54, 0, [[0, '#174f62'], [0.5, '#caead0'], [1, '#497e86']]));
    this.box(-18, -24, 36, 22, 8, this.linear(0, -24, 0, 0, [[0, '#effbd9'], [0.52, '#8bc6ac'], [1, '#2f7380']]), '#3e7f84');
    this.ellipse(0, -2, 11, 3.3, '#26616c');
    this.ellipse(0, -1, 7, 2.3, '#103b4c');
    if (flowing) this.ellipse(0, 3, 5.5, 4, '#49e6d5');
    else this.ellipse(0, 9 + Math.sin(this.time * 3) * 1.5, 3.3, 4.8, '#31bdbb');
    ctx.restore();
  }

  glass(cx, y, width, fill, happy) {
    const ctx = this.ctx;
    const x = cx - width / 2;
    const h = 86;
    const wall = new Path2D();
    wall.moveTo(x, y);
    wall.bezierCurveTo(x + 5, y + 27, x + 9, y + 63, x + 17, y + 76);
    wall.quadraticCurveTo(cx, y + 97, x + width - 17, y + 76);
    wall.bezierCurveTo(x + width - 9, y + 63, x + width - 5, y + 27, x + width, y);
    wall.quadraticCurveTo(cx, y + 15, x, y);
    this.ellipse(cx, y + h + 6, width * 0.53, 10, '#254f5c26');
    this.ellipse(cx, y, width / 2, 9, '#5ec3c974');
    this.ellipse(cx, y - 0.5, width / 2 - 5, 5.2, '#d8fff3cc');

    ctx.save();
    ctx.clip(wall);
    ctx.fillStyle = this.linear(x, y, x + width, y + 32, [[0, '#69c7caab'], [0.23, '#d9fff387'], [0.5, '#fafff038'], [0.83, '#c9fff399'], [1, '#54aabdac']]);
    ctx.fillRect(x, y, width, h + 2);
    if (fill) {
      const level = y + 77 - Math.min(1, fill) * 60;
      const swell = 2 + this.wave * 6;
      ctx.beginPath();
      ctx.moveTo(x, level);
      for (let i = 0; i <= width + 5; i += 5) {
        ctx.lineTo(x + i, level + swell * Math.sin(i * 0.071 + this.time * 6));
      }
      ctx.lineTo(x + width + 5, y + h + 3);
      ctx.lineTo(x, y + h + 3);
      ctx.closePath();
      ctx.fillStyle = this.linear(0, level - 6, 0, y + h, [[0, '#95fff0'], [0.16, '#2cdbc9'], [1, '#1197c0']]);
      ctx.fill();
      for (let i = 0; i < 8; i++) {
        const bubble = (i * 13 + this.time * (13 + i)) % Math.max(8, y + h - level);
        this.ellipse(x + width * (0.17 + i * 0.095), y + h - bubble, 1.9 + i % 3, 2.7 + i % 3, '#cffff4a9');
      }
    }
    if (fill < 1) {
      ctx.setLineDash([3, 6]);
      this.line([[x + 8, y + 17], [x + width - 8, y + 17]], 1.5, '#12596f60');
      ctx.setLineDash([]);
    }
    this.line([[x + 10, y + 13], [x + 14, y + 43], [x + 20, y + 62]], 4, '#f5fff0b8');
    this.line([[x + width - 10, y + 15], [x + width - 14, y + 38]], 3, '#effff6a4');
    ctx.restore();

    ctx.strokeStyle = '#348491';
    ctx.lineWidth = 2.8;
    ctx.stroke(wall);
    this.line([[x + 24, y + 76], [cx, y + 81], [x + width - 24, y + 76]], 2, '#ddfff2b8');
    for (const shift of [-1, 1]) {
      this.ellipse(cx + shift * width * 0.14, y + 43, 3.8, 5, '#173f51');
      this.ellipse(cx + shift * width * 0.14 - 0.9, y + 41.5, 1.05, 1.3, '#fff');
      this.ellipse(cx + shift * width * 0.226, y + 51, 6, 2.7, happy ? '#ffae9cbe' : '#ffbfacaa');
    }
    ctx.beginPath();
    ctx.moveTo(cx - 8, y + 53);
    ctx.quadraticCurveTo(cx, y + (happy ? 68 : 61), cx + 8, y + 53);
    ctx.strokeStyle = '#173f51';
    ctx.lineWidth = 2.1;
    ctx.stroke();
  }

  paintDrops(drops) {
    const ctx = this.ctx;
    for (const { x, y, radius, vy, vx } of drops) {
      ctx.save();
      ctx.translate(x, y - radius * 0.6);
      ctx.rotate(-Math.atan2(vx, Math.max(80, vy)) * 0.58);
      const stretch = Math.min(1.65, 1 + vy / 850);
      this.ellipse(0, 0, radius, radius * stretch, '#25b7d4d9');
      this.ellipse(-radius * 0.22, -radius * 0.28, radius * 0.65, radius * 0.76 * stretch, '#57e9df');
      this.ellipse(-radius * 0.35, -radius * 0.48, radius * 0.25, radius * 0.38, '#f1ffffea');
      ctx.restore();
    }
  }

  effects() {
    const ctx = this.ctx;
    for (const p of this.particles) {
      ctx.globalAlpha = Math.min(1, p.life * 3);
      this.ellipse(p.x, p.y, p.size, p.size * 0.84, p.color);
    }
    for (const p of this.labels) {
      ctx.globalAlpha = Math.min(1, p.life * 3);
      this.box(p.x - (p.text.length > 5 ? 86 : 33), p.y - 15, p.text.length > 5 ? 172 : 66, 30, 15, '#eefef1e8');
      this.text(p.text, p.x, p.y, 15, '#085c66', 850);
    }
    ctx.globalAlpha = 1;
  }
}
