import { BLOOMS, PALETTE } from './config.js';

const TAU = Math.PI * 2;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const noise = (seed) => {
  const value = Math.sin(seed * 127.1 + 19.2) * 43758.5453;
  return value - Math.floor(value);
};

function wash(ctx, x, y, radius, stops) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function oval(ctx, x, y, width, height, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, width, height, 0, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function petal(ctx, length, width, pale, dark, turn) {
  const gloss = ctx.createLinearGradient(0, 0, turn * width * 0.4, -length);
  gloss.addColorStop(0, dark);
  gloss.addColorStop(0.48, pale);
  gloss.addColorStop(0.78, pale);
  gloss.addColorStop(1, '#fff5e5');
  ctx.beginPath();
  ctx.moveTo(0, 1);
  ctx.bezierCurveTo(-width, -length * .25, -width * .95, -length * .79, width * turn * .17, -length);
  ctx.bezierCurveTo(width * 1.14, -length * .87, width * .94, -length * .36, 0, 1);
  ctx.fillStyle = gloss;
  ctx.fill();
  ctx.strokeStyle = '#fff2d250';
  ctx.lineWidth = .65;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -3);
  ctx.quadraticCurveTo(width * .32, -length * .57, width * turn * .17, -length * .88);
  ctx.strokeStyle = '#fffbee63';
  ctx.stroke();
}

export function drawBloom(ctx, x, y, radius, index, tilt = 0) {
  const [, , [pale, dark, gold], count, form] = BLOOMS[index];
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(radius / 35, radius / 35);
  const cup = form === 'cup';
  const rings = form === 'rose' ? 3 : 2;
  for (let ring = 0; ring < rings; ring++) {
    const petals = Math.max(4, count - ring * 2);
    for (let i = 0; i < petals; i++) {
      const spin = (i + ring * .45) / petals * TAU;
      ctx.save();
      ctx.rotate(cup ? (i / (petals - 1) - .5) * (ring ? 2.55 : 3.7) : spin);
      const length = (cup ? 39 : 35) * (1 - ring * .25) * (.87 + noise(i + ring * 6) * .25);
      const width = (form === 'rose' && count > 10 ? 9 : 18) * (1 - ring * .16);
      ctx.shadowColor = '#51263764';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 2;
      petal(ctx, length, width, pale, dark, i % 2 ? 1 : -1);
      ctx.restore();
    }
    if (cup && ring === 0) {
      oval(ctx, 0, -8, 10, 6, gold);
      ctx.translate(0, 5);
    }
  }
  if (!cup) {
    oval(ctx, 0, 0, 7, 6, dark);
    for (let i = 0; i < 15; i++) {
      const angle = i * 2.39996;
      const distance = Math.sqrt(i) * 1.48;
      oval(ctx, Math.cos(angle) * distance, Math.sin(angle) * distance, 1.6, 1.4, i % 3 ? gold : '#fff1b1');
    }
  }
  ctx.restore();
}

function leaf(ctx, x, y, length, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const gradient = ctx.createLinearGradient(-length / 3, 0, length / 3, 0);
  gradient.addColorStop(0, '#40644d');
  gradient.addColorStop(.53, '#788968');
  gradient.addColorStop(1, '#263f36');
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(-length * .45, -length * .49, 0, -length);
  ctx.quadraticCurveTo(length * .49, -length * .62, 0, 0);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, -2);
  ctx.quadraticCurveTo(length * .1, -length * .65, 0, -length * .94);
  ctx.strokeStyle = '#c1bd804d';
  ctx.lineWidth = .8;
  ctx.stroke();
  ctx.restore();
}

function branch(ctx, start, end, width) {
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(...start);
  ctx.quadraticCurveTo(start[0] + (end[0] - start[0]) * .21, end[1] + (start[1] - end[1]) * .31, ...end);
  ctx.strokeStyle = '#382e2a';
  ctx.lineWidth = width + 1.5;
  ctx.stroke();
  ctx.strokeStyle = '#806b51';
  ctx.lineWidth = width * .36;
  ctx.stroke();
}

function vessel(ctx, x, y) {
  oval(ctx, x, y + 65, 103, 16, '#142e2a90');
  oval(ctx, x, y + 63, 68, 8, '#748c70');
  const glaze = ctx.createLinearGradient(x - 56, y, x + 55, y + 63);
  glaze.addColorStop(0, '#233e36');
  glaze.addColorStop(.33, '#8d9d77');
  glaze.addColorStop(.49, '#b1af83');
  glaze.addColorStop(.76, '#5a795c');
  glaze.addColorStop(1, '#233f36');
  ctx.fillStyle = glaze;
  ctx.beginPath();
  ctx.moveTo(x - 61, y);
  ctx.bezierCurveTo(x - 58, y + 39, x - 42, y + 51, x - 28, y + 60);
  ctx.quadraticCurveTo(x, y + 69, x + 28, y + 60);
  ctx.bezierCurveTo(x + 45, y + 48, x + 58, y + 34, x + 61, y);
  ctx.closePath();
  ctx.fill();
  for (let i = 0; i < 9; i++) {
    const offset = (i - 4) * 12;
    ctx.beginPath();
    ctx.moveTo(x + offset, y + 7);
    ctx.quadraticCurveTo(x + offset * .92, y + 39, x + offset * .43, y + 58);
    ctx.strokeStyle = i % 2 ? '#e5d49955' : '#213f3a60';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  oval(ctx, x, y, 62, 11, '#b2b184');
  oval(ctx, x, y - 1, 56, 7, '#273d31');
}

function arrangement(ctx, y, age, focus, garden) {
  const collected = garden.plots.filter((value) => value !== null);
  const stems = [
    [199, 3, 156, 173, 35, -.44], [202, 1, 232, 151, 48, .33],
    [191, 0, 126, 103, 28, -.69], [207, -3, 275, 103, 27, .74],
    [200, -4, 193, 113, 31, -.16], [194, 0, 158, 68, 23, -.74],
    [204, 0, 246, 68, 21, .65],
  ];
  ctx.save();
  ctx.translate(0, y);
  vessel(ctx, 200, 0);
  for (const [sx, sy, x, height] of stems) branch(ctx, [sx, sy], [x, -height], 3 + height / 85);
  for (let i = 0; i < 28; i++) {
    const side = i % 2 ? 1 : -1;
    const height = 15 + (i % 7) * 15 + noise(i) * 13;
    const x = 200 + side * (17 + noise(i + 25) * 52) * Math.min(1, height / 74);
    const length = 19 + noise(i + 90) * 34;
    branch(ctx, [200 + side * 6, -height * .4], [x, -height], 1.5);
    leaf(ctx, x, -height, length, side * (.67 + noise(i + 58) * .68));
  }
  stems.forEach(([, , x, height, radius, tilt], i) => {
    const index = i < 3 ? focus : (collected[i - 3] ?? [1, 2, 1, 2][i - 3]);
    drawBloom(ctx, x, -height, radius, index, tilt + Math.sin(age * .9 + i) * .02);
  });
  ctx.restore();
}

function landscape(ctx, h, age, art, calm) {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, PALETTE.ink);
  sky.addColorStop(.43, '#4c7061');
  sky.addColorStop(.64, '#9aa386');
  sky.addColorStop(1, '#182f2c');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 400, h);
  if (art.complete && art.naturalWidth) {
    const scale = Math.max(400 / art.naturalWidth, h / art.naturalHeight);
    const width = art.naturalWidth * scale;
    const height = art.naturalHeight * scale;
    ctx.save();
    ctx.globalAlpha = .16;
    ctx.filter = 'grayscale(1) sepia(.34)';
    ctx.drawImage(art, (400 - width) / 2, (h - height) / 2, width, height);
    ctx.restore();
  }

  const horizon = h * .56;
  const moonY = h * .383;
  wash(ctx, 199, moonY, 132, [[0, '#f9de998f'], [.53, '#dbc8895e'], [1, '#d8cb8800']]);
  const moon = ctx.createLinearGradient(153, moonY - 95, 250, moonY + 83);
  moon.addColorStop(0, '#f5d9a1bb');
  moon.addColorStop(1, '#dec2a04a');
  oval(ctx, 199, moonY, 82, 82, moon);
  ctx.strokeStyle = '#fce3ad91';
  ctx.lineWidth = .75;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(199, moonY, 91, -.15, 2.07);
  ctx.strokeStyle = '#f1d7ae45';
  ctx.stroke();

  for (let layer = 0; layer < 4; layer++) {
    const base = horizon + 16 + layer * 22;
    const mountain = ctx.createLinearGradient(0, base - 90, 0, base + 26);
    mountain.addColorStop(0, ['#758879', '#5e7a6e', '#355751', '#294842'][layer]);
    mountain.addColorStop(1, ['#aeb498', '#8a9d84', '#738a73', '#648069'][layer]);
    ctx.beginPath();
    ctx.moveTo(-22, base);
    for (let i = 0; i <= 22; i++) {
      const ridge = Math.sin(i * .58 + layer * 1.9) * 23 + noise(i + layer * 74) * 23;
      const valley = 1 - .71 * Math.exp(-((i - 11) ** 2) / 22);
      ctx.lineTo(i * 21 - 28, base - (40 + ridge) * valley);
    }
    ctx.lineTo(435, base + 23);
    ctx.lineTo(-25, base + 23);
    ctx.fillStyle = mountain;
    ctx.fill();
  }

  const water = ctx.createLinearGradient(0, horizon + 59, 0, h);
  water.addColorStop(0, '#849b80');
  water.addColorStop(.45, '#526f61');
  water.addColorStop(1, '#1c3833');
  ctx.fillStyle = water;
  ctx.fillRect(0, horizon + 61, 400, h - horizon);
  for (let i = 0; i < 42; i++) {
    const depth = noise(i + 86);
    const y = horizon + 64 + depth * Math.max(0, h - horizon - 63);
    const x = noise(i + 54) * 420 - 10 + Math.sin(age * .45 + i) * 7;
    const width = (12 + noise(i + 15) * 55) * (.35 + depth * .7);
    const line = ctx.createLinearGradient(x - width, 0, x + width, 0);
    line.addColorStop(0, '#dbdcb500');
    line.addColorStop(.5, i % 3 ? '#d5dfad5c' : '#f3d39b83');
    line.addColorStop(1, '#dbdcb500');
    ctx.fillStyle = line;
    ctx.fillRect(x - width, y, width * 2, i % 4 ? 1 : 2);
  }

  const edge = ctx.createLinearGradient(0, 0, 400, 0);
  edge.addColorStop(0, '#112d2980');
  edge.addColorStop(.22, '#112d2900');
  edge.addColorStop(.78, '#112d2900');
  edge.addColorStop(1, '#112d2980');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 400, h);

  if (!calm) {
    branch(ctx, [-20, h * .20], [117, h * .278], 8);
    branch(ctx, [-9, h * .234], [77, h * .33], 4);
    branch(ctx, [415, h * .35], [328, h * .283], 6);
    for (const [x, fraction, radius, tilt] of [[25,.24,21,-.63],[65,.256,14,.3],[113,.278,12,.42],[76,.327,16,-.36],[364,.307,20,.75],[330,.286,13,-.4]]) {
      leaf(ctx, x - 6, h * fraction, radius * 1.6, tilt + .72);
      drawBloom(ctx, x, h * fraction, radius, 1, tilt);
    }
  }

  for (let i = 0; i < 38; i++) {
    const x = ((noise(i + 301) * 448 + age * (3 + noise(i + 101) * 8)) % 448) - 24;
    const y = (noise(i + 133) * h + age * (4 + i % 5)) % h;
    if (i % 4) {
      oval(ctx, x, y, .6 + noise(i + 79) * 1.1, .7, i % 2 ? '#ffe0a88a' : '#fff2bd50');
    } else {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(i + age * .4);
      oval(ctx, 0, 0, 3.6, 1.5, '#f6b9ae9e');
      ctx.restore();
    }
  }
}

export function createRenderer(canvas, effectsCanvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const fx = effectsCanvas.getContext('2d');
  const art = new Image();
  art.src = './assets/bg.jpg';
  let age = 0;
  let shake = 0;
  let particles = [];
  let messages = [];
  let width = 0;
  let height = 0;
  let ratio = 1;
  let lastPaint = -Infinity;
  let previousView = '';
  const stage = canvas.parentElement;

  function size() {
    const rect = stage.getBoundingClientRect();
    const nextRatio = Math.min(devicePixelRatio || 1, 2);
    if (width === rect.width && height === rect.height && nextRatio === ratio) return false;
    width = rect.width;
    height = rect.height;
    ratio = nextRatio;
    for (const layer of [canvas, effectsCanvas]) {
      layer.width = Math.round(width * ratio);
      layer.height = Math.round(height * ratio);
    }
    return true;
  }

  function burst(x, y, kind, label = '') {
    const count = kind === 'bloom' ? 62 : kind === 'miss' ? 9 : 16;
    if (!reducedMotion.matches) {
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const speed = 26 + Math.random() * (kind === 'bloom' ? 240 : 110);
        const life = .38 + Math.random() * (kind === 'bloom' ? 1.45 : .56);
        particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 35,
          life, max: life, size: 1.4 + Math.random() * 4, spin: angle,
          color: (kind === 'miss' ? ['#e48472', '#efaa9d'] : ['#ffe2a6', '#f5a8b4', '#d2dfa0', '#ffedcc'])[i % 4] });
      }
      shake = kind === 'miss' ? 5 : kind === 'bloom' ? 3 : shake;
    }
    if (label) messages.push({ x, y, life: .9, label, kind });
  }

  function frame(dt, view, level, garden) {
    const resized = size();
    if (!width || !height) return;
    age += dt;
    const artTime = reducedMotion.matches ? 0 : age;
    const viewId = [view, level, garden.plots.join(','), art.complete, reducedMotion.matches].join('|');
    if (resized || previousView !== viewId || (!reducedMotion.matches && age - lastPaint >= 1 / 32)) {
      const scale = width / 400;
      const h = height / scale;
      ctx.setTransform(ratio * scale, 0, 0, ratio * scale, 0, 0);
      landscape(ctx, h, artTime, art, view === 'game');
      if (view === 'title' || view === 'victory') {
        arrangement(ctx, h * (view === 'title' ? .605 : .47), artTime, level, garden);
      }
      previousView = viewId;
      lastPaint = age;
    }

    fx.setTransform(ratio, 0, 0, ratio, 0, 0);
    fx.clearRect(0, 0, width, height);
    if (shake > .1) {
      stage.style.setProperty('--shake', (Math.sin(age * 99) * shake).toFixed(2) + 'px');
      shake *= Math.exp(-dt * 15);
    } else if (shake) {
      stage.style.removeProperty('--shake');
      shake = 0;
    }

    particles = particles.filter((particle) => particle.life > 0);
    for (const particle of particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 125 * dt;
      fx.save();
      fx.globalAlpha = Math.max(0, particle.life / particle.max);
      fx.translate(particle.x, particle.y);
      fx.rotate(particle.spin + age * 3);
      oval(fx, 0, 0, particle.size, particle.size * .43, particle.color);
      fx.restore();
    }

    messages = messages.filter((message) => message.life > 0);
    for (const message of messages) {
      message.life -= dt;
      fx.save();
      fx.globalAlpha = Math.max(0, Math.min(1, message.life * 2.5));
      fx.font = 'bold 15px system-ui';
      fx.textAlign = 'center';
      fx.lineWidth = 4;
      const y = message.y - 18 - (reducedMotion.matches ? 0 : (.9 - message.life) * 40);
      fx.strokeStyle = '#253b31';
      fx.strokeText(message.label, message.x, y);
      fx.fillStyle = message.kind === 'miss' ? '#ffd0b5' : '#ffe5a2';
      fx.fillText(message.label, message.x, y);
      fx.restore();
    }
  }

  return { frame, burst };
}
