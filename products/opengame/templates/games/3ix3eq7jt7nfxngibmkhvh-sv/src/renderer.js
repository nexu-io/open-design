import { FIELD, LEVELS, PALETTE, PHYSICS } from './config.js';

const TAU = Math.PI * 2;

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';
  const particles = [];
  const labels = [];
  const pulses = [];
  const trail = [];
  let lastTrail = 0;
  let shake = 0;
  let pixelRatio = 1;

  function resize(width, height) {
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(width * pixelRatio));
    canvas.height = Math.max(1, Math.round(height * pixelRatio));
  }

  function circle(x, y, radius, fill) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function stroke(x1, y1, x2, y2, width, color) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function backdrop(width, height, time) {
    const sky = ctx.createRadialGradient(width * 0.48, height * 0.34, 0, width / 2, height / 2, height * 0.7);
    sky.addColorStop(0, PALETTE.deepBlue);
    sky.addColorStop(1, PALETTE.nearBlack);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    if (background.naturalWidth) {
      const fit = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * fit;
      const h = background.naturalHeight * fit;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
    }
    const glaze = ctx.createLinearGradient(0, 0, 0, height);
    glaze.addColorStop(0, '#0b162af0');
    glaze.addColorStop(0.32, '#152d4525');
    glaze.addColorStop(0.7, '#09142622');
    glaze.addColorStop(1, '#050b18fa');
    ctx.fillStyle = glaze;
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < 34; i++) {
      const x = ((i * 83 + 32) % 257) / 257 * width;
      const y = ((i * 77 + 13) % 241) / 241 * height;
      ctx.globalAlpha = 0.09 + (0.5 + Math.sin(time * 1.6 + i) * 0.5) * 0.24;
      circle(x, y, i % 5 === 0 ? 1.35 : 0.65, PALETTE.railCore);
    }
    ctx.globalAlpha = 1;
  }

  function orb(x, y, radius, hero = false) {
    ctx.save();
    ctx.shadowColor = hero ? '#4ddaff' : '#62eeff';
    ctx.shadowBlur = radius * 0.55;
    const shell = ctx.createRadialGradient(x - radius * 0.42, y - radius * 0.51, 0, x + radius * 0.1, y + radius * 0.1, radius * 1.12);
    shell.addColorStop(0, '#ffffff');
    shell.addColorStop(0.22, '#d0ffff');
    shell.addColorStop(0.48, '#56e0ff');
    shell.addColorStop(0.78, '#2666ae');
    shell.addColorStop(0.94, '#0b2557');
    shell.addColorStop(1, '#71c9f1');
    circle(x, y, radius, shell);
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.93, 3.5, 5.45);
    ctx.lineWidth = Math.max(1.2, radius * 0.044);
    ctx.strokeStyle = '#e1ffffcf';
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(x - radius * 0.29, y - radius * 0.43, radius * 0.24, radius * 0.095, -0.55, 0, TAU);
    ctx.fillStyle = '#f5ffffd8';
    ctx.fill();
    if (hero) {
      const metal = ctx.createLinearGradient(x, y - radius * 0.4, x, y + radius * 0.55);
      metal.addColorStop(0, '#fff5bf');
      metal.addColorStop(0.47, '#ffcd75');
      metal.addColorStop(1, '#dc8748');
      ctx.font = `900 ${radius * 1.2}px system-ui`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = '#092641';
      ctx.shadowBlur = radius * 0.08;
      ctx.shadowOffsetY = radius * 0.06;
      ctx.fillStyle = metal;
      ctx.fillText('$', x + radius * 0.03, y + radius * 0.09);
    }
    ctx.restore();
  }

  function luminousRail(a, b, alpha, flash = 0, preview = false, caps = true) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.shadowColor = PALETTE.rail;
    ctx.shadowBlur = 12 + flash * 30;
    if (preview) ctx.setLineDash([8, 6]);
    stroke(a.x, a.y, b.x, b.y, preview ? 3 : 7, preview ? '#8afaff' : '#3bd7fa');
    ctx.shadowBlur = 0;
    stroke(a.x, a.y, b.x, b.y, preview ? 1 : 2, PALETTE.railCore);
    if (caps && !preview) {
      circle(a.x, a.y, 3.2, '#d2ffff');
      circle(b.x, b.y, 3.2, '#d2ffff');
    }
    ctx.restore();
  }

  function titleScene(width, hero, time, accent) {
    const r = Math.min(width * 0.182, hero.height * 0.30, 80);
    if (r < 9) return;
    const x = width / 2;
    const y = hero.y + hero.height * 0.57;
    const lift = Math.sin(time * 2.4) * r * 0.08;
    const aura = ctx.createRadialGradient(x, y, r * 0.25, x, y, r * 2.35);
    aura.addColorStop(0, '#59d7ff66');
    aura.addColorStop(0.48, '#2876b437');
    aura.addColorStop(1, '#0f223400');
    circle(x, y, r * 2.35, aura);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.23);
    for (const [rx, ry, color] of [[1.96, 0.84, '#76cfff3d'], [1.47, 1.35, '#90baff26'], [2.12, 0.9, '#3f9fa824']]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, r * rx, r * ry, 0, 0, TAU);
      ctx.lineWidth = 1;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    const orbit = time * 0.95 + 0.7;
    circle(Math.cos(orbit) * r * 1.96, Math.sin(orbit) * r * 0.84, 2.8, PALETTE.gold);
    circle(Math.cos(orbit + 3) * r * 2.12, Math.sin(orbit + 3) * r * 0.90, 2, accent);
    ctx.restore();
    luminousRail({ x: x - r * 1.58, y: y + r * 0.87 }, { x: x + r * 1.58, y: y + r * 0.58 }, 0.82);
    orb(x, y - r * 0.16 + lift, r, true);
    for (const [dx, dy, size] of [[-1.53, -0.77, 5], [1.38, -0.92, 4], [0.98, 1.25, 3]]) {
      stroke(x + dx * r - size, y + dy * r, x + dx * r + size, y + dy * r, 1, accent);
      stroke(x + dx * r, y + dy * r - size, x + dx * r, y + dy * r + size, 1, accent);
    }
  }

  function arena(accent, time) {
    const { width, drain } = FIELD;
    const shade = ctx.createLinearGradient(0, 0, 0, drain);
    shade.addColorStop(0, '#70dbff10');
    shade.addColorStop(0.82, '#111c3225');
    shade.addColorStop(1, '#e964a929');
    ctx.fillStyle = shade;
    ctx.fillRect(12, 5, width - 24, drain - 5);
    for (let y = 24; y < drain; y += 27) {
      for (let x = 20; x < width - 16; x += 20) circle(x, y, 0.7, '#8fcffd35');
    }
    stroke(12, 6, 12, drain, 1, '#a3d8ff55');
    stroke(width - 12, 6, width - 12, drain, 1, '#a3d8ff55');
    for (const x of [12, width - 12]) {
      stroke(x, 12, x, 30, 2, accent);
      stroke(x, drain - 45, x, drain, 2, '#fd93b27b');
    }
    const strip = ctx.createLinearGradient(0, 0, width, 0);
    strip.addColorStop(0, '#f474ad22');
    strip.addColorStop(0.5, '#ff77a8aa');
    strip.addColorStop(1, '#f474ad22');
    ctx.fillStyle = strip;
    ctx.fillRect(12, drain, width - 24, 2);
    for (let x = 19; x < width - 19; x += 13) stroke(x, drain + 6, x - 4, drain + 11, 1, '#ed8ca569');
    ctx.font = '700 8px system-ui';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffbcd0aa';
    ctx.globalAlpha = 0.83 + Math.sin(time * 3) * 0.17;
    ctx.fillText('D R A I N', width / 2, drain + 25);
    ctx.globalAlpha = 1;
  }

  function bumper(x, y, radius, accent) {
    const face = ctx.createRadialGradient(x - 5, y - 7, 1, x, y, radius);
    face.addColorStop(0, '#50618a');
    face.addColorStop(0.75, '#202843');
    face.addColorStop(0.84, accent);
    face.addColorStop(0.93, '#162337');
    face.addColorStop(1, '#96afd0');
    circle(x, y + 3, radius + 1, '#020917b8');
    circle(x, y, radius, face);
    circle(x, y, radius * 0.24, accent);
  }

  function addEvent(event) {
    const { type, x, y, amount, combo } = event;
    if (type === 'start') {
      particles.length = labels.length = pulses.length = trail.length = 0;
      shake = 0;
    }
    if (!['cash', 'drop', 'draw', 'bumper'].includes(type)) return;
    const color = { cash: PALETTE.mint, draw: PALETTE.rail, drop: PALETTE.rose, bumper: PALETTE.violet }[type];
    const count = reducedMotion ? 0 : type === 'cash' ? 19 : 6;
    for (let i = 0; i < count; i++) {
      const angle = i * 2.4 + Math.random() * 0.5;
      const speed = 25 + Math.random() * 135;
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: 0.26 + Math.random() * 0.4, color, size: 1 + Math.random() * 2.8 });
    }
    if (!reducedMotion) pulses.push({ x, y, color, life: 0.32 });
    if (type === 'cash') {
      labels.push({ x, y: y - 17, amount, combo, life: 0.85 });
      if (!reducedMotion) shake = combo > 4 ? 3.2 : 1.6;
    }
    if (type === 'drop') {
      trail.length = 0;
      if (!reducedMotion) shake = 3;
    }
  }

  function effects(dt) {
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.life -= dt;
      if (p.life <= 0) { pulses.splice(i, 1); continue; }
      ctx.globalAlpha = p.life * 1.9;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7 + (0.32 - p.life) * 108, 0, TAU);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 195 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 2);
      circle(p.x, p.y, p.size, p.color);
    }
    ctx.textAlign = 'center';
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) { labels.splice(i, 1); continue; }
      const x = Math.max(45, Math.min(FIELD.width - 45, label.x));
      const y = Math.max(29, label.y - (reducedMotion ? 0 : (0.85 - label.life) * 58));
      ctx.globalAlpha = Math.min(1, label.life * 4);
      ctx.font = '900 23px system-ui';
      ctx.fillStyle = PALETTE.mint;
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#08203b';
      ctx.strokeText(`+$${label.amount}`, x, y);
      ctx.fillText(`+$${label.amount}`, x, y);
      if (label.combo >= 2) {
        ctx.font = '800 10px system-ui';
        ctx.fillStyle = PALETTE.gold;
        ctx.strokeText(`CHAIN ×${label.combo}`, x, y + 14);
        ctx.fillText(`CHAIN ×${label.combo}`, x, y + 14);
      }
    }
    ctx.globalAlpha = 1;
  }

  function render(state, viewport, preview, time, dt, events) {
    const { width, height, hero, field } = viewport;
    if (!width || !height) return;
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    const motionTime = reducedMotion ? 0 : time;
    const accent = LEVELS[state.level].accent;
    backdrop(width, height, motionTime);
    if (state.phase === 'title') {
      titleScene(width, hero, motionTime, accent);
      return;
    }
    for (const event of events) addEvent(event);
    const advancing = state.phase !== 'paused';
    const frameDt = advancing ? dt : 0;
    shake *= Math.max(0, 1 - frameDt * 15);
    ctx.save();
    const nudge = Math.sin(time * 90) * shake;
    ctx.translate(field.x + nudge, field.y + nudge * 0.5);
    ctx.scale(field.scale, field.scale);
    arena(accent, motionTime);
    for (const [x, y, size] of LEVELS[state.level].bumpers) bumper(x, y, size, accent);
    for (const { a, b, life, hits, flash } of state.rails) {
      luminousRail(a, b, Math.min(1, life * 1.6) * (0.61 + hits * 0.13), flash);
    }
    if (preview) luminousRail(preview.a, preview.b, 0.76, 0, true);
    if (state.ball) {
      const { x, y } = state.ball;
      if (!reducedMotion && state.phase === 'playing' && time - lastTrail > 0.024) {
        trail.push({ x, y });
        if (trail.length > 9) trail.shift();
        lastTrail = time;
      }
      for (let i = 0; i < trail.length; i++) {
        ctx.globalAlpha = (i + 1) / trail.length * 0.35;
        circle(trail[i].x, trail[i].y, 2 + i * 0.72, PALETTE.rail);
      }
      ctx.globalAlpha = 1;
      orb(x, y, PHYSICS.radius);
    }
    effects(frameDt);
    ctx.restore();
  }

  return { resize, render };
}
