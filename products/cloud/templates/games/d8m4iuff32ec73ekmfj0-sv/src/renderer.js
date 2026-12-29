import { FILES, PALETTE as P, TIMING } from './config.js';
import { readFen } from './game.js';

const SILHOUETTES = {
  p: 'M32 8 C40 8 44 15 42 22 C41 26 39 28 36 29 C38 36 41 42 46 47 L46 51 H18 V47 C23 42 26 36 28 29 C24 28 21 24 21 19 C21 13 26 8 32 8 Z',
  r: 'M15 10 H23 V18 H28 V10 H36 V18 H41 V10 H49 V27 L43 32 L42 42 L48 49 V52 H16 V49 L22 42 L21 32 L15 27 Z',
  n: 'M19 48 C20 38 26 33 34 28 L31 25 L24 27 L17 33 L11 30 L10 24 L20 14 L24 13 L24 6 L32 10 C44 10 52 21 51 37 L48 51 H17 Z',
  b: 'M32 6 C35 6 38 9 38 12 L37 15 C43 20 46 27 43 32 C40 37 37 38 36 39 C38 44 43 45 47 49 V52 H17 V49 C21 45 26 44 28 39 C24 36 20 34 20 28 C20 24 24 19 27 15 C24 11 27 6 32 6 Z',
  q: 'M12 20 A4 4 0 1 1 16 15 L24 27 L27 14 A4 4 0 1 1 34 13 L40 27 L49 15 A4 4 0 1 1 52 21 L46 40 L47 46 L51 51 H13 L17 46 L18 40 Z',
  k: 'M29 4 H35 V10 H41 V15 H35 V21 C45 14 53 21 52 29 C51 35 46 39 42 41 L44 46 L49 50 V52 H15 V50 L20 46 L22 41 C18 39 13 35 12 29 C11 21 19 14 29 21 V15 H23 V10 H29 Z'
};
const DETAILS = {
  p: 'M25 31 Q32 34 39 31 M23 44 Q32 46 41 44',
  r: 'M17 26 H47 M22 32 H42 M24 42 H40',
  n: 'M26 17 L28 16 M39 15 C47 21 48 29 46 39 M15 26 L18 25 M23 45 H46',
  b: 'M37 19 L31 28 M24 33 Q32 37 40 33 M24 45 Q32 47 40 45',
  q: 'M19 36 Q32 40 45 36 M20 42 Q32 45 44 42',
  k: 'M18 29 C23 28 29 31 32 36 C35 31 41 28 46 29 M22 41 Q32 45 42 41'
};
const DISPLAY = readFen('r3k2r/pp2bppp/2n1q3/3p4/2B1P3/2N2Q2/PPP2PPP/R3K2R w - - 0 1').board;
const BASE = 'M17 48 Q32 50 47 48 L51 52 L53 55 V58 Q32 61 11 58 V55 L13 52 Z';
const linear = (ctx, x, y, x2, y2, colors) => {
  const gradient = ctx.createLinearGradient(x, y, x2, y2);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
};

export class BoardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.boardLayer = document.createElement('canvas');
    this.paths = Object.fromEntries(Object.entries(SILHOUETTES).map(([type, path]) => [type, new Path2D(path)]));
    this.details = Object.fromEntries(Object.entries(DETAILS).map(([type, path]) => [type, new Path2D(path)]));
    this.base = new Path2D(BASE);
    this.art = new Image();
    this.art.addEventListener('load', () => this.paintBackdrop());
    this.art.src = './assets/bg.jpg';
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.particles = [];
    this.popups = [];
    this.time = 0;
    this.shake = 0;
    this.keyboard = -1;
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.width = width;
    this.height = height;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    for (const canvas of [this.canvas, this.backdrop]) {
      canvas.width = Math.max(1, Math.round(width * this.dpr));
      canvas.height = Math.max(1, Math.round(height * this.dpr));
    }
    const probe = document.querySelector('#board-measure');
    const bounds = probe.getBoundingClientRect();
    this.board = { x: bounds.left, y: bounds.top, size: bounds.width, cell: bounds.width / 8 };
    this.paintBackdrop();
    this.paintBoard();
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    const { width: w, height: h, dpr, art } = this;
    if (!(w && h)) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = linear(ctx, 0, 0, w * .7, h, [P.teal, P.night, P.shadow]);
    ctx.fillRect(0, 0, w, h);
    if (art.naturalWidth) {
      const cover = Math.max(w / art.naturalWidth, h / art.naturalHeight);
      const aw = art.naturalWidth * cover;
      const ah = art.naturalHeight * cover;
      ctx.globalAlpha = .45;
      ctx.drawImage(art, (w - aw) / 2, (h - ah) / 2, aw, ah);
      ctx.globalAlpha = 1;
    }
    const glow = ctx.createRadialGradient(w * .48, h * .32, 8, w * .5, h * .48, Math.max(w, h) * .71);
    glow.addColorStop(0, '#244b3b48');
    glow.addColorStop(.58, '#0a2421aa');
    glow.addColorStop(1, '#030e0ef2');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = linear(ctx, 0, 0, 0, h, ['#061815a0', '#0b1d1700', '#061411e8']);
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#e7c58b31';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(22, 48);
    ctx.lineTo(w - 22, 48);
    ctx.stroke();

    ctx.save();
    ctx.translate(w * .5, h * .49);
    ctx.rotate(Math.PI / 4);
    for (const scale of [.81, .93, 1.05]) {
      const side = this.board.size * scale;
      ctx.strokeStyle = '#f4d89d18';
      ctx.strokeRect(-side / 2, -side / 2, side, side);
    }
    ctx.restore();
  }

  paintBoard() {
    const { size, cell } = this.board;
    if (!size) return;
    const rim = 14;
    const span = size + rim * 2;
    this.boardLayer.width = Math.ceil(span * this.dpr);
    this.boardLayer.height = Math.ceil(span * this.dpr);
    const ctx = this.boardLayer.getContext('2d');
    ctx.scale(this.dpr, this.dpr);
    ctx.translate(rim, rim);
    ctx.fillStyle = linear(ctx, 0, -rim, size * .85, size + rim, ['#f0d096', '#aa7742', '#493521', '#b98b54']);
    ctx.beginPath();
    ctx.roundRect(-rim + 2, -rim + 2, span - 4, span - 4, 12);
    ctx.fill();
    ctx.fillStyle = linear(ctx, 0, -9, size, size, ['#213d32', '#101e18', '#2e4c39']);
    ctx.beginPath();
    ctx.roundRect(-9, -9, size + 18, size + 18, 7);
    ctx.fill();
    for (let i = 0; i < 64; i++) {
      const x = (i % 8) * cell;
      const y = Math.floor(i / 8) * cell;
      const light = (i + Math.floor(i / 8)) % 2 === 0;
      ctx.fillStyle = linear(ctx, x, y, x + cell, y + cell, light ? P.light : P.dark);
      ctx.fillRect(x, y, cell + .15, cell + .15);
      ctx.strokeStyle = light ? '#edffe624' : '#daf7dd16';
      ctx.beginPath();
      ctx.moveTo(x + 1, y + cell - 2);
      ctx.lineTo(x + 1, y + 1);
      ctx.lineTo(x + cell - 2, y + 1);
      ctx.stroke();
    }
    ctx.strokeStyle = '#0b1d18';
    ctx.strokeRect(0, 0, size, size);
    ctx.fillStyle = '#ead1a4';
    ctx.font = '600 7px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 8; i++) {
      ctx.fillText(FILES[i], (i + .5) * cell, size + 5);
      ctx.fillText(8 - i, -5, (i + .5) * cell);
    }
  }

  point(square) {
    const { x, y, cell } = this.board;
    return [x + (square % 8 + .5) * cell, y + (Math.floor(square / 8) + .5) * cell];
  }

  hit(x, y) {
    const { x: left, y: top, cell, size } = this.board;
    if (x < left || y < top || x >= left + size || y >= top + size) return -1;
    return Math.floor((y - top) / cell) * 8 + Math.floor((x - left) / cell);
  }

  piece(piece, x, y, size) {
    const ctx = this.ctx;
    const type = piece.toLowerCase();
    const ivory = piece !== type;
    const colors = ivory ? P.ivory : P.ebony;
    ctx.save();
    ctx.translate(x - size / 2, y - size / 2);
    ctx.scale(size / 64, size / 64);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.fillStyle = '#07120d70';
    ctx.beginPath();
    ctx.ellipse(33, 57, 24, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ivory ? '#684c39' : '#0a251e';
    ctx.lineWidth = 1.6;
    ctx.fillStyle = linear(ctx, 13, 9, 49, 58, colors);
    ctx.fill(this.paths[type]);
    ctx.stroke(this.paths[type]);
    ctx.fillStyle = linear(ctx, 0, 47, 0, 60, colors);
    ctx.fill(this.base);
    ctx.stroke(this.base);
    ctx.strokeStyle = ivory ? '#fff9debd' : '#b0d1a6a6';
    ctx.lineWidth = 1.45;
    ctx.stroke(this.details[type]);
    ctx.beginPath();
    ctx.moveTo(16, 54);
    ctx.quadraticCurveTo(31, 57, 48, 53);
    ctx.stroke();
    ctx.restore();
  }

  event(event) {
    if (event.type === 'reset') {
      this.slide = null;
      this.particles = [];
      this.popups = [];
      this.shake = 0;
      this.keyboard = -1;
    }
    if (event.type !== 'move') return;
    const { move, check, mate, points, combo } = event;
    this.slide = { move, progress: 0 };
    if (move.captured || check) {
      const square = move.epCapture ?? move.to;
      this.burst(square, mate ? 35 : move.captured ? 19 : 10, check ? P.gold : '#cde9b6');
      this.shake = this.motion.matches ? 0 : mate ? 8 : move.captured ? 4 : 2;
    }
    const label = [mate ? 'CHECKMATE' : check ? 'CHECK' : '', points ? '+' + points : '',
      move.captured && combo > 1 && points ? '×' + combo : ''].filter(Boolean).join('  ');
    if (label) this.popups.push({ square: move.to, label, age: 0 });
  }

  burst(square, count, color) {
    if (this.motion.matches) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 25 + Math.random() * 120;
      this.particles.push({
        square, x: 0, y: 0, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life: .27 + Math.random() * .56, age: 0, size: 1 + Math.random() * 3, color
      });
    }
  }

  frame(game, dt) {
    const ctx = this.ctx;
    const { dpr, width, height, time, board } = this;
    if (!board.size || !width || !height) return;
    const ready = game.phase === 'ready';
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 36);
    if (this.slide) {
      this.slide.progress += dt / (this.motion.matches ? TIMING.reducedMove : TIMING.move);
      if (this.slide.progress >= 1) this.slide = null;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, width, height);
    if (!this.motion.matches) {
      for (let i = 0; i < 20; i++) {
        const x = board.x - 56 + (board.size + 112) * ((i * .618) % 1) + Math.sin(time * .28 + i) * 8;
        const y = board.y - 65 + (board.size + 130) * ((i * .419 - time * .022 + 1000) % 1);
        ctx.globalAlpha = .17 + .24 * Math.pow(Math.sin(time * .63 + i), 2);
        ctx.fillStyle = P.gold;
        ctx.beginPath();
        ctx.arc(x, y, .8 + i % 3 * .44, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    const { x, y, cell, size } = board;
    ctx.save();
    ctx.translate(Math.sin(time * 87) * this.shake, Math.cos(time * 61) * this.shake * .52);
    ctx.shadowColor = '#0009';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 12;
    ctx.drawImage(this.boardLayer, x - 14, y - 14, size + 28, size + 28);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    const highlight = (square, color, outline) => {
      const [sx, sy] = this.point(square);
      ctx.fillStyle = color;
      ctx.fillRect(sx - cell / 2, sy - cell / 2, cell, cell);
      if (!outline) return;
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2;
      ctx.strokeRect(sx - cell / 2 + 2, sy - cell / 2 + 2, cell - 4, cell - 4);
    };
    if (!ready) {
      if (game.last) {
        highlight(game.last.from, '#ffcf5738');
        highlight(game.last.to, '#ffcf5754');
      }
      if (game.check) highlight(game.position.board.indexOf(game.position.turn === 'w' ? 'K' : 'k'), '#e6535159', P.danger);
      if (game.selected >= 0) highlight(game.selected, '#ffc85c57', P.selection);
      if (this.keyboard >= 0 && game.phase === 'playing') highlight(this.keyboard, '#ffffff10', '#fff4d3');
    }
    const pieces = ready ? DISPLAY : game.position.board;
    pieces.forEach((piece, square) => {
      if (!piece) return;
      let [px, py] = this.point(square);
      const slide = this.slide;
      if (slide?.move.to === square || slide?.move.rookTo === square) {
        const [originX, originY] = this.point(slide.move.to === square ? slide.move.from : slide.move.rookFrom);
        const easing = (1 - slide.progress) ** 3;
        px += (originX - px) * easing;
        py += (originY - py) * easing - Math.sin(slide.progress * Math.PI) * cell * .12;
      }
      if (ready && !this.motion.matches && (square === 34 || square === 21)) py += Math.sin(time * 1.8 + square) * 2.4;
      this.piece(piece, px, py, cell * .91);
    });

    if (!ready) {
      const destinations = new Set();
      for (const move of game.available) {
        if (destinations.has(move.to)) continue;
        destinations.add(move.to);
        const [px, py] = this.point(move.to);
        ctx.beginPath();
        ctx.arc(px, py, move.captured ? cell * .42 : cell * .105, 0, Math.PI * 2);
        if (move.captured) {
          ctx.strokeStyle = P.selection;
          ctx.lineWidth = 2.5;
          ctx.stroke();
        } else {
          ctx.fillStyle = '#fff0b4d9';
          ctx.fill();
        }
      }
    }

    this.particles = this.particles.filter(particle => {
      particle.age += dt;
      if (particle.age >= particle.life) return false;
      const [px, py] = this.point(particle.square);
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 105 * dt;
      ctx.globalAlpha = 1 - particle.age / particle.life;
      ctx.fillStyle = particle.color;
      ctx.fillRect(px + particle.x, py + particle.y, particle.size, particle.size);
      return true;
    });
    this.popups = this.popups.filter(popup => {
      popup.age += dt;
      if (popup.age > 1.25) return false;
      const [px, py] = this.point(popup.square);
      ctx.globalAlpha = Math.min(1, (1.25 - popup.age) * 3);
      ctx.font = '800 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#0a201a';
      ctx.fillStyle = P.gold;
      const pxSafe = Math.max(x + 53, Math.min(x + size - 53, px));
      const labelY = py - 15 - (this.motion.matches ? 0 : popup.age * 26);
      ctx.strokeText(popup.label, pxSafe, labelY);
      ctx.fillText(popup.label, pxSafe, labelY);
      return true;
    });
    ctx.restore();
  }
}
