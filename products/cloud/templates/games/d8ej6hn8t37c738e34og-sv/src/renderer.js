const TAU = Math.PI * 2;

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function glow(ctx, x, y, radius, color, opacity = 1) {
  ctx.save();
  ctx.globalAlpha *= opacity;
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, '#0000');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  ctx.restore();
}

function makeBloom(seed, count) {
  const random = seeded(seed);
  return Array.from({ length: count }, (_, index) => ({
    angle: index / count * TAU + random() * 0.15,
    length: 0.25 + random() * 0.75,
    tail: 0.03 + random() * 0.23,
    width: 0.52 + random() * 1.15,
    light: 0.25 + random() * 0.75,
    hue: random(),
  }));
}

function drawBloom(ctx, bloom, x, y, radius, color, accent, t, opacity) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const pulse = 0.94 + 0.06 * Math.sin(t * 1.3);
  glow(ctx, x, y, radius * 0.82, color, opacity * 0.23);
  glow(ctx, x, y, radius * 0.23, accent, opacity * 0.55);
  for (const ray of bloom) {
    const angle = ray.angle;
    const r = ray.length * radius * pulse;
    const inner = r * (1 - ray.tail * 1.9);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const tipX = x + cos * r;
    const tipY = y + sin * r + r * r / radius * 0.10;
    const rootX = x + cos * inner;
    const rootY = y + sin * inner + inner * inner / radius * 0.10;
    const hue = ray.hue > 0.64 ? accent : color;
    ctx.globalAlpha = opacity * ray.light * (0.78 + 0.22 * Math.sin(t * 2.1 + angle * 33) ** 2);
    const streak = ctx.createLinearGradient(rootX, rootY, tipX, tipY);
    streak.addColorStop(0, '#0000');
    streak.addColorStop(0.78, hue);
    streak.addColorStop(1, '#fff5ec');
    ctx.strokeStyle = streak;
    ctx.lineWidth = ray.width;
    ctx.beginPath();
    ctx.moveTo(rootX, rootY);
    ctx.quadraticCurveTo((rootX + tipX) / 2, (rootY + tipY) / 2 - r * 0.024, tipX, tipY);
    ctx.stroke();
    ctx.fillStyle = '#fff7ef';
    ctx.fillRect(tipX, tipY, ray.width + 0.3, ray.width + 0.3);
  }
  ctx.restore();
}

function drawHorizon(ctx, width, height, time) {
  const horizon = height * 0.89;
  const ridge = seeded(149);
  for (let layer = 0; layer < 3; layer++) {
    const baseline = horizon + layer * height * 0.027;
    ctx.fillStyle = ['#15132b', '#0d1226', '#080c1b'][layer];
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let i = 0; i <= 75; i++) {
      const x = i / 75;
      const silhouette = Math.sin(x * 10 + layer * 2) ** 2 * 0.52 + Math.sin(x * 27 + layer) ** 2 * 0.25 + ridge() * 0.22;
      const center = 0.31 + Math.abs(x - 0.5) * 1.38;
      ctx.lineTo(x * width, baseline - silhouette * center * height * 0.088);
    }
    ctx.lineTo(width, height);
    ctx.fill();
  }
  const water = seeded(43);
  for (let i = 0; i < 39; i++) {
    const spread = water();
    const y = height * (0.93 + spread * 0.07);
    const x = width / 2 + (water() - 0.5) * Math.min(width * 0.85, 520) * (0.4 + spread);
    const length = 5 + water() * 34;
    ctx.fillStyle = i % 3 ? '#615aac' : '#8edcdc';
    ctx.globalAlpha = (0.08 + 0.10 * Math.sin(time * 1.4 + i) ** 2) * (1 - spread);
    ctx.fillRect(x, y, length, 1);
  }
  ctx.globalAlpha = 1;
}

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  const bg = backdrop.getContext('2d');
  const image = new Image();
  const random = seeded(2077);
  const stars = Array.from({ length: 235 }, () => ({
    x: random(), y: random() * 0.91, r: 0.35 + random() ** 3 * 1.55, pace: 0.5 + random() * 2, phase: random() * TAU,
  }));
  const show = [makeBloom(87, 133), makeBloom(42, 100), makeBloom(21, 90)];
  let width = 1;
  let height = 1;
  let ratio = 1;

  function paintBackdrop() {
    bg.setTransform(ratio, 0, 0, ratio, 0, 0);
    const sky = bg.createLinearGradient(0, 0, width * 0.18, height);
    sky.addColorStop(0, '#080b1c');
    sky.addColorStop(0.53, '#141330');
    sky.addColorStop(0.82, '#232443');
    sky.addColorStop(1, '#11182c');
    bg.fillStyle = sky;
    bg.fillRect(0, 0, width, height);
    if (image.naturalWidth) {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      bg.globalAlpha = 0.42;
      bg.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
      bg.globalAlpha = 1;
    }
    bg.globalCompositeOperation = 'screen';
    glow(bg, width * 0.40, height * 0.34, Math.max(240, width * 0.48), '#271448', 0.83);
    glow(bg, width * 0.72, height * 0.63, Math.max(220, width * 0.38), '#143851', 0.66);
    bg.globalCompositeOperation = 'source-over';
    const vignette = bg.createRadialGradient(width / 2, height * 0.47, Math.min(width, height) * 0.22, width / 2, height * 0.47, Math.max(width * 0.66, height * 0.6));
    vignette.addColorStop(0, '#03061700');
    vignette.addColorStop(1, '#030617ba');
    bg.fillStyle = vignette;
    bg.fillRect(0, 0, width, height);
  }

  image.onload = paintBackdrop;
  image.src = './assets/bg.jpg';

  function resize(w, h, density) {
    width = w;
    height = h;
    ratio = Math.min(2, density);
    canvas.width = backdrop.width = Math.max(1, Math.round(w * ratio));
    canvas.height = backdrop.height = Math.max(1, Math.round(h * ratio));
    paintBackdrop();
  }

  function drawAmbient(time, title) {
    for (const [index, star] of stars.entries()) {
      const x = star.x * width;
      const y = star.y * height;
      const twinkle = 0.25 + 0.63 * Math.sin(star.phase + time * star.pace) ** 2;
      ctx.globalAlpha = twinkle;
      ctx.fillStyle = index % 3 ? '#cedaff' : '#ffd7e8';
      ctx.fillRect(x, y, star.r, star.r);
      if (star.r > 1.6) {
        ctx.fillRect(x - 2.2, y + 0.55, 6, 0.72);
        ctx.fillRect(x + 0.55, y - 2.2, 0.72, 6);
      }
    }
    ctx.globalAlpha = 1;
    const sweep = (time + 1.5) % 12;
    if (sweep < 1.65 && !reducedMotion) {
      const x = width * 0.82 - sweep * Math.min(width * 0.30, 230);
      const y = height * 0.16 + sweep * 48;
      const tail = ctx.createLinearGradient(x, y, x + 74, y - 29);
      tail.addColorStop(0, '#f7edffe0');
      tail.addColorStop(1, '#a2dfff00');
      ctx.strokeStyle = tail;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 74, y - 29);
      ctx.stroke();
    }
    if (title) {
      const radius = Math.min(190, width * 0.335, height * 0.223);
      const spread = Math.min(235, width * 0.31);
      const x = width / 2;
      const y = height < 500 ? height * 0.25 : height * 0.31;
      drawBloom(ctx, show[1], x - spread * 0.88, y + radius * 0.45, radius * 0.69, '#ffab8d', '#ffd6a7', time + 1.4, 0.83);
      drawBloom(ctx, show[2], x + spread * 0.96, y + radius * 0.58, radius * 0.70, '#6fdcef', '#a4ffec', time + 2.1, 0.89);
      drawBloom(ctx, show[0], x + spread * 0.13, y - radius * 0.21, radius, '#ba92ff', '#ffc9ed', time, 0.94);
    }
    drawHorizon(ctx, width, height, time);
  }

  function drawLetters(game) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const letter of game.letters) {
      if (letter.popped) continue;
      const { x, y, color, hit } = letter;
      const shimmer = 0.75 + 0.25 * Math.sin(game.time * 2.2 + letter.id) ** 2;
      glow(ctx, x, y, hit * 0.80, color, shimmer * 0.32);
      const glass = ctx.createRadialGradient(x - hit * 0.13, y - hit * 0.20, 0, x, y, hit * 0.45);
      glass.addColorStop(0, '#faf4ff62');
      glass.addColorStop(0.32, '#252544eb');
      glass.addColorStop(1, '#0d1229ed');
      ctx.fillStyle = glass;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, hit * 0.42, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = shimmer * 0.52;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#ffffff9c';
      ctx.beginPath();
      ctx.arc(x, y, hit * 0.36, 3.62, 4.66);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.font = `750 ${Math.min(25, hit * 0.56)}px system-ui, sans-serif`;
      ctx.fillText(letter.glyph, x, y + 0.5, hit * 0.69);
    }
  }

  function drawBursts(game) {
    ctx.globalCompositeOperation = 'lighter';
    for (const ring of game.rings) {
      const age = ring.age / 0.7;
      glow(ctx, ring.x, ring.y, (26 + 90 * age) * ring.size, ring.color, (1 - age) ** 3 * 0.8);
      ctx.globalAlpha = (1 - age) ** 2 * 0.56;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, (7 + age * 100) * ring.size, 0, TAU);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.lineCap = 'round';
    for (const p of game.particles) {
      const twinkle = 0.65 + 0.35 * Math.sin(p.seed + p.life * 36) ** 2;
      ctx.globalAlpha = (p.life / p.duration) ** 0.72 * twinkle;
      ctx.lineWidth = p.width;
      ctx.strokeStyle = p.color;
      ctx.beginPath();
      ctx.moveTo(p.px - p.vx * 0.028, p.py - p.vy * 0.028);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.fillStyle = '#fff6eb';
      ctx.fillRect(p.x, p.y, p.width * 0.6 + 0.3, p.width * 0.6 + 0.3);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 13px system-ui, sans-serif';
    for (const popup of game.popups) {
      ctx.globalAlpha = Math.min(1, (0.95 - popup.age) * 3.8);
      ctx.fillStyle = popup.color;
      ctx.strokeStyle = '#151128';
      ctx.lineWidth = 3;
      const y = popup.y - 20 - (reducedMotion ? 0 : popup.age * 34);
      ctx.strokeText(popup.text, popup.x, y);
      ctx.fillText(popup.text, popup.x, y);
    }
    ctx.globalAlpha = 1;
  }

  function render(game, time) {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.drawImage(backdrop, 0, 0, width, height);
    drawAmbient(reducedMotion ? 0 : time, game.phase === 'title');
    ctx.save();
    const offsetX = Math.sin(time * 93) * game.shake;
    const offsetY = Math.cos(time * 79) * game.shake * 0.53;
    ctx.translate(offsetX, offsetY);
    drawLetters(game);
    drawBursts(game);
    ctx.restore();
    return { offsetX, offsetY };
  }

  return { resize, render };
}
