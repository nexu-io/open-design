import { FIELD, ALLIES, allySlots } from './config.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;
const paths = new Map();

function shape(ctx, data, fill, stroke, width = 1) {
  if (!paths.has(data)) paths.set(data, new Path2D(data));
  const path = paths.get(data);
  if (fill) { ctx.fillStyle = fill; ctx.fill(path); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(path); }
}

function ellipse(ctx, x, y, rx, ry, fill, stroke, width = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}

function gradient(ctx, x, y, x2, y2, stops) {
  const paint = ctx.createLinearGradient(x, y, x2, y2);
  stops.forEach(([offset, color]) => paint.addColorStop(offset, color));
  return paint;
}

function line(ctx, x, y, x2, y2, color, width) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function sprig(ctx, x, y, flip, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(flip * scale, scale);
  shape(ctx, 'M-12 8 Q21 17 43 7 Q74 27 120 16 Q79 33 47 14 Q17 29 -12 17Z', '#291f30');
  shape(ctx, 'M22 15 Q55 6 70 -18 Q61 4 42 15 M65 17 Q85 6 94 -6 M49 15 Q75 27 88 42', null, '#3c2639', 2.6);
  for (let i = 0; i < 26; i++) {
    const px = 10 + (i * 29) % 108;
    const py = Math.sin(i * 4.1) * (11 + i % 14) + 9;
    const r = 2 + (i % 5) * .78;
    ellipse(ctx, px, py, r * 1.35, r, ['#c36176', '#f0999a', '#753f64', '#ffd1b1'][i % 4]);
    if (i % 3 === 0) ellipse(ctx, px + 1, py - 1, r * .45, r * .38, '#ffe5bd');
  }
  ctx.restore();
}

function pagoda(ctx, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = '#442e42';
  ctx.fillRect(-34, -35, 68, 35);
  ctx.fillStyle = '#704450';
  ctx.fillRect(-25, -68, 50, 34);
  ctx.fillRect(-16, -95, 32, 31);
  for (const [ry, rw] of [[-31, 55], [-62, 44], [-91, 30]]) {
    ctx.save();
    ctx.translate(0, ry);
    ctx.scale(rw / 49, 1);
    shape(ctx, 'M0 -25 Q-18 -10 -31 -7 Q-43 -4 -49 -12 Q-45 1 -38 4 L38 4 Q45 1 49 -12 Q40 -4 30 -7 Q12 -11 0 -25Z',
      '#252637', '#da9680', .9);
    line(ctx, -35, 4, 35, 4, '#1b202d', 3);
    ctx.restore();
    for (const wx of [-10, 5]) {
      ctx.fillStyle = '#f5ad78';
      ctx.fillRect(wx, ry + 10, 5, 9);
    }
  }
  line(ctx, 0, -128, 0, -112, '#7d505c', 2);
  ellipse(ctx, 0, -128, 2, 3, '#f6b489');
  ctx.restore();
}

function landscape(ctx, image, title) {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = gradient(ctx, 0, 0, 0, H, [[0, '#211e36'], [.32, '#82526b'], [.62, '#36554c'], [1, '#111d2c']]);
  ctx.fillRect(0, 0, W, H);
  if (image?.naturalWidth) {
    const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
    ctx.globalAlpha = .45;
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = gradient(ctx, 0, 0, 0, 390, [[0, '#20172df5'], [.36, '#49304dda'], [.80, '#a26572df'], [1, '#333949d0']]);
  ctx.fillRect(0, 0, W, 390);
  const sun = ctx.createRadialGradient(279, 192, 6, 279, 192, 120);
  sun.addColorStop(0, '#ffe0a2c0');
  sun.addColorStop(.54, '#eb99795e');
  sun.addColorStop(1, '#ed998000');
  ctx.fillStyle = sun;
  ctx.fillRect(135, 57, 255, 260);
  ellipse(ctx, 279, 192, 46, 46, '#f8bb88ba', '#ffdda688', 1);
  shape(ctx, 'M0 274 L47 228 79 244 136 210 179 238 203 216 263 261 304 229 349 245 390 212V366H0Z', '#59435dbd');
  shape(ctx, 'M0 281 L55 260 81 277 129 253 167 274 211 251 260 277 296 253 330 277 390 250V385H0Z', '#36394d');
  shape(ctx, 'M0 319 Q62 287 115 312 Q174 336 221 307 Q280 283 324 308 Q359 317 390 293V382H0Z', '#283842');
  for (let i = 0; i < 22; i++) {
    const x = (i * 47) % W, y = 308 + i % 5 * 4;
    // Trees use a fixed cached path and a changing transform.
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(.7 + i % 3 * .32, .8 + i % 4 * .17);
    shape(ctx, 'M0 0 L-10 13 -5 12 -14 21 -3 20 0 25 3 20 14 21 5 12 10 13Z', i % 3 ? '#33424a' : '#495052');
    ctx.restore();
  }
  pagoda(ctx, title ? 195 : 325, title ? 437 : 217, title ? 1.04 : .62);
  const ground = gradient(ctx, 0, 318, 0, 776, [[0, '#294449e8'], [.46, '#455e51dd'], [1, '#172b39f8']]);
  shape(ctx, 'M109 317 Q195 294 281 317 L429 691 Q224 859 -39 691Z', ground, '#cbac792d', 2);
  for (let i = 0; i < 8; i++) {
    const p = i / 7, y = 329 + p * p * 360, edge = 89 + p * p * 128;
    ellipse(ctx, 195, y, edge, 8 + p * 21, null, '#e9c49d15', 1);
    const mark = i % 2 ? 13 : -13;
    line(ctx, 195 + mark, y - 4, 195 + mark * (1 + p), y + 11, '#ecd2a222', 1);
  }
  line(ctx, 110, 319, -18, 681, '#ffcd9d25', 1);
  line(ctx, 280, 319, 408, 681, '#ffcd9d25', 1);
  for (let i = 0; i < 40; i++) {
    const x = (i * 103 + 12) % W, y = 345 + (i * 67) % 354;
    ellipse(ctx, x, y, 1 + i % 4, 1, i % 2 ? '#f6aa9b5c' : '#cfb78d31');
  }
  sprig(ctx, -8, 70, 1, 1.18);
  sprig(ctx, W + 10, 47, -1, 1.18);
  sprig(ctx, -22, title ? 478 : 338, 1, 1.06);
  sprig(ctx, W + 24, title ? 460 : 362, -1, 1.1);
  ctx.fillStyle = gradient(ctx, 0, 638, 0, 839, [[0, '#141b2b00'], [1, '#111725f5']]);
  ctx.fillRect(0, 638, W, 206);
  const shade = ctx.createRadialGradient(195, 431, 134, 195, 431, 438);
  shade.addColorStop(0, '#100d1b00');
  shade.addColorStop(1, '#100d1ba0');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
}

function weapon(ctx, art, light, dark) {
  ctx.save();
  ctx.translate(27, -26);
  ctx.rotate(.28);
  if (art === 'bow') {
    shape(ctx, 'M-5 -48 Q31 -31 7 12 Q17 -23 -5 -48Z', '#b87955', '#2e2437', 2);
    line(ctx, -5, -47, 7, 12, '#ffdfa6', 1);
    line(ctx, -13, -15, 23, -25, '#ffe0a5', 2);
    shape(ctx, 'M26 -27 L17 -26 21 -20Z', light, dark);
  } else {
    line(ctx, 0, -52, 0, 17, '#2a2232', 6);
    line(ctx, 0, -54, 0, 16, '#a67555', 3);
    line(ctx, -1, -43, -1, -15, '#f4ce85', 1.1);
    if (art === 'blade') {
      shape(ctx, 'M-4 -51 Q-10 -67 7 -86 Q3 -75 20 -74 Q10 -70 7 -49Z', gradient(ctx, -6, -58, 13, -63, [[0, '#d8fbec'], [.55, light], [1, '#548374']]), dark, 2);
      shape(ctx, 'M-6 -50 Q6 -46 13 -52 L8 -44 -4 -43Z', '#efba6f', dark, 1.4);
    } else {
      const length = art === 'swords' ? -74 : -91;
      shape(ctx, 'M-5 -49 L-5 -63 0 ' + length + ' 7 -65 5 -49Z', '#d5e8df', dark, 1.7);
      shape(ctx, 'M0 -52 L0 ' + length + ' 6 -64 5 -51Z', light);
      shape(ctx, 'M-8 -48 Q0 -42 8 -48 L5 -44 -6 -44Z', '#edbf7e', dark, 1.1);
      if (art === 'lance') shape(ctx, 'M3 -45 Q17 -48 20 -39 Q10 -39 18 -30 Q5 -33 3 -45Z', '#d97175');
    }
  }
  ctx.restore();
}

export function drawHero(ctx, id, data, x, y, scale, time = 0, swing = 0, hit = 0, enemy = false) {
  const [light, base, dark] = data.colors;
  const bob = Math.sin(time * 3.7 + x * .07) * 1.8;
  const lunge = Math.sin(Math.min(swing / .55, 1) * Math.PI) * 16;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 0, 1, 32, 9, '#10151db0');
  ctx.translate(0, bob - lunge * .59);
  ctx.rotate((enemy ? -1 : 1) * lunge * .014);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const cloth = gradient(ctx, -25, -35, 27, -5, [[0, light], [.28, base], [.78, dark], [1, base]]);
  const hair = gradient(ctx, -18, -83, 22, -50, [[0, '#544052'], [.40, '#32283a'], [1, '#201c2b']]);
  const skin = gradient(ctx, -19, -71, 20, -42, [[0, '#ffe0ac'], [.54, '#f6ba8b'], [1, '#c4786d']]);
  const armor = gradient(ctx, -20, -36, 23, -7, [[0, '#ffe2a5'], [.44, '#bc825b'], [.67, '#744c4f'], [1, '#e0a864']]);
  shape(ctx, 'M-20 -40 Q-29 -35 -37 -27 Q-30 -18 -36 -13 Q-20 -9 -13 -24 L21 -28 24 -42Z', hit ? '#ffd6c1' : cloth, dark, 2);
  shape(ctx, 'M-16 -10 L-20 -3 Q-24 2 -17 3 H-5L-2 -9 M7 -9 L10 2 H23 Q28 0 21 -5 L17 -12Z', '#292235', '#151822', 2.1);
  shape(ctx, 'M-20 -41 Q-30 -32 -27 -15 L-32 -7 Q-10 1 0 -7 Q15 0 29 -9 L24 -21 Q28 -31 17 -41Z', hit ? '#ffe6ca' : cloth, '#282438', 2.3);
  shape(ctx, 'M-20 -34 L-12 -38 2 -24 17 -38 22 -33 10 -19 -2 -13Z', armor, dark, 1.2);
  shape(ctx, 'M-25 -18 Q0 -10 25 -19 L26 -14 Q1 -6 -25 -13Z', '#302738');
  ellipse(ctx, 2, -14, 6, 4, '#edb97c', '#6e483f', 1.2);
  shape(ctx, 'M-12 -12 L-14 -5 M13 -11 L16 -5 M-24 -28 Q-22 -32 -19 -32', null, light + '9a', 1.2);
  ellipse(ctx, -26, -26, 8, 8, base, dark, 1.8);
  ellipse(ctx, -27, -29, 4, 2, light);
  weapon(ctx, data.art, light, dark);
  ellipse(ctx, 27, -29, 7, 6, skin, '#583748', 1.6);

  shape(ctx, 'M-28 -59 Q-26 -83 -5 -86 Q19 -88 26 -67 L26 -48 Q20 -43 15 -43 H-18 Q-28 -44 -28 -59Z', hair, '#201b2a', 2.2);
  ellipse(ctx, -23, -55, 5, 6, skin, '#553749', 1.2);
  ellipse(ctx, 23, -55, 5, 6, skin, '#553749', 1.2);
  shape(ctx, 'M-21 -64 Q-14 -76 9 -71 Q20 -69 22 -60 L20 -51 Q17 -43 7 -40 Q-7 -39 -17 -45 Q-23 -52 -21 -64Z', hit ? '#fff0d4' : skin, '#663c49', 1.4);
  ellipse(ctx, -14, -51, 4, 2, '#e8827c88');
  ellipse(ctx, 16, -51, 4, 2, '#e8827c88');

  if (id === 'guan' || id === 'zhang' || id === 'huang' || id === 'dong') {
    const beard = id === 'huang' ? '#e3c4aa' : hair;
    const tip = id === 'guan' ? -20 : -32;
    shape(ctx, 'M-18 -51 Q-16 -43 -4 -45 Q2 -49 9 -45 Q17 -44 21 -51 Q18 -37 9 -34 L5 ' + tip + ' Q-10 -30 -18 -51Z', beard, '#332534', 1.2);
    shape(ctx, 'M-12 -44 Q-8 -37 -1 -34 M11 -42 Q10 -38 6 -35', null, '#ffffff27', 1);
  }
  shape(ctx, 'M-15 -59 L-7 -57 M10 -57 L17 -59', null, '#372535', 2.3);
  ellipse(ctx, -10, -54.5, 2.5, 2.7, '#2c202f');
  ellipse(ctx, 12, -54.5, 2.5, 2.7, '#2c202f');
  ellipse(ctx, -10.6, -55.6, .78, .75, '#ffefce');
  ellipse(ctx, 11.3, -55.6, .78, .75, '#ffefce');
  shape(ctx, 'M-1 -51 Q2 -49 5 -51 M-1 -45 Q2 -43 6 -45', null, '#9c5860', 1);

  if (id === 'guan') {
    shape(ctx, 'M-27 -64 Q-31 -82 -16 -86 Q-6 -95 12 -86 Q27 -83 27 -65 Q5 -70 -27 -64Z', cloth, '#242634', 2.3);
    shape(ctx, 'M-5 -87 Q-2 -79 -5 -69 M-26 -66 Q3 -72 25 -67', null, '#e1bd77', 1.7);
  } else if (id === 'zhao' || id === 'lu' || id === 'cao') {
    shape(ctx, 'M-28 -62 Q-26 -84 -10 -86 L0 -94 12 -86 Q26 -83 28 -62 L19 -64 14 -71 -14 -71 -21 -62Z', armor, '#302538', 2);
    shape(ctx, 'M-4 -86 Q0 -99 15 -100 Q25 -101 28 -108 Q29 -95 9 -92Z', id === 'zhao' ? '#d9e4ea' : '#e97176', dark, 1.4);
    ellipse(ctx, 0, -77, 4, 5, light, dark, 1);
  } else {
    shape(ctx, 'M-28 -65 Q-29 -79 -16 -84 L-8 -84 Q-10 -92 0 -93 Q11 -93 11 -84 Q25 -82 27 -64 L18 -67 Q11 -75 3 -72 Q-4 -66 -18 -69Z', hair, '#251f31', 2);
    shape(ctx, 'M-27 -69 Q-5 -76 25 -70 L26 -66 Q-1 -72 -26 -65Z', light, dark, 1.1);
    shape(ctx, 'M-15 -81 Q-7 -86 2 -84 M5 -81 Q17 -81 20 -76', null, '#fff0d445', 1.1);
    if (id === 'liu') shape(ctx, 'M-4 -87 Q-9 -98 -4 -99 Q1 -94 3 -88 L8 -97 Q12 -96 8 -87Z', '#e7bc77', '#392e39', 1.2);
  }
  ctx.restore();
}

export function paintPortrait(canvas, id) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawHero(ctx, id, ALLIES[id], canvas.width / 2 - 4, canvas.height + 48, 1.26);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = W * 2;
    this.backdrop.height = H * 2;
    this.bg = this.backdrop.getContext('2d');
    this.bg.scale(2, 2);
    this.image = new Image();
    this.image.onload = () => { this.scene = ''; };
    this.image.src = './assets/bg.jpg';
    this.scene = '';
    this.time = 0;
    this.effects = [];
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
  }

  clear() {
    this.effects.length = 0;
    this.shake = 0;
  }

  burst(x, y, color, count, span = 90) {
    for (let i = 0; i < (this.reduced ? Math.ceil(count / 3) : count); i++) {
      const a = Math.random() * TAU, v = span * (.28 + Math.random());
      this.effects.push({ type: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 23,
        color, size: 1 + Math.random() * 3.8, life: .25 + Math.random() * .62, age: 0 });
    }
  }

  label(text, x, y, color, size = 15) {
    this.effects.push({ type: 'text', text, x, y, color, size, life: .78, age: 0 });
  }

  ring(x, y, color, size, life = .48) {
    this.effects.push({ type: 'ring', x, y, color, size, life, age: 0 });
  }

  event(event) {
    const { kind, target, unit } = event;
    if (kind === 'strike') {
      this.effects.push({ type: event.ranged ? 'bolt' : 'slash', unit, target, color: unit.data.colors[0], age: 0, life: .29 });
    } else if (kind === 'hit' || kind === 'heal') {
      const healing = kind === 'heal';
      const color = healing ? '#afffc5' : event.critical ? '#ffce91' : '#fff1d6';
      if (event.amount || !healing) {
        this.label(healing ? '+' + event.amount : event.amount || 'GUARD', target.x + (Math.random() - .5) * 24, target.y - 50, color, event.critical ? 20 : 14);
        this.burst(target.x, target.y - 26, color, event.critical ? 12 : 3);
      }
    } else if (kind === 'ultimate' || kind === 'enemyUltimate') {
      const color = unit.data.colors[0];
      this.ring(unit.x, unit.y - 22, color, 136, .65);
      this.burst(unit.x, unit.y - 34, color, 31, 166);
      this.shake = this.reduced ? 0 : .34;
      const combo = event.combo || 1;
      this.label(combo > 1 ? '×' + combo + ' OATH COMBO' : kind === 'ultimate' ? unit.data.skill.toUpperCase() : 'WARLORD STRIKE',
        195, 394 - Math.max(0, combo - 2) * 22, color, combo > 1 ? 23 : 18);
    } else if (kind === 'defeat') {
      this.burst(target.x, target.y - 30, target.data.colors[0], 16, 110);
      this.ring(target.x, target.y - 14, '#e9bea1', 48);
    } else if (kind === 'interrupt') {
      this.label('INTERRUPTED', 195, 307, '#fff0ab', 18);
    } else if (kind === 'victory') {
      this.ring(195, 441, '#ffdb9c', 226, 1.15);
      this.burst(195, 435, '#ffd098', 52, 240);
    }
  }

  ambient(ctx) {
    const time = this.time * (this.reduced ? .16 : 1);
    for (let i = 0; i < 37; i++) {
      const x = ((i * 103 + time * (12 + i % 5) + Math.sin(time + i) * 13) % (W + 30)) - 15;
      const y = (i * 53 + time * (9 + i % 7)) % (H + 18) - 9;
      const r = 1.2 + i % 5 * .49;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.sin(i + time) * 1.5);
      ctx.globalAlpha = .32 + .26 * Math.sin(time * 1.3 + i * 2) ** 2;
      ellipse(ctx, 0, 0, r * 1.6, r, i % 3 ? '#faa1a7' : '#ffe0a0');
      ctx.restore();
    }
  }

  title(ctx) {
    const glow = ctx.createRadialGradient(195, 486, 10, 195, 486, 191);
    glow.addColorStop(0, '#f8ac733d');
    glow.addColorStop(1, '#efa27a00');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 302, W, 355);
    ellipse(ctx, 195, 571, 173, 41, '#1726336b', '#f6cc9844', 1.2);
    ellipse(ctx, 195, 571, 151, 32, null, '#f6cc9844', 1);
    drawHero(ctx, 'zhang', ALLIES.zhang, 91, 562, 1.53, this.time);
    drawHero(ctx, 'liu', ALLIES.liu, 298, 556, 1.46, this.time);
    drawHero(ctx, 'guan', ALLIES.guan, 195, 592, 1.85, this.time);
  }

  battle(ctx, game) {
    if (game.phase === 'formation') {
      for (const [index, slot] of allySlots.entries()) {
        ellipse(ctx, slot.x, slot.y - 5, 44, 13, '#162c3877', index < 3 ? '#eab28286' : '#a8d4c086', 1);
      }
    }
    const ordered = [...game.enemies, ...game.allies].sort((a, b) => a.y - b.y);
    for (const unit of ordered) {
      if (unit.hp <= 0) continue;
      const { x, y, data } = unit;
      const scale = unit.enemy ? (unit.slot < 3 ? .76 : .66) : .89;
      const charging = game.caster === unit;
      const aura = charging ? '#ff8d84' : unit.enemy ? '#e28d89' : '#a9e5c3';
      ellipse(ctx, x, y - 1, 32, 9, charging ? '#e86c6246' : '#15263265', aura + '90', 1.2);
      if (charging || unit.shield || unit.rage >= 100) {
        const pulse = 2 + Math.sin(this.time * 7) * 1.4;
        ellipse(ctx, x, y - 9, 35 + pulse, 11 + pulse * .35, null, aura, 1.6);
      }
      drawHero(ctx, unit.id, data, x, y, scale, this.time, unit.swing, unit.hit, unit.enemy);
      if (unit.stun > 0) {
        for (let i = 0; i < 3; i++) ellipse(ctx, x + Math.sin(this.time * 7 + i * 2) * 16, y - 84 + i * 2, 2.1, 2, '#ffe398');
      }
      if (game.phase === 'formation' && !unit.enemy) continue;
      const healthY = y + 9;
      ctx.fillStyle = '#131d2b';
      ctx.fillRect(x - 26, healthY, 52, 5);
      ctx.fillStyle = aura;
      ctx.fillRect(x - 25, healthY + 1, 50 * unit.hp / unit.maxHp, 3);
      if (unit.shield) {
        ctx.fillStyle = '#b9eafb';
        ctx.fillRect(x - 25, healthY + 5, Math.min(50, 50 * unit.shield / unit.maxHp), 2);
      }
      if (charging) {
        ctx.textAlign = 'center';
        ctx.font = '800 9px system-ui';
        ctx.fillStyle = '#ffd6bd';
        ctx.fillText('CHARGING', x, y - 81);
      }
    }
  }

  drawEffect(ctx, effect, dt) {
    const progress = effect.age / effect.life;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (1 - progress) * 2);
    if (effect.type === 'spark') {
      effect.x += effect.vx * dt;
      effect.y += effect.vy * dt;
      effect.vy += 120 * dt;
      ellipse(ctx, effect.x, effect.y, effect.size, effect.size * .63, effect.color);
    } else if (effect.type === 'text') {
      ctx.textAlign = 'center';
      ctx.font = '900 ' + effect.size + 'px system-ui';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#221d30';
      ctx.fillStyle = effect.color;
      const y = effect.y - progress * 28;
      ctx.strokeText(effect.text, effect.x, y);
      ctx.fillText(effect.text, effect.x, y);
    } else if (effect.type === 'ring') {
      const size = effect.size * (.15 + progress * .85);
      ellipse(ctx, effect.x, effect.y, size, size * .37, null, effect.color, 3 * (1 - progress) + .6);
      ellipse(ctx, effect.x, effect.y, size * .82, size * .29, null, effect.color + '80', 1);
    } else if (effect.type === 'bolt') {
      const { unit, target } = effect;
      const x = unit.x + (target.x - unit.x) * progress, y = unit.y + (target.y - unit.y) * progress - 34;
      line(ctx, x, y, x - (target.x - unit.x) * .13, y - (target.y - unit.y) * .13, effect.color, 2.5);
    } else {
      const { x, y } = effect.target;
      ctx.translate(x, y - 30);
      ctx.rotate(-.35 + progress);
      shape(ctx, 'M-28 4 Q-7 -25 30 -10 Q5 -8 -24 10Z', effect.color + 'bd');
      shape(ctx, 'M-17 4 Q-2 -12 22 -12', null, '#fff9d4', 1.5);
    }
    ctx.restore();
  }

  render(game, dt) {
    const { ctx, canvas } = this;
    const title = game.phase === 'title';
    const scene = title ? 'title' : 'battle';
    if (this.scene !== scene) {
      landscape(this.bg, this.image, title);
      this.scene = scene;
    }
    const visualDt = game.phase === 'paused' ? 0 : dt;
    this.time += visualDt;
    this.shake = Math.max(0, this.shake - visualDt);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, W, H);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.time * 91) * this.shake * 13, Math.cos(this.time * 76) * this.shake * 9);
    if (title) this.title(ctx);
    else this.battle(ctx, game);
    this.ambient(ctx);
    for (const effect of this.effects) {
      effect.age += visualDt;
      if (effect.age < effect.life) this.drawEffect(ctx, effect, visualDt);
    }
    this.effects = this.effects.filter(effect => effect.age < effect.life);
    ctx.restore();
  }
}
