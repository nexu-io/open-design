import { HEIGHT, PALETTE, WIDTH } from './config.js';
import { pointOn, positionOn } from './game.js';

function rounded(ctx, x, y, width, height, radius, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fill();
}

function oval(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x, y, endX, endY, stops) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([offset, color]) => fill.addColorStop(offset, color));
  return fill;
}

function line(ctx, points, width, color) {
  ctx.beginPath();
  points.forEach(({ x, y }, index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

export function drawMark(ctx, color, x, y, size, fill) {
  const { mark } = PALETTE[color];
  if (mark === 'circle') {
    oval(ctx, x, y, size * 0.76, size * 0.76, fill);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size, mark === 'triangle' ? y + size * 0.72 : y);
  if (mark === 'diamond') ctx.lineTo(x, y + size);
  ctx.lineTo(x - size, mark === 'triangle' ? y + size * 0.72 : y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function rng(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function pine(ctx, x, y, scale, warm) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  oval(ctx, 4, 5, 17, 6, '#0b282941');
  rounded(ctx, -2.2, -15, 4.4, 20, 2, '#82684d');
  const fill = gradient(ctx, -10, -22, 12, -14, [
    [0, warm ? '#c3bd69' : '#83b98b'], [0.48, warm ? '#78964e' : '#4c9274'], [1, '#245851'],
  ]);
  for (const [tip, base, width] of [[-29, -3, 13], [-36, -12, 10], [-43, -21, 7]]) {
    ctx.beginPath();
    ctx.moveTo(0, tip);
    ctx.quadraticCurveTo(width * 0.5, base - 8, width, base - 2);
    ctx.quadraticCurveTo(1, base + 5, -width, base - 1);
    ctx.quadraticCurveTo(-width * 0.5, base - 9, 0, tip);
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.restore();
}

function terrain(ctx, board, image) {
  ctx.fillStyle = gradient(ctx, 0, 0, 0, HEIGHT, [
    [0, '#132e32'], [0.32, '#34554c'], [0.75, '#72916a'], [1, '#112c32'],
  ]);
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (image.naturalWidth) {
    const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.globalAlpha = 0.34;
    ctx.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    ctx.globalAlpha = 1;
  }

  // The river runs outside the yard and returns below the depot.
  ctx.beginPath();
  ctx.moveTo(-26, 157);
  ctx.bezierCurveTo(129, 237, -69, 385, 34, 505);
  ctx.bezierCurveTo(76, 563, 76, 582, 4, 651);
  ctx.bezierCurveTo(132, 723, 281, 665, 459, 566);
  ctx.lineWidth = 76;
  ctx.strokeStyle = '#234b49';
  ctx.stroke();
  ctx.lineWidth = 66;
  ctx.strokeStyle = gradient(ctx, 0, 300, 95, 590, [[0, '#436e70'], [1, '#32626a']]);
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#a5d0aa55';
  ctx.stroke();

  const rand = rng(119);
  for (let i = 0; i < 235; i++) {
    const x = rand() * WIDTH;
    const y = 204 + rand() * 463;
    const r = 0.6 + rand() * 2.4;
    oval(ctx, x, y, r * 1.5, r, i % 4 === 0 ? '#e3e7a35c' : '#24594c48');
  }

  const trackPoints = board.edges.flatMap((edge) => Array.from({ length: 14 }, (_, i) => pointOn(edge, i / 13)));
  const platforms = Object.values(board.nodes).filter((node) => node.color || node.id === 'depot');
  const scenery = [];
  for (let i = 0; i < 170; i++) {
    const x = 11 + rand() * (WIDTH - 22);
    const y = 233 + rand() * 405;
    const size = 0.32 + rand() * 0.36;
    if (trackPoints.some((p) => Math.abs(p.x - x) < 22 && Math.abs(p.y - y + 8) < 26)
      || platforms.some((p) => Math.abs(p.x - x) < 45 && Math.abs(p.y - y + 8) < 45)
      || scenery.some((p) => Math.hypot(p.x - x, p.y - y) < 20)) continue;
    scenery.push({ x, y, size, warm: rand() > 0.62 });
  }
  scenery.sort((a, b) => a.y - b.y);
  for (const { x, y, size, warm } of scenery) pine(ctx, x, y, size, warm);

  ctx.fillStyle = gradient(ctx, 0, 0, 0, HEIGHT, [
    [0, '#0e282deb'], [0.23, '#142f34da'], [0.34, '#18333524'],
    [0.77, '#18333500'], [0.86, '#142e32bf'], [1, '#10282efb'],
  ]);
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  ctx.strokeStyle = '#ddedcb14';
  ctx.lineWidth = 1;
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    ctx.ellipse(348, 100, 56 + 14 * i, 20 + 9 * i, -0.45, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function track(ctx, edge, active) {
  const samples = Array.from({ length: 25 }, (_, i) => pointOn(edge, i / 24));
  const rails = (offset) => samples.map(({ x, y, angle }) => ({
    x: x - Math.sin(angle) * offset, y: y + Math.cos(angle) * offset,
  }));
  if (!active) {
    line(ctx, samples, 27, '#253c3654');
    line(ctx, samples, 21, '#565749');
    line(ctx, samples, 17, '#777365');
    for (let distance = 4; distance < edge.length - 3; distance += 10) {
      const { x, y, angle } = positionOn(edge, distance);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      rounded(ctx, -2.25, -11.5, 5, 23, 1.5, '#403b32');
      rounded(ctx, -2.2, -10.5, 1.3, 21, 0.6, '#a38a60');
      ctx.restore();
    }
  }
  for (const offset of [-6, 6]) {
    const path = rails(offset);
    line(ctx, path, active ? 4 : 3.8, active ? '#70572e' : '#323d3a');
    line(ctx, path, active ? 2.35 : 1.65, active ? '#eccb82' : '#c2c2b0');
  }
}

function station(ctx, node, time, flash) {
  const { x, y, color } = node;
  const tone = PALETTE[color];
  ctx.save();
  ctx.translate(x, y);
  oval(ctx, 3, 13, 36, 13, '#122f315c');
  rounded(ctx, -32, -7, 64, 27, 7, '#6b7260');
  rounded(ctx, -32, -8, 63, 23, 6, '#bfc8ac');
  rounded(ctx, -29, 10, 58, 4, 1.5, '#f6dda1');
  rounded(ctx, -21, -15, 42, 20, 5, '#354942');
  rounded(ctx, -18, -11, 36, 13, 4, '#24342c');
  rounded(ctx, -34, -37, 68, 29, 8, tone.shade);
  rounded(ctx, -34, -40, 68, 28, 8, gradient(ctx, -15, -40, 17, -13, [
    [0, tone.light], [0.34, tone.paint], [1, tone.shade],
  ]));
  rounded(ctx, -28, -38, 52, 1.5, 1, '#ffffff75');
  rounded(ctx, -25, -33, 50, 14, 3, '#142f32dd');
  drawMark(ctx, color, -17, -26, 3.4, tone.light);
  ctx.fillStyle = '#fff0d3';
  ctx.font = '800 8px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tone.name, 5, -26);
  const glow = flash ? 1 : 0.5 + Math.sin(time * 2 + x) * 0.16;
  ctx.globalAlpha = glow;
  oval(ctx, 27, 6, 5, 5, tone.paint);
  ctx.globalAlpha = 1;
  oval(ctx, 27, 6, 2.5, 2.5, tone.light);
  ctx.restore();
}

function depot(ctx, { x, y }) {
  oval(ctx, x + 3, y + 7, 32, 13, '#15303476');
  rounded(ctx, x - 27, y - 8, 54, 28, 7, '#24464b');
  rounded(ctx, x - 26, y - 8, 52, 16, 6, gradient(ctx, x, y - 10, x, y + 11, [
    [0, '#8aac99'], [1, '#467673'],
  ]));
  rounded(ctx, x - 12, y - 14, 24, 14, 5, '#1a3334');
  ctx.font = '800 8px system-ui';
  ctx.fillStyle = '#e1e7c9';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('DEPOT', x, y + 12);
}

function switchPlate(ctx, node, selection, number, pulse, emphasized) {
  const { x, y } = node;
  if (emphasized) oval(ctx, x, y, 25 + pulse * 3, 25 + pulse * 3, '#ffe9a750');
  oval(ctx, x + 2, y + 4, 19, 19, '#1d3636a8');
  oval(ctx, x, y, 18, 18, '#463a35');
  oval(ctx, x, y - 2, 16, 16, gradient(ctx, x, y - 18, x, y + 15, [
    [0, '#fff3b2'], [0.42, '#eabf70'], [1, '#a16a40'],
  ]));
  oval(ctx, x, y - 2, 11.4, 11.4, '#333f36');
  ctx.save();
  ctx.translate(x, y - 2);
  const side = selection ? 1 : -1;
  const arrow = [{ x: 0, y: 6 }, { x: 0, y: 2 }, { x: side * 5.5, y: -5 }];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  line(ctx, arrow, 1.9, '#ffe7aa');
  line(ctx, [{ x: side * 1.5, y: -5 }, arrow[2], { x: side * 5.5, y: -0.7 }], 1.7, '#ffe7aa');
  ctx.restore();
  if (number) {
    rounded(ctx, x + 11, y + 8, 13, 13, 4, '#233d3a');
    ctx.font = '800 8px system-ui';
    ctx.fillStyle = '#fae6b1';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(number, x + 17.5, y + 14.5);
  }
}

function trainCar(ctx, point, color, wagon) {
  const { x, y, angle } = point;
  const tone = PALETTE[color];
  oval(ctx, x + 3, y + 5, 13, 14, '#13222676');
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const width = wagon ? 21 : 31;
  for (const axle of [-6, 7]) {
    rounded(ctx, axle - 3, -12, 6, 24, 2, '#203232');
    rounded(ctx, axle - 2, -11, 2.5, 22, 1, '#627373');
  }
  rounded(ctx, -width / 2 - 1, -10, width + 2, 21, 5, tone.shade);
  rounded(ctx, -width / 2, -10, width, 18, 5, gradient(ctx, 0, -10, 0, 10, [
    [0, tone.light], [0.29, tone.paint], [0.62, tone.paint], [1, tone.shade],
  ]));
  if (wagon) {
    rounded(ctx, -8, -6, 16, 12, 3, '#6b4733');
    for (const crate of [-6, 0]) {
      rounded(ctx, crate, -4.5, 5.5, 9, 0.7, '#b47d50');
      rounded(ctx, crate + 0.7, -4, 1, 7.8, 0.5, '#f1cb8d');
    }
  } else {
    rounded(ctx, -14, -8, 12, 15, 3, tone.shade);
    rounded(ctx, -13, -8, 10, 14, 3, '#243b3b');
    rounded(ctx, -12, -7, 7, 2, 1, '#a1d5bf');
    drawMark(ctx, color, -8.5, 0.4, 3.5, tone.light);
    rounded(ctx, -1, -6.8, 13, 11, 5, tone.paint);
    rounded(ctx, 1, -5.6, 8, 2, 1, tone.light);
    oval(ctx, 7, 0, 4, 4, '#293d3e');
    oval(ctx, 6.5, -0.8, 2.6, 2.2, '#566a63');
    oval(ctx, 14, 0, 2, 4.6, '#fff0a6');
  }
  ctx.restore();
}

function trailingPoint(train, offset) {
  let distance = train.distance - offset;
  let edge = train.edge;
  let i = train.history.length - 1;
  while (distance < 0 && i >= 0) {
    edge = train.history[i--];
    distance += edge.length;
  }
  return distance >= 0 ? positionOn(edge, distance) : null;
}

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const ground = document.createElement('canvas');
  const staticCtx = ground.getContext('2d', { alpha: false });
  const background = new Image();
  background.src = './assets/bg.jpg';
  let lastBoard;
  let backgroundReady = false;
  let ratio = 1;
  let shake = 0;
  let steamClock = 0;
  const particles = [];
  const labels = [];
  const flashes = new Map();
  const rand = rng(819);
  background.onload = () => { backgroundReady = true; lastBoard = null; };

  function resize() {
    ratio = Math.min(2.5, window.devicePixelRatio || 1);
    canvas.width = ground.width = Math.round(WIDTH * ratio);
    canvas.height = ground.height = Math.round(HEIGHT * ratio);
    lastBoard = null;
  }

  function clear() {
    particles.length = 0;
    labels.length = 0;
    flashes.clear();
    shake = 0;
    steamClock = 0;
  }

  function burst(point, color, count, smoke = false) {
    for (let i = 0; i < count; i++) {
      const angle = rand() * Math.PI * 2;
      const velocity = smoke ? 6 + rand() * 11 : 28 + rand() * 93;
      particles.push({
        x: point.x, y: point.y, vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity - (smoke ? 19 : 39), color,
        size: smoke ? 2 + rand() * 3 : 1.2 + rand() * 3, age: 0, life: 0.48 + rand() * 0.62, smoke,
      });
    }
  }

  function effects(game, events, dt) {
    for (const event of events) {
      if (event.type === 'arrival') {
        flashes.set(event.point.id, 0.7);
        burst(event.point, PALETTE[event.color].light, reducedMotion ? 5 : 22);
        labels.push({ ...event, age: 0 });
      } else if (event.type === 'loss') {
        if (!reducedMotion) shake = 0.26;
        burst(event.point, '#ffb395', reducedMotion ? 4 : 23);
      } else if (event.type === 'switch') {
        burst(event.point, '#fff0ba', 5);
      }
    }
    steamClock += dt;
    if (steamClock > 0.085 && !reducedMotion && game.phase === 'playing') {
      steamClock = 0;
      for (const train of game.trains) burst(train.point, '#e9efcf', 1, true);
    }
    shake = Math.max(0, shake - dt);
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (!p.smoke) p.vy += 76 * dt;
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      labels[i].age += dt;
      if (labels[i].age > 1.38) labels.splice(i, 1);
    }
    for (const [id, time] of flashes) {
      if (time <= dt) flashes.delete(id);
      else flashes.set(id, time - dt);
    }
  }

  function draw(game, time, dt, events, { preview = false, tutorial = false } = {}) {
    effects(game, events, dt);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (game.board !== lastBoard) {
      staticCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
      staticCtx.lineCap = 'round';
      staticCtx.lineJoin = 'round';
      terrain(staticCtx, game.board, backgroundReady ? background : {});
      for (const edge of game.board.edges) track(staticCtx, edge, false);
      lastBoard = game.board;
    }
    ctx.drawImage(ground, 0, 0, WIDTH, HEIGHT);
    ctx.save();
    if (shake) ctx.translate(Math.sin(time * 95) * shake * 17, Math.cos(time * 78) * shake * 10);

    let highlighted = game.board.nodes.depot.exits[0];
    while (highlighted) {
      track(ctx, highlighted, true);
      const next = highlighted.to;
      highlighted = next.exits[game.switches[next.id] ?? 0];
    }
    for (const node of Object.values(game.board.nodes)) {
      if (node.color) station(ctx, node, time, flashes.has(node.id));
    }
    depot(ctx, game.board.nodes.depot);
    game.board.switches.forEach((node, i) => switchPlate(ctx, node, game.switches[node.id],
      preview ? '' : String(i + 1), (1 + Math.sin(time * 6)) / 2, tutorial));

    for (const train of game.trains) {
      const wagon = trailingPoint(train, 29);
      if (wagon) trainCar(ctx, wagon, train.color, true);
      trainCar(ctx, train.point, train.color, false);
    }
    for (const p of particles) {
      const remaining = 1 - p.age / p.life;
      ctx.globalAlpha = remaining * (p.smoke ? 0.31 : 1);
      const size = p.size * (p.smoke ? 1 + p.age : 0.5 + remaining * 0.5);
      oval(ctx, p.x, p.y, size, size, p.color);
    }
    for (const label of labels) {
      const rise = reducedMotion ? 0 : label.age * 22;
      const y = label.point.y - 48 - rise;
      ctx.globalAlpha = Math.min(1, (1.38 - label.age) * 3);
      rounded(ctx, label.point.x - 35, y - 11, 70, 22, 8, '#193236');
      ctx.fillStyle = PALETTE[label.color].light;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.font = '800 10px system-ui';
      ctx.fillText(label.combo > 1 ? `+${label.points} · ×${label.combo}` : `+${label.points}`, label.point.x, y);
    }
    ctx.restore();
  }

  resize();
  return { clear, draw, resize };
}
