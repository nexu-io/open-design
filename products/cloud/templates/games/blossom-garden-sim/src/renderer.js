import { BED, FLOWERS, GARDEN, VIEW, plotPosition } from './config.js';

const { width: W, height: H } = VIEW;
const TAU = 2 * Math.PI;
const noise = seed => {
  const value = Math.sin(seed * 79.23 + 9.27) * 43758.5453;
  return value - Math.floor(value);
};

function gradient(ctx, y, height, ...colors) {
  const fill = ctx.createLinearGradient(0, y, 0, y + height);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function box(ctx, x, y, w, h, radius, color) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function ellipse(ctx, x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function glint(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x - size, y);
  ctx.quadraticCurveTo(x, y - size * .16, x, y - size);
  ctx.quadraticCurveTo(x + size * .16, y, x + size, y);
  ctx.quadraticCurveTo(x, y + size * .16, x, y + size);
  ctx.quadraticCurveTo(x - size * .16, y, x - size, y);
  ctx.fillStyle = color;
  ctx.fill();
}

function leaf(ctx, x, y, length, angle, light = '#a8c977', shade = '#34664c') {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-length * .43, -length * .29, -length * .4, -length * .72, 0, -length);
  ctx.bezierCurveTo(length * .37, -length * .64, length * .37, -length * .24, 0, 0);
  ctx.fillStyle = gradient(ctx, -length, length, light, shade);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, -length * .9);
  ctx.quadraticCurveTo(-length * .09, -length * .45, 0, -1);
  ctx.strokeStyle = '#d6e5a057';
  ctx.lineWidth = Math.max(.6, length * .033);
  ctx.stroke();
  ctx.restore();
}

function petal(ctx, length, wide, flower, inner = false) {
  ctx.beginPath();
  ctx.moveTo(0, 1);
  ctx.bezierCurveTo(-wide * .7, -length * .22, -wide * 1.06, -length * .78, -wide * .44, -length * .95);
  ctx.bezierCurveTo(-wide * .08, -length * 1.06, wide * .16, -length * 1.04, wide * .44, -length * .95);
  ctx.bezierCurveTo(wide * 1.05, -length * .76, wide * .71, -length * .22, 0, 1);
  ctx.fillStyle = gradient(ctx, -length, length, flower.light, flower.mid, flower.dark);
  ctx.fill();
  ctx.strokeStyle = inner ? '#fff6ea31' : '#fff5dc65';
  ctx.lineWidth = Math.max(.4, length * .022);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-wide * .27, -length * .82);
  ctx.quadraticCurveTo(-wide * .49, -length * .52, -wide * .14, -length * .29);
  ctx.strokeStyle = '#fff5dd72';
  ctx.lineWidth = Math.max(.5, length * .036);
  ctx.stroke();
}

function bloom(ctx, x, y, radius, tier, angle = 0) {
  const flower = FLOWERS[tier - 1];
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.shadowColor = '#291d2866';
  ctx.shadowBlur = radius * .24;
  ctx.shadowOffsetY = radius * .15;
  ellipse(ctx, 0, 0, radius * .70, radius * .70, flower.dark);
  ctx.shadowColor = 'transparent';
  for (let i = 0; i < flower.petals; i += 1) {
    ctx.save();
    ctx.rotate(i / flower.petals * TAU);
    const length = radius * (.90 + noise(i + tier) * .12);
    petal(ctx, length, length * flower.width, flower);
    ctx.restore();
  }
  if (tier >= 3) {
    for (let i = 0; i < flower.petals; i += 1) {
      ctx.save();
      ctx.rotate((i + .5) / flower.petals * TAU);
      petal(ctx, radius * .59, radius * flower.width * .64, flower, true);
      ctx.restore();
    }
  }
  const center = ctx.createRadialGradient(-radius * .08, -radius * .12, 1, 0, 0, radius * .30);
  center.addColorStop(0, '#fff6ba');
  center.addColorStop(.5, flower.center);
  center.addColorStop(1, flower.dark);
  ellipse(ctx, 0, 0, radius * .29, radius * .28, center);
  for (let i = 0; i < 9; i += 1) {
    const phase = i / 9 * TAU;
    ellipse(ctx, Math.cos(phase) * radius * .17, Math.sin(phase) * radius * .16,
      radius * .033, radius * .03, i % 3 ? '#fff4b3' : '#a9604888');
  }
  ctx.restore();
}

const bouquet = [
  [122, 433, 27, 1], [273, 424, 29, 2], [124, 369, 36, 3],
  [253, 359, 41, 4], [156, 319, 29, 1], [231, 301, 24, 3],
  [190, 416, 53, 2], [195, 352, 48, 5],
];

function hero(ctx, time) {
  const glow = ctx.createRadialGradient(195, 367, 35, 195, 367, 169);
  glow.addColorStop(0, '#ffe7a268');
  glow.addColorStop(.7, '#ffd29123');
  glow.addColorStop(1, '#ffda9400');
  ellipse(ctx, 195, 367, 169, 169, glow);
  ctx.lineWidth = 1;
  [113, 120].forEach(radius => {
    ctx.beginPath();
    ctx.ellipse(195, 363, radius, radius * 1.08, 0, 0, TAU);
    ctx.strokeStyle = radius === 113 ? '#ffefb4a0' : '#ffefb447';
    ctx.stroke();
  });
  for (let i = 0; i < 20; i += 1) {
    const angle = i / 20 * TAU;
    ellipse(ctx, 195 + Math.cos(angle) * 120, 363 + Math.sin(angle) * 130, 1.5, 1.5, '#ffe1a0');
  }
  ctx.save();
  ctx.translate(195, 471);
  ctx.rotate(Math.sin(time * .65) * .035);
  ctx.translate(-195, -471);
  bouquet.forEach(([x, y], i) => {
    ctx.beginPath();
    ctx.moveTo(195, 473);
    ctx.quadraticCurveTo(x + (i % 2 ? 35 : -38), 446, x, y);
    ctx.strokeStyle = i % 2 ? '#95b575' : '#6c9e64';
    ctx.lineWidth = 3;
    ctx.stroke();
    leaf(ctx, (195 + x) / 2, (473 + y) / 2, 33 + i * 2, i % 2 ? .9 : -.87);
  });
  leaf(ctx, 155, 458, 54, -1.42);
  leaf(ctx, 227, 453, 50, 1.5);
  leaf(ctx, 151, 364, 42, -.8);
  leaf(ctx, 236, 340, 46, .64);
  bouquet.forEach(([x, y, radius, tier], i) => bloom(ctx, x, y, radius, tier, i * .73));
  ctx.restore();
  glint(ctx, 84, 304, 9, '#fff2bd');
  glint(ctx, 289, 296, 6, '#ffedb5');
  glint(ctx, 305, 390, 9, '#fff3c3');
  glint(ctx, 96, 441, 6, '#fff2bd');
}

function backdrop(ctx, image, title, time) {
  ctx.fillStyle = gradient(ctx, 0, H, '#a4bd87', '#5c8658', GARDEN.twilight);
  ctx.fillRect(0, 0, W, H);
  if (image.complete && image.naturalWidth) {
    const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
    const w = scale * image.naturalWidth;
    const h = scale * image.naturalHeight;
    ctx.drawImage(image, (W - w) * .48, (H - h) / 2, w, h);
  }
  ctx.fillStyle = title
    ? gradient(ctx, 0, H, '#09281dd9', '#173b2bb2', '#16352d29', '#1b352dac', '#10251de8')
    : gradient(ctx, 0, H, '#102c21ec', '#173829bd', '#19382c65', '#142b20f4');
  ctx.fillRect(0, 0, W, H);
  const light = ctx.createRadialGradient(332, 191, 3, 332, 191, 230);
  light.addColorStop(0, '#fff2ae48');
  light.addColorStop(1, '#fff2ae00');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#f8df9b4f';
  if (title) {
    ctx.beginPath();
    ctx.roundRect(12.5, 13.5, W - 25, H - 27, 21);
    ctx.stroke();
    for (const x of [26, W - 26]) glint(ctx, x, 29, 4, '#f8df9b91');
  }
  for (let i = 0; i < 32; i += 1) {
    const x = (noise(i) * W + Math.sin(time * .36 + i) * 17 + W) % W;
    const y = (noise(i * 3 + 7) * H - time * (5 + i % 7) % H + H) % H;
    ctx.globalAlpha = .22 + (Math.sin(time * 1.7 + i) + 1) * .21;
    if (i % 5 === 0) glint(ctx, x, y, 3 + noise(i + 30) * 3, '#fff0b0');
    else ellipse(ctx, x, y, 1.5, 1.5, '#fff2a2');
  }
  ctx.globalAlpha = 1;
}

function stone(ctx) {
  ctx.beginPath();
  ctx.moveTo(16, 51);
  ctx.lineTo(20, 32);
  ctx.lineTo(32, 22);
  ctx.lineTo(56, 28);
  ctx.lineTo(64, 43);
  ctx.lineTo(58, 57);
  ctx.lineTo(29, 61);
  ctx.closePath();
  ctx.fillStyle = gradient(ctx, 22, 40, '#b8beb1', '#7c9084', '#4b635b');
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(20, 33);
  ctx.lineTo(36, 37);
  ctx.lineTo(56, 28);
  ctx.moveTo(36, 37);
  ctx.lineTo(31, 55);
  ctx.strokeStyle = '#d1dac98f';
  ctx.stroke();
  leaf(ctx, 26, 52, 12, -.8);
  leaf(ctx, 29, 55, 11, .49);
}

function plant(ctx, plot, time, index) {
  ellipse(ctx, 39, 61, 19, 5, '#251b167f');
  if (plot.growth === 0) {
    ctx.save();
    ctx.translate(39, 42);
    ctx.rotate(.68);
    ellipse(ctx, 0, 0, 7, 11, gradient(ctx, -12, 22, '#ffe0a0', '#b7794e', '#633b33'));
    ellipse(ctx, -2, -3, 1.4, 4, '#ffefd3b0');
    ctx.restore();
    return;
  }
  const sway = Math.sin(time * 2 + index) * .045;
  ctx.save();
  ctx.translate(39, 60);
  ctx.rotate(sway);
  ctx.translate(-39, -60);
  ctx.beginPath();
  ctx.moveTo(39, 62);
  ctx.quadraticCurveTo(43, 49, 39, 36);
  ctx.strokeStyle = '#91bc70';
  ctx.lineWidth = 3;
  ctx.stroke();
  leaf(ctx, 39, 58, 20, -.87);
  leaf(ctx, 40, 59, 20, 1.03);
  if (plot.growth === 1) {
    leaf(ctx, 39, 39, 19, -.18, FLOWERS[plot.tier - 1].light, FLOWERS[plot.tier - 1].dark);
  } else {
    const radius = 19 + plot.tier * 1.85;
    bloom(ctx, 39, 33, radius, plot.tier, .46 * index);
    if (plot.tier > 2) glint(ctx, 39 + radius * .78, 30 - radius * .63, 3.7, '#fff4c7');
  }
  ctx.restore();
}

function plot(ctx, item, index, selected, compatible, focus, time) {
  const { x, y } = plotPosition(index);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(BED.size / 78, BED.size / 78);
  box(ctx, 0, 3, 78, 76, 15, '#111f19bd');
  box(ctx, 0, 0, 78, 75, 14, gradient(ctx, 0, 76, '#d4aa82', GARDEN.plotRim, GARDEN.plotShade));
  box(ctx, 4, 4, 70, 65, 11, gradient(ctx, 4, 65, GARDEN.soilBottom, GARDEN.soilTop, '#50382f'));
  for (let i = 0; i < 13; i += 1) {
    const seed = i + index * 15;
    ellipse(ctx, 10 + noise(seed + 479) * 56, 10 + noise(seed + 593) * 52, 1 + noise(seed) * 2, .8,
      i % 3 ? '#edb48338' : '#301f1a76');
  }
  if (item?.stone) stone(ctx);
  else if (item) plant(ctx, item, time, index);
  else {
    ctx.beginPath();
    ctx.arc(39, 36, 12, 0, TAU);
    ctx.moveTo(34.5, 36); ctx.lineTo(43.5, 36);
    ctx.moveTo(39, 31.5); ctx.lineTo(39, 40.5);
    ctx.strokeStyle = '#f8d5a875';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  if (selected || compatible || focus) {
    ctx.beginPath();
    ctx.roundRect(1.5, 1.5, 75, 72, 13);
    ctx.lineWidth = selected || focus ? 2.5 : 1.6;
    ctx.strokeStyle = selected ? '#ffe097' : focus ? '#fff8e0' : '#e6eba7b8';
    ctx.stroke();
    if (compatible) glint(ctx, 66, 13, 5, '#f0efa8');
  }
  ctx.restore();
}

function board(ctx, game, time, focus) {
  const width = BED.columns * (BED.size + BED.gap) - BED.gap + 20;
  const height = BED.rows * (BED.size + BED.gap) - BED.gap + 15;
  const x = BED.x - 10;
  const y = BED.y - 11;
  box(ctx, x, y + 2, width, height + 2, 21, '#10221ad0');
  box(ctx, x, y, width, height, 21, gradient(ctx, y, height, '#617759', GARDEN.boardTop, GARDEN.boardBottom));
  box(ctx, x + 3, y + 3, width - 6, height - 6, 18, gradient(ctx, y, height, '#283b2a', '#2f4e3d', '#213e32'));
  const chosen = game.board[game.selection];
  game.board.forEach((item, index) => {
    const delta = Math.abs(index - game.selection);
    const near = delta === BED.columns || (delta === 1 && Math.floor(index / BED.columns) === Math.floor(game.selection / BED.columns));
    const compatible = chosen && chosen.tier < FLOWERS.length && near && item?.tier === chosen.tier && item.growth === 2;
    plot(ctx, item, index, game.selection === index, compatible, focus === index, time);
  });
}

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d');
  const image = new Image();
  image.src = './assets/bg.jpg';
  let particles = [];
  let popups = [];
  let shake = 0;
  const palette = { plant: '#e5b688', water: '#b0edf3', select: '#ffe6a1' };

  return {
    clear() { particles = []; popups = []; shake = 0; },
    emit(event) {
      if (!['merge', 'harvest', 'water', 'plant', 'select'].includes(event.type)) return;
      const spot = plotPosition(event.index);
      const x = spot.x + BED.size / 2;
      const y = spot.y + BED.size / 2;
      const color = palette[event.type] ?? FLOWERS[event.tier - 1].light;
      const count = event.points ? 26 : event.type === 'water' ? 12 : 6;
      if (!reducedMotion.matches) {
        for (let i = 0; i < count; i += 1) {
          const angle = Math.random() * TAU;
          const speed = 26 + Math.random() * 115;
          const life = .32 + Math.random() * .46;
          particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 20,
            life, duration: life, size: 1.5 + Math.random() * 3.7, color, petal: Boolean(event.points && i % 3) });
        }
        if (event.type === 'merge') shake = .22;
      }
      if (event.points) popups.push({
        x: Math.max(65, Math.min(W - 65, x)), y: y - 20, life: 1.1, color,
        text: `+${event.points}${event.combo > 1 ? `  ·  ×${event.combo}` : ''}`,
      });
    },
    draw(game, time, dt, focus) {
      ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
      const t = reducedMotion.matches ? 0 : time;
      backdrop(ctx, image, game.phase === 'ready', t);
      if (game.phase === 'ready') {
        hero(ctx, t);
        return;
      }
      shake = Math.max(0, shake - dt);
      ctx.save();
      if (shake && !reducedMotion.matches) ctx.translate(Math.sin(shake * 170) * shake * 17, Math.cos(shake * 125) * shake * 10);
      board(ctx, game, t, focus);
      particles = particles.filter(p => p.life > 0);
      for (const p of particles) {
        p.life = Math.max(0, p.life - dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 115 * dt;
        ctx.globalAlpha = p.life / p.duration;
        if (p.petal) ellipse(ctx, p.x, p.y, p.size, p.size * .65, p.color);
        else glint(ctx, p.x, p.y, p.size, p.color);
      }
      popups = popups.filter(p => p.life > 0);
      for (const p of popups) {
        p.life = Math.max(0, p.life - dt);
        if (!reducedMotion.matches) p.y -= 30 * dt;
        ctx.globalAlpha = Math.min(1, p.life * 3);
        ctx.font = '800 16px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#26362a';
        ctx.strokeText(p.text, p.x, p.y);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, p.x, p.y);
      }
      ctx.restore();
    },
  };
}
