import { ART_WIDTH, ART_HEIGHT, PALETTE } from './config.js';
import { paintIllustration } from './art.js';

const TAU = Math.PI * 2;
const { paper, bright, coral } = PALETTE;

function rounded(ctx, x, y, w, h, radius) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, radius);
}
function type(ctx, value, x, y, size, color, align = 'left', weight = 800) {
  ctx.font = `${weight} ${size}px system-ui`;
  ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color; ctx.fillText(value, x, y);
}
function ring(ctx, x, y, radius, color, width) {
  ctx.beginPath(); ctx.arc(x, y, radius, 0, TAU);
  ctx.lineWidth = width; ctx.strokeStyle = color; ctx.stroke();
}

export class Renderer {
  panels = [];
  particles = [];
  popups = [];
  elapsed = 0;
  shake = 0;

  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.art = [document.createElement('canvas'), document.createElement('canvas')];
    for (const surface of this.art) {
      surface.width = ART_WIDTH * 2;
      surface.height = ART_HEIGHT * 2;
    }
  }

  layout(title, pad, top, bottom) {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const px = Math.min(2.5, devicePixelRatio || 1);
    const pixelWidth = Math.round(w * px), pixelHeight = Math.round(h * px);
    if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
      this.canvas.width = pixelWidth;
      this.canvas.height = pixelHeight;
    }
    this.width = w; this.height = h; this.px = px;
    const label = 20;
    const gap = title ? 10 : 9;
    const available = bottom - top - gap - label * 2;
    const width = Math.max(1, Math.min(w - pad * 2, available * ART_WIDTH / (2 * ART_HEIGHT)));
    const naturalHeight = width * ART_HEIGHT / ART_WIDTH;
    const height = Math.max(naturalHeight, Math.min(available / 2, naturalHeight * 1.12));
    const y = top + label + Math.max(0, (available - height * 2) * .46);
    this.panels = [0, 1].map(i => ({ x: (w - width) / 2, y: y + i * (height + gap + label), w: width, h: height }));
  }

  artFor(puzzle) {
    if (this.cached === puzzle) return;
    this.cached = puzzle;
    this.art.forEach((surface, index) => {
      const ctx = surface.getContext('2d');
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      paintIllustration(ctx, puzzle, index === 1);
    });
  }

  pointAt(x, y) {
    for (const [panel, r] of this.panels.entries()) {
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        return { x: (x - r.x) / r.w * ART_WIDTH, y: (y - r.y) / r.h * ART_HEIGHT, panel };
      }
    }
    return null;
  }

  effect(event) {
    if (event.type === 'start') {
      this.particles = []; this.popups = []; this.shake = 0;
      return;
    }
    if (event.type !== 'find' && event.type !== 'miss') return;
    const good = event.type === 'find';
    if (!good && !this.reducedMotion.matches) this.shake = .23;
    this.popups.push({ ...event, good, left: .8 });
    if (this.reducedMotion.matches) return;
    const count = good ? 18 : 8;
    for (let i = 0; i < count; i++) {
      const angle = i / count * TAU + Math.random() * .3;
      const speed = 24 + Math.random() * 82;
      this.particles.push({
        x: event.x, y: event.y, panel: event.panel,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        size: 1.3 + Math.random() * 2.4, life: .42 + Math.random() * .25,
        color: good ? [bright, paper, '#fdd477'][i % 3] : coral
      });
    }
  }

  updateEffects(dt) {
    this.elapsed += dt;
    this.shake = Math.max(0, this.shake - dt);
    this.particles = this.particles.filter(p => {
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 100 * dt;
      return p.life > 0;
    });
    this.popups = this.popups.filter(p => (p.left -= dt) > 0);
  }

  backdrop() {
    const { ctx, width: w, height: h, bg } = this;
    const base = ctx.createLinearGradient(0, 0, w * .65, h);
    base.addColorStop(0, '#121a2b'); base.addColorStop(.54, '#29324a'); base.addColorStop(1, '#101724');
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    if (bg.naturalWidth && bg.naturalHeight) {
      const scale = Math.max(w / bg.naturalWidth, h / bg.naturalHeight);
      const bw = bg.naturalWidth * scale, bh = bg.naturalHeight * scale;
      ctx.globalAlpha = .24; ctx.drawImage(bg, (w - bw) / 2, (h - bh) / 2, bw, bh); ctx.globalAlpha = 1;
    }
    const glow = ctx.createRadialGradient(w * .57, h * .4, 0, w * .57, h * .4, h * .61);
    glow.addColorStop(0, '#8c719026'); glow.addColorStop(1, '#101522df');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
    const t = this.reducedMotion.matches ? 0 : this.elapsed;
    for (let i = 0; i < 38; i++) {
      const x = (w + (i * 77.51 + Math.sin(t * .27 + i) * 9) % w) % w;
      const y = (h + (i * 101.92 - t * (1 + i % 3)) % h) % h;
      ctx.fillStyle = i % 4 ? '#d2ddff24' : '#e2f9ad50';
      ctx.fillRect(x, y, i % 4 ? 1 : 2, i % 4 ? 1 : 2);
    }
  }

  draw(game, dt) {
    if (!this.width || !this.height) return;
    const { ctx } = this;
    this.updateEffects(dt);
    ctx.setTransform(this.px, 0, 0, this.px, 0, 0);
    this.backdrop();
    this.artFor(game.puzzle);
    this.panels.forEach((r, index) => {
      const title = game.phase === 'title';
      const markerY = r.y - 11;
      const label = index ? 'PICTURE B' : 'PICTURE A';
      rounded(ctx, r.x, markerY - 7, 17, 14, 4);
      ctx.fillStyle = index ? '#ffa892' : '#dcfa96'; ctx.fill();
      type(ctx, index ? 'B' : 'A', r.x + 8.5, markerY, 9, '#20253b', 'center', 950);
      type(ctx, label, r.x + 23, markerY, 9, '#dbe3ee');
      if (title && index === 0) type(ctx, game.puzzle.chapter.name, r.x + r.w, markerY, 11, paper, 'right');

      ctx.save();
      if (!this.reducedMotion.matches && this.shake) ctx.translate(Math.sin(this.elapsed * 150) * this.shake * 15, 0);
      ctx.shadowColor = '#020510b0'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 5;
      rounded(ctx, r.x, r.y, r.w, r.h, 13);
      ctx.fillStyle = '#f5e3bd'; ctx.fill();
      ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
      ctx.clip(); ctx.drawImage(this.art[index], r.x, r.y, r.w, r.h);
      const gloss = ctx.createLinearGradient(0, r.y, 0, r.y + r.h * .34);
      gloss.addColorStop(0, '#fff3'); gloss.addColorStop(1, '#fff0');
      ctx.fillStyle = gloss; ctx.fillRect(r.x, r.y, r.w, r.h);
      if (!title) this.marks(game, r, index);
      ctx.restore();
      rounded(ctx, r.x + .5, r.y + .5, Math.max(0, r.w - 1), Math.max(0, r.h - 1), 13);
      ctx.strokeStyle = '#ffffd770'; ctx.lineWidth = 1; ctx.stroke();
    });
  }

  marks(game, r, index) {
    const { ctx } = this;
    const px = x => r.x + x / ART_WIDTH * r.w;
    const py = y => r.y + y / ART_HEIGHT * r.h;
    for (const spot of game.puzzle.spots) {
      const x = px(spot.x), y = py(spot.y), radius = spot.radius * r.w / ART_WIDTH + 2;
      if (game.found.has(spot.id)) {
        ring(ctx, x, y, radius, '#17291d', 4.5);
        ring(ctx, x, y, radius, bright, 2.5);
        ctx.beginPath(); ctx.arc(x + radius * .72, y - radius * .72, 6, 0, TAU);
        ctx.fillStyle = bright; ctx.fill();
        ctx.beginPath(); ctx.moveTo(x + radius * .72 - 3, y - radius * .72);
        ctx.lineTo(x + radius * .72 - 1, y - radius * .72 + 2);
        ctx.lineTo(x + radius * .72 + 3, y - radius * .72 - 2);
        ctx.strokeStyle = '#17291d'; ctx.lineWidth = 1.5; ctx.stroke();
      } else if (game.hint?.id === spot.id) {
        const pulse = this.reducedMotion.matches ? 2 : Math.sin(this.elapsed * 8) * 4 + 5;
        ctx.setLineDash([4, 3]); ring(ctx, x, y, radius + pulse, '#26233b', 5);
        ring(ctx, x, y, radius + pulse, paper, 2); ctx.setLineDash([]);
      }
    }
    for (const particle of this.particles) {
      if (particle.panel !== index) continue;
      ctx.globalAlpha = Math.min(1, particle.life * 2.7);
      ctx.fillStyle = particle.color;
      ctx.fillRect(px(particle.x), py(particle.y), particle.size, particle.size);
    }
    for (const p of this.popups) {
      if (p.panel !== index) continue;
      const x = Math.max(r.x + 48, Math.min(r.x + r.w - 48, px(p.x)));
      const rise = this.reducedMotion.matches ? 16 : 12 + (.8 - p.left) * 24;
      const y = Math.max(r.y + 13, py(p.y) - rise);
      const label = p.good ? `+${p.points}${p.combo > 1 ? `  ×${p.combo}` : ''}` : p.cost ? `−${p.cost}s` : 'Try again';
      ctx.globalAlpha = Math.min(1, p.left * 4);
      if (!p.good) ring(ctx, px(p.x), py(p.y), 10, coral, 2);
      rounded(ctx, x - 42, y - 10, 84, 20, 8); ctx.fillStyle = '#152032e8'; ctx.fill();
      type(ctx, label, x, y, 12, p.good ? bright : coral, 'center');
    }
    ctx.globalAlpha = 1;
  }
}
