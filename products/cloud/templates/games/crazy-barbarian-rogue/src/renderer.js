import { WORLD, PALETTE, ENEMIES, LOOT, STAGES } from './config.js';

const { width: W, height: H, left, right, top, bottom } = WORLD;
const TAU = Math.PI * 2;
const INK = '#141b20';

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const photo = new Image();
  photo.src = './assets/bg.jpg';
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const particles = [], ribbons = [], labels = [];
  let clock = 0, shake = 0, hurt = 0, cue = null, floor = null, floorStage = -1;

  const linear = (x0, y0, x1, y1, colors, surface = ctx) => {
    const gradient = surface.createLinearGradient(x0, y0, x1, y1);
    colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
    return gradient;
  };

  function oval(x, y, rx, ry, fill, stroke, weight = 1, surface = ctx) {
    surface.beginPath();
    surface.ellipse(x, y, rx, ry, 0, 0, TAU);
    if (fill) { surface.fillStyle = fill; surface.fill(); }
    if (stroke) { surface.strokeStyle = stroke; surface.lineWidth = weight; surface.stroke(); }
  }

  function poly(points, fill, stroke = null, weight = 1, surface = ctx) {
    surface.beginPath();
    surface.moveTo(...points[0]);
    for (const point of points.slice(1)) surface.lineTo(...point);
    surface.closePath();
    paint(fill, stroke, weight, surface);
  }

  function paint(fill, stroke, weight = 1, surface = ctx) {
    if (fill) { surface.fillStyle = fill; surface.fill(); }
    if (stroke) {
      surface.lineJoin = 'round'; surface.strokeStyle = stroke; surface.lineWidth = weight; surface.stroke();
    }
  }

  function path(draw, fill, stroke, weight = 1) {
    ctx.beginPath();
    draw(ctx);
    paint(fill, stroke, weight);
  }

  function glow(x, y, radius, color, surface = ctx) {
    const gradient = surface.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, 'transparent');
    surface.fillStyle = gradient;
    surface.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  function glyph(x, y, size, color, surface = ctx) {
    poly([[x, y - size], [x + size * .64, y], [x, y + size], [x - size * .64, y]], null, color, 1, surface);
  }

  function background(title) {
    ctx.fillStyle = linear(0, 0, W, H, ['#263231', '#254044', '#111a20']);
    ctx.fillRect(0, 0, W, H);
    if (photo.complete && photo.naturalWidth) {
      const scale = Math.max(W / photo.naturalWidth, H / photo.naturalHeight);
      const width = photo.naturalWidth * scale;
      const height = photo.naturalHeight * scale;
      ctx.drawImage(photo, (W - width) * (title ? .56 : .5), (H - height) / 2, width, height);
    }
    ctx.fillStyle = title
      ? linear(0, 0, 0, H, ['#071013cc', '#101b2460', '#10212012', '#0b1510b0'])
      : '#0b1818a0';
    ctx.fillRect(0, 0, W, H);
    const vignette = ctx.createRadialGradient(W / 2, H * .5, W * .25, W / 2, H * .5, H * .6);
    vignette.addColorStop(0, 'transparent');
    vignette.addColorStop(1, '#070c11c9');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
  }

  function arena(stageIndex) {
    if (floorStage === stageIndex) return;
    floorStage = stageIndex;
    floor = document.createElement('canvas');
    floor.width = W * 2; floor.height = H * 2;
    const g = floor.getContext('2d');
    g.scale(2, 2);
    const accent = STAGES[stageIndex].color;
    const border = [[left - 3, top + 15], [left + 15, top - 3], [right - 15, top - 3],
      [right + 3, top + 15], [right + 3, bottom - 15], [right - 15, bottom + 3],
      [left + 15, bottom + 3], [left - 3, bottom - 15]];
    g.shadowColor = '#050d0c'; g.shadowBlur = 18; g.shadowOffsetY = 8;
    poly(border, '#233b37', '#11211e', 6, g);
    g.shadowBlur = 0; g.shadowOffsetY = 0;
    poly(border, linear(0, top, 0, bottom, ['#49605a', '#2b433e', '#3b5046'], g), accent + '85', 1.2, g);
    g.save(); g.clip();
    let seed = 87 + stageIndex * 219;
    const next = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
    for (let y = top - 9, row = 0; y < bottom + 12; y += 27, row++) {
      for (let x = left - 45 + (row % 2) * 24; x < right + 2; x += 49) {
        const tilt = next() * 6;
        poly([[x + 2, y + 2], [x + 43, y + 2], [x + 47, y + 7 + tilt], [x + 45, y + 24],
          [x + 4, y + 25], [x, y + 19]], next() > .49 ? '#111f211b' : '#e1d99b0d', '#152d2a63', 1, g);
        if (next() > .74) {
          poly([[x + 11, y + 2], [x + 15, y + 10], [x + 25, y + 12], [x + 28, y + 22]], null, '#9fba933a', .7, g);
        }
      }
    }
    for (let i = 0; i < 380; i++) {
      const x = left + next() * (right - left), y = top + next() * (bottom - top);
      oval(x, y, .5 + next() * 2, .35 + next() * .9, next() > .55 ? '#bed1aa21' : '#0d24214d', null, 1, g);
    }
    const cx = W / 2, cy = (top + bottom) / 2;
    glow(cx, cy, 130, accent + '26', g);
    for (const radius of [70, 77, 108]) oval(cx, cy, radius, radius, null, accent + '4c', 1.2, g);
    g.save(); g.translate(cx, cy); g.rotate(Math.PI / 4);
    for (let i = 0; i < 4; i++) {
      glyph(0, -91, 8, accent + '8a', g);
      glyph(0, -54, 26, accent + '5b', g);
      g.rotate(Math.PI / 2);
    }
    g.restore();
    poly([[cx - 23, cy - 21], [cx, cy - 5], [cx + 23, cy - 21], [cx + 14, cy + 12],
      [cx, cy + 24], [cx - 14, cy + 12]], accent + '23', accent + '74', 1.4, g);
    g.restore();

    for (const x of [left + 9, right - 9]) for (const y of [top + 9, bottom - 9]) {
      poly([[x - 11, y], [x - 6, y - 10], [x + 6, y - 10], [x + 11, y],
        [x + 6, y + 10], [x - 6, y + 10]], '#192a2c', '#6f8b77', 2, g);
      glyph(x, y, 5, accent, g);
    }
  }

  function axe(x, y, angle, scale = 1, tint = '#acdee4') {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(scale, scale);
    poly([[-32, -3], [21, -3], [25, 0], [21, 4], [-32, 4], [-35, 0]],
      linear(0, -4, 0, 4, ['#edae64', '#7f4b2b', '#4b2923']), INK, 2.4);
    for (let i = -30; i <= -12; i += 5) poly([[i, -3], [i + 2, -3], [i + 5, 4], [i + 3, 4]], '#f3b75e79');
    path(g => {
      g.moveTo(8, -5); g.quadraticCurveTo(17, -11, 15, -25); g.quadraticCurveTo(31, -30, 47, -21);
      g.quadraticCurveTo(40, -12, 41, 0); g.quadraticCurveTo(40, 12, 47, 21);
      g.quadraticCurveTo(31, 30, 15, 25); g.quadraticCurveTo(17, 11, 8, 5); g.closePath();
    }, linear(15, -25, 40, 24, ['#ecffff', tint, '#5b8493', '#314855']), INK, 2.5);
    path(g => {
      g.moveTo(16, -24); g.quadraticCurveTo(31, -29, 46, -21); g.lineTo(41, -14);
      g.quadraticCurveTo(30, -21, 17, -18); g.closePath();
    }, '#efffff');
    path(g => { g.moveTo(16, 22); g.quadraticCurveTo(29, 23, 44, 17); }, null, '#a7dae1', 1.3);
    poly([[25, -8], [33, 0], [25, 8], [21, 0]], '#355b67', '#e0f3da', 1.1);
    oval(10, 0, 4.5, 5, '#d8a054', INK, 1.4);
    ctx.restore();
  }

  function portrait() {
    const y = 380 + Math.sin(clock * 2) * 3;
    const skin = (a, b) => linear(0, a, 10, b, ['#f5c184', '#d88859', '#864537']);
    glow(195, y - 12, 128, '#8bd49c26');
    oval(195, y + 117, 105, 14, '#06131290');
    ctx.save(); ctx.translate(187, y); ctx.scale(1.12, 1.12);
    ctx.shadowColor = '#0b131a'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 6;
    poly([[-30, 26], [-49, 92], [-15, 84], [4, 94], [41, 87], [44, 26], [15, -21], [-30, -19]],
      linear(-28, -9, 23, 86, ['#e6814c', '#7a3028', '#3c2226']), INK, 4);
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    poly([[-38, 81], [-26, 41], [-22, 81]], '#ce593933');
    poly([[-26, 42], [-4, 46], [-8, 83], [-30, 83]], '#514848', INK, 3);
    poly([[10, 44], [32, 40], [39, 81], [15, 84]], '#514848', INK, 3);
    poly([[-31, 74], [-7, 75], [-6, 92], [-37, 92], [-41, 86]], '#29353a', INK, 3);
    poly([[15, 76], [38, 73], [47, 85], [45, 91], [15, 91]], '#29353a', INK, 3);
    poly([[-27, 75], [-13, 75], [-15, 81], [-30, 81]], '#adb4ae');
    poly([[20, 75], [36, 74], [39, 79], [21, 81]], '#adb4ae');
    path(g => {
      g.moveTo(-43, -12); g.quadraticCurveTo(-61, -10, -65, 13); g.quadraticCurveTo(-64, 32, -48, 35);
      g.lineTo(-37, 18); g.lineTo(-25, -8); g.closePath();
    }, skin(-13, 37), INK, 3.5);
    path(g => {
      g.moveTo(31, -17); g.quadraticCurveTo(53, -18, 59, 7); g.lineTo(71, -8);
      g.lineTo(83, 0); g.quadraticCurveTo(74, 32, 56, 32); g.quadraticCurveTo(44, 23, 32, 10); g.closePath();
    }, skin(-13, 32), INK, 3.5);
    poly([[-40, -17], [-27, -27], [26, -27], [41, -15], [32, 14], [24, 39], [-25, 39], [-38, 13]],
      skin(-19, 40), INK, 3.5);
    path(g => {
      g.moveTo(-35, -9); g.quadraticCurveTo(-23, -16, -6, -8); g.moveTo(7, -7); g.quadraticCurveTo(22, -14, 34, -6);
      g.moveTo(-17, 13); g.quadraticCurveTo(-1, 16, 15, 12); g.moveTo(-13, 23); g.quadraticCurveTo(0, 26, 12, 21);
    }, null, '#994f398a', 2.4);
    poly([[-37, -20], [-26, -26], [31, 30], [27, 40], [-4, 22]], '#4b2d29', INK, 2);
    path(g => { g.moveTo(-33, -20); g.lineTo(27, 33); }, null, '#da9854', 1.6);
    poly([[-35, 30], [-24, 32], [-20, 28], [-10, 34], [-3, 31], [8, 35], [22, 30], [33, 31],
      [39, 54], [24, 49], [18, 57], [9, 51], [-3, 61], [-14, 51], [-25, 56], [-38, 49]],
    linear(0, 28, 3, 58, ['#b89a70', '#6d503a', '#422b25']), INK, 3);
    poly([[-34, 33], [31, 32], [32, 41], [-35, 42]], '#442f2a', INK, 2);
    poly([[0, 29], [10, 29], [15, 36], [10, 44], [0, 44], [-5, 36]],
      linear(0, 29, 0, 44, ['#ffe09a', '#be733d']), INK, 1.7);
    glyph(5, 36, 4, '#784c2d');
    poly([[-64, 16], [-48, 13], [-43, 22], [-51, 36], [-63, 34]], '#414d53', INK, 2.5);
    path(g => { g.moveTo(-62, 20); g.lineTo(-49, 18); }, null, '#c6dcce', 2);
    axe(70, -22, -1.03, 1.45);
    oval(73, 1, 8, 10, skin(-6, 10), INK, 2.5);
    oval(-1, -42, 25, 27, skin(-68, -20), INK, 3);
    oval(-23, -42, 5, 8, '#e7a273', INK, 2);
    oval(23, -42, 5, 8, '#b66a4a', INK, 2);
    poly([[-23, -42], [-14, -35], [-9, -39], [12, -40], [21, -47], [22, -29], [14, -20],
      [8, -9], [1, -14], [-7, -10], [-12, -19], [-20, -23]],
    linear(0, -41, 0, -10, ['#744931', '#4e2b25', '#31231f']), INK, 2.7);
    poly([[-16, -46], [-6, -45], [-7, -42], [-14, -43]], '#fff0bf');
    poly([[7, -46], [17, -49], [15, -44], [8, -43]], '#fff0bf');
    path(g => { g.moveTo(-17, -49); g.lineTo(-5, -47); g.moveTo(6, -48); g.lineTo(18, -52); }, null, INK, 3);
    poly([[-4, -44], [1, -48], [5, -37], [-4, -36]], '#e3a371', '#954e38', 1.3);
    poly([[-9, -30], [9, -31], [5, -27], [-5, -26]], '#251719');
    path(g => {
      g.moveTo(-26, -48); g.quadraticCurveTo(-33, -68, -16, -74); g.quadraticCurveTo(5, -85, 24, -65);
      g.lineTo(26, -53); g.lineTo(4, -51); g.lineTo(-4, -56); g.closePath();
    }, linear(0, -77, 0, -46, ['#9eb9b4', '#596b69', '#34444a']), INK, 3);
    poly([[-25, -58], [-16, -68], [3, -74], [-4, -61], [-6, -54], [-25, -50]],
      '#a8bdad', '#cfddc2', 1);
    poly([[4, -75], [11, -73], [-1, -56], [-6, -47], [-11, -52]], '#c08c49', INK, 1.3);
    path(g => {
      g.moveTo(-25, -57); g.quadraticCurveTo(-43, -61, -45, -82); g.quadraticCurveTo(-35, -73, -23, -74);
      g.lineTo(-17, -64); g.closePath();
    }, linear(-41, -86, -25, -60, ['#f8e4b0', '#d1a369', '#877052']), INK, 2.5);
    path(g => {
      g.moveTo(20, -63); g.quadraticCurveTo(37, -68, 39, -82); g.quadraticCurveTo(29, -76, 19, -75);
      g.lineTo(13, -69); g.closePath();
    }, linear(38, -82, 20, -61, ['#ffe3aa', '#b18b59']), INK, 2.5);
    ctx.restore();
  }

  function fighter(unit, player = false) {
    const spec = player ? { color: '#dd9863', trim: '#e8c27b', radius: 18 } : ENEMIES[unit.type];
    const r = spec.radius, stride = Math.sin(unit.walk) * 2.8;
    const { x, y } = unit;
    oval(x + 2, y + 7, r + 4, r * .66, '#070e12a8');
    if (player) {
      if (unit.ward > 0) oval(x, y, r + 8, r + 8, '#72d9ff23', PALETTE.ice, 1.7);
      if (unit.fury > 0) glow(x, y, 36, '#ffb14ca0');
      oval(x, y + 4, r + 5, r * .77, null, '#efd6a186', 1.2);
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(unit.angle + Math.PI / 2);
    if (player && unit.invincible > 0 && Math.floor(unit.invincible * 23) % 2) ctx.globalAlpha = .55;
    const bright = unit.flash > 0 ? '#fff1c5' : spec.color;
    for (const side of [-1, 1]) {
      oval(side * r * .37, r * .59 + stride * side, r * .27, r * .42, '#293338', INK, 2);
    }
    if (player || unit.type === 'chief') {
      poly([[-r * .75, 0], [-r * .86, r], [-r * .24, r * .83], [0, r * 1.2], [r * .64, r * .9], [r * .52, 0]],
        linear(0, 0, 0, r, [spec.trim, '#91362d', '#50252a']), INK, 2);
    }
    oval(0, 0, r * .73, r * .77, linear(0, -r, 4, r, [spec.trim, bright, '#3a302f']), INK, 2.2);
    for (const side of [-1, 1]) {
      oval(side * r * .70, -r * .04, r * .34, r * .44, linear(0, -r, 0, r, [spec.trim, bright, '#413d38']), INK, 1.8);
      oval(side * r * .74, -r * .12, r * .14, r * .16, '#f6dfa987');
    }
    oval(0, -r * .42, r * .49, r * .49, linear(0, -r, 0, r * .2, [spec.trim, bright, '#463534']), INK, 1.7);
    if (player || unit.type === 'chief' || unit.type === 'brute') {
      for (const side of [-1, 1]) {
        poly([[side * r * .34, -r * .56], [side * r * .74, -r * .72], [side * r * .85, -r * 1.04],
          [side * r * .52, -r * .93], [side * r * .23, -r * .78]], '#e4cf98', INK, 1.5);
      }
      oval(0, -r * .46, r * .37, r * .29, linear(0, -r, 0, -r * .15, ['#c5d7ca', '#52636b']), INK, 1.3);
      poly([[-r * .06, -r * .71], [r * .08, -r * .71], [r * .08, -r * .24], [0, -r * .16]], '#f4d288');
    } else {
      poly([[-r * .4, -r * .47], [-r * .64, -r * .88], [-r * .18, -r * .71]], spec.trim, INK, 1);
      poly([[r * .4, -r * .47], [r * .64, -r * .88], [r * .18, -r * .71]], spec.trim, INK, 1);
      oval(0, -r * .57, r * .27, r * .27, bright);
    }
    oval(-r * .17, -r * .78, r * .07, r * .09, '#fff2b6');
    oval(r * .17, -r * .78, r * .07, r * .09, '#fff2b6');
    if (player) axe(r * .92, -r * .18, -1.22 - Math.min(.8, unit.cooldown * 2), .51);
    if (unit.type === 'raider' || unit.type === 'chief') axe(r * .9, r * .05, -1.11, r / 48, '#c3a483');
    if (unit.type === 'slinger') oval(r * .87, -r * .38, 5, 5, '#e6a5f3', '#5d386d', 2);
    ctx.restore();
    if (!player && (unit.hp < unit.maxHealth || unit.type === 'chief')) {
      const size = r * 1.7;
      ctx.fillStyle = '#152025';
      ctx.fillRect(x - size / 2 - 1, y - r - 11, size + 2, 5);
      ctx.fillStyle = spec.trim;
      ctx.fillRect(x - size / 2, y - r - 10, size * Math.max(0, unit.hp / unit.maxHealth), 3);
    }
  }

  function telegraph(enemy) {
    if (enemy.tell <= 0) return;
    const r = enemy.radius + (enemy.type === 'chief' ? 59 : 34);
    const a = enemy.attackAngle;
    if (enemy.type === 'slinger') {
      path(g => { g.moveTo(enemy.x, enemy.y); g.lineTo(enemy.x + Math.cos(a) * 173, enemy.y + Math.sin(a) * 173); },
        null, '#ed9df690', 2);
      glow(enemy.x, enemy.y, 31, '#da8cec75');
      return;
    }
    path(g => {
      g.moveTo(enemy.x, enemy.y);
      g.arc(enemy.x, enemy.y, r, a - 1.25, a + 1.25);
      g.closePath();
    }, '#ec675c32', '#fd9777a0', 1.25);
  }

  function drawLoot(item) {
    const { x, y, type, life } = item;
    const height = y + Math.sin(clock * 5 + x) * 3 - 6;
    const color = LOOT[type].color;
    if (life < 2 && Math.sin(clock * 16) < 0) return;
    oval(x, y + 4, 12, 5, '#0a171b99');
    glow(x, height, 24, color + '85');
    poly([[x, height - 10], [x + 8, height - 2], [x + 6, height + 7], [x, height + 10],
      [x - 6, height + 7], [x - 8, height - 2]], color, '#162e32', 2);
    poly([[x, height - 8], [x + 2, height - 1], [x - 6, height - 2]], '#ffffffa0');
    if (type === 'mend') {
      ctx.fillStyle = '#234b38';
      ctx.fillRect(x - 4, height - 1, 8, 2);
      ctx.fillRect(x - 1, height - 4, 2, 8);
    } else if (type === 'ward') glyph(x, height, 5, '#315e70');
    else poly([[x + 2, height - 6], [x - 4, height + 1], [x, height + 1], [x - 1, height + 6], [x + 5, height - 2], [x + 1, height - 2]], '#8e4c28');
  }

  function burst(x, y, color, count, direction = null) {
    for (let i = 0; i < count; i++) {
      const a = direction == null ? Math.random() * TAU : direction + (Math.random() - .5) * 2.2;
      const speed = 28 + Math.random() * 142;
      const life = .22 + Math.random() * .48;
      particles.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, color,
        life, max: life, size: 1 + Math.random() * 3.5 });
    }
    if (particles.length > 240) particles.splice(0, particles.length - 240);
  }

  function float(event, text, color, size = 15) {
    labels.push({ x: event.x, y: event.y - 21, text, color, size, life: .95 });
  }

  function effects(event) {
    const { x, y, type, color } = event;
    if (type === 'start' || type === 'title') {
      particles.length = ribbons.length = labels.length = 0; cue = null; shake = hurt = 0;
    }
    if (type === 'swing' || type === 'dash') {
      ribbons.push({ ...event, life: type === 'swing' ? .29 : .24 });
      burst(x + Math.cos(event.angle) * 22, y + Math.sin(event.angle) * 22,
        type === 'swing' ? PALETTE.ember : PALETTE.ice, 13, event.angle);
      shake = Math.max(shake, type === 'swing' ? 2.5 : 3.5);
    }
    if (type === 'hit') {
      burst(x, y, '#ffdc98', 9, event.direction);
      float(event, Math.round(event.damage), '#ffe4af', 12);
    }
    if (type === 'kill') {
      burst(x, y, color, 20);
      float(event, event.combo > 1 ? `+${event.points}  ×${event.combo}` : `+${event.points}`, '#ffdc8c');
      shake = Math.max(shake, 4);
    }
    if (type === 'spawn') burst(x, y, color, 11);
    if (type === 'pickup') {
      burst(x, y, color, 22);
      float(event, event.label, color);
    }
    if (type === 'hurt') { hurt = .26; shake = 8; burst(x, y, PALETTE.ruby, 18); }
    if (type === 'wave') cue = { text: `WAVE ${event.wave}`, life: 1.45 };
  }

  function effectsFrame(dt) {
    for (const ribbon of ribbons) {
      const { x, y, angle, range, arc, life, type } = ribbon;
      if (life <= 0) continue;
      if (type === 'swing') {
        const progress = 1 - life / .29;
        const radius = range * (.78 + progress * .22);
        ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
        ctx.globalAlpha = Math.min(1, life * 5);
        const a = -arc + progress * arc * .74;
        const b = Math.min(arc, a + arc * 1.4);
        path(g => {
          g.arc(0, 0, radius, a, b);
          g.arc(0, 0, radius * .69, b, a + .12, true);
          g.closePath();
        }, linear(0, -radius, radius, radius, ribbon.fury ? ['#fc765d00', '#ffbf61', '#fff4b9'] :
          ['#8ae7d516', '#a3ffd9', '#fbf1c4']));
        path(g => { g.arc(0, 0, radius, a + .19, b); }, null, '#fff4c7', 2.25);
        ctx.restore();
      } else {
        ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
        ctx.globalAlpha = life * 3;
        for (let i = -2; i <= 2; i++) {
          path(g => { g.moveTo(-43 + Math.abs(i) * 5, i * 8); g.lineTo(32, i * 8 - 2); }, null, '#a4f0eb', 1.5);
        }
        ctx.restore();
      }
      ribbon.life -= dt;
    }
    for (const particle of particles) {
      if (particle.life <= 0) continue;
      particle.life -= dt;
      particle.x += particle.vx * dt; particle.y += particle.vy * dt;
      particle.vx *= Math.exp(-3 * dt); particle.vy += 75 * dt;
      ctx.globalAlpha = Math.max(0, particle.life / particle.max);
      const s = particle.size;
      poly([[particle.x, particle.y - s], [particle.x + s, particle.y],
        [particle.x, particle.y + s], [particle.x - s, particle.y]], particle.color);
    }
    ctx.globalAlpha = 1;
    for (const label of labels) {
      if (label.life <= 0) continue;
      label.life -= dt; label.y -= 31 * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, label.life * 3));
      ctx.font = `900 ${label.size}px system-ui`; ctx.textAlign = 'center';
      ctx.lineWidth = 3; ctx.strokeStyle = '#141918'; ctx.fillStyle = label.color;
      ctx.strokeText(label.text, label.x, label.y); ctx.fillText(label.text, label.x, label.y);
    }
    ctx.globalAlpha = 1;
    for (const list of [particles, ribbons, labels]) {
      for (let i = list.length - 1; i >= 0; i--) if (list[i].life <= 0) list.splice(i, 1);
    }
  }

  function motes(title) {
    for (let i = 0; i < (title ? 35 : 20); i++) {
      const x = (i * 137.6 + Math.sin(clock * .62 + i) * 17 + W) % W;
      const y = (i * 79.9 - clock * (10 + i % 6) % H + H) % H;
      const pulse = (.5 + .5 * Math.sin(i * 3 + clock * 2)) * (title ? .8 : .43);
      ctx.globalAlpha = pulse;
      glow(x, y, 7, i % 3 ? '#a8ffd15c' : '#f2ad638c');
      oval(x, y, i % 4 ? .95 : 1.6, 1.05, i % 3 ? '#bbf6af' : '#f9c081');
    }
    ctx.globalAlpha = 1;
  }

  function frame(state, dt, input) {
    clock += dt;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    const title = state.phase === 'title';
    background(title);
    if (title) {
      motes(true);
      portrait();
      return;
    }
    shake = Math.max(0, shake - dt * 30);
    hurt = Math.max(0, hurt - dt);
    ctx.save();
    if (shake && !reduceMotion) ctx.translate((Math.random() - .5) * shake, (Math.random() - .5) * shake);
    arena(state.stage);
    ctx.drawImage(floor, 0, 0, W, H);
    for (const x of [left + 9, right - 9]) for (const y of [top + 9, bottom - 9]) {
      glow(x, y, 28 + Math.sin(clock * 5 + x) * 4, STAGES[state.stage].color + '55');
    }
    motes(false);
    for (const enemy of state.enemies) telegraph(enemy);
    for (const item of state.loot) drawLoot(item);
    for (const unit of [...state.enemies, state.player].sort((a, b) => a.y - b.y)) fighter(unit, unit === state.player);
    for (const shot of state.shots) {
      if (shot.hostile) {
        glow(shot.x, shot.y, 14, '#dd91f5b0');
        oval(shot.x, shot.y, 4, 4, '#f5c0ff', '#5c3d6e', 1.5);
      } else axe(shot.x, shot.y, clock * 15, .42, PALETTE.violet);
    }
    effectsFrame(dt);
    ctx.restore();
    if (cue && cue.life > 0) {
      cue.life -= dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, cue.life * 2.8));
      ctx.fillStyle = '#132125da'; ctx.fillRect(W / 2 - 60, top + 18, 120, 29);
      ctx.font = '900 16px system-ui'; ctx.fillStyle = STAGES[state.stage].color; ctx.textAlign = 'center';
      ctx.fillText(cue.text, W / 2, top + 38); ctx.globalAlpha = 1;
    }
    if (hurt) {
      const damage = ctx.createRadialGradient(W / 2, H / 2, W * .3, W / 2, H / 2, H * .56);
      damage.addColorStop(0, 'transparent'); damage.addColorStop(1, `rgba(225,59,62,${hurt * 1.55})`);
      ctx.fillStyle = damage; ctx.fillRect(0, 0, W, H);
    }
    if (input) {
      oval(input.x, input.y, 32, 32, '#15342a35', '#d2f0c660', 1.1);
      oval(input.x + input.dx * 30, input.y + input.dy * 30, 12, 12, '#b2e1ae88', '#e7ffe39c', 1.2);
    }
  }

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const resolution = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(bounds.width * resolution));
    canvas.height = Math.max(1, Math.round(bounds.height * resolution));
  }

  return { frame, effects, resize };
}
