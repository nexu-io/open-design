import { PALETTE, PHYSICS } from './config.js';
import { clamp, currentEdge, timing } from './game.js';

const W = 390;
const TAU = Math.PI * 2;
const hash = n => {
  const seed = Math.sin(n * 91.731 + 17.263) * 43758.5453;
  return seed - Math.floor(seed);
};

function polygon(ctx, points, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function gradient(ctx, y1, y2, colors) {
  const fill = ctx.createLinearGradient(0, y1, 0, y2);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backdrop = document.createElement('canvas');
  const scene = backdrop.getContext('2d');
  const bg = new Image();
  bg.src = './assets/bg.jpg';
  bg.onload = () => { sceneryDirty = true; };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let h = 693, scale = 1, pixelRatio = 1;
  let time = 0, timeSinceFall = 0, shake = 0, sceneryDirty = true;
  let cameraX = 0, cameraZ = 0, side = 1, flash = 0;
  const particles = [], popups = [];
  const motes = Array.from({ length: 22 }, (_, i) => [hash(i), hash(i + 38), hash(i + 97)]);
  resize();

  function resize() {
    const rect = canvas.getBoundingClientRect();
    pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    scale = Math.max(1, rect.width) / W;
    h = Math.max(1, rect.height) / scale;
    canvas.width = backdrop.width = Math.round(rect.width * pixelRatio);
    canvas.height = backdrop.height = Math.round(rect.height * pixelRatio);
    sceneryDirty = true;
  }

  function reset() {
    particles.length = popups.length = 0;
    timeSinceFall = shake = flash = cameraX = cameraZ = 0;
    side = 1;
  }

  function project(x, z, lift = 0) {
    const dx = x - cameraX, dz = z - cameraZ;
    return [W * 0.49 + dx * 49 + dz * 16, h * 0.625 + dx * 10 - dz * 42 - lift * 42];
  }

  function backdropLayers() {
    scene.setTransform(scale * pixelRatio, 0, 0, scale * pixelRatio, 0, 0);
    scene.fillStyle = gradient(scene, 0, h, PALETTE.sky);
    scene.fillRect(0, 0, W, h);
    if (bg.naturalWidth) {
      const ratio = Math.max(W / bg.naturalWidth, h / bg.naturalHeight);
      const bw = bg.naturalWidth * ratio, bh = bg.naturalHeight * ratio;
      scene.globalAlpha = .58;
      scene.drawImage(bg, (W - bw) / 2, (h - bh) / 2, bw, bh);
      scene.globalAlpha = 1;
    }
    scene.fillStyle = gradient(scene, 0, h, ['#36253c95', '#db795655', '#40234690']);
    scene.fillRect(0, 0, W, h);

    const sunX = W * .765, sunY = h * .278, sunR = 29;
    const halo = scene.createRadialGradient(sunX, sunY, sunR * .25, sunX, sunY, sunR * 3.1);
    halo.addColorStop(0, '#ffda9acf');
    halo.addColorStop(.45, '#ffbd8652');
    halo.addColorStop(1, '#ffbd8600');
    ellipse(scene, sunX, sunY, sunR * 3.1, sunR * 3.1, halo);
    ellipse(scene, sunX, sunY, sunR, sunR, gradient(scene, sunY - sunR, sunY + sunR, ['#fff1bf', '#ffb984']));

    for (let layer = 0; layer < 4; layer++) {
      const base = h * (.42 + layer * .102);
      const points = [[-20, h + 2], [-20, base]];
      let y = base;
      for (let i = 0; i < 14; i++) {
        const x = i * 33 - 16;
        const valley = Math.sin(i / 13 * Math.PI);
        y = base - hash(layer * 17 + i) * (24 + layer * 13) + valley * layer * 17;
        points.push([x, y + 22], [x + 8, y], [x + 24, y - 3]);
      }
      points.push([W + 20, h + 2]);
      const tone = PALETTE.ridge[layer];
      polygon(scene, points, gradient(scene, base - 70, h, [tone, '#32273e']), layer < 2 ? '#ffd4a33d' : '#e4a09133');
      for (let i = 0; i < 7; i++) {
        const [x, top] = points[3 + i * 6];
        polygon(scene, [[x, top + 2], [x + 15, top + 4], [x + 2, top + 39 + layer * 8], [x - 8, top + 31]], '#321f3435');
      }
      scene.fillStyle = gradient(scene, base - 3, base + 45, ['#e6ac8800', '#efad8d28', '#e6ac8800']);
      scene.fillRect(0, base - 3, W, 48);
    }

    // Foreground mesas frame the play lane and carry their own strata.
    for (const flip of [false, true]) {
      scene.save();
      if (flip) {
        scene.translate(W, 0);
        scene.scale(-1, 1);
      }
      const y = h * (flip ? .52 : .46);
      polygon(scene, [[-20,y - 32],[19,y - 31],[28,y - 14],[52,y - 6],[56,y + 15],[41,y + 28],[34,y + 110],[4,y + 154],[-20,h]], gradient(scene, y - 30, y + 150, ['#845765','#542f48','#39263e']));
      polygon(scene, [[-12,y - 32],[19,y - 31],[28,y - 14],[52,y - 6],[36,y + 5],[9,y - 2],[-12,y - 7]], '#b1807f');
      for (let i = 0; i < 6; i++) {
        const depth = i * 18;
        polygon(scene, [[-8,y + 10 + depth],[45 - i * 3,y + 15 + depth],[32 - i * 3,y + 20 + depth],[-8,y + 17 + depth]], i % 2 ? '#da967330' : '#291c353d');
      }
      scene.restore();
    }
    scene.fillStyle = gradient(scene, h * .56, h, ['#21172800', '#201622', '#1b1420']);
    scene.fillRect(0, h * .56, W, h * .44);
    sceneryDirty = false;
  }

  function drawTerrain(edge) {
    const { x, z, facing: f, length, width, distance: id } = edge;
    const half = width / 2;
    const start = edge.previousTurn ? -half : 0;
    const end = edge.kind === 'turn' ? length + half : length;
    const point = (along, across, lift) => project(x + along * f.x + across * f.z, z + along * f.z + across * f.x, lift);
    const corners = [point(start, -half), point(end, -half), point(end, half), point(start, half)];
    const ys = corners.map(point => point[1]);
    if (Math.max(...ys) < -100 || Math.min(...ys) > h + 45) return;
    const xs = corners.map(point => point[0]);
    if (Math.max(...xs) < -35 || Math.min(...xs) > W + 35) return;
    const near = f.x ? -half : half;
    const nearStart = point(start, near), nearEnd = point(end, near);
    const floor = Math.max(...ys);
    const wall = gradient(ctx, floor - 25, floor + 140, PALETTE.rock);
    const cut = (point, depth, drift = 0) => [point[0] + drift, point[1] + depth];
    const drop = 105 + hash(id + 6) * 56;
    const cap = f.x > 0 ? end : start;
    const a = point(cap, -half);
    const b = point(cap, half);
    polygon(ctx, [a, b, cut(b, drop, -8), cut(a, drop + 22, 7)], gradient(ctx, floor - 20, floor + drop, ['#8d5049', '#422c40', '#30243a']));
    polygon(ctx, [nearStart, nearEnd, cut(nearEnd, drop, -8), cut(nearStart, drop, 7)], wall);
    for (let i = 1; i <= 4; i++) {
      const depth = i * 19;
      polygon(ctx, [cut(nearStart, depth), cut(nearEnd, depth - 8, -2), cut(nearEnd, depth - 2, -3), cut(nearStart, depth + 6, 2)], i % 2 ? '#ffe0a52e' : '#321e383e');
    }
    const tiles = Math.ceil((end - start) / .94);
    for (let i = 0; i < tiles; i++) {
      const from = start + i * (end - start) / tiles, to = start + (i + 1) * (end - start) / tiles;
      const p = point(from, near), q = point(to, near);
      const seam = hash(id + i * 13);
      polygon(ctx, [p, [q[0] - 3, q[1]], [q[0] - 2, q[1] + 14 + seam * 28], [p[0] + 3, p[1] + 9 + seam * 20]], seam > .45 ? '#f6a67741' : '#462c424f');
    }
    polygon(ctx, corners, gradient(ctx, Math.min(...ys), floor + 1, PALETTE.trail), '#eed9a76b');
    for (let i = 0; i < tiles; i++) {
      const from = start + i * (end - start) / tiles, to = start + (i + .94) * (end - start) / tiles;
      const notch = (hash(id * 2 + i) - .5) * width * .3;
      polygon(ctx, [point(from, -half + .06), point(to, -half + .06), point(to - .14, notch), point(from + .14, notch + .08)], '#c4e1bc24');
      polygon(ctx, [point(from + .1, notch + .13), point(to - .07, half - .06), point(from + .14, half - .05)], '#253c4751');
    }
    polygon(ctx, [point(start, near), point(end, near), point(end, near * .85), point(start, near * .85)], '#f1cf9259');
    return point;
  }

  function drawMarker(edge, next, point, active, game) {
    if (!point) return;
    const midpoint = edge.kind === 'finish' || edge.kind === 'checkpoint' ? edge.length - .85 : edge.length - .08;
    const [x, y] = point(midpoint, 0);
    const hot = active && !game.air && (game.armed || timing(game) <= PHYSICS.tapWindow);
    const finish = edge.kind === 'finish' || edge.kind === 'checkpoint';
    const ink = hot || finish ? PALETTE.mint : PALETTE.gold;
    const pulse = reduced.matches ? 0 : Math.sin(time * 5) * 2;
    ctx.save();
    ctx.globalAlpha = active || finish ? 1 : .75;
    ellipse(ctx, x, y, hot ? 37 : 25, 14, '#ffe1a325');
    polygon(ctx, [point(midpoint - .09, -edge.width * .47), point(midpoint + .09, -edge.width * .47), point(midpoint + .09, edge.width * .47), point(midpoint - .09, edge.width * .47)], ink);
    if (edge.kind === 'jump') {
      const [tx, ty] = point(edge.length + edge.gap + .13, 0);
      ctx.setLineDash([2, 5]);
      ctx.strokeStyle = '#ffdf9c88';
      ctx.beginPath();
      ctx.moveTo(x, y - 3);
      ctx.quadraticCurveTo((x + tx) / 2, (y + ty) / 2 - 27, tx, ty - 3);
      ctx.stroke();
      ctx.setLineDash([]);
      ellipse(ctx, tx, ty, 7, 4, ink);
    }
    if (finish) {
      for (const across of [-.41, .41]) {
        const [px, py] = point(midpoint, edge.width * across);
        ctx.strokeStyle = ink;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px, py - 28);
        ctx.stroke();
        polygon(ctx, [[px, py - 27], [px + 15, py - 23], [px, py - 17]], ink);
      }
    } else {
      const yy = y - 14 - pulse;
      polygon(ctx, [[x, yy - 8], [x + 8, yy], [x, yy + 7], [x - 8, yy]], '#34293a', ink);
      if (edge.kind === 'jump') {
        polygon(ctx, [[x - 4, yy + 2], [x, yy - 3], [x + 4, yy + 2], [x, yy]], ink);
      } else {
        const facing = next?.facing ?? { x: 0, z: 1 };
        ctx.translate(x, yy);
        ctx.rotate(Math.atan2(facing.x * 10 - facing.z * 42, facing.x * 49 + facing.z * 16));
        polygon(ctx, [[-4,-1], [0,-1], [0,-3], [4,0], [0,3], [0,1], [-4,1]], ink);
      }
    }
    ctx.restore();
  }

  function runner(game) {
    const fall = game.phase === 'gameover';
    const altitude = game.y - (fall ? Math.min(5, 15 * timeSinceFall ** 2) : 0);
    const [x, y] = project(game.x, game.z, altitude);
    const [groundX, groundY] = project(game.x, game.z);
    const stride = game.phase === 'playing' ? Math.sin(game.elapsed * (22 + currentEdge(game).speed)) : Math.sin(time * 3) * .24;
    const bob = game.air ? -3 : -Math.abs(stride) * 3;
    if (!fall) ellipse(ctx, groundX, groundY + 2, 14 - game.y * 4, 6 - game.y * 2, '#181a2a82');
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.scale(side, 1);
    if (fall) {
      ctx.rotate(timeSinceFall * 4);
      ctx.globalAlpha = Math.max(0, 1 - timeSinceFall * .95);
    }
    const scarf = 4 + Math.sin(time * 12) * 3;
    polygon(ctx, [[-4,-24],[-18,-24 + scarf],[-28,-21 + scarf],[-23,-18 + scarf],[-6,-20]], '#ff9c53', '#6d383f');
    polygon(ctx, [[-5,-24],[-18,-24 + scarf],[-25,-22 + scarf],[-16,-22 + scarf],[-4,-21]], '#ffe1a2');
    ctx.lineCap = 'round';
    for (const leg of [-1, 1]) {
      const movement = stride * leg;
      ctx.strokeStyle = leg === -1 ? '#27313d' : '#394957';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(leg * 3, -13);
      ctx.lineTo(leg * 3 + movement * 6, -7 - Math.max(0, movement) * 3);
      ctx.lineTo(leg * 3 + movement * 11, -2 - Math.max(0, movement) * 5);
      ctx.stroke();
      ellipse(ctx, leg * 3 + movement * 11 + 1, -2 - Math.max(0, movement) * 5, 4.6, 2.8, '#20232f');
    }
    polygon(ctx, [[-8,-24],[5,-26],[9,-20],[6,-11],[-5,-11],[-9,-16]], gradient(ctx, -26, -10, ['#fff0bc', '#f08a49', '#9d4240']), '#4d303c');
    polygon(ctx, [[-10,-23],[-6,-22],[-5,-13],[-10,-14],[-12,-18]], '#634253', '#2c2736');
    ellipse(ctx, 2, -30, 9, 7.5, gradient(ctx, -37, -23, ['#fff3bf', '#ffc477', '#ed7547']));
    polygon(ctx, [[0,-32],[10,-32],[12,-28],[7,-25],[-1,-28]], '#29293c');
    polygon(ctx, [[3,-31],[9,-31],[10,-29],[4,-29]], '#c0f7e8');
    ctx.restore();
  }

  function effects(events) {
    for (const event of events) {
      const { type, x, z, precise, points, combo } = event;
      const color = type === 'fall' || type === 'early' ? PALETTE.fault : precise ? PALETTE.mint : PALETTE.gold;
      const caption = points ? (precise ? 'PERFECT' : 'CLEAN') + (combo > 1 ? '  ×' + combo : '') :
        ({ early: 'TOO SOON', checkpoint: 'RIDGE CLEARED', win: 'ROUTE CLEARED' })[type];
      if (caption) popups.push({ x, z, color, caption, points, duration: .89, age: 0 });
      const count = type === 'early' ? 4 : type === 'land' ? 9 : 20;
      if (!reduced.matches) {
        for (let i = 0; i < count; i++) {
          const angle = Math.random() * TAU;
          const speed = 20 + Math.random() * 90;
          particles.push({ x, z, color, dx: 0, dy: -3, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 38, life: .29 + Math.random() * .49, size: 1 + Math.random() * 3 });
        }
        if (type === 'fall' || type === 'land' || type === 'win') shake = type === 'fall' ? 8 : 3;
      }
      if (type === 'fall' || type === 'win') flash = .22;
    }
  }

  function draw(game, dt) {
    if (game.phase !== 'paused') time += dt;
    const title = game.phase === 'title';
    if (sceneryDirty) backdropLayers();
    ctx.setTransform(scale * pixelRatio, 0, 0, scale * pixelRatio, 0, 0);
    ctx.drawImage(backdrop, 0, 0, W, h);
    if (game.phase !== 'paused') {
      if (game.phase === 'gameover') timeSinceFall += dt;
      const follow = 1 - Math.exp(-dt * 8);
      cameraX += ((title ? -.63 : game.x + game.facing.x * .55) - cameraX) * follow;
      cameraZ += ((title ? 1.55 : game.z + .62) - cameraZ) * follow;
      shake = Math.max(0, shake - dt * 26);
      flash = Math.max(0, flash - dt);
      if (game.facing.x) side = game.facing.x;
      effects(game.events.splice(0));
    }
    const motionDt = game.phase === 'paused' ? 0 : dt;
    ctx.save();
    if (shake) ctx.translate(Math.sin(time * 89) * shake, Math.cos(time * 110) * shake * .45);

    const visibleEdges = game.course.slice(Math.max(0, game.index - 3), game.index + 9);
    const active = currentEdge(game);
    const paint = (edge, next, foreground = false) => {
      const surface = drawTerrain(edge);
      if (!foreground) drawMarker(edge, next, surface, edge === active && !title, game);
    };
    for (let i = visibleEdges.length - 1; i >= 0; i--) {
      const edge = visibleEdges[i];
      if (edge.distance >= active.distance) paint(edge, visibleEdges[i + 1]);
      else paint(edge, null, true);
    }
    runner(game);

    if (!reduced.matches) {
      for (const [mx, my, size] of motes) {
        const x = (mx * W + time * (5 + size * 8)) % W;
        const y = (my * h + h - (time * (4 + size * 6)) % h) % h;
        ellipse(ctx, x, y, .7 + size, .6 + size, size > .65 ? '#ffe3ad8c' : '#ffc7a355');
      }
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= motionDt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.dx += p.vx * motionDt;
      p.dy += p.vy * motionDt;
      p.vy += 180 * motionDt;
      const [x, y] = project(p.x, p.z);
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.fillStyle = p.color;
      ctx.fillRect(x + p.dx, y + p.dy, p.size, p.size);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.age += motionDt;
      if (p.age >= p.duration) { popups.splice(i, 1); continue; }
      const [x, y] = project(p.x, p.z, .9 + p.age * .7);
      ctx.globalAlpha = clamp((p.duration - p.age) * 4, 0, 1);
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#291c2b';
      ctx.fillStyle = p.color;
      ctx.font = '900 13px system-ui';
      ctx.strokeText(p.caption, x, y);
      ctx.fillText(p.caption, x, y);
      if (p.points) {
        ctx.font = '900 19px system-ui';
        ctx.strokeText('+' + p.points, x, y + 20);
        ctx.fillText('+' + p.points, x, y + 20);
      }
    }
    ctx.restore();
    if (flash && !reduced.matches) {
      ctx.fillStyle = game.phase === 'gameover' ? PALETTE.fault : PALETTE.gold;
      ctx.globalAlpha = flash * .62;
      ctx.fillRect(0, 0, W, h);
      ctx.globalAlpha = 1;
    }
    if (title) {
      const wash = gradient(ctx, 0, h, ['#21172885', '#25192b00', '#1b111f85']);
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, W, h);
    }
  }

  return { resize, reset, draw };
}
