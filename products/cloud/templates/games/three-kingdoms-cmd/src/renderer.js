import { COLORS, FIELD } from './config.js';

const { width: W, height: H, lanes, gates } = FIELD;
const TAU = Math.PI * 2;
const random = seed => { const value = Math.sin(seed * 127.1 + 87.3) * 43758.5453; return value - Math.floor(value); };

function gradient(ctx, y, end, ...colors) {
  const fill = ctx.createLinearGradient(0, y, 0, end);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function shape(ctx, fill, points, stroke, weight = 1) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = weight; ctx.stroke(); }
}

function oval(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, fill, weight, ...points) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.lineWidth = weight;
  ctx.strokeStyle = fill;
  ctx.stroke();
}

function glow(ctx, x, y, radius, color) {
  const halo = ctx.createRadialGradient(x, y, 0, x, y, radius);
  halo.addColorStop(0, color);
  halo.addColorStop(1, 'transparent');
  oval(ctx, x, y, radius, radius, halo);
}

function roof(ctx, x, y, width, side) {
  const colors = side ? COLORS.ally : COLORS.foe;
  const scale = width / 100;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.moveTo(-59, 3);
  ctx.quadraticCurveTo(-35, 1, -26, -19);
  ctx.lineTo(26, -19);
  ctx.quadraticCurveTo(35, 1, 59, 3);
  ctx.quadraticCurveTo(24, 11, 0, 9);
  ctx.quadraticCurveTo(-24, 11, -59, 3);
  ctx.fillStyle = gradient(ctx, -20, 10, colors[1], colors[2], '#11111a');
  ctx.fill();
  ctx.strokeStyle = '#321e23';
  ctx.lineWidth = 2;
  ctx.stroke();
  for (let rib = -4; rib <= 4; rib++) {
    ctx.beginPath();
    ctx.moveTo(rib * 6.1, -17);
    ctx.quadraticCurveTo(rib * 7, -4, rib * 12, 5);
    ctx.strokeStyle = '#ffdfa637';
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }
  line(ctx, '#ffce86b0', 1.35, [-28,-19], [28,-19]);
  line(ctx, '#e2a86a83', 1.1, [-57,3], [-34,6], [0,8], [34,6], [57,3]);
  shape(ctx, COLORS.gold, [[-63,-1],[-56,0],[-52,5],[-58,5]]);
  shape(ctx, COLORS.gold, [[63,-1],[56,0],[52,5],[58,5]]);
  ctx.restore();
}

function keep(ctx, x, y, side) {
  ctx.save();
  ctx.translate(x, y);
  const colors = side ? COLORS.ally : COLORS.foe;
  oval(ctx, 0, 1, 141, 17, '#0d0b13ad');
  shape(ctx, gradient(ctx, -25, 5, '#a38c79', '#41343b', '#15151e'),
    [[-136,-26],[136,-26],[144,-4],[112,6],[-112,6],[-144,-4]], '#1e1925', 2);
  for (let i = -8; i <= 8; i++) {
    ctx.fillStyle = '#d8a67a42';
    ctx.fillRect(i * 15 - 6, -28, 11, 3);
    line(ctx, '#231c2680', 1, [i * 15,-19], [i * 15 - 4,-6]);
  }
  for (const a of [-102, 0, 102]) {
    const tower = a !== 0;
    const w = tower ? 46 : 90;
    const h = tower ? 39 : 57;
    ctx.fillStyle = gradient(ctx, -h - 12, 0, '#b08b68', '#624a47', '#271f2d');
    ctx.fillRect(a - w / 2, -h - 8, w, h + 7);
    for (const offset of [-0.45, -0.23, 0.23, 0.45]) {
      ctx.fillStyle = offset < 0 ? '#2d2429ad' : '#e9b27a64';
      ctx.fillRect(a + offset * w - 1, -h, 3, h - 8);
    }
    const gate = tower ? 9 : 19;
    ctx.beginPath();
    ctx.moveTo(a - gate, 1);
    ctx.lineTo(a - gate, -12);
    ctx.quadraticCurveTo(a - gate, -24 - gate / 3, a, -24 - gate / 3);
    ctx.quadraticCurveTo(a + gate, -24 - gate / 3, a + gate, -12);
    ctx.lineTo(a + gate, 1);
    ctx.fillStyle = gradient(ctx, -32, 1, '#1a131f', '#291821', '#755445');
    ctx.fill();
    ctx.strokeStyle = '#e2a67585';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    roof(ctx, a, -h - 3, w + 10, side);
    if (!tower) {
      ctx.fillStyle = '#61464a';
      ctx.fillRect(-33, -h - 34, 66, 23);
      for (let slat = -2; slat <= 2; slat++) {
        ctx.fillStyle = slat % 2 ? '#e7aa6d' : colors[2];
        ctx.fillRect(slat * 10 - 2, -h - 30, 5, 12);
      }
      roof(ctx, 0, -h - 31, 76, side);
      shape(ctx, colors[2], [[-12,-h-59],[12,-h-59],[9,-h-43],[0,-h-39],[-9,-h-43]], COLORS.gold);
      shape(ctx, COLORS.gold, [[0,-h-55],[5,-h-51],[0,-h-46],[-5,-h-51]]);
    }
  }
  ctx.restore();
}

function terrace(ctx, x, y, mirror) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(mirror ? -1 : 1, 1);
  shape(ctx, gradient(ctx, -16, 30, '#916953', '#4f3a42', '#282431'),
    [[-11,-13],[8,-14],[22,-2],[12,24],[-23,30],[-23,1]], '#2c2631', 1.4);
  shape(ctx, '#bf896f6b', [[-11,-13],[8,-14],[22,-2],[-2,5],[-23,1]]);
  line(ctx, '#1e2029a3', 1.2, [22,-2], [-2,5], [-6,24], [-23,30]);
  line(ctx, '#c79a775e', 0.8, [8,-13], [-2,-4], [-23,1]);
  line(ctx, '#755641', 2, [0,0], [2,-18], [-3,-28]);
  line(ctx, '#755641', 1.5, [2,-16], [12,-25]);
  for (let i = 0; i < 14; i++) {
    const px = (random(i * 5 + y) - 0.5) * 34 + 3;
    const py = -21 - random(i * 7 + y) * 15;
    oval(ctx, px, py, 4 + random(i + y) * 8, 2.1 + random(i + 81) * 4,
      ['#65454a', '#956053', '#bd795c', '#e4946a9a'][i % 4]);
  }
  ctx.restore();
}

function stoneSeal(ctx) {
  ctx.save();
  ctx.translate(W / 2, 345);
  ctx.scale(1, 0.78);
  for (const radius of [47, 61, 64]) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.strokeStyle = '#dfb6833d';
    ctx.lineWidth = radius === 61 ? 1.4 : 0.7;
    ctx.stroke();
  }
  for (let i = 0; i < 12; i++) {
    ctx.rotate(TAU / 12);
    shape(ctx, '#e9b98940', [[0,-49],[3,-54],[0,-58],[-3,-54]]);
  }
  drawInsignia(ctx, 'zhao', 0, 0, 2.7, '#e6b98342');
  ctx.restore();
}

export function drawInsignia(ctx, name, x, y, scale, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (name === 'archers') {
    ctx.beginPath();
    ctx.moveTo(-10, 11);
    ctx.quadraticCurveTo(-12, -11, 10, -12);
    ctx.lineTo(-10, 11);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    line(ctx, color, 2, [-5,-4], [12,8], [7,8]);
    line(ctx, color, 1.6, [12,8], [11,3]);
  } else if (name === 'siege') {
    shape(ctx, null, [[-12,-5],[12,-5],[9,7],[-9,7]], color, 1.7);
    line(ctx, color, 2, [-11,10], [11,10]);
    line(ctx, color, 2, [-8,1], [9,-11], [15,-11]);
    oval(ctx, -8, 10, 2.8, 2.8, color);
    oval(ctx, 8, 10, 2.8, 2.8, color);
  } else if (name === 'cavalry') {
    shape(ctx, null, [[-9,11],[-6,5],[-10,2],[-7,-7],[-2,-10],[3,-14],[3,-8],[11,-3],[10,2],[4,2],[2,7],[7,11]], color, 1.75);
    line(ctx, color, 1.5, [-10,11], [8,11]);
    oval(ctx, 2, -5, 1.2, 1.2, color);
  } else if (name === 'guan') {
    shape(ctx, color, [[-12,13],[-1,0],[2,-10],[13,-15],[11,-6],[5,0],[1,1],[-10,14]]);
    line(ctx, color, 1.1, [-5,-3], [-7,-8]);
  } else {
    shape(ctx, null, [[0,-14],[4,-3],[13,0],[4,3],[0,14],[-4,3],[-13,0],[-4,-3]], color, 1.8);
    oval(ctx, 0, 0, 2.4, 2.4, color);
  }
  ctx.restore();
}

function formation(ctx, unit, time) {
  const { kind, side, y, lane, id } = unit;
  const x = lanes[lane] + Math.sin(id * 7) * 7;
  const direction = side ? -1 : 1;
  const colors = side ? COLORS.ally : COLORS.foe;
  const bob = Math.sin(time * 10 + id) * (unit.attack > 0.44 ? 0.7 : 1.7);
  ctx.save();
  ctx.translate(x, y);
  oval(ctx, 0, 6, 23, 9, '#0b1018a3');
  if (kind === 'siege') {
    ctx.translate(0, bob * 0.45);
    for (const wheel of [-13, 13]) {
      oval(ctx, wheel, 4, 6, 7, '#231b28');
      oval(ctx, wheel, 3.5, 4, 5, '#917054');
      line(ctx, '#dfad75', 1, [wheel - 2,7], [wheel + 2,0]);
    }
    shape(ctx, gradient(ctx, -14, 9, '#dfb47e', colors[1], colors[2]), [[-12,-11],[12,-11],[15,5],[0,9],[-15,5]], '#2b2134', 1.4);
    line(ctx, '#f6dba0', 3, [0,3], [0,direction * 19 - 6]);
    oval(ctx, 0, direction * 18 - 6, 4, 4, '#3d3038');
  } else {
    for (const [offset, depth] of [[-11,1],[11,1],[0,-5]]) {
      ctx.save();
      ctx.translate(offset, depth + bob);
      if (kind === 'cavalry') {
        oval(ctx, 0, 2, 6, 11, '#291d27');
        shape(ctx, '#a88662', [[-4,-4],[-3,-10 * direction],[3,-10 * direction],[5,4],[0,8],[-5,5]]);
        line(ctx, '#221922', 2, [-4,4], [-6,9 + bob]);
        line(ctx, '#221922', 2, [4,2], [5,8 - bob]);
        line(ctx, '#efcd99', 1.3, [5,5], [7,direction * 17]);
      } else {
        line(ctx, '#352028', 2.4, [-2,1], [-4,6 + bob]);
        line(ctx, '#352028', 2.4, [2,1], [4,6 - bob]);
        ctx.beginPath();
        ctx.arc(3, -1, 6, -1.1, 1.1);
        ctx.strokeStyle = '#f5c87f';
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
      shape(ctx, unit.flash ? '#ffeecb' : gradient(ctx, -10, 5, colors[0], colors[1], colors[2]),
        [[-6,-8],[4,-9],[6,-1],[1,5],[-5,2]], '#231f2b', 1);
      oval(ctx, -1, -9, 4, 4, '#e6b281');
      shape(ctx, colors[2], [[-6,-9],[-3,-14],[3,-13],[4,-9],[-1,-10]]);
      line(ctx, colors[0], 1, [-3,-12], [1,-13]);
      ctx.restore();
    }
  }
  if (unit.hp < unit.maxHp) {
    ctx.fillStyle = '#171821';
    ctx.fillRect(-15, -23, 30, 3);
    ctx.fillStyle = colors[0];
    ctx.fillRect(-15, -23, 30 * Math.max(0, unit.hp / unit.maxHp), 2);
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.scene = document.createElement('canvas');
    this.scene.width = W * 2;
    this.scene.height = H * 2;
    this.image = new Image();
    this.image.onload = () => this.paintScene();
    this.image.src = './assets/bg.jpg';
    this.time = 0;
    this.effects = [];
    this.shake = 0;
    this.paintScene();
  }

  paintScene() {
    const ctx = this.scene.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, H, '#282039', '#9d624c', '#362e3e', '#151b24');
    ctx.fillRect(0, 0, W, H);
    const image = this.image;
    if (image.naturalWidth) {
      const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const width = image.naturalWidth * scale;
      const height = image.naturalHeight * scale;
      ctx.drawImage(image, (W - width) / 2, (H - height) / 2, width, height);
    }
    ctx.fillStyle = gradient(ctx, 0, H, '#14122225', '#59404d18', '#29212a61', '#10141d');
    ctx.fillRect(0, 0, W, H);
    glow(ctx, 200, 118, 172, '#f1a75948');
    for (let i = 0; i < 3; i++) {
      const base = 174 + i * 15;
      const ridge = [[-5,base + 85]];
      for (let x = -5; x < W + 55; x += 27) {
        ridge.push([x, base - random(x + i * 28) * 93 + Math.sin(x / 67) * 20]);
      }
      ridge.push([W + 10,base + 87]);
      shape(ctx, gradient(ctx, base - 80, base + 76, '#51405177', '#241c31dc'), ridge, '#d7957580', 0.7);
    }

    shape(ctx, gradient(ctx, 143, 574, '#8b6055', '#6d4e4a', '#4c4147', '#34363f'),
      [[72,150],[348,150],[369,249],[389,389],[409,548],[384,586],[36,586],[11,548],[31,389],[51,249]], '#c69a685e');
    const sideShade = ctx.createLinearGradient(25, 0, 395, 0);
    sideShade.addColorStop(0, '#1a18258c');
    sideShade.addColorStop(0.5, '#ffcf8a14');
    sideShade.addColorStop(1, '#1a18258c');
    shape(ctx, sideShade,
      [[72,150],[348,150],[369,249],[389,389],[409,548],[384,586],[36,586],[11,548],[31,389],[51,249]]);
    for (let row = 0; row < 10; row++) {
      const y = 169 + row * 37;
      const inset = 75 - (y - 150) * 0.15;
      line(ctx, '#241d2a42', 1.3, [inset,y], [W-inset,y]);
      line(ctx, '#dfaa7730', 0.8, [inset,y+1.2], [W-inset,y+1.2]);
      for (let column = -3; column <= 3; column++) {
        const x = 210 + (column + (row % 2) * 0.5) * (36 + row * 1.5);
        if (x > inset + 5 && x < W - inset - 5) {
          line(ctx, '#37273244', 1, [x,y], [x + column * 1.4,y+36]);
        }
      }
    }
    for (let i = 0; i < 240; i++) {
      const y = 157 + random(i + 11) * 400;
      const inset = 74 - (y - 150) * 0.14;
      const x = inset + random(i + 37) * (W - inset * 2);
      const len = 2 + random(i + 71) * 31;
      line(ctx, i % 3 ? '#f0b88318' : '#18182340', 0.5 + random(i) * 1.1, [x,y], [Math.min(W - inset, x + len),y + random(i + 35) - 0.5]);
    }
    for (let y = 178; y < 548; y += 12) {
      const x = 72 - (y - 150) * 0.15;
      for (const px of [x, W - x]) {
        shape(ctx, '#302738', [[px - 8,y - 7],[px + 8,y - 7],[px + 10,y + 3],[px - 10,y + 3]], '#af866057');
        line(ctx, '#dbb58046', 0.85, [px - 7,y - 6], [px + 7,y - 6]);
      }
    }
    for (const x of [157.5, 262.5]) {
      ctx.save();
      ctx.setLineDash([3,8]);
      line(ctx, '#f0cc9b55', 1, [x,165], [x,520]);
      ctx.restore();
    }
    for (const x of lanes) {
      for (let y = 204; y <= 490; y += 93) {
        shape(ctx, '#eac39127', [[x,y-5],[x+3,y],[x,y+5],[x-3,y]]);
      }
    }
    stoneSeal(ctx);
    for (const y of [174, 253, 374, 490, 572]) {
      const x = 59 - (y - 150) * 0.13;
      terrace(ctx, x, y, false);
      terrace(ctx, W - x, y + 10, true);
    }
    keep(ctx, W / 2, gates[0], 0);
    keep(ctx, W / 2, gates[1] + 28, 1);
    const frame = ctx.createLinearGradient(0, 0, W, 0);
    frame.addColorStop(0, '#1314218f');
    frame.addColorStop(0.24, 'transparent');
    frame.addColorStop(0.76, 'transparent');
    frame.addColorStop(1, '#1314218f');
    ctx.fillStyle = frame;
    ctx.fillRect(0, 0, W, H);
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(bounds.width * ratio));
    const height = Math.max(1, Math.round(bounds.height * ratio));
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  }

  consume(events) {
    for (const event of events) {
      const x = lanes[event.lane];
      const { type, y, side } = event;
      const color = type === 'gate' ? '#ffc48c' : side ? COLORS.ally[0] : COLORS.foe[0];
      if (type === 'points') {
        this.effects.push({ type, x, y, age: 0, life: 1.2, points: event.points, combo: event.combo });
        continue;
      }
      if (type === 'guan' || type === 'zhao') {
        this.effects.push({ type, x, y, age: 0, life: 0.56, color });
        this.shake = 6;
      }
      if (type === 'attack' && event.kind === 'archers') {
        this.effects.push({ type: 'arrow', x, y, from: event.from, age: 0, life: 0.22, color });
      }
      if (type === 'gate') this.shake = Math.max(3.5, this.shake);
      const amount = type === 'defeat' || type === 'guan' ? 14 : type === 'attack' ? 3 : 8;
      for (let i = 0; i < amount; i++) {
        this.effects.push({ type: 'spark', x, y, vx: (Math.random() - 0.5) * 105,
          vy: (Math.random() - 0.78) * 115, age: 0, life: 0.24 + Math.random() * 0.45, color });
      }
    }
    if (this.effects.length > 360) this.effects.splice(0, this.effects.length - 360);
  }

  render(game, dt) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 24);
    const ctx = this.ctx;
    const time = this.time;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    ctx.fillStyle = COLORS.ink;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(Math.sin(time * 115) * this.shake, Math.cos(time * 94) * this.shake * 0.48);
    ctx.drawImage(this.scene, 0, 0, W, H);
    const battle = game.phase !== 'title';
    if (battle) {
      const x = lanes[game.lane];
      shape(ctx, gradient(ctx, gates[0], gates[1], '#7bbfab06', '#86ddaa23', '#94e9c337'),
        [[x-45,gates[0]+3],[x+45,gates[0]+3],[x+50,gates[1]],[x-50,gates[1]]]);
      line(ctx, '#b4f4ce8c', 1.4, [x-45,gates[1]], [x+45,gates[1]]);
    }
    for (const [i, y] of [gates[0] - 10, gates[1] + 17].entries()) {
      for (const x of [74, 170, 250, 346]) {
        const flicker = 0.67 + Math.sin(time * 10 + x) * 0.13;
        glow(ctx, x, y, 19 + flicker * 6, '#ff934765');
        oval(ctx, x, y, 2.8, 5 * flicker, '#ffd991');
        oval(ctx, x, y + 1, 1.5, 2, '#fff1b2');
        line(ctx, '#392530', 1.6, [x-2,y+4], [x+2,y+4]);
      }
      const px = i ? 330 : 90;
      const sway = Math.sin(time * 2.7 + i) * 5;
      line(ctx, '#d2a674', 1.5, [px,y-44], [px,y+2]);
      shape(ctx, i ? '#326c67' : '#9a4237', [[px,y-43],[px+19,y-41],[px+17+sway,y-19],[px,y-25]], '#ffd7a06b');
      drawInsignia(ctx, i ? 'zhao' : 'guan', px + 8, y - 33, 0.35, COLORS.gold);
    }
    const units = battle ? game.units : [
      { id: 1, lane: 0, kind: 'cavalry', side: 0, y: 244 + Math.sin(time * 0.8) * 12 },
      { id: 2, lane: 2, kind: 'archers', side: 0, y: 214 + Math.sin(time * 0.9) * 9 },
      { id: 3, lane: 0, kind: 'siege', side: 1, y: 432 + Math.sin(time) * 15 },
      { id: 4, lane: 2, kind: 'cavalry', side: 1, y: 411 + Math.sin(time * 1.1) * 15 },
    ];
    for (const unit of [...units].sort((a, b) => a.y - b.y)) formation(ctx, unit, time);
    for (let i = 0; i < 32; i++) {
      const x = (random(i + 2) * W + Math.sin(time * 0.4 + i) * 16 + W) % W;
      const y = 565 - ((random(i + 80) * 530 + time * (7 + i % 12)) % 530);
      ctx.globalAlpha = 0.26 + Math.sin(time * 3 + i) * 0.2;
      oval(ctx, x, y, i % 6 === 0 ? 1.7 : 0.85, 1.1, i % 3 ? '#ffc174' : '#ffead0');
    }
    ctx.globalAlpha = 1;
    this.drawEffects(dt);
    ctx.restore();
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    for (const effect of this.effects) {
      effect.age += dt;
      if (effect.age >= effect.life) continue;
      const { x, y, age, color, type } = effect;
      const progress = age / effect.life;
      ctx.globalAlpha = 1 - progress;
      if (type === 'spark') {
        oval(ctx, x + effect.vx * age, y + effect.vy * age + 48 * age * age, 2.4 - progress, 1.4, color);
      } else if (type === 'arrow') {
        const tip = effect.from + (y - effect.from) * progress;
        line(ctx, color, 2, [x - 6,tip - Math.sign(y - effect.from) * 19], [x,tip]);
      } else if (type === 'points') {
        ctx.font = 'bold 16px system-ui';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = COLORS.ink;
        ctx.fillStyle = COLORS.gold;
        const label = effect.combo > 1 ? effect.combo + '× COMBO  +' + effect.points : '+' + effect.points;
        ctx.strokeText(label, x, y - 15 - 42 * progress);
        ctx.fillText(label, x, y - 15 - 42 * progress);
      } else if (type === 'guan') {
        ctx.strokeStyle = color;
        ctx.lineWidth = 10 * (1 - progress) + 1;
        ctx.beginPath();
        ctx.ellipse(x + 7, y, 46 + 5 * progress, 165, 0.15, Math.PI * 0.48, Math.PI * 1.48);
        ctx.stroke();
      } else {
        for (const lane of lanes) glow(ctx, lane, 478 - progress * 250, 58, '#b7f4df96');
      }
    }
    ctx.globalAlpha = 1;
    this.effects = this.effects.filter(effect => effect.age < effect.life);
  }
}
