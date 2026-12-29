import { FIELD, STAGES, COLORS } from './config.js';

const W = FIELD.width;
const H = FIELD.height;
const TAU = Math.PI * 2;
const SILVER = ['#edf4ff', '#74889e', '#192838'];
const DARK = ['#708397', '#334052', '#101824'];
const JOINT = ['#48566a', '#1f2736', '#0a101a'];
const paint = (ctx, color, colors) => {
  const gradient = ctx.createLinearGradient(0, -90, 56, 20);
  gradient.addColorStop(0, colors[0]);
  gradient.addColorStop(.52, color || colors[1]);
  gradient.addColorStop(1, colors[2]);
  return gradient;
};
const noise = n => Math.sin(n * 127.1 + 311.7) * 43758.5453 % 1;

function poly(ctx, points, fill, stroke = '#0a101c', width = 1.2) {
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function line(ctx, points, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function oval(ctx, x, y, rx, ry, fill, stroke, width = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(.01, rx), Math.max(.01, ry), 0, 0, TAU);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function bar(ctx, x, y, width, height, ratio, color) {
  ctx.fillStyle = '#0a111d';
  ctx.fillRect(x - 1, y - 1, width + 2, height + 2);
  ctx.fillStyle = '#3a333c';
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, width * ratio, height);
}

function drawMech(ctx, unit, now, hero = false) {
  const tint = unit.spec?.color || COLORS.player;
  const size = hero ? 2.38 : (unit.spec?.scale || 1) * .85;
  const step = unit.moving ? Math.sin(now * 19 + unit.x) * 5 : 0;
  const lift = hero ? Math.sin(now * 2.6) * 1.5 : Math.abs(step) * .35;
  const hit = unit.flash > .08;
  const punch = Math.sin(Math.min(1, (unit.pose || unit.attack || 0) / .25) * Math.PI) * 24;
  ctx.save();
  ctx.translate(unit.x, unit.z);
  ctx.scale(size, size);
  const shadow = ctx.createRadialGradient(0, 0, 5, 0, 0, 60);
  shadow.addColorStop(0, '#060b14d9');
  shadow.addColorStop(1, '#060b1400');
  ctx.save();
  ctx.scale(1, .32);
  oval(ctx, 0, 0, 61, 55, shadow);
  ctx.restore();
  if (!hero && (!unit.spec || unit.windup > 0)) {
    oval(ctx, 0, 0, 34, 12, '#070f2070', tint + '88');
    line(ctx, [-36, 1, -29, 3], tint, 2);
    line(ctx, [36, 1, 29, 3], tint, 2);
  }

  ctx.scale(unit.facing || 1, 1);
  ctx.translate(0, -lift);
  const steel = paint(ctx, hit ? '#ffffff' : null, SILVER);
  const dark = paint(ctx, null, DARK);
  const joint = paint(ctx, null, JOINT);
  const accent = paint(ctx, tint, ['#fff8da', '', '#253c50']);
  const accentDark = tint + '66';

  // Pistons, rear struts and the shoulder-mounted launcher.
  if (unit.type === 'gunner') {
    for (const offset of [-15, 4]) {
      ctx.save();
      ctx.translate(offset, 0);
      poly(ctx, [-37,-57,-49,-68,-48,-101,-39,-105,-31,-97,-30,-70], dark);
      poly(ctx, [-46,-100,-39,-102,-34,-98,-35,-92,-44,-92], '#10192b', tint);
      line(ctx, [-43,-90,-43,-72], tint, 2);
      ctx.restore();
    }
  } else if (unit.type === 'brute' || unit.type === 'warden') {
    poly(ctx, [-29,-52,-52,-51,-61,-68,-51,-82,-28,-85,-21,-72], steel);
    poly(ctx, [-55,-67,-49,-77,-32,-79,-28,-71,-37,-59,-51,-60], dark);
    line(ctx, [-50,-69,-38,-71,-33,-74], tint, 3);
    if (unit.type === 'warden') {
      poly(ctx, [-33,-78,-39,-101,-28,-94,-21,-80], accent);
      poly(ctx, [20,-75,26,-97,37,-105,33,-77], accent);
    }
  } else if (!unit.type) {
    poly(ctx, [-37,-55,-46,-63,-47,-92,-36,-88,-31,-57], dark);
    poly(ctx, [-49,-91,-39,-97,-25,-92,-31,-84,-45,-84], steel);
    poly(ctx, [-48,-92,-39,-96,-38,-91,-45,-89], '#121f2c', null);
  }
  poly(ctx, [-34,-51,-28,-35,-21,-37,-20,-59], joint);
  poly(ctx, [17,-54,30,-52,31,-26,19,-21,10,-43], joint);

  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(side * 16, side * step);
    ctx.scale(side, 1);
    poly(ctx, [-12,-41,12,-40,19,-30,13,-14,-1,-12,-11,-23], dark);
    line(ctx, [7,-39,10,-22,6,-12], '#8094aa', 2);
    poly(ctx, [-9,-25,10,-27,16,-20,12,-7,3,-2,-11,-7,-14,-16], steel);
    poly(ctx, [-13,-16,-5,-19,2,-15,1,-8,-9,-8], accentDark);
    poly(ctx, [-8,-9,9,-9,22,-2,22,4,-13,4,-15,-2], joint);
    poly(ctx, [-13,-2,19,-1,21,2,-12,2], dark, null);
    line(ctx, [6,-5,12,-4,17,-2], '#9dabb8', 1);
    ctx.restore();
  }

  // Far arm and heavy layered torso.
  poly(ctx, [-36,-71,-47,-66,-53,-48,-46,-38,-36,-43,-27,-57], dark);
  poly(ctx, [-48,-55,-37,-55,-35,-47,-43,-42,-53,-46], steel);
  poly(ctx, [-28,-65,-14,-79,15,-80,34,-67,34,-49,22,-36,-15,-34,-29,-48], joint);
  poly(ctx, [-27,-65,-12,-76,12,-77,32,-65,25,-49,12,-42,-12,-43,-23,-52], steel);
  poly(ctx, [-27,-65,-13,-69,-4,-58,-14,-49,-23,-52], dark);
  poly(ctx, [31,-64,17,-68,7,-58,12,-48,25,-50], dark);
  poly(ctx, [-14,-51,-6,-59,7,-59,14,-51,8,-44,-7,-44], '#112333');
  poly(ctx, [-9,-51,-4,-55,6,-55,10,-51,5,-47,-5,-47], accent, tint, 1);
  line(ctx, [-20,-61,-15,-63,-9,-58], tint, 1.7);
  line(ctx, [23,-61,18,-63,12,-58], tint, 1.5);
  poly(ctx, [-16,-43,14,-43,18,-37,8,-33,-8,-33,-16,-36], dark);
  line(ctx, [-6,-39,8,-39], '#91a1b0');

  ctx.save();
  ctx.translate(punch, -punch * .32);
  poly(ctx, [21,-72,39,-77,51,-66,45,-50,28,-50,19,-61], dark);
  poly(ctx, [20,-70,39,-75,49,-66,42,-58,26,-57], steel);
  poly(ctx, [29,-69,39,-71,44,-67,37,-65,29,-65], accent, null);
  line(ctx, [25,-60,38,-60,45,-64], '#a9b9c8', 1);
  poly(ctx, [31,-54,46,-56,53,-44,49,-32,32,-29,26,-39], joint);
  poly(ctx, [31,-47,43,-49,53,-42,49,-35,33,-34,29,-40], steel);
  poly(ctx, [38,-43,52,-42,50,-36,39,-37], accentDark, null);
  line(ctx, [35,-36,48,-35], tint, 1.6);
  ctx.restore();

  // Helmet and inset visor.
  poly(ctx, [-15,-79,-13,-96,0,-103,14,-98,20,-87,13,-75,-5,-74], joint);
  poly(ctx, [-14,-88,-12,-95,1,-100,13,-96,17,-88,4,-90], steel);
  poly(ctx, [-12,-88,4,-90,16,-87,10,-81,-6,-81], '#081923');
  ctx.shadowColor = tint;
  ctx.shadowBlur = hero ? 11 : 6;
  line(ctx, [-8,-86,5,-87,13,-86], tint, 2);
  ctx.shadowBlur = 0;
  line(ctx, [-3,-77,8,-77,13,-80], '#a1b2c4', 1.2);
  line(ctx, [1,-98,6,-95,7,-91], tint, 1);
  ctx.restore();

  if (unit.guard) {
    ctx.save();
    ctx.translate(unit.x, unit.z - 37);
    const shield = ctx.createRadialGradient(0, 0, 12, 0, 0, 46);
    shield.addColorStop(0, '#58deff00');
    shield.addColorStop(1, '#58deff44');
    oval(ctx, 0, 0, 43, 49, shield, '#76edffac', 1.5);
    ctx.restore();
  }
  if (unit.spec) bar(ctx, unit.x - 21, unit.z - size * 104 - 6, 42, 3, unit.hp / unit.maxHp, tint);
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';
  const scenery = document.createElement('canvas');
  scenery.width = W * 2;
  scenery.height = H * 2;
  const terrain = scenery.getContext('2d');
  terrain.scale(2, 2);
  let cachedStage = -1;
  let cachedImage = false;

  function drawTerrain(level) {
    terrain.clearRect(0, 0, W, H);
    const tint = STAGES[level].tint;
    const sky = terrain.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#141428');
    sky.addColorStop(.40, tint);
    sky.addColorStop(.74, '#2a2430');
    sky.addColorStop(1, '#0b1422');
    terrain.fillStyle = sky;
    terrain.fillRect(0, 0, W, H);
    if (background.naturalWidth) {
      const scale = Math.max(W / background.width, H / background.height);
      const width = scale * background.width;
      const height = scale * background.height;
      terrain.drawImage(background, (W - width) / 2, (H - height) / 2, width, height);
    }
    const haze = terrain.createLinearGradient(0, 0, 0, H);
    haze.addColorStop(0, '#0b1425d4');
    haze.addColorStop(.26, '#18203426');
    haze.addColorStop(.48, tint + '33');
    haze.addColorStop(.72, '#19192297');
    haze.addColorStop(1, '#080f1afc');
    terrain.fillStyle = haze;
    terrain.fillRect(0, 0, W, H);
    // Ruined towers bracket the arena where the background crop meets the floor.
    for (const side of [-1, 1]) {
      terrain.save();
      terrain.translate(side < 0 ? 0 : W, 0);
      terrain.scale(-side, 1);
      const rock = terrain.createLinearGradient(0, 286, 87, 565);
      rock.addColorStop(0, '#161d30b0');
      rock.addColorStop(1, '#111925a8');
      poly(terrain, [-3,301,15,288,26,295,30,321,39,323,51,348,47,392,56,420,39,486,15,541,-3,565], rock, null);
      poly(terrain, [8,333,29,318,34,332,26,355,22,397,12,420,-2,428,-2,361], '#171e2bb9', null);
      line(terrain, [16,291,23,300,29,324,37,327,49,350], tint + '57', 1.5);
      line(terrain, [7,365,20,349,26,349], tint + '6f', 1);
      line(terrain, [28,393,35,384,40,367], tint + '7f', 1.4);
      terrain.restore();
    }
    const ground = terrain.createLinearGradient(0, 245, 0, 693);
    ground.addColorStop(0, '#23213458');
    ground.addColorStop(.36, '#342e3793');
    ground.addColorStop(1, '#0d1724');
    poly(terrain, [95,238,295,238,387,607,326,682,65,682,3,607], ground, tint + '66', 1.6);
    poly(terrain, [113,251,277,251,365,605,315,650,74,650,25,605], '#1720304a', '#dcad833d');
    for (let i = -4; i <= 4; i++) line(terrain, [195 + i * 20, 254, 195 + i * 40, 647], '#fbd1a622');
    for (let i = 0; i < 10; i++) {
      const fraction = i / 9;
      const y = 255 + fraction ** 1.45 * 392;
      const extent = 82 + fraction * 74;
      line(terrain, [195 - extent, y, 195 + extent, y], '#fbd1a624');
    }
    oval(terrain, 195, 457, 80, 36, '#dfad6514', tint + '58', 1.3);
    oval(terrain, 195, 457, 65, 29, null, tint + '35', 1);
    line(terrain, [167,457,223,457], tint + '43');
    line(terrain, [195,447,195,467], tint + '43');
    for (let i = 0; i < 105; i++) {
      const x = 12 + Math.abs(noise(i + level * 9)) * 367;
      const y = 272 + Math.abs(noise(i + 119)) * 390;
      const s = 2 + Math.abs(noise(i + 300)) * 8;
      line(terrain, [x,y,x + s,y - s * .28], i % 3 ? '#efcea229' : '#080e227a');
    }
    for (let i = 0; i < 5; i++) {
      const y = 276 + i * 72;
      const x = 94 - i * 17;
      for (const sign of [1, -1]) {
        const p = sign > 0 ? x : W - x;
        poly(terrain, [p,y,p + 7*sign,y - 3,p + 10*sign,y + 3,p + 3*sign,y + 8], '#121b2d', tint + '90');
        line(terrain, [p + 2*sign,y + 2,p + 7*sign,y], tint, 1.7);
      }
    }
    const vignette = terrain.createRadialGradient(195, 396, 105, 195, 396, 421);
    vignette.addColorStop(0, '#080e1a00');
    vignette.addColorStop(1, '#070d18c8');
    terrain.fillStyle = vignette;
    terrain.fillRect(0, 0, W, H);
  }

  function drawEffect(effect) {
    const { x, z, age, color, kind } = effect;
    ctx.save();
    if (kind === 'burst') {
      const size = effect.size;
      ctx.globalAlpha = Math.max(0, 1 - age * 1.7);
      ctx.globalCompositeOperation = 'lighter';
      oval(ctx, x, z - 28, age * 87 * size + 4, age * 43 * size + 2, null, color, Math.max(.5, 3 - age * 4));
      for (let i = 0; i < 15; i++) {
        const a = i * 2.399 + x;
        const velocity = 35 + Math.abs(noise(i + z)) * 139;
        const px = x + Math.cos(a) * velocity * size * age;
        const py = z - 28 + Math.sin(a) * velocity * size * age + age * age * 37;
        line(ctx, [px, py, px - Math.cos(a) * (5 + size * 7), py - Math.sin(a) * 8], i % 3 ? color : COLORS.white, i % 2 + 1);
      }
      if (age < .14) oval(ctx, x, z - 28, 21 * size * (1 - age * 5), 14 * size * (1 - age * 5), color + '77');
    } else if (kind === 'text') {
      ctx.globalAlpha = Math.min(1, (.85 - age) * 4);
      ctx.font = '800 13px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0b111e';
      ctx.fillStyle = color;
      ctx.strokeText(effect.text, x, z - 58 - age * 52);
      ctx.fillText(effect.text, x, z - 58 - age * 52);
    } else if (kind === 'slash') {
      ctx.globalAlpha = Math.max(0, 1 - age * 4);
      ctx.translate(x, z - 29);
      ctx.scale(effect.facing || 1, 1);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.ellipse(11 + age * 81, i * 4, (effect.heavy ? 54 : 43) - i * 4, 20 - i * 2, -.35, -1.31, .94);
        ctx.strokeStyle = i === 1 ? COLORS.white : color;
        ctx.lineWidth = i === 1 ? 3 : 6;
        ctx.stroke();
      }
    } else {
      ctx.globalAlpha = Math.max(0, 1 - age * 1.45);
      const radius = (kind === 'nova' ? 405 : 116) * age + 12;
      oval(ctx, x, z, radius, radius * .52, color + '22', color, 4);
      oval(ctx, x, z, radius * .85, radius * .41, null, COLORS.white, 1.4);
      if (kind === 'nova') line(ctx, [x - radius,z - 18,x + radius,z - 18], color, 3);
    }
    ctx.restore();
  }

  function draw(state, now) {
    const bounds = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(bounds.width * dpr));
    const height = Math.max(1, Math.round(bounds.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(width / W, 0, 0, height / H, 0, 0);
    if (cachedStage !== state.level || cachedImage !== !!background.naturalWidth) {
      drawTerrain(state.level);
      cachedStage = state.level;
      cachedImage = !!background.naturalWidth;
    }
    ctx.drawImage(scenery, 0, 0, W, H);
    const tint = STAGES[state.level].tint;
    for (let i = 0; i < 33; i++) {
      const x = (Math.abs(noise(i + 7)) * 490 + now * (6 + i % 14)) % 430 - 20;
      const y = 130 + Math.abs(noise(i + 63)) * 440 - Math.sin(now * .8 + i) * 17;
      ctx.globalAlpha = .14 + (1 + Math.sin(i + now * 3)) * .2;
      oval(ctx, x, y, i % 3 === 0 ? 2.5 : 1.1, 1.05, i % 4 ? tint : '#fff1d4');
    }
    ctx.globalAlpha = 1;
    if (state.phase === 'title') {
      const glow = ctx.createRadialGradient(195, 389, 18, 195, 389, 176);
      glow.addColorStop(0, '#48d4ff40');
      glow.addColorStop(1, '#48d4ff00');
      oval(ctx, 195, 385, 176, 165, glow);
      oval(ctx, 196, 480, 146, 36, '#18263d86', '#edb78563', 1);
      oval(ctx, 196, 479, 127, 29, null, '#53e1fd92', 1.3);
      line(ctx, [54,478,83,478,95,472], '#50dcf9c0', 2);
      line(ctx, [337,478,310,478,297,472], '#50dcf9c0', 2);
      drawMech(ctx, { x: 196, z: 475, facing: 1 }, now, true);
      return;
    }

    const combatTime = state.time;
    ctx.save();
    ctx.translate(Math.sin(combatTime * 160) * state.shake, Math.cos(combatTime * 133) * state.shake * .47);
    if (state.storm) {
      const { x, z, time } = state.storm;
      oval(ctx, x, z, 63, 43, '#ff473b35', '#ff785e');
      oval(ctx, x, z, 63 * time / 1.05, 43 * time / 1.05, null, '#ffad76', 2);
      line(ctx, [x - 12,z,x + 12,z], '#ffd29d', 2);
      line(ctx, [x,z - 8,x,z + 8], '#ffd29d', 2);
    }
    const units = [state.player, ...state.enemies.filter(enemy => enemy.hp > 0)].filter(Boolean).sort((a, b) => a.z - b.z);
    for (const enemy of units) {
      if (!enemy.spec || enemy.windup <= 0) continue;
      if (enemy.ranged) {
        ctx.setLineDash([5, 6]);
        line(ctx, [enemy.x, enemy.z, enemy.aimX, enemy.aimZ], enemy.spec.color + 'a0', 1.5);
        ctx.setLineDash([]);
      }
      oval(ctx, enemy.x, enemy.z, enemy.spec.reach * .6, 21, '#ff535224', enemy.spec.color, 1.5);
    }
    for (const unit of units) drawMech(ctx, unit, combatTime);
    for (const shot of state.shots) {
      if (shot.delay > 0) continue;
      const z = shot.z - 8;
      line(ctx, [shot.x, z, shot.x - shot.vx * .075, z - shot.vz * .075], shot.color + '73', 6);
      line(ctx, [shot.x, z, shot.x - shot.vx * .042, z - shot.vz * .042], shot.color, 3);
      oval(ctx, shot.x, z, 3, 2.5, '#fff6ca');
    }
    for (const effect of state.effects) drawEffect(effect);
    ctx.restore();
  }

  return { draw };
}
