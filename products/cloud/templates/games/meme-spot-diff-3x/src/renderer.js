import { ART, SPOTS } from './config.js';
import { createArt } from './illustrations.js';

const LIME = '#e8fa81';
const CREAM = '#fff7de';
const PINK = '#ff9ab4';
const INK = '#231832';
const TAU = Math.PI * 2;

export class Renderer {
  constructor(canvas, boards) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.boards = boards;
    this.panels = [];
    this.stageIndex = -1;
    this.effects = [];
    this.clock = 0;
    this.shake = 0;
    this.cursor = null;
    this.motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
  }

  measure() {
    const base = this.canvas.getBoundingClientRect();
    this.width = base.width;
    this.height = base.height;
    if (!this.width || !this.height) return;
    this.panels = this.boards.map(board => {
      const rect = board.getBoundingClientRect();
      return { x: rect.x - base.x, y: rect.y - base.y, w: rect.width, h: rect.height };
    });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(this.width * dpr);
    const height = Math.round(this.height * dpr);
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    this.ctx.setTransform(width / this.width, 0, 0, height / this.height, 0, 0);
  }

  project(clientX, clientY) {
    const base = this.canvas.getBoundingClientRect();
    const x = clientX - base.left;
    const y = clientY - base.top;
    const side = this.panels.findIndex(p => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h && p.h > 0);
    if (side === -1) return null;
    const p = this.panels[side];
    return { side, x: (x - p.x) * ART.width / p.w, y: (y - p.y) * ART.height / p.h };
  }

  clear() {
    this.effects.length = 0;
    this.shake = 0;
    this.cursor = null;
  }

  react(event, timed) {
    if (event.kind === 'start' || event.kind === 'ready') this.clear();
    if (event.kind === 'hit') {
      const { x, y } = SPOTS[event.slot];
      const message = event.combo > 1 ? `+${event.points}  ·  ${event.combo}× COMBO` : `+${event.points}`;
      this.effects.push({ side: event.side, x, y, life: .82, caption: message, color: LIME });
      if (this.motion) this.shake = .105;
    }
    if (event.kind === 'miss') {
      this.effects.push({ side: event.side, x: event.x, y: event.y, life: .72, caption: timed ? 'MISS  −3s' : 'TRY AGAIN', color: PINK });
      if (this.motion) this.shake = .17;
    }
  }

  drawBackdrop() {
    const { ctx, width: w, height: h, background } = this;
    const fill = ctx.createLinearGradient(0, 0, w * .5, h);
    fill.addColorStop(0, '#423261');
    fill.addColorStop(.52, '#2d224e');
    fill.addColorStop(1, '#211a39');
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, w, h);
    if (background.complete && background.naturalWidth) {
      const scale = Math.max(w / background.naturalWidth, h / background.naturalHeight);
      const iw = background.naturalWidth * scale;
      const ih = background.naturalHeight * scale;
      ctx.globalAlpha = .24;
      ctx.drawImage(background, (w - iw) / 2, (h - ih) / 2, iw, ih);
      ctx.globalAlpha = 1;
    }
    const glaze = ctx.createLinearGradient(0, 0, 0, h);
    glaze.addColorStop(0, '#211635b5');
    glaze.addColorStop(.4, '#39275425');
    glaze.addColorStop(1, '#1b152eaf');
    ctx.fillStyle = glaze;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#f3ddff20';
    for (let y = 64; y < h; y += 12) {
      for (let x = 7; x < w; x += 12) ctx.fillRect(x, y, 1.2, 1.2);
    }
    for (let i = 0; i < 12; i++) {
      const x = 11 + ((i * 127.7) % Math.max(1, w - 22));
      const y = 58 + ((i * 79 + (this.motion ? this.clock * (6 + i % 4) : 0)) % Math.max(1, h - 68));
      ctx.fillStyle = i % 3 ? '#ead0ff66' : '#effea084';
      ctx.fillRect(x - 2, y, 4, 1);
      ctx.fillRect(x, y - 2, 1, 5);
    }
  }

  drawPanel(panel, side, game) {
    const { ctx } = this;
    const { x, y, w, h } = panel;
    if (w < 5 || h < 5) return;
    const inset = 2;
    const sx = (w - inset * 2) / ART.width;
    const sy = (h - inset * 2) / ART.height;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 13);
    ctx.fillStyle = INK;
    ctx.shadowColor = '#0f0a21ba';
    ctx.shadowOffsetY = 4;
    ctx.shadowBlur = 9;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath();
    ctx.roundRect(x + inset, y + inset, w - inset * 2, h - inset * 2, 11);
    ctx.clip();
    ctx.translate(x + inset, y + inset);
    ctx.scale(sx, sy);
    const shake = this.shake ? Math.sin(this.clock * 120) * this.shake * 19 : 0;
    ctx.drawImage(this.art[side], -Math.abs(shake) + shake, -Math.abs(shake), ART.width + 2 * Math.abs(shake), ART.height + 2 * Math.abs(shake));
    if (game.phase === 'ready' && this.motion) this.shimmer(side);

    for (const id of game.found) this.marker(SPOTS[id], false);
    if (game.hintSpot) this.marker(SPOTS[game.hintSpot], true);
    if (game.phase === 'playing' && this.cursor?.side === side) this.crosshair(this.cursor.x, this.cursor.y);
    for (const effect of this.effects) {
      if (effect.side === side) this.burst(effect);
    }
    ctx.restore();
    ctx.beginPath();
    ctx.roundRect(x + .6, y + .6, w - 1.2, h - 1.2, 12);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = side ? '#f5eeffa6' : '#fff4deab';
    ctx.stroke();
  }

  shimmer(side) {
    const { ctx } = this;
    const phase = (this.clock + side * .85) % 5.6;
    if (phase >= 1.45) return;
    const x = phase * 345 - 110;
    ctx.save();
    ctx.transform(1, 0, -.55, 1, 0, 0);
    const light = ctx.createLinearGradient(x, 0, x + 76, 0);
    light.addColorStop(0, '#fff8df00');
    light.addColorStop(.5, '#fff8df30');
    light.addColorStop(1, '#fff8df00');
    ctx.fillStyle = light;
    ctx.fillRect(x, 0, 76, ART.height);
    ctx.restore();
  }

  marker(spot, hint) {
    const { ctx } = this;
    const { x, y, rx, ry } = spot;
    const pulse = hint && this.motion ? Math.sin(this.clock * 11) * 3 : 0;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(x, y, rx + 2 + pulse, ry + 1 + pulse, 0, 0, TAU);
    if (hint) ctx.setLineDash([4, 4]);
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#2e204da0';
    ctx.stroke();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = hint ? CREAM : LIME;
    ctx.stroke();
    ctx.setLineDash([]);
    if (!hint) {
      const bx = x + rx * .73;
      const by = y - ry * .72;
      ctx.beginPath();
      ctx.arc(bx, by, 8, 0, TAU);
      ctx.fillStyle = LIME;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(bx - 3.3, by);
      ctx.lineTo(bx - .8, by + 2.5);
      ctx.lineTo(bx + 3.7, by - 2.8);
      ctx.lineWidth = 1.9;
      ctx.stroke();
    }
    ctx.restore();
  }

  crosshair(x, y) {
    const { ctx } = this;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, TAU);
    ctx.moveTo(x - 12, y);
    ctx.lineTo(x + 12, y);
    ctx.moveTo(x, y - 12);
    ctx.lineTo(x, y + 12);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4.2;
    ctx.stroke();
    ctx.strokeStyle = CREAM;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  burst({ x, y, life, caption, color }) {
    const { ctx } = this;
    const t = Math.max(0, 1 - life / .82);
    ctx.save();
    ctx.globalAlpha = Math.min(1, life * 5);
    if (this.motion) {
      for (let i = 0; i < 12; i++) {
        const radius = 7 + t * (20 + i % 5 * 8);
        const angle = i * TAU / 12;
        const px = x + Math.cos(angle) * radius;
        const py = y + Math.sin(angle) * radius + 20 * t * t;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(angle + t * 3);
        ctx.fillStyle = i % 2 ? color : CREAM;
        ctx.fillRect(-1.6, -1.2, 3.2, 2.4 + i % 4);
        ctx.restore();
      }
    }
    ctx.font = '950 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tx = Math.max(63, Math.min(ART.width - 63, x));
    const ty = Math.max(16, y - 14 - (this.motion ? 20 * t : 0));
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.4;
    ctx.lineJoin = 'round';
    ctx.strokeText(caption, tx, ty);
    ctx.fillStyle = color;
    ctx.fillText(caption, tx, ty);
    ctx.restore();
  }

  draw(game, dt) {
    if (!this.width || !this.height) return;
    if (this.stageIndex !== game.stageIndex) {
      this.stageIndex = game.stageIndex;
      this.art = [false, true].map(remix => createArt(game.stage, this.stageIndex, remix));
    }
    if (game.phase !== 'paused') {
      this.clock += dt;
      this.shake = Math.max(0, this.shake - dt);
      for (const effect of this.effects) effect.life -= dt;
      this.effects = this.effects.filter(effect => effect.life > 0);
    }
    this.drawBackdrop();
    this.panels.forEach((panel, side) => this.drawPanel(panel, side, game));
  }
}
