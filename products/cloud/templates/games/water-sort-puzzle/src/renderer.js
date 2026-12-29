import { CAPACITY, PALETTE, POUR } from './config.js';
import { amountToPour, pure } from './game.js';

const TAU = Math.PI * 2;
const clamp = value => Math.min(1, Math.max(0, value));
const mix = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function tubePath(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.closePath();
}

function drawStar(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x + 1, y - 1, x + radius, y);
  ctx.quadraticCurveTo(x + 1, y + 1, x, y + radius);
  ctx.quadraticCurveTo(x - 1, y + 1, x - radius, y);
  ctx.quadraticCurveTo(x - 1, y - 1, x, y - radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function liquidLayers(tube, change = 0, incoming) {
  const layers = [];
  for (const hue of tube) {
    if (layers.at(-1)?.hue === hue) layers.at(-1).volume++;
    else layers.push({ hue, volume: 1 });
  }
  if (change && layers.at(-1)?.hue === (incoming ?? tube.at(-1))) layers.at(-1).volume += change;
  else if (change > 0) layers.push({ hue: incoming, volume: change });
  return layers.filter(({ volume }) => volume > 0.003);
}

function layerHeight(h) { return h * 0.195; }

function drawTube(ctx, { x, y, w, h }, tube, options = {}) {
  const { tilt = 0, lift = 0, change = 0, incoming, time = 0, hot, selected, focused, sealed, hero } = options;
  const left = -w / 2, radius = w * 0.42, lip = w * 0.105;
  if (!tilt) {
    const ground = ctx.createRadialGradient(x, y + h + 5, 0, x, y + h + 5, w * .72);
    ground.addColorStop(0, selected ? '#5b26be44' : '#3526553a');
    ground.addColorStop(1, '#35265500');
    ellipse(ctx, x, y + h + 5, w * .72, w * .22, ground);
  }
  ctx.save();
  ctx.translate(x, y - lift);
  ctx.rotate(tilt);

  if (hot || selected || focused) {
    tubePath(ctx, left - 5, -6, w + 10, h + 14, radius + 4);
    ctx.lineWidth = selected || focused ? 2 : 1.5;
    ctx.strokeStyle = selected || focused ? '#7945da' : '#7a4bdd73';
    if (hot && !selected && !focused) ctx.setLineDash([3, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  tubePath(ctx, left, 0, w, h, radius);
  const shell = ctx.createLinearGradient(left, 0, -left, 0);
  shell.addColorStop(0, '#9c82be8f');
  shell.addColorStop(.14, '#fffdeef7');
  shell.addColorStop(.33, '#fcf7ff8f');
  shell.addColorStop(.67, '#a592c544');
  shell.addColorStop(.9, '#f9f6ffd9');
  shell.addColorStop(1, '#6b549ab0');
  ctx.fillStyle = shell;
  ctx.shadowColor = '#42276328';
  ctx.shadowBlur = w * .18;
  ctx.shadowOffsetY = 3;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  ctx.save();
  const margin = Math.max(2, w * .085);
  const inner = left + margin, right = -inner;
  tubePath(ctx, inner, 1, right - inner, h - margin * .78, radius - margin * .7);
  ctx.clip();
  const layers = liquidLayers(tube, change, incoming);
  let base = h - margin * .65;
  layers.forEach(({ hue, volume }, index) => {
    const color = PALETTE[hue];
    const top = base - layerHeight(h) * volume;
    const ripple = index === layers.length - 1 ? Math.sin(time * 3.8 + x * .07) * h * .009 : 0;
    const slosh = Math.sin(tilt) * -w * .27;
    const shine = ctx.createLinearGradient(inner, 0, right, 0);
    shine.addColorStop(0, color.dark);
    shine.addColorStop(.22, color.body);
    shine.addColorStop(.48, color.body);
    shine.addColorStop(.82, color.dark);
    shine.addColorStop(1, color.body);
    ctx.beginPath();
    ctx.moveTo(inner, top - slosh);
    ctx.bezierCurveTo(inner * .45, top + lip * .75 + ripple, right * .48, top - lip * .5 - ripple, right, top + slosh);
    ctx.lineTo(right, base + slosh + lip + 1);
    ctx.lineTo(inner, base - slosh + lip + 1);
    ctx.closePath();
    ctx.fillStyle = shine;
    ctx.fill();
    ctx.globalAlpha = .72;
    ctx.strokeStyle = color.light;
    ctx.lineWidth = Math.max(1, w * .038);
    ctx.beginPath();
    ctx.moveTo(inner, top - slosh);
    ctx.bezierCurveTo(inner * .45, top + lip * .75 + ripple, right * .48, top - lip * .5 - ripple, right, top + slosh);
    ctx.stroke();
    ctx.globalAlpha = 1;
    base = top;
  });

  const glint = ctx.createLinearGradient(inner, 0, right, 0);
  glint.addColorStop(0, '#fff0');
  glint.addColorStop(.18, '#fff9');
  glint.addColorStop(.28, '#fff1');
  glint.addColorStop(.72, '#fff0');
  glint.addColorStop(.94, '#fffc');
  glint.addColorStop(1, '#fff0');
  ctx.fillStyle = glint;
  ctx.fillRect(inner, lip, right - inner, h);
  for (let i = 0; i < (hero ? 9 : 4); i++) {
    const depth = ((i * .313 + time * .085) % 1) * (h - base);
    const bx = Math.sin(i * 17.2 + x) * w * .27;
    if (depth > lip + 1) ellipse(ctx, bx, h - depth, w * (.018 + i % 3 * .009), w * (.018 + i % 3 * .009), '#fff9');
  }
  ctx.restore();

  tubePath(ctx, left, 0, w, h, radius);
  ctx.lineWidth = Math.max(1, w * .023);
  ctx.strokeStyle = '#5e478464';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(left + margin * .9, h * .1);
  ctx.lineTo(left + margin * .9, h * .68);
  ctx.lineWidth = Math.max(1.5, w * .046);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#fffcecf0';
  ctx.stroke();

  ellipse(ctx, 0, 0, w * .52, lip, '#d3c5ee');
  ellipse(ctx, 0, -.35, w * .445, lip * .65, '#7f66a963');
  ctx.beginPath();
  ctx.ellipse(0, -1, w * .505, lip * .82, 0, Math.PI, TAU);
  ctx.lineWidth = Math.max(1.4, w * .035);
  ctx.strokeStyle = '#fffdf9';
  ctx.stroke();

  if (sealed) {
    ellipse(ctx, 0, h * .43, w * .2, w * .2, '#ffffffdf');
    ctx.beginPath();
    ctx.moveTo(-w * .075, h * .43);
    ctx.lineTo(-w * .018, h * .43 + w * .056);
    ctx.lineTo(w * .09, h * .43 - w * .067);
    ctx.strokeStyle = PALETTE[tube[0]].dark;
    ctx.lineWidth = Math.max(1.5, w * .036);
    ctx.stroke();
  }
  ctx.restore();
}

function positions(rect, count) {
  const rows = Math.ceil(count / 5), span = Math.min(5, Math.ceil(count / rows));
  const gap = Math.min(80, (rect.width - 8) / span);
  const h = Math.max(20, Math.min(130, (rect.height - 14) / rows - 34, gap * 1.9));
  const pitch = h + 39;
  const top = rect.y + (rect.height - (rows - 1) * pitch - h) / 2;
  const result = [];
  for (let row = 0; row < rows; row++) {
    const cols = Math.floor(count / rows) + Number(row < count % rows);
    for (let col = 0; col < cols; col++) result.push({
      x: rect.x + rect.width / 2 + (col - (cols - 1) / 2) * gap,
      y: top + row * pitch, w: Math.min(gap * .64, h * .44), h, hit: gap * .48,
    });
  }
  return result;
}

function drawRack(ctx, geometry) {
  const rows = new Map();
  for (const slot of geometry) {
    const row = rows.get(slot.y);
    if (row) row.push(slot);
    else rows.set(slot.y, [slot]);
  }
  for (const row of rows.values()) {
    const first = row[0], last = row.at(-1);
    const center = (first.x + last.x) / 2, width = (last.x - first.x) / 2 + first.w * .77;
    const bottom = first.y + first.h + 5;
    const color = ctx.createLinearGradient(0, bottom - 7, 0, bottom + 8);
    color.addColorStop(0, '#fffb');
    color.addColorStop(1, '#b49bd84f');
    ellipse(ctx, center, bottom + 3, width, 8, '#9173b727');
    ellipse(ctx, center, bottom, width, 7, color);
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.back = document.createElement('canvas');
    this.bg = new Image();
    this.bg.onload = () => this.paintBackground();
    this.bg.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.geometry = [];
    this.clearEffects();
  }

  clearEffects() {
    this.particles = [];
    this.popups = [];
    this.lifts = [];
    this.reject = null;
    this.shake = 0;
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (this.w === w && this.h === h && this.dpr === dpr) return;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = this.back.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = this.back.height = Math.max(1, Math.round(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.paintBackground();
  }

  paintBackground() {
    if (!this.w || !this.h) return;
    const { w, h, dpr } = this;
    const ctx = this.back.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const base = ctx.createLinearGradient(0, 0, w * .22, h);
    base.addColorStop(0, '#fbf5ed');
    base.addColorStop(.47, '#eeedf9');
    base.addColorStop(1, '#cfbfeb');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    if (this.bg.naturalWidth) {
      const scale = Math.max(w / this.bg.naturalWidth, h / this.bg.naturalHeight);
      const bw = this.bg.naturalWidth * scale, bh = this.bg.naturalHeight * scale;
      ctx.globalAlpha = .63;
      ctx.drawImage(this.bg, (w - bw) / 2, (h - bh) / 2, bw, bh);
      ctx.globalAlpha = 1;
    }
    const tint = ctx.createLinearGradient(0, 0, 0, h);
    tint.addColorStop(0, '#fef4ecb0');
    tint.addColorStop(.48, '#f7f1ff48');
    tint.addColorStop(1, '#dec5f5b0');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#7462962b';
    const center = w / 2;
    for (let x = center % 23; x < w; x += 23) {
      for (let y = 8; y < h; y += 23) ctx.fillRect(x, y, 1, 1);
    }
    if (w > 640) {
      ctx.strokeStyle = '#77629a30';
      ctx.lineWidth = 1;
      for (const direction of [-1, 1]) {
        const x = center + direction * 251;
        ctx.beginPath();
        ctx.moveTo(x, 34);
        ctx.lineTo(x, h - 34);
        ctx.stroke();
      }
    }
  }

  layout(rect, count) { this.geometry = positions(rect, count); }

  hit(x, y) {
    return this.geometry.findIndex(vial =>
      Math.abs(x - vial.x) <= vial.hit && y >= vial.y - 23 && y <= vial.y + vial.h + 14);
  }

  handle(event) {
    const pos = this.geometry[event.index];
    if (event.type === 'reject' && pos) this.reject = { index: event.index, life: .32 };
    if (event.type === 'land' && pos) {
      const ink = PALETTE[event.hue];
      this.burst(pos.x, pos.y + 12, ink, event.completed ? 21 : 9);
      this.popups.push({
        x: pos.x, y: pos.y - 14, life: event.completed ? 1.35 : .95,
        label: event.combo > 1 ? `+${event.points}  ·  ×${event.combo}` : `+${event.points}`,
        color: ink.dark,
      });
      if (event.completed) this.shake = Math.min(4.4, 2.3 + event.combo * .8);
    }
    if (event.type === 'win') this.geometry.forEach((vial, i) =>
      this.burst(vial.x, vial.y + vial.h * .3, PALETTE[i % PALETTE.length], 10));
  }

  burst(x, y, ink, count) {
    if (this.reduced.matches) return;
    for (let i = 0; i < count; i++) this.particles.push({
      x, y, vx: (Math.random() - .5) * 168, vy: -32 - Math.random() * 118,
      life: .37 + Math.random() * .53, radius: 1.3 + Math.random() * 3.5,
      color: i % 3 ? ink.body : ink.light, star: i % 4 === 0,
    });
  }

  drawHero(rect, time, level) {
    const ctx = this.ctx;
    const s = Math.min(rect.width / 350, rect.height / 252, 1.17);
    if (s <= 0) return;
    ctx.save();
    ctx.translate(rect.x + rect.width / 2, rect.y + rect.height * .52);
    ctx.scale(s, s);
    const halo = ctx.createRadialGradient(0, -2, 10, 0, -2, 140);
    halo.addColorStop(0, '#fffdf7ec');
    halo.addColorStop(.65, '#f8eeffcf');
    halo.addColorStop(1, '#efe3ff00');
    ellipse(ctx, 0, -2, 140, 112, halo);
    ctx.strokeStyle = '#8869be45';
    ctx.lineWidth = 1;
    for (const tilt of [-.44, .33]) {
      ctx.beginPath();
      ctx.ellipse(0, -3, 136, 48, tilt, 0, TAU);
      ctx.stroke();
    }
    const shadow = ctx.createRadialGradient(0, 97, 0, 0, 97, 134);
    shadow.addColorStop(0, '#7750a256');
    shadow.addColorStop(1, '#7750a200');
    ellipse(ctx, 0, 97, 134, 29, shadow);
    const pedestal = ctx.createLinearGradient(0, 72, 0, 107);
    pedestal.addColorStop(0, '#a689d3');
    pedestal.addColorStop(1, '#d2bcec');
    ellipse(ctx, 0, 84, 105, 22, pedestal);
    ellipse(ctx, 0, 76, 105, 20, '#f3e8ff');
    ellipse(ctx, 0, 76, 92, 16, '#d9c5f063');
    const shift = level % PALETTE.length;
    const hues = [shift, (shift + 1) % PALETTE.length, (shift + 2) % PALETTE.length];
    const props = [
      { x: -89, y: -55, tilt: -.36, w: 49, h: 130, tube: [hues[0], hues[2], hues[2]] },
      { x: 91, y: -42, tilt: .34, w: 49, h: 120, tube: [hues[0], hues[1], hues[1]] },
      { x: 0, y: -95, tilt: .055, w: 61, h: 160, tube: [hues[2], hues[1], hues[0], hues[0]] },
    ];
    props.forEach((prop, i) => drawTube(ctx, {
      ...prop, y: prop.y + 4 * Math.sin(time * 1.55 + i * 2),
    }, prop.tube, { tilt: prop.tilt, time, hero: true }));
    for (let i = 0; i < 11; i++) {
      const theta = i * TAU / 11 + time * .17;
      const x = Math.cos(theta) * (120 + i % 3 * 8), y = Math.sin(theta * 1.03) * 75 - 11;
      if (i % 3 === 0) drawStar(ctx, x, y, 5 + Math.sin(time * 2 + i) * 2, '#fffdf5');
      else ellipse(ctx, x, y, 2.5, 2.5, i % 2 ? '#ad78ee8f' : '#53c9bc8f');
    }
    ctx.restore();
  }

  drawBoard(game, clock, focused) {
    const { ctx, geometry } = this;
    const { pour, selected, board, phase } = game;
    const src = geometry[pour?.from], dst = geometry[pour?.to];
    let transfer = 0, pose, tilt = 0;
    if (pour && src && dst) {
      const arrival = ease(clamp(pour.time / POUR.approach));
      const back = ease(clamp((pour.time - POUR.approach - pour.transfer) / POUR.settle));
      const travel = arrival * (1 - back);
      transfer = clamp((pour.time - POUR.approach) / pour.transfer);
      const direction = src.x <= dst.x ? 1 : -1;
      const arc = Math.sin(Math.PI * travel) * (this.reduced.matches ? 0 : 19);
      pose = {
        ...src, x: mix(src.x, dst.x - direction * src.w * .21, travel),
        y: mix(src.y, dst.y - Math.max(15, dst.w * .44), travel) - arc,
      };
      tilt = travel * direction * 1.21;
    }
    drawRack(ctx, geometry);
    geometry.forEach((slot, index) => {
      const tube = board[index];
      if (index === pour?.from) return;
      const isSelected = index === selected;
      const keyboard = focused === index && phase === 'playing';
      const hot = selected >= 0 && amountToPour(board, selected, index) > 0;
      const reject = this.reject?.index === index && !this.reduced.matches
        ? Math.sin(this.reject.life * 66) * this.reject.life * 13 : 0;
      drawTube(ctx, { ...slot, x: slot.x + reject }, tube, {
        lift: this.lifts[index] ?? 0, hot, selected: isSelected, focused: keyboard,
        time: clock, sealed: pure(tube), change: index === pour?.to ? transfer * pour.count : 0,
        incoming: pour?.hue,
      });
      if (!tube.length && !(index === pour?.to && transfer)) {
        ctx.fillStyle = hot ? '#6b36c2' : '#75668d';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '700 14px system-ui';
        ctx.fillText('+', slot.x, slot.y + slot.h * .49);
      }
    });

    if (pose) {
      if (transfer > 0 && transfer < 1) {
        const bottom = dst.y + dst.h * .96 - layerHeight(dst.h) * (board[pour.to].length + transfer * pour.count);
        const hue = PALETTE[pour.hue];
        const strength = Math.min(1, transfer * 11, (1 - transfer) * 12);
        ctx.beginPath();
        ctx.moveTo(pose.x, pose.y + 2);
        ctx.quadraticCurveTo(dst.x, dst.y + 3, dst.x, bottom);
        ctx.lineWidth = Math.max(1, dst.w * .13 * strength);
        ctx.lineCap = 'round';
        ctx.strokeStyle = hue.body;
        ctx.stroke();
        ctx.strokeStyle = hue.light;
        ctx.lineWidth *= .36;
        ctx.stroke();
        ellipse(ctx, dst.x, bottom, dst.w * .13 * strength, 2.5, hue.light);
      }
      drawTube(ctx, pose, board[pour.from], {
        tilt, time: clock, lift: this.lifts[pour.from] ?? 0, change: -transfer * pour.count,
      });
    }
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    for (const particle of this.particles) {
      particle.life -= dt;
      if (particle.life <= 0) continue;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 225 * dt;
      ctx.globalAlpha = clamp(particle.life * 3);
      if (particle.star) drawStar(ctx, particle.x, particle.y, particle.radius * 1.55, particle.color);
      else ellipse(ctx, particle.x, particle.y, particle.radius, particle.radius, particle.color);
    }
    for (const label of this.popups) {
      label.life -= dt;
      if (label.life <= 0) continue;
      label.y -= dt * 22;
      ctx.globalAlpha = clamp(label.life * 3);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '800 13px system-ui';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#fff8fd';
      ctx.strokeText(label.label, label.x, label.y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.label, label.x, label.y);
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter(particle => particle.life > 0);
    this.popups = this.popups.filter(popup => popup.life > 0);
  }

  draw(game, dt, clock, heroRect, focused) {
    const { ctx, w, h } = this;
    if (!w || !h) return;
    ctx.drawImage(this.back, 0, 0, w, h);
    const motion = this.reduced.matches ? 0 : clock;
    if (game.phase === 'title') {
      this.drawHero(heroRect, motion, game.level);
      return;
    }
    const activeDt = game.phase === 'paused' ? 0 : dt;
    this.geometry.forEach((slot, i) => {
      const target = i === game.selected ? Math.min(13, slot.h * .14) : 0;
      this.lifts[i] = mix(this.lifts[i] ?? 0, target, this.reduced.matches ? 1 : Math.min(1, activeDt * 18));
    });
    if (this.reject && (this.reject.life -= activeDt) <= 0) this.reject = null;
    this.shake = Math.max(0, this.shake - activeDt * 18);
    ctx.save();
    if (this.shake && !this.reduced.matches) ctx.translate(Math.sin(clock * 130) * this.shake, Math.cos(clock * 105) * this.shake * .45);
    this.drawBoard(game, motion, focused);
    this.drawEffects(activeDt);
    ctx.restore();
  }
}
