import { COLORS as C, VIEW } from './config.js';

const { width: W, height: H, floor } = VIEW;
const wave = Math.sin;
const hash = n => {
  const value = Math.sin(n * 73.137 + 19.31) * 43931.79;
  return value - Math.floor(value);
};

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  let particles = [];
  let labels = [];
  let shake = 0;
  let flash = 0;

  function box(x, y, w, h, fill, radius = 0) {
    ctx.fillStyle = fill;
    if (!radius) return ctx.fillRect(x, y, w, h);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  }
  function line(points, color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.stroke();
  }
  function gradient(y, height, top, bottom) {
    const fill = ctx.createLinearGradient(0, y, 0, y + height);
    fill.addColorStop(0, top);
    fill.addColorStop(1, bottom);
    return fill;
  }
  function text(value, x, y, color, size, align = 'left', weight = 800) {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }

  function sky(camera, time) {
    box(0, 0, W, H, gradient(0, H, C.skyTop, C.skyBottom));
    if (backdrop.naturalWidth) {
      const height = floor + 36;
      const scale = Math.max(W / backdrop.naturalWidth, height / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * scale;
      const h = backdrop.naturalHeight * scale;
      ctx.drawImage(backdrop, (W - w) / 2, (height - h) * 0.77, w, h);
    } else {
      const glow = ctx.createRadialGradient(900, 470, 20, 900, 470, 460);
      glow.addColorStop(0, '#ffe3a1');
      glow.addColorStop(0.24, '#f9956a');
      glow.addColorStop(1, '#f9956a00');
      box(0, 0, W, H, glow);
    }
    box(0, 0, W, H, gradient(0, H, '#19162f35', '#60345620'));
    for (let i = 0; i < 27; i++) {
      const x = ((hash(i * 5) * W - time * (3 + hash(i) * 8) - camera * 0.035) % W + W) % W;
      const y = 166 + hash(i * 3) * 332;
      ctx.globalAlpha = 0.2 + 0.22 * wave(time * 1.5 + i);
      box(x, y, 2 + hash(i) * 3, 2, C.charge, 1);
    }
    ctx.globalAlpha = 1;
    buildings(camera * 0.13, 71, 397, 125, C.distant, 41);
    buildings(camera * 0.29, 110, 484, 169, C.skyline, 140);
    box(0, 465, W, 255, gradient(465, 255, '#28233d00', '#121322f2'));
  }

  function buildings(scroll, spacing, top, variation, silhouette, seed) {
    const first = Math.floor(scroll / spacing) - 1;
    const last = first + Math.ceil(W / spacing) + 3;
    for (let i = first; i < last; i++) {
      const id = i + seed;
      const x = i * spacing - scroll;
      const y = top + hash(id) * variation;
      const w = spacing * (0.62 + 0.42 * hash(id + 1));
      box(x, y, w, H - y, silhouette);
      box(x, y, w, 2, '#ffbc903c');
      box(x + w * 0.2, y - 7, w * 0.55, 7, silhouette);
      if (hash(id * 5) > 0.58) {
        box(x + w * 0.63, y - 29, 2, 23, silhouette);
        box(x + w * 0.63 - 1, y - 31, 4, 3, C.hazard);
      }
      for (let row = 0; row < 4; row++) {
        for (let column = 0; column < 4; column++) {
          const windowSeed = id * 47 + row * 5 + column;
          if (hash(windowSeed) > 0.6) box(x + 10 + column * (w - 16) / 4, y + 15 + row * 17, 5, 4, '#ffd7a050');
        }
      }
    }
  }

  function rooftops(state, camera) {
    const face = gradient(floor, H - floor, C.roofTop, C.roofBottom);
    for (const [left, right] of state.course.roofs) {
      const a = Math.max(-34, left - camera);
      const b = Math.min(W + 34, right - camera);
      if (b <= a) continue;
      box(a, floor + 10, b - a, H - floor, face);
      box(a, floor + 15, b - a, 7, '#242238');
      box(a, floor + 45, b - a, 2, '#9f88a35c');
      box(a, floor + 83, b - a, 2, '#17172577');
      for (let i = Math.ceil((a + camera) / 112) * 112; i < b + camera - 42; i += 112) {
        const x = i - camera + 12;
        if (x + 29 >= b) break;
        box(x, floor + 58, 27, 14, '#25253b', 2);
        box(x + 3, floor + 61, 21, 8, hash(i) > 0.41 ? '#b2827b' : '#51465e', 1);
        box(x + 13, floor + 61, 2, 9, '#3e354c');
      }
      box(a, floor, b - a, 14, gradient(floor, 14, '#fee2bc', '#8f6177'), 2);
      box(a + 2, floor + 2, b - a - 4, 2, '#fff0d9');
      if (right < state.course.finish) {
        box(b - 5, floor + 13, 5, 23, C.hazard);
        box(b - 19, floor - 5, 16, 5, C.charge, 2);
      }
    }
  }

  function warningStrip(x, y, width) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, width, 7);
    ctx.clip();
    for (let i = x - 7; i < x + width; i += 17) line([[i, y + 8], [i + 8, y - 1]], '#352b42', 6);
    ctx.restore();
  }

  function features(state, camera, time, preview) {
    const upcoming = state.course.obstacles[state.cleared];
    for (const obstacle of state.course.obstacles) {
      const { type, width, height } = obstacle;
      const x = obstacle.x - camera;
      if (x + width < -50 || x > W + 50) continue;
      if (type === 'hurdle') {
        const y = floor - height;
        box(x + 5, floor - 6, width + 12, 10, '#29223885', 4);
        box(x, y, width, height, gradient(y, height, '#ffb18b', '#8c4559'), 5);
        box(x + 5, y + 10, width - 10, height - 14, '#603650', 3);
        box(x + 8, y + 14, width - 16, height - 22, gradient(y + 14, height - 22, '#ab6170', '#78455e'), 2);
        line([[x + width * 0.3, y + 28], [x + width * 0.5, y + 18], [x + width * 0.7, y + 28]], C.paper, 3);
        box(x + 5, y + 2, width - 10, 3, '#ffe1b7', 1);
      }
      if (type === 'beam') {
        const y = floor - 73;
        for (const post of [x + 7, x + width - 13]) {
          box(post, y - 10, 7, 83, '#483851', 2);
          box(post + 1, y - 5, 2, 76, '#ad7882');
        }
        box(x, y, width, 37, gradient(y, 37, '#ffe5ac', '#b76568'), 5);
        box(x + 5, y + 7, width - 10, 18, '#6c3f57', 3);
        box(x + 5, y + 26, width - 10, 7, C.charge);
        warningStrip(x + 5, y + 26, width - 10);
        box(x + width / 2 - 15, y + 14, 30, 3, '#fff2bc', 1);
      }
      if (!preview && obstacle === upcoming && x < W - 100 && x > 160) {
        const label = type === 'beam' ? 'SLIDE' : 'JUMP';
        const y = floor - 192;
        box(x + width / 2 - 38, y - 20, 76, 29, '#28243ef0', 14);
        text(label, x + width / 2, y, C.paper, 15, 'center', 900);
        const bob = wave(time * 7) * 3;
        line([[x + width / 2 - 6, y + 18 + bob], [x + width / 2, y + 23 + bob], [x + width / 2 + 6, y + 18 + bob]], C.charge, 2);
      }
    }
    state.course.charges.forEach(({ x, y }, index) => {
      x -= camera;
      if (x < -20 || x > W + 20 || state.pickups.has(index)) return;
      ctx.save();
      ctx.translate(x, y + wave(time * 4 + index * 0.7) * 4);
      ctx.rotate(Math.PI / 4);
      ctx.shadowColor = C.charge;
      ctx.shadowBlur = 13;
      box(-8, -8, 16, 16, '#c57550', 3);
      box(-7, -7, 13, 13, C.charge, 2);
      ctx.shadowBlur = 0;
      box(-5, -5, 5, 5, '#fff8d2', 1);
      ctx.restore();
    });
    finishGate(state.course.finish - camera);
  }

  function finishGate(x) {
    if (x < -90 || x > W + 90) return;
    for (const dx of [-45, 45]) {
      box(x + dx - 4, floor - 134, 8, 134, gradient(floor - 134, 134, C.mint, '#345766'), 2);
      box(x + dx - 10, floor - 6, 20, 6, '#bbe9df', 2);
    }
    box(x - 50, floor - 139, 100, 39, gradient(floor - 139, 39, '#d4ffee', '#6bdac8'), 5);
    text('FINISH', x, floor - 114, '#21444b', 17, 'center', 900);
    for (let i = 0; i < 9; i++) box(x - 44 + i * 10, floor - 145, 10, 6, i % 2 ? C.paper : C.ink);
  }

  function runner(x, y, stride, pose) {
    ctx.save();
    ctx.translate(x, y);
    const { sliding, airborne, falling, speed } = pose;
    const swing = wave(stride);
    const knee = wave(stride + 1.2);
    const lean = sliding ? 24 : 9;
    const hip = sliding ? [0, -12] : [0, -24];
    const shoulder = [lean, sliding ? -19 : -44];
    const head = [lean + 4, sliding ? -22 : -57];
    const legA = sliding ? [[11, -8], [31, -3]] : airborne ? [[18, -19], [25, -8]] : [[11 * swing, -11 - Math.max(0, knee) * 7], [23 * swing, -2 - Math.max(0, knee) * 11]];
    const legB = sliding ? [[-11, -8], [-23, -2]] : airborne ? [[-12, -13], [-21, -15]] : [[-11 * swing, -11 - Math.max(0, -knee) * 7], [-23 * swing, -2 - Math.max(0, -knee) * 11]];
    const scarf = [[head[0] - 4, shoulder[1] + 1], [-8, shoulder[1] + wave(stride - 0.5) * 5], [-26 - speed / 45, shoulder[1] + wave(stride - 1.2) * 8 - 4]];
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    line(scarf, '#2a233d', 10);
    line(scarf, C.hazard, 5);
    line([shoulder, [-1 + swing * 7, shoulder[1] + 10], [-9 + swing * 14, shoulder[1] + 14]], '#554364', 8);
    line([hip, ...legB], '#352b49', 9);
    line([hip, shoulder], '#292238', 14);
    line([hip, shoulder], '#f6e1d2', 8);
    line([hip, ...legA], '#292238', 10);
    line([hip, ...legA], '#ffead5', 5);
    line([shoulder, [shoulder[0] + (sliding ? 6 : -swing * 9), shoulder[1] + 11], [shoulder[0] + (falling ? 1 : 9) - swing * 13, shoulder[1] + 7]], '#292238', 9);
    line([shoulder, [shoulder[0] + (sliding ? 6 : -swing * 9), shoulder[1] + 11], [shoulder[0] + (falling ? 1 : 9) - swing * 13, shoulder[1] + 7]], '#ffead5', 4);
    ctx.beginPath();
    ctx.arc(...head, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#28223a';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(head[0], head[1] - 1, 8, 0, Math.PI * 2);
    ctx.fillStyle = C.paper;
    ctx.fill();
    box(head[0] + 1, head[1] - 4, 8, 5, '#52364c', 2);
    box(head[0] + 4, head[1] - 4, 3, 2, C.hazard, 1);
    ctx.restore();
  }

  function burst(x, y, count, color, power) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = power * (0.25 + Math.random() * 0.75);
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 20,
        ttl: 0.25 + Math.random() * 0.45, color, size: 2 + Math.random() * 5 });
    }
  }

  function effects(events, dt) {
    for (const event of events) {
      const { kind, x, y, points, combo } = event;
      if (kind === 'charge' || kind === 'clear') {
        if (kind === 'charge') burst(x, y, 10, C.charge, 130);
        labels.push({ x, y: kind === 'clear' ? y - 86 : y - 16, ttl: 0.8,
          text: combo > 1 ? `+${points}  /  ×${Math.min(5, combo)}` : `+${points}`, color: kind === 'clear' ? C.mint : C.charge });
      }
      if (kind === 'jump' || kind === 'land' || kind === 'slide') burst(x - 10, y - 4, 8, '#ffc9a4', 98);
      if (kind === 'loss' || kind === 'win') {
        burst(x, y - 32, 32, kind === 'win' ? C.mint : C.hazard, 260);
        shake = kind === 'loss' ? 9 : 4;
        flash = 0.2;
      }
    }
    shake *= Math.exp(-11 * dt);
    flash *= Math.exp(-6 * dt);
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 360 * dt;
      p.ttl -= dt;
    }
    for (const label of labels) {
      label.y -= 44 * dt;
      label.ttl -= dt;
    }
    particles = particles.filter(p => p.ttl > 0).slice(-160);
    labels = labels.filter(label => label.ttl > 0);
  }

  function draw(state, time) {
    const preview = state.phase === 'ready';
    const camera = preview ? -232 : state.camera;
    const x = preview ? 488 + wave(time * 1.4) * 12 : state.x - camera;
    const y = preview ? floor : state.y;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    sky(camera, time);
    ctx.save();
    if (!reducedMotion.matches) ctx.translate(wave(time * 97) * shake, wave(time * 121) * shake * 0.55);
    rooftops(state, camera);
    features(state, camera, time, preview);
    if (state.y < floor + 40 && state.course.roofs.some(([a, b]) => x + camera >= a && x + camera <= b)) {
      ctx.fillStyle = '#1e183958';
      ctx.beginPath();
      ctx.ellipse(x + 4, floor + 5, 24, 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (preview || state.phase !== 'loss') {
      runner(x, y, preview ? time * 13 : state.x * 0.046, {
        sliding: state.slide > 0, airborne: !state.grounded, falling: state.vy > 0, speed: state.course.speed,
      });
    }
    for (const p of particles) {
      ctx.globalAlpha = Math.min(1, p.ttl * 3);
      box(p.x - camera, p.y, p.size, p.size, p.color, 1);
    }
    for (const label of labels) {
      ctx.globalAlpha = Math.min(1, label.ttl * 4);
      ctx.shadowColor = '#231d33';
      ctx.shadowBlur = 6;
      text(label.text, label.x - camera, label.y, label.color, 22, 'center', 900);
    }
    ctx.restore();
    if (flash > 0.015 && !reducedMotion.matches) box(0, 0, W, H, `rgba(255, 191, 150, ${flash})`);
  }

  return {
    draw, effects,
    reset() { particles = []; labels = []; shake = 0; flash = 0; },
  };
}
