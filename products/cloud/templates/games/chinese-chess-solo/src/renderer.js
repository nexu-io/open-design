const XiangqiRenderer = (() => {
  const { width, height, grid, palette, glyphs, moveTime, reducedMoveTime } = XiangqiConfig;
  const center = square => [grid.x + square % 9 * grid.cell, grid.y + Math.floor(square / 9) * grid.cell];
  const ease = t => 1 - (1 - t) ** 3;

  function linear(ctx, x0, y0, x1, y1, colors) {
    const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
    return gradient;
  }

  function circle(ctx, x, y, radius, fill, stroke, line = 1) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = line; ctx.stroke(); }
  }

  function panel(ctx, x, y, w, h, radius, fill, stroke, line = 1) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = line; ctx.stroke(); }
  }

  function label(ctx, text, x, y, font, color) {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
  }

  function cache(w, h, draw, ratio = 2) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w * ratio);
    canvas.height = Math.ceil(h * ratio);
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    draw(ctx);
    return canvas;
  }

  function wood(ctx) {
    ctx.save();
    ctx.shadowColor = '#060901d9';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 10;
    panel(ctx, 13, 153, 364, 435, 16, '#40281c');
    ctx.restore();
    panel(ctx, 13, 152, 364, 432, 16,
      linear(ctx, 24, 153, 359, 584, ['#805234', '#573420', '#3c241b', '#6b4129']), '#d5a766', 1.2);
    panel(ctx, 20, 160, 350, 416, 11, '#39241a', '#2d1b14', 1.5);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(23, 163, 344, 410, 9);
    ctx.clip();
    ctx.fillStyle = linear(ctx, 185, 163, 210, 573, palette.wood);
    ctx.fillRect(23, 163, 344, 410);
    for (let i = 0; i < 170; i++) {
      const y = 163 + i * 2.45, sway = Math.sin(i * 8.72) * 5.2;
      ctx.beginPath();
      ctx.moveTo(19, y);
      ctx.bezierCurveTo(106, y - sway * 2, 274, y + sway, 374, y - sway);
      ctx.strokeStyle = i % 3 ? '#642f1721' : '#fff0bf35';
      ctx.lineWidth = i % 7 === 0 ? 1.4 : .55;
      ctx.stroke();
    }
    ctx.fillStyle = linear(ctx, 23, 330, 367, 330, ['#542a233a', '#ffffff05', '#63281b2b']);
    ctx.fillRect(23, 163, 344, 410);
    ctx.restore();
    panel(ctx, 31, 188, 328, 370, 2, '#ffffff08', '#56321f95', .8);

    const { x, y, cell } = grid, right = x + 8 * cell, end = y + 9 * cell;
    ctx.beginPath();
    for (let row = 0; row < 10; row++) {
      ctx.moveTo(x, y + row * cell);
      ctx.lineTo(right, y + row * cell);
    }
    for (let col = 0; col < 9; col++) {
      const file = x + col * cell;
      ctx.moveTo(file, y);
      ctx.lineTo(file, col === 0 || col === 8 ? end : y + 4 * cell);
      if (col > 0 && col < 8) { ctx.moveTo(file, y + 5 * cell); ctx.lineTo(file, end); }
    }
    for (const rank of [0, 7]) {
      const left = x + 3 * cell, right = x + 5 * cell, top = y + rank * cell, bottom = top + 2 * cell;
      ctx.moveTo(left, top); ctx.lineTo(right, bottom);
      ctx.moveTo(right, top); ctx.lineTo(left, bottom);
    }
    ctx.strokeStyle = '#58371f';
    ctx.lineWidth = .85;
    ctx.stroke();

    ctx.beginPath();
    for (const row of [2, 3, 6, 7]) {
      const columns = row === 2 || row === 7 ? [1, 7] : [0, 2, 4, 6, 8];
      for (const col of columns) {
        const [px, py] = center(row * 9 + col);
        for (const dx of [-1, 1]) {
          if (col + dx < 0 || col + dx > 8) continue;
          for (const dy of [-1, 1]) {
            ctx.moveTo(px + 8 * dx, py + 4 * dy);
            ctx.lineTo(px + 4 * dx, py + 4 * dy);
            ctx.lineTo(px + 4 * dx, py + 8 * dy);
          }
        }
      }
    }
    ctx.stroke();
    const river = y + cell * 4.5;
    label(ctx, '楚 河', 93, river, '600 24px "Songti SC", serif', '#67401f');
    label(ctx, '漢 界', 297, river, '600 24px "Songti SC", serif', '#67401f');
    circle(ctx, 195, river, 8.5, '#7b462b20', '#8a542d91');
    label(ctx, '弈', 195, river + .5, '11px serif', '#734629');
    for (let i = 0; i < 9; i++) label(ctx, 'ABCDEFGHI'[i], x + i * cell, 566, '700 7px system-ui', '#623723');
    label(ctx, 'JADE COURT', 195, 177, '750 8px system-ui', '#68472a');
    for (const px of [22, 368]) for (const py of [161, 575]) {
      circle(ctx, px, py, 2.4, '#bd9258', '#362417', .8);
      circle(ctx, px - .4, py - .55, .65, '#ffdda1');
    }
  }

  function token(ctx, letter, red, general, type) {
    const x = 25, y = 23, colors = red ? palette.redPiece : palette.blackPiece;
    ctx.save();
    ctx.shadowColor = '#271709b3';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 2.6;
    circle(ctx, x, y + 2.5, 17.6, colors[2], '#28190f', .8);
    ctx.restore();
    circle(ctx, x, y, 17.5, linear(ctx, 14, 6, 35, 44, [colors[0], colors[1], colors[2]]), red ? '#823924' : '#162e27', 1);
    circle(ctx, x, y - .3, 14.8, linear(ctx, 16, 9, 35, 39, [colors[0], colors[1]]), red ? '#9c472e' : '#a6b29a', .75);
    circle(ctx, x, y - .3, 12.5, null, red ? '#ac5f3f66' : '#c7d2b34a', .55);
    ctx.beginPath();
    ctx.arc(x, y, 16.3, Math.PI * 1.13, Math.PI * 1.78);
    ctx.strokeStyle = red ? '#fff5dba6' : '#d2e6c68f';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (general) {
      for (const dx of [-1, 1]) circle(ctx, x + 13 * dx, y, 1.1, red ? '#983d2b' : '#ebd09d');
    }
    const ink = red ? '#7d211a' : '#fff1ce';
    label(ctx, letter, x, y + .2, '700 21px "Songti SC", "Noto Serif CJK SC", "PingFang SC", serif', ink);
    // Keep the seven piece types identifiable on systems without CJK fonts.
    label(ctx, type.toUpperCase(), x, y + 10.7, '750 5.5px system-ui', ink);
  }

  class Renderer {
    constructor(canvas, frame, reduced) {
      this.canvas = canvas;
      this.frame = frame;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.reduced = reduced;
      this.time = 0;
      this.tokens = {};
      for (const [type, letters] of Object.entries(glyphs)) {
        this.tokens[type] = letters.map((letter, i) => cache(50, 50, ctx => token(ctx, letter, i === 0, type === 'k', type)));
      }
      this.wood = cache(width, height, wood);
      this.reset();
      this.photo = new Image();
      this.photo.onload = () => this.resize();
      this.photo.src = './assets/bg.jpg';
      this.resize();
    }

    reset() {
      this.fx = [];
      this.popups = [];
      this.motion = null;
      this.shake = this.flash = 0;
    }

    resize() {
      this.w = this.canvas.clientWidth;
      this.h = this.canvas.clientHeight;
      if (!this.w || !this.h) return;
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.canvas.width = Math.round(this.w * this.dpr);
      this.canvas.height = Math.round(this.h * this.dpr);
      this.scale = Math.min(this.w / width, this.h / height, 1.26);
      this.left = (this.w - width * this.scale) / 2;
      this.top = (this.h - height * this.scale) / 2;
      this.frame.style.setProperty('--scale', this.scale);
      this.backdrop = cache(this.w, this.h, ctx => this.scenery(ctx), this.dpr);
    }

    scenery(ctx) {
      const { w, h, photo } = this;
      ctx.fillStyle = linear(ctx, 0, 0, w * .4, h, ['#345648', '#1e352d', '#0a1715']);
      ctx.fillRect(0, 0, w, h);
      if (photo.naturalWidth) {
        const fit = Math.max(w / photo.naturalWidth, h / photo.naturalHeight);
        const pw = photo.naturalWidth * fit, ph = photo.naturalHeight * fit;
        ctx.globalAlpha = .68;
        ctx.drawImage(photo, (w - pw) / 2, (h - ph) / 2, pw, ph);
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = linear(ctx, 0, 0, w * .12, h, ['#142724d4', '#23423bb6', '#122923cd', '#091613cf']);
      ctx.fillRect(0, 0, w, h);
      const glow = ctx.createRadialGradient(w / 2, h * .45, 20, w / 2, h * .5, Math.max(w * .53, h * .64));
      glow.addColorStop(0, '#dbc38721');
      glow.addColorStop(.48, '#20362a00');
      glow.addColorStop(1, '#050d0b8f');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#dec18622';
      ctx.lineWidth = 1;
      ctx.strokeRect(9.5, 9.5, w - 19, h - 19);
    }

    hit(clientX, clientY) {
      const box = this.canvas.getBoundingClientRect();
      const x = ((clientX - box.left - this.left) / this.scale - grid.x) / grid.cell;
      const y = ((clientY - box.top - this.top) / this.scale - grid.y) / grid.cell;
      if (x < -.49 || x > 8.49 || y < -.49 || y > 9.49) return -1;
      return Math.round(y) * 9 + Math.round(x);
    }

    event(event) {
      if (event.type === 'victory') {
        for (const [x, y] of [[51, 196], [337, 196], [195, 539]]) this.burst(x, y, 25, palette.gold);
        return;
      }
      if (event.type !== 'move') return;
      const { move, piece, captured, points, combo, check } = event;
      const [x, y] = center(move.to);
      this.motion = { ...move, piece, age: 0 };
      this.burst(x, y, captured ? 23 : 5, piece.side === 1 ? palette.gold : palette.jade);
      if (!this.reduced && (captured || check)) this.shake = captured ? 4 : 2.4;
      if (check) this.flash = .53;
      if (points || check) {
        const text = points ? '+' + points + (combo > 1 ? '  ·  ×' + combo + ' combo' : '') : 'CHECK';
        this.popups.push({ x: Math.max(61, Math.min(329, x)), y: y - 14, text, age: 0, color: points ? palette.gold : palette.vermilion });
      }
    }

    burst(x, y, count, color) {
      for (let i = 0; i < (this.reduced ? Math.ceil(count / 4) : count); i++) {
        const angle = Math.random() * Math.PI * 2, speed = 23 + Math.random() * 90;
        this.fx.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 12,
          life: .22 + Math.random() * .55, age: 0, size: 1 + Math.random() * 2.4, color });
      }
    }

    draw(dt, game, demo, focus) {
      if (!this.backdrop) return;
      const { ctx, dpr, left, top, scale, w, h } = this;
      if (game.phase !== 'paused') {
        this.time += dt;
        for (const p of this.fx) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 56 * dt; }
        this.fx = this.fx.filter(p => p.age < p.life);
        for (const pop of this.popups) pop.age += dt;
        this.popups = this.popups.filter(pop => pop.age < .9);
        if (this.motion) this.motion.age += dt;
        if (this.motion?.age >= (this.reduced ? reducedMoveTime : moveTime)) this.motion = null;
        this.shake = Math.max(0, this.shake - dt * 19);
        this.flash = Math.max(0, this.flash - dt * 1.6);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.drawImage(this.backdrop, 0, 0, w, h);
      ctx.translate(left, top);
      ctx.scale(scale, scale);
      const time = this.reduced ? 0 : this.time;
      for (let i = 0; i < 32; i++) {
        const x = (i * 81.716 + Math.sin(i + time * .29) * 14 + 30) % 390;
        const y = (i * 49.39 + 760 - time * (2 + i % 4) % 760) % 760;
        ctx.globalAlpha = .12 + (1 + Math.sin(time * 1.3 + i)) * .13;
        circle(ctx, x, y, 1 + (i % 3) * .45, palette.gold);
      }
      ctx.globalAlpha = 1;
      ctx.save();
      ctx.translate(Math.sin(time * 112) * this.shake, Math.cos(time * 97) * this.shake * .6);
      ctx.drawImage(this.wood, 0, 0, width, height);
      const title = game.phase === 'title';
      this.cues(game, title, focus, time);
      const board = title ? demo : game.board;
      for (let square = 0; square < board.length; square++) {
        const piece = board[square];
        if (piece && square !== this.motion?.to) this.drawToken(piece, ...center(square));
      }
      if (this.motion) {
        const { from, to, piece, age } = this.motion;
        const [sx, sy] = center(from), [tx, ty] = center(to);
        const t = ease(age / (this.reduced ? reducedMoveTime : moveTime));
        this.drawToken(piece, sx + (tx - sx) * t, sy + (ty - sy) * t - (this.reduced ? 0 : Math.sin(Math.PI * t) * 9));
      }
      for (const p of this.fx) {
        ctx.globalAlpha = 1 - p.age / p.life;
        circle(ctx, p.x, p.y, p.size, p.color);
      }
      for (const { x, y, text, age, color } of this.popups) {
        ctx.globalAlpha = Math.min(1, (.9 - age) * 4);
        ctx.shadowColor = '#23150d';
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 1.5;
        label(ctx, text, x, y - (this.reduced ? 0 : age * 42), '850 15px system-ui', color);
        ctx.shadowBlur = ctx.shadowOffsetY = 0;
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    }

    cues(game, title, focus, time) {
      const { ctx } = this;
      if (title) {
        ctx.globalAlpha = .38 + .19 * Math.sin(time * 1.8);
        for (const square of [9, 53, 54, 80]) circle(ctx, ...center(square), 14, '#fff0c659', '#fff0c6');
        ctx.globalAlpha = 1;
        return;
      }
      if (game.last) {
        for (const square of [game.last.from, game.last.to]) {
          const [x, y] = center(square);
          panel(ctx, x - 16, y - 16, 32, 32, 5, '#fdf1a454', '#8a512c94');
        }
      }
      if (game.checked) {
        const square = game.board.findIndex(p => p?.type === 'k' && p.side === game.turn);
        if (square >= 0) {
          circle(ctx, ...center(square), 20 + 1.8 * Math.sin(time * 6), '#ff50352e', '#951e17', 2);
          if (this.flash) circle(ctx, ...center(square), 22 + (1 - this.flash) * 10, null, '#cc302782', this.flash * 3);
        }
      }
      if (game.selected >= 0) circle(ctx, ...center(game.selected), 20, '#fff5bd59', '#782e1f', 2);
      for (const { to } of game.moves) {
        if (game.board[to]) circle(ctx, ...center(to), 19, '#cb342f40', '#a62422', 2.5);
        else circle(ctx, ...center(to), 5.4, '#693824', '#ffe2ab', 1.4);
      }
      if (focus >= 0) {
        const [x, y] = center(focus);
        panel(ctx, x - 19, y - 19, 38, 38, 5, '#ffffff12', '#fff5cd', 1.8);
      }
    }

    drawToken({ type, side }, x, y) {
      this.ctx.drawImage(this.tokens[type][side === 1 ? 0 : 1], x - 25, y - 23, 50, 50);
    }
  }

  return { Renderer };
})();
