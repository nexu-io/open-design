import { HIT_RADIUS, PALETTE as C, RELAYS, WIDTH } from './config.js';

const TAU = Math.PI * 2;
const TITLE = new Path2D(
  'M52 22 C24 15 9 36 25 45 C39 53 45 62 34 78 C25 92 5 91 6 77 ' +
  'M47 40 Q75 38 101 23 M80 24 C69 44 55 77 62 83 Q67 87 79 77 ' +
  'M76 81 C92 60 113 26 126 22 C124 42 112 70 112 83 Q119 82 131 65 M89 62 Q106 58 125 55 ' +
  'M130 35 Q154 34 180 19 M160 20 C150 41 135 73 140 80 Q146 85 157 74 ' +
  'M172 39 C166 49 154 74 162 77 Q168 79 181 64 M176 29 L179 24 ' +
  'M217 27 C218 11 199 18 185 42 C172 64 174 80 190 76 Q207 73 224 54 ' +
  'M28 100 Q103 109 196 84 Q215 78 229 78'
);
const stars = Array.from({ length: 40 }, (_, i) => ({
  x: ((i * 143 + 31) % 401) / 401 * WIDTH,
  y: ((i * 97 + 13) % 389) / 389,
  size: 0.65 + i % 4 * 0.29,
}));

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backplate = document.createElement('canvas');
  const background = new Image();
  let height = 700;
  let scale = 1;
  let flash = 0;
  let shake = 0;
  let particles = [];
  let popups = [];
  let time = 0;
  let frame = 0;
  background.onload = paintBackplate;
  background.src = './assets/bg.jpg';

  function paintBackplate() {
    if (!backplate.width || !backplate.height) return;
    const base = backplate.getContext('2d');
    base.setTransform(scale, 0, 0, scale, 0, 0);
    const floor = base.createLinearGradient(0, 0, WIDTH, height);
    floor.addColorStop(0, '#16193d');
    floor.addColorStop(0.48, C.deep);
    floor.addColorStop(1, '#202054');
    base.fillStyle = floor;
    base.fillRect(0, 0, WIDTH, height);
    if (background.naturalWidth) {
      const fit = Math.max(WIDTH / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * fit;
      const h = background.naturalHeight * fit;
      base.drawImage(background, (WIDTH - w) / 2, (height - h) / 2, w, h);
    } else {
      base.lineWidth = 1;
      base.strokeStyle = '#6e84d142';
      for (const x of [16, 24, 35, WIDTH - 35, WIDTH - 24, WIDTH - 16]) {
        base.beginPath();
        base.moveTo(x, 0);
        base.lineTo(x, height);
        base.stroke();
      }
    }
    const veil = base.createLinearGradient(0, 0, 0, height);
    veil.addColorStop(0, '#04081b92');
    veil.addColorStop(0.52, '#10112f21');
    veil.addColorStop(1, '#030616c7');
    base.fillStyle = veil;
    base.fillRect(0, 0, WIDTH, height);
  }

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    height = WIDTH * bounds.height / bounds.width;
    canvas.width = Math.round(bounds.width * ratio);
    canvas.height = Math.round(bounds.height * ratio);
    scale = canvas.width / WIDTH;
    backplate.width = canvas.width;
    backplate.height = canvas.height;
    paintBackplate();
  }

  const relayPoint = index => [RELAYS[index][0], RELAYS[index][1] * height];

  function circle(x, y, radius, fill, stroke, width = 1) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.lineWidth = width; ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  function glow(x, y, radius, color) {
    const falloff = ctx.createRadialGradient(x, y, 0, x, y, radius);
    falloff.addColorStop(0, color);
    falloff.addColorStop(1, '#0000');
    ctx.fillStyle = falloff;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  function arc(x, y, tx, ty, tint, seed, strength = 1, depth = 0) {
    const dx = tx - x;
    const dy = ty - y;
    const length = Math.hypot(dx, dy) || 1;
    const segments = Math.max(4, Math.ceil(length / 12));
    const points = [[x, y]];
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let i = 1; i < segments; i += 1) {
      const t = i / segments;
      const bend = (Math.sin(i * 8.1 + seed) * 8 + Math.cos(i * 1.7 + seed) * 9) * Math.sin(t * Math.PI);
      const px = x + dx * t - dy / length * bend;
      const py = y + dy * t + dx / length * bend;
      points.push([px, py]);
      ctx.lineTo(px, py);
    }
    ctx.lineTo(tx, ty);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = tint;
    ctx.globalAlpha = strength * 0.22;
    ctx.lineWidth = 8 * strength;
    ctx.stroke();
    ctx.globalAlpha = strength * 0.72;
    ctx.lineWidth = 2.6 * strength;
    ctx.stroke();
    ctx.strokeStyle = C.ice;
    ctx.globalAlpha = strength * 0.89;
    ctx.lineWidth = 1.05 * strength;
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (depth === 0 && length > 62) {
      const [px, py] = points[Math.floor(segments * 0.57)];
      arc(px, py, px + dx * 0.31 - dy * 0.24, py + dy * 0.31 + dx * 0.24, tint, seed + 8, strength * 0.62, 1);
    }
  }

  function segmentedRing(x, y, radius, count, rotation, color, fraction = 1) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    for (let i = 0; i < count; i += 1) {
      const angle = i / count * TAU + rotation;
      ctx.beginPath();
      ctx.arc(x, y, radius, angle, angle + TAU / count * fraction);
      ctx.stroke();
    }
  }

  function drawTitle(tint) {
    const x = WIDTH / 2;
    const y = height * 0.383;
    const ringRadius = Math.min(123, height * 0.217);
    glow(x, y, ringRadius * 1.65, '#7646ff88');
    glow(x - 60, y + 12, ringRadius, '#0076f64d');
    circle(x, y, ringRadius, '#1713337a', '#8394ff63');
    circle(x, y, ringRadius - 7, null, '#788ff837');
    circle(x, y, ringRadius * 0.68, null, '#bac7ff4a');
    circle(x, y, ringRadius * 0.63, null, '#7081d533');
    segmentedRing(x, y, ringRadius + 8, 64, time * 0.11, '#8da5ff69', 0.43);
    segmentedRing(x, y, ringRadius - 4, 8, -time * 0.14, '#b4bdff84', 0.14);
    for (let i = 0; i < 9; i += 1) {
      const angle = i * TAU / 9 + Math.sin(time * 0.58 + i) * 0.22;
      const reach = ringRadius * (1.02 + 0.13 * Math.sin(frame * 0.67 + i * 12));
      arc(x + Math.cos(angle) * 23, y + Math.sin(angle) * 22,
        x + Math.cos(angle) * reach * 1.36, y + Math.sin(angle) * reach,
        i % 3 === 0 ? tint : i % 2 ? C.blue : C.violet,
        i * 4 + frame, 0.55 + 0.24 * Math.sin(frame + i));
    }
    ctx.save();
    ctx.translate(x - 153, y - 65);
    ctx.scale(1.32, 1.32);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#11102d';
    ctx.lineWidth = 17;
    ctx.stroke(TITLE);
    ctx.shadowBlur = 17;
    ctx.shadowColor = '#7569ff';
    ctx.lineWidth = 11;
    ctx.strokeStyle = '#8274f9';
    ctx.stroke(TITLE);
    ctx.shadowBlur = 0;
    const enamel = ctx.createLinearGradient(0, 16, 0, 100);
    enamel.addColorStop(0, '#ffffff');
    enamel.addColorStop(0.49, '#f3f5ff');
    enamel.addColorStop(0.52, '#b6daff');
    enamel.addColorStop(1, '#9eeafd');
    ctx.strokeStyle = enamel;
    ctx.lineWidth = 7.5;
    ctx.stroke(TITLE);
    ctx.restore();
  }

  function drawCore(x, y, tint, step, total) {
    glow(x, y, 74, tint + '38');
    circle(x, y, 50, '#0b1227', '#829adc70', 2);
    segmentedRing(x, y, 44, 24, time * 0.34, tint + '9c', 0.46);
    const face = ctx.createLinearGradient(x, y - 37, x, y + 37);
    face.addColorStop(0, '#324c76');
    face.addColorStop(0.49, '#101c3c');
    face.addColorStop(1, '#0b1228');
    circle(x, y, 36, face, '#90caff7d');
    ctx.lineWidth = 3;
    ctx.strokeStyle = tint;
    ctx.beginPath();
    ctx.arc(x, y, 35, -Math.PI / 2, -Math.PI / 2 + TAU * step / total);
    ctx.stroke();
    ctx.fillStyle = C.ice;
    ctx.beginPath();
    ctx.moveTo(x + 5, y - 18);
    ctx.lineTo(x - 12, y + 3);
    ctx.lineTo(x - 1, y + 3);
    ctx.lineTo(x - 5, y + 18);
    ctx.lineTo(x + 13, y - 5);
    ctx.lineTo(x + 2, y - 5);
    ctx.closePath();
    ctx.fill();
  }

  function drawRelay(x, y, index, active, armed, fraction, tint) {
    if (active) glow(x, y, 63, tint + (armed ? '88' : '49'));
    circle(x, y + 4, 35, '#030819d0');
    circle(x, y, 35, active ? '#111d42' : '#121b34', active ? tint : '#526486', active ? 2 : 1);
    segmentedRing(x, y, 31, 12, -Math.PI / 2, active ? tint : '#768eb069', 0.35);
    const face = ctx.createLinearGradient(x, y - 25, x, y + 25);
    face.addColorStop(0, active ? '#f0fdff' : '#354666');
    face.addColorStop(0.47, active ? tint : '#1e2d50');
    face.addColorStop(0.5, active ? tint + 'd5' : '#17213c');
    face.addColorStop(1, active ? '#708add' : '#10182e');
    circle(x, y, 24, face, active ? '#e4faff' : '#8399bf69');
    ctx.fillStyle = active ? '#09182e' : '#b2c1e2';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${active ? '850' : '650'} 18px system-ui`;
    ctx.fillText(String(index + 1), x, y + 1);
    if (active && armed) {
      ctx.strokeStyle = fraction < 0.25 ? C.amber : C.ice;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(x, y, 40, -Math.PI / 2, -Math.PI / 2 + TAU * fraction);
      ctx.stroke();
    }
  }

  function drawBoard(game) {
    const { state } = game;
    const { tint, route, time: deadline } = game.level();
    const x = WIDTH / 2;
    const y = height * 0.477;
    const target = game.target();
    const showTarget = state.phase === 'playing' || state.phase === 'paused';
    const armed = state.cooldown <= 0;
    const fraction = state.timer / deadline;
    glow(x, y, 190, '#483bb643');
    for (let i = 0; i < RELAYS.length; i += 1) {
      const [px, py] = relayPoint(i);
      const [nx, ny] = relayPoint((i + 1) % RELAYS.length);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(nx, ny);
      ctx.moveTo(px, py);
      ctx.lineTo(x, y);
      ctx.strokeStyle = '#9ab5ff59';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.strokeStyle = '#111936';
      ctx.lineWidth = 0.7;
      ctx.stroke();
      if (showTarget && i === target && armed) {
        arc(x, y, px, py, tint, frame, 0.87);
      }
    }
    drawCore(x, y, tint, state.step, route.length);
    for (let i = 0; i < RELAYS.length; i += 1) {
      drawRelay(...relayPoint(i), i, showTarget && i === target, armed, fraction, tint);
    }
  }

  function burst(relay, tint, count) {
    if (!RELAYS[relay]) return;
    const [x, y] = relayPoint(relay);
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 45 + Math.random() * 195;
      const life = 0.26 + Math.random() * 0.46;
      particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life, max: life, tint: i % 3 ? tint : '#ecfdff',
      });
    }
  }

  function event(signal, tint) {
    if (signal.type === 'start') { particles = []; popups = []; flash = 0; shake = 0; }
    if (signal.type === 'hit' || signal.type === 'miss') {
      const hit = signal.type === 'hit';
      const [x, y] = relayPoint(signal.relay);
      burst(signal.relay, hit ? tint : C.pink, hit ? 23 : 31);
      popups.push({
        x: Math.max(58, Math.min(WIDTH - 58, x)), y: y - 40, age: 0,
        main: hit ? `+${signal.points}` : signal.reason,
        sub: hit && signal.combo > 1 ? `×${signal.combo} CHAIN` : '',
        tint: hit ? C.ice : '#ffc1d1',
      });
      shake = hit ? (signal.combo > 2 ? 3 : 1.5) : 8;
      if (!hit) flash = 0.17;
    }
    if (signal.type === 'win') {
      for (let i = 0; i < RELAYS.length; i += 1) burst(i, i % 2 ? tint : C.violet, 11);
      flash = 0.12;
    }
  }

  function drawEffects(dt) {
    for (const particle of particles) {
      particle.life -= dt;
      if (particle.life <= 0) continue;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 130 * dt;
      ctx.globalAlpha = particle.life / particle.max;
      ctx.strokeStyle = particle.tint;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(particle.x, particle.y);
      ctx.lineTo(particle.x - particle.vx * 0.022, particle.y - particle.vy * 0.022);
      ctx.stroke();
    }
    particles = particles.filter(particle => particle.life > 0);
    for (const popup of popups) {
      popup.age += dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, (0.76 - popup.age) * 3));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = popup.tint;
      ctx.shadowBlur = 9;
      ctx.shadowColor = '#080f27';
      ctx.font = '850 16px system-ui';
      ctx.fillText(popup.main, popup.x, popup.y - popup.age * 34);
      if (popup.sub) {
        ctx.font = '750 9px system-ui';
        ctx.fillText(popup.sub, popup.x, popup.y + 14 - popup.age * 34);
      }
      ctx.shadowBlur = 0;
    }
    popups = popups.filter(popup => popup.age < 0.76);
    ctx.globalAlpha = 1;
  }

  function draw(game, dt, reduced) {
    time += dt;
    frame = reduced ? 3 : Math.floor(time * 13);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(backplate, 0, 0);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    for (const star of stars) {
      const y = (star.y - time * 0.016 % 1 + 1) % 1 * height;
      ctx.globalAlpha = reduced ? 0.4 : 0.18 + 0.52 * (Math.sin(star.x + time * 1.8) ** 2);
      circle(star.x, reduced ? star.y * height : y, star.size, star.size > 1.2 ? C.ice : C.violet);
    }
    ctx.globalAlpha = 1;
    ctx.save();
    shake = Math.max(0, shake - dt * 31);
    if (!reduced && shake > 0) ctx.translate(Math.sin(time * 127) * shake, Math.cos(time * 94) * shake * 0.56);
    if (game.state.phase === 'title') drawTitle(game.level().tint);
    else {
      drawBoard(game);
      drawEffects(game.state.phase === 'paused' ? 0 : dt);
    }
    ctx.restore();
    flash = Math.max(0, flash - dt * 0.8);
    if (!reduced && flash > 0) {
      ctx.fillStyle = `rgba(183, 123, 255, ${flash})`;
      ctx.fillRect(0, 0, WIDTH, height);
    }
  }

  function relayAt(clientX, clientY) {
    const bounds = canvas.getBoundingClientRect();
    const x = WIDTH * (clientX - bounds.left) / bounds.width;
    const y = height * (clientY - bounds.top) / bounds.height;
    return RELAYS.findIndex((_, i) => {
      const [px, py] = relayPoint(i);
      return Math.hypot(x - px, y - py) <= HIT_RADIUS;
    });
  }

  resize();
  return { resize, draw, event, relayAt };
}
