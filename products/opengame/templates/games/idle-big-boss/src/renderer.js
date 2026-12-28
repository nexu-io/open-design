import { money, PALETTE as palette } from './config.js';

const systemFont = 'system-ui, sans-serif';

function rounded(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function polygon(ctx, points, color) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function gradient(ctx, y, height, colors) {
  const result = ctx.createLinearGradient(0, y, 0, y + height);
  colors.forEach((color, index) => result.addColorStop(index / (colors.length - 1), color));
  return result;
}

function ellipse(ctx, x, y, radiusX, radiusY, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function text(ctx, label, x, y, size, color, weight = 800) {
  ctx.fillStyle = color;
  ctx.font = weight + ' ' + size + 'px ' + systemFont;
  ctx.fillText(label, x, y);
}

function glint(ctx, x, y, size, color) {
  polygon(ctx, [[x, y - size], [x + size * .18, y - size * .17], [x + size * .62, y],
    [x + size * .18, y + size * .17], [x, y + size], [x - size * .18, y + size * .17],
    [x - size * .62, y], [x - size * .18, y - size * .17]], color);
}

function coin(ctx, x, y, radius, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ellipse(ctx, 3, 2, radius * .74, radius, '#a95b37');
  ellipse(ctx, 0, 0, radius * .74, radius, gradient(ctx, -radius, radius * 2, ['#fff5c0', '#ffa84f', '#ed8743']));
  ellipse(ctx, 0, 0, radius * .55, radius * .78, '#c77c3d');
  ellipse(ctx, -1, -1, radius * .51, radius * .72, '#ffc96a');
  ctx.textAlign = 'center';
  text(ctx, '$', -1, radius * .37, radius * 1.07, '#8b4a33', 950);
  ctx.restore();
}

function storefront(ctx, time, accent) {
  const bob = Math.sin(time * 1.35) * 4;
  ctx.save();
  ctx.translate(0, bob);
  const halo = ctx.createRadialGradient(176, 173, 8, 176, 173, 169);
  halo.addColorStop(0, '#ffd1836d');
  halo.addColorStop(.63, '#cc754338');
  halo.addColorStop(1, '#f69a5200');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 360, 330);

  ctx.save();
  ctx.translate(180, 158);
  ctx.rotate(-.18);
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#ffd8934d';
  ctx.setLineDash([3, 6]);
  ctx.beginPath();
  ctx.ellipse(0, 0, 154, 104, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ellipse(ctx, 187, 273, 151, 35, '#130d1982');
  polygon(ctx, [[27, 250], [250, 250], [329, 207], [329, 225], [250, 276], [27, 276]], '#65403c');
  polygon(ctx, [[250, 251], [329, 207], [329, 225], [250, 276]], '#3d2a35');
  polygon(ctx, [[27, 250], [103, 205], [329, 205], [250, 251]], gradient(ctx, 204, 47, ['#ffcb82', '#bd794d']));
  polygon(ctx, [[27, 251], [250, 251], [250, 256], [27, 256]], '#eeb47a');

  polygon(ctx, [[210, 94], [274, 61], [274, 210], [210, 244]], gradient(ctx, 65, 180, ['#a2685a', '#613a42', '#3d2b3b']));
  polygon(ctx, [[226, 146], [265, 125], [265, 193], [226, 216]], '#322a38');
  polygon(ctx, [[232, 151], [260, 136], [260, 190], [232, 207]], gradient(ctx, 138, 64, ['#f6cd86', '#a5644d', '#673842']));
  polygon(ctx, [[232, 168], [260, 153], [260, 158], [232, 174]], '#ffe4a555');
  polygon(ctx, [[244, 143], [247, 141], [247, 199], [244, 201]], '#4f323b');
  rounded(ctx, 71, 86, 151, 157, 3, gradient(ctx, 86, 157, ['#ffe1a1', '#d99361', '#9a584b']));
  rounded(ctx, 77, 152, 137, 83, 4, '#af6a57');
  rounded(ctx, 84, 156, 68, 63, 2, '#5d3a40');
  rounded(ctx, 89, 161, 58, 48, 2, gradient(ctx, 161, 48, ['#ffeab1', '#f2b16e', '#ad6b53']));
  polygon(ctx, [[90, 181], [115, 162], [134, 162], [90, 194]], '#fff4cc59');
  polygon(ctx, [[98, 207], [146, 172], [146, 181], [110, 208]], '#fff4cc40');
  rounded(ctx, 116, 161, 3, 48, 0, '#744748');
  rounded(ctx, 85, 207, 66, 6, 1, '#f8c587');
  for (let x = 90; x < 143; x += 13) rounded(ctx, x, 197, 8, 10, 1, x % 3 ? '#74484b' : '#ba6452');
  rounded(ctx, 160, 155, 43, 87, 3, '#593a41');
  rounded(ctx, 165, 161, 33, 49, 2, gradient(ctx, 161, 49, ['#ffe7a8', '#bb7956']));
  polygon(ctx, [[165, 184], [192, 161], [198, 161], [198, 169], [165, 197]], '#fff2cf5c');
  rounded(ctx, 166, 218, 31, 18, 1, '#754747');
  ellipse(ctx, 192, 213, 2.2, 2.2, '#ffe5a3');
  ctx.save();
  ctx.translate(180, 183);
  ctx.rotate(-.12);
  rounded(ctx, -15, -4, 30, 13, 2, '#154f49', '#a9d6a4');
  ctx.textAlign = 'center';
  text(ctx, 'OPEN', 0, 5, 7, '#e4ffc0', 950);
  ctx.restore();

  polygon(ctx, [[62, 82], [116, 52], [278, 52], [219, 83]], gradient(ctx, 52, 32, ['#ffe4ae', '#da9667']));
  polygon(ctx, [[219, 83], [278, 52], [278, 65], [219, 98]], '#97544c');
  rounded(ctx, 60, 81, 163, 15, 3, gradient(ctx, 81, 15, ['#ffe1aa', '#de9460']));
  polygon(ctx, [[215, 119], [269, 90], [282, 113], [231, 143]], '#70414c');
  for (let i = 0; i < 12; i++) {
    const x = 70 + i * 12;
    polygon(ctx, [[x, 118], [x + 12, 118], [x + 10 - i * 1.1, 145], [x - 2 - i * 1.1, 145]],
      gradient(ctx, 118, 30, i % 2 ? ['#fff0ba', '#ffe1a7', '#d19770'] : ['#e89b72', accent, '#9d4f49']));
    rounded(ctx, x - 2 - i * 1.1, 141, 12, 9, [0, 0, 4, 4], i % 2 ? '#ffe3ad' : accent);
  }
  ctx.save();
  ctx.shadowBlur = 14;
  ctx.shadowColor = '#ffa6696b';
  rounded(ctx, 86, 89, 118, 30, 5, '#543541', '#ffd0a1');
  ctx.restore();
  ctx.textAlign = 'center';
  text(ctx, 'COFFEE & CO.', 145, 109, 14, '#ffe5b4', 950);
  ctx.textAlign = 'start';
  for (const x of [75, 212]) ellipse(ctx, x, 114, 2.7, 2.7, '#fff0ad');

  ctx.save();
  ctx.translate(274, 216);
  ctx.rotate(.16);
  rounded(ctx, -3, 0, 28, 32, 3, '#48363a', '#c98561');
  rounded(ctx, 0, 3, 22, 19, 2, '#273b3a');
  text(ctx, 'SALE', 3, 15, 6.7, '#f8d18b');
  ctx.restore();
  for (let i = 0; i < 4; i++) {
    const x = 40 + i * 10;
    rounded(ctx, x, 240 - i * 4, 16, 7, 2, '#57977a', '#bdedab');
  }
  const coins = [[47, 156, 16, -.55], [293, 83, 17, .48], [300, 173, 13, -.32], [101, 44, 11, .48], [236, 267, 12, -.69]];
  coins.forEach(([x, y, r, rotation], i) => coin(ctx, x, y + Math.sin(time * 2 + i * 1.5) * 5, r, rotation + Math.sin(time + i) * .12));
  for (let i = 0; i < 11; i++) {
    const x = 31 + (i * 91) % 296;
    const y = 35 + (i * 67) % 247;
    const pulse = .65 + Math.sin(time * 3 + i * 1.8) * .35;
    glint(ctx, x, y, (i % 3 + 2) * 2 * pulse, i % 3 === 0 ? '#ffeeac' : '#ffd38892');
  }
  ctx.restore();
}

export function drawShopIcon(canvas, shop) {
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  rounded(ctx, 1, 1, 56, 56, 10, gradient(ctx, 1, 56, [shop.shade, '#24212e']), shop.shade);
  const glow = ctx.createRadialGradient(28, 26, 1, 28, 29, 24);
  glow.addColorStop(0, shop.color + '80');
  glow.addColorStop(1, shop.color + '00');
  rounded(ctx, 2, 2, 54, 54, 9, glow);
  ellipse(ctx, 29, 46, 18, 4, '#17152080');
  const glaze = gradient(ctx, 12, 34, ['#fff1d6', shop.color, shop.shade]);
  switch (shop.icon) {
    case 'cup':
      ellipse(ctx, 38, 27, 8, 7, shop.color);
      ellipse(ctx, 38, 27, 4, 3, shop.shade);
      rounded(ctx, 14, 20, 25, 20, [3, 3, 9, 9], glaze);
      ellipse(ctx, 26.5, 20, 12.5, 3.5, '#fff0ce');
      ellipse(ctx, 26.5, 20, 9, 2, '#814a42');
      rounded(ctx, 13, 40, 29, 3, 2, shop.color);
      break;
    case 'bread':
      ctx.save();
      ctx.translate(29, 29);
      ctx.rotate(-.53);
      rounded(ctx, -18, -10, 36, 21, 11, glaze);
      for (const x of [-9, 0, 9]) polygon(ctx, [[x - 4, -8], [x + 1, -9], [x + 4, -1], [x + 1, 1]], '#a65049');
      ctx.restore();
      break;
    case 'flower':
      polygon(ctx, [[16, 34], [42, 34], [35, 46], [22, 46]], glaze);
      for (const [x, y, size] of [[18, 23, 6], [29, 17, 7], [40, 25, 6]]) {
        polygon(ctx, [[x - 1, y], [x + 1, y], [30, 37], [28, 37]], '#d2f1a4');
        ellipse(ctx, x, y, size, size, shop.color);
        ellipse(ctx, x, y, 2.5, 2.5, '#fff3b3');
      }
      break;
    case 'plate':
      ellipse(ctx, 29, 37, 19, 6, shop.shade);
      ellipse(ctx, 29, 33, 19, 7, glaze);
      ctx.beginPath();
      ctx.arc(29, 32, 14, Math.PI, 0);
      ctx.fillStyle = glaze;
      ctx.fill();
      ellipse(ctx, 29, 17, 3, 3, '#fff2cf');
      break;
    case 'record':
      ellipse(ctx, 29, 29, 18, 18, glaze);
      ellipse(ctx, 29, 29, 15, 15, palette.ink);
      ctx.beginPath();
      ctx.arc(29, 29, 12, 3.8, 5.3);
      ctx.strokeStyle = shop.color;
      ctx.stroke();
      ellipse(ctx, 29, 29, 6, 6, shop.color);
      ellipse(ctx, 29, 29, 2, 2, '#fff3df');
      break;
    case 'joystick':
      rounded(ctx, 12, 34, 35, 10, 4, glaze);
      rounded(ctx, 22, 20, 5, 18, 2, '#ffecca');
      ellipse(ctx, 24.5, 18, 7, 7, glaze);
      ellipse(ctx, 39, 33, 4, 2, shop.color);
      break;
    case 'film':
      rounded(ctx, 13, 21, 32, 22, 3, glaze);
      rounded(ctx, 13, 15, 32, 8, 2, '#292433');
      for (let x = 14; x < 40; x += 8) polygon(ctx, [[x, 15], [x + 4, 15], [x + 8, 23], [x + 4, 23]], shop.color);
      polygon(ctx, [[25, 27], [25, 37], [34, 32]], '#5b433f');
      break;
    case 'signal':
      rounded(ctx, 14, 27, 30, 17, 4, glaze);
      rounded(ctx, 26, 13, 6, 21, 2, shop.color);
      [8, 13].forEach(radius => {
        ctx.beginPath();
        ctx.arc(29, 28, radius, 3.7, 5.72);
        ctx.strokeStyle = '#fff0d1';
        ctx.stroke();
      });
      rounded(ctx, 20, 35, 18, 3, 1, shop.shade);
      break;
    case 'tower':
    case 'hotel': {
      const tower = shop.icon === 'tower';
      polygon(ctx, [[14, 45], [14, 21], [23, 21], [23, 13], [35, tower ? 8 : 13], [35, 22], [44, 22], [44, 45]], glaze);
      for (let y = 24; y < 42; y += 6) {
        for (let x = 18; x < 42; x += 7) rounded(ctx, x, y, 4, 3, 1, y % 4 ? '#584860' : '#fff1bf');
      }
      break;
    }
  }
  glint(ctx, 44, 13, 5, '#fff0c7');
}

export function createRenderer(scene, effects) {
  const ctx = scene.getContext('2d', { alpha: false });
  const fx = effects.getContext('2d');
  const photo = new Image();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sparks = [];
  const labels = [];
  let width = 1;
  let height = 1;
  let time = 0;
  let shake = 0;
  let dirty = true;
  let lastTitle;
  let paintedEffects = false;
  photo.addEventListener('load', () => { dirty = true; });
  photo.src = './assets/bg.jpg';

  function size(w, h) {
    width = w;
    height = h;
    dirty = true;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    for (const canvas of [scene, effects]) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      canvas.getContext('2d').setTransform(ratio, 0, 0, ratio, 0, 0);
    }
  }

  function burst(type, x, y, amount, combo = 0) {
    if (type === 'ready') return;
    const sale = type === 'collect' || type === 'deposit';
    const big = type === 'victory' || type === 'collect';
    const color = sale ? palette.mint : palette.gold;
    if (big && !reduced) shake = type === 'victory' ? 6 : 2 + combo * .45;
    if (sale) labels.push({ x, y, life: 1.04, color, message: '+' + money(amount), combo });
    if (reduced) return;
    const count = type === 'victory' ? 40 : big ? 13 : 5;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 24 + Math.random() * (big ? 135 : 58);
      sparks.push({ x, y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 35,
        life: .3 + Math.random() * .55, size: 1.5 + Math.random() * 5, color, coin: i % 5 === 0 && big });
    }
  }

  function drawBackdrop(title, hero, accent) {
    ctx.fillStyle = gradient(ctx, 0, height, ['#3a2b42', '#7c4d53', '#362433', palette.ink]);
    ctx.fillRect(0, 0, width, height);
    if (photo.complete && photo.naturalWidth) {
      const scale = Math.max((width + 14) / photo.naturalWidth, (height + 14) / photo.naturalHeight);
      const w = photo.naturalWidth * scale;
      const h = photo.naturalHeight * scale;
      ctx.globalAlpha = title ? .71 : .48;
      ctx.drawImage(photo, (width - w) / 2 + Math.sin(time * 80) * shake, (height - h) / 2 + Math.cos(time * 65) * shake, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = gradient(ctx, 0, height, title
      ? ['#211827c9', '#38243c65', '#6e443d54', '#1a1726d9']
      : ['#221c2af2', '#302336d9', '#1c1928ec']);
    ctx.fillRect(0, 0, width, height);
    const vignette = ctx.createRadialGradient(width / 2, height * .47, width * .16, width / 2, height * .47, height * .67);
    vignette.addColorStop(0, '#1b142500');
    vignette.addColorStop(1, '#17132183');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
    if (title && hero.height > 0) {
      const scale = Math.min((hero.width + 40) / 360, (hero.height + 9) / 330);
      ctx.save();
      ctx.translate(hero.x + (hero.width - 360 * scale) / 2, hero.y + (hero.height - 330 * scale) / 2);
      ctx.scale(scale, scale);
      storefront(ctx, time, accent);
      ctx.restore();
    }
  }

  function render(dt, title, hero, accent) {
    time += dt;
    const wasShaking = shake >= .15;
    shake *= Math.max(0, 1 - dt * 12);
    if (shake < .15) shake = 0;
    if ((title && !reduced) || title !== lastTitle || dirty || wasShaking) {
      drawBackdrop(title, hero, accent);
      dirty = false;
      lastTitle = title;
    }
    if (!paintedEffects && !sparks.length && !labels.length) return;
    fx.clearRect(0, 0, width, height);
    paintedEffects = sparks.length > 0 || labels.length > 0;
    for (let i = sparks.length - 1; i >= 0; i--) {
      const spark = sparks[i];
      spark.life -= dt;
      if (spark.life <= 0) { sparks.splice(i, 1); continue; }
      spark.x += spark.dx * dt;
      spark.y += spark.dy * dt;
      spark.dy += 119 * dt;
      fx.globalAlpha = Math.min(1, spark.life * 3);
      if (spark.coin) coin(fx, spark.x, spark.y, spark.size, time * 6);
      else glint(fx, spark.x, spark.y, spark.size, spark.color);
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) { labels.splice(i, 1); continue; }
      if (!reduced) label.y -= 34 * dt;
      fx.globalAlpha = Math.min(1, label.life * 3);
      fx.textAlign = 'center';
      fx.shadowColor = '#0a1513';
      fx.shadowBlur = 7;
      text(fx, label.message, label.x, label.y, label.combo ? 22 : 15, label.color, 950);
      if (label.combo > 1) text(fx, 'COMBO ×' + label.combo, label.x, label.y - 21, 10, palette.gold, 900);
      fx.shadowBlur = 0;
    }
    fx.globalAlpha = 1;
  }

  return {
    size, burst, render,
    invalidate() { dirty = true; },
    clear() {
      sparks.length = labels.length = shake = 0;
      dirty = true;
    },
  };
}
