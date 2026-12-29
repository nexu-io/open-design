import { COLORS as C, FIELD as F, PHYSICS as P, VIEW, center } from './config.js';

const W = VIEW.width;
const H = VIEW.height;
const width = F.right - F.left;
const height = F.bottom - F.top;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const portrait = matchMedia('(orientation: portrait)');

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backdrop = document.createElement('canvas');
  const table = document.createElement('canvas');
  backdrop.width = table.width = W;
  backdrop.height = table.height = H;
  const bg = new Image();
  let backdropDirty = true;
  let tableTint;
  bg.onload = () => { backdropDirty = true; };
  bg.src = './assets/bg.jpg';

  const particles = [];
  const labels = [];
  const trail = [];
  let shake = 0;
  let flash = 0;
  let flashColor = C.lime;
  let compact = false;
  let lastTrail = { x: 0, y: 0 };

  function drawBackdrop() {
    const layer = backdrop.getContext('2d');
    const base = layer.createLinearGradient(0, 0, W, H);
    base.addColorStop(0, '#101b1e');
    base.addColorStop(.57, '#243b37');
    base.addColorStop(1, '#142b2e');
    layer.fillStyle = base;
    layer.fillRect(0, 0, W, H);
    if (bg.naturalWidth) {
      const scale = Math.max(W / bg.naturalWidth, H / bg.naturalHeight);
      const w = bg.naturalWidth * scale;
      const h = bg.naturalHeight * scale;
      layer.save();
      layer.globalAlpha = .26;
      layer.drawImage(bg, (W - w) / 2, (H - h) / 2, w, h);
      layer.restore();
    }
    const spot = layer.createRadialGradient(885, 300, 80, 790, 330, 850);
    spot.addColorStop(0, '#477d653d');
    spot.addColorStop(.55, '#112a2a6b');
    spot.addColorStop(1, '#050a0eea');
    layer.fillStyle = spot;
    layer.fillRect(0, 0, W, H);
    layer.strokeStyle = '#d2ffe41a';
    layer.lineWidth = 1;
    for (let x = -H; x < W; x += 64) {
      layer.beginPath();
      layer.moveTo(x, H);
      layer.lineTo(x + H, 0);
      layer.stroke();
    }
    backdropDirty = false;
  }

  function rounded(layer, x, y, w, h, radius, fill) {
    layer.fillStyle = fill;
    layer.beginPath();
    layer.roundRect(x, y, w, h, radius);
    layer.fill();
  }

  function drawTable(tint) {
    const layer = table.getContext('2d');
    const { left, right, top, bottom } = F;
    layer.clearRect(0, 0, W, H);
    layer.save();
    layer.shadowColor = '#000b';
    layer.shadowBlur = 40;
    layer.shadowOffsetY = 27;
    rounded(layer, left - 25, top - 26, width + 50, height + 66, 27, '#0a1518');
    layer.restore();

    const rim = layer.createLinearGradient(0, top - 25, 0, bottom + 36);
    rim.addColorStop(0, '#81918c');
    rim.addColorStop(.028, '#344e4b');
    rim.addColorStop(.5, '#233637');
    rim.addColorStop(.94, '#162425');
    rim.addColorStop(1, '#3b514e');
    rounded(layer, left - 23, top - 23, width + 46, height + 57, 23, rim);
    rounded(layer, left - 17, top - 16, width + 34, height + 38, 18, '#101e20');
    rounded(layer, left - 4, top - 4, width + 8, height + 8, 8, '#5f8580');

    [[left - 12, C.lime], [right + 7, C.cyan]].forEach(([x, color]) => {
      layer.save();
      layer.shadowColor = color;
      layer.shadowBlur = 14;
      rounded(layer, x, top + 25, 5, height - 50, 3, color);
      layer.restore();
    });

    const felt = layer.createLinearGradient(left, top, right, bottom);
    felt.addColorStop(0, tint);
    felt.addColorStop(.44, '#203e40');
    felt.addColorStop(1, '#173035');
    rounded(layer, left, top, width, height, 4, felt);
    const light = layer.createRadialGradient(center.x, top - 100, 20, center.x, top + 100, 655);
    light.addColorStop(0, '#bbf8ae35');
    light.addColorStop(1, '#0b171b72');
    rounded(layer, left, top, width, height, 4, light);

    layer.save();
    layer.beginPath();
    layer.rect(left, top, width, height);
    layer.clip();
    layer.lineWidth = 1;
    layer.strokeStyle = '#cafbe711';
    for (let x = left - height; x < right; x += 13) {
      layer.beginPath();
      layer.moveTo(x, bottom);
      layer.lineTo(x + height, top);
      layer.stroke();
    }
    layer.fillStyle = '#061c233a';
    layer.fillRect(left, top, 64, height);
    layer.fillRect(right - 64, top, 64, height);
    layer.restore();

    layer.strokeStyle = '#d4f5d785';
    layer.lineWidth = 2;
    layer.strokeRect(left + 3, top + 3, width - 6, height - 6);
    layer.strokeStyle = '#d8f2d346';
    layer.beginPath();
    layer.moveTo(left, center.y);
    layer.lineTo(right, center.y);
    layer.stroke();
    layer.beginPath();
    layer.arc(center.x, center.y, 67, 0, Math.PI * 2);
    layer.stroke();
    layer.fillStyle = '#0b181c75';
    layer.fillRect(center.x - 8, top, 16, height);
    layer.beginPath();
    layer.setLineDash([7, 7]);
    layer.lineWidth = 3;
    layer.strokeStyle = '#e5f4d589';
    layer.moveTo(center.x, top + 2);
    layer.lineTo(center.x, bottom - 2);
    layer.stroke();
    layer.setLineDash([]);
    for (const y of [top - 9, bottom + 8]) {
      rounded(layer, center.x - 9, y, 18, 13, 4, '#0e1c20');
      rounded(layer, center.x - 5, y + 2, 10, 4, 2, '#a3c0b8');
    }

    for (const x of [left - 12, right + 12]) {
      for (const y of [top - 12, bottom + 12]) {
        layer.beginPath();
        layer.arc(x, y, 3, 0, Math.PI * 2);
        layer.fillStyle = '#99b0a2';
        layer.fill();
        layer.fillStyle = '#253b3a';
        layer.fillRect(x - 2, y - .5, 4, 1);
      }
    }
    tableTint = tint;
  }

  function paddle({ x, y }, reach, index) {
    const color = index === 0 ? C.lime : C.cyan;
    const w = P.paddleWidth;
    const gloss = ctx.createLinearGradient(x - w / 2, y - reach / 2, x + w / 2, y);
    gloss.addColorStop(0, '#f6ffe5');
    gloss.addColorStop(.23, color);
    gloss.addColorStop(1, index === 0 ? '#81b154' : '#3594ad');
    ctx.save();
    ctx.shadowColor = '#000a';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetX = 3;
    ctx.shadowOffsetY = 8;
    rounded(ctx, x - w / 2, y - reach / 2, w, reach, 9, '#0a171a');
    ctx.restore();
    rounded(ctx, x - w / 2, y - reach / 2, w, reach - 4, 8, gloss);
    rounded(ctx, x - w / 2 + 4, y - reach / 2 + 8, 2, reach - 22, 1, '#ffffffe0');
    for (const offset of [-9, 0, 9]) rounded(ctx, x - 3, y + offset, 9, 2, 1, '#153a395c');
  }

  function ballAt(x, y) {
    ctx.beginPath();
    ctx.ellipse(x + 9, y + 10, 13, 8, .3, 0, Math.PI * 2);
    ctx.fillStyle = '#06141899';
    ctx.fill();
    const gloss = ctx.createRadialGradient(x - 4, y - 5, 1, x, y, P.ballRadius + 1);
    gloss.addColorStop(0, '#ffffff');
    gloss.addColorStop(.52, '#fff1bb');
    gloss.addColorStop(1, '#c79453');
    ctx.save();
    ctx.shadowColor = '#ffe291a0';
    ctx.shadowBlur = 13;
    ctx.beginPath();
    ctx.arc(x, y, P.ballRadius, 0, Math.PI * 2);
    ctx.fillStyle = gloss;
    ctx.fill();
    ctx.restore();
  }

  function event(type, data) {
    const color = data.index === 1 ? C.cyan : C.lime;
    if (type === 'serve' || type === 'point') trail.length = 0;
    if (type === 'hit' || type === 'point' || type === 'rail') {
      const count = type === 'point' ? 46 : type === 'hit' ? 16 : 8;
      for (let i = 0; i < (reducedMotion ? 0 : count); i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 35 + Math.random() * 285;
        particles.push({
          x: clampToCourt(data.x), y: data.y, vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed, size: 1.7 + Math.random() * 4,
          life: .25 + Math.random() * .35, color: i % 4 ? color : C.white,
        });
      }
    }
    if (type === 'hit' && data.rally > 0 && data.rally % 3 === 0) {
      labels.push({ text: `${data.rally} HIT RALLY`, x: clampToCourt(data.x, 100), y: data.y - 38, life: .8, color });
    }
    if (type === 'point') {
      const x = data.index === 0 ? center.x + 170 : center.x - 170;
      labels.push({ text: '+1 POINT', x, y: center.y - 55, life: .95, color });
      flash = .22;
      flashColor = color;
      shake = .24;
    }
  }

  function clampToCourt(x, inset = 0) {
    return Math.max(F.left + inset, Math.min(F.right - inset, x));
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const part = particles[i];
      part.life -= dt;
      if (part.life <= 0) { particles.splice(i, 1); continue; }
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.vy += 270 * dt;
      ctx.globalAlpha = Math.min(1, part.life * 4);
      rounded(ctx, part.x, part.y, part.size * 1.8, part.size, 1, part.color);
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) { labels.splice(i, 1); continue; }
      if (!reducedMotion) label.y -= 44 * dt;
      ctx.globalAlpha = Math.min(1, label.life * 5);
      ctx.textAlign = 'center';
      ctx.font = 'italic 900 28px system-ui';
      ctx.fillStyle = label.color;
      ctx.shadowColor = '#000';
      ctx.shadowBlur = 10;
      ctx.fillText(label.text, label.x, label.y);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
  }

  function courtLabel(text, x, y, color = C.muted, size = 15, align = 'left') {
    ctx.textAlign = align;
    ctx.font = `750 ${size}px system-ui`;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function render(match, time, dt) {
    const demo = match.phase === 'ready';
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    if (backdropDirty) drawBackdrop();
    ctx.drawImage(backdrop, 0, 0);
    ctx.save();

    if (demo && !portrait.matches) {
      ctx.translate(421, 116);
      ctx.scale(.6875, .6875);
    }
    shake = Math.max(0, shake - dt);
    if (!reducedMotion && shake) ctx.translate(Math.sin(time * 113) * shake * 25, Math.cos(time * 87) * shake * 17);
    if (tableTint !== match.stage.tint) drawTable(match.stage.tint);

    courtLabel('RALLY CLUB  /  MATCH COURT', F.left - 20, F.top - 43, C.white, compact ? 22 : 16);
    courtLabel(`TABLE ${String(match.levelIndex + 1).padStart(2, '0')}`, F.right + 20, F.top - 43, C.lime, compact ? 22 : 16, 'right');
    ctx.drawImage(table, 0, 0);

    if (demo) {
      const clock = reducedMotion ? 1 : time;
      const travel = 1 - Math.abs((clock * .43) % 2 - 1);
      const inset = P.paddleInset + P.paddleWidth / 2 + P.ballRadius;
      const x = F.left + inset + travel * (width - inset * 2);
      const y = center.y + Math.sin(clock * 2.45) * 128;
      const follow = (index, distance) => {
        const idle = center.y + Math.sin(clock * 1.7 + index * 2) * 104;
        const weight = Math.max(0, 1 - distance * 2);
        paddle({ x: match.paddles[index].x, y: idle + (y - idle) * weight }, match.reach, index);
      };
      follow(0, travel);
      follow(1, 1 - travel);
      renderBall({ x, y }, !reducedMotion);
    } else {
      match.paddles.forEach((item, i) => paddle(item, match.reach, i));
      if (match.countdown > 0) {
        const sweep = 1 - Math.min(1, match.countdown / (match.stage.delay ?? P.pointDelay));
        ctx.beginPath();
        ctx.arc(center.x, center.y, 22, -Math.PI / 2, sweep * Math.PI * 2 - Math.PI / 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = C.lime;
        ctx.stroke();
        if (match.points[0] + match.points[1] === 0) {
          courtLabel('GET READY', center.x, center.y + 52, C.white, compact ? 29 : 16, 'center');
        }
      }
      if (!match.result) renderBall(match.ball, match.phase === 'playing' && match.countdown === 0);
    }
    flash = Math.max(0, flash - dt);
    if (flash && !reducedMotion) {
      ctx.globalAlpha = flash * .72;
      rounded(ctx, F.left, F.top, width, height, 6, flashColor);
      ctx.globalAlpha = 1;
    }
    effects(dt);
    const rallyLabel = demo ? 'EXHIBITION' : match.rally > 0 ? `${match.rally} HIT${match.rally === 1 ? '' : 'S'}` : '';
    courtLabel(rallyLabel, center.x, F.bottom + 22, '#c5dbd1', 12, 'center');
    ctx.restore();
  }

  function renderBall(ball, moving) {
    if (moving && Math.hypot(ball.x - lastTrail.x, ball.y - lastTrail.y) > 6) {
      if (Math.hypot(ball.x - lastTrail.x, ball.y - lastTrail.y) > 160) trail.length = 0;
      trail.push({ x: ball.x, y: ball.y });
      if (trail.length > 7) trail.shift();
      lastTrail = { x: ball.x, y: ball.y };
    }
    if (moving) trail.forEach((point, i) => {
      ctx.globalAlpha = .05 + i * .032;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 4 + i * .66, 0, Math.PI * 2);
      ctx.fillStyle = '#f8e3a2';
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    ballAt(ball.x, ball.y);
  }

  function clear() {
    trail.length = particles.length = labels.length = 0;
    flash = shake = 0;
  }

  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    compact = canvas.clientHeight < 300;
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio));
  }

  return { render, event, resize, clear };
}
