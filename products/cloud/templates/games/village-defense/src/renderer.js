import { ENEMIES, FIELD, PALETTE, STAGES } from './config.js';

const { width: W, height: H, gateY, heroY } = FIELD;
const TAU = Math.PI * 2;

function gradient(c, y, bottom, ...colors) {
  const fill = c.createLinearGradient(0, y, 0, bottom);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function shape(c, fill, draw, stroke, weight = 1) {
  c.beginPath();
  draw(c);
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = weight;
    c.stroke();
  }
}

function oval(c, x, y, rx, ry, fill) {
  shape(c, fill, p => p.ellipse(x, y, rx, ry, 0, 0, TAU));
}

function polygon(c, fill, points, stroke, weight) {
  shape(c, fill, p => {
    p.moveTo(...points[0]);
    for (const point of points.slice(1)) p.lineTo(...point);
  }, stroke, weight);
}

function rounded(c, x, y, w, h, r, fill) {
  shape(c, fill, p => p.roundRect(x, y, w, h, r));
}

function tree(c, x, y, s, variant = 0) {
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  oval(c, 4, 1, 28, 8, '#163b344a');
  rounded(c, -3, -31, 7, 32, 3, '#654e36');
  const canopy = variant ? ['#d0d67a', '#7fa354', '#346957'] : ['#9dd77b', '#4d9a64', '#265e52'];
  const fill = gradient(c, -69, -9, ...canopy);
  oval(c, -14, -32, 17, 20, fill);
  oval(c, 13, -31, 19, 21, fill);
  oval(c, -2, -48, 21, 25, fill);
  oval(c, -10, -55, 10, 5, '#f6f6ac43');
  oval(c, 12, -41, 5, 3, '#ffffb937');
  c.restore();
}

function cottage(c, x, y, s, roof = 'red') {
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  oval(c, 5, 3, 45, 10, '#143d385c');
  polygon(c, '#b68a56', [[27,-43],[44,-55],[44,-9],[27,0]]);
  rounded(c, -31, -55, 61, 54, 4, gradient(c, -50, 0, '#fff0bb', '#d5a36d'));
  rounded(c, 22, -80, 11, 33, 2, '#a97156');
  rounded(c, 19, -82, 17, 5, 2, '#edba8a');
  const tile = roof === 'blue' ? ['#77bfc2', '#3a747f', '#273e59'] : ['#eab173', '#bc6953', '#693d4e'];
  polygon(c, tile[2], [[-4,-99],[24,-91],[51,-57],[35,-50]]);
  polygon(c, gradient(c, -100, -49, ...tile), [[-40,-49],[-4,-101],[36,-49]], '#613f4744', 2);
  for (let row = 0; row < 4; row++) {
    const y = -83 + row * 9;
    rounded(c, -11 - row * 6, y, 15 + row * 13, 2, 1, '#ffe2b64f');
  }
  rounded(c, -8, -27, 18, 27, [8, 8, 1, 1], '#6b5041');
  rounded(c, -5, -23, 12, 23, [5, 5, 0, 0], '#92704b');
  oval(c, 4, -12, 1.4, 1.4, '#ffca69');
  for (const wx of [-25, 15]) {
    rounded(c, wx, -35, 12, 13, [4, 4, 2, 2], '#765045');
    rounded(c, wx + 2, -33, 8, 9, 2, '#ffd277');
    rounded(c, wx + 5, -33, 1.5, 9, 0, '#96694a');
  }
  c.restore();
}

function tower(c, x, y, s, time, rank = 0) {
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  oval(c, 3, 5, 32, 9, '#16352d74');
  polygon(c, gradient(c, -60, 1, '#ead8a8', '#7b8a72'), [[-18,-60],[19,-60],[24,0],[-24,0]], '#4e5b4b', 2);
  polygon(c, '#526f664e', [[9,-60],[19,-60],[24,0],[11,0]]);
  for (let i = 0; i < 4; i++) {
    rounded(c, -20 + i % 2 * 5, -13 - i * 11, 14, 2, 1, '#fff1c65d');
    rounded(c, 7 - i % 2 * 4, -8 - i * 11, 12, 2, 1, '#474e4a46');
  }
  rounded(c, -6, -46, 12, 18, [6, 6, 1, 1], '#333a3c');
  rounded(c, -3, -42, 6, 12, [4, 4, 1, 1], rank ? '#a8f8e6' : '#ffbf70');
  rounded(c, -25, -65, 50, 10, 3, '#d4ac7e');
  polygon(c, gradient(c, -99, -59, '#c5e4b1', rank ? '#3f9d85' : '#427f71', '#234948'), [[-33,-58],[-1,-101],[34,-58]], '#26484b', 2);
  polygon(c, '#fff1b457', [[-25,-60],[-1,-97],[-8,-62]]);
  const flutter = Math.sin(time * 4.5 + x) * 4;
  rounded(c, -2, -128, 2, 28, 1, '#79583c');
  shape(c, gradient(c, -128, -108, '#ffe4a0', rank ? '#60cdb2' : '#c77b51'), p => {
    p.moveTo(0, -128);
    p.quadraticCurveTo(12, -131 + flutter, 26, -122);
    p.lineTo(19, -117);
    p.lineTo(24, -111);
    p.quadraticCurveTo(13, -119 + flutter, 0, -114);
  });
  oval(c, -1, -129, 2.7, 2.7, '#ffdb82');
  if (rank) {
    oval(c, -1, -100, 8, 8, '#82f7d853');
    polygon(c, '#c2ffea', [[-1,-109],[4,-100],[-1,-93],[-6,-100]]);
  }
  c.restore();
}

function wall(c, y) {
  rounded(c, 61, y - 18, 310, 21, 5, '#263e3980');
  rounded(c, 59, y - 24, 314, 22, 4, gradient(c, y - 25, y, '#e7d5a1', '#8c8d6f'));
  for (let x = 69; x <= 365; x += 21) {
    rounded(c, x, y - 29, 13, 8, 1, '#dfc195');
    rounded(c, x - 6, y - 13, 14, 1.5, 1, '#6d75665e');
  }
  rounded(c, 182, y - 48, 68, 50, [29, 29, 4, 4], '#6a7760');
  rounded(c, 186, y - 46, 60, 47, [26, 26, 3, 3], '#e6c78c');
  rounded(c, 193, y - 39, 46, 39, [21, 21, 1, 1], gradient(c, y - 40, y, '#614734', '#b1804f'));
  for (let x = 199; x < 237; x += 8) rounded(c, x, y - 30, 1.8, 29, 1, '#4e382b8c');
  rounded(c, 195, y - 19, 42, 4, 1, '#624b42');
  rounded(c, 195, y - 7, 42, 3, 1, '#624b42');
  oval(c, 216, y - 13, 3, 3, '#ffe09b');
}

function seeded() {
  let value = 52739;
  return () => ((value = (Math.imul(value, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function landscape(c, tint) {
  shape(c, gradient(c, 128, 760, '#d5e6a2', tint, '#193d35'), p => {
    p.moveTo(0, 167);
    p.bezierCurveTo(91, 109, 122, 167, 214, 166);
    p.bezierCurveTo(308, 180, 365, 105, W, 148);
    p.lineTo(W, H);
    p.lineTo(0, H);
  });
  shape(c, gradient(c, 157, 577, '#9ec580', tint, '#244b3c'), p => {
    p.moveTo(0, 219);
    p.bezierCurveTo(72, 174, 151, 186, 207, 164);
    p.bezierCurveTo(265, 193, 355, 164, W, 225);
    p.lineTo(W, H);
    p.lineTo(0, H);
  });
  const road = (fill, inset) => shape(c, fill, p => {
    p.moveTo(174 + inset, 164);
    p.quadraticCurveTo(137 + inset, 278, 111 + inset, 380);
    p.quadraticCurveTo(106 + inset, 483, 75 + inset, gateY);
    p.lineTo(122 + inset, H);
    p.lineTo(310 - inset, H);
    p.lineTo(357 - inset, gateY);
    p.quadraticCurveTo(318 - inset, 469, 317 - inset, 380);
    p.quadraticCurveTo(295 - inset, 256, 258 - inset, 164);
  });
  road('#28564373', 0);
  road(gradient(c, 160, H, '#e8dd9d', '#bfa377', '#8c7854'), 7);
  for (const lane of [-1, 1]) {
    c.beginPath();
    c.moveTo(216 + lane * 17, 177);
    c.quadraticCurveTo(216 + lane * 20, 330, 216 + lane * 43, 568);
    c.setLineDash([4, 14]);
    c.strokeStyle = '#fff1c15b';
    c.lineWidth = 1.4;
    c.stroke();
    c.setLineDash([]);
  }
  const random = seeded();
  for (let i = 0; i < 530; i++) {
    const x = random() * W;
    const y = 161 + random() * 602;
    const size = 0.7 + (y / H) * random() * 3;
    const roadWidth = 43 + (Math.min(y, gateY) - 164) * 0.207;
    const onRoad = Math.abs(x - 216) < roadWidth;
    oval(c, x, y, size * (onRoad ? 1.6 : 1), size * 0.44, onRoad ? '#624d3950' : '#e5f68e3d');
    if (!onRoad && i % 6 === 0) {
      rounded(c, x, y - size * 2.5, 1, size * 3, 0, '#2b6a49');
      oval(c, x, y - size * 2, size * 0.76, size * 0.65, i % 4 ? '#fff2aa' : '#f4a1a0');
    }
  }
  const grove = [[14,211,.53],[46,207,.48],[77,234,.6],[24,274,.76],[376,222,.61],[415,245,.82],
    [104,278,.46],[339,275,.52],[66,315,.82],[12,359,1.14],[405,341,.9],[362,390,.7],
    [50,438,1.17],[412,470,1.24],[10,552,.9],[424,578,1.18],[10,725,1.34],[419,734,1.39]];
  grove.forEach(([x, y, s], index) => tree(c, x, y, s, index % 3 === 0));
  cottage(c, 64, 664, 0.77, 'red');
  cottage(c, 360, 663, 0.82, 'blue');
  cottage(c, 105, 721, 0.71, 'blue');
  cottage(c, 326, 724, 0.73);
}

function hero(c, x, time, moving) {
  const step = moving ? Math.sin(time * 21) * 5 : 0;
  c.save();
  c.translate(x, heroY + Math.sin(time * 4));
  oval(c, 1, 1, 21, 6, '#1e423d80');
  rounded(c, -10, -11 + step, 8, 12, 3, '#324955');
  rounded(c, 3, -11 - step, 8, 12, 3, '#324955');
  polygon(c, gradient(c, -31, -4, '#f6bb68', '#b56542'), [[-8,-34],[11,-32],[17,-5],[-17,-7]]);
  rounded(c, -12, -31, 24, 22, 8, gradient(c, -32, -7, '#a8ebce', '#3b887e', '#254e53'));
  rounded(c, -10, -16, 20, 4, 1, '#493c39');
  rounded(c, -3, -17, 6, 5, 1, '#f8c972');
  oval(c, 0, -38, 10, 11, '#f1bc86');
  shape(c, gradient(c, -53, -34, '#b1e7b3', '#326960'), p => {
    p.moveTo(-13,-35); p.quadraticCurveTo(-17,-48,2,-54); p.quadraticCurveTo(12,-49,12,-38); p.lineTo(4,-36);
  });
  oval(c, -5, -46, 6, 2, '#f2f5b073');
  c.strokeStyle = '#412f31';
  c.lineWidth = 4;
  c.beginPath();
  c.arc(15, -24, 12, -1.22, 1.22);
  c.stroke();
  c.strokeStyle = '#f6c477';
  c.lineWidth = 2;
  c.stroke();
  c.beginPath();
  c.moveTo(19, -35);
  c.lineTo(19, -13);
  c.lineWidth = 1;
  c.stroke();
  c.restore();
}

function monster(c, enemy, time, health = true) {
  const { type, x, y, seed, flash, hp, maxHp } = enemy;
  const { colors, radius: r } = ENEMIES[type];
  const hop = Math.sin(time * (type === 'r' ? 14 : 7) + seed) * 2;
  const lift = type === 'w' ? 8 : 0;
  c.save();
  c.translate(x, y);
  oval(c, 2, 1, r * 0.99, r * 0.28, '#25393962');
  c.translate(0, hop - lift);
  const coat = flash > 0 ? '#fff7db' : gradient(c, -r * 2, -2, ...colors);
  const dark = colors[2];
  if (type === 'g') {
    for (const side of [-1, 1]) {
      rounded(c, side * r * 0.74 - 6, -r * 1.14, 13, r, 4, dark);
      rounded(c, side * r * 0.49 - 6, -r * 0.49, 13, r * 0.46, 3, dark);
    }
    polygon(c, coat, [[-r,-r*.47],[-r*.9,-r*1.55],[-r*.47,-r*1.94],[r*.54,-r*1.94],[r,-r*1.43],[r*.93,-r*.35],[0,0]], dark, 1.6);
  } else if (type === 'w') {
    shape(c, coat, p => {
      p.moveTo(0,-r*2.25); p.bezierCurveTo(r*1.65,-r*1.9,r*1.13,-r*.45,r*.38,-r*.31);
      p.quadraticCurveTo(-r*.3,-r*.14,-r*.9,r*.26); p.quadraticCurveTo(-r*.58,-r*.28,-r*.98,-r*.97);
      p.quadraticCurveTo(-r*1.25,-r*1.8,0,-r*2.25);
    }, dark);
  } else {
    for (const side of [-1, 1]) {
      polygon(c, colors[0], [[side*r*.55,-r*1.03],[side*r*(type === 's' ? 0.82 : 1.1),-r*2.01],[side*r*.15,-r*1.55]], dark, 1.2);
      oval(c, side*r*.61, -r*.22, r*.4, r*.24, dark);
    }
    oval(c, 0, -r*.94, r, r*.84, dark);
    oval(c, 0, -r*.99, r*.94, r*.79, coat);
  }
  if (type === 'b') polygon(c, '#f8ca73', [[-r*.5,-r*1.54],[-r*.6,-r*2.15],[-r*.2,-r*1.94],[0,-r*2.39],[r*.27,-r*1.94],[r*.59,-r*2.18],[r*.5,-r*1.54]], '#884d55', 1.5);
  oval(c, -r*.34, -r*1.32, r*.31, r*.12, '#fff8dc69');
  for (const side of [-1, 1]) {
    oval(c, side * r*.32, -r*1.02, r*.18, r*.19, '#283446');
    oval(c, side * r*.32 - 0.8, -r*1.08, r*.067, r*.077, '#fff1c5');
  }
  rounded(c, -r*.17, -r*.71, r*.34, r*.12, 1, dark);
  if (health && (hp < maxHp || type === 'b')) {
    rounded(c, -r, -r * 2.58, r * 2, 4, 2, '#20323cbd');
    rounded(c, -r + 1, -r * 2.58 + 1, (r * 2 - 2) * hp / maxHp, 2, 1, type === 'b' ? PALETTE.coral : PALETTE.teal);
  }
  c.restore();
}

export function createRenderer(canvas, reducedMotion) {
  const c = canvas.getContext('2d');
  const wallpaper = new Image();
  wallpaper.src = './assets/bg.jpg';
  const layers = new Map();
  const particles = [];
  const labels = [];
  const rings = [];
  let shake = 0;
  let flash = 0;

  function scenery(level, title) {
    const id = level + ':' + title;
    if (!layers.has(id)) {
      const layer = document.createElement('canvas');
      layer.width = W * 2;
      layer.height = H * 2;
      const paint = layer.getContext('2d');
      paint.scale(2, 2);
      landscape(paint, STAGES[level].tint);
      if (title) {
        paint.globalCompositeOperation = 'destination-in';
        paint.fillStyle = gradient(paint, 672, H, '#000', '#0000');
        paint.fillRect(0, 0, W, H);
      }
      if (layers.size >= 3) layers.delete(layers.keys().next().value);
      layers.set(id, layer);
    }
    c.drawImage(layers.get(id), 0, 0, W, H);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
  }

  function burst(x, y, color, count) {
    for (let i = 0; i < count && particles.length < 230; i++) {
      const angle = Math.random() * TAU;
      const speed = 25 + Math.random() * 105;
      const life = .26 + Math.random() * .43;
      particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 21,
        life, total: life, radius: 1.3 + Math.random() * 2.7, color });
    }
  }

  function event(e) {
    switch (e.type) {
      case 'spawn': burst(e.x, e.y - 8, PALETTE.teal, 5); break;
      case 'shot': burst(e.x, e.y, PALETTE.gold, 3); break;
      case 'hit': burst(e.x, e.y, ENEMIES[e.kind].colors[0], 5); break;
      case 'kill':
        burst(e.x, e.y, ENEMIES[e.kind].colors[0], 15);
        labels.push({ x: e.x, y: e.y - 16, life: .88, text: e.combo > 1 ? '+' + e.points + '  /  ×' + e.combo : '+' + e.points });
        break;
      case 'breach':
        shake = Math.max(shake, 9);
        flash = .25;
        burst(e.x, e.y, PALETTE.coral, 21);
        break;
      case 'skill':
        shake = Math.max(shake, 6);
        rings.push({ x: e.x, y: e.y, life: .62 });
        burst(e.x, e.y, PALETTE.gold, 38);
        break;
      case 'win': burst(W / 2, 520, PALETTE.gold, 65); break;
    }
  }

  function reset() {
    particles.length = labels.length = rings.length = 0;
    shake = flash = 0;
  }

  function render(game, dt, time) {
    const ambient = reducedMotion.matches ? 0 : time;
    const title = game.phase === 'title' || game.phase === 'armory';
    c.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    c.fillStyle = gradient(c, 0, H, '#c2dde9', '#86c8c9', '#557f56');
    c.fillRect(0, 0, W, H);
    if (wallpaper.complete && wallpaper.naturalWidth) {
      const scale = Math.max(canvas.width / wallpaper.naturalWidth, canvas.height / wallpaper.naturalHeight);
      const w = wallpaper.naturalWidth * scale * W / canvas.width;
      const h = wallpaper.naturalHeight * scale * H / canvas.height;
      c.drawImage(wallpaper, (W - w) / 2, (H - h) / 2, w, h);
    }
    c.save();
    if (title) {
      c.translate(0, 235);
      c.scale(1, .55);
    } else if (!reducedMotion.matches && shake > .15) {
      c.translate((Math.random() - .5) * shake, (Math.random() - .5) * shake);
    }
    scenery(game.level, title);
    if (title) {
      cottage(c, 169, 591, 1.01, 'blue');
      cottage(c, 250, 569, 1.18);
      cottage(c, 308, 601, .88);
      tree(c, 119, 573, 1.1);
      tree(c, 327, 527, 1.23, true);
      for (let i = 0; i < 3; i++) {
        monster(c, { type: ['s','w','r'][i], x: 131 + i * 86 + Math.sin(ambient + i) * 9,
          y: 386 + i % 2 * 41, seed: i, flash: 0 }, ambient, false);
      }
    }
    wall(c, gateY);
    tower(c, 61, gateY + 2, title ? 1.2 : 1, ambient, game.ranks.towers);
    tower(c, 371, gateY + 2, title ? 1.2 : 1, ambient, game.ranks.towers);
    if (game.aimTime > 0 && !title) {
      c.globalAlpha = Math.min(.7, game.aimTime);
      oval(c, game.targetX, heroY + 4, 20, 5, '#fff0ad');
      c.globalAlpha = 1;
    }
    hero(c, game.x, ambient, Math.abs(game.x - game.targetX) > 1);
    for (const enemy of game.enemies) monster(c, enemy, ambient);
    for (const a of game.arrows) {
      c.save();
      c.translate(a.x, a.y);
      c.rotate(a.angle);
      const trail = c.createLinearGradient(-29, 0, 5, 0);
      trail.addColorStop(0, '#fff8d100');
      trail.addColorStop(1, a.tower ? PALETTE.teal : PALETTE.trail);
      rounded(c, -29, -1.6, 34, 3.2, 2, trail);
      oval(c, 3, 0, 4, 2.3, '#fff9db');
      c.restore();
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 102 * dt;
      c.globalAlpha = p.life / p.total;
      oval(c, p.x, p.y, p.radius, p.radius * .73, p.color);
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      const ring = rings[i];
      ring.life -= dt;
      if (ring.life <= 0) { rings.splice(i, 1); continue; }
      const radius = 18 + (1 - ring.life / .62) * 450;
      c.globalAlpha = ring.life / .62 * .8;
      c.strokeStyle = PALETTE.gold;
      c.lineWidth = 3 + ring.life * 7;
      c.beginPath();
      c.arc(ring.x, ring.y, radius, 0, TAU);
      c.stroke();
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) { labels.splice(i, 1); continue; }
      c.globalAlpha = Math.min(1, label.life * 3);
      c.font = '800 15px system-ui';
      c.textAlign = 'center';
      c.lineWidth = 3;
      c.strokeStyle = PALETTE.ink;
      c.fillStyle = PALETTE.cream;
      const y = label.y - (1 - label.life) * 33;
      c.strokeText(label.text, label.x, y);
      c.fillText(label.text, label.x, y);
    }
    c.restore();
    shake = Math.max(0, shake - dt * 44);
    flash = Math.max(0, flash - dt);
    if (flash && !reducedMotion.matches) {
      c.globalAlpha = flash * .8;
      c.fillStyle = '#ff765e';
      c.fillRect(0, 0, W, H);
    }
    const shade = title
      ? gradient(c, 405, H, '#142f2700', '#173c2a28', '#112c26')
      : gradient(c, 599, H, '#122e2800', '#122e28c9');
    c.globalAlpha = 1;
    c.fillStyle = shade;
    c.fillRect(0, 0, W, H);
    for (let i = 0; i < 18; i++) {
      const x = (i * 83 + ambient * (6 + i % 4)) % W;
      const y = (i * 51 + 295 + Math.sin(ambient + i) * 12) % 395 + 278;
      c.globalAlpha = .25 + (Math.sin(ambient * 2 + i) + 1) * .2;
      oval(c, x, y, i % 3 + .7, i % 3 + .7, PALETTE.cream);
    }
    c.globalAlpha = 1;
  }

  resize();
  return { render, resize, event, reset };
}
