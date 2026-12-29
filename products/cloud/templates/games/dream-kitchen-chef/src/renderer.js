import { HEIGHT, LAYOUT, RECIPES, WIDTH } from './config.js';

const INK = '#30251d';
const CREAM = '#fff0cf';
const GOLD = '#ffc67e';
const MINT = '#a7e9ab';
const RED = '#ff8978';
const FONT = 'system-ui, sans-serif';
const SERIF = 'Georgia, serif';

export function hitTest(x, y, state) {
  const areas = [['guests', 'serve'], ['grill', 'plate'], ['pass', 'discard'], ['ingredients', 'cook']];
  for (const [area, type] of areas) {
    const cells = area === 'pass' ? LAYOUT.pass.slice(0, state.pass.length) : LAYOUT[area];
    const index = cells.findIndex(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    if (index >= 0) return { type, index };
  }
  return null;
}

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backdrop = document.createElement('canvas');
  backdrop.width = WIDTH;
  backdrop.height = HEIGHT;
  const screen = ctx;
  let q = ctx;
  let themeCache;
  let imageReady = false;
  const image = new Image();
  image.onload = () => { imageReady = true; themeCache = null; };
  image.src = './assets/bg.jpg';
  let time = 0;
  let shake = 0;
  let warning = null;
  let particles = [];
  let popups = [];

  function round(x, y, w, h, r, fill, stroke, line = 1) {
    q.beginPath();
    q.roundRect(x, y, w, h, r);
    if (fill) { q.fillStyle = fill; q.fill(); }
    if (stroke) { q.strokeStyle = stroke; q.lineWidth = line; q.stroke(); }
  }

  function oval(x, y, rx, ry, fill, angle = 0) {
    q.beginPath();
    q.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
    q.fillStyle = fill;
    q.fill();
  }

  function gradient(y, h, ...colors) {
    const fill = q.createLinearGradient(0, y, 0, y + h);
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
    return fill;
  }

  function glow(x, y, radius, color) {
    const fill = q.createRadialGradient(x, y, 0, x, y, radius);
    fill.addColorStop(0, color);
    fill.addColorStop(1, 'transparent');
    oval(x, y, radius, radius, fill);
  }

  function label(value, x, y, size, color = CREAM, options = {}) {
    const { align = 'left', weight = 700, family = FONT } = options;
    q.font = `${weight} ${size}px ${family}`;
    q.textAlign = align;
    q.textBaseline = 'middle';
    q.fillStyle = color;
    q.fillText(value, x, y);
  }

  function line(x, y, x2, y2, color, width = 1) {
    q.beginPath();
    q.moveTo(x, y);
    q.lineTo(x2, y2);
    q.strokeStyle = color;
    q.lineWidth = width;
    q.lineCap = 'round';
    q.stroke();
  }

  function kitchen(theme) {
    if (themeCache === theme) return;
    themeCache = theme;
    q = backdrop.getContext('2d');
    q.fillStyle = gradient(0, HEIGHT, theme.shade, theme.wall, '#201515');
    q.fillRect(0, 0, WIDTH, HEIGHT);
    if (imageReady) {
      const scale = Math.max(WIDTH / image.width, HEIGHT / image.height);
      const w = image.width * scale;
      const h = image.height * scale;
      q.globalAlpha = 0.42;
      q.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
      q.globalAlpha = 1;
    }
    q.fillStyle = gradient(0, 352, '#101619e8', '#171e1a22', '#211713df');
    q.fillRect(0, 0, WIDTH, 352);
    for (const x of [118, 426, 734, 1042]) {
      round(x, 36, 206, 270, [103, 103, 9, 9], '#13191a92', theme.trim + '61', 3);
      q.save();
      q.clip();
      glow(x + 115, 121, 165, theme.light + '60');
      line(x + 103, 46, x + 103, 285, theme.trim + '55', 4);
      line(x, 133, x + 206, 133, theme.trim + '55', 4);
      for (let i = 0; i < 13; i++) {
        const point = (i * 43 + x) % 196;
        oval(x + point, 55 + (i * 29) % 176, 2 + i % 4, 2 + i % 4, theme.light + '57');
      }
      q.restore();
    }
    for (const x of [57, 635, 1223]) {
      line(x, 0, x, 71, '#140e0b', 3);
      glow(x, 94, 75, theme.light + '89');
      oval(x, 91, 24, 10, '#4b2e23');
      oval(x, 95, 17, 6, theme.light);
      oval(x, 96, 8, 3, CREAM);
    }
    round(-20, 307, 1320, 32, 7, gradient(307, 32, '#e2a271', '#996142', '#4a2b24'));
    round(-20, 337, 1320, 244, 5, gradient(337, 244, theme.wall, theme.shade));
    for (let y = 345; y < 572; y += 42) {
      line(0, y, WIDTH, y, '#11171575', 2);
      for (let x = y % 84 ? -40 : 0; x < WIDTH; x += 82) {
        line(x, y, x, y + 42, '#10171662', 2);
        line(x + 2, y + 3, x + 77, y + 3, theme.tile + 'b5');
      }
    }
    round(-20, 545, 1320, 200, 12, gradient(545, 175, '#c88a59', '#744832', '#3d271f'));
    round(-12, 545, 1304, 9, 4, '#ebae76');
    for (let i = 0; i < 42; i++) {
      const x = (i * 137) % 1280;
      const y = 558 + (i * 23) % 160;
      line(x, y, x + 52 + i % 50, y + 1, i % 2 ? '#f6ba7b1e' : '#2e171b36', 2);
    }
    q = screen;
  }

  function leaf(x, y, angle, size, color = '#79a547') {
    oval(x, y, size, size * 0.42, color, angle);
    q.save();
    q.translate(x, y);
    q.rotate(angle);
    line(-size * 0.68, 0, size * 0.72, 0, '#d9e9a058');
    q.restore();
  }

  function food(id, x, y, scale = 1, raw = false) {
    const recipe = RECIPES[id];
    if (!recipe) return;
    q.save();
    q.translate(x, y);
    q.scale(scale, scale);
    const fill = gradient(-29, 58, raw ? '#ffbe9b' : recipe.light, recipe.color, recipe.dark);
    oval(0, 19, 39, 13, '#24171255');
    if (id === 'tomato') {
      for (const [px, py, size] of [[-20, 3, 20], [12, -9, 23], [26, 12, 15]]) {
        oval(px, py + 4, size, size * 0.74, recipe.dark);
        oval(px, py, size, size * 0.72, fill);
        oval(px - 4, py - 6, size * 0.5, size * 0.22, '#ffb58c83', -0.2);
        leaf(px - 1, py - 10, -0.5, size * 0.47);
        leaf(px + 5, py - 10, 0.4, size * 0.4, '#416a33');
      }
    } else if (id === 'skewer') {
      line(-43, 25, 44, -23, '#eeb976', 5);
      for (const [px, py] of [[-22, 12], [0, 0], [22, -12]]) {
        q.save(); q.translate(px, py); q.rotate(-0.35);
        round(-14, -12, 28, 24, 6, fill, recipe.dark, 2);
        line(-8, -6, 7, -6, '#ffdc966c', 3);
        line(-4, -7, -4, 8, '#6338238c', 2);
        q.restore();
      }
    } else if (id === 'rice' || id === 'taco' || id === 'pepper' || id === 'steak') {
      const outlines = {
        rice: [[-32, 15], [-23, -8, -12, -25, 0, -28], [14, -27, 32, 5, 32, 15], [27, 28, -27, 28, -32, 15]],
        taco: [[-40, 11], [-31, -27, 14, -39, 36, -12], [48, 2, 30, 17, 19, 21], [-3, 24, -30, 33, -40, 11]],
        pepper: [[-40, 22], [-14, 20, -8, -18, 19, -18], [53, -18, 40, 13, 21, 19], [5, 28, -25, 32, -40, 22]],
        steak: [[-40, 5], [-38, -12, -19, -28, -2, -24], [15, -17, 23, -26, 37, -15], [47, -6, 35, 12, 24, 20], [4, 34, -43, 28, -40, 5]],
      };
      q.beginPath();
      q.moveTo(...outlines[id][0]);
      outlines[id].slice(1).forEach(curve => q.bezierCurveTo(...curve));
      q.closePath();
      q.fillStyle = fill; q.fill();
      q.strokeStyle = recipe.dark; q.lineWidth = 2.5; q.stroke();
      if (id === 'steak') {
        for (let i = 0; i < 4; i++) line(-23 + i * 14, -10, -16 + i * 14, 14, raw ? '#ffd4ac66' : '#512823bb', 3);
        leaf(5, -10, -0.55, 16);
        leaf(17, -13, 0.28, 9, '#b7cb69');
      }
      if (id === 'rice') {
        round(-12, 6, 24, 19, 4, '#283d34');
        for (let i = 0; i < 15; i++) oval((i * 11) % 45 - 22, (i * 7) % 24 - 15, 2, 1, '#fff5d6');
      }
      if (id === 'taco') {
        for (let i = 0; i < 8; i++) {
          const px = -29 + i * 8;
          leaf(px, -3 - Math.sin(i / 2.4) * 16, i % 2 ? 0.7 : -0.6, 8);
          oval(px + 1, 2 - Math.sin(i / 2.4) * 16, 4, 3, i % 2 ? '#ef8351' : '#8c462e');
        }
      }
      if (id === 'pepper') {
        line(30, -12, 40, -24, '#b9ce69', 4);
        line(-17, 18, 16, -4, '#f0f2af65', 3);
      }
    } else {
      q.rotate(-0.29);
      round(-35, -18, 70, 39, id === 'corn' ? 17 : 8, fill, recipe.dark, 2);
      if (id === 'corn') {
        for (let row = 0; row < 4; row++) {
          for (let col = 0; col < 8; col++) oval(-25 + col * 7, -10 + row * 7, 3, 2.7, row % 2 ? '#ffce52' : '#ffe391');
        }
        leaf(-31, 10, 0.36, 17, '#7a9d47');
      } else {
        for (let i = 0; i < 5; i++) line(-24 + i * 11, -10, -19 + i * 11, 10, id === 'salmon' ? '#ffd4a8ad' : '#9953238d', 2.5);
        leaf(20, -5, -0.5, 13, '#7d9f4a');
      }
    }
    q.restore();
  }

  function dish(id, x, y, scale = 1) {
    oval(x, y + 9 * scale, 47 * scale, 24 * scale, '#130c0a76');
    oval(x, y, 48 * scale, 27 * scale, gradient(y - 27 * scale, 54 * scale, '#fff8dd', '#b8c1a7', '#fce7ba'));
    oval(x, y, 37 * scale, 20 * scale, '#899c865b');
    oval(x, y - 2 * scale, 33 * scale, 16 * scale, '#ffefc9');
    if (id) food(id, x, y - 5 * scale, scale * 0.73);
  }

  const faces = [
    ['#bb7957', '#2a201e', '#528175'], ['#f2bc93', '#4a2c23', '#b65b48'],
    ['#92563d', '#201c22', '#766590'], ['#e4a16b', '#613929', '#c28843'],
    ['#f4c5a4', '#30292c', '#55768c'], ['#a36a56', '#281e26', '#a85867'],
  ];

  function portrait(id, x, y, size) {
    const [skin, hair, shirt] = faces[id % faces.length];
    q.save(); q.translate(x, y); q.scale(size, size);
    oval(0, 0, 29, 29, '#ae7b4c45');
    oval(0, 17, 23, 10, shirt);
    oval(0, -4, 16, 18, hair);
    oval(0, 0, 13, 14, skin);
    oval(-8, -8, 10, 4, hair, -0.52);
    oval(6, -10, 10, 4, hair, 0.55);
    oval(-5, 0, 1.3, 1.7, INK);
    oval(5, 0, 1.3, 1.7, INK);
    oval(0, 7, 3, 1.2, '#7e4639');
    q.restore();
  }

  function guestCard(guest, index, state) {
    const { x, y, w, h } = LAYOUT.guests[index];
    if (!guest) {
      round(x, y + 13, w, h - 13, 18, '#141a1ab5', '#fff0cf45');
      label('Table ' + (index + 1), x + w / 2, y + 70, 21, '#e7d4b4', { align: 'center', family: SERIF });
      label('Available', x + w / 2, y + 96, 15, '#b4ad97', { align: 'center', weight: 500 });
      return;
    }
    const ratio = Math.max(0, guest.remaining / guest.patience);
    const jump = reducedMotion ? 0 : 16 * Math.max(0, 1 - (state.elapsed - guest.entered) * 5) ** 2;
    const top = y - jump;
    round(x + 2, top + 8, w, h, 17, '#140e0b8c');
    const canServe = guest.order.some(recipe => state.pass.includes(recipe));
    if (canServe) round(x - 4, top - 4, w + 8, h + 8, 21, '#bee09767');
    round(x, top, w, h, 17, gradient(top, h, '#fff2d8', '#e8cb9e'), canServe ? '#daeea0' : '#ffe7bb', 2);
    portrait(guest.id, x + 36, top + 37, 0.88);
    label('TABLE ' + (index + 1), x + 67, top + 28, 13, '#78533b');
    const single = guest.order.length === 1;
    label(single ? RECIPES[guest.order[0]].name : guest.order.length + ' dishes', x + 67, top + 48, 21, INK, { family: SERIF });
    guest.order.forEach((id, slot) => dish(id, x + w / 2 + (slot - (guest.order.length - 1) / 2) * 70, top + 88, 0.66));
    round(x + 16, top + h - 19, w - 32, 8, 4, '#a984674d');
    if (ratio > 0) round(x + 16, top + h - 19, (w - 32) * ratio, 8, 4, ratio < 0.28 ? '#c94f37' : ratio < 0.55 ? '#d08237' : '#588454');
  }

  function steam(x, y, seed) {
    if (reducedMotion) return;
    for (let i = 0; i < 3; i++) {
      const rise = (time * 26 + i * 16 + seed * 9) % 51;
      const drift = Math.sin(time * 2 + i * 1.8) * 9;
      oval(x + drift + (i - 1) * 15, y - rise, 5 + rise * 0.16, 3 + rise * 0.21,
        `rgba(255,238,204,${(1 - rise / 51) * 0.26})`, 0.55);
    }
  }

  function station(x, w, name, detail, theme) {
    round(x + 2, 358, w, 173, 20, '#120d0c99');
    round(x, 348, w, 179, 18, gradient(348, 179, '#3c3e37', '#212725', '#151c1c'), theme.trim + '83', 2);
    label(name, x + 17, 369, 16, CREAM);
    label(detail, x + w - 15, 369, 15, '#cabda0', { align: 'right', weight: 500 });
  }

  function grillSlot(r, item, index) {
    const { x, y, w, h } = r;
    round(x, y, w, h, 11, gradient(y, h, '#151a1b', '#2e3330'), '#dfc6a049');
    for (let i = 1; i < 10; i++) {
      const px = x + i * w / 10;
      line(px, y + 9, px, y + h - 34, '#66645a80', 3);
      line(px + 2, y + 9, px + 2, y + h - 34, '#0d1214', 2);
    }
    const center = x + w / 2;
    if (item) {
      const ready = item.status === 'ready';
      const burnt = item.status === 'burnt';
      const amount = burnt ? 0 : ready ? 1 - (item.age - item.duration) / item.hold : item.age / item.duration;
      const color = burnt ? RED : ready ? MINT : GOLD;
      if (!burnt) glow(center, y + 57, 59, ready ? '#ffc87546' : '#f469243c');
      if (burnt) q.filter = 'brightness(0.37) saturate(0.45)';
      food(item.recipe, center, y + 52, 1.06, !ready && !burnt);
      q.filter = 'none';
      steam(center, y + 42, index);
      round(x + 11, y + h - 11, w - 22, 4, 2, '#ede4c82c');
      if (amount > 0) round(x + 11, y + h - 11, (w - 22) * Math.min(1, amount), 4, 2, color);
      label(burnt ? 'Tap to clear' : ready ? 'Tap to plate' : 'Cooking', center, y + h - 23, 17, color, { align: 'center' });
    } else {
      label('Burner ' + (index + 1), center, y + h - 23, 17, '#ddd0b3', { align: 'center' });
    }
  }

  function playfield(state) {
    const { theme } = state;
    state.guests.forEach((guest, index) => guestCard(guest, index, state));
    station(68, 482, '01  GRILL', 'Tap when ready', theme);
    station(587, 634, '02  PLATING RACK', 'Tap an extra plate to discard', theme);
    LAYOUT.grill.forEach((r, i) => grillSlot(r, state.grill[i], i));
    LAYOUT.pass.forEach(({ x, y, w, h }, i) => {
      const active = i < state.pass.length;
      round(x, y, w, h, 11, active ? '#141c1bd9' : '#141b1c62', '#e7c99736');
      if (active) dish(state.pass[i], x + w / 2, y + 61, 0.99);
      label(active ? (RECIPES[state.pass[i]]?.name ?? 'Empty plate') : 'Rack upgrade', x + w / 2, y + 111,
        15, active ? CREAM : '#b5ab93', { align: 'center', weight: 600 });
    });
    theme.menu.forEach((id, i) => {
      const { x, y, w, h } = LAYOUT.ingredients[i];
      round(x, y + 5, w, h, 13, '#2c1c17a8');
      round(x, y, w, h, 13, gradient(y, h, '#f1d7ad', '#c99a6a'), '#ffe0ac', 2);
      round(x + 8, y + 8, 78, h - 16, 9, '#9a634943');
      food(id, x + 48, y + 50, 0.81, true);
      label(RECIPES[id].raw, x + 96, y + 44, 19, INK, { family: SERIF });
      label(RECIPES[id].time.toFixed(1) + 's base', x + 96, y + 69, 14, '#6c4830', { weight: 600 });
    });
    const matched = state.guests.some(guest => guest && guest.order.some(recipe => state.pass.includes(recipe)));
    const ready = state.grill.some(item => item?.status === 'ready');
    const guidance = matched ? ['Dish ready to serve', 'Tap the highlighted guest ticket']
      : ready ? ['Dish ready to plate', 'Tap the burner to move it to the rack']
      : ['Cook  /  Plate  /  Serve', 'Tap a raw ingredient to start a burner'];
    label('SERVICE FLOW', 763, 600, 14, GOLD);
    label(guidance[0], 763, 632, 27, CREAM, { family: SERIF });
    label(guidance[1], 763, 660, 17, '#f3d1ae', { weight: 500 });
  }

  function titleArt(theme) {
    const shift = reducedMotion ? 0 : Math.sin(time * 1.15) * 5;
    const floor = q.createLinearGradient(0, 0, WIDTH, HEIGHT);
    floor.addColorStop(0, '#132320ea');
    floor.addColorStop(0.45, '#1825219e');
    floor.addColorStop(1, '#23160e13');
    q.fillStyle = floor; q.fillRect(0, 0, WIDTH, HEIGHT);
    const portraitLayout = window.innerHeight > window.innerWidth;
    glow(portraitLayout ? 640 : 972, 359, 320, theme.light + '49');
    q.save();
    if (portraitLayout) {
      q.translate(640, 437);
      q.scale(1.32, 1.32);
      q.translate(-957, -450);
    }
    q.save();
    q.translate(957, 450 + shift);
    q.rotate(-0.12);
    round(-238, -142, 476, 294, 49, '#1e1210a8');
    round(-241, -155, 482, 294, 49, gradient(-155, 294, '#e2b17a', '#9a5d3b', '#623c2d'), '#e7b581', 3);
    round(-222, -137, 444, 258, 39, gradient(-137, 258, '#664335', '#aa734b'), '#efbb804e', 3);
    for (let i = 0; i < 9; i++) line(-207, -120 + i * 27, 204, -114 + i * 27, '#f0c28a31', 2);
    q.rotate(0.09);
    oval(0, 10, 184, 105, '#251712a1');
    oval(0, -2, 183, 107, gradient(-109, 214, '#fff2d1', '#d8b68b', '#856e54'));
    oval(0, -13, 180, 104, gradient(-117, 208, '#fff7df', '#e6cfaa', '#fff0c7'));
    oval(0, -13, 150, 84, '#8a8c6959');
    oval(0, -16, 142, 76, gradient(-89, 155, '#e9d8ac', '#fff0cc'));
    for (let i = 0; i < 16; i++) {
      const a = i * 2.399;
      const r = 20 + (i * 11) % 106;
      leaf(Math.cos(a) * r, Math.sin(a) * r * 0.58, a, 7 + i % 4, '#718e4c');
    }
    food(theme.menu[2], -74, 20, 0.95);
    food(theme.menu[1], 72, 10, 1.17);
    food(theme.menu[0], -12, -22, 2.04);
    leaf(27, -36, -0.5, 25, '#688c40');
    leaf(29, -53, 0.6, 19, '#a8b957');
    leaf(45, -48, -0.35, 17, '#496f3d');
    steam(-28, -33, 1);
    steam(59, -20, 3);
    q.restore();

    q.save();
    q.translate(1094, 210 + shift * 0.36);
    q.rotate(0.1);
    round(-93, -42, 186, 89, 12, '#24150b86');
    round(-96, -48, 186, 89, 12, gradient(-48, 89, '#fff2d0', '#d8af81'));
    line(-79, -20, 72, -20, '#ad7e58', 1);
    label('TODAY’S SPECIAL', -77, -32, 12, '#77563d');
    label(RECIPES[theme.menu[0]].name, -77, 6, 19, INK, { family: SERIF });
    q.restore();

    if (!reducedMotion) {
      for (let i = 0; i < 19; i++) {
        const x = 680 + (i * 53) % 551 + Math.sin(time + i) * 9;
        const y = 151 + ((i * 37 - time * 18) % 437 + 437) % 437;
        oval(x, y, 1.2 + i % 3, 1.2 + i % 3, i % 3 ? '#ffdb9d82' : '#fff1c8');
      }
    }
    q.restore();
  }

  function event(name, data = {}) {
    const { index = 0, amount, tip, combo, area, message } = data;
    const zone = area ?? ({ arrival: 'guests', serve: 'guests', partial: 'guests', miss: 'guests', cook: 'grill', ready: 'grill', burn: 'grill', plate: 'pass' })[name];
    const r = LAYOUT[zone]?.[index];
    if (name === 'reject') warning = { message, life: 1.7 };
    if (!r) return;
    const x = r.x + r.w / 2;
    const y = r.y + r.h / 2;
    const color = ['burn', 'miss'].includes(name) ? RED : name === 'ready' ? MINT : GOLD;
    const captions = {
      serve: tip ? `+${amount}  ·  +${tip} tip${combo > 1 ? `  ·  ×${combo}` : ''}` : `+${amount}`,
      partial: `+${amount}`, miss: 'Guest left', burn: 'Burnt', ready: 'Ready!',
    };
    if (captions[name]) popups.push({ x, y, color, text: captions[name], life: 1.3 });
    if (reducedMotion || !['cook', 'ready', 'plate', 'serve', 'burn', 'miss'].includes(name)) return;
    if (['serve', 'burn', 'miss'].includes(name)) shake = name === 'serve' ? 3 : 6;
    const count = name === 'serve' ? 23 : 9;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 35 + Math.random() * 118;
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 46,
        life: 0.34 + Math.random() * 0.56, size: 2 + Math.random() * 4, color });
    }
  }

  function effects(dt) {
    particles = particles.filter(p => p.life > 0);
    for (const p of particles) {
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += dt * 160;
      q.globalAlpha = Math.max(0, Math.min(1, p.life * 2));
      oval(p.x, p.y, p.size, p.size * 0.72, p.color);
    }
    popups = popups.filter(p => p.life > 0);
    for (const p of popups) {
      p.life -= dt;
      if (!reducedMotion) p.y -= 40 * dt;
      q.globalAlpha = Math.max(0, Math.min(1, p.life * 3));
      q.shadowColor = '#160f10'; q.shadowBlur = 5;
      label(p.text, p.x, p.y, 25, p.color, { align: 'center', weight: 850 });
      q.shadowBlur = 0;
    }
    q.globalAlpha = 1;
    if (warning && warning.life > 0) {
      warning.life -= dt;
      round(440, 83, 400, 41, 18, '#241d19ef');
      label(warning.message, 640, 104, 18, CREAM, { align: 'center' });
    }
  }

  function draw(state, dt, hover) {
    time += dt;
    kitchen(state.theme);
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width; canvas.height = height;
    }
    q.setTransform(width / WIDTH, 0, 0, height / HEIGHT, 0, 0);
    q.drawImage(backdrop, 0, 0);
    if (state.phase === 'title') {
      titleArt(state.theme);
      return;
    }
    q.save();
    if (shake > 0) {
      q.translate(Math.sin(time * 90) * shake, Math.cos(time * 77) * shake * 0.62);
      shake = Math.max(0, shake - dt * 25);
    }
    playfield(state);
    if (hover && state.phase === 'playing') {
      const area = { serve: 'guests', plate: 'grill', discard: 'pass', cook: 'ingredients' }[hover.type];
      const r = LAYOUT[area][hover.index];
      round(r.x, r.y, r.w, r.h, 13, '#fff2cd13', '#ffe1a995', 2);
    }
    effects(dt);
    q.restore();
  }

  function clear() {
    particles = []; popups = []; warning = null; shake = 0;
  }

  return { draw, event, clear };
}
