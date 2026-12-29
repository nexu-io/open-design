import { PALETTE as colors } from './config.js';

function gradient(ctx, x, y, endX, endY, stops) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([at, color]) => fill.addColorStop(at, color));
  return fill;
}

function plate(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function ellipse(ctx, x, y, rx, ry, fill, stroke) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function line(ctx, points, tint, width = 1) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.lineWidth = width;
  ctx.strokeStyle = tint;
  ctx.stroke();
}

function sparkle(ctx, x, y, size, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + 1, y - 1, x + size * 0.62, y);
  ctx.quadraticCurveTo(x + 1, y + 1, x, y + size);
  ctx.quadraticCurveTo(x - 1, y + 1, x - size * 0.62, y);
  ctx.quadraticCurveTo(x - 1, y - 1, x, y - size);
  ctx.fill();
}

function banknote(ctx, x, y, angle, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.lineWidth = 1;
  ctx.shadowColor = '#170c24';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 5;
  plate(ctx, -61, -27, 122, 54, 5, gradient(ctx, -60, -22, 65, 31, [[0, color], [1, '#4e376b']]), '#f9cfb2aa');
  ctx.shadowColor = 'transparent';
  plate(ctx, -54, -20, 108, 40, 4, '#21143147', '#ffebcb71');
  ellipse(ctx, 0, 0, 20, 15, '#f5cf8e52', '#ffe7b686');
  for (const side of [-1, 1]) {
    line(ctx, [[side * 32, -6], [side * 44, -6]], '#ffefbd85');
    line(ctx, [[side * 32, 2], [side * 46, 2]], '#ffefbd85');
    sparkle(ctx, side * 43, 12, 3, '#fff0bd');
  }
  ctx.restore();
}

function coin(ctx, x, y, radius, tilt) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  const r = radius;
  const rim = gradient(ctx, -r, -r, r, r, [[0, '#fff4c9'], [.24, '#ffd16c'], [.52, '#b06126'], [.77, '#ffce72'], [1, '#a44d24']]);
  const face = gradient(ctx, -r, -r, r * .68, r, [[0, '#ffeeb0'], [.43, '#f7bf54'], [.62, '#d88031'], [1, '#ffcf70']]);
  ctx.shadowColor = '#110717bb';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 8;
  ellipse(ctx, 0, 5, r, r, '#9f542c', '#f6bd67');
  ctx.shadowColor = 'transparent';
  ellipse(ctx, 0, 0, r, r, rim, '#fff1ae');
  ellipse(ctx, 0, 0, r * .87, r * .87, face, '#a65b29');
  ellipse(ctx, 0, 0, r * .72, r * .72, '#f8ce6c55', '#fff0b699');
  for (let i = 0; i < 40; i++) {
    const angle = i * Math.PI / 20;
    const dx = Math.cos(angle) * r;
    const dy = Math.sin(angle) * r;
    line(ctx, [[dx * .76, dy * .76], [dx * .82, dy * .82]], i < 21 ? '#8450248c' : '#fff2b1bd');
  }
  ctx.font = '900 ' + r * 1.3 + 'px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#8e4a2e';
  ctx.fillText('¥', 1, r * .12);
  ctx.fillStyle = gradient(ctx, -r, -r * .61, r, r * .54, [[0, '#fff8ce'], [.55, '#fff0a0'], [1, '#ffd36a']]);
  ctx.fillText('¥', 0, r * .08);
  ctx.restore();
}

function vaultArt(ctx, time, motion) {
  const bob = motion ? Math.sin(time * 1.75) * 5 : 0;
  const halo = ctx.createRadialGradient(195, 373, 28, 195, 373, 187);
  halo.addColorStop(0, '#ffca75ac');
  halo.addColorStop(.52, '#c87dbc55');
  halo.addColorStop(1, '#34234a00');
  ctx.fillStyle = halo;
  ctx.fillRect(5, 199, 380, 349);
  ellipse(ctx, 195, 389, 147, 112, '#ffda8210', '#f9c88864');
  ellipse(ctx, 195, 389, 134, 101, '#f4d89607', '#ffc98d43');
  for (let i = 0; i < 9; i++) {
    const x = 66 + i * 32;
    const y = 429 - i * 13 + Math.sin(i * 1.9) * 19;
    const tint = i % 3 === 0 ? '#e5a0db81' : '#ffe3aa9e';
    line(ctx, [[x, y - 12], [x, y + 16]], tint);
    plate(ctx, x - 4, y - 6, 8, 14, 1, tint);
  }
  line(ctx, [[54, 437], [94, 404], [124, 415], [160, 375], [203, 389], [252, 347], [280, 352], [335, 305]], '#ffe8b299', 1.5);
  banknote(ctx, 117, 398 - bob * .35, -.43, '#b97bc0');
  banknote(ctx, 274, 363 + bob * .6, .52, '#be8d58');
  banknote(ctx, 261, 438 - bob * .65, -.25, '#aa77ab');
  coin(ctx, 95, 439 + bob * .5, 22, -.3);
  coin(ctx, 304, 327 - bob * .5, 19, .22);
  coin(ctx, 195, 381 + bob, 74, -.13);
  for (const [x, y, size] of [[138, 323, 11], [256, 318, 7], [306, 418, 10], [88, 365, 8], [230, 456, 6]]) {
    sparkle(ctx, x, y, size + (motion ? Math.sin(time * 3 + x) * 2 : 0), '#fff1be');
  }
}

export function createRenderer(canvas, effects, reduceMotion) {
  const ctx = canvas.getContext('2d');
  const fx = effects.getContext('2d');
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  const width = 390;
  const height = width * 16 / 9;
  let time = 0;
  let particles = [];
  let labels = [];
  let shake = 0;

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(bounds.width * density));
    canvas.height = Math.max(1, Math.round(bounds.height * density));
    effects.width = canvas.width;
    effects.height = canvas.height;
  }

  function draw(dt, phase) {
    const motion = !reduceMotion.matches;
    time += dt;
    shake = Math.max(0, shake - dt * 29);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    const ready = phase === 'ready';
    const offset = motion ? Math.sin(time * 105) * shake : 0;
    ctx.fillStyle = gradient(ctx, 20, 0, 360, height, [[0, colors.ink], [.52, colors.violet], [1, '#1b1029']]);
    ctx.fillRect(0, 0, width, height);
    if (backdrop.complete && backdrop.naturalWidth) {
      const fit = Math.max(width / backdrop.naturalWidth, height / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * fit;
      const h = backdrop.naturalHeight * fit;
      ctx.drawImage(backdrop, (width - w) / 2 + offset - 5, (height - h) / 2 - 5, w + 10, h + 10);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, height, ready
      ? [[0, '#1c112adb'], [.34, '#281636bb'], [.62, '#39204870'], [1, '#100c1df4']]
      : [[0, '#170f25c9'], [.58, '#180d2bdc'], [1, '#110d1eee']]);
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    if (motion && shake > 0) ctx.translate(Math.sin(time * 105) * shake, Math.cos(time * 140) * shake * .5);
    if (ready) vaultArt(ctx, time, motion);
    if (motion) {
      for (let i = 0; i < 21; i++) {
        const x = (i * 123.7) % width;
        const y = height - (i * 43 + time * (9 + i % 4)) % height;
        ellipse(ctx, x, y, 1 + i % 2 * .35, 1, ready ? '#ffeab278' : '#eed1fd32');
      }
    }
    ctx.restore();

    fx.setTransform(effects.width / width, 0, 0, effects.height / height, 0, 0);
    fx.clearRect(0, 0, width, height);
    particles = particles.filter(particle => particle.age < particle.life);
    for (const p of particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 165;
      fx.globalAlpha = Math.max(0, 1 - p.age / p.life);
      sparkle(fx, p.x, p.y, p.size, p.color);
    }
    labels = labels.filter(label => label.age < 1.18);
    for (const label of labels) {
      label.age += dt;
      fx.globalAlpha = Math.min(1, Math.max(0, (1.18 - label.age) * 3));
      fx.fillStyle = label.color;
      fx.shadowColor = '#110b20';
      fx.shadowBlur = 10;
      fx.font = '850 20px system-ui, sans-serif';
      fx.textAlign = 'center';
      fx.fillText(label.text, label.x, label.y - (motion ? label.age * 35 : 0));
      fx.shadowColor = 'transparent';
    }
    fx.globalAlpha = 1;
  }

  function emit(effect) {
    const { kind, text } = effect;
    const color = kind === 'profit' ? colors.mint : kind === 'loss' ? colors.coral : colors.lightGold;
    const x = 195;
    const y = kind === 'win' ? 245 : 515;
    labels.push({ x, y, text, color, age: 0 });
    if (reduceMotion.matches) return;
    const big = kind === 'win' || kind === 'profit';
    shake = big ? 4 : 0;
    for (let i = 0; i < (big ? 30 : 12); i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 28 + Math.random() * (big ? 156 : 88);
      particles.push({
        x, y, color: i % 3 === 0 ? colors.lilac : color,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 38,
        age: 0, life: .45 + Math.random() * .62, size: 2 + Math.random() * 4
      });
    }
  }

  return { resize, draw, emit, clear: () => { particles = []; labels = []; shake = 0; } };
}

export function drawIcon(canvas, icon, tint) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 64, 64);
  plate(ctx, 1, 1, 62, 62, 16, gradient(ctx, 0, 0, 64, 64, [[0, tint], [.12, '#513c62'], [1, '#231936']]), '#ead4ff4d');
  ctx.shadowColor = '#110a22';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 3;
  const gloss = gradient(ctx, 14, 13, 52, 52, [[0, '#fff4db'], [.42, tint], [1, '#8267ab']]);
  if (icon === 'tea') {
    line(ctx, [[33, 23], [37, 13], [44, 12]], '#fff0d4', 3);
    ctx.beginPath();
    ctx.moveTo(18, 27); ctx.lineTo(46, 27); ctx.lineTo(41, 50); ctx.lineTo(23, 50);
    ctx.closePath();
    ctx.fillStyle = gloss; ctx.fill();
    plate(ctx, 16, 22, 32, 6, 3, '#ffe7ef');
    for (const [x, y] of [[27, 39], [34, 43], [39, 37]]) ellipse(ctx, x, y, 2.3, 2.3, '#673957');
  } else if (icon === 'chip') {
    for (let n = 23; n <= 41; n += 9) {
      line(ctx, [[n, 15], [n, 50]], '#fff0b5', 2);
      line(ctx, [[14, n], [50, n]], '#fff0b5', 2);
    }
    plate(ctx, 18, 18, 28, 28, 5, gloss);
    plate(ctx, 25, 25, 14, 14, 3, '#382459');
  } else if (icon === 'shoe') {
    ctx.beginPath();
    ctx.moveTo(13, 37); ctx.lineTo(20, 23); ctx.lineTo(30, 26);
    ctx.quadraticCurveTo(37, 33, 48, 34); ctx.quadraticCurveTo(56, 37, 51, 46);
    ctx.lineTo(15, 46); ctx.closePath(); ctx.fillStyle = gloss; ctx.fill();
    line(ctx, [[13, 44], [52, 44]], '#fff4de', 4);
    line(ctx, [[28, 30], [26, 35], [34, 34]], '#446472', 2);
  } else if (icon === 'vinyl') {
    ellipse(ctx, 32, 32, 19, 19, '#291f36', tint);
    ellipse(ctx, 32, 32, 14, 14, '#362842', '#866273');
    ellipse(ctx, 32, 32, 8, 8, gloss);
    ellipse(ctx, 32, 32, 2, 2, '#39243e');
    sparkle(ctx, 47, 19, 5, '#fff5cc');
  } else {
    plate(ctx, 14, 19, 36, 27, 4, gloss);
    for (const x of [23, 32, 41]) line(ctx, [[x, 23], [x, 42]], '#365f62', 2);
    line(ctx, [[14, 46], [50, 46]], '#fff0d6', 2);
  }
}

export function drawSparkline(canvas, values, tint) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 100, 40);
  const min = Math.min(...values);
  const range = Math.max(1, Math.max(...values) - min);
  const points = values.length > 1
    ? values.map((value, index) => [4 + 92 * index / (values.length - 1), 33 - 26 * (value - min) / range])
    : [[4, 20], [96, 20]];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  line(ctx, [[4, 37], [96, 37]], '#e6d4f536');
  line(ctx, points, tint, 3);
  const [x, y] = points.at(-1);
  ellipse(ctx, x, y, 3.3, 3.3, tint);
}
