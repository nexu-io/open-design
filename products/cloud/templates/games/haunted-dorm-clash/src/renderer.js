import { BUILDINGS, COLORS as C, ROOMS, WORLD } from './config.js';

const { width: W, height: H } = WORLD;
const TAU = Math.PI * 2;

export function drawSymbol(ctx, type, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.65;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const lines = {
    door: [[-7, 8], [-7, -8], [7, -8], [7, 8], [-7, 8], null, [-3, -4], [3, 2], [-3, 2], [3, -4]],
    generator: [[1, -9], [-6, 2], [-1, 2], [-1, 9], [6, -2], [1, -2], [1, -9]],
    turret: [[-8, 7], [-5, 3], [5, 3], [8, 7], [-8, 7], null, [-3, 3], [-3, -2], [1, -5], [7, -5], [7, -1], [2, -1], [2, 3], null, [10, -6], [12, -8]],
    repair: [[-3, -8], [3, -8], [3, -3], [8, -3], [8, 3], [3, 3], [3, 8], [-3, 8], [-3, 3], [-8, 3], [-8, -3], [-3, -3], [-3, -8]],
    freeze: [[0, -9], [0, 9], null, [-8, -4], [8, 4], null, [-8, 4], [8, -4], null, [-3, -7], [0, -4], [3, -7], null, [-3, 7], [0, 4], [3, 7]],
  };
  ctx.beginPath();
  let move = true;
  for (const point of lines[type]) {
    if (!point) move = true;
    else {
      if (move) ctx.moveTo(...point);
      else ctx.lineTo(...point);
      move = false;
    }
  }
  ctx.stroke();
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = new Image();
    this.backdrop.src = './assets/bg.jpg';
    this.fade = 0;
    this.effects = [];
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.layout = { top: 0, height: H, width: W };
  }

  box(x, y, w, h, radius, fill, border) {
    const c = this.ctx;
    c.beginPath();
    c.roundRect(x, y, w, h, radius);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (border) { c.strokeStyle = border; c.lineWidth = 1; c.stroke(); }
  }

  circle(x, y, radius, fill) {
    const c = this.ctx;
    c.beginPath();
    c.arc(x, y, radius, 0, TAU);
    c.fillStyle = fill;
    c.fill();
  }

  text(value, x, y, color, size = 10, align = 'left', weight = 700) {
    const c = this.ctx;
    c.font = `${weight} ${size}px system-ui, sans-serif`;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.fillText(value, x, y);
  }

  bar(x, y, width, ratio, color) {
    this.box(x, y, width, 4, 2, '#0a0d19');
    if (ratio > 0) this.box(x, y, width * ratio, 4, 2, color);
  }

  glow(x, y, radius, color) {
    const c = this.ctx;
    const glow = c.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, color);
    glow.addColorStop(1, 'transparent');
    this.circle(x, y, radius, glow);
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpi = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(width * dpi);
    this.canvas.height = Math.round(height * dpi);
  }

  frameLayout(playing) {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const mapHeight = playing ? Math.max(1, height - 216) : height;
    return { width, height: mapHeight, top: playing ? 108 : 0 };
  }

  point(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    const { width, height, top } = this.layout;
    return { x: (clientX - bounds.left) * W / width, y: (clientY - bounds.top - top) * H / height };
  }

  event(event) {
    if (event.type === 'start') {
      this.effects.length = 0;
      this.shake = 0;
    }
    const { x, y, type } = event;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (type === 'shot') this.effects.push({ ...event, life: 0.19, duration: 0.19 });
    if (type === 'coin') this.effects.push({ ...event, life: 0.9, duration: 0.9 });
    if (type === 'build' || type === 'claim' || type === 'freeze') {
      this.effects.push({ ...event, life: 0.7, duration: 0.7 });
    }
    if (type === 'strike' || type === 'shot' || type === 'build') {
      const color = type === 'strike' ? C.ghost : type === 'build' ? BUILDINGS[event.building].color : C.player;
      for (let i = 0; i < (type === 'shot' ? 4 : 11); i++) {
        const a = Math.random() * TAU;
        const speed = 22 + Math.random() * 65;
        this.effects.push({ type: 'spark', x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, color, life: 0.38, duration: 0.38 });
      }
      if (event.player && !this.reduced.matches) this.shake = 4;
    }
  }

  frame(game, time, dt, keyboardTile) {
    const c = this.ctx;
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    const playing = game.status !== 'title';
    this.layout = this.frameLayout(playing);
    c.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    this.background(width, height, time, dt, playing);
    if (!playing) {
      this.hero(width, height, time);
      return;
    }
    c.save();
    c.translate(0, this.layout.top);
    c.scale(width / W, this.layout.height / H);
    if (game.status !== 'paused') this.shake = Math.max(0, this.shake - dt * 24);
    if (this.shake) c.translate(Math.sin(time * 92) * this.shake, Math.cos(time * 78) * this.shake / 2);
    this.map(game, time, keyboardTile);
    this.particles(game.status === 'paused' ? 0 : dt);
    c.restore();
  }

  background(width, height, time, dt, playing) {
    const c = this.ctx;
    const base = c.createLinearGradient(0, 0, width, height);
    base.addColorStop(0, '#263451');
    base.addColorStop(0.5, '#14162e');
    base.addColorStop(1, '#0b0d1c');
    c.fillStyle = base;
    c.fillRect(0, 0, width, height);
    if (this.backdrop.naturalWidth) {
      this.fade = Math.min(1, this.fade + dt * 2.6);
      const scale = Math.max(width / this.backdrop.width, height / this.backdrop.height);
      const w = this.backdrop.width * scale;
      const h = this.backdrop.height * scale;
      c.globalAlpha = this.fade;
      c.drawImage(this.backdrop, (width - w) / 2, (height - h) / 2, w, h);
      c.globalAlpha = 1;
    }
    const vignette = c.createLinearGradient(0, 0, 0, height);
    vignette.addColorStop(0, '#0b0c21d9');
    vignette.addColorStop(0.44, playing ? '#10152539' : '#17102b5b');
    vignette.addColorStop(0.67, '#110d284f');
    vignette.addColorStop(1, '#0b0c1dfc');
    c.fillStyle = vignette;
    c.fillRect(0, 0, width, height);

    for (let i = 0; i < 26; i++) {
      const x = (i * 73 % 389) / 389 * width + Math.sin(time + i) * 6;
      const y = ((i * 97 - time * (4 + i % 4)) % height + height) % height;
      c.globalAlpha = 0.15 + (Math.sin(time * 2 + i) + 1) * 0.16;
      this.circle(x, y, i % 4 ? 0.9 : 1.7, i % 3 ? C.violet : C.ghost);
    }
    c.globalAlpha = 1;
  }

  hero(width, height, time) {
    const c = this.ctx;
    const x = width / 2;
    const y = height * 0.464;
    const radius = Math.min(width * 0.36, height * 0.176);
    this.glow(x, y, radius * 1.55, '#f3369346');
    c.save();
    c.translate(x, y);
    c.strokeStyle = '#f992d76e';
    c.lineWidth = 1;
    c.beginPath();
    c.arc(0, 0, radius * 0.9, 0.2, TAU - 0.65);
    c.stroke();
    c.rotate(time * 0.17);
    c.strokeStyle = '#de83f963';
    c.setLineDash([2, 10]);
    c.beginPath();
    c.arc(0, 0, radius, 0, TAU);
    c.stroke();
    c.restore();
    this.ghost(x, y + 2, radius / 31, time, false, false);
  }

  map(game, time, keyboardTile) {
    const c = this.ctx;
    this.box(168, 11, 54, 529, 24, '#14183083', '#6d83a54b');
    c.strokeStyle = '#abb4df29';
    c.setLineDash([4, 11]);
    c.beginPath();
    c.moveTo(195, 51);
    c.lineTo(195, 500);
    c.stroke();
    c.setLineDash([]);
    for (const room of game.rooms ?? ROOMS) this.room(room, game, time, keyboardTile);
    const { player, ghost } = game;
    for (const [index, bot] of game.bots.entries()) {
      if (bot.settled && game.rooms[bot.room].owner === 'lost') continue;
      this.student(bot, ['#a47efa', '#ffba82', '#8eb7ff', '#eea7d6'][index], time, bot.path.length > 0, bot.settled);
    }
    if (game.phase === 'siege') {
      this.ghost(ghost.x, ghost.y, 0.92, time, ghost.hit > 0, ghost.slow > 0);
      this.bar(ghost.x - 18, ghost.y - 29, 36, ghost.hp / ghost.maxHp, C.ghost);
      if (ghost.target === game.player.room && ghost.strike < 0.34 && game.room) {
        this.glow(game.room.door.x, game.room.door.y, 33, '#fa459e58');
      }
    } else {
      this.glow(WORLD.hall, 24, 31, '#ed479e60');
      this.text('!', WORLD.hall, 24, C.danger, 19, 'center', 900);
    }
    this.student(player, C.player, time, player.path.length > 0, !!game.room);
    if (!game.room) {
      this.text('YOU', player.x, player.y - 20, C.player, 9, 'center', 900);
      if (player.path.length) {
        const destination = player.path.at(-1);
        c.strokeStyle = '#7ff4d480';
        c.beginPath();
        c.arc(destination.x, destination.y, 13 + Math.sin(time * 6) * 3, 0, TAU);
        c.stroke();
      }
    }
  }

  room(room, game, time, keyboardTile) {
    const c = this.ctx;
    const { x, y, w, h, bed, door, owner } = room;
    const ours = owner === 'player';
    const edge = ours ? C.player : '#516180';
    const floor = c.createLinearGradient(x, y, x + w, y + h);
    floor.addColorStop(0, ours ? '#23424c' : '#2d3956');
    floor.addColorStop(1, owner === 'lost' ? '#352539' : '#192238');
    this.box(x - 2, y + 4, w + 4, h + 5, 8, '#0d1123cd');
    this.box(x, y, w, h, 7, floor, edge);
    this.box(x + 4, y + 4, w - 8, 4, 2, ours ? '#6bf7d44e' : '#8396b66b');

    c.save();
    c.strokeStyle = '#b0b7e31a';
    c.lineWidth = 1;
    c.beginPath();
    for (let row = 23; row < h - 4; row += 15) {
      c.moveTo(x + 3, y + row);
      c.lineTo(x + w - 3, y + row);
      for (let col = 15 + (row % 2) * 13; col < w - 4; col += 32) {
        c.moveTo(x + col, y + row);
        c.lineTo(x + col, y + row + 14);
      }
    }
    c.stroke();
    c.restore();

    this.box(x + 9, y + 10, 30, 16, 4, '#151b30');
    this.text(room.sign, x + 24, y + 18, ours ? C.player : '#c7c9df', 9, 'center', 800);
    if (ours || !owner || owner === 'lost') {
      this.text(ours ? 'YOUR ROOM' : owner === 'lost' ? 'BREACHED' : 'VACANT', x + w - 9, y + 18,
        ours ? C.player : owner === 'lost' ? C.danger : C.muted, 8, 'right', 800);
    } else this.text('ROOMMATE', x + w - 9, y + 18, C.violet, 8, 'right', 750);

    this.box(bed.x - 17, bed.y - 19, 34, 51, 6, '#0f1526');
    this.box(bed.x - 15, bed.y - 21, 30, 47, 5, owner === 'lost' ? '#5c4059' : ours ? '#3b897d' : '#53658c');
    this.box(bed.x - 11, bed.y - 16, 22, 11, 4, '#d6d6ec');
    this.box(bed.x - 13, bed.y - 2, 26, 25, 4, ours ? '#439d8b' : '#687eae');
    this.box(bed.x - 12, bed.y - 2, 24, 3, 2, '#d5d6ff58');
    if (!owner) {
      this.glow(bed.x, bed.y, 27, '#8c83fb47');
      this.text('+', bed.x, bed.y + 9, '#e0d9ff', 15, 'center', 720);
    }

    for (const [index, tile] of room.tiles.entries()) {
      const chosen = ours && (game.selected?.tile === index || keyboardTile === index);
      const fill = tile.type ? '#111a30' : '#182137ad';
      const color = tile.type ? BUILDINGS[tile.type].color : C.player;
      this.box(tile.x - 17, tile.y - 16, 34, 32, 6, fill, chosen ? C.light : ours ? '#72dbcd66' : '#a7bdd02b');
      if (tile.type) {
        this.glow(tile.x, tile.y, 24, `${color}37`);
        drawSymbol(c, tile.type, tile.x, tile.y - 1, 20, color);
        for (let n = 0; n < tile.level; n++) this.circle(tile.x + (n - (tile.level - 1) / 2) * 5, tile.y + 11, 1.4, color);
      } else if (ours) this.text('+', tile.x, tile.y, '#9feade', 16, 'center', 600);
    }

    this.box(door.x - 7, door.y - 24, 14, 48, 5, '#10172a');
    if (owner && owner !== 'lost') {
      const color = ours ? C.player : C.violet;
      this.box(door.x - 5, door.y - 20, 10, 40, 3, ours ? '#3e777b' : '#565d85', color);
      for (let i = -13; i <= 13; i += 7) this.box(door.x - 3, door.y + i, 6, 2, 1, '#d1dbff80');
      this.bar(x + 12, y + h - 13, w - 24, room.hp / room.maxHp, room.hp < room.maxHp * 0.35 ? C.danger : color);
      if (ours && game.selected?.tile === -1) this.box(door.x - 9, door.y - 25, 18, 50, 5, null, C.light);
    } else {
      const color = owner === 'lost' ? C.danger : '#8e9ebd';
      this.box(door.x - 4, door.y - 21, 8, 8, 2, color);
      this.box(door.x - 4, door.y + 13, 8, 8, 2, color);
    }
    if (game.ghost?.target === room.id) {
      this.box(x + 1, y + 1, w - 2, h - 2, 7, null, Math.sin(time * 9) > 0 ? C.ghost : '#b74d8466');
    }
  }

  student(body, color, time, walking, sleeping) {
    const c = this.ctx;
    const { x, y } = body;
    const stride = walking ? Math.sin(time * 24) * 3 : 0;
    this.glow(x, y, 18, `${color}39`);
    this.box(x - 11, y + 7, 22, 6, 3, '#0d132485');
    if (!sleeping) {
      this.box(x - 7, y + 5 + stride, 5, 7, 2, '#282746');
      this.box(x + 2, y + 5 - stride, 5, 7, 2, '#282746');
    }
    this.box(x - 8, y - 2, 16, 12, 5, color);
    this.circle(x, y - 5, 9, '#28263e');
    this.box(x - 6.5, y - 9, 13, 11, 4, '#ffdcbf');
    this.box(x - 7, y - 12, 14, 5, 3, '#37324d');
    c.fillStyle = '#332c45';
    c.fillRect(x - 4, y - 5, 1.6, sleeping ? 1 : 2.6);
    c.fillRect(x + 2.4, y - 5, 1.6, sleeping ? 1 : 2.6);
  }

  ghost(x, y, scale, time, hit, frozen) {
    const c = this.ctx;
    c.save();
    c.translate(x, y + (this.reduced.matches ? 0 : Math.sin(time * 3) * 3 * scale));
    c.scale(scale, scale);
    this.glow(0, 1, 40, frozen ? '#7fdbff61' : '#ff4da760');
    const skin = c.createLinearGradient(0, -23, 5, 27);
    skin.addColorStop(0, hit ? '#fff0f9' : frozen ? '#cbf4ff' : '#ffa6e3');
    skin.addColorStop(0.48, frozen ? '#479bcf' : '#ee459e');
    skin.addColorStop(1, frozen ? '#38509f' : '#6625a3');
    c.beginPath();
    c.moveTo(-20, 22);
    c.bezierCurveTo(-27, 17, -22, 6, -21, -8);
    c.bezierCurveTo(-20, -31, 16, -37, 21, -10);
    c.bezierCurveTo(23, 4, 17, 15, 27, 21);
    c.bezierCurveTo(14, 29, 11, 20, 4, 26);
    c.bezierCurveTo(-5, 31, -9, 20, -20, 22);
    c.closePath();
    c.fillStyle = skin;
    c.fill();
    c.lineWidth = 0.7;
    c.strokeStyle = '#ffd0ee';
    c.stroke();
    c.beginPath();
    c.moveTo(-17, -10);
    c.quadraticCurveTo(-14, -24, -3, -24);
    c.strokeStyle = '#ffdef0a6';
    c.lineWidth = 1;
    c.lineCap = 'round';
    c.stroke();
    c.beginPath();
    c.moveTo(-14, 19);
    c.quadraticCurveTo(-7, 12, -2, 19);
    c.quadraticCurveTo(6, 24, 13, 18);
    c.strokeStyle = '#ffc2f051';
    c.stroke();
    this.box(-14, -13, 28, 18, 8, '#3a153e');
    this.box(-13, -12, 26, 16, 7, null, '#ffb9e760');
    this.box(-10, -9, 6, 8, 2, frozen ? C.ice : '#ffb8ed');
    this.box(4, -9, 6, 8, 2, frozen ? C.ice : '#ffb8ed');
    this.box(-2, 0, 4, 2, 1, '#f591c5');
    this.box(-21, 7, 7, 2, 1, '#ffd4ed83');
    this.box(16, 9, 6, 2, 1, '#ffd4ed83');
    c.restore();
  }

  particles(dt) {
    const c = this.ctx;
    for (const fx of this.effects) {
      const fraction = fx.life / fx.duration;
      const rise = 1 - fraction;
      c.globalAlpha = fraction;
      if (fx.type === 'shot') {
        c.strokeStyle = '#80ffe9';
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(fx.from.x, fx.from.y);
        c.lineTo(fx.x, fx.y);
        c.stroke();
        c.lineWidth = 1;
        c.strokeStyle = '#f6fff9';
        c.stroke();
      } else if (fx.type === 'spark') {
        fx.x += fx.vx * dt;
        fx.y += fx.vy * dt;
        this.circle(fx.x, fx.y, 1 + fraction, fx.color);
      } else if (fx.type === 'coin') {
        this.text(`+${fx.value}`, fx.x, fx.y - 17 - rise * 21, C.gold, 13, 'center', 900);
      } else {
        c.strokeStyle = fx.type === 'freeze' ? C.ice : C.player;
        c.lineWidth = 2;
        c.beginPath();
        c.arc(fx.x, fx.y, 9 + rise * 31, 0, TAU);
        c.stroke();
        if (fx.type === 'build') this.text(`Lv ${fx.level}`, fx.x, fx.y - 16 - rise * 18, C.light, 10, 'center', 850);
      }
      fx.life -= dt;
    }
    c.globalAlpha = 1;
    this.effects = this.effects.filter(effect => effect.life > 0);
  }
}
