import { BOARD, PALETTE } from './config.js';

const TAU = Math.PI * 2;
const { x: CX, y: CY, orbit: ORBIT, tile: TILE } = BOARD;
const FONT = 'system-ui, sans-serif';

export function tilePoints(count) {
  return Array.from({ length: count }, (_, index) => {
    const angle = index * TAU / count - Math.PI / 2;
    return { x: CX + Math.cos(angle) * ORBIT, y: CY + Math.sin(angle) * ORBIT };
  });
}

function disk(ctx, x, y, radius, fill) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function ring(ctx, x, y, radius, color, width = 1, from = 0, to = TAU) {
  ctx.beginPath();
  ctx.arc(x, y, radius, from, to);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function linear(ctx, x, y, x2, y2, stops) {
  const gradient = ctx.createLinearGradient(x, y, x2, y2);
  stops.forEach(([offset, color]) => gradient.addColorStop(offset, color));
  return gradient;
}

function bloom(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, '#ffffff00');
  disk(ctx, x, y, radius, gradient);
}

function spark(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + 1, y - 1, x + size, y);
  ctx.quadraticCurveTo(x + 1, y + 1, x, y + size);
  ctx.quadraticCurveTo(x - 1, y + 1, x - size, y);
  ctx.quadraticCurveTo(x - 1, y - 1, x, y - size);
  ctx.fillStyle = color;
  ctx.fill();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.bg = new Image();
    this.bg.onload = () => this.paintBackdrop();
    this.bg.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.particles = [];
    this.popups = [];
    this.clock = 0;
    this.flash = 0;
    this.shake = 0;
    this.guide = [];
  }

  resize(width, height, dpr) {
    this.width = width;
    this.height = height;
    this.fit = Math.min(width / BOARD.width, height / BOARD.height);
    this.left = (width - BOARD.width * this.fit) / 2;
    this.top = (height - BOARD.height * this.fit) / 2;
    this.dpr = dpr;
    this.canvas.width = this.backdrop.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = this.backdrop.height = Math.max(1, Math.round(height * dpr));
    this.paintBackdrop();
    return this.fit;
  }

  point(x, y) {
    return { x: (x - this.left) / this.fit, y: (y - this.top) / this.fit };
  }

  paintBackdrop() {
    if (!this.width || !this.height) return;
    const ctx = this.backdrop.getContext('2d');
    const { width, height } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = linear(ctx, 0, 0, width * .65, height, [
      [0, '#f5e7dc'], [.39, '#fcf3e7'], [.7, '#d6e0ec'], [1, '#c6b3df'],
    ]);
    ctx.fillRect(0, 0, width + 1, height + 1);
    if (this.bg.complete && this.bg.naturalWidth) {
      const scale = Math.max(width / this.bg.naturalWidth, height / this.bg.naturalHeight);
      const w = this.bg.naturalWidth * scale;
      const h = this.bg.naturalHeight * scale;
      ctx.globalAlpha = .73;
      ctx.drawImage(this.bg, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    bloom(ctx, width * .5, height * .3, Math.max(220, width * .38), '#fff6dfcc');
    bloom(ctx, width * .11, height * .86, Math.max(160, width * .32), '#d4bded8c');
    bloom(ctx, width * .95, height * .65, Math.max(160, width * .32), '#b0d2ee85');
  }

  reset(stage) {
    this.flash = this.shake = 0;
    this.popups.length = this.particles.length = 0;
    this.nodes = tilePoints(stage.letters.length);
    const sample = [...stage.words][0];
    this.guide = [];
    for (const letter of sample || '') {
      this.guide.push(stage.letters.findIndex((tile, i) => tile === letter && !this.guide.includes(i)));
    }
  }

  event(event) {
    if (event.type === 'reject') this.shake = 1;
    if (event.type !== 'word' && event.type !== 'win') return;
    const origin = this.nodes[event.index] || { x: CX, y: CY };
    this.flash = 1;
    if (event.type === 'word') {
      this.popups.push({ x: CX, y: CY - 40, life: 1, text: '+' + event.points, combo: event.combo });
      if (event.goal) this.shake = .4;
    }
    if (this.reduced.matches) return;
    for (let i = 0; i < (event.type === 'win' ? 42 : 22); i++) {
      const angle = Math.random() * TAU;
      const speed = 38 + Math.random() * 170;
      this.particles.push({
        ...origin, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life: .38 + Math.random() * .55, size: 1.4 + Math.random() * 3.3,
        color: [PALETTE.gold, PALETTE.cream, PALETTE.lilac, PALETTE.mint][i % 4],
      });
    }
  }

  draw(game, dt, pointer) {
    this.clock += dt;
    this.flash = Math.max(0, this.flash - dt * 2.5);
    this.shake = Math.max(0, this.shake - dt * 7);
    const ctx = this.ctx;
    ctx.resetTransform();
    ctx.drawImage(this.backdrop, 0, 0);
    const scale = this.dpr * this.fit;
    ctx.setTransform(scale, 0, 0, scale, this.left * this.dpr, this.top * this.dpr);
    this.ornaments(ctx);
    ctx.save();
    if (!this.reduced.matches) ctx.translate(Math.sin(this.clock * 112) * this.shake * 6, 0);
    this.wheel(ctx, game, pointer);
    ctx.restore();
    this.effects(ctx, dt);
  }

  ornaments(ctx) {
    const time = this.reduced.matches ? 0 : this.clock;
    const halfWidth = this.width / this.fit / 2;
    for (const [rx, ry, angle] of [[181, 167, -.1], [192, 147, -.42], [232, 154, .44]]) {
      ctx.beginPath();
      ctx.ellipse(CX, CY + 8, rx, ry, angle, 0, TAU);
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#fffdf6a8';
      ctx.stroke();
    }
    const reach = Math.min(halfWidth - 20, 520);
    for (let i = 0; i < 42; i++) {
      const side = i % 2 ? -1 : 1;
      const x = CX + side * (145 + Math.max(0, reach - 145) * ((i * 29 % 43) / 42));
      const y = 53 + (i * 83 % 687) + Math.sin(time * .75 + i) * 8;
      ctx.globalAlpha = .52 + Math.sin(time + i * 2) * .27;
      if (i % 4 === 0) spark(ctx, x, y, 3 + i % 7, '#fffdf3');
      else disk(ctx, x, y, 1 + i % 3 * .35, i % 3 ? '#fff9e8' : '#a487c5');
    }
    ctx.globalAlpha = 1;
    spark(ctx, 49, 291, 12, '#fff8e9');
    spark(ctx, 342, 516, 13, '#fff8e9');
    spark(ctx, 66, 545, 6, '#fff8e9');
    spark(ctx, 331, 270, 6, '#fff8e9');
  }

  wheel(ctx, game, pointer) {
    const title = game.phase === 'ready';
    const time = this.reduced.matches ? 0 : this.clock;
    const demoStep = Math.floor(time * 2.2) % (this.guide.length + 4);
    const path = title ? this.guide.slice(0, this.reduced.matches ? 2 : demoStep) : game.path;
    bloom(ctx, CX, CY + 43, 184, '#51338369');
    ctx.save();
    ctx.shadowColor = '#39267170';
    ctx.shadowBlur = 30 * this.fit * this.dpr;
    ctx.shadowOffsetY = 15 * this.fit * this.dpr;
    disk(ctx, CX, CY + 4, 148, '#4a317a');
    ctx.restore();
    disk(ctx, CX, CY, 149, linear(ctx, 75, 274, 320, 550, [
      [0, '#fff9df'], [.19, '#d3b0ea'], [.54, '#7654b0'], [.79, '#483069'], [1, '#caa9e5'],
    ]));
    disk(ctx, CX, CY, 143, linear(ctx, 106, 275, 288, 531, [
      [0, '#8960ba'], [.25, '#523982'], [.63, '#332251'], [1, '#251d46'],
    ]));
    bloom(ctx, 130, 312, 134, '#c695ff73');
    ring(ctx, CX, CY, 140, '#ead5ff75');
    ring(ctx, CX, CY, 132, '#c298ea30');
    ring(ctx, CX, CY, 71, '#ead5ff35');
    ring(ctx, CX, CY, 65, '#bd93e028');
    ring(ctx, CX, CY, 145, '#fff4d5bb', 2, 3.53, 5.15);
    ring(ctx, CX, CY, 144, '#be91fa8c', 2, .74, 2.1);
    if (!title) {
      ring(ctx, CX, CY, 137, game.time <= 8 ? PALETTE.rose : PALETTE.gold, 2, -Math.PI / 2, -Math.PI / 2 + TAU * game.time / game.stage.seconds);
    }

    for (let i = 0; i < 60; i++) {
      const angle = i * TAU / 60 + time * .025;
      const radius = i % 5 ? 126 : 129;
      disk(ctx, CX + Math.cos(angle) * radius, CY + Math.sin(angle) * radius, i % 5 ? .65 : 1.45, '#e7c9fd76');
    }

    if (path.length) {
      ctx.beginPath();
      path.forEach((index, i) => {
        const { x, y } = this.nodes[index];
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      if (pointer && !title) ctx.lineTo(pointer.x, pointer.y);
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.lineWidth = 11;
      ctx.strokeStyle = '#e2b1ff54';
      ctx.stroke();
      ctx.lineWidth = 4;
      ctx.strokeStyle = PALETTE.gold;
      ctx.stroke();
    }

    const word = title ? '' : game.word;
    disk(ctx, CX, CY, 52, '#2c1c4be8');
    ring(ctx, CX, CY, 52, this.flash ? PALETTE.gold : '#b995e480');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (word) {
      ctx.font = '800 ' + (word.length > 4 ? 20 : 25) + 'px ' + FONT;
      ctx.fillStyle = PALETTE.cream;
      ctx.fillText(word, CX, CY - 4, 95);
      ctx.font = '650 10px ' + FONT;
      ctx.fillStyle = PALETTE.gold;
      ctx.fillText(word.length + ' / 6', CX, CY + 19);
    } else {
      spark(ctx, CX, CY - 8, 22 + Math.sin(time * 1.7) * 1.8, PALETTE.gold);
      spark(ctx, CX - 20, CY + 8, 5, '#fff4d5');
      spark(ctx, CX + 21, CY - 19, 5, '#fff4d5');
      ctx.font = '750 9px ' + FONT;
      ctx.fillStyle = '#f5dbff';
      ctx.fillText(title ? '3–6 LETTERS' : game.combo > 1 ? 'COMBO ×' + game.combo : 'SPELL A WORD', CX, CY + 25);
    }
    game.stage.letters.forEach((letter, i) => this.tile(ctx, this.nodes[i], letter, path.includes(i)));
  }

  tile(ctx, { x, y }, letter, active) {
    disk(ctx, x, y + 4, TILE + 1, '#201337b0');
    disk(ctx, x, y, TILE, linear(ctx, x - 13, y - TILE, x + 14, y + TILE,
      active ? [[0, '#fff9d8'], [.52, '#ffe0a3'], [1, '#d19360']] :
        [[0, '#fffef5'], [.52, '#f4e5fb'], [1, '#bfa5dc']]));
    ring(ctx, x, y, TILE - 1, active ? '#ffe9b9' : '#fff8fc');
    ring(ctx, x, y + 1, TILE - 4, '#5f33832b', 1, .35, 2.8);
    ring(ctx, x, y, TILE - 4, '#ffffffbf', 2, 3.64, 5.1);
    ctx.fillStyle = PALETTE.ink;
    ctx.font = '790 30px ' + FONT;
    ctx.fillText(letter, x, y + 1);
  }

  effects(ctx, dt) {
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 150 * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 2.5));
      spark(ctx, p.x, p.y, p.size, p.color);
    }
    this.particles = this.particles.filter(p => p.life > 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const p of this.popups) {
      p.life -= dt;
      if (!this.reduced.matches) p.y -= 39 * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 2));
      ctx.font = '850 24px ' + FONT;
      ctx.strokeStyle = PALETTE.darkViolet;
      ctx.lineWidth = 4;
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = PALETTE.gold;
      ctx.fillText(p.text, p.x, p.y);
      if (p.combo > 1) {
        ctx.font = '800 11px ' + FONT;
        ctx.strokeText('COMBO ×' + p.combo, p.x, p.y + 19);
        ctx.fillText('COMBO ×' + p.combo, p.x, p.y + 19);
      }
    }
    this.popups = this.popups.filter(p => p.life > 0);
    ctx.globalAlpha = 1;
  }
}
