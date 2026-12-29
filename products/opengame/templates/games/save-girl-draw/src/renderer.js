import { FIELD, PALETTE } from './config.js';

const { width: W, height: H } = FIELD;
const { mint, gold, paper } = PALETTE;
const hash = n => {
  const value = Math.sin(n * 123.71 + 81.13) * 43758.5453;
  return value - Math.floor(value);
};

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let clock = 0;
  let shake = 0;
  let particles = [];
  let popups = [];

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(rect.width * scale));
    canvas.height = Math.max(1, Math.round(rect.height * scale));
  }

  function ellipse(x, y, rx, ry, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function polygon(points, fill, stroke, lineWidth = 1) {
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  function gradient(y, bottom, ...colors) {
    const fill = ctx.createLinearGradient(0, y, 0, bottom);
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
    return fill;
  }

  function halo(x, y, radius, color) {
    const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
    fill.addColorStop(0, color);
    fill.addColorStop(1, 'transparent');
    ellipse(x, y, radius, radius, fill);
  }

  function line(points, color, size) {
    if (!points.length) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (const [x, y] of points.slice(1)) ctx.lineTo(x, y);
    ctx.stroke();
  }

  function worldBackground(active, bridge) {
    ctx.fillStyle = gradient(0, H, PALETTE.night, PALETTE.canopy, '#17312e');
    ctx.fillRect(0, 0, W, H);
    if (backdrop.complete && backdrop.naturalWidth) {
      const scale = Math.max(W / backdrop.naturalWidth, H / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * scale;
      const h = backdrop.naturalHeight * scale;
      const x = Math.max(W - w, Math.min(0, W * .49 - w * .58));
      ctx.drawImage(backdrop, x, (H - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(0, H, '#071f2794', '#08282c47', '#10232dae');
    ctx.fillRect(0, 0, W, H);

    if (bridge) {
      ctx.fillStyle = gradient(440, 578, '#0c1e2555', '#08151fed', '#0a1f24');
      ctx.fillRect(0, 440, W, 139);
      for (let i = 0; i < 4; i++) {
        const y = 486 + i * 18;
        const x = 160 + Math.sin(clock * .27 + i) * 35;
        ellipse(x, y, 155 - i * 10, 2 + i, '#86c7bb12');
      }
    }
    halo(248, active ? 282 : 423, active ? 165 : 174, '#45e6cb18');
    for (let i = 0; i < 34; i++) {
      const x = (hash(i * 4) * W + 9 * Math.sin(clock * .72 + i) + W) % W;
      const y = 145 + hash(i * 4 + 1) * 460 + 9 * Math.cos(clock * .62 + i);
      ctx.globalAlpha = .2 + .5 * (Math.sin(clock * 1.4 + i) * .5 + .5);
      const color = i % 3 ? '#c5f7a5' : '#ffe3a2';
      if (i % 5 === 0) halo(x, y, 9, '#bbffd480');
      ellipse(x, y, .7 + hash(i) * 1.05, .7 + hash(i) * 1.05, color);
    }
    ctx.globalAlpha = 1;
  }

  function platform([left, right, y], index) {
    const span = right - left;
    ellipse(left + span / 2, y + 34, span * .54, 12, '#0716178d');
    polygon([[left, y], [right, y], [right - 4, y + 16], [right - 14, y + 33],
      [left + span * .58, y + 39], [left + 13, y + 34], [left + 3, y + 19]],
    gradient(y, y + 39, '#728579', '#425953', '#233942'), '#1b3437', 1.3);
    for (let x = left + 8, tile = 0; x < right - 10; x += 23, tile++) {
      const n = tile + index * 13;
      const hi = y + 8 + hash(n) * 5;
      const end = Math.min(right - 7, x + 22);
      const low = Math.min(right - 14, end - 4);
      if (low <= x) continue;
      polygon([[x - 2, hi], [end, hi - 2], [low, hi + 9], [x + 1, hi + 12]],
        tile % 3 ? '#69847857' : '#a2aa7b55', '#20393c99');
      line([[x + 1, hi + 1], [end - 2, hi - 1]], '#dce3b540', 1);
    }
    polygon([[left, y], [left + 6, y - 5], [right - 7, y - 5], [right, y],
      [right - 5, y + 5], [left + 4, y + 5]], gradient(y - 5, y + 5, '#a2be83', '#648e69', '#496a58'));
    line([[left + 8, y - 4], [right - 9, y - 4]], '#dbecaeaa', 1.2);
    for (let x = left + 13; x < right - 7; x += 17) {
      const z = 2 + hash(x) * 5;
      line([[x - 2, y - 2], [x, y - z], [x + 3, y - 1]], '#aed08b8a', 1.4);
    }
  }

  function anchor(x, y) {
    halo(x, y, 19, '#ffcb687a');
    polygon([[x, y - 6], [x + 6, y], [x, y + 6], [x - 6, y]], '#875336', '#ffdd8c', 1.4);
    polygon([[x, y - 4], [x + 3, y], [x, y + 3], [x - 3, y]], '#fff0b8');
  }

  function lantern(x, y, scale = 1) {
    halo(x, y - 35 * scale, 52 * scale, '#ffcf687b');
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ellipse(0, 0, 17, 4, '#223b33bf');
    polygon([[-13, 1], [-9, -5], [9, -5], [13, 1]], '#586b67', '#203338');
    polygon([[-4, -4], [-3, -24], [3, -24], [4, -4]], '#695746', '#262d2b');
    polygon([[-10, -25], [-13, -39], [-7, -48], [7, -48], [13, -39], [10, -25]],
      gradient(-48, -25, '#fff4b7', '#ffcf6d', '#e87a44'), '#8c5637', 2);
    line([[-8, -38], [8, -38]], '#a7673e', 1);
    line([[0, -46], [0, -27]], '#a7673e', 1);
    polygon([[-14, -43], [0, -54], [14, -43]], '#487362', '#243e39', 1.4);
    ellipse(0, -54, 2.5, 3.5, gold);
    ctx.restore();
  }

  function heroine(hero, sceneTime, title) {
    const scale = title ? 1.27 : 1;
    const stride = hero.walking ? Math.sin(sceneTime * 18) * 4.4 : 0;
    const bob = hero.walking ? -Math.abs(stride) * .38 : Math.sin(clock * 3) * .9;
    const x = title ? 177 : hero.x;
    const y = hero.y;
    halo(x, y - 25, title ? 74 : 37, title ? '#ffcc815c' : '#ffca7c32');
    ellipse(x, y + 1, 17 * scale, 3.8, '#071627b0');
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.scale(scale, scale);
    line([[-5, -14], [-5 - stride, -3], [-8 - stride, -1]], '#613747', 5);
    line([[5, -14], [5 + stride, -3], [8 + stride, -1]], '#a05c53', 5);
    ellipse(-7 - stride, -1, 4.8, 2.3, '#302b37');
    ellipse(7 + stride, -1, 4.8, 2.3, '#302b37');
    ellipse(-9, -31, 8.5, 13, '#542f36');
    polygon([[-9, -27], [4, -27], [12, -11], [3, -8], [-12, -11], [-15, -15]],
      gradient(-27, -8, '#9ce9ac', '#4d9d87', '#2c5e65'), '#255056', 1.1);
    line([[-7, -24], [4, -13]], '#e0bb79', 2.2);
    ellipse(6, -12, 4.3, 4.1, '#b7754e');
    ellipse(6, -13, 2.9, 1, gold);
    ellipse(9, -19, 3, 4.3, '#efab83');
    ellipse(1, -34, 13.5, 12.5, '#582f37');
    ellipse(3, -32, 10.5, 9.5, gradient(-41, -23, '#ffe5b4', '#f2a781'));
    ellipse(-7, -32, 3.4, 3.9, '#f0a481');
    ctx.fillStyle = gradient(-46, -34, '#ce8152', '#784139');
    ctx.beginPath();
    ctx.moveTo(-12, -34);
    ctx.quadraticCurveTo(-13, -47, 0, -46);
    ctx.quadraticCurveTo(12, -46, 15, -35);
    ctx.quadraticCurveTo(8, -34, 5, -40);
    ctx.quadraticCurveTo(-2, -34, -12, -34);
    ctx.fill();
    line([[-8, -39], [-3, -43], [2, -44]], '#fdb87988', 1.5);
    const blink = clock % 3.8 < .12 ? .4 : 1.65;
    ellipse(1, -32.5, 1.05, blink, '#322a3a');
    ellipse(8, -33, 1.05, blink, '#322a3a');
    ellipse(9.7, -29.5, 1.9, 1.05, '#de777384');
    line([[4, -27], [6, -27]], '#a25355', 1);
    polygon([[-9, -39], [-6, -43], [-4, -39], [-7, -36]], gold);
    ctx.restore();
  }

  function danger(hazard, ghost = false) {
    const { x, y, kind } = hazard;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = ghost ? .68 : 1;
    if (kind === 'dart') {
      ctx.scale(Math.sign(hazard.vx), 1);
      if (!ghost) line([[-30, 0], [-7, 0]], '#e690586c', 2.4);
      polygon([[-14, -4], [-2, -3], [3, -5], [13, 0], [3, 5], [-2, 3], [-14, 4], [-10, 0]],
        gradient(-5, 5, '#fff3ae', '#eea257', '#a74953'), '#703e42');
      line([[-5, -1], [9, 0]], '#fff4bd', 1);
    } else if (kind === 'rock') {
      if (!ghost) ellipse(0, 19, 18, 3, '#0a191c8e');
      ctx.rotate(ghost ? 0 : x / 26);
      polygon([[-17, -12], [-6, -19], [10, -18], [19, -7], [17, 12], [3, 19], [-14, 15], [-20, 2]],
        gradient(-20, 19, '#bdab82', '#716759', '#3a3e42'), '#343b3b', 1.4);
      polygon([[-13, -10], [-5, -16], [8, -14], [2, -7], [-8, -5]], '#cec39a8f');
      line([[-16, -2], [-5, 0], [0, 9], [12, 12]], '#3d4343', 1.5);
      line([[9, -15], [11, -7], [5, -2]], '#f3ddb477', 1);
    } else {
      if (!ghost) ctx.rotate(Math.sin(clock * 5 + x) * .4);
      halo(0, 1, 20, '#ff9c4a53');
      ellipse(0, 1, 11, 13, gradient(-12, 14, '#ffe8a0', '#ed9861', '#924948'));
      line([[-5, 8], [-8, 0], [-4, -8]], '#ffe7aaab', 1.5);
      line([[2, 11], [5, 3], [4, -6]], '#8f454a', 1.4);
      polygon([[-2, -10], [-5, -15], [1, -14], [4, -18], [4, -11]], '#add78b');
    }
    ctx.restore();
  }

  function warnings(game) {
    const seen = new Set();
    for (const hazard of game.stage.hazards) {
      const side = Math.sign(hazard.vx);
      const label = hazard.kind === 'pod' ? Math.round(hazard.x / 36) :
        `${hazard.kind}-${side}-${Math.round(hazard.y / 17)}`;
      if (seen.has(label)) continue;
      seen.add(label);
      const isPod = hazard.kind === 'pod';
      const x = isPod ? hazard.x : hazard.x + side * 18;
      const y = isPod ? hazard.y + 25 : hazard.y;
      ctx.save();
      ctx.globalAlpha = .52 + Math.sin(clock * 3 + x) * .17;
      if (isPod) line([[x - 4, y - 3], [x, y + 2], [x + 4, y - 3]], '#ffdf9b', 1.6);
      else line([[x - side * 3, y - 4], [x + side * 2, y], [x - side * 3, y + 4]], '#ffdf9b', 1.6);
      ctx.restore();
      danger(hazard, true);
    }
  }

  function drawInk(game) {
    if ((game.hint || (game.level === 0 && !game.drawing)) && !game.armed) {
      ctx.setLineDash([3, 7]);
      line(game.stage.hint, '#d8ffe49e', game.hint ? 2.5 : 1.7);
      ctx.setLineDash([]);
      if (game.hint) {
        const [x, y] = game.stage.hint[0];
        halo(x, y, 16, '#95fbd369');
        ellipse(x, y, 3.5, 3.5, mint);
      }
    }
    if (!game.stroke.length) return;
    const points = game.stroke.map(({ x, y }) => [x, y]);
    ctx.shadowColor = '#0c171b';
    ctx.shadowBlur = 8;
    line(points, '#193e46', 11);
    ctx.shadowColor = '#68ffd6';
    ctx.shadowBlur = 10;
    line(points, game.armed ? '#52c4ab' : PALETTE.ink, 8);
    ctx.shadowBlur = 0;
    line(points, mint, game.armed ? 3 : 4);
    const [x, y] = points.at(-1);
    ellipse(x, y, game.drawing ? 4.5 : 2.4, game.drawing ? 4.5 : 2.4, paper);
  }

  function react(event) {
    const { type, x, y } = event;
    const block = type === 'block';
    const win = type === 'victory';
    if (block || type === 'gameover') shake = block ? 3 : 7;
    if (block) popups.push({ x, y, life: 1.05, value: event.value, combo: event.combo });
    const count = still ? 4 : win ? 36 : block ? 15 : 10;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 20 + Math.random() * (win ? 147 : 95);
      particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 12,
        life: .34 + Math.random() * .49, size: 1 + Math.random() * 2.5,
        color: i % 3 === 0 ? '#fff0b5' : block || win ? mint : '#ff9c73',
      });
    }
  }

  function effects(dt) {
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 90 * dt;
      p.life -= dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 2.5));
      polygon([[p.x, p.y - p.size], [p.x + p.size, p.y], [p.x, p.y + p.size], [p.x - p.size, p.y]], p.color);
    }
    for (const p of popups) {
      p.y -= dt * 28;
      p.life -= dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 3));
      ctx.textAlign = 'center';
      ctx.font = '800 17px system-ui';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#123238';
      ctx.fillStyle = paper;
      ctx.strokeText(`+${p.value}`, p.x, p.y - 13);
      ctx.fillText(`+${p.value}`, p.x, p.y - 13);
      if (p.combo > 1) {
        ctx.font = '800 10px system-ui';
        ctx.fillStyle = mint;
        ctx.strokeText(`×${p.combo} COMBO`, p.x, p.y + 1);
        ctx.fillText(`×${p.combo} COMBO`, p.x, p.y + 1);
      }
    }
    ctx.globalAlpha = 1;
    particles = particles.filter(p => p.life > 0);
    popups = popups.filter(p => p.life > 0);
  }

  function render(game, dt) {
    if (!still) clock += dt;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    const title = game.phase === 'title';
    const bridge = game.stage.mode === 'bridge' && !title;
    worldBackground(!title, bridge);
    ctx.save();
    shake = Math.max(0, shake - dt * 27);
    if (!still && shake > 0) ctx.translate(Math.sin(clock * 104) * shake, Math.cos(clock * 81) * shake * .45);
    if (title) {
      halo(178, 413, 106, '#77ffd438');
      platform([25, 335, 479], 0);
      lantern(249, 474, 1.1);
      lantern(110, 476, .6);
      heroine({ y: 473, walking: false }, 0, true);
      ctx.save();
      ctx.globalAlpha = .45 + Math.sin(clock * 2) * .1;
      line([[137, 435], [144, 411], [164, 397], [187, 393], [211, 403], [225, 419]], mint, 2);
      ctx.restore();
    } else {
      game.stage.ground.forEach(platform);
      if (bridge) {
        lantern(game.stage.goal, game.stage.ground.at(-1)[2] - 3, .85);
        game.stage.ground.forEach(([left, right, y], index, all) => {
          if (index > 0) anchor(left + 5, y - 1);
          if (index < all.length - 1) anchor(right - 5, y - 1);
        });
      }
      if (!game.armed) warnings(game);
      drawInk(game);
      heroine(game.hero, game.elapsed, false);
      game.hazards.forEach(hazard => { if (!hazard.dead) danger(hazard); });
    }
    effects(game.phase === 'paused' ? 0 : dt);
    ctx.restore();
  }

  function reset() {
    shake = 0;
    particles = [];
    popups = [];
  }

  return { resize, render, react, reset };
}
