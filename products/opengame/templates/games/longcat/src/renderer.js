import { PALETTE as P, RULES } from './config.js';

const TAU = Math.PI * 2;
const randomAt = n => ((Math.sin(n * 12.9898) * 43758.5453) % 1 + 1) % 1;

export function createRenderer(canvas, anchor) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  const sky = backdrop.getContext('2d');
  const image = new Image();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let w = 1;
  let h = 1;
  let dpr = 1;
  let box;
  let particles = [];
  let captions = [];
  let shake = 0;
  let board;
  let boardIndex = -1;
  let boardLayer;
  let camera = { x: 0, y: 0 };
  image.onload = () => paintBackdrop();
  image.src = './assets/bg.jpg';

  function gradient(context, x, y, x1, y1, stops) {
    const fill = context.createLinearGradient(x, y, x1, y1);
    stops.forEach(([position, color]) => fill.addColorStop(position, color));
    return fill;
  }

  function rounded(context, x, y, width, height, radius, fill, stroke) {
    context.beginPath();
    context.roundRect(x, y, width, height, radius);
    context.fillStyle = fill;
    context.fill();
    if (stroke) {
      context.strokeStyle = stroke;
      context.lineWidth = 1;
      context.stroke();
    }
  }

  function ellipse(context, x, y, rx, ry, fill, angle = 0) {
    context.beginPath();
    context.ellipse(x, y, rx, ry, angle, 0, TAU);
    context.fillStyle = fill;
    context.fill();
  }

  function paintBackdrop() {
    sky.setTransform(dpr, 0, 0, dpr, 0, 0);
    sky.fillStyle = gradient(sky, 0, 0, 0, h, [[0, '#bce4e2'], [0.67, '#f0eabe'], [1, '#9ab875']]);
    sky.fillRect(0, 0, w, h);
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * scale;
      const ih = image.naturalHeight * scale;
      sky.drawImage(image, (w - iw) / 2, (h - ih) * 0.4, iw, ih);
    }
    sky.fillStyle = gradient(sky, 0, 0, w, h * 0.25, [
      [0, '#fff5d7de'], [0.43, '#fff3d2aa'], [0.79, '#e5f4ba22'], [1, '#638f771a'],
    ]);
    sky.fillRect(0, 0, w, h);
    sky.fillStyle = gradient(sky, 0, 0, 0, h, [[0, '#f6efd000'], [0.61, '#f6efd000'], [1, '#a4b880']]);
    sky.fillRect(0, 0, w, h);

    for (const [y, curve, color] of [[0.88, 0.21, '#a7bf87a0'], [0.92, -0.42, '#96b27fb3'], [0.97, 0.4, '#aebd81']]) {
      sky.beginPath();
      sky.moveTo(0, h * (y + 0.014));
      sky.bezierCurveTo(w * 0.33, h * (y + curve * 0.22), w * 0.69, h * (y - curve * 0.22), w, h * (y - 0.028));
      sky.lineTo(w, h);
      sky.lineTo(0, h);
      sky.fillStyle = color;
      sky.fill();
    }
    for (let i = 1; i <= 65; i++) {
      const x = randomAt(i) * w;
      const y = h * (0.9 + randomAt(i + 600) * 0.1);
      const size = 1 + randomAt(i + 900) * 3;
      ellipse(sky, x, y, size, size * 0.55, i % 3 ? '#dce4ad90' : '#fff3b7af', -0.4);
    }
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const area = anchor.getBoundingClientRect();
    w = rect.width || 1;
    h = rect.height || 1;
    box = { x: area.x - rect.x, y: area.y - rect.y, w: area.width, h: area.height };
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = backdrop.width = Math.ceil(w * dpr);
    canvas.height = backdrop.height = Math.ceil(h * dpr);
    boardIndex = -1;
    paintBackdrop();
  }

  function bakeBoard(state) {
    const pad = Math.max(10, Math.min(22, box.w * 0.042));
    const s = Math.max(1, Math.min((box.w - pad * 2 - 8) / state.width, (box.h - pad * 2 - 9) / state.height));
    const bw = s * state.width;
    const bh = s * state.height;
    const x = box.x + (box.w - bw) / 2;
    const y = box.y + (box.h - bh) / 2 - 3;
    const bleed = 38;
    const layerWidth = Math.ceil(bw + pad * 2 + bleed * 2);
    const layerHeight = Math.ceil(bh + pad * 2 + bleed * 2);
    board = { x, y, s };
    boardIndex = state.index;
    boardLayer = document.createElement('canvas');
    boardLayer.width = Math.ceil(layerWidth * dpr);
    boardLayer.height = Math.ceil(layerHeight * dpr);
    const paint = boardLayer.getContext('2d');
    paint.setTransform(dpr, 0, 0, dpr, 0, 0);
    paint.translate(pad + bleed, pad + bleed);
    const radius = pad * 0.95 + 8;
    const frameW = bw + pad * 2;
    const frameH = bh + pad * 2;
    paint.shadowColor = '#254d3673';
    paint.shadowBlur = 22 * dpr;
    paint.shadowOffsetY = 11 * dpr;
    rounded(paint, -pad, -pad + 6, frameW, frameH, radius, '#183b37');
    paint.shadowColor = 'transparent';
    rounded(paint, -pad, -pad, frameW, frameH, radius,
      gradient(paint, 0, -pad, bw * 0.6, bh, [[0, '#73917a'], [0.065, P.boardTop], [1, P.boardBottom]]), '#9ab394');
    rounded(paint, -pad * 0.55, -pad * 0.55, bw + pad * 1.1, bh + pad * 1.1, pad * 0.65 + 2, '#1b453b', '#8fa68b62');
    for (const cx of [-pad * 0.72, bw + pad * 0.72]) {
      for (const cy of [-pad * 0.72, bh + pad * 0.72]) {
        ellipse(paint, cx, cy + 0.8, pad * 0.112, pad * 0.112, '#15352f');
        ellipse(paint, cx, cy, pad * 0.095, pad * 0.095, '#c6c580');
      }
    }
    state.stage.rows.forEach((row, z) => [...row].forEach((cell, col) => {
      const tx = col * s;
      const ty = z * s;
      const gap = Math.max(1, s * 0.055);
      const isRock = cell === '#';
      const top = isRock ? P.rockTop : P.tileTop;
      const bottom = isRock ? P.rockBottom : P.tileBottom;
      const edge = isRock ? '#335b4d' : P.tileEdge;
      const size = s - gap * 2;
      const r = s * (isRock ? 0.13 : 0.16);
      rounded(paint, tx + gap, ty + gap + s * 0.045, size, size, r, edge);
      rounded(paint, tx + gap, ty + gap, size, size * 0.955, r,
        gradient(paint, tx, ty, tx + s * 0.5, ty + s, [[0, top], [1, bottom]]),
        isRock ? '#abc0aa42' : '#f5ffce95');
      const seed = z * state.width + col + 1;
      for (let dot = 0; dot < (isRock ? 3 : 2); dot++) {
        const dx = tx + s * (0.22 + randomAt(seed + dot * 79) * 0.58);
        const dy = ty + s * (0.21 + randomAt(seed + dot * 97 + 30) * 0.61);
        ellipse(paint, dx, dy, s * (isRock ? 0.05 : 0.028), s * 0.018,
          isRock ? '#bed2ab54' : '#71895554', -0.35);
      }
    }));
    board.layerWidth = layerWidth;
    board.layerHeight = layerHeight;
    board.margin = pad + bleed;
  }

  function center(point) {
    return { x: board.x + (point.x + 0.5) * board.s, y: board.y + (point.z + 0.5) * board.s };
  }

  function star(context, x, y, radius, fill) {
    context.beginPath();
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4 - Math.PI / 2;
      const edge = i % 2 ? radius * 0.36 : radius;
      const px = x + Math.cos(angle) * edge;
      const py = y + Math.sin(angle) * edge;
      if (!i) context.moveTo(px, py);
      else context.lineTo(px, py);
    }
    context.closePath();
    context.fillStyle = fill;
    context.fill();
  }

  function sun(x, y, s, time, seed) {
    const lift = Math.sin(time * 3.3 + seed) * s * 0.042;
    ellipse(ctx, x, y + s * 0.23, s * 0.17, s * 0.047, '#6d71324c');
    const halo = ctx.createRadialGradient(x, y, 0, x, y, s * 0.42);
    halo.addColorStop(0, '#fffbbbba');
    halo.addColorStop(1, '#fffbbb00');
    ellipse(ctx, x, y, s * 0.42, s * 0.42, halo);
    star(ctx, x, y + lift + s * 0.017, s * 0.267, '#bc7934');
    star(ctx, x, y + lift, s * 0.26,
      gradient(ctx, x, y - s * 0.26, x, y + s * 0.24, [[0, P.sunLight], [0.34, '#ffe181'], [1, P.sunShade]]));
    star(ctx, x - s * 0.027, y + lift - s * 0.05, s * 0.105, '#fff8ce');
  }

  function den(x, y, s, open) {
    ctx.save();
    ctx.translate(x, y + s * 0.12);
    ctx.scale(s, s);
    ellipse(ctx, 0, 0.17, 0.36, 0.085, '#65865580');
    ctx.beginPath();
    ctx.moveTo(-0.31, 0.16);
    ctx.quadraticCurveTo(-0.3, -0.13, -0.13, -0.25);
    ctx.quadraticCurveTo(0, -0.35, 0.13, -0.25);
    ctx.quadraticCurveTo(0.3, -0.13, 0.31, 0.16);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx, 0, -0.31, 0, 0.2, [[0, '#ffedba'], [0.58, '#e3b571'], [1, '#a66d46']]);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-0.224, 0.16);
    ctx.quadraticCurveTo(-0.22, -0.17, 0, -0.2);
    ctx.quadraticCurveTo(0.22, -0.17, 0.224, 0.16);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx, 0, -0.2, 0, 0.17, [[0, '#234338'], [1, open ? '#85a759' : '#4d5e3c']]);
    ctx.fill();
    star(ctx, 0, 0.018, 0.093, open ? '#fff1a6' : '#b3ad72');
    ctx.restore();
  }

  function trail(state, time) {
    const s = board.s;
    const points = state.path.map(center);
    const head = { ...points.at(-1) };
    if (state.slide) {
      const progress = state.slide.time / RULES.stepSeconds;
      head.x += state.slide.dx * s * progress;
      head.y += state.slide.dz * s * progress;
    }
    if (points.length > 1 || state.slide) {
      const surface = gradient(ctx, board.x, board.y, board.x + state.width * s, board.y + state.height * s, [
        [0, '#f7a759'], [0.5, P.furMid], [0.79, '#ffce7b'], [1, '#ef9950'],
      ]);
      const stroke = (width, fill, offset) => {
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y + offset);
        for (const point of points.slice(1)) ctx.lineTo(point.x, point.y + offset);
        ctx.lineTo(head.x, head.y + offset);
        ctx.lineWidth = width * s;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = fill;
        ctx.stroke();
      };
      stroke(0.61, '#46533759', s * 0.11);
      stroke(0.57, '#b86641', s * 0.032);
      stroke(0.49, surface, 0);
      for (let i = 1; i < points.length; i++) {
        const point = points[i];
        const previous = points[i - 1];
        const dx = point.x - previous.x;
        const dy = point.y - previous.y;
        ellipse(ctx, previous.x + dx * 0.52, previous.y + dy * 0.52, s * 0.048, s * 0.225, '#db7a427d', dy ? Math.PI / 2 : 0);
      }
      stroke(0.13, '#fff2b06e', -s * 0.103);
      ellipse(ctx, points[0].x, points[0].y, s * 0.21, s * 0.22, '#e89b58');
      ellipse(ctx, points[0].x - s * 0.04, points[0].y - s * 0.08, s * 0.09, s * 0.04, '#ffe0a788');
    }
    cat(head.x, head.y, s, state, time);
  }

  function cat(x, y, s, state, time) {
    const bob = state.slide ? 0 : Math.sin(time * 3.6) * 0.024;
    const tilt = { up: -0.09, right: 0.09, down: 0, left: -0.09 }[state.facing];
    ellipse(ctx, x, y + s * 0.29, s * 0.41, s * 0.11, '#42583f6c');
    ctx.save();
    ctx.translate(x, y - s * (0.042 + bob));
    ctx.scale(s, s);
    ctx.rotate(tilt);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      ctx.beginPath();
      ctx.moveTo(0.13, -0.22);
      ctx.quadraticCurveTo(0.25, -0.52, 0.35, -0.47);
      ctx.quadraticCurveTo(0.41, -0.43, 0.39, -0.125);
      ctx.closePath();
      ctx.fillStyle = '#b36a48';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0.16, -0.205);
      ctx.quadraticCurveTo(0.28, -0.48, 0.346, -0.431);
      ctx.quadraticCurveTo(0.386, -0.39, 0.369, -0.126);
      ctx.closePath();
      ctx.fillStyle = P.furMid;
      ctx.fill();
      ellipse(ctx, 0.314, -0.295, 0.055, 0.109, '#f39887', 0.25);
      ctx.restore();
    }
    ellipse(ctx, 0, 0.026, 0.428, 0.334, '#b36a48');
    ellipse(ctx, 0, 0.005, 0.408, 0.319,
      gradient(ctx, 0, -0.33, 0, 0.32, [[0, P.furLight], [0.62, P.furMid], [1, '#e99358']]));
    ellipse(ctx, 0, -0.19, 0.038, 0.102, P.stripe);
    ellipse(ctx, -0.114, -0.218, 0.027, 0.069, P.stripe, -0.23);
    ellipse(ctx, 0.114, -0.218, 0.027, 0.069, P.stripe, 0.23);
    ellipse(ctx, 0, 0.146, 0.242, 0.119, '#ffe4a9');
    const look = state.facing === 'left' ? -0.028 : state.facing === 'right' ? 0.028 : 0;
    const blink = time % 5.3 > 5.17;
    for (const side of [-1, 1]) {
      const eye = side * 0.155 + look;
      ellipse(ctx, eye, 0.006, 0.044, blink ? 0.009 : 0.061, '#382e28');
      if (!blink) ellipse(ctx, eye - 0.013, -0.017, 0.014, 0.019, '#fff4d9');
      ellipse(ctx, side * 0.266, 0.104, 0.061, 0.031, '#e78769', side * -0.08);
    }
    ellipse(ctx, look * 0.5, 0.097, 0.041, 0.029, '#935344');
    ctx.strokeStyle = '#81523e';
    ctx.lineWidth = 0.015;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-0.065, 0.143);
    ctx.quadraticCurveTo(-0.035, 0.181, 0, 0.137);
    ctx.quadraticCurveTo(0.035, 0.181, 0.065, 0.143);
    ctx.stroke();
    ellipse(ctx, -0.135, -0.273, 0.112, 0.028, '#fff6c77d', -0.21);
    ctx.restore();
  }

  function draw(state, time, dt) {
    if (!box) return;
    if (boardIndex !== state.index) bakeBoard(state);
    const motionTime = reducedMotion.matches ? 0 : time;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(backdrop, 0, 0, w, h);
    for (let i = 1; i <= 21; i++) {
      const x = w * randomAt(i + 90) + Math.sin(motionTime * 0.55 + i) * 13;
      const y = h * randomAt(i + 20) + Math.cos(motionTime * 0.64 + i) * 10;
      const size = 1 + randomAt(i + 750) * 2.4;
      ellipse(ctx, x, y, size, size, i % 2 ? '#fff8c3a0' : '#ffffffa6');
    }
    camera = {
      x: reducedMotion.matches ? 0 : Math.sin(time * 105) * shake,
      y: reducedMotion.matches ? 0 : Math.cos(time * 139) * shake * 0.6,
    };
    shake *= Math.exp(-dt * 22);
    ctx.save();
    ctx.translate(camera.x, camera.y);
    const { x, y, s, margin, layerWidth, layerHeight } = board;
    ctx.drawImage(boardLayer, x - margin, y - margin, layerWidth, layerHeight);
    state.stage.rows.forEach((row, z) => [...row].forEach((cell, col) => {
      if (cell === '*' && !state.collected.has(z * state.width + col)) {
        sun(x + (col + 0.5) * s, y + (z + 0.5) * s, s, motionTime, col + z);
      } else if (cell === 'O') {
        den(x + (col + 0.5) * s, y + (z + 0.5) * s, s, state.collected.size === state.total);
      }
    }));
    trail(state, motionTime);
    effects(dt);
    ctx.restore();
  }

  function effects(dt) {
    for (const particle of particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 100 * dt;
      ctx.globalAlpha = Math.max(0, particle.life / particle.max);
      star(ctx, particle.x, particle.y, particle.size, particle.color);
    }
    for (const caption of captions) {
      caption.life -= dt;
      caption.y -= 28 * dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, caption.life * 3));
      ctx.textAlign = 'center';
      ctx.font = `900 ${Math.round(caption.size)}px system-ui`;
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#315144';
      ctx.fillStyle = '#fff3bb';
      ctx.strokeText(caption.text, caption.x, caption.y);
      ctx.fillText(caption.text, caption.x, caption.y);
    }
    ctx.globalAlpha = 1;
    particles = particles.filter(particle => particle.life > 0);
    captions = captions.filter(caption => caption.life > 0);
  }

  function pulse(event) {
    if (!board) return;
    const { type, point } = event;
    if (type === 'loss' || type === 'bump') shake = type === 'loss' ? 6 : 2.5;
    if (type !== 'sun' && type !== 'win') return;
    const { x, y } = center(point);
    const win = type === 'win';
    const count = reducedMotion.matches ? 0 : win ? 32 : 12;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 28 + Math.random() * (win ? 175 : 91);
      const life = 0.36 + Math.random() * 0.48;
      particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 25,
        size: 1.5 + Math.random() * 3.4, life, max: life,
        color: ['#fff5bf', '#f9bc58', '#fff9e5', '#deeb9b'][i % 4],
      });
    }
    if (!win) captions.push({
      x, y: y - board.s * 0.2, life: 0.85, size: Math.max(12, board.s * 0.24),
      text: event.combo > 1 ? `+${event.value}  ×${event.combo}` : `+${event.value}`,
    });
    shake = win ? 4.5 : 1.25;
  }

  return {
    resize, draw, pulse,
    clear() { particles = []; captions = []; shake = 0; },
    headPosition(state) {
      if (!board) return { x: w / 2, y: h / 2 };
      const point = center(state.head);
      return { x: point.x + camera.x, y: point.y + camera.y };
    },
  };
}
