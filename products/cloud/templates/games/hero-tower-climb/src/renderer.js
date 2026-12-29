import { PALETTE as ink, VIEW, RULES } from './config.js';
import { isOpen } from './game.js';

const { width: W, height: H } = VIEW;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

export function getBoard(game) {
  const title = game.phase === 'title';
  const boss = game.rooms.at(-1);
  const base = title ? 476 : 529;
  const stride = title ? Math.min(76, Math.floor(241 / (boss.floor + 1))) :
    Math.min(104, Math.floor(385 / (boss.floor + 1)));
  const height = stride - 10;
  const rooms = game.rooms.map(room => ({
    room, x: room === boss ? 77 : 60 + 141 * room.lane,
    y: base - height - room.floor * stride,
    w: room === boss ? 242 : 135, h: height,
  }));
  return { rooms, base, dock: { x: W / 2, y: base + (title ? 29 : 42) } };
}

export function roomAt(board, x, y) {
  return board.rooms.find(box => x >= box.x && x <= box.x + box.w &&
    y >= box.y && y <= box.y + box.h);
}

export function heroPoint(board, id) {
  const box = board.rooms.find(({ room }) => room.id === id);
  return box ? { x: box.x + 36, y: box.y + box.h - 8 } : board.dock;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  backdrop.width = W * 2;
  backdrop.height = H * 2;
  const bg = backdrop.getContext('2d');
  bg.scale(2, 2);
  const photo = new Image();
  photo.onload = paintBackdrop;
  photo.src = './assets/bg.jpg';
  paintBackdrop();

  const sparks = [];
  const messages = [];
  let shake = 0;
  let hero = null;

  function gradient(y, h, colors, pen = ctx) {
    const fill = pen.createLinearGradient(0, y, 0, y + h);
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
    return fill;
  }

  function rect(x, y, w, h, r, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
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

  function shape(points, fill, stroke) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) {
      if (point.length === 2) ctx.lineTo(...point);
      else ctx.bezierCurveTo(...point);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function label(text, x, y, font, color, align = 'center') {
    ctx.font = font;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function gem(x, y, radius, fill) {
    shape([[x, y - radius], [x + radius * .72, y], [x, y + radius], [x - radius * .72, y]], fill);
  }

  function paintBackdrop() {
    bg.fillStyle = gradient(0, H, ['#547fa8', '#b6e2dd', '#425944'], bg);
    bg.fillRect(0, 0, W, H);
    if (photo.naturalWidth) {
      const zoom = Math.max(W / photo.naturalWidth, H / photo.naturalHeight);
      const w = photo.naturalWidth * zoom;
      const h = photo.naturalHeight * zoom;
      bg.drawImage(photo, (W - w) / 2, (H - h) / 2, w, h);
    }
    bg.fillStyle = gradient(0, H, ['#203d65cf', '#47658733', '#25446315', '#14273ce6'], bg);
    bg.fillRect(0, 0, W, H);
    const glow = bg.createRadialGradient(198, 224, 15, 198, 224, 225);
    glow.addColorStop(0, '#fff2ad5c');
    glow.addColorStop(1, '#ffe6a900');
    bg.fillStyle = glow;
    bg.fillRect(0, 0, W, H);
  }

  function flag(x, y, time, flip) {
    ctx.save();
    ctx.translate(x, y);
    if (flip) ctx.scale(-1, 1);
    const wave = Math.sin(time * 2.5 + x) * 3;
    rect(-1.5, -8, 3, 46, 1.5, '#824c39');
    oval(0, -9, 4, 4, ink.gold);
    shape([[1, -4], [12, wave - 7, 27, wave + 2, 35, -4 + wave],
      [28, 7 + wave], [34, 18 + wave], [18, 25 + wave, 8, 14, 1, 19]],
    gradient(-6, 28, ['#ffe586', '#e69f46', '#9c5a3d']), '#9b6246');
    gem(11, 7, 4, '#fff1ba');
    ctx.restore();
  }

  function brickBand(x, y, w, h) {
    rect(x, y, w, h, 3, gradient(y, h, ink.masonry), '#774f44');
    for (let row = 0; row < h / 15; row++) {
      const top = y + row * 15;
      const depth = Math.min(15, y + h - top);
      if (depth < 3) break;
      ctx.fillStyle = '#5c3b3c3d';
      ctx.fillRect(x + 2, top + depth - 1, w - 4, 1);
      for (let offset = 12 + (row % 2) * 11; offset < w - 3; offset += 22) {
        ctx.fillRect(x + offset, top + 2, 1, depth - 3);
        ctx.fillStyle = '#fff1bf58';
        ctx.fillRect(x + offset + 1, top + 2, 1, depth - 3);
        ctx.fillStyle = '#5c3b3c3d';
      }
    }
  }

  function architecture(board, time) {
    const top = board.rooms.at(-1).y;
    const { base } = board;
    oval(198, base + 18, 173, 24, '#17253950');

    brickBand(48, top + 12, 300, base - top);
    brickBand(32, top + 51, 24, base - top - 43);
    brickBand(340, top + 51, 24, base - top - 43);
    for (const x of [32, 340]) {
      for (let i = 0; i < 2; i++) {
        rect(x + i * 13, top + 43, 11, 14, 2, gradient(top + 43, 14, ink.masonry), '#8e6048');
      }
      rect(x - 3, top + 54, 30, 6, 2, '#ffda9a', '#9d6a50');
      rect(x + 6, top + 75, 11, 26, [6, 6, 1, 1], '#92664d', '#f6d69f');
      rect(x + 9, top + 80, 5, 15, [3, 3, 1, 1], '#333e52');
      rect(x + 6, base - 55, 11, 24, [6, 6, 1, 1], '#624d49', '#efbd83');
    }
    rect(59, top - 6, 278, 16, 4, gradient(top - 6, 16, ink.masonry), '#8b604f');
    for (let i = 0; i < 11; i++) {
      const x = 61 + i * 25;
      rect(x, top - 13, 24, 13, 2, gradient(top - 13, 13, ink.masonry), '#90604c');
      rect(x + 2, top - 12, 20, 2, 1, '#fff2bc');
    }
    for (const box of board.rooms) {
      if (box.room.lane === 0) {
        rect(53, box.y + box.h + 1, 290, 6, 2, gradient(box.y + box.h, 7, ink.masonry));
        gem(198, box.y + box.h + 3, 3, '#fff0ae');
      }
    }
    flag(63, top - 3, time, true);
    flag(333, top - 3, time, false);
    rect(38, base, 320, 10, 3, gradient(base, 10, ink.masonry), '#775345');
    rect(27, base + 9, 342, 7, 3, gradient(base + 9, 7, ink.masonry), '#775345');
  }

  function monster(kind, x, y, scale, time) {
    const [light, mid, dark] = ink.bestiary[kind];
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    oval(0, 1, 25, 4, '#10172495');
    ctx.translate(0, Math.sin(time * 3.3) * (kind === 'wraith' ? 2.2 : 1));
    ctx.lineWidth = 1.6;
    const skin = gradient(-42, 45, [light, mid, dark]);
    const edge = '#101d35';
    if (kind === 'slime') {
      shape([[-26, -3], [-33, -11, -18, -15, -14, -27], [-7, -46, 11, -42, 19, -24],
        [24, -16, 32, -12, 28, -5], [25, 3, -19, 4, -26, -3]], skin, edge);
      oval(-10, -26, 7, 3.5, '#fff8c9a7');
      oval(14, -10, 5, 2, light);
    } else if (kind === 'imp') {
      shape([[-16, -26], [-29, -25], [-29, -44], [-10, -35], [12, -35], [29, -44],
        [28, -25], [16, -20]], skin, edge);
      shape([[-25, -3], [-24, -13, -17, -15, -16, -22], [-18, -36, 18, -37, 19, -22],
        [19, -13], [27, -4], [18, 0], [8, -4], [-9, -4], [-17, 1]], skin, edge);
      gem(0, -31, 4, '#fff1ae');
    } else if (kind === 'wraith') {
      shape([[-24, 1], [-18, -8, -24, -13, -18, -27], [-16, -38, -5, -47, 3, -47],
        [17, -43, 22, -30, 21, -20], [18, -13, 23, -9, 27, -4],
        [20, 0], [12, -5], [3, 2], [-7, -4], [-15, 2]], skin, edge);
      oval(0, -22, 13, 12, '#242445');
      oval(-11, -32, 2, 5, light);
    } else if (kind === 'golem') {
      for (const side of [-1, 1]) {
        rect(side * 20 - 8, -20, 16, 19, 4, skin, edge);
        rect(side * 9 - 7, -10, 14, 11, 3, dark, edge);
      }
      shape([[-17, -33], [-9, -42], [11, -42], [19, -33], [17, -10], [10, -4],
        [-12, -4], [-19, -12]], skin, edge);
      rect(-13, -29, 26, 13, 4, '#243b52');
      gem(0, -9, 5, '#91f5ef');
      rect(-10, -37, 11, 2, 1, '#eef9f5a0');
    } else {
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side, 1);
        shape([[11, -13], [19, -36], [43, -45], [48, -32],
          [36, -35, 31, -24, 35, -17], [25, -23, 20, -12, 19, -7]], skin, edge);
        shape([[9, -30], [18, -51], [21, -40], [17, -28]], '#ffe1a0', edge);
        ctx.restore();
      }
      shape([[-28, -3], [-23, -11], [-18, -28], [-11, -37], [10, -37], [18, -27],
        [22, -10], [30, -4], [18, 1], [9, -3], [-10, -3], [-20, 1]], skin, edge);
      shape([[-10, -13], [0, -18], [12, -13], [9, -4], [-8, -4]], '#ffd18d', '#8f4549');
      gem(0, -29, 4, '#ffec8d');
      oval(-4, -12, 1.5, 1.2, dark);
      oval(5, -12, 1.5, 1.2, dark);
    }
    const eyeY = kind === 'slime' ? -17 : -23;
    for (const side of [-1, 1]) {
      oval(side * 7, eyeY, 4, 4.7, '#151e32');
      oval(side * 7 + 1, eyeY - 1, 2, 2.5, kind === 'wraith' ? '#aefff0' : '#fff2ab');
    }
    ctx.restore();
  }

  function knight(x, y, size, time, power, standing) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    oval(0, 2, 27, 5, '#0f1e36a8');
    if (standing) {
      ctx.strokeStyle = '#a5ffdfb8';
      ctx.beginPath();
      ctx.ellipse(0, 2, 28 + Math.sin(time * 4) * 2, 7, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.translate(0, Math.sin(time * 4) * 1.3);
    const metal = gradient(-46, 52, ['#fbfded', '#a5cbe0', '#4d6a91', '#283d60']);
    const trim = gradient(-49, 55, ['#fff4c9', '#ffd367', '#b46a42']);
    const edge = '#1a2743';
    ctx.lineWidth = 1.7;
    shape([[-11, -34], [-26, -25], [-40, -12, -32, -14, -34, -1],
      [-23, 1, -16, -5, -7, 0], [19, -9], [11, -37]],
    gradient(-35, 36, ['#ffb981', '#d85c54', '#7a3459']), edge);
    shape([[22, -16], [31, -47], [39, -54], [40, -45], [28, -15]], metal, edge);
    shape([[27, -23], [38, -48], [35, -46]], '#fffbea');
    shape([[20, -24], [31, -18], [29, -14], [17, -20]], trim, edge);
    rect(-15, -11, 13, 12, 4, metal, edge);
    rect(3, -11, 13, 12, 4, metal, edge);
    shape([[-15, -29], [14, -29], [21, -20], [15, -8], [-12, -8], [-21, -20]], metal, edge);
    shape([[-9, -46], [-10, -58, 9, -63, 21, -55], [12, -53], [10, -47]],
      gradient(-60, 17, ['#ffca9b', '#fd8067', '#8f3a58']), edge);
    shape([[-21, -33], [-21, -47, -9, -52, 1, -51], [18, -52, 22, -43, 22, -32],
      [15, -23], [-10, -23]], metal, edge);
    rect(-16, -40, 34, 11, 3, '#263b5c', edge);
    rect(-14, -42, 30, 3, 1.5, trim);
    for (const eye of [-7, 8]) rect(eye - 2, -36, 4, 3, 1.5, '#b7ffec');
    shape([[-29, -25], [-16, -29], [-7, -25], [-8, -13], [-18, -4], [-28, -12]],
      trim, edge);
    shape([[-25, -23], [-16, -26], [-10, -23], [-11, -15], [-18, -8], [-24, -14]],
      gradient(-26, 19, ['#5eadda', '#34628d', '#254268']));
    gem(-17, -17, 5, '#ffeb9e');
    if (power != null) {
      const string = power.toLocaleString('en-US');
      const w = Math.max(39, string.length * 11 + 16);
      rect(-w / 2, -78, w, 20, 7, '#143949', '#a3ffdd');
      label(string, 0, -67.5, '850 14px system-ui', ink.mint);
    }
    ctx.restore();
  }

  function roomArt(box, game, input, time) {
    const { room, x, y, w, h } = box;
    const title = game.phase === 'title';
    const boss = room.kind === 'dragon';
    const active = isOpen(game, room);
    const focused = input.target === room.id && !room.cleared;
    const stroke = focused ? (active ? (game.power > room.power ? ink.mint : ink.danger) : '#f3d487') :
      room.cleared ? '#e6d8a6' : active && !title ? '#ffdf98' : '#8c6561';
    const arch = [Math.min(21, h / 2.7), Math.min(21, h / 2.7), 5, 5];
    ctx.lineWidth = focused ? 2.25 : 1;
    rect(x, y, w, h, arch, gradient(y, h, room.cleared ? ['#32606d', '#243a54'] : ink.chambers), stroke);
    ctx.save();
    ctx.clip();
    const glow = ctx.createRadialGradient(x + w * .32, y + h * .76, 1,
      x + w * .32, y + h * .76, w * .65);
    glow.addColorStop(0, boss ? '#f496674a' : '#a1c6ec53');
    glow.addColorStop(1, '#83bfea00');
    ctx.fillStyle = glow;
    ctx.fillRect(x, y, w, h);
    for (let row = 0; row < h / 11; row++) {
      for (let col = -1; col < w / 24; col++) {
        const bx = x + col * 24 + (row % 2) * 12;
        ctx.fillStyle = '#b2c2ed12';
        ctx.fillRect(bx, y + 7 + row * 11, 23, 1);
        ctx.fillRect(bx, y + 7 + row * 11, 1, 10);
      }
    }
    rect(x + 4, y + h - 9, w - 8, 7, 2, '#b6a18733');
    ctx.restore();
    if (room.cleared) {
      gem(x + w - 27, y + h * .5, 9, '#79d4bd');
      gem(x + w - 27, y + h * .5 - 1, 4, '#d7ffe3');
      return;
    }

    ctx.globalAlpha = !title && !active ? .76 : 1;
    const size = title ? Math.min(.77, h / 60) : (boss ? 1.05 : .88);
    monster(room.kind, x + (boss ? w * .32 : 36), y + h - 8, size, time + room.id);
    const tx = x + (boss ? w * .71 : w * .74);
    if (!title || boss) {
      const caption = boss ? (title || active ? 'BOSS' : 'BOSS · LOCKED') :
        active ? 'ROOM ' + room.id : 'LOCKED';
      label(caption, tx, y + h * .28, '800 8px system-ui', boss ? '#ffdba2' : '#d5d7df');
    }
    label(room.power.toLocaleString('en-US'), tx, y + h * (title && !boss ? .51 : .62),
      '900 ' + (title ? 18 : 23) + 'px system-ui', ink.cream);
    ctx.globalAlpha = 1;
  }

  function impact(event, board, combo) {
    const box = board.rooms.find(({ room }) => room === event.room);
    const x = box.x + box.w / 2;
    const y = box.y + box.h / 2;
    const color = event.type === 'locked' ? ink.cream : event.type === 'loss' ? ink.danger : ink.gold;
    const text = {
      locked: 'Open a path first',
      loss: 'Overpowered',
      strike: '+' + event.room.power.toLocaleString('en-US') + ' POWER',
      win: '+' + RULES.winBonus + ' CLEAR BONUS',
    }[event.type];
    messages.push({ x, y: y - 9, color, text, life: .95 });
    if (event.type === 'strike') {
      const points = '+' + event.points.toLocaleString('en-US') + ' PTS';
      const chain = combo > 1 ? '  ·  CHAIN ×' + combo : '';
      messages.push({ x, y: y + 12, color: ink.mint, text: points + chain, life: .95 });
    }
    if (event.type === 'locked' || reducedMotion.matches) return;
    const count = event.type === 'win' ? 46 : 20;
    shake = event.type === 'win' ? 10 : 5;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 35 + Math.random() * 165;
      sparks.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 30,
        color: i % 3 === 0 ? ink.cream : color, life: .32 + Math.random() * .44,
        radius: 1.3 + Math.random() * 3.6,
      });
    }
  }

  function effects(dt) {
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.life -= dt;
      if (p.life <= 0) {
        sparks.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 100 * dt;
      ctx.globalAlpha = Math.min(p.life * 4, 1);
      gem(p.x, p.y, p.radius, p.color);
    }
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      m.life -= dt;
      if (m.life <= 0) {
        messages.splice(i, 1);
        continue;
      }
      m.y -= reducedMotion.matches ? 0 : 27 * dt;
      ctx.globalAlpha = Math.min(m.life * 5, 1);
      ctx.shadowColor = '#0e1a33';
      ctx.shadowBlur = 5;
      label(m.text, m.x, m.y, '900 13px system-ui', m.color);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
  }

  function draw(game, board, input, elapsed, dt) {
    const time = reducedMotion.matches ? 0 : elapsed;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.drawImage(backdrop, 0, 0, W, H);
    for (let i = 0; i < 25; i++) {
      const x = (i * 59 + Math.sin(time * .65 + i) * 15 + W) % W;
      const y = ((i * 83 - time * (4 + i % 4)) % H + H) % H;
      ctx.globalAlpha = .22 + Math.sin(time * 1.5 + i) * .18;
      gem(x, y, i % 4 === 0 ? 3 : 1.5, '#fff1b2');
    }
    ctx.globalAlpha = 1;

    ctx.save();
    if (shake > .15) {
      shake *= Math.exp(-13 * dt);
      ctx.translate(Math.sin(time * 110) * shake, Math.cos(time * 86) * shake * .6);
    }
    architecture(board, time);
    for (const box of board.rooms) roomArt(box, game, input, time);
    const { x, y } = board.dock;
    oval(x, y + 3, 58, 12, '#202f4285');
    oval(x, y, 53, 9, gradient(y - 9, 20, ['#fff2bd', '#be865a', '#6e4e4b']));
    oval(x, y - 2, 43, 4.5, '#314357');
    if (game.position !== 0) gem(x, y - 2, 4, '#bad9c9');

    const destination = heroPoint(board, game.position);
    if (!hero || reducedMotion.matches) hero = { ...destination };
    const amount = 1 - Math.exp(-17 * dt);
    hero.x += (destination.x - hero.x) * amount;
    hero.y += (destination.y - hero.y) * amount;
    if (!input.drag) {
      const title = game.phase === 'title';
      knight(hero.x, hero.y, title ? .82 : game.position === 0 ? .95 : .68, time,
        title ? null : game.power, game.position === 0);
    } else {
      ctx.globalAlpha = .25;
      knight(hero.x, hero.y, .65, time, null, false);
      ctx.globalAlpha = 1;
      knight(input.drag.x, input.drag.y - 7, .84, time, game.power, true);
    }
    effects(dt);
    ctx.restore();
  }

  function reset() {
    sparks.length = 0;
    messages.length = 0;
    hero = null;
    shake = 0;
  }

  return { draw, impact, reset, hero: () => hero };
}
