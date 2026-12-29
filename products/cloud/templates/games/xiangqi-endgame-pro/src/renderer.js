import { fileAt, rankAt, indexAt, inCheck } from './game.js';

const TAU = Math.PI * 2;
const glyphs = { rg: '帥', ra: '仕', re: '相', rh: '馬', rr: '車', rc: '炮', rs: '兵',
  bg: '將', ba: '士', be: '象', bh: '馬', br: '車', bc: '砲', bs: '卒' };
const serif = 'Georgia, "Songti SC", "PingFang SC", "Microsoft YaHei", serif';

function seeded(count, seed) {
  return Array.from({ length: count }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  });
}

export class Renderer {
  constructor(canvas, palette, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.palette = palette;
    this.reducedMotion = reducedMotion;
    this.time = 0;
    this.particles = [];
    this.popups = [];
    this.flight = null;
    this.shake = 0;
    this.dust = seeded(105, 81);
    this.grain = seeded(180, 92);
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
  }

  layout(area) {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = rect.width;
    this.height = rect.height;
    const w = Math.round(this.width * dpr);
    const h = Math.round(this.height * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cell = Math.max(1, Math.min(area.width / 9.48, area.height / 10.65));
    this.x = area.left - rect.left + area.width / 2 - this.cell * 4;
    this.y = area.top - rect.top + area.height / 2 - this.cell * 4.5;
  }

  point(at) { return [this.x + fileAt(at) * this.cell, this.y + rankAt(at) * this.cell]; }

  intersection(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (clientX >= rect.right - 104 && clientY < rect.top + 48) return null;
    const fx = (clientX - rect.left - this.x) / this.cell;
    const fy = (clientY - rect.top - this.y) / this.cell;
    const x = Math.round(fx);
    const y = Math.round(fy);
    if (x < 0 || x > 8 || y < 0 || y > 9 || Math.hypot(x - fx, y - fy) > .68) return null;
    return indexAt(x, y);
  }

  rounded(x, y, w, h, radius) {
    this.ctx.beginPath();
    this.ctx.roundRect(x, y, w, h, radius);
  }

  circle(x, y, r) {
    this.ctx.beginPath();
    this.ctx.arc(x, y, r, 0, TAU);
  }

  gradient(x, y, endX, endY, stops) {
    const grad = this.ctx.createLinearGradient(x, y, endX, endY);
    stops.forEach(([offset, color]) => grad.addColorStop(offset, color));
    return grad;
  }

  backdrop() {
    const { ctx, width: w, height: h, image } = this;
    ctx.fillStyle = this.gradient(0, 0, w * .8, h, [[0, '#203d32'], [.45, '#152c29'], [1, '#090f12']]);
    ctx.fillRect(0, 0, w, h);
    if (image.naturalWidth > 0) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * scale;
      const ih = image.naturalHeight * scale;
      ctx.drawImage(image, (w - iw) * .54, (h - ih) / 2, iw, ih);
    }
    ctx.fillStyle = this.gradient(0, 0, 0, h, [[0, '#101e19df'], [.41, '#111f17a8'], [.72, '#101a15a2'], [1, '#0a160fed']]);
    ctx.fillRect(0, 0, w, h);
    const vignette = ctx.createRadialGradient(w / 2, h * .44, Math.min(w, h) * .17, w / 2, h * .52, Math.max(w, h) * .59);
    vignette.addColorStop(0, '#06150c00');
    vignette.addColorStop(1, '#070e0cb7');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#edce86';
    for (let i = 0; i < this.dust.length; i += 3) {
      const [u, v, weight] = this.dust.slice(i, i + 3);
      const tm = this.reducedMotion ? 0 : this.time;
      const x = u * w + Math.sin(tm * .55 + i) * 13;
      const y = ((v * h - tm * (3 + weight * 8)) % h + h) % h;
      ctx.globalAlpha = .13 + .35 * (Math.sin(tm + i) * .5 + .5) * weight;
      this.circle(x, y, .6 + weight * 1.6);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  frame() {
    const { ctx, x, y, cell: c, palette: p } = this;
    const l = x - .65 * c;
    const t = y - .77 * c;
    const w = 9.3 * c;
    const h = 10.54 * c;
    ctx.save();
    ctx.shadowColor = '#040908dc';
    ctx.shadowBlur = 25;
    ctx.shadowOffsetY = 11;
    this.rounded(l, t, w, h, .33 * c);
    ctx.fillStyle = this.gradient(l, t, l + w, t + h, [[0, p.frameLight], [.32, p.frame], [.75, p.frameDark], [1, p.frame]]);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#d7a96391';
    ctx.lineWidth = 1;
    ctx.stroke();
    this.rounded(l + .19 * c, t + .19 * c, w - .38 * c, h - .38 * c, .21 * c);
    ctx.fillStyle = this.gradient(l, t, l + w, t + h, [[0, p.boardLight], [.44, p.board], [1, p.boardDark]]);
    ctx.fill();
    ctx.strokeStyle = '#f1cf864d';
    ctx.stroke();
    ctx.save();
    ctx.clip();
    ctx.lineWidth = .6;
    for (let i = 0; i < this.grain.length; i += 3) {
      const [a, b, opacity] = this.grain.slice(i, i + 3);
      ctx.strokeStyle = `rgba(235,209,155,${.025 + opacity * .047})`;
      ctx.beginPath();
      ctx.moveTo(l + a * w, t + b * h);
      ctx.bezierCurveTo(l + a * w + c * 1.3, t + b * h - 4, l + a * w + c * 2, t + b * h + 5, l + a * w + c * 4, t + b * h);
      ctx.stroke();
    }
    ctx.restore();

    for (const dx of [.34, 8.96]) {
      for (const dy of [.34, 10.2]) {
        const sx = l + dx * c;
        const sy = t + dy * c;
        this.circle(sx, sy, Math.max(1.6, c * .053));
        ctx.fillStyle = '#d8ac68';
        ctx.fill();
        this.circle(sx - .45, sy - .45, Math.max(.8, c * .022));
        ctx.fillStyle = '#ffe8a5';
        ctx.fill();
      }
    }
  }

  grid() {
    const { ctx, x, y, cell: c } = this;
    ctx.strokeStyle = '#ecd2968c';
    ctx.lineWidth = Math.max(.7, c * .023);
    ctx.beginPath();
    const line = (a, b, d, e) => {
      ctx.moveTo(x + a * c, y + b * c);
      ctx.lineTo(x + d * c, y + e * c);
    };
    for (let r = 0; r <= 9; r++) line(0, r, 8, r);
    line(0, 0, 0, 9);
    line(8, 0, 8, 9);
    for (let f = 1; f < 8; f++) {
      line(f, 0, f, 4);
      line(f, 5, f, 9);
    }
    for (const top of [0, 7]) {
      line(3, top, 5, top + 2);
      line(5, top, 3, top + 2);
    }
    ctx.stroke();

    ctx.beginPath();
    for (const [f, r] of [[1,2],[7,2],[1,7],[7,7],[0,3],[2,3],[4,3],[6,3],[8,3],[0,6],[2,6],[4,6],[6,6],[8,6]]) {
      for (const fx of [-1, 1]) {
        if (f + fx < 0 || f + fx > 8) continue;
        for (const fy of [-1, 1]) {
          line(f + fx * .16, r + fy * .07, f + fx * .07, r + fy * .07);
          line(f + fx * .07, r + fy * .07, f + fx * .07, r + fy * .16);
        }
      }
    }
    ctx.strokeStyle = '#ecd29670';
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${c * .44}px ${serif}`;
    ctx.fillStyle = '#e6c684aa';
    ctx.fillText('楚 河', x + c * 1.95, y + c * 4.51);
    ctx.fillText('漢 界', x + c * 6.05, y + c * 4.51);
    ctx.beginPath();
    ctx.moveTo(x + c * 4, y + c * 4.35);
    ctx.lineTo(x + c * 4.14, y + c * 4.5);
    ctx.lineTo(x + c * 4, y + c * 4.65);
    ctx.lineTo(x + c * 3.86, y + c * 4.5);
    ctx.closePath();
    ctx.stroke();
    ctx.font = `600 ${Math.max(7, c * .19)}px system-ui`;
    ctx.fillStyle = '#e9c98d8a';
    for (let f = 0; f <= 8; f++) {
      ctx.fillText(String.fromCharCode(65 + f), x + c * f, y + c * 9.39);
    }
  }

  piece(piece, x, y, scale = 1) {
    const { ctx, cell: c, palette: p } = this;
    const red = piece[0] === 'r';
    const r = c * .405 * scale;
    const tones = red ? p.redPiece : p.blackPiece;
    ctx.save();
    this.circle(x, y + r * .11, r);
    ctx.shadowColor = '#060a07c7';
    ctx.shadowBlur = r * .45;
    ctx.shadowOffsetY = r * .26;
    ctx.fillStyle = tones[2];
    ctx.fill();
    ctx.restore();
    this.circle(x, y, r);
    ctx.fillStyle = this.gradient(x - r, y - r, x + r, y + r, [[0, tones[0]], [.49, tones[1]], [1, tones[2]]]);
    ctx.fill();
    ctx.lineWidth = Math.max(.8, .066 * r);
    ctx.strokeStyle = tones[3];
    ctx.stroke();

    this.circle(x, y - r * .03, r * .78);
    ctx.strokeStyle = red ? '#a356476e' : '#dbb47581';
    ctx.lineWidth = Math.max(.65, r * .045);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * .91, Math.PI * 1.03, Math.PI * 1.74);
    ctx.lineWidth = Math.max(.7, r * .058);
    ctx.strokeStyle = red ? '#fffbdfc5' : '#ffdc9390';
    ctx.stroke();
    ctx.fillStyle = red ? '#832c22' : '#ffe0a0';
    ctx.font = `700 ${r * 1.25}px ${serif}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(glyphs[piece], x, y + r * .055);
  }

  ring(at, radius, color, wide = 1.5) {
    const [x, y] = this.point(at);
    this.circle(x, y, this.cell * radius);
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = wide;
    this.ctx.stroke();
  }

  board(game, cursor) {
    const { ctx, cell } = this;
    ctx.save();
    if (this.shake > 0) ctx.translate(Math.sin(this.time * 110) * this.shake, Math.cos(this.time * 140) * this.shake * .43);
    this.frame();
    this.grid();
    if (game.lastMove) {
      for (const at of [game.lastMove.from, game.lastMove.to]) {
        this.circle(...this.point(at), cell * .45);
        ctx.fillStyle = '#f6ba5846';
        ctx.fill();
      }
    }
    const king = game.board.indexOf(game.side + 'g');
    if (game.phase !== 'ready' && king >= 0 && inCheck(game.board, game.side)) {
      this.ring(king, .48, '#ff795b', 2.3);
    }
    game.board.forEach((piece, at) => {
      if (!piece || this.flight?.to === at) return;
      this.piece(piece, ...this.point(at), at === game.selected ? 1.05 : 1);
    });
    if (this.flight) {
      const { from, to, piece, captured, life, duration } = this.flight;
      const t = life / duration;
      const e = 1 - (1 - t) ** 3;
      const [a, b] = this.point(from);
      const [x, y] = this.point(to);
      if (captured && t < .72) {
        ctx.globalAlpha = 1 - t * .8;
        this.piece(captured, x, y, 1 - t * .25);
        ctx.globalAlpha = 1;
      }
      this.piece(piece, a + (x - a) * e, b + (y - b) * e - Math.sin(t * Math.PI) * cell * .24, 1 + Math.sin(t * Math.PI) * .08);
    }
    if (game.selected !== null) this.ring(game.selected, .48, '#fff1aa', 2);
    for (const at of game.targets) {
      if (game.board[at]) {
        this.ring(at, .47, '#ffce72', 2);
      } else {
        const [x, y] = this.point(at);
        this.circle(x, y, cell * .13);
        ctx.fillStyle = '#ffdc83c9';
        ctx.fill();
        this.ring(at, .21, '#ffe9a677', 1);
      }
    }
    if (game.hint !== null) {
      const pulse = this.reducedMotion ? 0 : .04 * Math.sin(this.time * 8);
      this.ring(game.hint, .47 + pulse, '#f3faad', 2.4);
    }
    if (cursor !== null && game.phase === 'playing') {
      const [x, y] = this.point(cursor);
      this.rounded(x - cell * .49, y - cell * .49, cell * .98, cell * .98, cell * .15);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#f4edde';
      ctx.stroke();
    }
    ctx.restore();
  }

  clearEffects() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.flight = null;
    this.shake = 0;
  }

  burst(at, count, color) {
    if (this.reducedMotion || at < 0) return;
    for (let i = 0; i < count; i++) {
      const direction = Math.random() * TAU;
      const speed = 24 + Math.random() * 96;
      const max = .25 + Math.random() * .53;
      this.particles.push({ at, x: 0, y: 0, vx: Math.cos(direction) * speed, vy: Math.sin(direction) * speed,
        size: 1 + Math.random() * 2.6, life: max, max, color });
    }
  }

  receive(event) {
    if (event.type === 'start') this.clearEffects();
    if (event.type === 'move') {
      if (!this.reducedMotion) this.flight = { ...event, life: 0, duration: .21 };
      if (event.check || event.captured) {
        this.burst(event.to, event.captured ? 21 : 11, event.captured ? '#ff9270' : '#ffda88');
        if (!this.reducedMotion) this.shake = event.captured ? 4.5 : 2;
      }
      if (event.gain) {
        const text = event.combo > 1 ? `+${event.gain}  ·  ${event.combo}× CHECK` : `+${event.gain}`;
        this.popups.push({ at: event.to, text, life: .95 });
      }
    }
    if (event.type === 'win') {
      this.burst(event.at, 46, '#ffde8e');
      if (!this.reducedMotion) this.shake = 5;
    }
  }

  advance(dt) {
    if (this.flight) {
      this.flight.life += dt;
      if (this.flight.life >= this.flight.duration) this.flight = null;
    }
    this.shake = Math.max(0, this.shake - dt * 21);
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 110 * dt;
    }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const popup of this.popups) popup.life -= dt;
    this.popups = this.popups.filter(p => p.life > 0);
  }

  effects() {
    const { ctx } = this;
    ctx.save();
    for (const p of this.particles) {
      const [x, y] = this.point(p.at);
      ctx.globalAlpha = p.life / p.max;
      ctx.fillStyle = p.color;
      this.circle(x + p.x, y + p.y, p.size);
      ctx.fill();
    }
    ctx.font = '800 12px system-ui';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffe8a8';
    ctx.strokeStyle = '#192117';
    ctx.lineWidth = 3;
    for (const p of this.popups) {
      const [x, y] = this.point(p.at);
      ctx.globalAlpha = Math.min(1, p.life / .22);
      const rise = this.reducedMotion ? 20 : 17 + 30 * (1 - p.life);
      const left = Math.max(72, Math.min(this.width - 72, x));
      ctx.strokeText(p.text, left, y - rise);
      ctx.fillText(p.text, left, y - rise);
    }
    ctx.restore();
  }

  draw(game, dt, cursor) {
    this.time += dt;
    if (game.phase !== 'paused') this.advance(dt);
    this.backdrop();
    this.board(game, cursor);
    this.effects();
  }
}
