import { PALETTE as p } from './config.js';

const TAU = Math.PI * 2;
const stars = Array.from({ length: 38 }, (_, i) => ({
  x: ((i * 133 + 19) % 391) / 391,
  y: ((i * 193 + 25) % 827) / 827,
  size: 0.7 + (i % 5) * 0.36,
}));

function gradient(ctx, x, y, endX, endY, stops) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([position, color]) => fill.addColorStop(position, color));
  return fill;
}

function sparkle(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const r = i % 2 ? radius * 0.29 : radius;
    const a = i * Math.PI / 4;
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
}

function sticker(ctx, x, y, scale, rotation) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(rotation);
  const bubble = new Path2D();
  bubble.roundRect(-63, -58, 126, 110, 33);
  const tail = new Path2D();
  tail.moveTo(-41, 35);
  tail.lineTo(-52, 64);
  tail.quadraticCurveTo(-53, 71, -43, 67);
  tail.lineTo(-10, 47);
  tail.closePath();

  ctx.save();
  ctx.translate(0, 8);
  ctx.shadowColor = '#0d051e';
  ctx.shadowBlur = 19;
  ctx.fillStyle = '#40257e';
  ctx.fill(tail);
  ctx.fill(bubble);
  ctx.restore();

  ctx.strokeStyle = '#2d185f';
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  ctx.stroke(tail);
  ctx.stroke(bubble);
  ctx.fillStyle = gradient(ctx, -37, -58, 53, 70, [[0, '#fffefe'], [.31, '#e6d5ff'], [.74, '#ba91ff'], [1, '#8d66ed']]);
  ctx.fill(tail);
  ctx.fill(bubble);
  ctx.save();
  ctx.clip(bubble);
  ctx.fillStyle = '#ffffff53';
  ctx.beginPath();
  ctx.ellipse(-36, -43, 50, 16, -.14, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#7851f130';
  ctx.beginPath();
  ctx.ellipse(57, 34, 56, 31, -.3, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.moveTo(-21, -16);
  ctx.bezierCurveTo(-19, -44, 22, -43, 23, -19);
  ctx.bezierCurveTo(24, -4, 2, -3, 0, 11);
  ctx.lineWidth = 17;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#ffffff99';
  ctx.save();
  ctx.translate(0, 3);
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = gradient(ctx, 0, -36, 0, 29, [[0, '#6233ba'], [1, '#321860']]);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-1, 31, 8.5, 0, TAU);
  ctx.fillStyle = '#43207c';
  ctx.fill();
  ctx.restore();
}

function miniTile(ctx, x, y, rotation, size, color, type) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  const tile = new Path2D();
  tile.roundRect(-size / 2, -size / 2, size, size, 10);
  ctx.shadowColor = '#150a34';
  ctx.shadowOffsetY = 5;
  ctx.shadowBlur = 8;
  ctx.fillStyle = gradient(ctx, 0, -size / 2, 0, size / 2, [[0, '#ffffff'], [.25, color], [1, color + 'b5']]);
  ctx.fill(tile);
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = '#fff6';
  ctx.stroke(tile);
  if (type === 'spark') sparkle(ctx, 0, 0, size * .27, '#4e2c7c');
  else {
    ctx.beginPath();
    ctx.moveTo(-size * .19, 0);
    ctx.lineTo(-size * .045, size * .13);
    ctx.lineTo(size * .2, -size * .14);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#274b58';
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.restore();
}

export function createRenderer(canvas, effects, cabinet, heroArt, motionLayer) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const fx = effects.getContext('2d');
  const backdrop = document.createElement('canvas');
  const base = backdrop.getContext('2d', { alpha: false });
  const bg = new Image();
  bg.src = './assets/bg.jpg';
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [];
  let popup = null;
  let shake = 0;
  let width = 0;
  let height = 0;
  let scale = 1;
  let art = { x: 0, y: 0, size: 1 };
  let needsBackdrop = true;
  bg.addEventListener('load', () => { needsBackdrop = true; });

  function resize() {
    const box = cabinet.getBoundingClientRect();
    const resolution = Math.min(devicePixelRatio || 1, 2);
    width = box.width;
    height = box.height;
    scale = resolution;
    for (const layer of [canvas, effects, backdrop]) {
      const w = Math.round(width * scale);
      const h = Math.round(height * scale);
      if (layer.width !== w || layer.height !== h) {
        layer.width = w;
        layer.height = h;
        needsBackdrop = true;
      }
    }
    const area = heroArt.getBoundingClientRect();
    if (area.height > 0) {
      art = { x: width / 2, y: area.top - box.top + area.height * .48, size: Math.min(width / 350, area.height / 170) };
    }
  }

  const observer = new ResizeObserver(resize);
  observer.observe(cabinet);
  observer.observe(heroArt);
  addEventListener('resize', resize);
  resize();

  function rebuildBackdrop() {
    base.setTransform(scale, 0, 0, scale, 0, 0);
    base.fillStyle = gradient(base, 0, 0, 0, height, [[0, p.ink], [.45, '#39246d'], [1, '#140d31']]);
    base.fillRect(0, 0, width, height);
    if (bg.complete && bg.naturalWidth) {
      const ratio = Math.max(width / bg.naturalWidth, height / bg.naturalHeight);
      const w = bg.naturalWidth * ratio;
      const h = bg.naturalHeight * ratio;
      base.globalAlpha = .29;
      base.drawImage(bg, (width - w) / 2, (height - h) / 2, w, h);
      base.globalAlpha = 1;
      base.fillStyle = gradient(base, 0, 0, 0, height, [[0, '#1b0c36c9'], [.45, '#382075cb'], [1, '#160c33d9']]);
      base.fillRect(0, 0, width, height);
    }
    base.fillStyle = '#dec0ff17';
    for (let y = 14; y < height; y += 13) {
      for (let x = 9; x < width; x += 13) base.fillRect(x, y, 1, 1);
    }
    needsBackdrop = false;
  }

  function background(t, title) {
    if (needsBackdrop) rebuildBackdrop();
    ctx.drawImage(backdrop, 0, 0, width, height);
    const horizon = title ? art.y : height * .38;
    const halo = ctx.createRadialGradient(width / 2, horizon, 0, width / 2, horizon, width * .72);
    halo.addColorStop(0, title ? '#985ffa86' : '#6d48d158');
    halo.addColorStop(1, '#7551f100');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);
    for (const [i, star] of stars.entries()) {
      ctx.globalAlpha = .16 + .22 * (1 + Math.sin(t * 1.8 + i)) / 2;
      sparkle(ctx, star.x * width, star.y * height, star.size, i % 3 ? p.lilac : p.lemon);
    }
    ctx.globalAlpha = 1;
  }

  function hero(t) {
    const { x, y, size } = art;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    for (let i = 0; i < 3; i += 1) {
      ctx.save();
      ctx.rotate(-.4 + i * .17);
      ctx.beginPath();
      ctx.ellipse(0, 4, 132 - i * 12, 61 + i * 15, 0, 0, TAU);
      ctx.strokeStyle = ['#cbb5ff58', '#ceb3ff32', '#e2d0ff27'][i];
      ctx.setLineDash(i === 1 ? [3, 6] : []);
      ctx.stroke();
      ctx.restore();
    }
    const bob = Math.sin(t * 2.4) * 5;
    sparkle(ctx, -112, -33, 11, p.lemon);
    sparkle(ctx, 108, 8, 8, p.white);
    sparkle(ctx, 65, -75, 7, p.lilac);
    sparkle(ctx, -23, 77, 5, p.mint);
    miniTile(ctx, -93, 42 - bob * .55, -.24, 37, p.mint, 'check');
    miniTile(ctx, 91, -46 + bob * .6, .24, 36, p.lemon, 'spark');
    sticker(ctx, 0, bob, 1.03, -.15 + Math.sin(t * 1.4) * .035);
    ctx.restore();
  }

  function burst(event, anchor) {
    if (!['correct', 'wrong', 'timeout', 'victory'].includes(event.type)) return;
    const good = event.type === 'correct' || event.type === 'victory';
    const x = width * .5;
    const y = anchor ? anchor.top - cabinet.getBoundingClientRect().top + 3 : height * .47;
    if (event.type === 'correct') {
      popup = { x, y, life: 1.04, text: '+' + event.points + (event.streak > 1 ? '  /  ' + event.streak + ' STREAK' : '') };
    }
    if (preference.matches) return;
    if (!good) shake = .24;
    const colors = good ? [p.lemon, p.mint, p.lilac, p.white] : [p.coral, p.lilac];
    const count = event.type === 'victory' ? 56 : good ? 34 : 15;
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * TAU + Math.random() * .3;
      const speed = 50 + Math.random() * (good ? 230 : 105);
      particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 38,
        life: .4 + Math.random() * .65, size: 2 + Math.random() * 4,
        color: colors[i % colors.length], spin: angle,
      });
    }
  }

  function clear() {
    particles.length = 0;
    popup = null;
    shake = 0;
    motionLayer.style.transform = '';
  }

  function paintEffects(dt) {
    fx.clearRect(0, 0, width, height);
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const star = particles[i];
      star.life -= dt;
      if (star.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      star.x += star.vx * dt;
      star.y += star.vy * dt;
      star.vy += 175 * dt;
      star.spin += dt * 5;
      fx.save();
      fx.translate(star.x, star.y);
      fx.rotate(star.spin);
      fx.globalAlpha = Math.min(1, star.life * 2.5);
      sparkle(fx, 0, 0, star.size, star.color);
      fx.restore();
    }
    if (popup) {
      popup.life -= dt;
      if (popup.life <= 0) popup = null;
      else {
        fx.save();
        fx.globalAlpha = Math.min(1, popup.life * 3.2);
        fx.font = '900 15px system-ui';
        fx.textAlign = 'center';
        fx.textBaseline = 'middle';
        const w = fx.measureText(popup.text).width + 24;
        const lift = preference.matches ? 6 : 8 + (1 - popup.life) * 48;
        fx.beginPath();
        fx.roundRect(popup.x - w / 2, popup.y - lift - 15, w, 30, 14);
        fx.fillStyle = p.lemon;
        fx.shadowColor = '#140729aa';
        fx.shadowBlur = 12;
        fx.fill();
        fx.shadowBlur = 0;
        fx.fillStyle = p.ink;
        fx.fillText(popup.text, popup.x, popup.y - lift);
        fx.restore();
      }
    }
  }

  return {
    resize, burst, clear,
    draw(dt, elapsed, phase) {
      if (!width || !height) return;
      const t = preference.matches ? 0 : elapsed;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      fx.setTransform(scale, 0, 0, scale, 0, 0);
      background(t, phase === 'title');
      if (phase === 'title') hero(t);
      paintEffects(phase === 'paused' ? 0 : dt);
      if (shake > 0 && phase !== 'paused') {
        shake = Math.max(0, shake - dt);
        const dx = Math.sin(shake * 146) * shake * 22;
        motionLayer.style.transform = shake ? 'translateX(' + dx + 'px)' : '';
      }
    },
  };
}
