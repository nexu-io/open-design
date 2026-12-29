import { WIDTH, HEIGHT, PALETTE } from './config.js';

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d');
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  const fx = [];
  let shake = 0;

  function gradient(top, bottom, y, height) {
    const fill = ctx.createLinearGradient(0, y, 0, y + height);
    fill.addColorStop(0, top);
    fill.addColorStop(1, bottom);
    return fill;
  }

  function rect(x, y, w, h, radius, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function oval(x, y, rx, ry, fill) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function text(value, x, y, size, fill, weight = 700) {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.fillStyle = fill;
    ctx.textAlign = 'center';
    ctx.fillText(value, x, y);
  }

  function mark(x, y, color, radius, fill) {
    ctx.beginPath();
    switch (color) {
      case 0: ctx.arc(x, y, radius * .79, 0, Math.PI * 2); break;
      case 1: ctx.roundRect(x - radius * .73, y - radius * .73, radius * 1.46, radius * 1.46, radius * .22); break;
      case 2:
        ctx.moveTo(x, y - radius);
        ctx.lineTo(x + radius, y + radius * .72);
        ctx.lineTo(x - radius, y + radius * .72);
        break;
      case 3:
        ctx.moveTo(x, y - radius);
        ctx.lineTo(x + radius * .84, y);
        ctx.lineTo(x, y + radius);
        ctx.lineTo(x - radius * .84, y);
        break;
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function piece(x, y, radius, color, kind, active = true) {
    const p = PALETTE[color];
    ctx.save();
    ctx.globalAlpha = active ? 1 : .48;
    oval(x, y + radius * .75, radius * 1.12, radius * .35, '#190f24a0');
    if (kind === 'stack') {
      oval(x, y + 4, radius, radius * .4, p.ink);
      oval(x, y + 1, radius, radius * .42, gradient(p.shade, p.ink, y - 7, 14));
      oval(x, y - 3, radius, radius * .39, gradient(p.light, p.fill, y - 12, 19));
      oval(x, y - 3, radius * .76, radius * .29, p.fill);
      mark(x, y - 3, color, 5, p.ink);
    } else if (kind === 'pop') {
      oval(x, y + 2, radius + 2, radius + 2, p.ink);
      oval(x, y, radius, radius, gradient(p.light, p.shade, y - radius, radius * 2));
      const bloom = ctx.createRadialGradient(x - radius * .32, y - radius * .43, 0, x, y, radius);
      bloom.addColorStop(0, p.light);
      bloom.addColorStop(.63, p.fill);
      bloom.addColorStop(1, p.shade);
      oval(x, y - 1, radius * .82, radius * .82, bloom);
      oval(x - radius * .29, y - radius * .42, radius * .28, radius * .11, '#fffff6b0');
      mark(x, y + 3, color, radius * .27, p.ink + 'ab');
    } else {
      const d = radius * 2;
      rect(x - radius, y - radius + 4, d, d, radius * .51, p.ink);
      rect(x - radius, y - radius, d, d, radius * .51, gradient(p.light, p.shade, y - radius, d), p.light);
      rect(x - radius * .82, y - radius * .85, d * .82, d * .76, radius * .4, gradient(p.light, p.fill, y - radius, d));
      rect(x - radius * .54, y - radius * .71, radius * .75, radius * .17, 9, '#fffaf0a0');
      mark(x, y + 2, color, radius * .43, p.ink);
      mark(x, y + 1, color, radius * .32, p.light);
    }
    ctx.restore();
  }

  function recess(x, y, rx, ry) {
    oval(x, y + 2, rx + 1, ry + 1, '#b079944b');
    oval(x, y, rx, ry, '#24192dd9');
    oval(x, y - 1, rx - 3, ry - 3, '#1c14266c');
  }

  function background(title, time) {
    ctx.fillStyle = gradient('#634450', '#2a223b', 0, HEIGHT);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (backdrop.naturalWidth) {
      const scale = Math.max(WIDTH / backdrop.naturalWidth, HEIGHT / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * scale, h = backdrop.naturalHeight * scale;
      ctx.drawImage(backdrop, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(title ? '#291d30b8' : '#291c2cf5', title ? '#2d1f35ef' : '#2e2139f1', 0, HEIGHT);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const glow = ctx.createRadialGradient(180, title ? 165 : 367, 5, 180, title ? 165 : 367, 228);
    glow.addColorStop(0, title ? '#ffb97e49' : '#d3998a22');
    glow.addColorStop(1, '#ac728500');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (title) {
      for (let i = 0; i < 30; i++) {
        const x = (i * 83 + 17) % WIDTH;
        const y = (i * 31 + 25) % 252 + Math.sin(time * .8 + i) * 6;
        oval(x, y, i % 3 + .5, i % 3 + .5, i % 3 ? '#ffe0a845' : '#ffdd9b95');
      }
    }
  }

  function hero(time) {
    ctx.save();
    ctx.translate(180, 150 + Math.sin(time * 1.3) * 6);
    ctx.rotate(-.2);
    oval(2, 76, 112, 19, '#22152564');
    rect(-105, -64, 210, 139, 33, gradient('#b77982', '#59354e', -64, 139));
    rect(-105, -74, 210, 139, 33, gradient('#c79791', '#875b78', -74, 139), '#ffd6ab');
    rect(-95, -64, 190, 119, 24, gradient('#654354', '#3f2747', -64, 119), '#704854');
    for (let i = 0; i < 6; i++) {
      const x = (i % 3 - 1) * 55;
      const y = Math.floor(i / 3) * 53 - 30;
      const kind = ['pop', 'sort', 'pop', 'sort', 'stack', 'sort'][i];
      recess(x, y, 24, 22);
      if (i === 4) {
        for (let layer = 0; layer < 3; layer++) piece(x, y + 9 - layer * 7, 22 - layer * 4, 2, kind);
      } else {
        piece(x, y + Math.sin(time * 2 + i) * 2, i % 2 ? 19 : 20, [1, 0, 3, 2, 2, 1][i], kind);
      }
    }
    ctx.restore();
    piece(53, 205 + Math.sin(time * 1.8) * 4, 14, 0, 'pop');
    piece(303, 106 + Math.cos(time * 1.6) * 5, 15, 2, 'sort');
    mark(294, 206, 3, 7, '#ffe4a7');
    mark(69, 86, 3, 6, '#ffe4a7');
  }

  function drawBoard(game, time) {
    const { state } = game;
    const { items, targets, stage, drag } = state;
    const isPop = stage.mode === 'pop';
    const isStack = stage.mode === 'stack';
    const plateY = isPop ? 190 : 206;
    const plateH = isPop ? 363 : 354;
    rect(15, plateY + 7, 330, plateH, 26, '#201529b0');
    rect(15, plateY, 330, plateH, 26, gradient('#654456', '#382840', plateY, plateH), '#f4c29e65');
    rect(23, plateY + 8, 314, plateH - 16, 21, '#2d203550', '#f4c29e25');

    if (!isPop) {
      const dividerY = isStack ? 418 : 447;
      rect(34, dividerY, 292, 1, 0, '#bf8e8a48');
    } else {
      const wave = items.find(item => game.available(item))?.color;
      const waves = Math.max(...items.map(item => item.color)) + 1;
      text(wave === undefined ? 'ALL POPPED' : `WAVE ${wave + 1} / ${waves}`, 180, 213, 10, '#f2c3a6', 800);
    }
    for (const target of targets) {
      const { x, y, w, stack, color } = target;
      const active = drag?.moved && game.canPlace(items.find(item => item.id === drag.id), target);
      const p = PALETTE[color];
      rect(x - w / 2, y - (isStack ? 73 : 58), w, isStack ? 93 : 78, 14,
        gradient('#50364b', '#67475c', y - 58, 78), active ? p.light : p.fill + '68');
      recess(x, y - 4, w * .39, 15);
      if (isStack) {
        stack.forEach((item, i) => piece(x, y - 2 - i * 13, coasterWidth(item.size), color, 'stack'));
      } else {
        stack.forEach((item, i) => piece(x + (i % 2 ? 7 : -7), y - 2 - i * 5, 11, color, 'sort'));
      }
      mark(x, y - (isStack ? 53 : 42), color, 7, p.light);
      text(isStack ? `${stack.length}/3` : stack.length, x, y + 15, 10, p.light);
      if (state.focus?.target === color) focusRing(x, y - 20, w * .45, 30);
    }

    for (const item of items) {
      const { x, y, color, r, id, done } = item;
      const active = game.available(item);
      if (isPop || !isStack) recess(x, y, r + 3, r + 3);
      if (done || (drag?.id === id && drag.moved)) continue;
      const selected = state.selected === id;
      if (selected || state.focus?.id === id) focusRing(x, y, r + 6, isStack ? 18 : r + 6);
      if (isPop && active && (id % 5 === 0)) {
        ctx.globalAlpha = .15 + .1 * Math.sin(time * 3 + id);
        oval(x, y, r + 5, r + 5, PALETTE[color].light);
        ctx.globalAlpha = 1;
      }
      piece(x, y, isStack ? coasterWidth(item.size) : r, color, stage.mode, active);
    }
    if (drag?.moved) {
      const item = items.find(item => item.id === drag.id);
      piece(drag.x, drag.y - 2, isStack ? coasterWidth(item.size) : item.r * 1.12, item.color, stage.mode);
    }
  }

  const coasterWidth = size => 13 + size * 4;

  function focusRing(x, y, rx, ry) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.strokeStyle = '#fff1c9';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  function emit(event) {
    if (event.kind === 'pick' || event.kind === 'complete') return;
    const { x, y, kind, color, combo, points } = event;
    const bad = kind === 'reject';
    const tint = bad ? '#ffac99' : PALETTE[color].light;
    shake = reducedMotion ? 0 : bad ? 2.2 : Math.min(3.5, 1.2 + combo * .4);
    fx.push({ x, y, tint, life: .45, ring: true });
    if (bad) return;
    fx.push({ x, y: y - 14, tint, label: combo > 1 ? `+${points}  ·  ×${combo}` : `+${points}`, life: .83 });
    if (reducedMotion) return;
    for (let i = 0; i < 12; i++) {
      const angle = i / 12 * Math.PI * 2;
      const speed = 38 + Math.random() * 72;
      fx.push({ x, y, tint, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 35, life: .35 + Math.random() * .34, spark: i % 3 === 0 });
    }
  }

  function effects(dt) {
    for (let i = fx.length - 1; i >= 0; i--) {
      const f = fx[i];
      f.life -= dt;
      if (f.life <= 0) { fx.splice(i, 1); continue; }
      ctx.globalAlpha = Math.min(1, f.life * 3);
      if (f.ring) {
        ctx.beginPath();
        ctx.arc(f.x, f.y, reducedMotion ? 20 : 9 + (1 - f.life / .45) * 32, 0, Math.PI * 2);
        ctx.strokeStyle = f.tint;
        ctx.stroke();
      } else if (f.label) {
        if (!reducedMotion) f.y -= dt * 34;
        ctx.shadowColor = '#261430';
        ctx.shadowBlur = 6;
        text(f.label, f.x, f.y, 15, f.tint, 850);
        ctx.shadowBlur = 0;
      } else {
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.vy += 130 * dt;
        if (f.spark) mark(f.x, f.y, 3, 4, f.tint);
        else oval(f.x, f.y, 2, 2, f.tint);
      }
    }
    ctx.globalAlpha = 1;
  }

  function render(game, time, dt) {
    ctx.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / HEIGHT, 0, 0);
    const title = game.state.phase === 'title';
    const motion = reducedMotion ? 0 : time;
    background(title, motion);
    ctx.save();
    if (shake) {
      ctx.translate(Math.sin(time * 104) * shake, Math.cos(time * 83) * shake * .45);
      shake = Math.max(0, shake - dt * 16);
    }
    if (title) hero(motion);
    else drawBoard(game, motion);
    effects(dt);
    ctx.restore();
  }

  function clear() { fx.length = 0; shake = 0; }
  return { render, emit, clear };
}
