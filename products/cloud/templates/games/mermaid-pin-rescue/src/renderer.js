import { FLOW_TIME, MATERIALS, VIEW } from './config.js';
import { pinHandle, pointOnPin } from './game.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;

function gradient(ctx, x, y, endX, endY, ...colors) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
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

function shape(ctx, path, fill, stroke, width = 1) {
  const outline = new Path2D(path);
  ctx.fillStyle = fill;
  ctx.fill(outline);
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.stroke(outline);
  }
}

function line(ctx, x, y, toX, toY, stroke, width) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(toX, toY);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.stroke();
}

function sparkle(ctx, x, y, size, color) {
  shape(ctx, `M ${x} ${y-size} Q ${x+1} ${y-1} ${x+size*.63} ${y} Q ${x+1} ${y+1} ${x} ${y+size} Q ${x-1} ${y+1} ${x-size*.63} ${y} Q ${x-1} ${y-1} ${x} ${y-size}`, color);
}

function bubble(ctx, x, y, radius) {
  ellipse(ctx, x, y, radius, radius, '#c3ffff0c', '#c3ffff76', .85);
  ellipse(ctx, x - radius * .35, y - radius * .42, radius * .28, radius * .15, '#e8ffffc9');
}

function mermaid(ctx, x, y, scale, time, mood = '') {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(Math.sin(time * 1.7) * .055);
  ctx.lineCap = 'round';
  const hair = gradient(ctx, -33, -57, 36, 24, '#f9866f', '#c64168', '#611d58');
  const skin = gradient(ctx, -16, -30, 14, 21, '#ffdbb4', '#f4a784', '#d97475');
  const tail = gradient(ctx, -6, 12, 40, 66, '#b4ffe0', '#39c9b6', '#137d9e');
  const fin = gradient(ctx, 13, 58, 59, 84, '#caffce', '#47d9c2', '#5c9cce');
  shape(ctx, 'M 17 -35 C 39 -47 51 -15 33 4 C 46 19 32 32 14 22 C 3 34 -12 30 -17 21 C -39 33 -52 12 -37 -4 C -52 -21 -42 -55 -18 -56 C -3 -67 16 -54 17 -35 Z', hair, '#692755', 2.3);
  shape(ctx, 'M -13 13 C -8 7 8 6 14 15 C 18 29 24 40 38 45 C 46 48 51 51 50 57 C 33 73 7 60 -2 47 C -9 38 -16 24 -13 13 Z', tail, '#146f82', 2);
  shape(ctx, 'M 40 49 C 46 39 66 37 71 44 C 68 51 56 55 55 57 C 68 59 70 72 66 79 C 59 79 48 70 44 59 Z', fin, '#2c929e', 1.7);
  for (let i = 0; i < 5; i += 1) {
    line(ctx, 48, 55, 56 + i * 2.4, 45 + i * 6.3, '#efffde6e', 1);
  }
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      ellipse(ctx, -3 + row * row * 1.7 + column * 6, 27 + row * 7 + column * .8, 3, 1.2, '#b2ffe895');
    }
  }
  shape(ctx, 'M -9 -9 Q -5 -4 -14 1 Q -22 4 -30 -1 Q -34 -5 -31 -9 Q -27 -12 -23 -7 L -15 -7 Q -11 -12 -9 -9 Z', skin, '#b56672', 1.5);
  shape(ctx, 'M 10 -7 Q 18 -12 22 -21 Q 24 -27 28 -24 Q 32 -21 28 -13 Q 22 0 15 2 Z', skin, '#b56672', 1.5);
  shape(ctx, 'M -7 -13 Q 0 -10 8 -13 Q 11 -6 16 -3 Q 16 6 10 13 Q 1 19 -10 13 Q -16 10 -14 1 Q -10 -4 -7 -13 Z', skin, '#b56672', 1.6);
  shape(ctx, 'M -15 0 Q -10 -7 -2 0 Q 5 -8 14 -3 L 15 4 Q 9 12 -2 5 Q -12 11 -15 0 Z', gradient(ctx, 0, -5, 0, 8, '#e8b2fa', '#a84bc1'), '#88469c', 1.25);
  ellipse(ctx, -2, 2, 2.5, 2.5, '#fff2cf');
  ellipse(ctx, -19, -25, 5, 6.5, skin, '#be7477', 1);
  ellipse(ctx, 20, -25, 5, 6.5, skin, '#be7477', 1);
  shape(ctx, 'M -22 -32 C -21 -57 20 -57 23 -31 L 22 -22 C 20 -9 11 -5 1 -5 C -10 -5 -20 -12 -22 -24 Z', skin, '#b56672', 1.8);
  shape(ctx, 'M -23 -18 C -34 -29 -27 -49 -16 -53 C 0 -62 22 -51 28 -32 C 30 -21 22 -15 20 -14 C 22 -25 15 -28 5 -33 C -5 -38 -9 -45 -9 -46 C -10 -35 -15 -29 -23 -27 Z', hair, '#9e3761', 1.5);
  shape(ctx, 'M -27 -30 C -27 -53 -6 -56 11 -48 C 1 -50 -15 -49 -23 -35 Z', '#ffb193ad');
  shape(ctx, 'M 10 -48 C 26 -43 31 -28 24 -21 C 25 -31 18 -39 10 -48 Z', '#ff9a8e93');
  for (const eye of [-9, 10]) {
    ellipse(ctx, eye, -24, 3.2, 4.7, '#302744');
    ellipse(ctx, eye + 1, -25.4, 1.15, 1.3, '#ffffff');
    ellipse(ctx, eye * 1.45, -17.4, 3.6, 1.8, '#e668817e');
  }
  const mouth = mood === 'loss' ? 'M -4 -11 Q 0 -16 4 -11 Q 0 -13 -4 -11 Z' : 'M -4 -14 Q 0 -12 5 -15 Q 2 -8 -4 -14 Z';
  shape(ctx, mouth, '#953957');
  sparkle(ctx, 24, -42, 8, '#ffe8ad');
  ellipse(ctx, 25, -42, 2.2, 2, '#fff9d7');
  ellipse(ctx, -22, -19, 2.1, 2.2, '#fff1c5');
  ctx.restore();
}

function shark(ctx, x, y, scale, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(Math.sin(time * 3.3) * .1);
  const skin = gradient(ctx, 0, -24, 0, 20, '#c9bbfa', '#7775cb', '#3b3b78');
  shape(ctx, 'M -13 -8 L -27 -19 Q -30 -9 -25 0 Q -30 7 -26 15 L -11 7 C 2 19 26 14 29 4 C 32 -10 7 -15 1 -12 L -3 -24 Q -12 -21 -13 -8 Z', skin, '#39376c', 1.7);
  shape(ctx, 'M -12 6 Q 4 0 28 1 Q 32 9 16 13 Q 1 17 -12 6 Z', '#e2d8fa');
  shape(ctx, 'M 9 4 Q 19 7 26 3 Q 22 12 14 9 Z', '#523a70');
  shape(ctx, 'M 16 6 L 20 6 L 18 9 Z M 21 6 L 24 5 L 23 8 Z', '#fff1f5');
  shape(ctx, 'M -3 3 L 8 4 Q 3 15 -3 15 Z', '#7773c8', '#5d58a2');
  ellipse(ctx, 16, -4, 2.7, 3.1, '#2e284e');
  ellipse(ctx, 16.6, -5.1, .9, .9, '#fffaff');
  ctx.restore();
}

function liquid(ctx, x, y, size, kind, time) {
  const { light, bright, dark } = MATERIALS[kind];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 26, size / 26);
  ctx.shadowColor = bright;
  ctx.shadowBlur = 11;
  const color = gradient(ctx, 0, -23, 0, 27, light, bright, dark);
  const rise = Math.sin(time * 3) * 3;
  shape(ctx, `M 0 -24 C 9 ${-10+rise} 22 -1 21 10 C 20 30 -21 32 -21 11 C -21 0 -9 ${-10-rise} 0 -24 Z`, color, light, 1.1);
  ctx.shadowBlur = 0;
  shape(ctx, 'M -6 -10 Q -18 2 -16 12 Q -14 16 -12 11 Q -13 3 -6 -10 Z', '#ffffffa3');
  if (kind === 'w') {
    bubble(ctx, 9, 12, 4);
    sparkle(ctx, 10, -1, 4, '#e9ffff');
  } else {
    const ember = (time * 13) % 13;
    ellipse(ctx, 8, 14 - ember, 2, 2, '#fff5b8');
    ellipse(ctx, -4, 18 - ember * .7, 3, 2, '#ffc75b');
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.pulledPins = [];
    this.time = 0;
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const density = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(bounds.width * density));
    this.canvas.height = Math.max(1, Math.round(bounds.height * density));
  }

  reset() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.pulledPins.length = 0;
    this.shake = 0;
  }

  effect({ type, node, points, combo, pin }) {
    if (pin && !this.reduced) this.pulledPins.push({ pin, elapsed: 0 });
    const colors = {
      pin: '#ffe5a2', water: '#a7ffff', steam: '#ffd3b9', drain: '#98ffca',
      win: '#fff0a4', loss: '#ff7996', bite: '#dfafff', arrive: '#9ce1eb',
    };
    const color = colors[type];
    if (!color) return;
    const count = this.reduced ? 4 : ({ win: 48, loss: 30, steam: 27, water: 22, drain: 16 }[type] || 8);
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * TAU;
      const speed = 15 + Math.random() * (type === 'win' ? 170 : 92);
      const life = .3 + Math.random() * .65;
      this.particles.push({
        x: node.x, y: node.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 13,
        life, remaining: life, size: 1.2 + Math.random() * 3.8, color, star: index % 3 === 0,
      });
    }
    if (points && type !== 'win') {
      this.popups.push({ x: node.x, y: node.y - 40, life: 1.05, color, text: combo > 1 ? `+${points} · ${combo}× CHAIN` : `+${points}` });
    }
    if (!this.reduced && ['steam', 'loss', 'win'].includes(type)) this.shake = type === 'loss' ? 8 : 4;
  }

  backdrop() {
    const { ctx, bg, time } = this;
    ctx.fillStyle = gradient(ctx, 0, 0, W * .28, H, '#2b9fa5', '#0c697a', '#072e49', '#091c37');
    ctx.fillRect(0, 0, W, H);
    if (bg.naturalWidth) {
      const scale = Math.max(W / bg.naturalWidth, H / bg.naturalHeight);
      const width = bg.naturalWidth * scale;
      const height = bg.naturalHeight * scale;
      ctx.drawImage(bg, (W - width) / 2, (H - height) / 2, width, height);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, H, '#09253f79', '#042c4850', '#06284145', '#081d3cdb');
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(186, 279, 10, 186, 279, 330);
    glow.addColorStop(0, '#6bffff00');
    glow.addColorStop(.55, '#06183500');
    glow.addColorStop(1, '#06143364');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 29; i += 1) {
      const y = H - ((i * 113 + time * (9 + i % 5 * 3)) % (H + 35));
      const x = (i * 113.7) % W + Math.sin(time + i) * 9;
      if (i % 4 === 0) bubble(ctx, x, y, 3 + i % 5);
      else ellipse(ctx, x, y, 1 + (i % 4) * .4, 1 + (i % 4) * .4, '#b8fbf95c');
    }
  }

  titleArt() {
    const { ctx, time } = this;
    const glow = ctx.createRadialGradient(195, 329, 20, 195, 329, 151);
    glow.addColorStop(0, '#8fffe28f');
    glow.addColorStop(.66, '#55eadd4d');
    glow.addColorStop(1, '#43e5e200');
    ellipse(ctx, 195, 329, 151, 151, glow);
    ellipse(ctx, 195, 325, 102, 102, '#2ab4b522', '#c1ffe487');
    ellipse(ctx, 195, 325, 108, 108, null, '#b7f9e833');
    const bob = Math.sin(time * 1.65) * 6;
    ctx.save();
    ctx.shadowColor = '#083f66bc';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 12;
    mermaid(ctx, 181, 311 + bob, 1.53, time);
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = .81;
    shark(ctx, 88, 374 - bob * .45, .63, time);
    ctx.restore();
    liquid(ctx, 293, 277 + bob, 16, 'w', time);
    bubble(ctx, 111, 288 - bob, 9);
    bubble(ctx, 124, 270 - bob, 4);
    bubble(ctx, 283, 384 + bob, 7);
    for (let i = 0; i < 8; i += 1) {
      const angle = i * (TAU / 8) + .2;
      const scale = 3 + (Math.sin(time * 2 + i) + 1) * 1.65;
      sparkle(ctx, 195 + Math.cos(angle) * 113, 325 + Math.sin(angle) * 102, scale, '#fff7cb');
    }
  }

  board(game) {
    const { ctx, time } = this;
    const { level } = game;
    const { left, right } = level.bounds;
    const frame = `M ${left + 34} 139 H ${right - 34} Q ${right - 20} 139 ${right - 12} 151
      L ${right} 167 V 516 L ${right - 19} 537 Q ${right - 26} 544 ${right - 36} 544 H ${left + 36}
      Q ${left + 26} 544 ${left + 19} 537 L ${left} 516 V 167 L ${left + 12} 151 Q ${left + 20} 139 ${left + 34} 139 Z`;
    ctx.save();
    ctx.shadowColor = '#031b37ae';
    ctx.shadowBlur = 21;
    ctx.shadowOffsetY = 11;
    shape(ctx, frame, gradient(ctx, 44, 137, 325, 554, '#246975ef', '#0f455bec', '#0a3048f4'), '#76bab6', 1.15);
    ctx.restore();
    for (const y of [154, 528]) {
      for (const x of [left + 24, right - 24]) ellipse(ctx, x, y, 3, 3, '#92bba8', '#17394e');
    }
    for (let row = 0; row < 7; row += 1) {
      for (let x = left + 25; x < right - 18; x += 58) {
        ellipse(ctx, x, 178 + row * 54, 1.5, 1.5, '#6ac7c73a');
      }
    }
    for (const pin of level.pins) {
      const start = level.nodes[pin.from];
      const end = level.nodes[pin.to];
      const active = game.open.has(pin.id);
      const preferred = active && game.outlet(pin.from)?.id === pin.id;
      line(ctx, start.x, start.y, end.x, end.y, '#082735', 23);
      line(ctx, start.x, start.y, end.x, end.y, active ? '#4998a6' : '#3e818e', 20);
      line(ctx, start.x, start.y, end.x, end.y, active ? '#1d6c80' : '#173e54', 16);
      line(ctx, start.x, start.y, end.x, end.y, active ? '#459eb0' : '#245369', 6);
      const arrow = pointOnPin(level, pin, active ? .5 : .64);
      ctx.save();
      ctx.translate(arrow.x, arrow.y);
      ctx.rotate(Math.atan2(end.y - start.y, end.x - start.x));
      shape(ctx, 'M -3 -4 L 3 0 L -3 4 L -1 0 Z', preferred ? '#bdfff1' : '#9ac8cb');
      ctx.restore();
    }
    for (const node of Object.values(level.nodes)) this.chamber(node, game.contents[node.id], game.phase, time);
    for (const pin of level.pins) {
      if (!game.open.has(pin.id)) this.pin(level, pin, game.index === 0 && game.open.size === 0 && pin.id === 'BE');
    }
    if (game.flow) this.current(level, game.flow);
  }

  chamber(node, content, phase, time) {
    const { ctx } = this;
    const { x, y, kind } = node;
    const material = MATERIALS[content || kind];
    ellipse(ctx, x, y + 3, 36, 36, '#082336');
    ellipse(ctx, x, y, 36, 36, gradient(ctx, x-21, y-34, x+23, y+36, '#9bd7c6', '#3b8291', '#164355'), '#153b4f', 1);
    ellipse(ctx, x, y, 31.5, 31.5, gradient(ctx, x, y-31, x, y+31, '#10354e', '#1a5167', '#194552'), '#0b3548', 2.5);
    if (material) {
      ctx.save();
      ctx.globalAlpha = .28;
      ellipse(ctx, x, y + 7, 27, 23, material.dark);
      ctx.restore();
      ellipse(ctx, x, y, 29, 29, null, material.bright + '6c', 1);
    } else {
      ellipse(ctx, x, y, 20, 20, null, '#52899866');
      ellipse(ctx, x, y, 3, 3, '#6fa7ad91');
    }
    ctx.beginPath();
    ctx.arc(x, y, 28, Math.PI * 1.12, Math.PI * 1.68);
    ctx.strokeStyle = '#b2e0c8a8';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    if (content === 's') shark(ctx, x, y + Math.sin(time * 2) * 2, .8, time);
    if (content === 'w' || content === 'l') liquid(ctx, x, y - 1 + Math.sin(time * 2) * 1.7, 21, content, time);
    if (kind === 'm') mermaid(ctx, x - 3, y - 3 + Math.sin(time * 2) * 1.6, .38, time, phase === 'gameover' ? 'loss' : '');
    if (kind === 'd') {
      ellipse(ctx, x, y, 19, 19, gradient(ctx, x, y-18, x, y+18, '#72d2b3', '#246b72'), '#9bd5b5');
      ellipse(ctx, x, y, 15, 15, '#092f40', '#4b9a92', 1.5);
      for (const shift of [-7, 0, 7]) line(ctx, x + shift, y - 9, x + shift, y + 9, '#6abbab', 2.2);
      line(ctx, x - 11, y, x + 11, y, '#9bdbac', 1.5);
    }
  }

  pin(level, pin, pulse, pull = 0) {
    const { ctx, time } = this;
    const anchor = pinHandle(level, pin);
    const midpoint = pointOnPin(level, pin);
    const end = { x: midpoint.x * 2 - anchor.x, y: midpoint.y * 2 - anchor.y };
    ctx.save();
    if (pull) {
      ctx.globalAlpha = 1 - pull;
      const offset = Math.sin(pull * Math.PI / 2) * 2.6;
      ctx.translate((anchor.x - midpoint.x) * offset, (anchor.y - midpoint.y) * offset);
    }
    if (pulse) ellipse(ctx, anchor.x, anchor.y, 15 + Math.sin(time * 5) * 2, 15 + Math.sin(time * 5) * 2, '#fff2ab30', '#fff0b795');
    line(ctx, end.x, end.y + 2, anchor.x, anchor.y + 2, '#211f34', 9);
    line(ctx, end.x, end.y, anchor.x, anchor.y, '#d58d53', 6);
    line(ctx, end.x, end.y - 1, anchor.x, anchor.y - 1, '#ffe3a1', 2);
    ellipse(ctx, anchor.x, anchor.y + 2, 10.5, 10.5, '#573643');
    ellipse(ctx, anchor.x, anchor.y, 10, 10, gradient(ctx, anchor.x, anchor.y-10, anchor.x, anchor.y+10, '#fff6bc', '#ffd58a', '#bc714c'), '#8b5149', .9);
    ellipse(ctx, anchor.x, anchor.y, 5, 5, '#193e53', '#b17a58');
    ellipse(ctx, anchor.x - 3, anchor.y - 6.2, 2.5, 1, '#ffffe2');
    ctx.restore();
  }

  current(level, flow) {
    const { ctx, time } = this;
    const progress = Math.min(flow.elapsed / FLOW_TIME, 1);
    const point = pointOnPin(level, flow, progress);
    const tail = pointOnPin(level, flow, Math.max(0, progress - .35));
    const tint = MATERIALS[flow.kind].bright;
    line(ctx, tail.x, tail.y, point.x, point.y, tint + '80', 11);
    if (flow.kind === 's') shark(ctx, point.x, point.y, .65, time);
    else liquid(ctx, point.x, point.y, 15, flow.kind, time);
    bubble(ctx, tail.x, tail.y + 3, 3.5);
  }

  draw(game, dt) {
    const { ctx, canvas } = this;
    const effectDt = game.phase === 'paused' ? 0 : dt;
    if (!this.reduced) this.time += effectDt;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    this.backdrop();
    if (game.phase === 'title') {
      this.titleArt();
      return;
    }

    this.shake = Math.max(0, this.shake - effectDt * 20);
    ctx.save();
    ctx.translate(Math.sin(this.time * 93) * this.shake, Math.cos(this.time * 117) * this.shake * .4);
    this.board(game);
    for (const item of this.pulledPins) {
      item.elapsed += effectDt;
      if (item.elapsed < .26) this.pin(game.level, item.pin, false, item.elapsed / .26);
    }
    this.pulledPins = this.pulledPins.filter((item) => item.elapsed < .26);
    for (const item of this.particles) {
      item.remaining -= effectDt;
      if (item.remaining <= 0) continue;
      item.x += item.vx * effectDt;
      item.y += item.vy * effectDt;
      item.vy -= 14 * effectDt;
      ctx.globalAlpha = Math.min(1, item.remaining / item.life);
      if (item.star) sparkle(ctx, item.x, item.y, item.size * 1.6, item.color);
      else ellipse(ctx, item.x, item.y, item.size, item.size, item.color);
    }
    this.particles = this.particles.filter((item) => item.remaining > 0);
    for (const item of this.popups) {
      item.life -= effectDt;
      if (item.life <= 0) continue;
      item.y -= effectDt * 26;
      ctx.globalAlpha = Math.min(1, item.life * 3);
      ctx.textAlign = 'center';
      ctx.font = '800 12px system-ui';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#063246';
      ctx.strokeText(item.text, item.x, item.y);
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, item.x, item.y);
    }
    this.popups = this.popups.filter((item) => item.life > 0);
    ctx.restore();
  }
}
