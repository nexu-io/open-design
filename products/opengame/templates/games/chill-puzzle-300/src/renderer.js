import { DIRECTIONS, PALETTES, TITLE_BOARD } from "./config.js";
import { createBoard } from "./game.js";

const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function fillRound(ctx, x, y, w, h, radius, paint) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = paint;
  ctx.fill();
}

function halo(ctx, x, y, radius, color) {
  const paint = ctx.createRadialGradient(x, y, 0, x, y, radius);
  paint.addColorStop(0, color);
  paint.addColorStop(1, "transparent");
  ctx.fillStyle = paint;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

export class Renderer {
  constructor(canvas, slot) {
    this.canvas = canvas;
    this.slot = slot;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.backdrop = document.createElement("canvas");
    this.preview = createBoard(TITLE_BOARD);
    this.reduced = matchMedia("(prefers-reduced-motion: reduce)");
    this.image = new Image();
    this.image.addEventListener("load", () => this.paintBackdrop());
    this.image.src = "./assets/bg.jpg";
    this.time = 0;
    this.reset();
    this.resize();
  }

  reset() {
    this.slides = [];
    this.particles = [];
    this.popups = [];
    this.bump = null;
    this.shake = 0;
    this.hover = null;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.scale = Math.min(window.devicePixelRatio || 1, 2);
    this.width = rect.width;
    this.height = rect.height;
    const width = Math.max(1, Math.round(rect.width * this.scale));
    const height = Math.max(1, Math.round(rect.height * this.scale));
    if (this.canvas.width !== width || this.canvas.height !== height || !this.backdropReady) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.backdrop.width = width;
      this.backdrop.height = height;
      this.paintBackdrop();
    }
    this.updateSlot();
  }

  updateSlot() {
    const slot = this.slot.getBoundingClientRect();
    const canvas = this.canvas.getBoundingClientRect();
    this.bounds = { x: slot.left - canvas.left, y: slot.top - canvas.top, w: slot.width, h: slot.height };
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext("2d", { alpha: false });
    const { width, height } = this.backdrop;
    const paint = ctx.createLinearGradient(0, 0, width * 0.25, height);
    paint.addColorStop(0, "#f5f0dd");
    paint.addColorStop(0.54, "#dcece2");
    paint.addColorStop(1, "#b1d1c8");
    ctx.fillStyle = paint;
    ctx.fillRect(0, 0, width, height);

    if (this.image.naturalWidth) {
      const scale = Math.max(width / this.image.naturalWidth, height / this.image.naturalHeight);
      const imageWidth = this.image.naturalWidth * scale;
      const imageHeight = this.image.naturalHeight * scale;
      ctx.globalAlpha = 0.36;
      ctx.drawImage(this.image, (width - imageWidth) / 2, (height - imageHeight) / 2, imageWidth, imageHeight);
      ctx.globalAlpha = 1;
    }

    const radius = Math.max(width, height) * 0.55;
    halo(ctx, width * 0.49, height * 0.19, radius, "#fff8dfb8");
    halo(ctx, width * 0.20, height * 0.62, radius * 0.76, "#a7e3c1a5");
    halo(ctx, width * 0.89, height * 0.80, radius * 0.73, "#b4c9ee94");

    ctx.fillStyle = "#2d665511";
    const spacing = 17 * this.scale;
    for (let y = spacing / 2; y < height; y += spacing) {
      for (let x = spacing / 2; x < width; x += spacing) {
        ctx.fillRect(x, y, this.scale, this.scale);
      }
    }
    this.backdropReady = true;
  }

  layout(board, title) {
    const { x, y, w, h } = this.bounds;
    const inset = title ? 22 : 15;
    const cell = Math.max(1, Math.min(
      (w - inset * 2) / board.width,
      (h - inset * 2 - 14) / board.height,
      title ? 66 : 96,
    ));
    const width = cell * board.width;
    const height = cell * board.height;
    return { x: x + (w - width) / 2, y: y + (h - height) / 2, width, height, cell, inset };
  }

  cellAt(clientX, clientY, board) {
    const rect = this.canvas.getBoundingClientRect();
    const { x, y, cell } = this.layout(board, false);
    return { x: Math.floor((clientX - rect.left - x) / cell), y: Math.floor((clientY - rect.top - y) / cell) };
  }

  react(event, board, victory) {
    if (event.type === "blocked") {
      this.bump = { piece: event.piece, blocker: event.blocker, age: 0 };
      this.shake = this.reduced.matches ? 0 : 0.18;
    }

    if (event.type !== "clear") return;
    const { piece } = event;
    const { dx, dy, color } = DIRECTIONS[piece.arrow];
    const edge = {
      x: dx < 0 ? -0.55 : dx > 0 ? board.width - 0.45 : piece.x,
      y: dy < 0 ? -0.55 : dy > 0 ? board.height - 0.45 : piece.y,
    };
    if (!this.reduced.matches) {
      this.slides.push({ piece, edge, age: 0 });
      this.burst(edge.x, edge.y, color, 9, 1.3, 0.09);
      if (victory) {
        this.shake = 0.24;
        PALETTES.forEach((_, index) => {
          this.burst(board.width * (index + 1) / 5 - 0.5, board.height / 2, index, 13, 4, 0.15);
        });
      }
    }
    this.popups.push({ age: 0, piece, points: event.points, combo: event.combo });
  }

  burst(x, y, color, count, power, delay) {
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = (0.35 + Math.random()) * power;
      this.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 0.6,
        age: -delay, life: 0.27 + Math.random() * 0.55, size: 0.023 + Math.random() * 0.033,
        color: i % 4 === 0 ? "#fff7dc" : PALETTES[color].spark,
      });
    }
  }

  step(dt, paused) {
    if (paused) return;
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt);
    if (this.bump) {
      this.bump.age += dt;
      if (this.bump.age >= 0.52) this.bump = null;
    }
    for (const slide of this.slides) slide.age += dt;
    for (const popup of this.popups) popup.age += dt;
    for (const particle of this.particles) particle.age += dt;
    this.slides = this.slides.filter(({ age }) => age < 0.25);
    this.popups = this.popups.filter(({ age }) => age < 0.78);
    this.particles = this.particles.filter(({ age, life }) => age < life);
  }

  draw(game, keyboardPiece) {
    const ctx = this.ctx;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, this.width, this.height);

    const title = game.phase === "title";
    const board = title ? this.preview : game.board;
    const layout = this.layout(board, title);
    const motion = this.reduced.matches ? 0 : this.time;
    ctx.save();
    if (this.shake) {
      ctx.translate(Math.sin(this.time * 99) * this.shake * 9, Math.cos(this.time * 74) * this.shake * 6);
    }
    this.drawTray(layout, board);
    if (this.bump) this.drawBlocked(layout);
    for (const piece of board.pieces.values()) {
      this.drawPiece(layout, piece, {
        title, motion,
        hint: game.hint?.piece === piece,
        focus: keyboardPiece === piece,
        hover: this.hover === piece && game.phase === "playing",
      });
    }
    this.drawEffects(layout);
    ctx.restore();
  }

  drawTray({ x, y, width, height, cell, inset }, board) {
    const ctx = this.ctx;
    const left = x - inset;
    const top = y - inset;
    const w = width + inset * 2;
    const h = height + inset * 2;
    const r = Math.min(28, inset * 1.6);
    const glass = ctx.createLinearGradient(left, top, left + w * 0.55, top + h);
    glass.addColorStop(0, "#fbfff1df");
    glass.addColorStop(0.48, "#e3efe1ec");
    glass.addColorStop(1, "#aecfc3eb");

    ctx.save();
    ctx.shadowColor = "#24544740";
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 16;
    fillRound(ctx, left, top + 5, w, h, r, "#84aa9d");
    ctx.restore();
    fillRound(ctx, left, top, w, h, r, glass);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#ffffffb9";
    ctx.stroke();

    fillRound(ctx, x - 4, y - 4, width + 8, height + 8, Math.min(17, cell * 0.29), "#65958228");
    for (let row = 0; row < board.height; row += 1) {
      for (let col = 0; col < board.width; col += 1) {
        const gap = cell * 0.065;
        fillRound(ctx, x + col * cell + gap, y + row * cell + gap, cell - gap * 2, cell - gap * 2,
          cell * 0.19, (row + col) % 2 ? "#f9fff04b" : "#faffef72");
      }
    }
    if (inset > 16) {
      for (const px of [left + 11, left + w - 11]) {
        for (const py of [top + 11, top + h - 11]) {
          ctx.beginPath();
          ctx.arc(px, py, 1.7, 0, TAU);
          ctx.fillStyle = "#5b8c7885";
          ctx.fill();
        }
      }
    }
  }

  drawPiece(layout, piece, options = {}) {
    const { cell } = layout;
    const def = DIRECTIONS[piece.arrow];
    const paint = PALETTES[def.color];
    const ctx = this.ctx;
    const size = cell * (options.title ? 0.84 : 0.87);
    const radius = size * 0.24;
    const depth = size * 0.097;
    const float = options.title && options.motion
      ? Math.sin(options.motion * 1.8 + piece.x * 0.85 + piece.y * 1.14) * cell * 0.045 : 0;
    const nudge = this.bump?.piece === piece && !this.reduced.matches
      ? Math.sin(Math.min(1, this.bump.age / 0.24) * Math.PI * 2) * cell * 0.10 : 0;
    const cx = layout.x + (piece.x + 0.5) * cell + def.dx * nudge;
    const cy = layout.y + (piece.y + 0.5) * cell + def.dy * nudge + float;
    const lift = options.hover ? -1.7 : 0;
    const x = cx - size / 2;
    const y = cy - (size + depth) / 2 + lift;

    ctx.save();
    ctx.globalAlpha = options.alpha ?? 1;
    ctx.shadowColor = "#233e4060";
    ctx.shadowBlur = 5 + cell * 0.095;
    ctx.shadowOffsetY = cell * 0.085;
    fillRound(ctx, x, y + depth, size, size, radius, paint.edge);
    ctx.shadowColor = "transparent";

    const enamel = ctx.createLinearGradient(x, y, x + size * 0.26, y + size);
    enamel.addColorStop(0, paint.light);
    enamel.addColorStop(0.29, paint.light);
    enamel.addColorStop(0.78, paint.face);
    enamel.addColorStop(1, paint.face);
    fillRound(ctx, x, y, size, size, radius, enamel);
    ctx.strokeStyle = "#fffdf280";
    ctx.lineWidth = Math.max(0.6, size * 0.017);
    ctx.stroke();

    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x + size * 0.22, y + size * 0.14);
    ctx.quadraticCurveTo(x + size * 0.31, y + size * 0.09, x + size * 0.58, y + size * 0.10);
    ctx.strokeStyle = "#fffff5a0";
    ctx.lineWidth = Math.max(0.7, size * 0.028);
    ctx.stroke();

    if (options.hint || options.focus || this.bump?.blocker === piece) {
      ctx.beginPath();
      ctx.roundRect(x - 2, y - 2, size + 4, size + depth + 4, radius + 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = this.bump?.blocker === piece ? "#b35a41" : "#215b4f";
      ctx.stroke();
      if (options.hint) {
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = "#fff9d2";
        ctx.stroke();
      }
    }

    ctx.translate(cx, y + size * 0.53);
    ctx.rotate(def.angle);
    const unit = size * 0.20;
    ctx.beginPath();
    ctx.moveTo(-unit, 0);
    ctx.lineTo(unit * 0.95, 0);
    ctx.moveTo(unit * 0.16, -unit * 0.76);
    ctx.lineTo(unit * 0.95, 0);
    ctx.lineTo(unit * 0.16, unit * 0.76);
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(1.5, size * 0.066);
    ctx.strokeStyle = paint.ink;
    ctx.stroke();
    ctx.restore();
  }

  drawBlocked({ x, y, cell }) {
    const { piece, blocker, age } = this.bump;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = Math.max(0, (1 - age / 0.52) * 0.8);
    ctx.strokeStyle = "#aa503c";
    ctx.lineWidth = Math.max(2, cell * 0.055);
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.moveTo(x + (piece.x + 0.5) * cell, y + (piece.y + 0.5) * cell);
    ctx.lineTo(x + (blocker.x + 0.5) * cell, y + (blocker.y + 0.5) * cell);
    ctx.stroke();
    ctx.restore();
  }

  drawEffects(layout) {
    const { x, y, cell } = layout;
    const ctx = this.ctx;
    ctx.save();

    for (const { piece, edge, age } of this.slides) {
      const t = clamp(age / 0.22, 0, 1);
      const progress = t * t;
      const px = piece.x + (edge.x - piece.x) * progress;
      const py = piece.y + (edge.y - piece.y) * progress;
      ctx.beginPath();
      ctx.moveTo(x + (piece.x + 0.5) * cell, y + (piece.y + 0.5) * cell);
      ctx.lineTo(x + (px + 0.5) * cell, y + (py + 0.5) * cell);
      ctx.lineCap = "round";
      ctx.lineWidth = cell * 0.22;
      ctx.strokeStyle = PALETTES[DIRECTIONS[piece.arrow].color].light;
      ctx.globalAlpha = Math.sin(t * Math.PI) * 0.56;
      ctx.stroke();
      this.drawPiece(layout, { ...piece, x: px, y: py }, { alpha: 1 - t ** 3 });
    }

    for (const particle of this.particles) {
      if (particle.age < 0) continue;
      const { age, life, vx, vy, color, size } = particle;
      ctx.globalAlpha = 1 - age / life;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x + (particle.x + 0.5 + vx * age) * cell,
        y + (particle.y + 0.5 + vy * age + age * age * 1.65) * cell,
        Math.max(1, size * cell), 0, TAU);
      ctx.fill();
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    for (const { piece, age, points, combo } of this.popups) {
      const px = x + (piece.x + 0.5) * cell;
      const py = y + (piece.y + 0.24 - (this.reduced.matches ? 0 : age * 1.6)) * cell;
      ctx.globalAlpha = clamp((0.78 - age) * 3.9, 0, 1);
      ctx.font = `800 ${clamp(cell * 0.31, 13, 21)}px system-ui`;
      ctx.strokeStyle = "#f5fff1";
      ctx.lineWidth = 3;
      ctx.fillStyle = "#215747";
      ctx.strokeText(`+${points}`, px, py);
      ctx.fillText(`+${points}`, px, py);
      if (combo >= 3) {
        ctx.font = "800 10px system-ui";
        ctx.strokeText(`${combo}× COMBO`, px, py + 15);
        ctx.fillText(`${combo}× COMBO`, px, py + 15);
      }
    }

    ctx.restore();
  }
}
