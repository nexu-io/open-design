import { COLORS, FIELD, RULES } from './config.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;
const mix = (a, b, t) => a + (b - a) * t;

function randomSeries(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function polygon(ctx, points, fill, stroke, width = 1) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function ellipse(ctx, x, y, rx, ry, fill, stroke, width = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function gradient(ctx, x, y, endX, endY, stops) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  for (const [offset, color] of stops) fill.addColorStop(offset, color);
  return fill;
}

function glow(ctx, x, y, radius, hue) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, hue);
  fill.addColorStop(1, 'transparent');
  return fill;
}

function line(ctx, x, y, xx, yy, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(xx, yy);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function label(ctx, text, x, y, font, color, align = 'center') {
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function metal(ctx, top, bottom, color) {
  return gradient(ctx, 0, top, 0, bottom, [[0, color.bright], [0.18, color.mid], [1, color.deep]]);
}

function tower(ctx, x, y, size, height, color) {
  ctx.save();
  ctx.translate(x, y);
  const p = size;
  polygon(ctx, [[-p, 0], [0, p / 2], [p, 0], [p, -height], [0, -height + p / 2], [-p, -height]],
    metal(ctx, -height - 9, p, color), '#14191b', 1.4);
  polygon(ctx, [[0, p / 2], [p, 0], [p, -height], [0, -height + p / 2]], color.deep);
  line(ctx, -p + 1, -height + 3, -p + 1, -2, '#fff2cf66', 1.1);
  polygon(ctx, [[-p, -height], [0, -height - p / 2], [p, -height], [0, -height + p / 2]], color.bright, '#14191b');
  polygon(ctx, [[-p * 1.17, -height - 2], [0, -height + p * 0.53], [p * 1.17, -height - 2],
    [p * 1.17, -height - 7], [0, -height - 2], [-p * 1.17, -height - 7]], metal(ctx, -height - 9, -height, color), '#14191b');
  polygon(ctx, [[-p * 1.17, -height - 7], [0, -height - p * 0.67 - 7], [p * 1.17, -height - 7],
    [0, -height - 1]], color.mid, color.bright);
  polygon(ctx, [[-p * 0.63, -height - 7], [0, -height - p * 0.38 - 7], [p * 0.63, -height - 7],
    [0, -height - 4]], '#162224');
  ctx.fillStyle = color.bright;
  ctx.globalAlpha = 0.8;
  ctx.fillRect(-p * 0.56, -height * 0.52, Math.max(2, p * 0.24), 4);
  ctx.restore();
}

function castle(ctx, site, time, emphasis, large) {
  const color = COLORS[site.owner];
  const size = { keep: 1.15, fort: 1.03, camp: 0.86 }[site.type];
  ctx.save();
  ctx.translate(site.x, site.y);
  ctx.scale(size * large, size * large);
  ctx.fillStyle = glow(ctx, 0, 1, 69, color.deep + 'e5');
  ctx.fillRect(-70, -69, 140, 140);
  ellipse(ctx, 1, 22, 46, 23, '#070b0e80');
  ellipse(ctx, 0, 10, 43, 27, null, color.mid + '85');
  ellipse(ctx, 0, 10, 50, 32, null, color.bright + (emphasis ? 'df' : '45'), emphasis ? 2 : 1);
  if (emphasis) {
    const pulse = (1 + Math.sin(time * 4)) / 2;
    ellipse(ctx, 0, 10, 55 + pulse * 4, 35 + pulse * 2, null, color.bright + '50', 1.5);
  }
  polygon(ctx, [[-40, 10], [0, 37], [40, 10], [40, 2], [0, 25], [-40, 2]],
    metal(ctx, 5, 37, color), '#13181b', 1.5);
  polygon(ctx, [[-40, 2], [0, -23], [40, 2], [0, 27]], '#212f33', color.mid, 1.4);
  polygon(ctx, [[-29, 2], [0, -16], [29, 2], [0, 20]], color.deep, color.mid);
  tower(ctx, 14, -9, 9, 17, color);
  tower(ctx, -18, 4, 9, site.type === 'fort' ? 29 : 20, color);
  const height = site.type === 'keep' ? 48 : site.type === 'fort' ? 36 : 29;
  tower(ctx, 0, 8, site.type === 'camp' ? 12 : 15, height, color);
  tower(ctx, 19, 9, 8, site.type === 'fort' ? 31 : 18, color);

  const top = -height - 17;
  line(ctx, 0, 8 - height - 7, 0, top, '#e9d4ac', 1.4);
  const wave = Math.sin(time * 5 + site.id) * 2;
  polygon(ctx, [[0, top + 1], [15, top + 3], [23, top + wave], [19, top + 10 + wave], [0, top + 10]], color.bright);
  ellipse(ctx, 0, top, 2, 2, '#fff0c8');

  ctx.beginPath();
  ctx.roundRect(-23, 34, 46, 29, 5);
  ctx.fillStyle = '#10181df5';
  ctx.fill();
  ctx.strokeStyle = color.mid;
  ctx.lineWidth = 1;
  ctx.stroke();
  label(ctx, Math.floor(site.troops), 0, 49, '800 19px system-ui', color.bright);
  if (site.type === 'fort') polygon(ctx, [[29, 44], [34, 48], [31, 54], [26, 54], [23, 48]], color.mid);
  ctx.restore();
}

function makeGround(index) {
  const layer = document.createElement('canvas');
  layer.width = W;
  layer.height = H;
  const ctx = layer.getContext('2d');
  const rand = randomSeries(91 + index * 19);
  polygon(ctx, [[78, 111], [1182, 111], [1247, 312], [1182, 612], [105, 612], [38, 376]], '#151e21de', '#e7c68c3f', 1);
  polygon(ctx, [[103, 132], [1162, 132], [1217, 313], [1160, 588], [124, 588], [65, 378]], '#172629', '#cba36336');
  ctx.save();
  ctx.clip();
  ctx.fillStyle = gradient(ctx, 130, 80, 960, 620, [[0, '#3e4b43'], [0.49, '#202f31'], [1, '#443130']]);
  ctx.fillRect(0, 0, W, H);

  // Seeded relief, contour lines and mineral flecks remain fixed as armies move.
  for (let i = 0; i < 39; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const r = 32 + rand() * 180;
    ctx.fillStyle = glow(ctx, x, y, r, rand() > 0.5 ? '#d8ab6d35' : '#080f16a8');
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  const drift = index % 3 * 21;
  for (let k = -10; k <= 14; k++) {
    ctx.beginPath();
    for (let y = 96; y <= 620; y += 6) {
      const river = 665 + drift + 72 * Math.sin(y / 105) + 27 * Math.sin(y / 46);
      const x = river + k * 20 + Math.sin(y / 64 + k) * (4 + Math.abs(k) * 1.7);
      if (y === 96) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = k === 0 ? '#496d728a' : Math.abs(k) < 3 ? '#3755556e' : '#e8c1a119';
    ctx.lineWidth = Math.abs(k) < 2 ? 12 : 1;
    ctx.stroke();
  }
  for (let i = 0; i < 64; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const w = 10 + rand() * 57;
    const h = 4 + rand() * 17;
    polygon(ctx, [[x - w, y], [x - w / 3, y - h], [x + w / 6, y - h * 1.6], [x + w, y], [x + 8, y + h * 0.32]],
      '#0f1b1d45', '#dcc18720');
    polygon(ctx, [[x - w, y], [x - w / 3, y - h], [x + w / 6, y - h * 1.6], [x - 2, y - h * 0.25]], '#a38c632c');
  }
  for (let i = 0; i < 3500; i++) {
    const x = rand() * W;
    const y = rand() * H;
    ctx.fillStyle = rand() > 0.49 ? '#e6be8e34' : '#0a0d10aa';
    ctx.fillRect(x, y, 0.7 + rand() * 1.6, 0.7);
  }
  for (let x = 95; x < W; x += 46) {
    for (let y = 138; y < 596; y += 46) {
      line(ctx, x - 2, y, x + 2, y, '#ecd4a141');
      line(ctx, x, y - 2, x, y + 2, '#ecd4a141');
    }
  }
  ctx.restore();
  for (const [x, y] of [[104, 132], [1160, 132], [1160, 589], [122, 589]]) {
    ellipse(ctx, x, y, 3.5, 3.5, '#e7ba76');
    ellipse(ctx, x, y, 8, 8, null, '#e7ba7655');
  }
  return layer;
}

function route(ctx, a, b, mode, time) {
  const active = mode !== 'idle';
  const color = mode === 'selected' ? '#7df7d9' : mode === 'friendly' ? '#56a494' : '#d1ad76';
  line(ctx, a.x, a.y + 10, b.x, b.y + 10, '#0e171be5', active ? 10 : 8);
  line(ctx, a.x, a.y + 10, b.x, b.y + 10, color + (active ? '83' : '55'), active ? 4 : 3);
  ctx.save();
  ctx.setLineDash([4, 8]);
  ctx.lineDashOffset = mode === 'selected' ? -time * 25 : 0;
  line(ctx, a.x, a.y + 10, b.x, b.y + 10, color + (active ? 'dc' : 'a0'), 1.6);
  ctx.restore();
}

function marching(ctx, a, b, squad, time, preview = false) {
  const color = COLORS[squad.owner];
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const x = mix(a.x, b.x, squad.progress);
  const y = mix(a.y, b.y, squad.progress) + 9;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  for (let i = 0; i < 4; i++) {
    const xx = -i * 9;
    const yy = Math.sin(time * 11 - i) * 2 + (i % 2 ? 4 : -4);
    ellipse(ctx, xx, yy + 2, 9, 5, '#121617b0');
    polygon(ctx, [[xx + 7, yy], [xx - 3, yy + 5], [xx - 6, yy], [xx - 3, yy - 5]], color.mid, color.bright);
  }
  ctx.restore();
  if (!preview) label(ctx, squad.troops, x, y - 16, '800 17px system-ui', color.bright);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.random = randomSeries(7283);
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.groundIndex = -1;
    this.map = { scale: 1, x: 0, y: 0, castleScale: 1 };
  }

  resize() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const bounds = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(bounds.width * dpr));
    this.canvas.height = Math.max(1, Math.round(bounds.height * dpr));
  }

  setView(phase, compact) {
    this.map = phase === 'title' && !compact
      ? { scale: 0.66, x: 414, y: 125, castleScale: 1 }
      : compact ? { scale: 1.12, x: -76, y: -25, castleScale: 1.27 }
        : { scale: 1, x: 0, y: 0, castleScale: 1 };
  }

  hit(event, battle) {
    const bounds = this.canvas.getBoundingClientRect();
    const { scale, x, y, castleScale } = this.map;
    const px = ((event.clientX - bounds.left) / bounds.width * W - x) / scale;
    const py = ((event.clientY - bounds.top) / bounds.height * H - y) / scale;
    let best = 64 * castleScale;
    let id = null;
    for (const site of battle.sites) {
      const distance = Math.hypot(site.x - px, (site.y + 2 - py) * 0.85);
      if (distance < best) {
        id = site.id;
        best = distance;
      }
    }
    return id;
  }

  resetEffects() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
  }

  effect(event) {
    const { site, owner, type, points, combo, troops } = event;
    if (!site || !['capture', 'clash', 'reinforce', 'launch'].includes(type)) return;
    const big = type === 'capture';
    const color = COLORS[owner].bright;
    const count = this.reduced ? 0 : big ? 35 : type === 'launch' ? 6 : 14;
    for (let i = 0; i < count; i++) {
      const rad = this.random() * TAU;
      const speed = 22 + this.random() * (big ? 190 : 85);
      this.particles.push({
        x: site.x, y: site.y - 7, vx: Math.cos(rad) * speed, vy: Math.sin(rad) * speed * 0.65,
        life: 0.42 + this.random() * 0.6, color, size: 1 + this.random() * 3.6,
      });
    }
    if (big && !this.reduced) this.shake = 6;
    if (points || type === 'clash' || type === 'reinforce') {
      const words = points ? `+${points}${combo > 1 ? `  /  ${combo}× CHAIN` : ''}`
        : `${type === 'clash' ? '−' : '+'}${troops}`;
      this.popups.push({ x: site.x, y: site.y - 60, words, color, life: points ? 1.65 : 0.95 });
    }
  }

  draw(battle, time, dt, compact) {
    const ctx = this.ctx;
    const title = battle.phase === 'title';
    this.setView(battle.phase, compact);
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, 0, W, H, [[0, '#121c25'], [0.48, '#53372b'], [1, '#111820']]);
    ctx.fillRect(0, 0, W, H);
    if (this.image.naturalWidth) {
      const cover = Math.max(W / this.image.naturalWidth, H / this.image.naturalHeight);
      const w = this.image.naturalWidth * cover;
      const h = this.image.naturalHeight * cover;
      ctx.drawImage(this.image, (W - w) / 2, (H - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, H, [[0, '#090e14c9'], [0.47, '#0d141831'], [1, '#10151dfc']]);
    ctx.fillRect(0, 0, W, H);
    if (title && !compact) {
      ctx.fillStyle = gradient(ctx, 0, 0, W, 0, [[0, '#0b121bf5'], [0.34, '#0c131cce'], [0.72, 'transparent']]);
      ctx.fillRect(0, 0, W, H);
    }
    if (this.groundIndex !== battle.index) {
      this.groundIndex = battle.index;
      this.ground = makeGround(battle.index);
    }
    const anim = this.reduced ? 0 : time;
    this.shake = Math.max(0, this.shake - dt * 21);
    ctx.save();
    ctx.translate(this.map.x + Math.sin(time * 87) * this.shake, this.map.y + Math.cos(time * 72) * this.shake / 2);
    ctx.scale(this.map.scale, this.map.scale);
    ctx.drawImage(this.ground, 0, 0);
    for (const [from, to] of battle.stage.roads) {
      const a = battle.sites[from];
      const b = battle.sites[to];
      const mode = from === battle.selected || to === battle.selected ? 'selected'
        : a.owner === 'player' && b.owner === 'player' ? 'friendly' : 'idle';
      route(ctx, a, b, mode, anim);
    }
    for (const squad of battle.squads) marching(ctx, battle.sites[squad.from], battle.sites[squad.to], squad, anim);
    if (title) {
      for (const [from, to] of battle.stage.roads.slice(0, 3)) {
        const progress = (anim * 0.28 + from * 0.23 + to * 0.29) % 1;
        marching(ctx, battle.sites[from], battle.sites[to], { progress, owner: battle.sites[from].owner }, anim, true);
      }
    }
    for (const site of [...battle.sites].sort((a, b) => a.y - b.y)) {
      castle(ctx, site, anim, site.id === battle.selected || site.id === battle.focus, this.map.castleScale);
    }
    for (const particle of this.particles) {
      particle.life -= dt;
      if (particle.life <= 0) continue;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += dt * 110;
      ctx.globalAlpha = Math.min(1, particle.life * 2);
      ellipse(ctx, particle.x, particle.y, particle.size, particle.size * 0.75, particle.color);
    }
    for (const popup of this.popups) {
      popup.life -= dt;
      if (popup.life <= 0) continue;
      if (!this.reduced) popup.y -= dt * 24;
      ctx.globalAlpha = Math.min(1, popup.life * 2.5);
      ctx.shadowColor = '#070c10';
      ctx.shadowBlur = 8;
      label(ctx, popup.words, popup.x, popup.y, '850 24px system-ui', popup.color);
    }
    ctx.restore();
    this.particles = this.particles.filter(particle => particle.life > 0);
    this.popups = this.popups.filter(popup => popup.life > 0);
    ctx.globalAlpha = 1;

    if (!this.reduced) {
      for (let i = 0; i < 34; i++) {
        const x = (i * 213.4 + time * (4 + i % 8)) % W;
        const y = H - (i * 97 + time * (7 + i % 13)) % H;
        ctx.globalAlpha = 0.24 + Math.sin(time + i) * 0.17;
        ellipse(ctx, x, y, 0.8 + i % 3 * 0.4, 0.8 + i % 3 * 0.4, '#ffce90');
      }
      ctx.globalAlpha = 1;
    }
  }
}

export function siteLabel(site) {
  return `${RULES.sites[site.type].name} ${site.id + 1}`;
}
