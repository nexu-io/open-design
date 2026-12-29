import { GRID, PALETTE, VIEW, cellCenter } from './config.js';

const { width: W, height: H } = VIEW;
const { x: BX, y: BY, cellX: CX, cellY: CY, cols, rows, divide } = GRID;
const BW = CX * cols;
const BH = CY * rows;
const { gold, ivory } = PALETTE;

function rounded(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function shape(ctx, points, fill, stroke) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, y1, y2, stops) {
  const paint = ctx.createLinearGradient(0, y1, 0, y2);
  stops.forEach(([at, color]) => paint.addColorStop(at, color));
  return paint;
}

function write(ctx, text, x, y, size, color, weight = 750) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function makeSprite(unit) {
  const surface = document.createElement('canvas');
  surface.width = surface.height = 144;
  const ctx = surface.getContext('2d');
  ctx.scale(2, 2);
  ctx.translate(36, 37);
  const side = PALETTE[unit.side];
  const armor = gradient(ctx, -20, 9, [[0, side.light], [.26, side.main], [.62, side.dark], [1, '#101923']]);
  const steel = gradient(ctx, -25, -6, [[0, '#fff5da'], [.28, '#c7dbe0'], [.55, '#8299ad'], [1, '#394459']]);
  const trim = unit.rank > 1 ? gold : side.light;

  ellipse(ctx, 0, 14, 27, 10, '#0006');
  ellipse(ctx, 0, 10, 24, 10, side.dark);
  ellipse(ctx, 0, 7, 24, 10, side.main);
  ellipse(ctx, 0, 6, 22, 8, '#111b27');
  ctx.strokeStyle = unit.rank > 1 ? gold : side.glow;
  ctx.lineWidth = unit.rank > 1 ? 1.5 : 1;
  ctx.beginPath();
  ctx.ellipse(0, 6, 23, 9, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 1.2;
  shape(ctx, [[-11,-14],[10,-14],[17,-2],[21,5],[10,9],[-13,9],[-19,5]], armor, '#0b1118');
  shape(ctx, [[-11,-11],[-4,-7],[-9,2],[-18,0],[-17,-7]], armor, trim);
  shape(ctx, [[11,-11],[17,-7],[18,0],[9,2],[4,-7]], armor, trim);
  rounded(ctx, -5, -12, 10, 11, 2, '#ad7557', '#251b1d');
  const head = [[-9,-14],[-10,-22],[-6,-28],[2,-30],[9,-25],[11,-18],[7,-10],[2,-7],[-5,-9]];
  shape(ctx, head, steel, '#14202a');
  shape(ctx, [[-9,-18],[10,-19],[7,-14],[-7,-13]], '#19232d');
  shape(ctx, [[-7,-18],[7,-19],[5,-17],[-5,-16]], side.light);
  shape(ctx, [[-2,-27],[2,-29],[3,-14],[1,-10],[-1,-14]], trim);

  if (unit.kind === 'guard') {
    const shield = gradient(ctx, -13, 15, [[0, side.light], [.38, side.main], [1, side.dark]]);
    shape(ctx, [[5,-9],[18,-13],[27,-7],[26,4],[17,13],[7,6]], shield, trim);
    shape(ctx, [[11,-6],[18,-8],[23,-5],[22,2],[17,8],[11,4]], side.dark);
    shape(ctx, [[17,-7],[20,-1],[17,5],[14,-1]], trim);
    ellipse(ctx, 9, -7, 1.1, 1.1, ivory);
    ellipse(ctx, 23, -6, 1.1, 1.1, ivory);
    shape(ctx, [[-17,4],[-19,-10],[-16,-15],[-14,-10],[-14,4]], steel, '#162231');
  } else if (unit.kind === 'lancer') {
    shape(ctx, [[-19,10],[-21,7],[19,-24],[21,-21]], '#b78a5d', '#211a19');
    shape(ctx, [[14,-23],[27,-31],[24,-18],[19,-18]], steel, side.light);
    shape(ctx, [[7,-15],[16,-22],[14,-13],[9,-11]], side.main);
    shape(ctx, [[-7,-27],[-13,-31],[-21,-25],[-11,-23]], side.main, trim);
  } else {
    ctx.strokeStyle = '#d4ad79';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(9, 6);
    ctx.quadraticCurveTo(32, 2, 25, -20);
    ctx.stroke();
    ctx.strokeStyle = '#f9e4b8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(9, 6);
    ctx.lineTo(25, -20);
    ctx.moveTo(5, -2);
    ctx.lineTo(25, -5);
    ctx.stroke();
    shape(ctx, [[23,-8],[29,-6],[23,-3]], side.light);
    shape(ctx, [[-19,2],[-22,-14],[-18,-16],[-14,2]], '#89583c', trim);
  }

  for (let i = 0; i < unit.rank; i++) {
    const x = (i - (unit.rank - 1) / 2) * 6;
    shape(ctx, [[x,13],[x+2.6,16],[x,19],[x-2.6,16]], trim, '#1a2029');
  }
  return surface;
}

function drawCrest(ctx, time) {
  ctx.save();
  ctx.translate(W / 2, 162 + Math.sin(time * 1.5) * 2);
  const halo = ctx.createRadialGradient(0, 0, 14, 0, 0, 103);
  halo.addColorStop(0, '#e2a84966');
  halo.addColorStop(1, '#e2a84900');
  ellipse(ctx, 0, 0, 103, 103, halo);
  ctx.lineWidth = 1;
  for (const radius of [63, 70]) {
    ctx.strokeStyle = '#ffd78e52';
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const dir of [-1, 1]) {
    ctx.save();
    ctx.scale(dir, 1);
    for (let i = 0; i < 7; i++) {
      ctx.save();
      ctx.rotate(-1.12 + i * .19);
      shape(ctx, [[0,57],[5,46],[9,47],[7,53]], '#dbb477', '#5c3c30');
      ctx.restore();
    }
    ctx.rotate(.70);
    shape(ctx, [[-2,46],[-4,-37],[0,-53],[4,-37],[2,46]], '#f4dfac', '#513f32');
    rounded(ctx, -10, 26, 20, 4, 2, gold, '#684427');
    ctx.restore();
  }
  const shield = [[-36,-27],[0,-39],[36,-27],[31,16],[19,31],[0,43],[-19,31],[-31,16]];
  const metal = gradient(ctx, -35, 47, [[0, '#fff0bd'], [.45, '#a56b38'], [.73, '#f4cd85'], [1, '#77513e']]);
  ctx.shadowColor = '#000b';
  ctx.shadowBlur = 18;
  shape(ctx, shield, metal, '#2d2020');
  ctx.shadowBlur = 0;
  ctx.scale(.82, .82);
  shape(ctx, shield, gradient(ctx, -38, 44, [[0, '#457387'], [.44, '#20394b'], [1, '#111d2f']]), '#fff2b58a');
  shape(ctx, [[-21,-13],[-12,-9],[-4,-15],[0,-26],[5,-15],[14,-10],[21,-13],[18,8],[9,6],[0,24],[-8,6],[-18,8]], gold);
  shape(ctx, [[-11,-7],[0,2],[12,-7],[7,5],[0,14],[-7,5]], '#996a43');
  ctx.restore();
}

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const background = new Image();
  background.src = './assets/bg.jpg';
  const backdrop = document.createElement('canvas');
  backdrop.width = W * 2;
  backdrop.height = H * 2;
  const backdropCtx = backdrop.getContext('2d');
  backdropCtx.scale(2, 2);
  const sprites = new Map();
  const particles = [];
  const labels = [];
  const projectiles = [];
  let shake = 0;
  let pulse = 0;
  let time = 0;

  function paintBackdrop() {
    const c = backdropCtx;
    const base = gradient(c, 0, H, [[0, '#293d49'], [.36, '#6b5645'], [.63, '#403832'], [1, PALETTE.ink]]);
    c.fillStyle = base;
    c.fillRect(0, 0, W, H);
    if (background.complete && background.naturalWidth) {
      const scale = Math.max(W / background.naturalWidth, H / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      c.drawImage(background, (W - w) / 2, (H - h) / 2, w, h);
    }
    const vignette = c.createRadialGradient(W / 2, 320, 110, W / 2, 346, 414);
    vignette.addColorStop(0, '#10151b16');
    vignette.addColorStop(1, '#060c16df');
    c.fillStyle = vignette;
    c.fillRect(0, 0, W, H);
    c.fillStyle = gradient(c, 0, H, [[0,'#08101baa'], [.22,'#0c17245c'], [.36,'#11182108'], [.65,'#131b2960'], [.78,'#0c1521ec'], [1,'#090f19']]);
    c.fillRect(0, 0, W, H);
  }
  background.addEventListener('load', paintBackdrop);
  paintBackdrop();

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.max(1, Math.round(bounds.width * ratio));
    canvas.height = Math.max(1, Math.round(bounds.height * ratio));
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  }

  function burst(x, y, color, count, speed) {
    if (reducedMotion) return;
    for (let i = 0; i < count && particles.length < 350; i++) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = speed * (.35 + Math.random() * .65);
      particles.push({ x, y, dx: Math.cos(angle) * velocity, dy: Math.sin(angle) * velocity,
        life: .25 + Math.random() * .5, size: 1 + Math.random() * 2.8, color });
    }
  }

  function event(e) {
    if (e.type === 'reset') {
      particles.length = labels.length = projectiles.length = 0;
      shake = pulse = 0;
    } else if (e.type === 'merge') {
      burst(e.x, e.y, gold, 37, 147);
      labels.push({ x: e.x, y: e.y - 26, text: `RANK ${['', 'I', 'II', 'III'][e.rank]}  +${e.points}`, color: gold, life: 1.15 });
      shake = .2;
    } else if (e.type === 'move') {
      burst(e.x, e.y, PALETTE.ally.glow, 9, 64);
    } else if (e.type === 'hit') {
      const color = PALETTE[e.side].light;
      burst(e.x, e.y, color, e.fallen ? 17 : 5, e.fallen ? 122 : 70);
      labels.push({ x: e.x, y: e.y - 26, text: e.points ? `+${e.points}` : `${e.damage}`,
        color: e.fallen ? gold : color, life: e.fallen ? .95 : .60 });
      if (e.ranged && !reducedMotion) projectiles.push({ ...e, color, life: .22 });
      if (e.fallen) shake = .18;
    } else if (e.type === 'battle') {
      pulse = .5;
      shake = .12;
    } else if (e.type === 'win') {
      burst(W / 2, 337, gold, 80, 230);
    }
  }

  function drawBoard(title, combat, selection, target, battleTime) {
    const fade = title ? .72 : 1;
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.lineWidth = 1;
    ctx.shadowColor = '#07090dd9';
    ctx.shadowBlur = 14;
    rounded(ctx, BX - 5, BY - 6, BW + 10, BH + 12, 11, '#101720bd', '#ffd78c7a');
    ctx.shadowBlur = 0;
    for (let row = 0; row < rows; row++) {
      const side = row < divide ? PALETTE.enemy : PALETTE.ally;
      for (let col = 0; col < cols; col++) {
        const x = BX + col * CX;
        const y = BY + row * CY;
        ctx.globalAlpha = fade * (combat ? .35 : .72);
        rounded(ctx, x + 2, y + 2, CX - 4, CY - 4, 4, (col + row) % 2 ? side.dark : '#18222f', side.main);
        ctx.globalAlpha = fade * (combat ? .3 : .82);
        const movingHere = target?.col === col && target.row === row;
        const selected = selection?.col === col && selection.row === row;
        if (movingHere || selected) {
          const color = target?.merge && movingHere ? gold : side.light;
          ctx.lineWidth = 2;
          rounded(ctx, x + 3, y + 3, CX - 6, CY - 6, 5, side.main + '77', color);
          ctx.lineWidth = 1;
        } else {
          const center = cellCenter(col, row);
          shape(ctx, [[center.x,center.y-2],[center.x+2,center.y],[center.x,center.y+2],[center.x-2,center.y]], side.main);
        }
      }
    }

    ctx.globalAlpha = fade;
    ctx.fillStyle = gradient(ctx, BY, BY + BH, [[0,'#ffcc8f24'], [.35,'#ffc18d00'], [.66,'#93e3ff00'], [1,'#93e3ff29']]);
    ctx.fillRect(BX, BY, BW, BH);
    const middle = BY + CY * divide;
    ctx.fillStyle = '#eac17a79';
    ctx.fillRect(BX - 5, middle - .5, BW + 10, 1);
    for (const x of [BX - 5, BX + BW + 5]) {
      shape(ctx, [[x,middle-5],[x+5,middle],[x,middle+5],[x-5,middle]], gold, '#382a25');
    }
    if (!title) {
      const a = PALETTE.ally;
      const b = PALETTE.enemy;
      rounded(ctx, BX + 1, BY - 26, 106, 18, 4, '#2d1c22', b.main + '9e');
      write(ctx, combat ? 'RIVAL ARMY' : 'RIVAL FORMATION', BX + 54, BY - 17, 8.6, b.light);
      rounded(ctx, BX + 1, BY + BH + 10, 106, 18, 4, '#172932', a.main + '9e');
      write(ctx, combat ? 'YOUR ARMY' : 'YOUR FORMATION', BX + 54, BY + BH + 19, 8.6, a.light);
      if (combat) write(ctx, `${Math.floor(battleTime)} s`, BX + BW - 18, BY + BH + 19, 11, ivory);
    }
    ctx.restore();
  }

  function fighter(unit, x, y, battle, opacity = 1) {
    const side = PALETTE[unit.side];
    const id = unit.side + unit.kind + unit.rank;
    if (!sprites.has(id)) sprites.set(id, makeSprite(unit));
    const size = 67 + (unit.rank - 1) * 4;
    const bob = reducedMotion ? 0 : Math.sin(time * (battle ? 12 : 2.5) + unit.col * 2 + unit.row) * (battle ? 1.2 : .75);
    const strike = reducedMotion ? 0 : unit.strike * 25;
    const flip = battle && Math.cos(unit.angle) < -.2;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.translate(x, y);
    if (flip) ctx.scale(-1, 1);
    if (unit.hit > .09) ctx.filter = 'brightness(1.6)';
    ctx.drawImage(sprites.get(id), -size / 2 + (flip ? -1 : 1) * Math.cos(unit.angle) * strike,
      -size / 2 + bob + Math.sin(unit.angle) * strike, size, size);
    ctx.restore();
    if (battle && opacity === 1) {
      const w = size * .48;
      rounded(ctx, x - w / 2, y + 19, w, 4, 2, '#10131a');
      rounded(ctx, x - w / 2, y + 19, w * unit.hp / unit.maxHp, 3, 1.5, side.glow);
    }
  }

  function effects(dt) {
    if (!reducedMotion) {
      ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < 24; i++) {
        const x = (i * 127.3 + Math.sin(time + i) * 11) % (W + 25) - 9;
        const y = H - (i * 43.2 + time * (10 + i % 4)) % H;
        ctx.globalAlpha = .18 + .22 * (Math.sin(time * 2 + i) + 1) / 2;
        ellipse(ctx, x, y, 1 + i % 3 * .40, 1 + i % 3 * .40, i % 4 ? '#ffbb6c' : '#9bd7ec');
      }
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life -= dt;
        if (p.life <= 0) { particles.splice(i, 1); continue; }
        p.x += p.dx * dt;
        p.y += p.dy * dt;
        p.dy += 105 * dt;
        ctx.globalAlpha = Math.min(1, p.life * 4);
        ellipse(ctx, p.x, p.y, p.size, p.size * .66, p.color);
      }
      for (let i = projectiles.length - 1; i >= 0; i--) {
        const p = projectiles[i];
        p.life -= dt;
        if (p.life <= 0) { projectiles.splice(i, 1); continue; }
        const t = 1 - p.life / .22;
        ctx.globalAlpha = Math.min(1, p.life * 10);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(p.fromX + (p.x - p.fromX) * Math.max(0, t - .32), p.fromY + (p.y - p.fromY) * Math.max(0, t - .32));
        ctx.lineTo(p.fromX + (p.x - p.fromX) * t, p.fromY + (p.y - p.fromY) * t);
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) { labels.splice(i, 1); continue; }
      if (!reducedMotion) label.y -= 27 * dt;
      ctx.globalAlpha = Math.min(1, label.life * 3);
      ctx.shadowColor = '#070a0e';
      ctx.shadowBlur = 5;
      write(ctx, label.text, label.x, label.y, label.life > .6 ? 15 : 12, label.color, 850);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
  }

  function draw(state, dt, selection, hover, drag, keyboard) {
    time += reducedMotion ? 0 : dt;
    shake = Math.max(0, shake - dt);
    pulse = Math.max(0, pulse - dt);
    ctx.drawImage(backdrop, 0, 0, W, H);
    const title = state.phase === 'title';
    const combat = state.round === 'battle';
    ctx.save();
    if (!reducedMotion && shake) ctx.translate(Math.sin(time * 113) * shake * 18, Math.cos(time * 93) * shake * 12);
    if (title) {
      ctx.save();
      ctx.translate(0, -9);
      drawBoard(true, true);
      ctx.restore();
    } else drawBoard(false, combat, selection, hover ?? keyboard, state.battleTime);

    const sorted = state.units.filter(u => u.hp > 0).sort((a, b) => a.y - b.y);
    for (const unit of sorted) {
      const lifted = drag?.unit === unit;
      fighter(unit, unit.x, unit.y - (title ? 9 : 0), combat, lifted ? .38 : 1);
    }
    if (drag?.unit) fighter(drag.unit, drag.x, drag.y - 7, false);
    if (pulse && !reducedMotion) {
      ctx.fillStyle = '#ffdfa4';
      ctx.globalAlpha = pulse * .26;
      ctx.fillRect(BX, BY, BW, BH);
      ctx.globalAlpha = 1;
    }

    if (title) {
      ctx.fillStyle = gradient(ctx, 176, 510, [[0,'#0a121b00'], [.38,'#0a121b60'], [.76,'#0a121b80'], [1,'#0a121b00']]);
      ctx.fillRect(0, 176, W, 334);
      drawCrest(ctx, time);
    }
    effects(dt);
    ctx.restore();
  }

  return { resize, draw, event };
}
