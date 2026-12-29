import { FLIGHT_TIME, IMPACT_ANGLE, LEVELS, PLAYERS, TAU } from './config.js';

const mix = (start, end, t) => start + (end - start) * t;
const clamp = value => Math.min(1, Math.max(0, value));

function circle(ctx, x, y, radius, fill) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
}

function polygon(ctx, points, fill) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function linear(ctx, x1, y1, x2, y2, stops) {
  const gradient = ctx.createLinearGradient(x1, y1, x2, y2);
  stops.forEach(([position, color]) => gradient.addColorStop(position, color));
  return gradient;
}

function makeTimber() {
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = 448;
  const ctx = stamp.getContext('2d');
  ctx.translate(224, 224);
  ctx.scale(2, 2);
  let seed = 42;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const bark = Array.from({ length: 50 }, (_, index) => {
    const angle = index * TAU / 50;
    const radius = 101 + random() * 6;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius];
  });
  polygon(ctx, bark, '#372024');
  for (let i = 0; i < bark.length; i++) {
    const angle = i * TAU / bark.length;
    const [x, y] = bark[i];
    const inner = 91 + random() * 6;
    polygon(ctx, [bark[(i + bark.length - 1) % bark.length], [x, y],
      [Math.cos(angle) * inner, Math.sin(angle) * inner]],
    ['#75432e', '#593029', '#a45731', '#47262a', '#c27543'][i % 5]);
  }
  const face = ctx.createRadialGradient(-29, -39, 5, 10, 15, 114);
  [[0, '#ffc77e'], [.47, '#e9a15c'], [.76, '#ba6739'], [1, '#703a2a']]
    .forEach(([position, color]) => face.addColorStop(position, color));
  circle(ctx, 0, 0, 95, face);
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 890; i++) {
    const x = random() * 194 - 97;
    const y = random() * 194 - 97;
    ctx.fillStyle = i % 3 ? '#5b2d2230' : '#ffe5bb74';
    ctx.fillRect(x, y, 0.4 + random() * 2.5, 0.4 + random() * 0.8);
  }
  for (let ring = 0; ring < 16; ring++) {
    ctx.beginPath();
    const base = 6 + ring * 6.15;
    for (let i = 0; i <= 128; i++) {
      const angle = i * TAU / 128;
      const radius = base + Math.sin(angle * 3 + ring * .18) * (0.7 + ring * .09)
        + Math.sin(angle * 7 - ring * .12) * .85;
      const x = -7 + radius * Math.cos(angle);
      const y = 5 + radius * Math.sin(angle) * .94;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = ring % 3 === 0 ? '#68332286' : '#8f4d324f';
    ctx.lineWidth = ring % 3 === 0 ? 1.55 : .8;
    ctx.stroke();
    ctx.translate(0, -.9);
  }
  ctx.restore();
  for (const [angle, length] of [[.3, 18], [2.16, 27], [3.97, 17], [5.33, 24]]) {
    ctx.save();
    ctx.rotate(angle);
    polygon(ctx, [[95, -2.1], [86, -.3], [83, 1.4], [95 - length, .8], [85, 2.8], [93, 2.1]], '#583123b8');
    ctx.restore();
  }
  circle(ctx, 0, 0, 95);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#ffd3979c';
  ctx.stroke();

  const badge = linear(ctx, 0, -31, 0, 31, [[0, '#734436'], [.44, '#42262a'], [1, '#271a23']]);
  ctx.shadowColor = '#48261c';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  circle(ctx, 0, 0, 31, '#a9653e');
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  circle(ctx, 0, 0, 28.6, badge);
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#ebac68';
  ctx.stroke();
  circle(ctx, 0, 0, 22);
  ctx.strokeStyle = '#c584565c';
  ctx.stroke();
  for (const x of [-18, 18]) {
    circle(ctx, x, 0, 2.1, '#ad724c');
    circle(ctx, x - .3, -.55, .65, '#ffda95');
  }
  polygon(ctx, [[0, -17], [8, -3], [17, 0], [8, 4], [0, 17], [-8, 4], [-17, 0], [-8, -3]], '#efac5d');
  polygon(ctx, [[0, -17], [0, 0], [17, 0], [8, -3]], '#ffe3a7');
  polygon(ctx, [[0, 0], [0, 17], [-8, 4], [-17, 0]], '#a75f3d');
  return stamp;
}

// Knives are painted tip-up with their tip at the local origin.
function knife(ctx, player, size = 1) {
  const tint = player === null ? '#aaa0a3' : PLAYERS[player].color;
  const grip = player === null ? '#47333c' : PLAYERS[player].dark;
  ctx.save();
  ctx.scale(size, size);
  ctx.shadowColor = '#1c101bcd';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 4;
  polygon(ctx, [[0, 0], [10, 13], [9, 37], [13, 38], [13, 43], [6, 45], [5, 64], [0, 69],
    [-5, 64], [-6, 45], [-13, 43], [-13, 38], [-8, 36], [-9, 12]], '#2d222b');
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = ctx.shadowOffsetY = 0;
  const steel = linear(ctx, -9, 0, 10, 0, [[0, '#9b9cae'], [.4, '#fff2dd'], [.51, '#fff8ea'], [.55, '#919cae'], [1, '#495466']]);
  polygon(ctx, [[0, 1], [8, 13], [7, 37], [-7, 37], [-8, 13]], steel);
  polygon(ctx, [[0, 2], [1.6, 19], [0, 34], [-2, 18]], '#fff9eeae');
  polygon(ctx, [[-12, 38], [12, 38], [12, 41], [8, 43], [-8, 43], [-12, 41]], tint);
  polygon(ctx, [[-5, 44], [5, 44], [4, 63], [0, 67], [-4, 63]],
    linear(ctx, -4, 0, 5, 0, [[0, grip], [.47, tint], [1, grip]]));
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = '#29222b8a';
    ctx.fillRect(-4, 47 + i * 4, 8, 1.6);
  }
  ctx.restore();
}

export function createRenderer(canvas, frame, reducedMotion) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const landscape = new Image();
  landscape.src = './assets/bg.jpg';
  const timber = makeTimber();
  const backdrop = document.createElement('canvas');
  const sky = backdrop.getContext('2d');
  let width, height, radius, center, target, launch, frameWidth;
  let particles = [];
  let popups = [];
  let shake = 0;
  let flash = 0;
  let flashColor = '#ffffff';
  let rebound = null;
  let clock = 0;

  function paintBackdrop() {
    if (!width) return;
    sky.fillStyle = linear(sky, 0, 0, 0, height, [[0, '#263252'], [.49, '#a4555f'], [1, '#34202e']]);
    sky.fillRect(0, 0, width, height);
    if (landscape.naturalWidth) {
      const scale = Math.max(width / landscape.naturalWidth, height / landscape.naturalHeight);
      const w = landscape.naturalWidth * scale;
      const h = landscape.naturalHeight * scale;
      sky.drawImage(landscape, (width - w) / 2, (height - h) * .58, w, h);
    }
    sky.fillStyle = linear(sky, 0, 0, 0, height, [[0, '#17172ec9'], [.25, '#27182d6f'],
      [.5, '#471f383b'], [.77, '#3d2036ae'], [1, '#1d1423fb']]);
    sky.fillRect(0, 0, width, height);
    const vignette = sky.createRadialGradient(center, target, radius * .55, center, target, Math.max(width * .6, height * .62));
    vignette.addColorStop(0, '#1c102100');
    vignette.addColorStop(.6, '#1a122528');
    vignette.addColorStop(1, '#140e1cd9');
    sky.fillStyle = vignette;
    sky.fillRect(0, 0, width, height);
  }
  landscape.addEventListener('load', paintBackdrop);

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    if (!width || !height) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    ctx.setTransform(density, 0, 0, density, 0, 0);
    frameWidth = frame.getBoundingClientRect().width;
    radius = Math.min(frameWidth * .23, height * .126);
    center = width / 2;
    target = height * .443;
    launch = Math.min(height * .69, target + radius * 2.25);
    backdrop.width = canvas.width;
    backdrop.height = canvas.height;
    sky.setTransform(density, 0, 0, density, 0, 0);
    paintBackdrop();
  }

  function ambient(tone) {
    ctx.save();
    ctx.translate(center, target);
    const glow = ctx.createRadialGradient(0, 0, radius * .72, 0, 0, radius * 2.27);
    glow.addColorStop(0, tone + '78');
    glow.addColorStop(.52, tone + '19');
    glow.addColorStop(1, tone + '00');
    circle(ctx, 0, 0, radius * 2.27, glow);
    ctx.strokeStyle = '#ffe1a850';
    ctx.lineWidth = .8;
    circle(ctx, 0, 0, radius * 1.48);
    ctx.stroke();
    ctx.setLineDash([2, 7]);
    circle(ctx, 0, 0, radius * 1.64);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate(i * TAU / 4);
      polygon(ctx, [[0, -radius * 1.53], [3, -radius * 1.48], [0, -radius * 1.43],
        [-3, -radius * 1.48]], tone);
      ctx.restore();
    }
    ctx.restore();

    const time = reducedMotion ? 0 : clock;
    for (let i = 0; i < 23; i++) {
      const spread = 1 + (i * 13 % 32) / 22;
      const angle = i * 2.4 + time * (.13 + i % 4 * .02);
      const x = center + Math.cos(angle) * radius * spread;
      const y = target + Math.sin(angle) * radius * spread;
      ctx.globalAlpha = .14 + (Math.sin(time + i * 5) + 1) * .20;
      circle(ctx, x, y, i % 5 === 0 ? 1.8 : .85, tone);
    }
    ctx.globalAlpha = 1;
  }

  function drawTarget(game) {
    const scale = radius / 105;
    ctx.save();
    ctx.translate(center, target);
    ctx.scale(scale, scale);
    ctx.rotate(game.angle);
    for (const peg of game.pegs) {
      ctx.save();
      ctx.rotate(peg.angle - IMPACT_ANGLE);
      ctx.translate(0, 91);
      knife(ctx, peg.owner, .83);
      ctx.restore();
    }
    ctx.rotate(-game.angle);
    ctx.shadowColor = '#210f21c7';
    ctx.shadowBlur = 22 * scale;
    ctx.shadowOffsetY = 13 * scale;
    circle(ctx, 0, 8, 106, '#532b2d');
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    ctx.rotate(game.angle);
    ctx.drawImage(timber, -112, -112, 224, 224);
    ctx.rotate(-game.angle);
    const glare = linear(ctx, -74, -76, 85, 88, [[0, '#fff0b577'], [.45, '#ffd59b00'], [.74, '#713b3400'], [1, '#351b3180']]);
    circle(ctx, 0, 0, 95, glare);
    ctx.restore();
  }

  function drawLaunch(game) {
    if (game.phase !== 'playing' && game.phase !== 'title') return;
    const scale = radius / 105;
    const paint = PLAYERS[game.turn].color;
    const bottom = target + radius * .97;
    const titleLaunch = Math.min(launch - 24 * scale, height * .938 - 185 - 70 * scale);
    if (game.phase === 'title' && titleLaunch < target + radius * 1.58) return;
    const rest = game.phase === 'title' ? titleLaunch : launch;
    const y = game.flight
      ? mix(launch, bottom, clamp(game.flight.time / FLIGHT_TIME) ** 1.25)
      : rest + (reducedMotion ? 0 : Math.sin(clock * 3.3) * 3 * scale);
    ctx.fillStyle = linear(ctx, center, bottom, center, launch + 33, [[0, paint + '95'], [1, paint + '08']]);
    ctx.fillRect(center - .5, bottom + 5, 1, launch - bottom);
    if (game.flight) {
      const trail = linear(ctx, center, y, center, y + 110 * scale, [[0, paint + 'b0'], [1, paint + '00']]);
      polygon(ctx, [[center - 4, y + 18 * scale], [center + 4, y + 18 * scale],
        [center + 1, y + 110 * scale], [center - 1, y + 110 * scale]], trail);
    }
    ctx.save();
    ctx.translate(center, y);
    knife(ctx, game.turn, scale);
    ctx.restore();
  }

  function burst(event) {
    if (event.type !== 'clash' && event.type !== 'hit') return;
    const clash = event.type === 'clash';
    const color = clash ? '#ff966f' : PLAYERS[event.owner].color;
    shake = reducedMotion ? 0 : clash ? 11 : event.precision ? 5 : 3;
    flash = clash ? .85 : .55;
    flashColor = color;
    if (clash && !reducedMotion) rebound = { age: 0, owner: event.owner };
    const count = reducedMotion ? 4 : clash || event.precision ? 25 : 13;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 35 + Math.random() * 205;
      const life = .25 + Math.random() * .37;
      particles.push({ x: 0, y: 0, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 35,
        life, max: life, size: 1 + Math.random() * 3, color: i % 3 === 0 ? '#fff0c7' : color });
    }
    popups.push({ age: 0, color, label: clash ? 'CLASH' : event.precision ? 'PERFECT GAP' : 'CLEAN HIT',
      score: clash ? '' : '+' + event.points, streak: event.streak ?? 0, owner: event.owner });
  }

  function clearEffects() {
    particles = [];
    popups = [];
    rebound = null;
    shake = flash = 0;
  }

  function render(game, dt) {
    if (!width || !height) return;
    clock += dt;
    const effectStep = game.phase === 'paused' ? 0 : dt;
    shake = Math.max(0, shake - effectStep * 35);
    flash = Math.max(0, flash - effectStep * 2.9);
    ctx.drawImage(backdrop, 0, 0, width, height);
    ctx.save();
    if (shake) ctx.translate(Math.sin(clock * 118) * shake, Math.cos(clock * 103) * shake * .5);
    ambient(LEVELS[game.level].tone);
    drawTarget(game);
    drawLaunch(game);
    const hitY = target + radius * .93;
    if (rebound) {
      rebound.age += effectStep;
      const { age, owner } = rebound;
      if (age >= .5) rebound = null;
      else {
        ctx.save();
        ctx.globalAlpha = clamp((.5 - age) * 4);
        ctx.translate(center + age * radius * .92, hitY + age * 50 + age * age * 420);
        ctx.rotate(age * 15);
        knife(ctx, owner, radius / 105);
        ctx.restore();
      }
    }
    if (flash) {
      ctx.globalAlpha = flash;
      circle(ctx, center, hitY, 7 + (1 - flash) * 17);
      ctx.lineWidth = 2;
      ctx.strokeStyle = flashColor;
      ctx.stroke();
    }
    for (const mote of particles) {
      mote.life -= effectStep;
      mote.x += mote.vx * effectStep;
      mote.y += mote.vy * effectStep;
      mote.vy += 285 * effectStep;
      ctx.globalAlpha = clamp(mote.life / mote.max);
      ctx.fillStyle = mote.color;
      ctx.fillRect(center + mote.x, hitY + mote.y, mote.size, mote.size * .65);
    }
    particles = particles.filter(mote => mote.life > 0);
    for (const popup of popups) {
      popup.age += effectStep;
      const x = center + radius * (popup.owner === 0 ? -.99 : .99);
      const y = hitY + 32 - (reducedMotion ? 0 : popup.age * 43);
      ctx.globalAlpha = clamp((.95 - popup.age) * 4);
      ctx.textAlign = 'center';
      ctx.shadowColor = '#251526';
      ctx.shadowBlur = 5;
      ctx.fillStyle = popup.color;
      ctx.font = '900 22px system-ui';
      ctx.fillText(popup.score || popup.label, x, y);
      if (popup.score) {
        ctx.font = '800 10px system-ui';
        ctx.fillText(popup.streak > 1 ? popup.streak + '× PERFECT' : popup.label, x, y + 14);
      }
      ctx.shadowBlur = 0;
    }
    popups = popups.filter(popup => popup.age < .95);
    ctx.restore();
  }

  return { resize, render, burst, clearEffects };
}
