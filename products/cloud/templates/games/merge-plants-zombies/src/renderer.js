import { VIEW, FIELD, PLANTS, laneX, rowY } from './config.js';
import { cellPoint } from './game.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createRenderer(canvas) {
  const c = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  backdrop.width = W * 2;
  backdrop.height = H * 2;
  const ground = backdrop.getContext('2d');
  const image = new Image();
  const motes = Array.from({ length: 34 }, (_, i) => ({
    x: (i * 137.51) % W, y: (i * 71.23) % H, size: 1 + i % 3 * .5,
  }));
  let particles = [], popups = [], shake = 0, flash = 0, scenery = '';
  image.onload = () => { scenery = ''; };
  image.src = './assets/bg.jpg';

  function gradient(y, end, ...colors) {
    const fill = c.createLinearGradient(0, y, 0, end);
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
    return fill;
  }

  function oval(x, y, rx, ry, fill, angle = 0) {
    c.beginPath();
    c.ellipse(x, y, rx, ry, angle, 0, TAU);
    c.fillStyle = fill;
    c.fill();
  }

  function box(x, y, w, h, radius, fill, line) {
    c.beginPath();
    c.roundRect(x, y, w, h, radius);
    c.fillStyle = fill;
    c.fill();
    if (line) { c.strokeStyle = line; c.lineWidth = 1; c.stroke(); }
  }

  function line(points, color, width) {
    c.beginPath();
    c.moveTo(...points[0]);
    for (const point of points.slice(1)) c.lineTo(...point);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.stroke();
  }

  function gem(x, y, size, color, shade) {
    c.beginPath();
    c.moveTo(x, y - size);
    c.lineTo(x + size * .75, y - size * .1);
    c.lineTo(x, y + size);
    c.lineTo(x - size * .75, y + size * .12);
    c.closePath();
    c.fillStyle = gradient(y - size, y + size, '#eefff6', color, shade);
    c.fill();
    line([[x, y - size * .77], [x, y + size * .61]], '#ffffff67', 1);
  }

  function leaf(x, y, angle, scale) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.scale(scale, scale);
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(-28, 5, -27, -19);
    c.quadraticCurveTo(0, -26, 0, 0);
    c.fillStyle = gradient(-23, 3, '#b6e86b', '#499649', '#164f42');
    c.fill();
    line([[-22, -17], [-10, -11], [-2, -3]], '#c3ee8a88', 1.2);
    c.restore();
  }

  function drawPlant(plant, x, y, time, scale = 1, alpha = 1, badge = true) {
    const { type, rank } = plant;
    const { color, shade } = PLANTS[type];
    const sway = Math.sin(time * 2.6 + x * .045) * 1.9;
    c.save();
    c.globalAlpha = alpha;
    c.translate(x, y + 13 * scale);
    c.scale(scale * (1 + (rank - 1) * .065), scale * (1 + (rank - 1) * .065));
    oval(0, 2, 27, 6, '#0b241e88');
    box(-15, -10, 30, 12, 4, gradient(-10, 4, '#a37852', '#4e3540'), '#f7be713e');
    oval(0, -10, 16, 4, '#593e32');
    line([[0, -9], [-2, -19], [sway, -28]], '#275e3e', 8);
    line([[-2, -10], [-4, -18], [sway - 2, -27]], '#93c857', 2);
    leaf(-1, -9, -.17, .84);
    leaf(1, -10, 1.7, .77);
    c.translate(sway, -34 + (plant.recoil || 0) * 2.7);
    if (rank > 1) {
      oval(0, -2, 29, 28, color + '26');
      gem(-17, -18, 5 + rank, color, shade);
      gem(17, -18, 5 + rank, color, shade);
    }
    if (type === 'sun') {
      for (let i = 0; i < 10; i++) {
        const angle = i * TAU / 10;
        oval(Math.cos(angle) * 18, Math.sin(angle) * 17, 9, 5.8,
          gradient(-23, 22, '#ffef9a', '#ffc84f', '#df7d30'), angle);
      }
      oval(0, 0, 15, 14, gradient(-14, 14, '#ffe38a', '#d78c3b', '#88502b'));
      oval(-4, -7, 8, 3, '#ffeaa181', -.2);
    } else if (type === 'frost') {
      gem(-15, -9, 14, '#b8faff', shade);
      gem(14, -11, 15, color, shade);
      gem(0, -12, 24, color, shade);
      oval(0, 2, 16, 13, gradient(-10, 16, '#dbffff', color, shade));
    } else {
      leaf(-5, -9, .72, .75);
      leaf(5, -10, 1.1, .83);
      oval(0, 0, 22, 16, gradient(-16, 16, '#edffab', color, shade), -.13);
      oval(-8, -10, 8, 3, '#ffffc197', -.22);
      oval(0, -13, 10, 6, gradient(-19, -6, '#ddf68a', '#519759'));
      oval(0, -15, 6.5, 3.1, '#264e3a');
      oval(1, -16, 4, 1, '#c4e78188');
    }
    for (const side of [-1, 1]) {
      oval(side * 6, .5, 2.4, 3.1, '#19372f');
      oval(side * 6 - .7, -.4, .75, .85, '#faffe3');
      oval(side * 11, 4.5, 2.7, 1.2, type === 'sun' ? '#ff985f' : '#e5ffc170');
    }
    line([[-3, 5], [0, 7], [3, 5]], '#244736', 1.35);
    if (badge) {
      box(-11, 27, 22, 12, 6, '#17362e', color + 'ae');
      c.font = '800 8px system-ui';
      c.textAlign = 'center';
      c.fillStyle = color;
      c.fillText('I'.repeat(rank), 0, 36);
    }
    c.restore();
  }

  function zombie(enemy, x, y, time, scale = 1) {
    const { def, kind } = enemy;
    const phase = time * (kind === 'b' ? 10 : 6) + x * .03;
    const walk = Math.sin(phase) * 5;
    c.save();
    c.translate(x, y);
    const size = scale * (kind === 'd' ? 1.33 : kind === 'b' ? .86 : 1);
    c.scale(size, size);
    oval(0, 3, 23, 6, '#14221978');
    c.translate(0, Math.sin(phase * 2) * 1.2);
    c.rotate(walk * .008);
    for (const side of [-1, 1]) {
      const foot = side * walk;
      box(side * 8 - 4, -15 + foot, 9, 16, 3, '#33354a');
      box(side * 8 - 5, -4 + foot, 12, 7, 3, '#292b3a');
      box(side * 17 - 4, -27 - foot * .55, 8, 19, 4, gradient(-29, -8, def.coat, def.color), '#273846');
    }
    box(-16, -32, 32, 24, 8, gradient(-32, -7, def.coat, '#4a3f59'), '#2d3645');
    line([[0, -28], [1, -13]], '#e5c2ad78', 1.5);
    box(-11, -22, 8, 6, 2, '#e7aa67');
    line([[-9, -22], [-8, -17]], '#663a45', 1);
    box(-19, -57, 38, 32, 12, gradient(-57, -23, '#e2e7a4', def.color, '#517e69'), '#304e4d');
    box(-15, -51, 30, 11, 5, '#425b6288');
    for (const side of [-1, 1]) {
      oval(side * 7, -44, 6.2, side === 1 ? 5 : 6.3, '#fff4c4');
      oval(side * 7 + 1.5, -43, 2.15, 2.5, '#263845');
      oval(side * 7 + 1, -44, .65, .7, '#ffffff');
    }
    box(-7, -35, 16, 6, 3, '#3d4a52');
    box(-2, -35, 5, 3, 1, '#fff4c4');
    if (kind === 'c' || kind === 'd') {
      box(-22, -63, 44, 14, [7, 6, 3, 3], gradient(-63, -48,
        kind === 'c' ? '#e3ebdf' : '#f3ad66', kind === 'c' ? '#789fa6' : '#9c4d4c', '#3b5056'), '#36434b');
      box(-17, -60, 21, 2, 1, '#ffffffa0');
      oval(15, -54, 2.1, 2.1, '#f3e9a3');
    } else {
      line([[-11, -55], [-10, -61], [-5, -57], [0, -60]], '#3c6560', 3.4);
      if (kind === 'b') line([[-16, -52], [13, -55]], '#e6915e', 4);
    }
    if (enemy.chill > 0) {
      gem(-22, -33, 6, '#a4faff', '#3677b8');
      gem(22, -21, 5, '#a4faff', '#3677b8');
    }
    if (enemy.flash > 0) box(-19, -56, 38, 30, 11, '#fff9b787');
    if (enemy.hp < enemy.maxHp || kind === 'd') {
      box(-15, -71, 30, 4, 2, '#202b31');
      box(-15, -71, Math.max(2, 30 * enemy.hp / enemy.maxHp), 4, 2, enemy.chill > 0 ? '#9befff' : '#f49288');
    }
    c.restore();
  }

  function bakeBackdrop(title, level) {
    ground.setTransform(2, 0, 0, 2, 0, 0);
    const sky = ground.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#315952');
    sky.addColorStop(.48, '#75945b');
    sky.addColorStop(1, '#102923');
    ground.fillStyle = sky;
    ground.fillRect(0, 0, W, H);
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
      ground.drawImage(image, (W - w) * .62, (H - h) / 2, w, h);
    }
    const tint = ground.createLinearGradient(0, 0, 0, H);
    tint.addColorStop(0, title ? '#102e2bda' : '#102c29de');
    tint.addColorStop(.27, title ? '#15413cb5' : '#234a3677');
    tint.addColorStop(.55, title ? '#16483c3c' : '#36634674');
    tint.addColorStop(.80, '#122f28c9');
    tint.addColorStop(1, '#0b211cec');
    ground.fillStyle = tint;
    ground.fillRect(0, 0, W, H);
    if (level > 5 && !title) {
      ground.fillStyle = '#292c5338';
      ground.fillRect(0, 0, W, H);
    }
    const vignette = ground.createRadialGradient(W / 2, H * .46, 125, W / 2, H * .46, 445);
    vignette.addColorStop(0, '#18352800');
    vignette.addColorStop(1, '#071d19ad');
    ground.fillStyle = vignette;
    ground.fillRect(0, 0, W, H);
  }

  function drawField(state, drag) {
    const left = FIELD.left;
    const wide = FIELD.cellWidth * FIELD.lanes;
    box(left - 5, 167, wide + 10, 449, 20, '#102d2669', '#f9f8bd41');
    box(left, 175, wide, 426, 14, gradient(175, 600, '#89a85845', '#54744375', '#0e342e9e'));
    for (let lane = 0; lane < FIELD.lanes; lane++) {
      const x = left + lane * FIELD.cellWidth;
      box(x + 3, 190, FIELD.cellWidth - 6, 207, 8, lane % 2 ? '#c9e77d18' : '#173e291b');
      line([[x + 1, 188], [x + 1, 588]], '#d9eeac26', 1);
      c.textAlign = 'center';
      c.font = '750 10px system-ui';
      c.fillStyle = '#edffbdc4';
      c.fillText(String.fromCharCode(65 + lane), laneX(lane), 188);
      for (let y = 224; y < 389; y += 39) {
        line([[laneX(lane) - 4, y], [laneX(lane), y + 4], [laneX(lane) + 4, y]], '#e4f5b94b', 1.4);
      }
      for (let row = 0; row < FIELD.rows; row++) {
        const index = row * FIELD.lanes + lane;
        const selected = index === drag?.from;
        const target = index === drag?.to;
        const legal = target && drag.legal;
        const y = rowY(row);
        box(x + 4, y - 28, FIELD.cellWidth - 8, 56, 9,
          legal ? '#b4e16676' : target && !selected ? '#b85a625f' : selected ? '#9fda5744' : '#142e26a6',
          legal || selected ? '#dfff8f' : target ? '#ff9d8c' : '#b8db8857');
        if (!state.cells[index]) {
          line([[laneX(lane) - 3, y], [laneX(lane) + 3, y]], '#c1dd8b59', 1);
          line([[laneX(lane), y - 3], [laneX(lane), y + 3]], '#c1dd8b59', 1);
        }
      }
    }
    box(left + 1, FIELD.gate - 1, wide - 2, 9, 4, gradient(596, 605, '#a18f52', '#453d2d'));
    for (let n = 0; n < state.lives; n++) gem(W / 2 + (n - (state.lives - 1) / 2) * 16, 613, 4.8, '#d6f688', '#587c43');
  }

  function drawShowcase(time, ready) {
    oval(211, 456, 193, 85, '#cde68638', -.05);
    oval(210, 454, 166, 68, '#213e31a8', -.04);
    oval(198, 449, 139, 51, '#8bb55526', -.05);
    for (let i = 0; i < 14; i++) {
      const mote = motes[i], x = 23 + mote.x * .9, y = 380 + mote.y % 137;
      leaf(x, y, Math.sin(i * 2) * 1.9, .35 + i % 3 * .19);
    }
    const guard = { type: 'pea', rank: 2 };
    const stalk = { type: 'sun', rank: 2 };
    const crystal = { type: 'frost', rank: 2 };
    const actor = { kind: 'c', def: { coat: '#716587', color: '#afd68c' } };
    drawPlant(stalk, 90, 435, time, 1.48, 1, false);
    zombie(actor, 346, 447, time, 1.63);
    drawPlant(crystal, 269, 486, time, 1.6, 1, false);
    drawPlant(guard, 166, 468, time, 2.42, 1, false);
    if (ready) {
      const x = 207 + (time * 86) % 101;
      const y = 376 - Math.sin((x - 207) / 101 * Math.PI) * 29;
      oval(x - 9, y, 17, 3, '#e9ffa645', .1);
      oval(x, y, 6, 5, '#deff8c');
      oval(x - 1, y - 2, 2, 1, '#fffbdc');
    }
  }

  function burst(x, y, color, count, force) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU, speed = (Math.random() * .8 + .2) * force;
      const max = .24 + Math.random() * .49;
      particles.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, color, max, left: max, size: 2 + Math.random() * 4 });
    }
  }

  function event(name, data = {}) {
    const { x, y, type, rank, amount, points, combo } = data;
    const color = PLANTS[type]?.color || '#ffd680';
    if (name === 'start' || name === 'menu') { particles = []; popups = []; shake = 0; flash = 0; }
    if (name === 'hit') burst(x, y, color, 3, 45);
    if (name === 'plant') burst(x, y, color, 8, 80);
    if (name === 'kill' || name === 'merge' || name === 'breach') {
      burst(x, y, name === 'breach' ? '#ff8c76' : color, name === 'merge' ? 27 : 17, 145);
      shake = reducedMotion ? 0 : name === 'breach' ? 9 : name === 'merge' ? 4 : 2.2;
      if (name === 'breach') flash = .36;
    }
    const label = {
      merge: 'RANK ' + rank, income: '+' + amount + ' sun',
      kill: combo > 1 ? combo + '×  +' + points : '+' + points, breach: 'BREACH',
    }[name];
    if (label) popups.push({ x, y: y - 14, label, color: name === 'breach' ? '#ffab8e' : color, left: .9 });
  }

  function drawEffects(dt) {
    particles = particles.filter(p => p.left > 0);
    for (const p of particles) {
      p.left -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 160 * dt;
      c.globalAlpha = Math.max(0, p.left / p.max);
      oval(p.x, p.y, p.size * .75, p.size * .47, p.color, p.vx * .02);
    }
    popups = popups.filter(p => p.left > 0);
    for (const p of popups) {
      p.left -= dt;
      p.y -= 37 * dt;
      c.globalAlpha = Math.max(0, Math.min(1, p.left * 4));
      c.textAlign = 'center';
      c.font = '900 14px system-ui';
      c.lineWidth = 4;
      c.strokeStyle = '#173128';
      c.strokeText(p.label, p.x, p.y);
      c.fillStyle = p.color;
      c.fillText(p.label, p.x, p.y);
    }
    c.globalAlpha = 1;
  }

  function draw(state, time, dt, drag) {
    const title = state.phase === 'ready';
    const current = title ? 'title' : String(state.level);
    if (scenery !== current) {
      bakeBackdrop(title, state.level);
      scenery = current;
    }
    c.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    c.drawImage(backdrop, 0, 0, W, H);
    c.save();
    c.translate(Math.sin(time * 138) * shake, Math.cos(time * 109) * shake * .5);
    shake = Math.max(0, shake - dt * 38);
    if (title) drawShowcase(time, !reducedMotion);
    else {
      drawField(state, drag);
      const actors = [];
      state.cells.forEach((plant, i) => {
        if (plant) {
          const { x, y } = cellPoint(i);
          actors.push({ y: y + 13, draw: () => drawPlant(plant, x, y, time, .87, drag?.from === i && drag.active ? .28 : 1) });
        }
      });
      state.enemies.forEach(enemy => actors.push({ y: enemy.y, draw: () => zombie(enemy, laneX(enemy.lane), enemy.y, time) }));
      c.save();
      c.beginPath();
      c.rect(0, 171, W, H - 171);
      c.clip();
      actors.sort((a, b) => a.y - b.y).forEach(actor => actor.draw());
      c.restore();
      for (const shot of state.shots) {
        const color = PLANTS[shot.type].color, size = 4 + shot.rank;
        oval(shot.x, shot.y - shot.direction * 8, size * .6, 15, color + '53');
        oval(shot.x, shot.y, size, size, gradient(shot.y - size, shot.y + size, '#fbffcc', color, PLANTS[shot.type].shade));
        oval(shot.x - 1, shot.y - 2, size * .36, size * .22, '#fffedfba');
      }
    }
    for (const mote of motes) {
      const x = (mote.x + time * (5 + mote.size)) % W;
      const y = mote.y + Math.sin(time * .8 + mote.x) * 7;
      c.globalAlpha = .18 + .23 * (1 + Math.sin(time * 1.5 + mote.y)) / 2;
      oval(x, y, mote.size, mote.size, '#f8ffc3');
    }
    c.globalAlpha = 1;
    drawEffects(dt);
    if (drag?.active && state.cells[drag.from]) drawPlant(state.cells[drag.from], drag.x, drag.y, time, 1.06, .94);
    c.restore();
    if (flash > 0) {
      c.globalAlpha = flash * .49;
      box(0, 0, W, H, 0, '#ff7869');
      c.globalAlpha = 1;
      flash -= dt;
    }
  }

  return { draw, event };
}
