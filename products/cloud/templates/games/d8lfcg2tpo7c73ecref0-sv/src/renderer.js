import { FIELD, LEVELS, PALETTES, SPIRITS } from './config.js';
import { clamp, scopeRadius } from './game.js';

const TAU = Math.PI * 2;
const rings = '#cbff9d';
const ink = '#071411';
const randomFrom = seed => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};

function oval(ctx, x, y, rx, ry, color, angle = 0) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fill();
}

function line(ctx, color, width, ...points) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let index = 2; index < points.length; index += 2) ctx.lineTo(points[index], points[index + 1]);
  ctx.stroke();
}

function glow(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'transparent');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function tree(ctx, x, base, height, width, color, edge, random) {
  const bend = (random() - 0.5) * height * 0.28;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x - width * 1.25, base + 6);
  ctx.bezierCurveTo(x - width * 0.42, base - 30, x + bend * 0.25 - width * 0.4, base - height * 0.56, x + bend - width * 0.25, base - height);
  ctx.lineTo(x + bend + width * 0.2, base - height);
  ctx.bezierCurveTo(x + bend * 0.4 + width * 0.42, base - height * 0.52, x + width * 0.35, base - 20, x + width * 1.3, base + 7);
  ctx.fill();
  for (let arm = 0; arm < 3; arm++) {
    const side = arm % 2 === 0 ? -1 : 1;
    const y = base - height * (0.54 + arm * 0.13);
    const reach = (30 + random() * 136) * side;
    const endY = y - 25 - random() * 55;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + bend * 0.55, y + width * 0.2);
    ctx.quadraticCurveTo(x + reach * 0.62, y - 18, x + bend + reach, endY);
    ctx.quadraticCurveTo(x + reach * 0.64, y - 30, x + bend * 0.5, y - width * 0.19);
    ctx.fill();
    for (let leaf = 0; leaf < 10; leaf++) {
      const scale = random();
      oval(ctx, x + bend + reach + (random() - 0.5) * 115, endY - random() * 29,
        10 + scale * 41, 3 + scale * 11, leaf % 4 ? color : edge, (random() - 0.5) * 0.55);
    }
  }
  line(ctx, edge, 1, x - width * 0.27, base - 2, x - width * 0.12 + bend * 0.4, base - height * 0.49);
}

function frond(ctx, x, y, size, angle, color, shine) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size);
  ctx.fillStyle = color;
  for (let index = 0; index < 8; index++) {
    const position = index / 8;
    const height = -position * 93;
    const length = 26 * (1 - position) + 3;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(0, height + 8);
      ctx.quadraticCurveTo(length * 0.75 * side, height + 6, length * side, height - 8);
      ctx.quadraticCurveTo(length * 0.4 * side, height - 10, 0, height);
      ctx.fill();
    }
  }
  line(ctx, shine, 1, 0, 13, 0, -96);
  ctx.restore();
}

function ground(ctx, random, y, color, roughness) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-60, FIELD.height + 60);
  for (let x = -60; x <= FIELD.width + 60; x += 30) {
    ctx.lineTo(x, y + Math.sin(x / 90) * roughness + (random() - 0.5) * roughness);
  }
  ctx.lineTo(FIELD.width + 60, FIELD.height + 60);
  ctx.fill();
}

function forestLayer(palette) {
  const surface = document.createElement('canvas');
  surface.width = FIELD.width;
  surface.height = FIELD.height;
  const ctx = surface.getContext('2d');
  const random = randomFrom(2607);

  for (let index = 0; index < 37; index++) {
    ctx.globalAlpha = 0.18 + random() * 0.24;
    tree(ctx, index * 35 + random() * 37, 538 + random() * 65, 455 + random() * 250,
      5 + random() * 16, palette.dark, palette.mist, random);
  }
  ctx.globalAlpha = 1;
  for (const [y, opacity] of [[460, '38'], [547, '55'], [625, '45']]) {
    const mist = ctx.createLinearGradient(0, y - 60, 0, y + 65);
    mist.addColorStop(0, 'transparent');
    mist.addColorStop(0.52, palette.mist + opacity);
    mist.addColorStop(1, 'transparent');
    ctx.fillStyle = mist;
    ctx.fillRect(0, y - 60, FIELD.width, 125);
  }

  for (let index = 0; index < 19; index++) {
    const x = index * 70 + (random() - 0.5) * 70;
    tree(ctx, x, 555 + random() * 75, 520 + random() * 215, 14 + random() * 42,
      index % 3 ? palette.dark + 'bd' : palette.dark, palette.leaf + '77', random);
  }

  ground(ctx, random, 601, palette.dark + 'c9', 24);
  ground(ctx, random, 666, ink + 'e8', 29);

  // Broken terraces and moss mark the depth of each clearing.
  for (let index = 0; index < 24; index++) {
    const x = random() * FIELD.width;
    const y = 525 + random() * 149;
    const w = 16 + random() * 94;
    const h = 5 + random() * 17;
    ctx.fillStyle = palette.dark;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w * 0.13, y - h * 0.6);
    ctx.lineTo(x + w * 0.84, y - h);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w * 0.94, y + h);
    ctx.lineTo(x + w * 0.1, y + h);
    ctx.fill();
    line(ctx, palette.leaf + '87', 1.4, x + 3, y - 1, x + w * 0.8, y - h * 0.66);
  }
  for (let index = 0; index < 187; index++) {
    const x = random() * FIELD.width;
    const y = 570 + random() * 258;
    frond(ctx, x, y, 0.2 + random() * (y / 600), (random() - 0.5) * 2.3,
      index % 3 ? palette.leaf + '5c' : palette.dark, palette.mist + '54');
  }
  return surface;
}

function spiritArt(ctx, x, y, scale, species, age, hero = false) {
  const { glow: light, shade } = SPIRITS[species];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const twist = Math.sin(age * 3) * 4;
  glow(ctx, 0, 0, hero ? 63 : 39, light + (hero ? '54' : '51'));
  ctx.shadowColor = '#000c';
  ctx.shadowBlur = 11;
  ctx.shadowOffsetY = 7;
  const body = ctx.createLinearGradient(-17, -20, 20, 24);
  body.addColorStop(0, light);
  body.addColorStop(0.26, shade);
  body.addColorStop(0.64, '#1c3837');
  body.addColorStop(1, '#10201f');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-21, -7);
  ctx.quadraticCurveTo(-23, -22, -26, -30);
  ctx.quadraticCurveTo(-13, -25, -8, -21);
  ctx.quadraticCurveTo(0, -27, 10, -21);
  ctx.quadraticCurveTo(18, -31, 24, -29);
  ctx.quadraticCurveTo(20, -21, 23, -8);
  ctx.bezierCurveTo(28, 11, 9, 20, 20 + twist, 31);
  ctx.quadraticCurveTo(4, 29, -4, 19);
  ctx.quadraticCurveTo(-10, 26, -24 + twist, 24);
  ctx.quadraticCurveTo(-20, 15, -24, 6);
  ctx.quadraticCurveTo(-27, 0, -21, -7);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  line(ctx, light + 'b8', 0.75, -24, -28, -19, -14, -20, -9);
  line(ctx, light + '90', 0.6, 10, -21, 21, -27, 19, -20);
  oval(ctx, -9, -4, 7.3, 4.6, '#0d2825', 0.34);
  oval(ctx, 9, -4, 7.3, 4.6, '#0d2825', -0.34);
  ctx.shadowColor = light;
  ctx.shadowBlur = 7;
  oval(ctx, -8, -4, 4.4, 1.7, light, 0.36);
  oval(ctx, 8, -4, 4.4, 1.7, light, -0.36);
  ctx.shadowBlur = 0;
  line(ctx, light + 'b5', 1, -2, -14, 0, -17, 2, -14, 0, -11, -2, -14);
  if (species === 'ward') {
    ctx.rotate(age * 0.5);
    ctx.setLineDash([8, 5, 2, 5]);
    ctx.strokeStyle = light + 'c4';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, 0, 32, 30, 0, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const photo = new Image();
  photo.src = new URL('../assets/bg.jpg', import.meta.url).href;
  const forests = new Map();
  const random = randomFrom(2017);
  const motes = Array.from({ length: 38 }, () => ({
    x: random() * FIELD.width, y: 170 + random() * 500, rate: 0.4 + random(),
    size: 0.6 + random() * 1.75, phase: random() * TAU,
  }));
  let view = { width: FIELD.viewWidth, height: 820 };
  let particles = [];
  let flares = [];
  let shake = 0;
  let ratio = 1;

  function resize(width, height, pixelRatio) {
    view = { width: FIELD.viewWidth, height: height * FIELD.viewWidth / width };
    ratio = width * Math.min(pixelRatio, 2) / FIELD.viewWidth;
    canvas.width = Math.max(1, Math.round(view.width * ratio));
    canvas.height = Math.max(1, Math.round(view.height * ratio));
    return view;
  }

  function backdrop(palette, camera, age) {
    const { width, height } = view;
    const sky = ctx.createLinearGradient(0, 0, width * 0.43, height);
    sky.addColorStop(0, '#071611');
    sky.addColorStop(0.43, palette.sky);
    sky.addColorStop(0.61, palette.mist);
    sky.addColorStop(1, ink);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    if (photo.complete && photo.naturalWidth) {
      const scale = Math.max((width + 60) / photo.naturalWidth, height / photo.naturalHeight);
      const w = photo.naturalWidth * scale;
      const h = photo.naturalHeight * scale;
      ctx.globalAlpha = 0.54;
      const shift = (FIELD.center.x - camera.x) * 0.16;
      ctx.drawImage(photo, (width - w) / 2 + shift, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
      ctx.fillStyle = palette.sky + '64';
      ctx.fillRect(0, 0, width, height);
    }
    glow(ctx, width * 0.71 + Math.sin(age * 0.23) * 12, height * 0.37, width * 0.79, palette.glow + '5c');
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);
    if (!forests.has(palette)) forests.set(palette, forestLayer(palette));
    ctx.drawImage(forests.get(palette), 0, 0);
    for (const mote of motes) {
      if (Math.abs(mote.x - camera.x) > width * 0.65) continue;
      const x = mote.x + Math.sin(age * mote.rate + mote.phase) * 15;
      const y = mote.y + Math.cos(age * 0.5 + mote.phase) * 21;
      ctx.globalAlpha = 0.23 + Math.sin(age * mote.rate + mote.phase) ** 2 * 0.65;
      oval(ctx, x, y, mote.size, mote.size, palette.glow);
    }
    ctx.restore();

    const vignette = ctx.createRadialGradient(width * 0.55, height * 0.5, width * 0.18, width * 0.5, height * 0.49, height * 0.66);
    vignette.addColorStop(0, 'transparent');
    vignette.addColorStop(1, '#030e0be0');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  function arc(x, y, radius, start, end, color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(x, y, radius, start, end);
    ctx.stroke();
  }

  function titleArt(age) {
    const { width, height } = view;
    const x = width * 0.735;
    const y = height * 0.627 + Math.sin(age * 0.92) * 6;
    glow(ctx, x, y, 146, '#aaffab38');
    for (let mark = 0; mark < 30; mark++) {
      const angle = mark * TAU / 30 + age * 0.025;
      const near = mark % 5 ? 90 : 85;
      line(ctx, '#ceffac62', 0.7, x + Math.cos(angle) * near, y + Math.sin(angle) * near,
        x + Math.cos(angle) * 94, y + Math.sin(angle) * 94);
    }
    arc(x, y, 80, 0, TAU, '#d8ffa050', 0.65);
    arc(x, y, 100, 0.43, 2.36, '#d8ffa077', 0.8);
    arc(x, y, 100, 3.62, 5.77, '#d8ffa077', 0.8);
    spiritArt(ctx, x, y, 2.16, 'wisp', age, true);
  }

  function projection(x, y, camera) {
    return {
      x: (x - camera.x) * camera.zoom + view.width / 2,
      y: (y - camera.y) * camera.zoom + view.height / 2,
    };
  }

  function renderSpirits(state, camera) {
    let left = 0;
    let right = 0;
    for (const spirit of state.spirits) {
      if (spirit.found) continue;
      const point = projection(spirit.px, spirit.py, camera);
      if (point.x < 26) left++;
      if (point.x > view.width - 26) right++;
      if (point.x < -48 || point.x > view.width + 48) continue;
      ctx.globalAlpha = spirit.visibility;
      spiritArt(ctx, point.x, point.y, 0.66 * camera.zoom, spirit.kind, state.age + spirit.offset);
      ctx.globalAlpha = 1;
    }
    return { left, right };
  }

  function optics(camera, scoped, markers, age) {
    const x = view.width / 2;
    const y = view.height / 2;
    const progress = scoped ? clamp((camera.zoom - 1) / (FIELD.zoom - 1), 0, 1) : 0;
    const radius = scopeRadius(view);
    if (progress > 0.01) {
      ctx.fillStyle = '#030e0deb';
      ctx.globalAlpha = progress;
      ctx.beginPath();
      ctx.rect(0, 0, view.width, view.height);
      ctx.arc(x, y, radius, 0, TAU, true);
      ctx.fill();
      arc(x, y, radius, 0, TAU, '#a4dbacb2', 1.5);
      arc(x, y, radius + 6, 0, TAU, '#a4dbac55', 1);
      arc(x, y, radius - 8, 0, TAU, '#a4dbac47', 0.8);
      for (let mark = 0; mark < 24; mark++) {
        const angle = TAU * mark / 24;
        const inside = radius - (mark % 6 === 0 ? 16 : 9);
        line(ctx, '#dcffbd88', 0.8, x + Math.cos(angle) * inside, y + Math.sin(angle) * inside,
          x + Math.cos(angle) * (radius - 4), y + Math.sin(angle) * (radius - 4));
      }
      ctx.globalAlpha = 1;
    }
    const length = 15 + progress * 21;
    for (const sign of [-1, 1]) {
      line(ctx, '#071710ba', 2.5, x + 5 * sign, y, x + length * sign, y);
      line(ctx, '#071710ba', 2.5, x, y + 5 * sign, x, y + length * sign);
      line(ctx, '#d9ffc1c6', 0.9, x + 5 * sign, y, x + length * sign, y);
      line(ctx, '#d9ffc1c6', 0.9, x, y + 5 * sign, x, y + length * sign);
    }
    oval(ctx, x, y, 1.25, 1.25, rings);
    ctx.globalAlpha = 0.66 + Math.sin(age * 2) * 0.13;
    for (const [count, direction] of [[markers.left, -1], [markers.right, 1]]) {
      if (!count) continue;
      const edge = direction === -1 ? 16 : view.width - 16;
      line(ctx, rings, 1.4, edge - direction * 4, y - 7, edge + direction * 3, y, edge - direction * 4, y + 7);
      if (count > 1) line(ctx, rings, 0.75, edge - direction * 9, y - 5, edge - direction * 4, y, edge - direction * 9, y + 5);
    }
    ctx.globalAlpha = 1;
  }

  function addEffect(event, info) {
    if (event === 'start' || event === 'clear') {
      particles = [];
      flares = [];
      shake = 0;
      return;
    }
    if (!['hit', 'miss', 'blocked'].includes(event)) return;
    const hit = event === 'hit';
    const color = hit ? SPIRITS[info.kind].glow : event === 'blocked' ? '#e8b7ff' : '#c4ddcd';
    flares.push({ ...info, color, age: 0, event });
    shake = reducedMotion ? 0 : hit ? 5 : 2;
    const count = reducedMotion ? 0 : hit ? 22 : 7;
    for (let index = 0; index < count; index++) {
      const angle = random() * TAU;
      const speed = 18 + random() * 115;
      particles.push({
        x: info.x, y: info.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life: 0.25 + random() * 0.46, size: 0.8 + random() * 2.9, color,
      });
    }
  }

  function effects(camera, dt) {
    for (const particle of particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 65 * dt;
      if (particle.life <= 0) continue;
      const point = projection(particle.x, particle.y, camera);
      ctx.globalAlpha = Math.min(1, particle.life * 2.7);
      oval(ctx, point.x, point.y, particle.size * 1.45, particle.size * 0.66, particle.color, particle.vx);
    }
    ctx.globalAlpha = 1;
    particles = particles.filter(particle => particle.life > 0);
    for (const flare of flares) {
      flare.age += dt;
      const { x, y } = projection(flare.x, flare.y, camera);
      const opacity = Math.max(0, 1 - flare.age * 2.8);
      ctx.globalAlpha = opacity;
      if (opacity > 0) {
        glow(ctx, x, y, 54 + flare.age * 50, flare.color + '66');
        arc(x, y, 4 + flare.age * 122, 0, TAU, flare.color, flare.event === 'hit' ? 2 : 1);
      }
      if (flare.event !== 'miss') {
        const label = flare.event === 'blocked' ? 'SCOPE REQUIRED' :
          flare.combo > 1 ? `+${flare.points}  ·  ×${flare.combo} CHAIN` : `+${flare.points}`;
        ctx.globalAlpha = clamp((0.86 - flare.age) * 4, 0, 1);
        ctx.fillStyle = flare.color;
        ctx.font = '800 14px system-ui';
        ctx.textAlign = 'center';
        ctx.shadowColor = ink;
        ctx.shadowBlur = 5;
        ctx.fillText(label, clamp(x, 74, view.width - 74), y - 27 - flare.age * 42);
        ctx.shadowBlur = 0;
      }
    }
    ctx.globalAlpha = 1;
    flares = flares.filter(flare => flare.age < 0.86);
  }

  function draw(state, age, dt) {
    const title = state.phase === 'title';
    const palette = PALETTES[LEVELS[state.index].palette];
    const motion = reducedMotion ? 0 : age;
    shake = Math.max(0, shake - dt * 26);
    const camera = title
      ? { x: FIELD.center.x + Math.sin(motion * 0.29) * 28, y: FIELD.center.y, zoom: 1.02 }
      : { x: state.x + Math.sin(age * 172) * shake, y: state.y + Math.cos(age * 144) * shake * 0.62, zoom: state.zoom };
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    backdrop(palette, camera, motion);
    if (title) {
      titleArt(motion);
      return;
    }
    const markers = renderSpirits(state, camera);
    optics(camera, state.scoped, markers, motion);
    effects(camera, dt);
  }

  return { resize, draw, addEffect };
}
