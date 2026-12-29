import { HEIGHT, INGREDIENTS, PALETTES, STATIONS, WIDTH } from './config.js';

const INK = '#192d2a';
const CREAM = '#fff0ce';
const GOLD = '#ffce86';
const PEARLS = [[-36, 94], [-15, 100], [10, 98], [34, 91], [-28, 72], [-5, 79], [21, 75], [38, 65], [1, 56], [-43, 52]];
const TITLES = { rinse: 'Rinse', serve: 'Serve' };

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let clock = 0;
  let shake = 0;
  let particles = [];
  let popups = [];

  function linear(x1, y1, x2, y2, stops) {
    const gradient = ctx.createLinearGradient(x1, y1, x2, y2);
    stops.forEach(([at, color]) => gradient.addColorStop(at, color));
    return gradient;
  }

  function box(x, y, w, h, r, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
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

  function path(points, fill) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    points.slice(1).forEach(pair => ctx.lineTo(...pair));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function text(label, x, y, size, color = CREAM, weight = 700, align = 'left') {
    ctx.font = weight + ' ' + size + 'px system-ui, sans-serif';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(label, x, y);
  }

  function sparkle(x, y, r, color) {
    path([[x, y - r], [x + r * 0.25, y - r * 0.25], [x + r, y], [x + r * 0.25, y + r * 0.25],
      [x, y + r], [x - r * 0.25, y + r * 0.25], [x - r, y], [x - r * 0.25, y - r * 0.25]], color);
  }

  function pearl(x, y, radius, light, dark) {
    const shine = ctx.createRadialGradient(x - radius * 0.34, y - radius * 0.42, 0, x, y, radius);
    shine.addColorStop(0, light);
    shine.addColorStop(0.5, dark);
    shine.addColorStop(1, '#3d2737');
    oval(x, y, radius, radius, shine);
    oval(x - radius * 0.30, y - radius * 0.37, radius * 0.21, radius * 0.11, '#fff4dca0');
  }

  function background(palette) {
    ctx.fillStyle = linear(0, 0, WIDTH, HEIGHT, [[0, '#466b57'], [1, palette.deep]]);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (backdrop.complete && backdrop.naturalWidth) {
      const fit = Math.max(WIDTH / backdrop.naturalWidth, HEIGHT / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * fit;
      const h = backdrop.naturalHeight * fit;
      ctx.drawImage(backdrop, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    }
    ctx.fillStyle = linear(0, 0, 900, 700, [[0, '#122e2aff'], [0.55, '#173c36a8'], [1, palette.deep + 'a8']]);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = '#f6d4a51f';
    for (let x = 27; x < WIDTH; x += 48) ctx.fillRect(x, 0, 1, 550);
    box(24, 22, 1232, 676, 26, null, '#f0d8a242');
    box(35, 33, 1210, 654, 19, null, '#f0d8a218');
  }

  function windowScene(palette) {
    const x = 704, y = 96, w = 489, h = 372;
    ctx.save();
    ctx.shadowColor = '#0a221dcc';
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 15;
    box(x - 14, y - 14, w + 28, h + 28, [236, 236, 18, 18], '#132b26');
    ctx.restore();
    box(x - 8, y - 8, w + 16, h + 16, [230, 230, 13, 13], '#9e7950');
    ctx.save();
    box(x, y, w, h, [222, 222, 8, 8], linear(0, y, 0, y + h, [[0, palette.sky], [1, palette.horizon]]));
    ctx.clip();
    const sun = ctx.createRadialGradient(982, 226, 12, 982, 226, 136);
    sun.addColorStop(0, '#fff4cb');
    sun.addColorStop(0.42, '#fff4cb');
    sun.addColorStop(0.46, '#fff0b968');
    sun.addColorStop(1, '#fff0b900');
    oval(982, 226, 136, 136, sun);
    for (let i = 0; i < 8; i += 1) {
      const cx = 745 + ((i * 103 + clock * (2 + i % 3)) % 457);
      oval(cx, 190 + i * 17, 34 + i * 3, 2 + i % 3, '#fff1d65e');
    }
    ctx.beginPath();
    ctx.moveTo(676, 395);
    ctx.bezierCurveTo(784, 229, 894, 304, 966, 354);
    ctx.bezierCurveTo(1052, 408, 1084, 199, 1215, 277);
    ctx.lineTo(1215, 483);
    ctx.lineTo(676, 483);
    ctx.fillStyle = palette.hill;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(677, 432);
    ctx.bezierCurveTo(798, 316, 876, 350, 959, 405);
    ctx.bezierCurveTo(1080, 469, 1140, 329, 1210, 359);
    ctx.lineTo(1210, 481);
    ctx.lineTo(677, 481);
    ctx.fillStyle = palette.deep;
    ctx.fill();
    ctx.fillStyle = '#452f2866';
    ctx.fillRect(947, y, 6, h);
    ctx.fillRect(x, 294, w, 5);
    ctx.fillStyle = '#ffe7bf60';
    ctx.fillRect(946, y, 2, h);
    ctx.fillRect(x, 294, w, 1);
    path([[719, 269], [806, 131], [827, 118], [751, 276]], '#ffeec333');
    ctx.restore();
    box(x - 22, y + h - 3, w + 44, 17, 7, linear(0, 463, 0, 479, [[0, '#dbad73'], [1, '#76543f']]));
  }

  function lantern(x, y, scale, tint) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.fillStyle = '#cbb285';
    ctx.fillRect(-1, -120, 2, 84);
    const glow = ctx.createRadialGradient(0, 0, 8, 0, 0, 91);
    glow.addColorStop(0, tint + '76');
    glow.addColorStop(1, tint + '00');
    oval(0, 0, 91, 91, glow);
    oval(0, 0, 32, 37, linear(-30, 0, 30, 0, [[0, '#a6644e'], [0.43, tint], [1, '#c47652']]));
    oval(0, 0, 14, 34, '#fff2c13a');
    box(-15, -41, 30, 7, 2, '#794c3a');
    box(-15, 33, 30, 7, 2, '#794c3a');
    box(-2, 39, 4, 17, 1, tint);
    ctx.restore();
  }

  function leaves(x, y, flip) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(flip, 1);
    for (let i = 0; i < 6; i += 1) {
      ctx.save();
      ctx.rotate(-0.98 + i * 0.32);
      const reach = 65 + (i % 3) * 19;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(-37, -reach * 0.70, 0, -reach);
      ctx.quadraticCurveTo(25, -reach * 0.62, 0, 0);
      ctx.fillStyle = i % 2 ? '#94ab72' : '#527c5c';
      ctx.fill();
      ctx.strokeStyle = '#d7d69280';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(-7, -reach * 0.64, 0, -reach + 6);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function cup(x, y, scale, drink, tilt = 0) {
    const base = INGREDIENTS[drink.base];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.scale(scale, scale);

    ctx.save();
    ctx.translate(28, -95);
    ctx.rotate(0.24);
    box(-8, -60, 16, 132, 5, linear(-8, 0, 8, 0, [[0, '#f6b080'], [0.45, '#ffe4ae'], [1, '#cc754e']]));
    for (let i = 0; i < 6; i += 1) path([[-8, -52 + i * 17], [8, -59 + i * 17], [8, -52 + i * 17], [-8, -45 + i * 17]], '#b45b4860');
    ctx.restore();

    ctx.save();
    ctx.shadowColor = '#1b2224a8';
    ctx.shadowBlur = 13;
    ctx.shadowOffsetY = 12;
    ctx.beginPath();
    ctx.moveTo(-63, -60);
    ctx.lineTo(63, -60);
    ctx.lineTo(49, 108);
    ctx.quadraticCurveTo(46, 120, 0, 120);
    ctx.quadraticCurveTo(-46, 120, -49, 108);
    ctx.closePath();
    ctx.fillStyle = '#dbe5ca8f';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.clip();

    if (base) {
      ctx.fillStyle = linear(-54, -44, 52, 119, [[0, base.light], [0.63, base.color], [1, '#754154']]);
      ctx.fillRect(-67, -37, 134, 158);
      oval(0, -37, 64, 11, base.light);
      if (drink.toppings.includes('foam')) oval(0, -40, 64, 13, '#fff3d8');
    }
    if (drink.toppings.includes('jelly')) {
      for (let i = 0; i < 6; i += 1) box(-44 + (i * 17) % 84, 13 + (i * 21) % 56, 13, 11, 3, '#ffcc83', '#fff1aa');
    }
    if (drink.toppings.includes('pearls')) {
      PEARLS.forEach(([px, py], i) => pearl(px, py, 9 + i % 3, '#b47d73', '#604052'));
    }
    path([[-52, -53], [-41, -47], [-28, 104], [-39, 100]], '#fff9e750');
    path([[47, -52], [56, -55], [43, 103], [37, 106]], '#fff9e741');
    ctx.restore();

    oval(0, 9, 29, 29, '#fff1cd');
    oval(0, 9, 25, 25, '#274740');
    ctx.save();
    ctx.translate(0, 8);
    ctx.rotate(-0.24);
    oval(-5, -2, 6, 11, '#ead49b');
    ctx.rotate(0.94);
    oval(6, 0, 5, 10, '#a4c188');
    ctx.restore();
    box(-67, -65, 134, 17, 6, linear(0, -65, 0, -47, [[0, '#ffffe8'], [0.5, '#f2d7ab'], [1, '#bb8d6a']]));
    oval(0, -67, 61, 10, '#f9e6bd');
    ctx.restore();
  }

  function titleScene() {
    const y = 309 + Math.sin(clock * 2.3) * 9;
    oval(948, 624, 253, 40, '#122622bb');
    box(721, 549, 452, 64, 26, linear(0, 547, 0, 622, [[0, '#e6b381'], [0.27, '#b77956'], [1, '#6b3e3d']]));
    oval(947, 551, 225, 33, '#e4aa78');
    oval(947, 550, 213, 25, '#bf865c');
    oval(951, 550, 122, 17, '#73474b83');
    leaves(788, 553, 1);
    leaves(1101, 560, -1);
    cup(953, y, 1.82, { base: 'milk', toppings: ['pearls', 'jelly', 'foam'] }, -0.11);
    for (let i = 0; i < 14; i += 1) {
      const x = 733 + (i * 109) % 449;
      const py = 115 + ((i * 73 + clock * (6 + i % 4)) % 376);
      ctx.globalAlpha = 0.38 + 0.30 * Math.sin(clock * 2 + i);
      if (i % 3) oval(x, py, 2 + i % 3, 2 + i % 3, GOLD);
      else sparkle(x, py, 7 + i % 6, CREAM);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = linear(0, 0, 780, 0, [[0, '#142f2a28'], [0.62, '#12322b66'], [1, '#12322b00']]);
    ctx.fillRect(0, 36, 780, 646);
  }

  function ingredientIcon(id, x, y) {
    const item = INGREDIENTS[id];
    if (!item) {
      if (id === 'serve') {
        cup(x, y + 6, 0.27, { base: 'milk', toppings: ['pearls'] }, -0.16);
        sparkle(x + 28, y - 23, 9, '#ffe5aa');
      } else {
        box(x - 29, y + 5, 58, 26, [4, 4, 13, 13], '#78a799');
        oval(x, y + 6, 29, 8, '#b0d5bd');
        path([[x, y - 26], [x + 11, y - 10], [x + 8, y], [x - 8, y], [x - 11, y - 10]], '#baf2e3');
      }
      return;
    }
    if (item.kind === 'base') {
      box(x - 17, y - 30, 34, 13, 4, '#ffe2ac');
      box(x - 26, y - 22, 52, 59, 11, linear(x - 25, y, x + 26, y + 31, [[0, item.light], [1, item.color]]), '#fff5d17d');
      box(x - 18, y - 12, 4, 30, 2, '#fff5d286');
      oval(x + 2, y + 13, 11, 11, '#ffebbc99');
      path([[x + 2, y + 4], [x + 7, y + 12], [x + 2, y + 20], [x - 3, y + 12]], item.color);
    } else {
      box(x - 35, y + 7, 70, 30, [3, 3, 15, 15], linear(0, y + 6, 0, y + 38, [[0, '#f5ce99'], [1, '#936050']]));
      oval(x, y + 8, 35, 11, '#ffdcaa');
      for (let i = 0; i < 8; i += 1) {
        const px = x - 24 + (i % 4) * 15 + Math.floor(i / 4) * 4;
        const py = y - 7 + Math.floor(i / 4) * 12;
        if (id === 'pearls') pearl(px, py, 9, item.light, item.color);
        else box(px - 7, py - 7, 15, 14, id === 'jelly' ? 4 : 7, linear(px, py - 7, px, py + 7, [[0, item.light], [1, item.color]]), '#fff9d390');
      }
    }
  }

  function platform(station, index, state, hover) {
    const { x, y, id } = station;
    const enabled = !INGREDIENTS[id] || state.available.has(id);
    const active = hover === id || state.hop?.id === id || state.queue.some(move => move.id === id);
    const serving = id === 'serve';
    oval(x, 620, 68, 14, '#0a252285');
    box(x - 21, y + 13, 42, 614 - y, 7, linear(x - 22, 0, x + 22, 0, [[0, '#4b5543'], [0.48, '#8c7756'], [1, '#4b453c']]));
    box(x - 65, y, 130, 60, 11, linear(0, y, 0, y + 60, serving ? [[0, '#bd784d'], [1, '#663d38']] : [[0, '#435e51'], [1, '#1b3531']]));
    box(x - 68, y - 5, 136, 11, 5, active ? '#ffe3a1' : serving ? '#f7ab75' : '#a7ab79');
    ctx.globalAlpha = enabled ? 1 : 0.31;
    ingredientIcon(id, x, y - 44 - (active && enabled ? 3 : 0));
    text(INGREDIENTS[id]?.short ?? TITLES[id], x, y + 24, 17, CREAM, 800, 'center');
    text(String(index + 1), x, y + 46, 12, '#aed3b4', 700, 'center');
    ctx.globalAlpha = 1;
  }

  function barista(state) {
    const { x, z, hop } = state;
    const ground = hop ? hop.station.y : z;
    oval(x + 33, ground + 2, 26, 6, '#1929268c');
    ctx.save();
    ctx.translate(x + 35, z - 1 + Math.sin(clock * 4) * (hop ? 0 : 1.5));
    ctx.rotate(hop ? (hop.station.x > hop.fromX ? 0.15 : -0.15) : 0);
    oval(-11, -4, 13, 7, '#c58968');
    oval(11, -4, 13, 7, '#c58968');
    box(-22, -44, 44, 41, 15, linear(-22, 0, 22, 0, [[0, '#e6b88b'], [0.4, '#fff1ce'], [1, '#d4a87e']]));
    box(-15, -27, 30, 22, [4, 4, 10, 10], '#5a8975');
    ctx.save();
    ctx.rotate(-0.22);
    box(-19, -77, 15, 36, 8, '#f5d8a9');
    box(-15, -73, 7, 22, 4, '#e4a48e');
    ctx.restore();
    ctx.save();
    ctx.rotate(0.24);
    box(7, -77, 15, 36, 8, '#fae4bd');
    box(11, -73, 7, 22, 4, '#e4a48e');
    ctx.restore();
    oval(0, -44, 26, 21, '#ffe4b7');
    oval(-9, -45, 2.7, 3.8, INK);
    oval(9, -45, 2.7, 3.8, INK);
    oval(-14, -39, 4, 2, '#e9a38a');
    oval(14, -39, 4, 2, '#e9a38a');
    oval(0, -39, 2.4, 2.1, '#855650');
    ctx.restore();
  }

  function playScene(state, hover) {
    ctx.fillStyle = linear(0, 410, 0, HEIGHT, [[0, '#13342c00'], [0.62, '#1a4037'], [1, '#182d2c']]);
    ctx.fillRect(0, 410, WIDTH, HEIGHT - 410);
    box(47, 612, 1186, 36, 10, linear(0, 612, 0, 650, [[0, '#ab8a61'], [0.25, '#765c47'], [1, '#4a3b34']]));
    box(55, 614, 1170, 2, 1, '#dfb585');
    STATIONS.forEach((station, index) => platform(station, index, state, hover));
    barista(state);
    box(1020, 147, 163, 193, 21, '#163d37');
    box(1031, 158, 141, 171, 15, null, '#95b39a62');
    text('YOUR CUP', 1102, 178, 14, '#bed4b5', 800, 'center');
    cup(1103, 243, 0.47, state.cup, -0.075);
    text(state.cup.base || state.cup.toppings.length ? 'In the making' : 'Empty cup', 1102, 310, 14, CREAM, 650, 'center');
    text('TAP STATIONS  /  KEYS 1–8', 68, 674, 15, '#b9d0b5', 750);
    text('SELECT A TICKET  ·  MATCH THE CUP  ·  SERVE', 1210, 674, 15, '#b9d0b5', 750, 'right');
  }

  function event(type, data) {
    if (type === 'start') {
      particles = [];
      popups = [];
      shake = 0;
      return;
    }
    if (!data) return;
    if (['serve', 'miss', 'base', 'topping', 'rinse'].includes(type)) {
      const amount = type === 'serve' ? 28 : type === 'miss' ? 13 : 9;
      const color = type === 'miss' ? '#ff9d89' : INGREDIENTS[data.part]?.light ?? GOLD;
      if (!reduced.matches) {
        for (let i = 0; i < amount; i += 1) {
          const angle = Math.random() * Math.PI * 2;
          const speed = 30 + Math.random() * 175;
          particles.push({ ...data, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 56,
            color, size: 2 + Math.random() * 5, age: 0, life: 0.38 + Math.random() * 0.49, star: i % 4 === 0 });
        }
      }
      if (type === 'serve' || type === 'miss') {
        shake = reduced.matches ? 0 : type === 'serve' ? 4 : 8;
      }
    }
    if (['serve', 'miss', 'notice'].includes(type)) {
      popups.push({ ...data, x: Math.max(116, Math.min(1164, data.x)), age: 0, life: 1.15, type });
    }
  }

  function effects(dt) {
    particles = particles.filter(particle => particle.age < particle.life);
    for (const particle of particles) {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += dt * 180;
      ctx.globalAlpha = Math.max(0, 1 - particle.age / particle.life);
      if (particle.star) sparkle(particle.x, particle.y, particle.size, particle.color);
      else oval(particle.x, particle.y, particle.size, particle.size, particle.color);
    }
    popups = popups.filter(popup => popup.age < popup.life);
    for (const popup of popups) {
      popup.age += dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, (popup.life - popup.age) * 3));
      const y = popup.y - 38 * popup.age;
      const w = Math.max(115, popup.label.length * 10 + 24);
      box(popup.x - w / 2, y - 18, w, 36, 18, '#173a33', popup.type === 'miss' ? '#ff9d89' : GOLD);
      text(popup.label, popup.x, y, 17, popup.type === 'miss' ? '#ffb29d' : GOLD, 850, 'center');
    }
    ctx.globalAlpha = 1;
  }

  function draw(state, paletteName, dt, hover) {
    const palette = PALETTES[paletteName];
    const motionTime = reduced.matches || state.phase === 'paused' ? 0 : dt;
    clock += motionTime;
    shake = Math.max(0, shake - dt * 28);
    ctx.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / HEIGHT, 0, 0);
    background(palette);
    ctx.save();
    if (shake) ctx.translate(Math.sin(clock * 97) * shake, Math.cos(clock * 82) * shake / 2);
    windowScene(palette);
    lantern(753, 125, 0.69, palette.glow);
    lantern(1172, 117, 0.87, palette.glow);
    if (state.phase === 'ready') titleScene();
    else playScene(state, hover);
    effects(state.phase === 'paused' ? 0 : dt);
    ctx.restore();
  }

  return { draw, event };
}

export function stationAt(x, y) {
  return STATIONS.find(station => Math.abs(station.x - x) < 73 && y >= station.y - 85 && y <= station.y + 61)?.id;
}
