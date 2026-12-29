import { LEVELS, RUN, VIEW } from './config.js';

const { width: W, height: H, roof: ROOF } = VIEW;
const TAU = Math.PI * 2;
const fract = n => n - Math.floor(n);
const noise = n => fract(Math.sin(n * 127.1 + 45.23) * 43758.5453);

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const image = new Image();
  image.src = './assets/bg.jpg';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const particles = [];
  const popups = [];
  let camera = 0;
  let shake = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(rect.width * scale));
    canvas.height = Math.max(1, Math.round(rect.height * scale));
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  function gradient(x1, y1, x2, y2, ...colors) {
    const fill = ctx.createLinearGradient(x1, y1, x2, y2);
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
    return fill;
  }

  function rect(x, y, w, h, fill, radius = 0) {
    ctx.fillStyle = fill;
    if (!radius) { ctx.fillRect(x, y, w, h); return; }
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  }

  function shape(fill, ...points) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    ctx.fill();
  }

  function oval(x, y, rx, ry, fill) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function stroke(points, weight, color) {
    ctx.lineWidth = weight;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.stroke();
  }

  function skyline(offset, spacing, horizon, spread, color, seed) {
    const first = Math.floor(offset / spacing);
    for (let i = first - 1; i <= first + W / spacing + 1; i++) {
      const x = i * spacing - offset;
      const h = 23 + noise(i + seed) * spread;
      const w = spacing * (.76 + noise(i + seed + 31) * .46);
      const y = horizon - h;
      rect(x, y, w, h + 95, color);
      rect(x + w * .08, y - 6, w * .61, 6, color);
      rect(x + w - 9, y, 9, h + 95, '#081a2030');
      if (h > 63) {
        rect(x + w * .52, y - 19, 2, 19, color);
        oval(x + w * .52 + 1, y - 19, 1.6, 1.6, '#ffe7b0a0');
      }
      for (let col = 10; col < w - 11; col += 14) {
        for (let row = 13; row < h && row < 117; row += 14) {
          if (noise(i * 61 + col * 5 + row) > .46) rect(x + col, y + row, 5, 3, '#ffdfaa39');
        }
      }
    }
  }

  function background(p, offset, time) {
    rect(0, 0, W, H, gradient(0, 0, 0, H, '#122d39', p.sky, p.haze, '#172d31'));
    if (image.naturalWidth) {
      const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.globalAlpha = .31;
      ctx.drawImage(image, (W - w) / 2, (H - h) * .27, w, h);
      ctx.globalAlpha = 1;
      rect(0, 0, W, H, gradient(0, 0, 0, H, '#122d39', p.sky + 'f4', p.haze + '30', '#172d3100'));
    }
    const glow = ctx.createRadialGradient(975, 195, 14, 975, 195, 310);
    glow.addColorStop(0, p.haze + 'cf');
    glow.addColorStop(.38, p.haze + '64');
    glow.addColorStop(1, p.haze + '00');
    rect(0, 0, W, 530, glow);
    oval(975, 195, 67, 67, gradient(975, 125, 975, 264, '#fff8d2', p.haze));
    for (let i = 0; i < 11; i++) {
      const x = (i * 139 + time * (2 + i % 3)) % (W + 230) - 150;
      const y = 90 + noise(i + 88) * 245;
      oval(x, y, 43 + noise(i) * 84, 1 + noise(i * 2) * 5, '#ffe7b320');
    }
    skyline(offset * .13, 49, 400, 98, p.far, 4);
    rect(0, 345, W, 138, gradient(0, 345, 0, 483, p.haze + '00', p.haze + '70', p.haze + '00'));
    skyline(offset * .32, 72, 484, 117, p.near, 29);
    rect(0, 473, W, H - 473, gradient(0, 473, 0, H, '#0a222600', '#0a2026ed', '#07141b'));
  }

  function rooftop(start, end, p) {
    const x = Math.max(-45, start);
    const right = Math.min(W + 64, end);
    if (right <= x) return;
    const w = right - x;
    rect(x, ROOF + 14, w, H - ROOF, gradient(x, ROOF, x, H, p.wall, '#10252b', '#0b1820'));
    shape(gradient(0, ROOF - 34, 0, ROOF + 14, p.roof, p.wall),
      [x + 42, ROOF - 33], [right + 42, ROOF - 33], [right, ROOF + 14], [x, ROOF + 14]);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, ROOF + 15, w, H - ROOF);
    ctx.clip();
    for (let i = start + Math.max(0, Math.floor((-95 - start) / 91)) * 91 + 14; i < right; i += 91) {
      rect(i, ROOF + 47, 53, 57, '#0c20293e', 4);
      rect(i + 2, ROOF + 50, 48, 52, '#385c6338', 3);
      rect(i + 5, ROOF + 53, 42, 20, '#b4cfc815', 2);
      if (noise(Math.round(i + camera)) > .7) rect(i + 8, ROOF + 77, 32, 20, '#fdda9338', 2);
      rect(i + 65, ROOF + 18, 2, H - ROOF, '#06161a50');
    }
    ctx.restore();
    rect(x, ROOF, w, 18, gradient(0, ROOF, 0, ROOF + 18, p.roof, p.wall), 2);
    rect(x, ROOF, w, 2, '#e1ffe5a6');
    for (let i = start + Math.max(0, Math.floor((-115 - start) / 53)) * 53 + 16; i < right - 5; i += 53) {
      rect(i, ROOF + 7, 14, 2, '#c2e2cd53', 1);
    }
    if (end < W + 32) {
      shape('#0a1e26', [right, ROOF + 18], [right + 42, ROOF - 32], [right + 42, H], [right, H]);
      for (let i = 0; i < 3; i++) rect(right - 9 - i * 12, ROOF - 9, 6, 3, p.highlight, 1);
    }
  }

  function beam(left, width, p) {
    const y = ROOF - RUN.beamClearance - 29;
    const right = left + width;
    rect(right - 6, y - 39, 10, 72, '#11262b');
    rect(left, y - 22, 7, 55, '#294449');
    shape('#634337', [left, y], [left + 12, y - 11], [right + 12, y - 11], [right, y]);
    shape('#563238', [right, y], [right + 12, y - 11], [right + 12, y + 19], [right, y + 29]);
    rect(left, y, width, 29, gradient(0, y, 0, y + 29, '#ffcc79', '#e2804f', '#a84c39'), 3);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left + 4, y + 3, width - 8, 23);
    ctx.clip();
    for (let i = left - 10; i < right; i += 22) {
      shape('#382932', [i, y + 26], [i + 12, y + 3], [i + 21, y + 3], [i + 9, y + 26]);
    }
    ctx.restore();
    rect(left + 4, y + 2, width - 8, 2, '#ffefb8b8');
    rect(left + 3, y + 27, width - 6, 2, p.highlight);
  }

  function coin(x, y, time, index) {
    const bob = Math.sin(time * 6 + index) * 4;
    const spin = .34 + Math.abs(Math.cos(time * 4.4 + index * .55)) * .66;
    y += bob;
    oval(x, y, 19, 19, '#edff8431');
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(spin, 1);
    ctx.shadowColor = '#132b29a0';
    ctx.shadowBlur = 8;
    oval(1, 2, 11, 12, '#8c682d');
    ctx.shadowBlur = 0;
    oval(0, 0, 11, 12, gradient(0, -12, 0, 12, '#fff6a8', '#ffc452', '#c97131'));
    oval(0, 0, 8, 9, '#f4a33d');
    shape('#fff4b5', [0, -6], [4, 0], [0, 6], [-4, 0]);
    oval(-4, -6, 2, 1.3, '#fffce0');
    ctx.restore();
  }

  function shoe(x, y, front) {
    rect(x - 4, y - 4, 16, 7, front ? '#d9fb76' : '#93b6ac', 3);
    rect(x - 5, y + 1, 18, 3.4, '#f3fff2', 2);
    rect(x + 3, y - 3, 4, 1.5, '#fff');
  }

  function runner(x, feet, time, pose, scale = 1) {
    const stride = time * 16;
    const slide = pose === 'slide';
    const air = pose === 'air';
    ctx.save();
    ctx.translate(x, feet);
    ctx.scale(scale, scale);
    if (slide) ctx.transform(1, 0, -.72, .37, 0, 0);
    const hip = [0, -33 + (air ? -2 : Math.cos(stride * 2) * 2)];
    const front = air ? [[17, -26], [24, -19]] :
      slide ? [[12, -16], [19, -4]] : [[Math.sin(stride) * 15 + 6, -17], [Math.sin(stride - .65) * 21, -4 - Math.max(0, Math.cos(stride)) * 9]];
    const back = air ? [[-15, -19], [-23, -16]] :
      slide ? [[-13, -13], [-25, -4]] : [[-Math.sin(stride) * 15 + 5, -17], [-Math.sin(stride - .65) * 21, -4 - Math.max(0, -Math.cos(stride)) * 9]];
    const swing = air ? 15 : Math.sin(stride) * 12;
    stroke([[1, -53], [-swing - 8, -42], [-swing - 2, -35]], 9, '#974432');
    stroke([hip, ...back], 10, '#152b3b');
    shoe(...back[1], false);
    stroke([hip, ...front], 11, '#254b57');
    stroke([hip, front[0]], 2, '#50848a');
    shoe(...front[1], true);
    shape(gradient(-14, -55, 14, -32, '#ffd092', '#ff974e', '#bd4c3f'),
      [-8, -53], [3, -59], [15, -51], [12, -37], [6, -30], [-9, -34], [-13, -41]);
    stroke([[-9, -46], [-5, -36], [5, -34]], 2, '#ffffc26e');
    stroke([[8, -52], [14 + swing, -43], [17 + swing, -50]], 8, '#e67d49');
    oval(17 + swing, -50, 4.5, 4.5, '#a15b3e');
    oval(8, -59, 5, 6, '#ae633f');
    oval(10, -70, 12.5, 12, gradient(3, -77, 18, -61, '#e5a36c', '#a45a3b'));
    oval(22, -68, 3, 3, '#bb734f');
    oval(15.5, -71, 1.5, 1.2, '#241f28');
    oval(6, -67, 3.6, 3.6, '#b36c49');
    oval(6, -65.7, 1.4, 1.5, '#ffe59b');
    oval(6, -77, 13, 8.7, '#241f2b');
    for (let i = 0; i < 6; i++) {
      const tail = Math.sin(time * 11 + i * .9) * 5;
      const y = -81 + i * 2.55;
      const endX = -25 - Math.sin(i / 6 * Math.PI) * 8;
      const endY = y + 4 + i * 2 + tail;
      const lock = [[9 - i * 2.2, y], [-10 - i * 1.1, y + tail * .7], [endX, endY]];
      stroke(lock, 4.9, i % 2 ? '#302834' : '#201d29');
      stroke([[endX + 4, endY], [endX, endY]], 2.4, i % 3 ? '#81514a' : '#d09662');
    }
    stroke([[-2, -80], [6, -82], [13, -80]], 1.5, '#a479626f');
    ctx.restore();
  }

  function finishGate(x, p, time) {
    rect(x - 6, ROOF - 168, 10, 168, '#1b333d', 3);
    rect(x + 91, ROOF - 168, 10, 168, '#1b333d', 3);
    rect(x - 4, ROOF - 168, 3, 168, p.highlight);
    rect(x + 96, ROOF - 168, 3, 168, p.highlight);
    rect(x - 6, ROOF - 173, 107, 32, gradient(0, ROOF - 173, 0, ROOF - 141, p.highlight, '#bddc85'), 5);
    ctx.fillStyle = '#162c2f';
    ctx.font = '900 16px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('FINISH', x + 48, ROOF - 151);
    for (let i = 0; i < 14; i++) {
      oval(x + 4 + i * 7, ROOF - 132, 2, 2, Math.sin(time * 9 - i) > -.3 ? p.highlight : '#546f54');
    }
  }

  function course(level, game, time) {
    let start = -60;
    for (const item of level.obstacles) {
      if (item.type !== 'gap') continue;
      rooftop(start - camera, item.start - camera, level.palette);
      start = item.end;
    }
    rooftop(start - camera, level.finish + 216 - camera, level.palette);
    for (const item of level.obstacles) {
      const x = item.start - camera;
      if (item.type === 'beam' && x > -155 && x < W + 20) beam(x, item.end - item.start, level.palette);
    }
    level.coins.forEach((point, i) => {
      const x = point.x - camera;
      if (x > -22 && x < W + 22 && !game.collected.has(i)) coin(x, ROOF - point.z, time, i);
    });
    const gate = level.finish - camera;
    if (gate > -120 && gate < W + 20) finishGate(gate, level.palette, time);
  }

  function event(effect) {
    const { type, x, z, points, multiplier } = effect;
    const big = type === 'crash' || type === 'finish';
    if (big && !reducedMotion) shake = type === 'crash' ? 15 : 8;
    if (points && (type !== 'coin' || multiplier > 1)) {
      const text = multiplier > 1 ? '+' + points + '  ×' + multiplier : '+' + points;
      popups.push({ x, z, text, life: .82 });
    }
    if (type === 'clear') return;
    const color = type === 'crash' ? '#ff9871' : points ? '#e2ff87' : '#d5ead6';
    const count = reducedMotion ? 3 : big ? 28 : points ? 10 : 7;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 28 + Math.random() * (big ? 270 : 99);
      const life = (big ? .6 : .24) + Math.random() * .35;
      particles.push({ x, y: ROOF - z - 4, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 35,
        size: 1.8 + Math.random() * (big ? 5 : 3), color, life, max: life });
    }
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 210 * dt;
      ctx.globalAlpha = Math.min(1, p.life / p.max * 1.65);
      rect(p.x - camera, p.y, p.size * 1.4, p.size, p.color, 1);
    }
    ctx.font = '850 24px system-ui';
    ctx.textAlign = 'center';
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) { popups.splice(i, 1); continue; }
      ctx.globalAlpha = Math.min(1, p.life * 4);
      ctx.fillStyle = '#efffaf';
      ctx.shadowColor = '#11261c';
      ctx.shadowBlur = 5;
      ctx.fillText(p.text, p.x - camera, ROOF - p.z - 31 - (.82 - p.life) * 58);
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  function draw(game, time, dt) {
    const level = LEVELS[game.level];
    const title = game.phase === 'title';
    const motion = title && reducedMotion ? 0 : time;
    if (title) camera = 32 + Math.sin(motion * .8) * 23;
    else camera = Math.max(0, game.x - 310);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    background(level.palette, camera, motion);
    ctx.save();
    const visualStep = game.phase === 'paused' ? 0 : dt;
    shake = Math.max(0, shake - visualStep * 49);
    if (shake) ctx.translate(Math.sin(time * 76) * shake, Math.cos(time * 62) * shake * .4);
    course(level, game, motion);
    if (title) {
      const x = 929 + Math.sin(motion * 1.5) * 15;
      const y = 389 + Math.sin(motion * 2.15) * 10;
      oval(x + 14, ROOF + 4, 106, 14, '#12292467');
      for (let i = 0; i < 5; i++) {
        const start = x - 255 + noise(i + 9) * 59;
        stroke([[start, y - 130 + i * 22], [start + 80 + i * 15, y - 158 + i * 22]], 2.6, '#e1ffa36d');
      }
      runner(x, y, motion, 'air', 2.85);
    } else {
      const x = game.x - camera;
      const first = level.obstacles[game.nextObstacle];
      if (first?.type !== 'gap' || game.x < first.start || game.x > first.end) {
        oval(x + 4, ROOF + 2, 31 - Math.min(15, Math.max(0, game.z) * .095), 6, '#071b2278');
      }
      if (game.z > -115) {
        runner(x, ROOF - game.z, game.time, game.slide > 0 ? 'slide' : game.grounded ? 'run' : 'air');
      }
      effects(visualStep);
    }
    ctx.restore();
  }

  return {
    draw, event,
    reset() { particles.length = 0; popups.length = 0; shake = 0; }
  };
}
