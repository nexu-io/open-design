import { PALETTES, RULES, SIZE } from "./config.js";

function box(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function gradient(ctx, x, y, w, h, colors) {
  const paint = ctx.createLinearGradient(x, y, x + w, y + h);
  colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
  return paint;
}

function makeTile(palette) {
  const tile = document.createElement("canvas");
  tile.width = tile.height = 112;
  const ctx = tile.getContext("2d");
  ctx.shadowColor = "#060817";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 5;
  box(ctx, 5, 3, 102, 102, 15, palette.dark);
  ctx.shadowColor = "transparent";
  box(ctx, 5, 2, 102, 95, 15, gradient(ctx, 8, 0, 68, 113, [palette.light, palette.base, palette.dark]));
  ctx.save();
  box(ctx, 8, 5, 96, 89, 13);
  ctx.clip();
  for (let i = 0; i < 8; i++) {
    const y = 21 + i * 10;
    ctx.strokeStyle = i % 2 ? "#2416272b" : "#fff3d430";
    ctx.lineWidth = i % 3 === 0 ? 2.5 : 1.25;
    ctx.beginPath();
    ctx.moveTo(3, y);
    ctx.bezierCurveTo(32, y - 15 + i * 2, 68, y + 10, 112, y - 7);
    ctx.stroke();
  }
  box(ctx, 11, 7, 90, 36, 9, gradient(ctx, 0, 7, 0, 36, ["#ffffff50", "#ffffff00"]));
  ctx.restore();
  ctx.lineWidth = 1.5;
  box(ctx, 6, 3, 100, 93, 14, null, palette.edge);
  box(ctx, 14, 10, 31, 3, 2, "#ffffff80");
  return tile;
}

function cover(ctx, image, x, y, width, height) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const w = image.naturalWidth * scale;
  const h = image.naturalHeight * scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h);
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.back = document.createElement("canvas");
    this.tiles = PALETTES.map(makeTile);
    this.bg = new Image();
    this.bg.onload = () => this.rebuildBackdrop();
    this.bg.src = "./assets/bg.jpg";
    this.motion = matchMedia("(prefers-reduced-motion: reduce)");
    this.clock = 0;
    this.resetEffects();
  }

  resetEffects() {
    this.particles = [];
    this.flashes = [];
    this.popups = [];
    this.shake = 0;
  }

  resize(board, tray) {
    const bounds = this.canvas.getBoundingClientRect();
    this.width = bounds.width;
    this.height = bounds.height;
    this.ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = this.back.width = Math.max(1, Math.round(this.width * this.ratio));
    this.canvas.height = this.back.height = Math.max(1, Math.round(this.height * this.ratio));
    this.ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.frame = { x: board.left - bounds.left, y: board.top - bounds.top, size: board.width };
    this.padding = Math.max(5, Math.round(board.width * .026));
    this.cell = Math.max(1, (board.width - this.padding * 2) / SIZE);
    this.grid = { x: this.frame.x + this.padding, y: this.frame.y + this.padding };
    const gap = 8;
    const slot = (tray.width - gap * (RULES.handSize - 1)) / RULES.handSize;
    this.slots = Array.from({ length: RULES.handSize }, (_, i) => ({
      x: tray.left - bounds.left + i * (slot + gap),
      y: tray.top - bounds.top,
      w: slot,
      h: tray.height,
    }));
    this.rebuildBackdrop();
  }

  rebuildBackdrop() {
    if (!this.frame || !this.width || !this.height) return;
    const { width, height, ratio } = this;
    const ctx = this.back.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, 0, width * .2, height, ["#181e3a", "#101a31", "#080d1b"]);
    ctx.fillRect(0, 0, width, height);
    const band = Math.min(width, Math.max(this.frame.size + 104, height * .73));
    if (this.bg.naturalWidth) {
      ctx.globalAlpha = .25;
      cover(ctx, this.bg, 0, 0, width, height);
      ctx.globalAlpha = .9;
      cover(ctx, this.bg, (width - band) / 2, 0, band, height);
      ctx.globalAlpha = 1;
    }
    const shade = ctx.createRadialGradient(width / 2, height * .44, band * .18, width / 2, height * .5, Math.max(band * .7, height * .62));
    shade.addColorStop(0, "#1b274735");
    shade.addColorStop(.55, "#10182d26");
    shade.addColorStop(1, "#060b1bd9");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);
  }

  slotAt(x, y) {
    return this.slots.findIndex(s => x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h);
  }

  anchor(piece, x, y) {
    return {
      x: Math.round((x - this.grid.x) / this.cell - piece.width / 2),
      y: Math.round((y - this.grid.y) / this.cell - piece.height / 2),
    };
  }

  tile(color, x, y, cell) {
    this.ctx.drawImage(this.tiles[color - 1], x, y, cell, cell);
  }

  piece(piece, x, y, cell) {
    for (const [dx, dy] of piece.cells) this.tile(piece.color, x + dx * cell, y + dy * cell, cell);
  }

  burst(event, x, y) {
    if (event.count) {
      this.flashes.push({ rows: event.rows, cols: event.cols, life: .42 });
      if (!this.motion.matches) this.shake = Math.min(9, 3 + 2 * event.count);
    }
    const size = this.cell;
    const particles = event.count ? event.cleared : event.placed;
    if (!this.motion.matches) {
      for (const block of particles) {
        for (let i = 0; i < (event.count ? 7 : 3); i++) {
          const angle = Math.random() * Math.PI * 2;
          const speed = 28 + Math.random() * (event.count ? 205 : 58);
          const life = .22 + Math.random() * .44;
          this.particles.push({
            x: this.grid.x + (block.x + .5) * size,
            y: this.grid.y + (block.y + .5) * size,
            vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 32,
            life, span: life, size: 1.4 + Math.random() * size * .13,
            color: PALETTES[block.color - 1].edge, angle,
          });
        }
      }
      this.particles = this.particles.slice(-420);
    }
    const headline = event.combo > 1 ? `${event.combo}× COMBO`
      : event.count > 1 ? `${event.count} LINES` : event.count ? "LINE BLAST" : "";
    this.popups.push({
      x: event.count ? this.frame.x + this.frame.size / 2 : this.grid.x + (x + .5) * size,
      y: event.count ? this.frame.y + this.frame.size * .47 : this.grid.y + (y - .1) * size,
      headline, points: `+${event.points}`, life: event.count ? .95 : .4,
    });
    this.popups = this.popups.slice(-8);
  }

  update(dt) {
    this.clock += dt;
    this.shake *= Math.pow(.008, dt);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 320 * dt;
      p.angle += 4 * dt;
    }
    this.particles = this.particles.filter(p => p.life > 0);
    this.flashes = this.flashes.filter(f => (f.life -= dt) > 0);
    for (const p of this.popups) {
      p.life -= dt;
      if (!this.motion.matches) p.y -= (p.headline ? 36 : 24) * dt;
    }
    this.popups = this.popups.filter(p => p.life > 0);
  }

  drawBoard(game) {
    const { ctx, frame, grid, cell } = this;
    ctx.shadowColor = "#55e6e63f";
    ctx.shadowBlur = 23;
    ctx.lineWidth = 1;
    box(ctx, frame.x, frame.y, frame.size, frame.size, 17,
      gradient(ctx, frame.x, frame.y, frame.size, frame.size, ["#293c56", "#121c30", "#20334f"]), "#6c9bbf");
    ctx.shadowBlur = 0;
    box(ctx, grid.x - 2, grid.y - 2, cell * SIZE + 4, cell * SIZE + 4, 9, "#0b1020", "#18263c");
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const left = grid.x + x * cell;
        const top = grid.y + y * cell;
        box(ctx, left + 1, top + 1, cell - 2, cell - 2, Math.min(5, cell * .17),
          (x + y) % 2 ? "#172137" : "#1b273d", "#26364e");
        const color = game.board[y][x];
        if (color) this.tile(color, left, top, cell);
      }
    }
    for (const flash of this.flashes) {
      ctx.globalAlpha = Math.min(.65, flash.life * 1.55);
      for (const row of flash.rows) {
        const y = grid.y + row * cell;
        box(ctx, grid.x, y, cell * SIZE, cell, 5, gradient(ctx, grid.x, y, cell * SIZE, 0, ["#71fbf83b", "#e5fff1", "#71fbf83b"]));
      }
      for (const col of flash.cols) {
        const x = grid.x + col * cell;
        box(ctx, x, grid.y, cell, cell * SIZE, 5, gradient(ctx, x, grid.y, 0, cell * SIZE, ["#71fbf83b", "#e5fff1", "#71fbf83b"]));
      }
      ctx.globalAlpha = 1;
    }
  }

  drawTray(game, aim) {
    const { ctx } = this;
    this.slots.forEach((slot, i) => {
      const active = aim?.slot === i;
      const piece = game.hand[i];
      box(ctx, slot.x, slot.y, slot.w, slot.h, 13,
        gradient(ctx, slot.x, slot.y, 0, slot.h, active ? ["#284756", "#172d41"] : ["#1c2940", "#111a2e"]),
        active ? "#82f5df" : "#314360");
      if (!piece) {
        box(ctx, slot.x + slot.w / 2 - 8, slot.y + slot.h / 2 - 1, 16, 2, 1, "#40516d");
        return;
      }
      const cell = Math.min(this.cell * .7, (slot.w - 15) / piece.width, (slot.h - 13) / piece.height);
      ctx.globalAlpha = active ? .28 : 1;
      this.piece(piece, slot.x + (slot.w - cell * piece.width) / 2, slot.y + (slot.h - cell * piece.height) / 2, cell);
      ctx.globalAlpha = 1;
    });
  }

  drawAim(game, aim) {
    if (!aim) return;
    const piece = game.hand[aim.slot];
    if (!piece) return;
    const { ctx, cell, grid } = this;
    const valid = game.fits(piece, aim.x, aim.y);
    if (valid) {
      const hits = new Set(piece.cells.map(([x, y]) => (aim.y + y) * SIZE + aim.x + x));
      const occupied = (x, y) => game.board[y][x] || hits.has(y * SIZE + x);
      const line = (_, i) => i;
      const indices = Array.from({ length: SIZE }, line);
      for (const i of indices) {
        if (indices.every(x => occupied(x, i))) box(ctx, grid.x, grid.y + i * cell, cell * SIZE, cell, 4, "#82ffcc44", "#aaffd5");
        if (indices.every(y => occupied(i, y))) box(ctx, grid.x + i * cell, grid.y, cell, cell * SIZE, 4, "#82ffcc44", "#aaffd5");
      }
    }
    for (const [dx, dy] of piece.cells) {
      const x = aim.x + dx;
      const y = aim.y + dy;
      if (x < 0 || x >= SIZE || y < 0 || y >= SIZE) continue;
      box(ctx, grid.x + x * cell + 2, grid.y + y * cell + 2, cell - 4, cell - 4, 5,
        valid ? "#70f5cc56" : "#ff787747", valid ? "#aaffdc" : "#ffa090");
    }
    ctx.globalAlpha = valid ? .93 : .78;
    this.piece(piece,
      aim.pointerX == null ? grid.x + aim.x * cell : aim.pointerX - piece.width * cell / 2,
      aim.pointerY == null ? grid.y + aim.y * cell : aim.pointerY - piece.height * cell / 2,
      cell);
    ctx.globalAlpha = 1;
  }

  draw(game, aim) {
    if (!this.width || !this.height) return;
    const { ctx, width, height } = this;
    ctx.drawImage(this.back, 0, 0, width, height);
    if (!this.motion.matches) {
      for (let i = 0; i < 28; i++) {
        const t = this.clock * (.25 + i % 5 * .07);
        const x = (i * .618034 % 1) * width + Math.cos(t + i) * 10;
        const y = ((i * .377 + 1 - t * .038) % 1 + 1) % 1 * height;
        ctx.globalAlpha = .17 + .26 * Math.sin(t + i) ** 2;
        box(ctx, x, y, i % 5 === 0 ? 3 : 2, 2, 1, i % 2 ? "#88f9e5" : "#ffcb87");
      }
      ctx.globalAlpha = 1;
    }
    ctx.save();
    if (this.shake > .2 && !this.motion.matches) {
      ctx.translate(Math.sin(this.clock * 100) * this.shake, Math.cos(this.clock * 133) * this.shake * .45);
    }
    this.drawBoard(game);
    this.drawTray(game, aim);
    this.drawAim(game, aim);
    ctx.restore();
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = p.life / p.span;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      box(ctx, -p.size / 2, -p.size / 2, p.size, p.size, 1, p.color);
      ctx.restore();
    }
    for (const p of this.popups) {
      ctx.globalAlpha = Math.min(1, p.life * 4);
      ctx.textAlign = "center";
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#101326";
      if (p.headline) {
        ctx.font = `900 ${Math.max(13, this.cell * .54)}px system-ui`;
        ctx.fillStyle = "#a7ffdf";
        ctx.strokeText(p.headline, p.x, p.y);
        ctx.fillText(p.headline, p.x, p.y);
      }
      ctx.font = `850 ${Math.max(12, this.cell * (p.headline ? .43 : .32))}px system-ui`;
      ctx.fillStyle = "#ffe5a8";
      const y = p.y + (p.headline ? this.cell * .51 : 0);
      ctx.strokeText(p.points, p.x, y);
      ctx.fillText(p.points, p.x, y);
    }
    ctx.globalAlpha = 1;
  }
}
