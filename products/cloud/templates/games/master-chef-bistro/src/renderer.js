import { INGREDIENTS, PALETTE as P, RECIPES, SIZE, SLOTS, STATIONS, LEVELS } from './config.js';

const { width: W, height: H } = SIZE;
const TAU = Math.PI * 2;
const portraits = [
  ['#cb7854', '#382a26', '#e3a957', 0], ['#a76448', '#27252c', '#5c8d80', 1],
  ['#ddaa81', '#6a3229', '#b95049', 2], ['#8b533a', '#2d2524', '#b791d6', 2],
  ['#f0bf93', '#b06d39', '#4f848b', 1], ['#b27557', '#43302b', '#df865a', 0],
];
const motionReduced = matchMedia('(prefers-reduced-motion: reduce)');

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  const scenery = document.createElement('canvas');
  scenery.width = W * 2;
  scenery.height = H * 2;
  let cachedTitle = null;
  let backgroundLoaded = false;
  const particles = [];
  const popups = [];
  let shake = 0;
  background.onload = () => { backgroundLoaded = true; cachedTitle = null; };
  background.src = './assets/bg.jpg';

  function gradient(x, y, endX, endY, stops) {
    const fill = ctx.createLinearGradient(x, y, endX, endY);
    stops.forEach((color, index) => fill.addColorStop(index / (stops.length - 1), color));
    return fill;
  }

  function box(x, y, w, h, radius, fill, border) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  function oval(x, y, rx, ry, fill, angle = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function line(points, color, width = 1) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    points.slice(1).forEach(point => ctx.lineTo(...point));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  function text(str, x, y, size, color, { align = 'left', weight = 700, family = 'system-ui' } = {}) {
    ctx.font = `${weight} ${size}px ${family}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  }

  function shadow(color, blur, y, paint) {
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
    ctx.shadowOffsetY = y;
    paint();
    ctx.restore();
  }

  function herb(x, y, size, angle = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(size, size);
    ctx.beginPath();
    ctx.moveTo(-13, 7);
    ctx.bezierCurveTo(-13, -8, 1, -14, 15, -8);
    ctx.bezierCurveTo(14, 4, 6, 12, -13, 7);
    ctx.fillStyle = gradient(0, -12, 0, 10, ['#a9db66', '#4e983f', '#2e6130']);
    ctx.fill();
    line([[-11, 7], [0, 0], [10, -6]], '#e2f3aa88', 1);
    ctx.restore();
  }

  function tomato(x, y, size, slice = false) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    oval(0, 7, 15, 9, '#25120e50');
    oval(0, 0, 15, 13, gradient(0, -13, 0, 13, ['#ffab64', '#ea532f', '#9d2522']), -0.18);
    if (slice) {
      oval(0, -1, 12, 9, '#fb8056');
      oval(0, -1, 8, 6, '#c74637');
      for (let i = 0; i < 5; i += 1) {
        const a = i * TAU / 5;
        oval(Math.cos(a) * 7, Math.sin(a) * 5 - 1, 1.5, 0.8, '#ffe4a2', a);
      }
    } else {
      oval(-6, -5, 5, 2.3, '#ffd7a58c', -0.5);
      line([[-5, -9], [1, -9], [6, -12]], '#398342', 3);
      line([[0, -9], [2, -14]], '#80a653', 2);
    }
    ctx.restore();
  }

  function ingredient(id, x, y, scale = 1) {
    if (id === 'tomato') return tomato(x, y, scale);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    if (id === 'basil') {
      herb(-5, 2, 0.8, -0.9);
      herb(6, -4, 0.88, -0.25);
      herb(4, 5, 0.83, 0.65);
    } else if (id === 'dough') {
      oval(0, 5, 17, 10, '#36211555');
      oval(0, 0, 16, 12, gradient(0, -12, 0, 12, ['#ffe8bb', '#dcad72', '#a3643f']), -0.14);
      oval(-3, -4, 10, 4, '#fff4db66', -0.24);
      for (let i = 0; i < 5; i += 1) oval(i * 3 - 8, Math.sin(i * 7) * 4, 1, 0.7, '#fff7da');
    } else {
      ctx.beginPath();
      ctx.moveTo(-16, 2); ctx.lineTo(8, -12); ctx.lineTo(16, -2);
      ctx.lineTo(15, 8); ctx.lineTo(-16, 11); ctx.closePath();
      ctx.fillStyle = gradient(0, -12, 0, 11, ['#fff0a3', '#ffd578', '#d9953b']);
      ctx.fill();
      line([[-15, 2], [15, -2]], '#ffedb3', 1.4);
      [[-5, 5, 2], [5, 4, 2.5], [10, -4, 2], [0, -3, 1.5]].forEach(([a, b, r]) => oval(a, b, r, r * 0.55, '#ba783d88'));
    }
    ctx.restore();
  }

  function dish(code, x, y, scale, ceramic = false) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    const items = RECIPES[code].items;
    if (ceramic) {
      oval(0, 17, 105, 65, '#060f0d85');
      oval(0, 5, 103, 67, '#8d9c7f');
      oval(0, 0, 103, 67, gradient(-35, -66, 30, 65, ['#fff8d9', '#b0c2a6', '#faf0d3']));
      oval(0, 0, 93, 58, '#50705d');
      oval(0, 0, 91, 56, gradient(0, -58, 0, 58, ['#fdf3d5', '#c2ceb1', '#e9dbb3']));
      oval(0, 0, 82, 49, '#b9c2a4');
      for (let i = 0; i < 32; i += 1) {
        const a = i * TAU / 32;
        oval(Math.cos(a) * 97, Math.sin(a) * 62, 2.5, 0.8, '#748f79', a + 1.4);
      }
    }
    oval(0, 9, 76, 46, '#3b211b67');
    if (items.includes('dough')) {
      oval(0, 5, 76, 45, '#903e26', -0.04);
      oval(0, 0, 76, 45, gradient(0, -45, 0, 45, ['#ffdf9d', '#e59b51', '#a95830']), -0.04);
      oval(0, -1, 68, 38, items.includes('tomato') ? '#b83e29' : '#d9973d', -0.04);
      oval(0, -3, 62, 35, gradient(0, -38, 0, 32, ['#ffc65c', '#e7943d', '#edba58']), -0.04);
      for (let i = 0; i < 34; i += 1) {
        const a = i * 2.399;
        const r = 0.95 + Math.sin(i * 19) * 0.035;
        oval(Math.cos(a) * 75 * r, Math.sin(a) * 44 * r, 0.8 + i % 3, 0.8, i % 2 ? '#fff0b7' : '#a7552a', a);
      }
    }
    for (let i = 0; i < 15; i += 1) {
      const a = i * 2.399;
      const r = Math.sqrt((i + 1) / 16);
      const tx = Math.cos(a) * 58 * r;
      const ty = Math.sin(a) * 31 * r;
      if (items.includes('cheese')) oval(tx, ty, 10 + i % 4, 4 + i % 4, i % 3 ? '#fff1ae' : '#bf6c35', a);
      if (items.includes('tomato') && i % 2 === 0) tomato(tx - 2, ty + 2, 0.75 + i % 3 * 0.08, true);
      if (items.includes('basil') && i % 3 === 1) herb(tx, ty, 0.69 + i % 4 * 0.08, a);
    }
    ctx.restore();
  }

  function drawScenery(title) {
    ctx.fillStyle = gradient(0, 0, 0, H, ['#204339', '#806148', '#291b17']);
    ctx.fillRect(0, 0, W, H);
    if (backgroundLoaded) {
      const cover = Math.max(W / background.naturalWidth, H / background.naturalHeight);
      const iw = background.naturalWidth * cover;
      const ih = background.naturalHeight * cover;
      ctx.drawImage(background, (W - iw) / 2, (H - ih) / 2, iw, ih);
    }
    ctx.fillStyle = gradient(0, 0, 0, H, title
      ? ['#102922f5', '#1a382cdf', '#26372e7a', '#39261f34', '#15261fe8', '#0b211dfc']
      : ['#0c271fef', '#234a38ac', '#4f3b29a1', '#503728a8', '#172e25ed']);
    ctx.fillRect(0, 0, W, H);
    if (title) {
      const light = ctx.createRadialGradient(195, 350, 20, 195, 350, 195);
      light.addColorStop(0, '#ffc47d8e');
      light.addColorStop(1, '#ffac4800');
      ctx.fillStyle = light;
      ctx.fillRect(0, 150, W, 400);
      for (let i = 0; i < 12; i += 1) {
        const x = i * 36 - 12;
        ctx.fillStyle = i % 2 ? '#e0694730' : '#f2cd9330';
        ctx.beginPath();
        ctx.moveTo(x - 15, 418); ctx.lineTo(x + 11, 418);
        ctx.lineTo(x + 47, 560); ctx.lineTo(x + 9, 560); ctx.closePath(); ctx.fill();
      }
    }
    for (let i = 0; i < 1500; i += 1) {
      const x = (i * 139.13) % W;
      const y = (i * 83.19) % H;
      ctx.fillStyle = i % 2 ? '#fff0c917' : '#0b171814';
      ctx.fillRect(x, y, i % 7 ? 1 : 2, 1);
    }
  }

  function scenicLayer(title) {
    if (cachedTitle !== title) {
      drawScenery(title);
      scenery.getContext('2d').drawImage(canvas, 0, 0, scenery.width, scenery.height);
      cachedTitle = title;
    }
    ctx.drawImage(scenery, 0, 0, W, H);
  }

  function drawTitle(time) {
    const phase = motionReduced.matches ? 0 : time;
    ctx.save();
    ctx.translate(195, 364 + Math.sin(phase * 1.7) * 4);
    ctx.rotate(-0.13 + Math.sin(phase * 1.2) * 0.018);
    dish('f', 0, 0, 1.42, true);
    ctx.restore();
    herb(45, 422, 1.2, 0.2);
    herb(49, 412, 0.8, -0.72);
    tomato(337, 432, 0.91);
    tomato(354, 421, 0.69);
    steam(181, 320, phase, '#fff7d4');
    steam(233, 328, phase + 1, '#fff7d4');
    for (let i = 0; i < 19; i += 1) {
      const x = 19 + (i * 53.9) % 352;
      const y = 275 + ((i * 37 - phase * (8 + i % 4)) % 182 + 182) % 182;
      oval(x, y, 0.75 + i % 3 * 0.42, 0.75 + i % 3 * 0.42, i % 2 ? '#ffd8988c' : '#fff5c85c');
    }
  }

  function guestPortrait(index, x, y, time, urgent) {
    const [skin, hair, shirt, kind] = portraits[index];
    ctx.save();
    ctx.translate(x, y + Math.sin(time * 2.3 + index) * 1.7);
    oval(0, 11, 34, 33, '#dfd39726');
    oval(0, 35, 31, 18, gradient(0, 20, 0, 49, [shirt, '#25382d']));
    box(-7, 15, 14, 16, 5, skin);
    oval(0, -2, 24, 27, hair);
    if (kind === 1) {
      for (let i = -2; i <= 2; i += 1) oval(i * 8, -20 + i * i, 9, 8, hair);
    }
    oval(-19, 7, 5, 7, skin);
    oval(19, 7, 5, 7, skin);
    oval(0, 5, 19, 22, gradient(-19, 0, 19, 16, [skin, skin, '#9b6249']));
    oval(-8, -14, 16, 7, hair, -0.45);
    oval(13, -11, 9, 5, hair, 0.65);
    const blink = (time + index * 0.83) % 4.6 > 4.47 ? 0.5 : 2.8;
    oval(-7, 4, 2, blink, '#2d2823');
    oval(7, 4, 2, blink, '#2d2823');
    oval(-11, 12, 4, 1.8, '#d55d5e66');
    oval(11, 12, 4, 1.8, '#d55d5e66');
    line(urgent ? [[-4, 16], [0, 14], [4, 16]] : [[-4, 14], [0, 16], [4, 14]], '#713f33', 1.4);
    if (kind === 2) {
      box(-14, 0, 12, 9, 3, '#63ac9a22', '#3b4135');
      box(2, 0, 12, 9, 3, '#63ac9a22', '#3b4135');
      line([[-2, 4], [2, 4]], '#3b4135');
    }
    ctx.restore();
  }

  function meter(x, y, w, ratio, tint) {
    box(x, y, w, 5, 3, '#081b1850');
    if (ratio > 0) box(x, y, w * Math.min(1, ratio), 5, 3, tint);
  }

  function ticket(slot, guest, available, plated, time) {
    const { x, y, w, h } = slot;
    if (!guest) {
      box(x, y, w, h, 13, '#263a3260', '#ffe7bb2e');
      if (available) text('Awaiting guest', x + w / 2, y + h / 2, 11, '#fff0d0bb', { align: 'center' });
      return;
    }
    const aim = plated === guest.code;
    const ratio = guest.left / guest.limit;
    const urgent = ratio < 0.27;
    const recipe = RECIPES[guest.code];
    shadow('#10211e9a', 7, 4, () => box(x, y, w, h, 13, aim ? '#347258' : '#234339', aim ? '#c7ef91' : '#f9d9a645'));
    ctx.save();
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 13); ctx.clip();
    oval(x + w / 2, y + 41, 49, 41, '#6e977136');
    guestPortrait(guest.portrait, x + w / 2, y + 39, time, urgent);
    box(x + 4, y + 78, w - 8, h - 82, 9, gradient(0, y + 78, 0, y + h, ['#fff1d1', '#ead6ad']));
    box(x + 13, y + 73, 17, 9, 2, '#b9824b', '#efca8f');
    text(recipe.name, x + w / 2, y + 96, 11, '#283b2c', { align: 'center', weight: 800 });
    recipe.items.forEach((id, index) => ingredient(id, x + w / 2 + (index - (recipe.items.length - 1) / 2) * 21, y + 118, 0.53));
    text(aim ? 'TAP TO SERVE' : STATIONS[recipe.station].toUpperCase(), x + w / 2, y + 140, 9, aim ? '#1e6647' : '#63543c', { align: 'center', weight: 850 });
    meter(x + 13, y + 152, w - 26, ratio, urgent ? '#c64a36' : '#56884d');
    ctx.restore();
  }

  function steam(x, y, time, color) {
    for (let i = 0; i < 4; i += 1) {
      const t = (time * 0.79 + i * 0.247) % 1;
      ctx.globalAlpha = (1 - t) * 0.28;
      const dx = Math.sin(t * 4 + i) * 9;
      oval(x + dx + (i - 1.5) * 6, y - t * 37, 3 + t * 8, 2 + t * 5, color, -0.45);
    }
    ctx.globalAlpha = 1;
  }

  function appliance(id, x, y, hot, time) {
    if (id === 'skillet') {
      line([[x + 24, y + 4], [x + 53, y - 13]], '#172825', 11);
      line([[x + 28, y + 1], [x + 52, y - 14]], '#92a297', 2);
      oval(x, y + 5, 36, 20, '#11201f');
      oval(x, y, 36, 20, gradient(0, y - 20, 0, y + 20, ['#bbc2ad', '#55675a', '#2c3933']));
      oval(x, y, 30, 15, '#1b2a28');
      if (hot) oval(x, y + 5, 25, 8, '#cf633b55');
    } else {
      box(x - 44, y - 21, 88, 49, 7, gradient(0, y - 21, 0, y + 28, ['#b6b397', '#677467', '#303d34']));
      box(x - 38, y - 14, 62, 34, 5, hot ? '#64342a' : '#1b2724');
      box(x - 34, y - 10, 54, 25, 4, hot ? '#bd6940' : '#263933');
      line([[x - 34, y - 11], [x + 20, y - 11]], '#f4d2a9b6', 2);
      oval(x + 34, y - 7, 5, 5, hot ? P.orange : '#a5b1a0');
      oval(x + 34, y + 9, 4, 4, '#2b3732');
    }
    if (hot) steam(x, y - 9, time, '#ffe4ac');
  }

  function stationTile(slot, id, station, burnWindow, time) {
    const { x, y, w, h } = slot;
    const { status, code, elapsed } = station;
    const ready = status === 'ready';
    const hot = status === 'cooking';
    const burnt = status === 'burnt';
    const tint = ready ? '#d7ec9c' : burnt ? '#ffab83' : P.gold;
    shadow('#181b1782', 7, 4, () => box(x, y, w, h, 12, gradient(0, y, 0, y + h, [
      ready ? '#4e6f46' : '#48534a', burnt ? '#472a23' : '#203832',
    ]), ready ? '#d0ed8e' : '#fbe4b551'));
    text(STATIONS[id], x + 12, y + 16, 13, P.cream);
    oval(x + w - 15, y + 16, 3, 3, ready || hot || burnt ? tint : '#8c9d86');
    appliance(id, x + w / 2, y + 62, hot || ready, time);
    if (code && !burnt) dish(code, x + w / 2 - (id === 'oven' ? 8 : 0), y + 61, id === 'oven' ? 0.31 : 0.36);
    if (burnt) oval(x + w / 2, y + 63, 23, 10, '#261c1a');
    if (hot || ready) meter(x + 12, y + 103, w - 24, ready ? 1 - elapsed / burnWindow : elapsed / RECIPES[code].seconds, tint);
    const label = { idle: 'TAP TO COOK', cooking: 'COOKING', ready: 'TAP TO PLATE', burnt: 'TAP TO CLEAN' }[status];
    text(label, x + w / 2, y + 119, 10, status === 'idle' ? '#e5d7ad' : tint, { align: 'center', weight: 820 });
  }

  function pantryTile(slot, id, selected) {
    const { x, y, w, h } = slot;
    shadow('#1d1e168c', 6, 4, () => box(x, y, w, h, 11, gradient(0, y, 0, y + h, [
      selected ? '#f2d893' : '#e0bd8c', selected ? '#c98d50' : '#8b5639',
    ]), selected ? '#ffebae' : '#ecc89aa0'));
    box(x + 5, y + 5, w - 10, h - 24, 8, gradient(0, y, 0, y + 65, [
      selected ? '#436c44' : '#543e2c', selected ? '#284d39' : '#352d23',
    ]));
    oval(x + w / 2, y + 44, 26, 10, '#160d0b37');
    ingredient(id, x + w / 2, y + 33, 1.36);
    if (selected) {
      oval(x + w - 15, y + 15, 6.5, 6.5, '#d4e88f');
      line([[x + w - 18, y + 15], [x + w - 16, y + 17], [x + w - 12, y + 13]], '#244733', 1.5);
    }
    text(INGREDIENTS[id].label, x + w / 2, y + 78, 11, '#fff2d4', { align: 'center', weight: 800 });
  }

  function board(game, time) {
    const level = LEVELS[game.level];
    box(0, 105, W, 224, 0, gradient(0, 105, 0, 329, ['#19382e6e', '#1e392cb0']));
    text('ORDER RAIL', 15, 122, 10, P.cream, { weight: 850 });
    text(`${game.arrived} / ${level.orders.length} arrivals`, 375, 122, 10, '#f7e6bebd', { align: 'right' });
    SLOTS.guests.forEach((slot, index) => ticket(slot, game.guests[index], index < level.seats, game.plate, time));
    box(0, 313, W, 10, 2, gradient(0, 313, 0, 323, ['#e2be87', '#795037']));
    box(0, 324, W, H - 324, 0, gradient(0, 324, 0, H, ['#314c3e', '#19382e', '#102923']));
    for (let row = 0; row < 8; row += 1) {
      const y = 332 + row * 47;
      line([[0, y], [W, y]], '#a5bd9821');
      for (let x = (row % 2) * 47; x < W; x += 94) line([[x, y], [x, y + 47]], '#a5bd981a');
    }
    text('COOKING LINE', 15, 340, 10, P.cream, { weight: 850 });
    if (game.plate) {
      dish(game.plate, 302, 340, 0.145, true);
      text('PLATED', 375, 340, 10, '#d7ec9c', { align: 'right' });
    }
    Object.keys(STATIONS).forEach((id, index) => stationTile(SLOTS.stations[index], id, game.stations[id], game.burnWindow, time));
    box(14, 500, 362, 44, 9, '#112b25ba', '#d7d5a342');
    text('PREP', 25, 523, 10, P.cream, { weight: 850 });
    if (!game.prep.length) text('Select ingredients below', 67, 523, 11, '#d8dbb8ba', { weight: 550 });
    game.prep.forEach((id, index) => ingredient(id, 76 + index * 31, 523, 0.66));
    if (game.prep.length || game.plate) text('CLEAR', 357, 523, 10, P.gold, { align: 'right', weight: 820 });
    Object.keys(INGREDIENTS).forEach((id, index) => pantryTile(SLOTS.pantry[index], id, game.prep.includes(id)));
  }

  function burst(x, y, tint, count) {
    if (motionReduced.matches) return;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 26 + Math.random() * 92;
      particles.push({ x, y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 35,
        tint, life: 0.46 + Math.random() * 0.36, size: 1.2 + Math.random() * 2.6 });
    }
  }

  function effects(event) {
    const { kind, seat, station, points, combo, ingredient: item } = event;
    if (kind === 'start') {
      particles.length = 0;
      popups.length = 0;
      shake = 0;
    } else if (kind === 'serve') {
      const x = SLOTS.guests[seat].x + 59;
      burst(x, 216, '#ffdb85', 21);
      burst(x, 212, '#b8e097', 12);
      popups.push({ x, y: 201, value: `+${points}`, extra: combo > 1 ? `${combo}× COMBO` : 'SERVED', life: 1.12 });
    } else if (kind === 'ready' || kind === 'burn' || kind === 'plate') {
      burst(station === 'oven' ? 288 : 102, 419, kind === 'burn' ? P.red : P.gold, 13);
      if (kind === 'burn') shake = 0.27;
    } else if (kind === 'prep') {
      const slot = SLOTS.pantry[Object.keys(INGREDIENTS).indexOf(item)];
      burst(slot.x + slot.w / 2, slot.y + 37, INGREDIENTS[item].tint, 7);
    } else if (kind === 'miss' || kind === 'error') shake = 0.23;
  }

  function drawEffects(dt) {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.dx * dt; p.y += p.dy * dt; p.dy += 130 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      oval(p.x, p.y, p.size, p.size * 0.66, p.tint, p.life * 5);
    }
    for (let i = popups.length - 1; i >= 0; i -= 1) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) { popups.splice(i, 1); continue; }
      p.y -= motionReduced.matches ? 0 : dt * 36;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      box(p.x - 46, p.y - 20, 92, 41, 9, '#152c25', '#f3d792');
      text(p.value, p.x, p.y - 6, 18, '#ffe098', { align: 'center', weight: 900 });
      text(p.extra, p.x, p.y + 11, 8.5, '#eef3b8', { align: 'center', weight: 850 });
    }
    ctx.globalAlpha = 1;
  }

  function draw(game, time, dt) {
    const title = game.phase === 'title';
    const phaseTime = motionReduced.matches ? 0 : title ? time : game.time;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    scenicLayer(title);
    if (title) {
      drawTitle(phaseTime);
      return;
    }
    ctx.save();
    shake = Math.max(0, shake - dt);
    if (shake && !motionReduced.matches) ctx.translate(Math.sin(time * 110) * shake * 14, 0);
    board(game, phaseTime);
    drawEffects(dt);
    ctx.restore();
  }

  return { draw, effects };
}
