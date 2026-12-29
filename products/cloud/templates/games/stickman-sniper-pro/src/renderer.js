import { FIELD, LANES, PALETTE, STAGES } from './config.js';

const { width, height } = FIELD;
const standardFont = 'system-ui, sans-serif';
const random = (index, seed = 1) => ((Math.sin(index * 127.1 + seed * 311.7) * 43758.5453) % 1 + 1) % 1;

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
}

function line(ctx, points, color, thickness = 1) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.lineWidth = thickness;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function fill(ctx, color, x, y, w, h) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function building(ctx, lane, index) {
  const x = lane.from - 22;
  const y = lane.y;
  const w = lane.to - lane.from + 44;
  const facade = ctx.createLinearGradient(0, y, 0, y + 125);
  facade.addColorStop(0, index === 3 ? '#263644' : '#233547');
  facade.addColorStop(.15, '#182432');
  facade.addColorStop(1, '#0a111a');
  fill(ctx, facade, x, y, w, height - y);
  fill(ctx, '#080f1b', x - 3, y, w + 6, 8);
  fill(ctx, '#6b777f', x - 3, y - 1, w + 6, 2);
  fill(ctx, '#293b4c', x, y + 11, w, 3);
  for (let wy = y + 25; wy < height - 8; wy += 26) {
    for (let wx = x + 13; wx < x + w - 15; wx += 28) {
      const light = random(wx + wy, index);
      fill(ctx, '#0a101a', wx - 2, wy - 2, 17, 11);
      fill(ctx, light > .85 ? '#e6a4619c' : light > .53 ? '#577b8c87' : '#293b4b', wx, wy, 13, 7);
      fill(ctx, '#0e1720', wx + 5, wy, 1, 7);
    }
  }
  for (const edge of [x + 6, x + w - 6]) {
    fill(ctx, '#40536444', edge, y + 10, 2, height - y);
  }
}

function structure(ctx, box) {
  const { x, y, width: w, height: h } = box;
  const metal = ctx.createLinearGradient(x, y, x + w, y + h);
  metal.addColorStop(0, '#526573');
  metal.addColorStop(.38, '#2c3c4d');
  metal.addColorStop(1, '#111a28');
  fill(ctx, '#0a121c66', x + 5, y + 5, w, h - 5);
  fill(ctx, metal, x, y, w, h);
  fill(ctx, '#a1b4bb', x, y, w, 2);
  fill(ctx, '#181e29', x + 5, y + 8, w - 10, h - 14);
  for (let row = y + 11; row < y + h - 5; row += 5) fill(ctx, '#445463', x + 7, row, w - 15, 2);
  fill(ctx, '#f6bc73', x + w - 7, y + 5, 3, 2);
}

function drawFigure(ctx, figure, clock) {
  const { x, y, walk, direction, marked, fall, speed, pattern, index } = figure;
  const color = marked ? PALETTE.target : PALETTE.civilian;
  const stepping = speed && (pattern !== 'burst' || (clock + index * .53) % 2.3 < 1.65);
  const stride = stepping ? Math.sin(walk) * 11 : 0;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(figure.lane.scale, figure.lane.scale);
  ctx.fillStyle = '#04080ca0';
  ctx.beginPath();
  ctx.ellipse(2, 0, 19, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  if (fall >= 0) {
    ctx.rotate(direction * Math.min(1.48, fall * 4.5));
    ctx.globalAlpha = Math.max(.21, 1 - fall * .62);
  }

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const skeleton = [
    [[0, -25], [-6 - stride * .55, -13], [-7 - stride, -3]],
    [[0, -25], [6 + stride * .55, -13], [8 + stride, -3]],
    [[0, -38], [0, -22]],
    [[0, -36], [direction * 7 - stride * .4, -28], [direction * 10 - stride * .7, -22]],
    [[0, -36], [-direction * 7 + stride * .4, -29], [-direction * 8 + stride * .7, -23]],
  ];
  for (const limb of skeleton) line(ctx, limb, '#0b131c', 7.5);
  for (const limb of skeleton) line(ctx, limb, '#60717c', 2.7);
  line(ctx, [[-6, -36], [2, -34], [6, -37]], color, 3);
  circle(ctx, 0, -50, 10);
  const head = ctx.createLinearGradient(-6, -59, 5, -42);
  head.addColorStop(0, '#a2b0b6');
  head.addColorStop(.32, '#536675');
  head.addColorStop(1, '#131e29');
  ctx.fillStyle = head;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#0b141f';
  ctx.stroke();
  line(ctx, [[-4, -54], [3, -55]], '#d0d9dc87', 1.3);

  if (fall < 0) {
    ctx.shadowColor = color;
    ctx.shadowBlur = 9;
    if (marked) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, -77);
      ctx.lineTo(5, -71);
      ctx.lineTo(0, -65);
      ctx.lineTo(-5, -71);
      ctx.closePath();
      ctx.fill();
    } else {
      circle(ctx, 0, -71, 4);
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function scope(ctx, scene, x, y, radius, title) {
  ctx.save();
  ctx.fillStyle = title ? '#0e172e24' : '#060b175c';
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.moveTo(x + radius, y);
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill('evenodd');
  circle(ctx, x, y, radius);
  ctx.save();
  ctx.clip();
  const zoom = title ? 1.31 : 1.1;
  ctx.drawImage(scene, x * (1 - zoom), y * (1 - zoom), width * zoom, height * zoom);
  const glass = ctx.createRadialGradient(x - 25, y - 34, 10, x, y, radius);
  glass.addColorStop(0, '#9ee9d315');
  glass.addColorStop(.65, '#66d0bb05');
  glass.addColorStop(1, '#090f22ba');
  ctx.fillStyle = glass;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  ctx.restore();

  const rim = ctx.createLinearGradient(x - radius, y - radius, x + radius, y + radius);
  rim.addColorStop(0, '#e4d5c5');
  rim.addColorStop(.36, '#5c7588');
  rim.addColorStop(.7, '#2c3a4c');
  rim.addColorStop(1, '#c69b72');
  for (const [offset, weight, color] of [[0, 4, '#080d16'], [4, 1.2, rim], [10, .8, '#cfddda6e']]) {
    circle(ctx, x, y, radius + offset);
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.stroke();
  }
  for (let i = 0; i < 48; i += 1) {
    const angle = i * Math.PI / 24;
    const inner = radius - (i % 4 ? 8 : 15);
    const outer = radius - 3;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    line(ctx, [[x + inner * cos, y + inner * sin], [x + outer * cos, y + outer * sin]], '#d7ded88c', i % 4 ? .65 : 1.25);
  }
  for (const sign of [-1, 1]) {
    line(ctx, [[x + sign * (radius - 17), y], [x + sign * 10, y]], '#e6eee0a0');
    line(ctx, [[x, y + sign * (radius - 17)], [x, y + sign * 10]], '#e6eee0a0');
    line(ctx, [[x + sign * 36, y - 5], [x + sign * 36, y + 5]], '#eff0dcc0');
  }
  circle(ctx, x, y, 2);
  ctx.fillStyle = '#ffcb86';
  ctx.shadowColor = '#ff9966';
  ctx.shadowBlur = 8;
  ctx.fill();
  ctx.restore();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  const scene = document.createElement('canvas');
  for (const surface of [backdrop, scene]) {
    surface.width = width;
    surface.height = height;
  }
  const scenery = backdrop.getContext('2d');
  const world = scene.getContext('2d');
  const photo = new Image();
  photo.src = './assets/bg.jpg';

  const particles = [];
  const captions = [];
  const quietMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let lastLevel = -1;
  let hadPhoto = false;
  let recoil = 0;

  function resize() {
    const { width: cssWidth, height: cssHeight } = canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(cssWidth * ratio));
    canvas.height = Math.max(1, Math.round(cssHeight * ratio));
  }

  function paintBackdrop(level, hasPhoto) {
    const sky = scenery.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, PALETTE.sky);
    sky.addColorStop(.57, '#9a6b60');
    sky.addColorStop(1, PALETTE.ground);
    fill(scenery, sky, 0, 0, width, height);
    if (hasPhoto) {
      const scale = Math.max(width / photo.naturalWidth, height / photo.naturalHeight);
      const w = photo.naturalWidth * scale;
      const h = photo.naturalHeight * scale;
      scenery.drawImage(photo, (width - w) / 2, (height - h) / 2, w, h);
    } else {
      for (let i = 0; i < 38; i += 1) {
        const h = 24 + random(i) * 112;
        fill(scenery, i % 2 ? '#283745' : '#304151', i * 27, 391 - h, 24, h);
      }
    }
    scenery.globalAlpha = .23;
    fill(scenery, STAGES[level].tint, 0, 0, width, height);
    scenery.globalAlpha = 1;
    const shade = scenery.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, '#080e1db2');
    shade.addColorStop(.45, '#111c3100');
    shade.addColorStop(1, '#080e1ce0');
    fill(scenery, shade, 0, 0, width, height);
    for (const [index, lane] of LANES.entries()) building(scenery, lane, index);
    for (const [x, y] of [[277, 330], [588, 318], [862, 337]]) {
      line(scenery, [[x, y], [x, y - 92]], '#263340', 2);
      line(scenery, [[x - 10, y - 74], [x + 12, y - 74]], '#3d4a52', 1);
      line(scenery, [[x - 6, y - 62], [x + 7, y - 62]], '#3d4a52', 1);
    }
    lastLevel = level;
    hadPhoto = hasPhoto;
  }

  function renderWorld(state) {
    const hasPhoto = photo.complete && photo.naturalWidth > 0;
    if (lastLevel !== state.level || hadPhoto !== hasPhoto) paintBackdrop(state.level, hasPhoto);
    world.drawImage(backdrop, 0, 0);
    const time = state.ambience;
    const haze = world.createLinearGradient(0, 309, 0, 422);
    haze.addColorStop(0, '#acbed100');
    haze.addColorStop(.62, '#92adcf22');
    haze.addColorStop(1, '#637a9800');
    fill(world, haze, 0, 309, width, 113);
    for (const [index, [x, y]] of [[277, 238], [588, 226], [862, 245]].entries()) {
      const glow = .4 + (1 + Math.sin(time * 2.7 + index * 2)) * .26;
      world.globalAlpha = glow;
      world.shadowColor = '#fb7666';
      world.shadowBlur = 11;
      fill(world, '#ff8a74', x - 1, y - 1, 3, 3);
      world.globalAlpha = 1;
      world.shadowBlur = 0;
    }
    if (!quietMotion.matches) {
      for (let i = 0; i < 34; i += 1) {
        const x = (random(i, 3) * width + time * (3 + i % 7)) % width;
        const y = 170 + random(i, 8) * 310 + Math.sin(time + i) * 4;
        fill(world, i % 4 ? '#c8e1ed40' : '#ffd09988', x, y, i % 3 + .6, .8);
      }
    }
    const ordered = [...state.figures].sort((a, b) => a.y - b.y || a.index - b.index);
    for (const figure of ordered) drawFigure(world, figure, state.phase === 'title' ? time : state.clock);
    for (const box of state.cover) structure(world, box);
    if (state.phase === 'title') {
      drawFigure(world, {
        x: 718, y: 337, lane: { scale: 1.42 }, index: 0,
        walk: 0, direction: -1, marked: true, fall: -1, speed: 0,
      }, time);
    }
  }

  function shot(event) {
    const { x, y, type, label } = event;
    const color = type === 'civilian' ? PALETTE.danger : type === 'miss' ? '#d7e6ed' : PALETTE.gold;
    recoil = 1;
    captions.push({ x, y, label, color, age: 0 });
    if (quietMotion.matches) return;
    const count = type === 'precision' ? 26 : 11;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 26 + Math.random() * 145;
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: .28 + Math.random() * .47, color });
    }
  }

  function advanceEffects(dt) {
    recoil = Math.max(0, recoil - dt * 4.8);
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 85 * dt;
    }
    for (let i = captions.length - 1; i >= 0; i -= 1) {
      captions[i].age += dt;
      if (captions[i].age > .95) captions.splice(i, 1);
    }
  }

  function draw(state, dt) {
    if (state.phase !== 'paused') advanceEffects(dt);
    world.clearRect(0, 0, width, height);
    renderWorld(state);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.drawImage(scene, 0, 0);
    ctx.save();
    if (recoil && !quietMotion.matches) {
      ctx.translate(Math.sin(recoil * 25) * recoil * 5, Math.cos(recoil * 20) * recoil * 3);
      ctx.drawImage(scene, 0, 0);
    }
    const title = state.phase === 'title';
    if (title) {
      const sway = quietMotion.matches ? 0 : Math.sin(state.ambience * .8) * 11;
      scope(ctx, scene, 713 + sway, 295, 153, true);
    } else {
      scope(ctx, scene, state.aim.x, state.aim.y, FIELD.scope, false);
    }

    if (recoil > .68 && !quietMotion.matches) {
      const flash = ctx.createRadialGradient(state.aim.x, state.aim.y, 0, state.aim.x, state.aim.y, 95);
      flash.addColorStop(0, `rgba(255, 218, 167, ${(recoil - .68) * 1.3})`);
      flash.addColorStop(1, '#ffad5f00');
      fill(ctx, flash, state.aim.x - 95, state.aim.y - 95, 190, 190);
    }
    for (const p of particles) {
      ctx.globalAlpha = Math.min(1, p.life * 2);
      line(ctx, [[p.x, p.y], [p.x - p.vx * .036, p.y - p.vy * .036]], p.color, 1.6);
    }
    ctx.shadowColor = '#060b14';
    ctx.shadowBlur = 6;
    ctx.textAlign = 'center';
    ctx.font = `800 19px ${standardFont}`;
    for (const caption of captions) {
      ctx.globalAlpha = Math.min(1, (1 - caption.age) * 3);
      ctx.fillStyle = caption.color;
      const rise = quietMotion.matches ? 25 : 20 + caption.age * 45;
      ctx.fillText(caption.label, Math.max(102, Math.min(width - 102, caption.x)), Math.max(25, caption.y - rise));
    }
    ctx.restore();
  }

  function reset() {
    recoil = 0;
    particles.length = 0;
    captions.length = 0;
  }

  resize();
  return { resize, draw, shot, reset };
}
