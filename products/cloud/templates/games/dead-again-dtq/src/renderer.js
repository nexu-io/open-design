import { ENEMIES, FIELD, LEVELS, PALETTE, PLAYER, WEAPONS } from './config.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;
const ellipse = (ctx, x, y, rx, ry, color) => {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
};
const path = (ctx, color, ...points) => {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
};
const line = (ctx, color, width, ...points) => {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
};
const gradient = (ctx, x, y, radius, ...stops) => {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  stops.forEach(([at, color]) => fill.addColorStop(at, color));
  return fill;
};
const ring = (ctx, x, y, rx, ry, color, width = 1) => {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
};

function stone(ctx, x, y, size, cross) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ellipse(ctx, 10, 3, 29, 9, '#02070b86');
  path(ctx, '#0e1d25', [-19, 4], [22, 4], [17, -6], [-14, -6]);
  if (cross) {
    path(ctx, '#213c42', [-5, 0], [5, 0], [5, -31], [15, -31], [15, -40], [5, -40], [5, -49], [-5, -49], [-5, -40], [-16, -40], [-16, -31], [-5, -31]);
    line(ctx, '#708d8a', 1.1, [-5, -9], [-5, -31], [-16, -31], [-16, -40], [-5, -40], [-5, -49], [5, -49]);
  } else {
    const fill = ctx.createLinearGradient(-15, -39, 16, 0);
    fill.addColorStop(0, '#5b7476');
    fill.addColorStop(.48, '#314c53');
    fill.addColorStop(1, '#182a32');
    path(ctx, '#13232e', [-17, 0], [-16, -31], [-7, -44], [8, -44], [19, -35], [21, 0]);
    path(ctx, fill, [-18, -3], [-16, -33], [-8, -43], [5, -43], [14, -36], [16, -3]);
    line(ctx, '#91a39a70', 1.4, [-17, -7], [-15, -33], [-7, -42], [5, -42]);
    line(ctx, '#152e33', 1.5, [-8, -27], [7, -27]);
    line(ctx, '#152e33', 1.5, [-8, -22], [4, -22]);
    line(ctx, '#152e33', 1, [11, -12], [3, -15], [5, -19]);
  }
  ctx.restore();
}

function tree(ctx, x, y, size, lit) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ellipse(ctx, 19, 0, 38, 7, '#03080ebb');
  path(ctx, '#08151c', [-12, 3], [-4, -15], [-5, -69], [-33, -97], [-42, -122], [-26, -104], [-9, -96],
    [-13, -129], [-7, -155], [-4, -131], [4, -95], [17, -115], [22, -142], [24, -117], [46, -134],
    [36, -113], [19, -102], [6, -77], [10, -30], [9, -5], [25, 5], [8, 4], [2, -3]);
  line(ctx, lit, 2, [-6, -4], [0, -22], [-1, -69], [-11, -99], [-13, -128]);
  line(ctx, lit, 1, [4, -82], [16, -102], [22, -120]);
  line(ctx, '#0b1c23', 2, [-32, -98], [-51, -100], [-61, -113]);
  ctx.restore();
}

function crypt(ctx, x, y, tint) {
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 7, 4, 74, 14, '#06131b9e');
  const stonework = ctx.createLinearGradient(-55, -110, 52, 0);
  stonework.addColorStop(0, '#526a6a');
  stonework.addColorStop(.45, '#27434b');
  stonework.addColorStop(1, '#142731');
  path(ctx, '#0a1821', [-59, -1], [-59, -78], [5, -123], [65, -82], [65, -5], [48, 4]);
  path(ctx, stonework, [-54, 1], [-52, -79], [-3, -117], [52, -76], [50, 2]);
  path(ctx, '#13242c', [-63, -75], [-3, -123], [62, -77], [58, -71], [-3, -112], [-59, -70]);
  line(ctx, '#a4c0ad8c', 1.9, [-63, -75], [-3, -123], [62, -77]);
  for (let i = -68; i < -10; i += 15) line(ctx, '#142b34', 1, [-51, i], [51, i + 3]);
  path(ctx, '#091820', [-26, -1], [-26, -55], [-17, -71], [-1, -78], [18, -68], [26, -56], [26, -1]);
  line(ctx, '#6f868299', 2, [-26, -2], [-26, -55], [-17, -71], [-1, -78], [18, -68], [26, -56]);
  for (let i = -17; i <= 18; i += 9) line(ctx, '#3a5458', 2, [i, -4], [i, -58 + Math.abs(i) * .22]);
  line(ctx, tint + '96', 2, [-7, -94], [5, -94]);
  line(ctx, tint + '96', 2, [-1, -100], [-1, -88]);
  line(ctx, '#627477', 3, [-36, 1], [36, 1]);
  line(ctx, '#283d43', 4, [-43, 5], [43, 5]);
  ctx.restore();
}

function drawSeal(ctx, tint) {
  ctx.save();
  ctx.translate(880, 386);
  ctx.scale(1, .56);
  for (const radius of [98, 107, 132, 144, 174]) ring(ctx, 0, 0, radius, radius, tint + (radius === 144 ? '5c' : '35'), 1.3);
  for (let i = 0; i < 36; i++) {
    ctx.save();
    ctx.rotate(i * TAU / 36);
    const mark = i % 3 === 0 ? 162 : 153;
    line(ctx, tint + '72', 1.6, [144, 0], [mark, 0]);
    if (i % 3 === 0) line(ctx, tint + '65', 1, [153, -4], [161, 0], [153, 4]);
    ctx.restore();
  }
  ctx.restore();
}

function body(ctx, actor, time, player = false) {
  const { x, y, angle } = actor;
  const type = actor.type;
  const color = player ? PALETTE.mint : ENEMIES[type].color;
  const size = player ? 1 : ENEMIES[type].radius / 17;
  const stride = Math.sin(time * (player && !actor.moving ? 4 : 13) + (actor.seed ?? 0));
  const float = type === 'wraith' ? 8 + stride * 2 : Math.abs(stride) * 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ellipse(ctx, 2, 3, 24, 10, '#03060bad');
  ctx.fillStyle = gradient(ctx, 0, 0, player ? 85 : 37, [0, color + (player ? '36' : '29')], [1, color + '00']);
  ctx.fillRect(-87, -87, 174, 174);
  if (player) ring(ctx, 0, 2, 23, 11, '#92ffdec9', 1.6);
  ctx.translate(0, -float);
  ctx.scale(Math.cos(angle) < 0 ? -1 : 1, 1);

  const coat = ctx.createLinearGradient(-16, -28, 17, 5);
  coat.addColorStop(0, actor.hit ? '#f8ffff' : color);
  coat.addColorStop(.32, player ? '#43696c' : type === 'vampire' ? '#73344d' : type === 'wraith' ? '#3a7599' : '#4b6055');
  coat.addColorStop(1, player ? '#141d32' : '#152030');
  if (type === 'wraith') {
    path(ctx, coat, [-19, -8], [-15, -29], [-6, -38], [7, -39], [17, -29], [20, -14], [24, 7], [9, 0], [1, 11], [-3, 1], [-18, 6], [-14, -4]);
    line(ctx, '#bcecfb8c', 1.5, [-17, -6], [-14, -27], [-6, -37], [7, -38]);
    ellipse(ctx, 3, -25, 9, 9, '#18334c');
    ellipse(ctx, 3, -25, 2.4, 1.7, '#dbfdff');
    ellipse(ctx, 10, -25, 2.1, 1.7, '#dbfdff');
  } else {
    line(ctx, '#101523', 6, [-7, -9], [-8 + stride * 4, 1], [-3 + stride * 4, 2]);
    line(ctx, '#24333d', 5, [7, -8], [8 - stride * 4, 0], [13 - stride * 4, 1]);
    const cape = player || type === 'vampire';
    if (cape) path(ctx, player ? '#9f424c' : '#672739', [-8, -30], [-19, -25], [-27 - stride * 4, -4], [-15, -8], [-7, -1], [1, -17]);
    path(ctx, coat, [-6, -33], [-14, -26], [-17, -9], [-10, -5], [4, -9], [15, -6], [14, -23], [7, -31]);
    line(ctx, color + 'ad', 1.2, [-11, -24], [-14, -13], [-12, -8]);
    path(ctx, '#132431', [-6, -32], [-7, -40], [-1, -47], [9, -47], [16, -39], [13, -29], [3, -28]);
    path(ctx, coat, [-5, -34], [-5, -40], [0, -45], [8, -45], [14, -39], [12, -32], [3, -31]);
    line(ctx, '#101728', 4, [1, -37], [12, -36]);
    line(ctx, player ? '#dffff3' : color, 1.9, [5, -37], [11, -36]);
    line(ctx, coat, 6, [11, -24], [16, -16], [22 + stride * 2, -19]);
    if (player) {
      line(ctx, '#d9edc4', 2, [-7, -13], [8, -15]);
      const lantern = WEAPONS[actor.weapon || 'flare'].color;
      ellipse(ctx, 25, -19, 7, 6, lantern);
      ellipse(ctx, 26, -20, 3.5, 3, '#f5fff0');
      ellipse(ctx, 25, -19, 24, 24, gradient(ctx, 25, -19, 24, [0, lantern + '90'], [1, lantern + '00']));
    }
    if (type === 'brute') {
      path(ctx, '#e3c390', [-17, -27], [-23, -21], [-15, -14], [-8, -19]);
      path(ctx, '#b29e77', [10, -24], [16, -28], [21, -22], [16, -15]);
    }
  }
  ctx.restore();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const scenery = document.createElement('canvas');
  scenery.width = W; scenery.height = H;
  const back = scenery.getContext('2d');
  const photo = new Image();
  photo.src = './assets/bg.jpg';
  let paintedLevel = -1, paintedImage = false;
  let seed = 73421;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const specks = Array.from({ length: 58 }, () => ({
    x: random() * W, y: random() * H, phase: random() * TAU, size: .5 + random() * 1.8,
  }));

  function backdrop(level) {
    const ready = photo.complete && photo.naturalWidth > 0;
    if (paintedLevel === level && paintedImage === ready) return;
    paintedLevel = level;
    paintedImage = ready;
    seed = 52722;
    const tint = LEVELS[level].tint;
    back.fillStyle = '#0b1a22';
    back.fillRect(0, 0, W, H);
    if (ready) {
      const scale = Math.max(W / photo.naturalWidth, H / photo.naturalHeight);
      const sw = photo.naturalWidth * scale, sh = photo.naturalHeight * scale;
      back.drawImage(photo, (W - sw) / 2, (H - sh) / 2, sw, sh);
    }
    back.fillStyle = gradient(back, 899, 347, 850, [0, tint + '24'], [.45, '#18343872'], [1, '#050b14']);
    back.fillRect(0, 0, W, H);
    back.fillStyle = gradient(back, 1000, 126, 295, [0, tint + '55'], [.35, tint + '20'], [1, tint + '00']);
    back.fillRect(0, 0, W, H);
    ellipse(back, 1000, 122, 41, 41, tint + '29');
    ellipse(back, 1000, 122, 36, 36, '#cef2df');
    ellipse(back, 1013, 113, 32, 32, '#335152');
    for (let i = 0; i < 840; i++) {
      const x = random() * W, y = 147 + random() * (H - 147);
      const size = 1 + random() * 6;
      ellipse(back, x, y, size, size * .29, i % 4 ? '#688c892a' : '#050a12a0');
      if (i % 7 === 0) line(back, '#567c6858', 1, [x, y], [x - 3, y - 7], [x - 4, y - 10]);
    }
    for (let i = 0; i < 12; i++) {
      const x = i * 117 + random() * 41, y = 162 + random() * 40;
      tree(back, x, y, .7 + random() * .65, '#294349');
    }
    for (let x = 20; x < W; x += 26) {
      const y = 179 + Math.sin(x / 130) * 13;
      line(back, '#0d1a21', 3, [x, y + 12], [x, y - 24], [x + 2, y - 27]);
      line(back, '#3d555a', 1, [x + 2, y + 1], [x + 2, y - 23]);
      line(back, '#182c32', 3, [x, y - 6], [x + 26, 173 + Math.sin((x + 26) / 130) * 13]);
    }
    crypt(back, 520, 200, tint);
    crypt(back, 1176, 207, tint);
    drawSeal(back, tint);
    for (let i = 0; i < 38; i++) {
      const x = 32 + random() * (W - 64);
      const y = i < 22 ? 197 + random() * 80 : 524 + random() * 141;
      stone(back, x, y, .44 + random() * .65, i % 3 === 0);
    }
    for (const [x, y, size] of [[19, 560, 1.25], [1244, 450, 1.48], [1195, 643, 1.27], [150, 663, 1.17]]) {
      tree(back, x, y, size, '#355052');
    }
    for (const [x, y] of [[164, 267], [498, 201], [758, 229], [1097, 282], [1130, 544], [666, 548], [279, 532]]) {
      ellipse(back, x, y, 56, 29, gradient(back, x, y, 55, [0, '#fac27250'], [1, '#fac27200']));
      line(back, '#65483c', 3, [x - 4, y + 4], [x + 4, y + 4]);
      ellipse(back, x, y - 1, 2.6, 5.6, '#fbd49b');
      ellipse(back, x, y, 1.3, 3, '#fff2c4');
    }
    back.fillStyle = gradient(back, 773, 343, 741, [0, '#02040a00'], [.62, '#02040a0b'], [1, '#02040add']);
    back.fillRect(0, 0, W, H);
  }

  const fx = [];
  let shake = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function effects(events) {
    for (const e of events) {
      const { kind, x, y, color = PALETTE.mint } = e;
      if (kind === 'kill' || kind === 'impact' || kind === 'burst' || kind === 'hurt' || kind === 'pickup') {
        const count = kind === 'burst' ? 32 : kind === 'impact' ? 5 : 13;
        for (let i = 0; i < count; i++) {
          const angle = Math.random() * TAU, speed = 40 + Math.random() * (kind === 'burst' ? 360 : 170);
          fx.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: .58, max: .58,
            size: 1 + Math.random() * 3.5, kind: 'spark', color: kind === 'hurt' ? PALETTE.ember : color });
        }
      }
      if (['burst', 'rift', 'fire', 'hurt'].includes(kind)) {
        fx.push({ x, y, kind, color: kind === 'hurt' ? PALETTE.ember : color, angle: e.angle, life: kind === 'rift' ? .75 : .42, max: kind === 'rift' ? .75 : .42 });
      }
      if (kind === 'kill' || kind === 'pickup') {
        fx.push({ x, y: y - 28, kind: 'label', color, life: .96, max: .96,
          label: e.label || ('+' + e.points + (e.combo > 2 ? '  ×' + e.combo : '')) });
      }
      if (!reduced && kind === 'burst') shake = .28;
      if (!reduced && kind === 'hurt') shake = .34;
    }
    if (fx.length > 360) fx.splice(0, fx.length - 360);
  }

  function drawEffects(dt) {
    for (let i = fx.length - 1; i >= 0; i--) {
      const p = fx[i];
      p.life -= dt;
      if (p.life <= 0) { fx.splice(i, 1); continue; }
      const fade = p.life / p.max;
      ctx.globalAlpha = fade;
      if (p.kind === 'spark') {
        p.x += p.vx * dt; p.y += p.vy * dt; p.vy += dt * 85;
        line(ctx, p.color, p.size, [p.x, p.y], [p.x - p.vx * .029, p.y - p.vy * .029]);
      } else if (p.kind === 'label') {
        p.y -= dt * 40;
        ctx.font = '800 17px system-ui';
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#070e15';
        ctx.lineWidth = 4;
        ctx.strokeText(p.label, p.x, p.y);
        ctx.fillStyle = p.color;
        ctx.fillText(p.label, p.x, p.y);
      } else if (p.kind === 'fire') {
        if (fade > .74) {
          const x = p.x + Math.cos(p.angle) * 28, y = p.y + Math.sin(p.angle) * 28 - 19;
          ellipse(ctx, x, y, 26, 26, gradient(ctx, x, y, 26, [0, p.color], [1, p.color + '00']));
        }
      } else {
        const radius = 10 + (1 - fade) * (p.kind === 'burst' ? PLAYER.burstRange : 44);
        ring(ctx, p.x, p.y, radius, radius * .65, p.color, p.kind === 'burst' ? 5 : 2);
        ring(ctx, p.x, p.y, radius * .83, radius * .54, p.color + '72');
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawDrop(drop, time) {
    const bob = Math.sin(time * 4 + drop.x) * 4;
    const color = drop.type === 'heal' ? '#ffa78d' : WEAPONS[drop.type].color;
    ctx.save();
    if (drop.life < 2) ctx.globalAlpha = .36 + Math.abs(Math.sin(time * 11)) * .64;
    ring(ctx, drop.x, drop.y, 21, 9, color + 'a0');
    ellipse(ctx, drop.x, drop.y - 13, 31, 31, gradient(ctx, drop.x, drop.y - 13, 31, [0, color + '78'], [1, color + '00']));
    ctx.translate(drop.x, drop.y - 15 + bob);
    path(ctx, '#1e2934', [0, -12], [10, 0], [0, 12], [-10, 0]);
    line(ctx, color, 2, [0, -12], [10, 0], [0, 12], [-10, 0], [0, -12]);
    if (drop.type === 'heal') {
      line(ctx, color, 2, [-4, 0], [4, 0]);
      line(ctx, color, 2, [0, -4], [0, 4]);
    } else line(ctx, color, 2, [-3, 3], [3, -3]);
    ctx.restore();
  }

  function demo(time) {
    const cast = [
      ['husk', 769, 311], ['vampire', 1030, 336], ['wraith', 1127, 405],
      ['brute', 1000, 488], ['husk', 745, 443], ['wraith', 900, 287], ['vampire', 1150, 510],
    ].map(([type, x, y], i) => ({
      type, x: x + Math.sin(time * .65 + i) * 14, y: y + Math.cos(time * .57 + i) * 12,
      angle: Math.atan2(390 - y, 880 - x), seed: i,
    }));
    cast.push({ x: 880, y: 389, angle: -.36 + Math.sin(time) * .18, hero: true });
    cast.sort((a, b) => a.y - b.y);
    const phase = (time * .86) % 1;
    for (let i = 0; i < 6; i++) {
      const x = 760 + (time * (13 + i) + i * 54) % 460;
      const y = 81 + Math.sin(time * .9 + i) * 17 + i * 7;
      const wing = Math.sin(time * 8 + i) * 6;
      path(ctx, '#0a1722dd', [x - 10, y + wing], [x - 4, y - 2], [x, y], [x + 4, y - 3], [x + 10, y + wing], [x + 5, y + 1], [x, y + 4], [x - 5, y + 1]);
    }
    ctx.globalAlpha = 1 - phase;
    ring(ctx, 880, 391, 49 + phase * 140, 25 + phase * 68, '#73f8d593', 1.8);
    ctx.globalAlpha = 1;
    for (const actor of cast) body(ctx, actor, time, actor.hero);
  }

  function draw(state, time, dt) {
    backdrop(state.level);
    const scale = canvas.width / W;
    ctx.setTransform(scale, 0, 0, canvas.height / H, 0, 0);
    ctx.fillStyle = PALETTE.ink;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    shake = Math.max(0, shake - dt);
    if (shake) ctx.translate((Math.random() - .5) * shake * 29, (Math.random() - .5) * shake * 21);
    ctx.drawImage(scenery, 0, 0);
    const showTitle = state.phase === 'title';
    const tint = LEVELS[state.level].tint;
    const fogX = 845 + Math.sin(time * .34) * 120;
    ctx.fillStyle = gradient(ctx, fogX, 344, 495, [0, tint + '16'], [1, tint + '00']);
    ctx.fillRect(0, 125, W, 550);
    for (const mote of specks) {
      const x = mote.x + Math.sin(time * .48 + mote.phase) * 30;
      const y = mote.y + Math.cos(time * .63 + mote.phase) * 13;
      ctx.globalAlpha = .21 + .44 * (1 + Math.sin(time * 1.9 + mote.phase)) / 2;
      ellipse(ctx, x, y, mote.size, mote.size, showTitle ? '#f6c693' : tint);
    }
    ctx.globalAlpha = 1;
    if (showTitle) demo(time);
    else if (state.player) {
      for (const drop of state.drops) drawDrop(drop, time);
      const p = state.player;
      if (p.target) {
        ring(ctx, p.target.x, p.target.y, 11, 7, '#b0ffea95', 1.5);
        ellipse(ctx, p.target.x, p.target.y, 2, 2, PALETTE.mint);
      }
      const actors = state.enemies.filter(e => e.age >= 0).concat(p).sort((a, b) => a.y - b.y);
      for (const actor of actors) {
        const hero = actor === p;
        if (hero && p.shield > 0 && Math.floor(time * 16) % 2) ctx.globalAlpha = .48;
        body(ctx, actor, time, hero);
        ctx.globalAlpha = 1;
      }
      for (const shot of state.shots) {
        line(ctx, shot.color + '7a', 5, [shot.x - shot.vx * 31, shot.y - shot.vy * 31 - 12], [shot.x, shot.y - 12]);
        ellipse(ctx, shot.x, shot.y - 12, 4, 3, '#effff0');
      }
    }
    drawEffects(dt);
    ctx.restore();
    if (shake && state.player && state.player.shield > .72) {
      ctx.fillStyle = gradient(ctx, W / 2, H / 2, 710, [0, '#bf324000'], [.43, '#bf324000'], [1, '#d6394460']);
      ctx.fillRect(0, 0, W, H);
    }
  }

  return { draw, effects, clear: () => { fx.length = 0; shake = 0; } };
}
