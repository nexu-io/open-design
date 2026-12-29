import { CALLS, PALETTE as P, RULES, VIEW } from './config.js';
import { clamp, getCue } from './game.js';

const { width: W, height: H } = VIEW;
const MID = W / 2;
const TAU = Math.PI * 2;
const uiFont = 'system-ui, sans-serif';

function gradient(ctx, y, end, stops) {
  const fill = ctx.createLinearGradient(0, y, 0, end);
  stops.forEach(([at, color]) => fill.addColorStop(at, color));
  return fill;
}

function radial(ctx, x, y, radius, inner, outer) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, inner);
  fill.addColorStop(1, outer);
  return fill;
}

function ellipse(ctx, x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function path(ctx, vertices, fill, stroke, width = 1) {
  ctx.beginPath();
  vertices.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  if (fill) {
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function box(ctx, x, y, w, h, radius, color) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function type(ctx, value, x, y, size, color, weight = 850) {
  ctx.font = `${weight} ${size}px ${uiFont}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}

function drawBackground(ctx, image) {
  ctx.fillStyle = gradient(ctx, 0, H, [[0, '#18718f'], [.32, '#83e2d2'], [.52, '#22675b'], [1, P.ink]]);
  ctx.fillRect(0, 0, W, H);
  if (image.naturalWidth) {
    const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
  } else {
    ellipse(ctx, 283, 128, 77, 77, radial(ctx, 283, 128, 77, '#fff3c9d9', '#fff3c900'));
    for (let index = 0; index < 6; index++) {
      const x = 30 + index * 78;
      path(ctx, [[x - 60, 225], [x, 172 - index % 2 * 16], [x + 60, 225]], '#2c897e');
    }
  }
  ctx.fillStyle = gradient(ctx, 0, 280, [[0, '#0423319c'], [.54, '#10364723'], [1, '#14483e69']]);
  ctx.fillRect(0, 0, W, 280);
  ctx.fillStyle = gradient(ctx, 214, H, [[0, '#0e755300'], [.09, '#157959dc'], [.28, P.turf], [.76, P.turfDark], [1, P.ink]]);
  ctx.fillRect(0, 214, W, H - 214);

  const depth = [237, 256, 281, 316, 365, 431, 520, 639, H];
  depth.slice(0, -1).forEach((y, index) => {
    ctx.fillStyle = index % 2 ? '#003a2628' : '#b9ffab12';
    ctx.fillRect(0, y, W, depth[index + 1] - y);
  });
  for (let index = 0; index < 310; index++) {
    const x = (index * 127.17) % W;
    const y = 235 + (index * 191.73) % (H - 235);
    path(ctx, [[x, y], [x + 2, y - 1 - y / H]], null, index % 3 ? '#deffc621' : '#021e244a');
  }
  path(ctx, [[27, 536], [87, 240], [303, 240], [363, 536]], null, '#d7ffe74a', 2);
  path(ctx, [[62, 364], [328, 364]], null, '#d7ffe731', 1.5);
  path(ctx, [[74, 302], [316, 302]], null, '#d7ffe725', 1);
  ellipse(ctx, MID, 365, 44, 15, '#d7ffe731');
  ellipse(ctx, MID, 365, 41, 13, '#246d50');
  ctx.fillStyle = gradient(ctx, 510, H, [[0, '#03171b00'], [1, '#03171bf2']]);
  ctx.fillRect(0, 510, W, H - 510);
}

function goal(ctx, active, cue, vibration) {
  ctx.save();
  const left = 101, right = 289, top = 177, bottom = 254;
  ellipse(ctx, MID, 251, 108, 15, '#03232560');
  path(ctx, [[left, bottom], [left, top], [right, top], [right, bottom], [276, 264], [114, 264]],
    gradient(ctx, top, 264, [[0, '#072d44b5'], [1, '#144f4bcc']]));
  for (let row = 1; row <= 7; row++) {
    const y = top + row * 11 + Math.sin(row) * vibration;
    path(ctx, [[left + row * 1.3, y], [right - row * 1.3, y]], null, '#c5fbeb3d');
  }
  for (let column = 0; column <= 16; column++) {
    const x = left + column * (right - left) / 16;
    path(ctx, [[x, top], [MID + (x - MID) * .86 + Math.sin(column) * vibration, 263]], null, '#c5fbeb39');
  }
  ctx.lineJoin = 'round';
  path(ctx, [[left, bottom], [left, top], [right, top], [right, bottom]], null, '#063846', 9);
  path(ctx, [[left, bottom], [left, top], [right, top], [right, bottom]], null,
    gradient(ctx, top, bottom, [[0, '#fff'], [.4, '#d5f7ec'], [1, '#6daba8']]), 5);
  if (active) {
    const x = MID + cue.targetAim * 84;
    const y = cue.target === 0 ? 191 : 199;
    const range = cue.window * 84;
    box(ctx, x - range, y - 7, range * 2, 14, 5, cue.inWindow ? '#72fbd1c9' : '#ffdc8058');
    path(ctx, [[109, y], [281, y]], null, '#dcfff490');
    ellipse(ctx, MID + cue.aim * 84, y, 5, 5, cue.inWindow ? '#fff' : P.sun);
    ellipse(ctx, x, y, 19, 19, radial(ctx, x, y, 19, '#fff4b638', '#fff4b600'));
  }
  ctx.restore();
}

function ball(ctx, x, y, r, rotation) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ellipse(ctx, 0, 0, r, r, '#132e3f');
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r * .96, 0, TAU);
  ctx.clip();
  const panels = [[0, 0, .31, -.31], [-.82, -.54, .32, 0], [.83, -.47, .32, .3], [.13, .96, .34, .12]];
  ctx.fillStyle = '#eaf8f1';
  ctx.fillRect(-r, -r, r * 2, r * 2);
  panels.slice(1).forEach(([px, py]) => path(ctx, [[0, 0], [px * r, py * r]], null, '#abcacd', r * .055));
  panels.forEach(([px, py, size, angle]) => {
    const pentagon = Array.from({ length: 5 }, (_, i) => [
      (px + Math.cos(i * TAU / 5 + angle) * size) * r,
      (py + Math.sin(i * TAU / 5 + angle) * size) * r,
    ]);
    path(ctx, pentagon, '#102c43');
  });
  ctx.restore();
  ctx.rotate(-rotation);
  ellipse(ctx, 0, 0, r * .96, r * .96,
    gradient(ctx, -r, r, [[0, '#ffffff67'], [.45, '#ffffff00'], [.75, '#0a6b7948'], [1, '#002439bf']]));
  ellipse(ctx, -r * .32, -r * .54, r * .26, r * .115, '#ffffff9b');
  ctx.restore();
}

function athlete(ctx, x, y, size, time, team, lift = 0, lean = 0) {
  const player = team === 'home';
  const keeper = team === 'keeper';
  const jersey = player ? ['#adfff0', '#22bcaa', '#10647b']
    : keeper ? ['#fff4a2', '#f2b047', '#b76c27'] : ['#ffd1a7', '#fa795a', '#9a3345'];
  const pace = Math.sin(time) * (keeper ? 2 : 5);
  ellipse(ctx, x, y + 1, size * (20 - lift * 5), size * 5, '#05272d83');
  ctx.save();
  ctx.translate(x, y - lift * 27 * size);
  ctx.scale(size, size);
  ctx.rotate(lean * .17);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const arms = keeper ? 23 : 17;
  path(ctx, [[-10, -44], [-arms, -36 + pace], [-arms - 3, -30 + pace]], null, '#b96d50', 6);
  path(ctx, [[10, -44], [arms, -36 - pace], [arms + 3, -30 - pace]], null, '#e4a17a', 6);
  for (const side of [-1, 1]) {
    const toe = side * (11 + lift * 5) + pace;
    path(ctx, [[side * 6, -26], [side * 8 + pace * .7, -15], [toe, -4 + side * pace * .45]], null, '#a86452', 8);
    path(ctx, [[side * 8 + pace * .7, -15], [toe, -4 + side * pace * .45]], null, '#d9fff0', 5);
    ellipse(ctx, toe + side * 2, -3 + side * pace * .45, 7, 3.6, '#0c243d');
    ellipse(ctx, toe + side * 3, -3 + side * pace * .45, 4, 1.3, player ? P.mint : P.sun);
  }
  path(ctx, [[-11, -31], [11, -31], [13, -21], [3, -19], [0, -24], [-3, -19], [-13, -21]],
    gradient(ctx, -32, -20, [[0, '#315b75'], [1, '#0a2640']]));
  path(ctx, [[-8, -49], [8, -49], [16, -44], [14, -37], [10, -39], [11, -29],
    [-11, -29], [-10, -39], [-14, -37], [-16, -44]],
  gradient(ctx, -50, -27, [[0, jersey[0]], [.38, jersey[1]], [1, jersey[2]]]), '#093c4954');
  path(ctx, [[-8, -47], [-11, -35], [-10, -31]], null, '#f4fff379', 1.1);
  type(ctx, player ? '10' : keeper ? '1' : '4', 0, -38, 9, '#fbfff2');
  ellipse(ctx, 0, -53, 6, 7.3, gradient(ctx, -59, -47, [[0, '#ffd0aa'], [1, '#ad634b']]));
  path(ctx, [[-5.7, -52], [-7, -57], [-4, -62], [3, -62.5], [6.6, -59], [6, -54], [2.7, -55], [-1, -53]],
    gradient(ctx, -62, -52, [[0, '#514033'], [1, '#152a3d']]));
  ctx.restore();
}

function ring(ctx, x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function cuePanel(ctx, game, cue) {
  const mode = game.stage.mode;
  const ready = cue.inWindow && !game.recovery && !game.shot;
  const color = ready ? P.mint : P.sun;
  const title = game.recovery ? 'GET READY' : game.shot ? 'BALL IN FLIGHT' : CALLS[mode][cue.direction];
  box(ctx, 102, 523, 186, 43, 12, '#081f2bce');
  type(ctx, title, MID, 540, 14, color, 950);
  box(ctx, 117, 553, 156, 3, 1.5, '#c7fff24a');
  if (mode === 'strike') {
    box(ctx, 117, 553, Math.max(0, 156 * (1 - Math.max(0, game.cueTime) / 5.2)), 3, 1.5, color);
    return;
  }
  const window = game.stage.window / game.stage.beat / 1.35;
  box(ctx, 117 + 156 * (1 / 1.35 - window), 552, 312 * window, 5, 2.5, '#72fbd18e');
  ellipse(ctx, 117 + 156 * cue.position / 1.35, 554.5, 4, 4, '#f2fff6');
}

function titleScene(ctx, time, reduced) {
  ctx.save();
  ctx.translate(0, 79);
  goal(ctx, false);
  ctx.restore();
  const motion = reduced ? 0 : time;
  const y = 384 + Math.sin(motion * 2.4) * 11;
  ellipse(ctx, MID + 12, 474, 73, 14, radial(ctx, MID + 12, 474, 74, '#041e27a3', '#041e2700'));
  ellipse(ctx, MID, y, 124, 124, radial(ctx, MID, y, 124, '#a9ffe476', '#a9ffe400'));
  ctx.save();
  ctx.translate(MID, y + 19);
  ctx.rotate(-.28);
  ring(ctx, 0, 0, 114 + Math.sin(motion) * 5, 31, '#cfffe67d');
  ring(ctx, 0, 0, 128, 39, '#98ffce3d');
  ctx.restore();
  for (let index = 0; index < 22; index++) {
    const angle = index * 2.4 + motion * .22;
    const r = 75 + (index * 19) % 70;
    const x = MID + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r * .7;
    ellipse(ctx, x, py, index % 3 + .7, index % 3 + .7, index % 3 ? '#a6ffe191' : '#ffdf91cf');
  }
  ball(ctx, MID, y, 58, motion * .66 - .3);
}

function playScene(ctx, game, cue) {
  const { elapsed, hop, stage, recovery, shot } = game;
  const mode = stage.mode;
  goal(ctx, mode === 'strike' && !recovery && !shot, cue, mode === 'strike' && recovery ? recovery * 6 : 0);
  const runnerX = MID + game.x * 110;

  if (mode === 'dribble') {
    const laneY = 453;
    const progress = clamp(cue.position, 0, 1.22);
    const openX = MID + cue.target * 87;
    const y = 270 + progress * 183;
    const blockedX = MID - cue.target * 28;
    path(ctx, [[59, laneY], [331, laneY]], null, '#e1fffbb0', 1.5);
    if (!recovery) {
      ellipse(ctx, openX, laneY, 34, 11, cue.inWindow ? '#72fbd170' : '#72fbd12e');
      ring(ctx, openX, laneY, 34, 11, P.mint);
      const arrow = cue.target || 1;
      path(ctx, [[openX - 8 * arrow, laneY], [openX, laneY - 7], [openX + 8 * arrow, laneY]], null, P.ice, 2.5);
      athlete(ctx, blockedX, y, .53 + progress * .58, elapsed * 13, 'away', 0, cue.target * .5);
    }
    athlete(ctx, runnerX, 499, 1.23, elapsed * 11, 'home', hop, game.x);
    ball(ctx, runnerX + 10, 497 - hop * 29, 10, elapsed * 7);
  } else if (mode === 'juggle') {
    const gateX = MID + cue.target * 35;
    const progress = Math.min(cue.position, 1.2);
    const y = 423 - Math.sin(Math.min(progress, 1) * Math.PI * .91) * 112 + progress * 28;
    const currentX = gateX + Math.sin(progress * Math.PI) * cue.target * 27;
    const ballY = recovery ? 413 - Math.sin(recovery / .4 * Math.PI) * 64 : y;
    const x = recovery ? MID : currentX;
    ellipse(ctx, x, 480, 14, 4, '#091f2d80');
    athlete(ctx, MID, 489, 1.2, elapsed * 6, 'home', recovery * .5, cue.target * .42);
    ring(ctx, gateX, 421, 24, 24, cue.inWindow ? P.mint : '#ffdc8078');
    if (cue.direction === 'both') ring(ctx, gateX, 421, 28, 28, '#72fbd14a');
    ball(ctx, x, ballY, 14, elapsed * 5.4);
  } else {
    const keeperX = shot ? MID + shot.target * (shot.successful ? 34 : 77) * clamp(shot.time * 2, 0, 1)
      : MID + Math.sin(elapsed * 3.1) * 34;
    athlete(ctx, keeperX, 255, .77, elapsed * 6, 'keeper', shot ? .55 : 0);
    athlete(ctx, MID, 500, 1.26, elapsed * 4, 'home', shot ? .45 : 0, shot?.direction === 'left' ? -.8 : .5);
    if (shot) {
      const t = clamp(shot.time / RULES.shotFlight, 0, 1);
      const saved = !shot.successful && Math.abs(shot.target) < 1.06;
      const finishY = saved ? 228 : shot.high ? 191 : 199;
      const arc = point => [
        MID + shot.target * 89 * point + Math.sin(point * Math.PI) * (shot.direction === 'left' ? 42 : -42),
        486 + point * (finishY - 486) - Math.sin(point * Math.PI) * 56,
      ];
      const trail = Array.from({ length: 12 }, (_, i) => arc(Math.max(0, t - i * .025)));
      ctx.lineCap = 'round';
      path(ctx, trail, null, '#72fbd14d', 10);
      path(ctx, trail, null, '#f4fff7a8', 3);
      ball(ctx, ...arc(t), 12 - t * 6, elapsed * 19);
    } else if (!recovery) {
      ball(ctx, MID + 10, 486, 12, .3);
    }
  }
  if (!game.result) cuePanel(ctx, game, cue);
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  const bgContext = backdrop.getContext('2d');
  const image = new Image();
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  let particles = [];
  let labels = [];
  let shake = 0;
  let needsResize = false;
  let scaleX = 1, scaleY = 1;

  function paintBackdrop() {
    bgContext.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    drawBackground(bgContext, image);
  }
  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2.5, devicePixelRatio || 1);
    canvas.width = backdrop.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = backdrop.height = Math.max(1, Math.round(rect.height * dpr));
    scaleX = canvas.width / W;
    scaleY = canvas.height / H;
    paintBackdrop();
  }
  image.onload = paintBackdrop;
  image.src = './assets/bg.jpg';
  resize();
  new ResizeObserver(() => { needsResize = true; }).observe(canvas);

  function burst(event, game) {
    if (event.type !== 'hit' && event.type !== 'miss') return;
    const good = event.type === 'hit';
    const cueX = event.direction === 'left' ? -1 : event.direction === 'right' ? 1 : 0;
    const mode = game.stage.mode;
    const x = MID + cueX * (mode === 'juggle' ? 35 : 74);
    const y = mode === 'strike' ? 220 : mode === 'dribble' ? 448 : 416;
    const color = good ? P.mint : P.coral;
    labels = [{ text: good ? `+${event.points}  ${event.message}` : event.message, x, y, color, life: .93, combo: game.combo }];
    if (media.matches) return;
    shake = good ? 3.2 : 6.4;
    for (let i = 0; i < (good ? 27 : 15); i++) {
      const angle = Math.random() * TAU;
      const speed = 36 + Math.random() * 140;
      const life = .22 + Math.random() * .43;
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 30,
        life, total: life, color: i % 4 === 0 ? P.sun : color, size: 1 + Math.random() * 3 });
    }
  }

  function render(game, time, dt) {
    if (needsResize) {
      resize();
      needsResize = false;
    }
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    ctx.drawImage(backdrop, 0, 0, W, H);
    ctx.save();
    shake = Math.max(0, shake - dt * 23);
    if (shake) ctx.translate(Math.sin(time * 89) * shake, Math.cos(time * 77) * shake * .48);
    if (game.phase === 'ready') titleScene(ctx, time, media.matches);
    else playScene(ctx, game, { ...getCue(game), window: game.stage.window });
    ctx.restore();

    for (const p of particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 205;
      ctx.globalAlpha = clamp(p.life / p.total, 0, 1);
      ellipse(ctx, p.x, p.y, p.size, p.size * .73, p.color);
    }
    particles = particles.filter(p => p.life > 0);
    for (const label of labels) {
      label.life -= dt;
      const x = clamp(label.x, 115, 275);
      const y = label.y - 30 - (media.matches ? 0 : (.93 - label.life) * 48);
      ctx.globalAlpha = clamp(label.life * 3, 0, 1);
      box(ctx, x - 89, y - 12, 178, label.combo > 1 ? 38 : 24, 9, '#061d2aeb');
      type(ctx, label.text, x, y, 12, label.color, 950);
      if (label.combo > 1) type(ctx, `${label.combo} IN A ROW`, x, y + 15, 9, P.sun);
    }
    ctx.globalAlpha = 1;
    labels = labels.filter(label => label.life > 0);
  }
  return { render, burst, reset() { particles = []; labels = []; shake = 0; } };
}
