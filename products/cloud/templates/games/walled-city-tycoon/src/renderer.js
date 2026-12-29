import { LEVELS, PALETTE as p, SHOPS, VIEW } from './config.js';

const W = VIEW.width, H = VIEW.height;
const lot = (i) => ({ x: 59 + i % 2 * 137, y: 501 - Math.floor(i / 2) * 100, w: 135, h: 99 });
const ground = 617;
const wiggle = (n) => ((n * 97 + 53) % 137) / 137;

export class CourtyardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.backdropContext = this.backdrop.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.time = 0;
    this.shake = 0;
    this.particles = [];
    this.popups = [];
    this.motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.backdrop.width = this.canvas.width;
    this.backdrop.height = this.canvas.height;
    this.backdropStamp = '';
  }

  hit(x, y, floors) {
    const rect = this.canvas.getBoundingClientRect();
    x = (x - rect.left) * W / rect.width;
    y = (y - rect.top) * H / rect.height;
    for (let i = 0; i < floors * 2; i += 1) {
      const box = lot(i);
      if (x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h) return i;
    }
    return -1;
  }

  gradient(x, y, x2, y2, stops) {
    const gradient = this.ctx.createLinearGradient(x, y, x2, y2);
    stops.forEach(([at, color]) => gradient.addColorStop(at, color));
    return gradient;
  }

  rect(x, y, w, h, color, radius = 0) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    if (!radius) return ctx.fillRect(x, y, w, h);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  }

  shape(points, color) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    points.slice(1).forEach((point) => ctx.lineTo(...point));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  line(x, y, x2, y2, color, width = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  oval(x, y, rx, ry, color) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  text(value, x, y, color, size = 10, align = 'center', weight = 800) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(value, x, y);
  }

  scenery(chapter) {
    const ctx = this.ctx;
    this.rect(0, 0, W, H, this.gradient(0, 0, 90, H, [[0, '#1b292e'], [.45, chapter.theme], [1, '#162729']]));
    const bg = this.background;
    if (bg.naturalWidth) {
      const scale = Math.max(W / bg.naturalWidth, H / bg.naturalHeight);
      const w = bg.naturalWidth * scale, h = bg.naturalHeight * scale;
      ctx.globalAlpha = .24;
      ctx.drawImage(bg, (W - w) / 2, (H - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }

    for (let i = 0; i < 19; i += 1) {
      const x = i * 23 - 14, y = 265 + wiggle(i) * 116;
      this.rect(x + 3, y - 4, 7, 14, '#344947');
      this.rect(x, y, 17 + wiggle(i + 9) * 17, 274, i % 2 ? '#344947' : '#3c514e');
      for (let j = 0; j < 7; j += 1) {
        const color = wiggle(i * 7 + j) > .76 ? '#a58959' : '#283b3b';
        this.rect(x + 4, y + 13 + j * 23, 7, 10, color);
        this.rect(x + 15, y + 13 + j * 23, 5, 10, color);
      }
    }

    this.rect(0, 191, W, 595, this.gradient(0, 191, 0, 786, [[0, '#263d3d00'], [.52, '#1b282925'], [1, '#102324e6']]));
    this.shape([[30, 556], [360, 556], [389, 634], [339, 677], [42, 677], [4, 634]], '#253536');
    this.shape([[36, 552], [351, 552], [381, 630], [334, 663], [47, 663], [12, 631]], this.gradient(0, 556, 0, 668, [[0, '#53564b'], [1, '#716451']]));
    for (let y = 606; y < 657; y += 9) {
      const inset = Math.max(0, (y - 629) * 1.25);
      this.line(23 + inset, y, 372 - inset, y, '#aa94725b');
      for (let j = 0; j < 13; j += 1) {
        const x = 27 + j * 26 + (y % 2) * 7;
        if (x > 25 + inset && x < 364 - inset) this.line(x, y, x + (x - 194) / 45, y + 9, '#393d36ad');
      }
    }
    this.oval(198, 615, 161, 20, '#172525b5');
    this.oval(115, 635, 51, 10, '#d78c4932');
    this.oval(283, 644, 53, 9, '#91a77c29');
    this.rect(0, 0, W, H, this.gradient(0, 0, 0, H, [[0, '#101a20f2'], [.23, '#1322298c'], [.43, '#172b2a00'], [.75, '#15272700'], [1, '#0d191af5']]));
  }

  drawBackdrop(chapter) {
    const stamp = chapter.theme + this.background.naturalWidth;
    if (stamp !== this.backdropStamp) {
      const front = this.ctx;
      this.ctx = this.backdropContext;
      this.ctx.setTransform(this.backdrop.width / W, 0, 0, this.backdrop.height / H, 0, 0);
      this.scenery(chapter);
      this.ctx = front;
      this.backdropStamp = stamp;
    }
    this.ctx.drawImage(this.backdrop, 0, 0, W, H);
  }

  roof(y) {
    this.rect(69, y - 38, 248, 20, '#828c72', 2);
    this.rect(76, y - 45, 236, 10, '#b9ad8b', 2);
    this.rect(99, y - 59, 43, 16, '#405554', 3);
    this.rect(102, y - 60, 37, 5, '#789084', 2);
    for (let x = 110; x < 138; x += 7) this.line(x, y - 53, x, y - 45, '#1f3639');
    this.line(282, y - 66, 282, y - 38, '#a3ad9b', 2);
    this.line(270, y - 63, 293, y - 68, '#a3ad9b');
    this.line(275, y - 60, 275, y - 69, '#a3ad9b');
    this.line(289, y - 63, 289, y - 71, '#a3ad9b');
    this.shape([[63, y - 31], [321, y - 31], [346, y - 5], [39, y - 5]], this.gradient(0, y - 31, 0, y - 5, [[0, '#a5a486'], [.18, p.roofEdge], [.78, p.roof], [1, '#30484b']]));
    for (let i = 0; i < 27; i += 1) {
      this.line(65 + i * 9.7, y - 29, 43 + i * 11.5, y - 6, '#273d3d', 2);
      this.line(67 + i * 9.7, y - 29, 45 + i * 11.5, y - 6, '#96a38682');
    }
    this.rect(39, y - 7, 307, 7, '#b0a07d', 3);
    this.rect(43, y - 2, 298, 6, '#323e3a', 2);
    this.rect(165, y - 47, 58, 21, '#332f28', 3);
    this.rect(168, y - 44, 52, 15, '#a56241', 2);
    this.text('城 寨', 194, y - 36, p.cream, 11);
  }

  lantern(x, y, phase) {
    const sway = Math.sin(this.time * 2 + phase) * 1.8;
    this.line(x, y, x + sway, y + 7, '#ebc184');
    const glow = this.ctx.createRadialGradient(x + sway, y + 14, 2, x + sway, y + 14, 24);
    glow.addColorStop(0, '#ffb1536e');
    glow.addColorStop(1, '#ff953a00');
    this.oval(x + sway, y + 14, 24, 23, glow);
    this.oval(x + sway, y + 14, 7, 8, '#db5443');
    this.oval(x + sway - 1, y + 12, 4, 6, '#fa8554');
    this.line(x + sway, y + 8, x + sway, y + 19, '#ffd486', .8);
    this.rect(x + sway - 4, y + 6, 8, 2, '#723e37', 1);
    this.line(x + sway, y + 21, x + sway + .7, y + 27, '#e1af6c');
  }

  room(index, room, active, preview) {
    const { x, y, w, h } = lot(index);
    const shop = SHOPS[index];
    this.rect(x, y, w, h, this.gradient(x, y, x, y + h, [[0, '#e1c097'], [.48, '#a39377'], [1, '#786e5b']]));
    for (let j = 0; j < 24; j += 1) {
      this.rect(x + wiggle(j + index * 3) * 125, y + 7 + wiggle(j * 7 + index) * 88, 5 + wiggle(j * 2) * 8, 1, j % 2 ? '#665a4b42' : '#fbe4b444');
    }
    this.rect(x + 8, y + 36, w - 16, 55, '#302c27', 2);
    this.rect(x + 11, y + 40, w - 22, 47, this.gradient(0, y + 40, 0, y + 87, [[0, '#594631'], [.55, '#b57c47'], [1, '#49382e']]));
    this.rect(x + 12, y + 48, w - 24, 3, '#efbd75');
    this.rect(x + 14, y + 79, w - 28, 7, '#392b25');
    this.interior(shop.trade, x, y, shop.light);
    this.rect(x + 91, y + 43, 29, 42, '#6a634d', 1);
    this.rect(x + 94, y + 46, 23, 33, shop.light, 1);
    this.rect(x + 95, y + 47, 21, 13, '#ffe5a879');
    this.line(x + 105, y + 46, x + 105, y + 80, '#473c35', 2);
    this.line(x + 94, y + 63, x + 117, y + 63, '#473c35', 2);
    this.rect(x + 94, y + 81, 24, 4, '#3b3230');
    this.person(x + 65, y + 81, shop.color, index, .78);
    if (room.staff || preview) this.person(x + 79, y + 81, '#778b6b', index + 1, .65);
    this.rect(x + 17, y + 78, 67, 9, shop.color, 2);
    this.rect(x + 17, y + 77, 67, 3, shop.light, 1);
    this.rect(x + 20, y + 83, 60, 3, '#1c27296b');

    this.rect(x + 15, y + 12, w - 30, 19, '#282b27', 3);
    this.rect(x + 17, y + 13, w - 34, 16, shop.color, 2);
    this.rect(x + 20, y + 14, w - 40, 1, shop.light);
    this.text(shop.sign, x + w / 2, y + 21, p.cream, 12);
    if (index < 2) {
      this.shape([[x + 10, y + 31], [x + w - 10, y + 31], [x + w - 4, y + 43], [x + 4, y + 43]], shop.color);
      for (let stripe = 0; stripe < 7; stripe += 1) {
        const s = x + 11 + stripe * 16;
        this.shape([[s, y + 31], [s + 7, y + 31], [s + 7, y + 44], [s - 1, y + 44]], '#f1c596c7');
      }
      this.rect(x + 4, y + 43, w - 8, 3, '#40312b', 1);
    } else {
      this.rect(x + 6, y + 85, w - 12, 8, '#343f3b');
      for (let i = 0; i < 12; i += 1) this.line(x + 9 + i * 10.5, y + 77, x + 9 + i * 10.5, y + 92, '#354946', 2);
      this.rect(x + 4, y + 76, w - 8, 3, '#899683', 1);
    }
    this.rect(x - 1, y + 92, w + 2, 7, '#5c6258');
    this.rect(x - 1, y + 92, w + 2, 2, '#caba91');
    if (active) {
      const ctx = this.ctx;
      ctx.strokeStyle = p.brass;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 5, w - 2, h - 8, 5);
      ctx.stroke();
    }
    if (!preview && room.rent) {
      const label = `+${room.rent}`;
      this.rect(x + 82, y + 72, 43, 15, '#252e2a', 7);
      this.oval(x + 90, y + 79, 3.2, 3.2, p.brass);
      this.text(label, x + 107, y + 79, p.cream, 9);
    }
    if (room.rank > 1) {
      for (let i = 1; i < room.rank; i += 1) this.oval(x + 8 + i * 6, y + 8, 2, 2, p.brass);
    }
  }

  interior(trade, x, y, light) {
    if (trade === 'noodles' || trade === 'tea') {
      for (let i = 0; i < 3; i += 1) {
        const xx = x + 25 + i * 10;
        this.oval(xx, y + 75, 4, 3, light);
        this.oval(xx, y + 73, 4, 1, p.cream);
        const rise = (this.time * 12 + i * 6) % 22;
        this.oval(xx + Math.sin(rise * .22) * 2, y + 70 - rise * .6, 1.5 + rise / 9, 2.7, `rgba(255,235,188,${.23 * (1 - rise / 22)})`);
      }
      return;
    }
    if (trade === 'dojo' || trade === 'lion') {
      this.oval(x + 38, y + 62, 13, 9, light);
      this.oval(x + 38, y + 62, 10, 7, '#883e39');
      this.line(x + 33, y + 70, x + 30, y + 79, p.ink, 2);
      this.line(x + 43, y + 70, x + 46, y + 79, p.ink, 2);
      this.text(trade === 'lion' ? '獅' : '武', x + 38, y + 62, p.cream, 8);
      return;
    }
    for (let i = 0; i < 4; i += 1) this.rect(x + 22 + i * 10, y + 57 + i % 2 * 5, 7, 16, i % 2 ? light : '#d0a269', 1);
  }

  person(x, y, coat, index, scale = 1, walk = 0) {
    const stride = Math.sin(this.time * 12 + index) * walk;
    const bob = Math.abs(stride) * .34;
    this.oval(x, y, 8 * scale, 2.7 * scale, '#22262180');
    this.line(x - 2 * scale, y - 8 * scale, x + (-3 + stride) * scale, y - 1, '#262d31', 3 * scale);
    this.line(x + 2 * scale, y - 8 * scale, x + (3 - stride) * scale, y - 1, '#2c3434', 3 * scale);
    this.rect(x - 5 * scale, y - (17 + bob) * scale, 10 * scale, 10 * scale, coat, 3);
    this.line(x - 4 * scale, y - (10 + bob) * scale, x + 4 * scale, y - (10 + bob) * scale, '#f2cd91', scale);
    this.oval(x, y - (21 + bob) * scale, 4.7 * scale, 5.5 * scale, '#eabb8b');
    this.oval(x - .8 * scale, y - (24 + bob) * scale, 4.9 * scale, 2.8 * scale, index % 2 ? '#4b3c37' : '#292e30');
    this.oval(x + 1.7 * scale, y - (21 + bob) * scale, .8 * scale, .85 * scale, p.ink);
  }

  building(game, preview) {
    const floors = preview ? Math.max(2, game.chapter.open) : game.floors;
    const top = lot((floors - 1) * 2).y;
    this.rect(60, ground - 20, 269, 15, '#393f38', 2);
    this.shape([[328, top + 2], [351, top + 19], [351, ground - 22], [328, ground - 7]], this.gradient(327, top, 351, top, [[0, '#777762'], [1, '#3e5049']]));
    this.rect(50, top, 13, ground - top - 10, '#676e61');
    this.rect(51, top + 5, 2, ground - top - 21, '#af9b76');
    for (let i = floors * 2 - 1; i >= 0; i -= 1) this.room(i, game.rooms[i], !preview && game.selected === i, preview);
    this.rect(190, top + 12, 10, ground - top - 28, '#575344');
    this.rect(192, top + 13, 2, ground - top - 31, '#a99c79');
    this.rect(325, top + 2, 5, ground - top - 13, '#5b5042');
    this.roof(top + 3);

    if (floors < game.chapter.floors && !preview) {
      const ctx = this.ctx;
      ctx.setLineDash([5, 5]);
      for (const x of [65, 325]) this.line(x, top - 35, x, top - 91, '#d8b480a6');
      this.line(65, top - 91, 325, top - 91, '#d8b480a6');
      ctx.setLineDash([]);
      this.rect(137, top - 103, 116, 23, '#263a39', 6);
      this.text(`FLOOR ${floors + 1} PLANNED`, 195, top - 91, p.cream, 9);
    }

    for (let i = 0; i < floors; i += 1) {
      const y = lot(i * 2).y + 32;
      this.lantern(66, y, i);
      this.lantern(321, y, i + 2);
    }
    this.rect(31, top + 19, 22, 74, '#292d28', 3);
    this.rect(34, top + 20, 17, 70, '#a84939', 3);
    this.rect(35, top + 22, 1, 65, p.neon);
    ['大', '吉', '城', '寨'].forEach((char, i) => this.text(char, 43, top + 31 + i * 15, p.cream, 11));

    for (let i = 0; i < 3; i += 1) {
      const y = ground - 11 + i * 3;
      this.rect(52 - i * 2, y, 280 + i * 4, 3, i % 2 ? '#8a7d65' : '#b2a07d', 1);
    }
    for (const x of [47, 339]) {
      this.shape([[x - 8, 597], [x + 8, 597], [x + 5, 612], [x - 5, 612]], '#9f6449');
      for (let i = 0; i < 5; i += 1) this.oval(x - 8 + i * 4, 591 + Math.abs(i - 2) * 2, 4, 8, i % 2 ? '#789266' : '#587557');
    }

    const coats = ['#c86e51', '#72a891', '#bfa05b', '#8a8caf', '#ec9a63'];
    coats.forEach((coat, i) => {
      const x = 49 + ((i * 67 + this.time * (10 + i * 2)) % 288);
      this.person(x, 629 + (i % 3) * 7, coat, i, .84 + (i % 3) * .12, this.motion ? 2 : 0);
    });
  }

  effects(events, dt) {
    for (const event of events) {
      const { x, y, w } = lot(event.room);
      const collect = event.kind === 'collect';
      const color = collect ? p.brass : p.mint;
      const amount = event.combo > 1 ? `+$${event.amount}  ·  ${event.combo}× COMBO` : `+$${event.amount}`;
      const messages = { expand: `FLOOR ${event.floors} OPEN`, hire: 'STAFF HIRED', upgrade: 'UPGRADED' };
      this.popups.push({ x: x + w / 2, y: y + 45, life: .88, color, label: collect ? amount : messages[event.kind] });
      if (!collect && this.motion) this.shake = event.kind === 'expand' ? .31 : .14;
      for (let i = 0, n = this.motion ? (collect ? 12 : 21) : 0; i < n; i += 1) {
        const angle = i * 2.399;
        const speed = 36 + wiggle(i) * 88;
        this.particles.push({ x: x + w / 2, y: y + 52, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 48, life: .45 + wiggle(i + 6) * .3, color });
      }
    }
    this.shake = Math.max(0, this.shake - dt);
    const ctx = this.ctx;
    this.particles = this.particles.filter((point) => point.life > 0);
    for (const point of this.particles) {
      point.life -= dt;
      point.x += point.vx * dt;
      point.y += point.vy * dt;
      point.vy += 160 * dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, point.life) * 3);
      this.rect(point.x, point.y, 3, 3, point.color, 1);
      this.rect(point.x, point.y, 2, 1, p.cream);
    }
    this.popups = this.popups.filter((popup) => popup.life > 0);
    for (const popup of this.popups) {
      popup.life -= dt;
      if (this.motion) popup.y -= 39 * dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, popup.life) * 4);
      const width = popup.label.length * 6.3 + 12;
      this.rect(popup.x - width / 2, popup.y - 9, width, 18, '#1e2927', 7);
      this.text(popup.label, popup.x, popup.y, popup.color, 10);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt, events) {
    const ctx = this.ctx;
    if (this.motion) this.time += dt;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    this.drawBackdrop(LEVELS[game.level]);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.time * 97) * this.shake * 11, Math.cos(this.time * 78) * this.shake * 7);
    this.building(game, game.phase === 'ready');
    ctx.restore();
    if (game.chapter.rain) {
      for (let i = 0; i < 33; i += 1) {
        const x = (i * 73 + this.time * (40 + i % 9)) % (W + 12);
        const y = 177 + (i * 37 + this.time * (142 + i % 21)) % 488;
        this.line(x, y, x - 3, y + 10, '#c0deea48');
      }
    }
    this.effects(events, dt);
  }
}
