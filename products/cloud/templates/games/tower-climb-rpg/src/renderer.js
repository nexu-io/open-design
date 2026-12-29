import { INK, RULES } from './config.js';

function gradient(g, x, y, x2, y2, ...colors) {
  const fill = g.createLinearGradient(x, y, x2, y2);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function box(g, x, y, w, h, r, fill, stroke) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.stroke(); }
}

function poly(g, fill, ...points) {
  g.beginPath();
  g.moveTo(...points[0]);
  points.slice(1).forEach(point => g.lineTo(...point));
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}

function oval(g, x, y, rx, ry, color) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
}

function label(g, value, x, y, size, color = INK.white, align = 'center') {
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.font = `800 ${size}px system-ui, sans-serif`;
  g.fillStyle = color;
  g.fillText(value, x, y);
}

function sparkle(g, x, y, r, color) {
  poly(g, color, [x, y-r], [x+r*.22, y-r*.24], [x+r*.78, y], [x+r*.22, y+r*.24],
    [x, y+r], [x-r*.22, y+r*.24], [x-r*.78, y], [x-r*.22, y-r*.24]);
}

function arch(g, width, height, fill, stroke) {
  g.beginPath();
  g.moveTo(0, height);
  const shoulder = Math.min(width / 2, height * .72);
  g.lineTo(0, shoulder);
  g.ellipse(width / 2, shoulder, width / 2, shoulder, 0, Math.PI, 0);
  g.lineTo(width, height);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  if (stroke) { g.strokeStyle = stroke; g.stroke(); }
}

function knight(g, ally) {
  if (ally) {
    poly(g, '#50387a', [-14, 23], [-7, -12], [8, -12], [17, 23]);
    poly(g, gradient(g, 0, -14, 0, 19, '#ffe6ff', '#db81d7', '#75489f'),
      [-8, -10], [8, -10], [13, 20], [-13, 20]);
    oval(g, 0, -19, 11, 12, '#e58d5a');
    oval(g, 0, -18, 7, 8, '#ffd8a3');
    poly(g, INK.gold, [-11, -25], [-12, -35], [-5, -30], [0, -37], [5, -30], [12, -35], [10, -24]);
    oval(g, 0, -29, 2, 2, '#dc639b');
    oval(g, -3, -18, 1, 1.3, INK.dark);
    oval(g, 3, -18, 1, 1.3, INK.dark);
    return;
  }
  poly(g, gradient(g, 0, -14, 0, 24, '#ff8e71', '#a82450'), [-10, -15], [-20, 19], [-9, 16], [0, 22], [9, 4], [9, -11]);
  box(g, -11, 11, 9, 11, 3, '#283a53');
  box(g, 3, 11, 9, 11, 3, '#283a53');
  box(g, -13, -10, 26, 27, 8, gradient(g, -10, -10, 12, 16, '#f5feff', '#83c6dd', '#4b6996'), '#3a5472');
  box(g, -6, 7, 12, 5, 2, '#364d65');
  box(g, -2, 7, 4, 5, 1, INK.gold);
  poly(g, '#e65f63', [-9, -25], [-7, -35], [5, -37], [16, -31], [6, -31], [3, -25]);
  box(g, -14, -26, 28, 24, 9, gradient(g, -13, -26, 13, -5, '#fbffff', '#a9d9e7', '#597595'), '#294663');
  box(g, -11, -17, 22, 8, 3, '#253451');
  box(g, 0, -15, 3, 4, 1, '#aaf8f0');
  box(g, 6, -15, 3, 4, 1, '#aaf8f0');
  box(g, -16, -9, 8, 10, 3, '#afdae7');
  g.save();
  g.translate(18, 3);
  g.rotate(.45);
  poly(g, '#3c5e78', [-4, -4], [-4, -25], [0, -33], [4, -25], [4, -4]);
  poly(g, '#dffbff', [-2, -5], [-2, -25], [0, -30], [3, -25], [3, -5]);
  box(g, -7, -5, 14, 4, 2, INK.gold);
  box(g, -2, -1, 4, 8, 2, '#674649');
  g.restore();
}

function monster(g, kind) {
  const colors = {
    slime: ['#c6f887', '#56c178', '#207c6c'],
    goblin: ['#d0ef84', '#81ae56', '#415a47'],
    wisp: ['#f9d8ff', '#bd8af0', '#665ac5'],
    ogre: ['#c3b2ff', '#8f76c9', '#504477'],
    wyvern: ['#ffcea0', '#e16f64', '#893f65'],
  }[kind];
  const skin = gradient(g, -15, -22, 16, 21, ...colors);
  if (kind === 'slime') {
    g.beginPath();
    g.moveTo(-24, 13);
    g.bezierCurveTo(-22, -1, -11, -9, -5, -23);
    g.bezierCurveTo(1, -17, 25, -9, 25, 13);
    g.quadraticCurveTo(22, 23, 0, 22);
    g.quadraticCurveTo(-24, 22, -24, 13);
    g.fillStyle = skin;
    g.fill();
    oval(g, -10, -7, 6, 2.7, '#e2ffae');
  } else if (kind === 'wisp') {
    oval(g, 0, 2, 17, 17, skin);
    poly(g, skin, [-15, 4], [-26, 9], [-15, 14], [-5, 25], [3, 19], [11, 23], [19, 11]);
    poly(g, colors[0], [-10, -9], [-5, -18], [-3, -27], [7, -21], [12, -11]);
    sparkle(g, -23, -12, 7, '#dfccff');
    sparkle(g, 24, 3, 5, '#ebdaff');
  } else {
    if (kind === 'wyvern') {
      poly(g, '#963e70', [-8, 3], [-30, -18], [-28, -1], [-34, 11], [-16, 8], [-15, 17]);
      poly(g, '#963e70', [8, 3], [30, -18], [28, -1], [34, 11], [16, 8], [15, 17]);
      poly(g, '#e97683', [-14, 2], [-28, -14], [-25, 3], [-30, 8]);
      poly(g, '#e97683', [14, 2], [28, -14], [25, 3], [30, 8]);
    }
    oval(g, 0, 12, kind === 'ogre' ? 23 : 16, 10, colors[2]);
    const horn = kind === 'goblin' ? colors[0] : '#fff0c1';
    poly(g, horn, [-15, 1], [-27, -18], [-9, -12]);
    poly(g, horn, [15, 1], [27, -18], [9, -12]);
    box(g, -17, -16, 34, 32, 10, skin, colors[2]);
    oval(g, 0, 11, 10, 6, colors[1]);
    if (kind !== 'wyvern') {
      poly(g, '#fff2cf', [-10, 14], [-9, 5], [-5, 13]);
      poly(g, '#fff2cf', [10, 14], [9, 5], [5, 13]);
    }
  }
  for (const x of [-8, 8]) {
    oval(g, x, 2, 4.1, 4.8, '#29304c');
    oval(g, x + .8, .8, 1.4, 1.8, '#fff4ad');
  }
}

function treasure(g) {
  box(g, -22, -4, 44, 25, 5, gradient(g, 0, -4, 0, 24, '#d4834c', '#793b45'), '#412938');
  box(g, -23, -15, 46, 18, 6, gradient(g, 0, -15, 0, 5, '#ffe495', '#b86445'), '#654349');
  for (const x of [-17, 11]) box(g, x, -14, 6, 34, 2, gradient(g, x, 0, x+6, 0, '#fff1a6', '#d08b37'));
  box(g, -24, 1, 48, 4, 2, INK.gold);
  box(g, -6, -1, 12, 11, 3, INK.goldLight, '#a26a44');
  oval(g, 0, 4, 2.2, 2.4, '#64414a');
  sparkle(g, 18, -17, 8, INK.goldLight);
}

function lock(g, x, y, color) {
  box(g, x-4, y-7, 8, 9, 4, null, color);
  box(g, x-6, y-2, 12, 9, 2.5, color);
  oval(g, x, y+2, 1.2, 1.7, INK.deep);
}

function sprite(g, kind, x, y, scale, bob = 0, dim = false) {
  g.save();
  g.translate(x, y);
  g.scale(scale, scale);
  oval(g, 0, 22, 24, 5, '#0b182b82');
  g.translate(0, bob);
  if (dim) g.globalAlpha *= .65;
  if (kind === 'hero' || kind === 'ally') knight(g, kind === 'ally');
  else if (kind === 'chest') treasure(g);
  else monster(g, kind);
  g.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.effects = [];
    this.shake = 0;
    this.clock = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.height = RULES.minHeight;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.height = Math.max(RULES.minHeight, RULES.width * height / Math.max(width, 1));
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
  }

  layout(count, title = false) {
    const rows = Math.ceil(count / 2);
    if (title) return this.place(count, 118, this.height * .664, Math.min(68, this.height * .219 / rows), 212, true);
    const floor = this.height - 106;
    const step = Math.min(110, (floor - 250) / rows);
    return this.place(count, 112, floor, step, 248, false);
  }

  place(count, x, floor, step, width, title) {
    const rooms = Array.from({ length: count }, (_, i) => {
      const column = i % 2;
      const w = width / 2 - 9;
      const h = step - 9;
      const left = x + column * width / 2 + 5;
      const top = floor - (Math.floor(i / 2) + 1) * step + 5;
      return { x: left, y: top, w, h, cx: left+w/2, cy: top+h*.48 };
    });
    const top = floor - Math.ceil(count / 2) * step;
    const w = title ? 80 : 97;
    const h = title ? 58 : 79;
    const summit = { x: x+width/2-w/2, y: top-h-2, w, h, cx: x+width/2, cy: top-h*.51 };
    return { rooms, summit, x, floor, step, width, top, dock: { cx: title ? 79 : 60, cy: floor-27 } };
  }

  spot(board, index) {
    if (index === -1) return board.dock;
    return board.rooms[index] ?? board.summit;
  }

  heroPosition(quest, board) {
    if (!quest.move) return this.spot(board, quest.hero);
    const { from, to, progress } = quest.move;
    const a = this.spot(board, from);
    const b = this.spot(board, to);
    const t = Math.min(1, progress);
    const ease = t * t * (3 - 2 * t);
    return { cx: a.cx+(b.cx-a.cx)*ease, cy: a.cy+(b.cy-a.cy)*ease-Math.sin(t*Math.PI)*25 };
  }

  locate(board, x, y) {
    return [...board.rooms, board.summit].findIndex(r =>
      x >= r.x-3 && x <= r.x+r.w+3 && y >= r.y-3 && y <= r.y+r.h+3);
  }

  backgroundArt(stage, title) {
    const { g, height: h, clock: time } = this;
    g.fillStyle = gradient(g, 0, 0, 0, h, '#365981', '#87b5be', '#e9c98c', '#426e63');
    g.fillRect(0, 0, 400, h);
    const art = this.background;
    if (art.naturalWidth) {
      const scale = Math.max(400/art.naturalWidth, h/art.naturalHeight);
      const w = art.naturalWidth*scale;
      const size = art.naturalHeight*scale;
      g.drawImage(art, (400-w)/2, (h-size)/2, w, size);
    }
    g.globalAlpha = .25;
    g.fillStyle = stage.tint;
    g.fillRect(0, 0, 400, h);
    g.globalAlpha = 1;
    g.fillStyle = gradient(g, 0, 0, 0, h,
      title ? '#152b46d9' : '#14283bef', '#2649640d', '#152a3b26', '#102438f2');
    g.fillRect(0, 0, 400, h);
    for (let i = 0; i < 24; i++) {
      const x = (i*79 + Math.sin(time*.31+i)*17 + 400) % 400;
      const y = (i*127 + h*2 - time*(6+i%9)%h) % h;
      sparkle(g, x, y, 1.5+i%4, i%2 ? '#fff0bd75' : '#c2fff3a8');
    }
  }

  flag(x, y, color, dir = 1) {
    const { g, clock } = this;
    box(g, x-1, y, 2, 34, 1, INK.gold);
    oval(g, x, y, 2.4, 2.4, INK.goldLight);
    const wave = Math.sin(clock*3+x)*4;
    poly(g, color, [x,y+4], [x+dir*29,y+7+wave], [x+dir*21,y+13+wave], [x+dir*29,y+20+wave], [x,y+17]);
  }

  masonry(board, stage, title) {
    const { g } = this;
    const { x, floor, top, width, step, summit } = board;
    g.save();
    g.shadowBlur = 26;
    g.shadowOffsetY = 13;
    g.shadowColor = '#142b4b9e';
    box(g, x-5, top-5, width+10, floor-top+15, 10, INK.stone, '#283e57');
    g.restore();
    box(g, x-4, top-5, width+8, floor-top+12, 8,
      gradient(g, x, top, x+width, top, '#7a95a6', '#41617a', '#283e58', '#617f92'));
    for (let y = top; y < floor; y += step) {
      box(g, x-10, y-3, width+20, 8, 2,
        gradient(g, 0, y-3, 0, y+6, '#a1b5bb', '#647f93', '#334b64'));
      box(g, x+width/2-4, y+9, 8, step-12, 2, '#9cb0b24a');
    }
    box(g, summit.x-10, summit.y-7, summit.w+20, summit.h+13, 9,
      gradient(g, summit.x, 0, summit.x+summit.w, 0, '#7f9aa5', '#405a74', '#607d91'));
    const roofY = summit.y-10;
    const center = summit.cx;
    poly(g, gradient(g, center-50, roofY-22, center+45, roofY, '#6ca498', stage.tint, '#354c68'),
      [center-61, roofY+6], [center-36, roofY-11], [center, roofY-(title ? 28 : 34)],
      [center+36, roofY-11], [center+61, roofY+6]);
    poly(g, '#d2e2c482', [center-58,roofY+4], [center,roofY-(title ? 28 : 34)], [center-21,roofY+4]);
    box(g, center-62, roofY+4, 124, 5, 2, '#293f58');
    for (let i = -2; i <= 2; i++) {
      poly(g, '#d3ead044', [center, roofY-26], [center+i*18+1, roofY+3], [center+i*18, roofY+3]);
    }
    this.flag(center, roofY-(title ? 43 : 53), stage.tint);
    for (const side of [x-4, x+width-13]) {
      box(g, side, top-15, 17, floor-top+22, 4,
        gradient(g, side, top, side+17, top, '#8ca4af', '#536f85', '#344e6a'));
      for (let y = top+4; y < floor; y += 17) box(g, side+2+(y%2)*2, y, 12, 1, 0, '#122c4c4d');
      box(g, side-3, top-11, 23, 10, 2, '#7a98a5', '#495f73');
      for (let i = 0; i < 3; i++) box(g, side-3+i*9, top-17, 6, 9, 1, '#9db2ba', '#4d667c');
    }
    const left = title ? 53 : 29;
    const ledge = floor-3;
    box(g, left, ledge-3, x+width-left+9, 12, 4,
      gradient(g, 0, ledge-3, 0, ledge+10, '#c1d3bf', '#78948a', '#3c576b'), '#314964');
    poly(g, gradient(g, 0, floor+8, 0, floor+59, '#455f70', '#1c334e00'),
      [left+8,floor+9], [x+width+3,floor+9], [x+width-19,floor+33], [x+43,floor+56], [left+29,floor+33]);
    this.flag(left+1, ledge-39, '#df767a', -1);
  }

  roomFrame(r, lit, cleared) {
    const { g } = this;
    g.save();
    g.translate(r.x+5, r.y+3);
    const w = r.w-10;
    const h = r.h-4;
    arch(g, w, h, gradient(g, 0, 0, 0, h, '#22364d', '#57748a', '#212f46'), lit ? INK.goldLight : '#8aa5b0');
    g.translate(4, 5);
    arch(g, w-8, h-8, gradient(g, 0, 0, 0, h, '#101f37', cleared ? '#244657' : '#2f415b', '#172841'));
    g.restore();
    box(g, r.x+4, r.y+r.h-4, r.w-8, 5, 2, lit ? INK.gold : '#5e7b8e');
  }

  renderRoom(r, room, locked, lit, title, index, isGuard, badge) {
    const { g, clock } = this;
    this.roomFrame(r, lit, room.cleared);
    const size = title ? Math.min(.65, r.h/69) : Math.min(.97, r.h/95);
    if (room.cleared) {
      if (!title) {
        oval(g, r.cx, r.cy+2, 12, 12, '#497b756b');
        label(g, '✓', r.cx, r.cy+2, 15, '#a0dfcc');
        if (badge) this.roomMark(r, badge, '#79aaa5');
      }
      return;
    }
    sprite(g, room.kind, r.cx, r.cy-(title ? -2 : 3), size, this.reduced.matches ? 0 : Math.sin(clock*3+index)*2, locked);
    if (title) return;
    const text = room.type === 'chest' ? '+'+room.power : String(room.power);
    const w = 28+text.length*7;
    const py = r.y+r.h-22;
    const color = room.type === 'chest' ? INK.gold : INK.white;
    box(g, r.cx-w/2, py, w, 20, 7, '#101f34', locked ? '#52637c' : '#718fa0');
    label(g, text, r.cx, py+10, 13, color);
    if (badge) this.roomMark(r, badge, isGuard ? INK.gold : '#8fb2c0');
    if (locked) lock(g, r.x+r.w-17, py-4, INK.gold);
  }

  roomMark(r, letter, color) {
    const { g } = this;
    box(g, r.x+6, r.y+r.h-23, 15, 16, 4, '#192c42', '#49637a');
    label(g, letter, r.x+13.5, r.y+r.h-15, 9, color);
  }

  renderSummit(board, quest, title, lit) {
    const { g, clock } = this;
    const r = board.summit;
    const locked = quest.locked(quest.rooms.length);
    this.roomFrame(r, lit || !locked, false);
    sprite(g, 'ally', r.cx+(quest.phase === 'win' ? 17 : 0), r.cy, title ? .66 : .83,
      this.reduced.matches ? 0 : Math.sin(clock*3)*2);
    if (locked && !title) {
      for (const x of [-23, -12, 12, 23]) box(g, r.cx+x-1, r.y+29, 2, r.h-39, 1, '#a6b2c09c');
      box(g, r.cx-25, r.y+r.h-18, 50, 2, 1, '#adbac1b0');
      lock(g, r.cx, r.y+r.h-16, INK.gold);
    }
    if (!locked && !title && quest.phase !== 'win') {
      box(g, r.cx-36, r.y+r.h-21, 72, 17, 6, '#21453e', '#74cbb3');
      label(g, 'RESCUE', r.cx, r.y+r.h-12, 10, INK.teal);
    }
  }

  effect(event, board) {
    const pos = this.spot(board, event.index);
    const { type } = event;
    const hue = type === 'loss' ? INK.red : type === 'chest' || type === 'win' ? INK.gold : INK.teal;
    const words = {
      foe: event.chain > 1 ? `+${event.gain}  /  ×${event.chain} CHAIN` : `+${event.gain} POWER`,
      chest: `+${event.gain} TREASURE`, locked: 'SEALED', loss: 'OVERPOWERED', win: 'ALLY RESCUED',
    };
    const count = this.reduced.matches ? 0 : { locked: 0, win: 54, loss: 24, chest: 34, foe: 24 }[type];
    const sparks = Array.from({ length: count }, (_, i) => {
      const angle = Math.random()*Math.PI*2;
      const speed = 32+Math.random()*155;
      return { vx: Math.cos(angle)*speed, vy: Math.sin(angle)*speed-40, size: 2+i%5 };
    });
    this.effects.push({ ...pos, age: 0, hue, text: words[type], sparks });
    if (count) this.shake = type === 'loss' ? 9 : type === 'foe' ? 5 : 3;
  }

  paintEffects() {
    const { g } = this;
    for (const { cx, cy, age, hue, text, sparks } of this.effects) {
      g.globalAlpha = Math.max(0, 1-age*1.5);
      for (const p of sparks) sparkle(g, cx+p.vx*age, cy+p.vy*age+117*age*age, p.size*(1-age*.5), hue);
      g.globalAlpha = Math.max(0, Math.min(1, (1.18-age)*3));
      const px = Math.max(79, Math.min(321, cx));
      const py = cy-17-(this.reduced.matches ? 0 : age*36);
      box(g, px-65, py-12, 130, 24, 9, '#10253ce6', hue);
      label(g, text, px, py, 12, hue);
    }
    g.globalAlpha = 1;
  }

  draw(quest, dt, input) {
    const { g, canvas, height } = this;
    const title = quest.phase === 'ready';
    this.clock += dt;
    this.shake = Math.max(0, this.shake-dt*27);
    this.effects.forEach(effect => { effect.age += dt; });
    this.effects = this.effects.filter(effect => effect.age < 1.18);
    const board = this.layout(quest.rooms.length, title);
    g.setTransform(canvas.width/400, 0, 0, canvas.height/height, 0, 0);
    this.backgroundArt(quest.stage, title);
    g.save();
    g.translate(Math.sin(this.clock*74)*this.shake, Math.cos(this.clock*66)*this.shake*.45);
    this.masonry(board, quest.stage, title);
    board.rooms.forEach((r, index) => {
      const room = quest.rooms[index];
      const guard = quest.rooms.some(other => !other.cleared && other.ward === index);
      this.renderRoom(r, room, quest.locked(index), input.target === index && !room.cleared, title, index,
        guard, guard || room.ward !== undefined ? String.fromCharCode(65+(room.ward ?? index)) : '');
    });
    this.renderSummit(board, quest, title, input.target === quest.rooms.length);
    const pos = this.heroPosition(quest, board);
    const held = input.drag && quest.phase === 'playing';
    if (held) {
      g.setLineDash([3, 6]);
      g.beginPath();
      g.moveTo(pos.cx, pos.cy);
      g.lineTo(input.drag.x, input.drag.y);
      g.strokeStyle = '#c1fff0b0';
      g.stroke();
      g.setLineDash([]);
      oval(g, pos.cx, pos.cy+21, 19, 4, '#9ff6df6d');
    }
    if (quest.phase !== 'loss') {
      const hx = held ? input.drag.x : pos.cx-(quest.phase === 'win' ? 17 : 0);
      const hy = held ? input.drag.y-12 : pos.cy;
      sprite(g, 'hero', hx, hy, title ? 1.22 : held ? 1.13 : 1,
        this.reduced.matches ? 0 : Math.sin(this.clock*4)*2);
      if (!title && quest.phase === 'playing') {
        box(g, hx-22, hy+25, 44, 21, 8, '#133c49', '#9bf6d7');
        label(g, quest.power, hx, hy+35, 14, INK.teal);
      }
    }
    this.paintEffects();
    g.restore();
  }
}
