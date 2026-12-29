import { CATS, ENEMIES, FIELD, PALETTE } from './config.js';
import { clamp } from './game.js';

const { ink, cream, gold, coral, mint, blue } = PALETTE;
const confetti = [gold, '#fff5da', '#a3ffdb', '#f786ad', '#a691ff', '#70ceff'];
const tau = Math.PI * 2;

function oval(c, x, y, rx, ry, fill, stroke, width = 2) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, tau);
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
}

function shape(c, points, fill, stroke, width = 2) {
  c.beginPath();
  c.moveTo(...points[0]);
  for (const point of points.slice(1)) c.lineTo(...point);
  if (fill) { c.closePath(); c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
}

function box(c, x, y, width, height, radius, fill, stroke, strokeWidth = 2) {
  c.beginPath();
  c.roundRect(x, y, width, height, radius);
  c.fillStyle = fill;
  c.fill();
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = strokeWidth; c.stroke(); }
}

function paw(c, x, y, size, color) {
  for (const [dx, dy, radius] of [[-8, -2, 2.7], [-3.4, -6.3, 3], [3.4, -6.3, 3], [8, -2, 2.7], [0, 3, 6]]) {
    oval(c, x + dx * size, y + dy * size, radius * size, radius * size * .9, color);
  }
}

export function drawFighter(c, id, x, y, scale = 1, pose = {}) {
  const cat = CATS.find(item => item.id === id);
  const color = cat?.color ?? ENEMIES[id].color;
  const side = cat ? 0 : 1;
  const { walk = 0, swing = 0, flash = 0, kick = 0 } = pose;
  const big = ['tank', 'titan', 'brute', 'king'].includes(id);
  const bodyWidth = big ? 18 : 13;
  const bodyHeight = big ? 17 : 13;
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  if (!pose.portrait) oval(c, 0, 1, bodyWidth + 6, 4, '#45253d40');
  const bounce = Math.abs(walk) * 3 + Math.min(10, kick * .07);
  c.translate(0, -bounce);
  c.scale(side ? -1 : 1, 1);
  c.rotate(walk * .035 + swing * .18 - Math.min(.3, kick * .004));
  c.lineJoin = 'round';
  c.lineCap = 'round';

  if (cat) {
    c.beginPath();
    c.moveTo(-10, -9);
    c.quadraticCurveTo(-25, -7, -23, -18);
    c.quadraticCurveTo(-22, -23, -19, -20);
    c.lineWidth = 5;
    c.strokeStyle = ink;
    c.stroke();
    c.lineWidth = 2.8;
    c.strokeStyle = color;
    c.stroke();
  }
  oval(c, -8, -2 - Math.max(0, walk * 4), 6.4, 3.9, color, ink, 1.8);
  oval(c, 8, -2 + Math.min(0, walk * 4), 6.4, 3.9, color, ink, 1.8);
  oval(c, 0, -bodyHeight - 2, bodyWidth, bodyHeight, color, ink, 2.1);
  oval(c, 1, -bodyHeight + 3, bodyWidth * .71, bodyHeight * .67, side ? '#ffdbc9' : '#fff7e5');

  if (id === 'tank') {
    box(c, -19, -19, 13, 15, 5, '#5f77c6', ink);
    paw(c, -12.5, -12, .46, '#f3f7ff');
  }
  if (id === 'titan' || id === 'brute' || id === 'king') {
    oval(c, -15, -17, 8, 7, id === 'titan' ? gold : '#d0777b', ink, 2);
    oval(c, 17 + swing * 11, -18, 8, 8, id === 'titan' ? gold : '#d0777b', ink, 2);
  }
  const head = big ? -32 : -24;
  const w = big ? 18 : 15;
  if (cat || id === 'imp' || id === 'king') {
    shape(c, [[-w, head + 3], [-w + 1, head - 15], [-6, head - 10], [8, head - 10], [w - 2, head - 16], [w, head + 3]], id === 'ninja' ? '#424066' : color, ink, 2);
    if (id !== 'ninja') {
      shape(c, [[-w + 3, head - 10], [-w + 3, head - 3], [-8, head - 6]], '#e98b9a');
      shape(c, [[w - 4, head - 10], [w - 3, head - 3], [8, head - 6]], '#e98b9a');
    }
  } else {
    oval(c, -12, head + 2, 7, 12, '#ac6774', ink, 2);
    oval(c, 13, head + 1, 7, 11, '#ac6774', ink, 2);
  }

  oval(c, 0, head + 1, w, 12, flash > 0 ? '#fffdf2' : id === 'ninja' ? '#424066' : color, ink, 2.1);
  if (cat && id !== 'ninja') {
    oval(c, -4, head - 5, w * .54, 2.7, '#ffffff65');
    oval(c, -8, head + 4, 3, 1.7, '#f58a9b');
    oval(c, 11, head + 4, 2.8, 1.6, '#f58a9b');
    shape(c, [[-14, head + 3], [-9, head + 4]], null, ink, 1);
    shape(c, [[10, head + 3], [15, head + 2]], null, ink, 1);
  }
  if (id === 'ninja') {
    box(c, -11, head - 4, 24, 9, 4, '#ffe0bb');
    shape(c, [[-12, head - 7], [-26 - swing * 5, head - 10], [-20, head - 3], [-27, head + 1], [-12, head - 2]], '#ef6379', ink, 1.2);
  }
  if (!cat) oval(c, 4, head + 6, 9, 5, '#ffdfbf', ink, 1.2);
  oval(c, -4, head - 1, 1.6, 2.2, ink);
  oval(c, 7, head - 1, 1.6, 2.2, ink);
  if (id !== 'ninja') {
    oval(c, 2, head + 4, 2.1, 1.25, ink);
    c.beginPath();
    c.moveTo(-2, head + 6);
    c.quadraticCurveTo(0, head + 9, 2, head + 6);
    c.quadraticCurveTo(4, head + 9, 7, head + 6);
    c.strokeStyle = ink;
    c.lineWidth = 1.15;
    c.stroke();
  }
  if (id === 'archer') {
    shape(c, [[-15, head - 5], [-9, head - 14], [5, head - 15], [12, head - 8], [16, head - 6]], '#5ea36f', ink, 1.5);
    shape(c, [[-4, head - 12], [-8, head - 22], [-2, head - 18], [0, head - 13]], mint, ink, 1.2);
    c.beginPath();
    c.moveTo(14, -23);
    c.quadraticCurveTo(30, -14, 14, -5);
    c.closePath();
    c.lineWidth = 1.7;
    c.strokeStyle = '#895745';
    c.stroke();
  }
  if (id === 'titan' || id === 'king') {
    shape(c, [[-13, head - 9], [-15, head - 19], [-7, head - 15], [0, head - 23], [7, head - 15], [15, head - 19], [12, head - 9]], gold, ink, 1.5);
    oval(c, 0, head - 14, 2.7, 2.7, id === 'king' ? coral : blue);
  }
  c.restore();
}

function fortress(c, x, y, size, side, base, time) {
  const trim = side ? '#733b53' : '#44436d';
  const stone = side ? '#e9967f' : '#f4c98b';
  const light = side ? '#ffd0ab' : '#fff0bc';
  const accent = side ? '#f37472' : '#7668df';
  const shaded = side ? '#b96168' : '#dea473';
  c.save();
  c.translate(x, y);
  c.scale(size * (side ? -1 : 1), size);
  c.lineJoin = 'round';
  c.lineCap = 'round';
  oval(c, 0, 3, 39, 7, '#45253d48');
  if (base.hp <= 0) {
    shape(c, [[-33, 0], [-24, -14], [-13, -8], [-6, -18], [3, -11], [13, -16], [22, -7], [32, 0]], stone, trim, 2.8);
    box(c, -31, -1, 62, 8, 3, shaded, trim, 2);
    c.restore();
    return;
  }
  shape(c, [[-33, 3], [-30, -27], [-20, -34], [20, -34], [30, -27], [33, 3]], shaded, trim, 2.8);
  box(c, -21, -64, 42, 66, 5, stone, trim, 2.8);
  box(c, -17, -59, 34, 5, 2, light);
  box(c, -35, -37, 19, 38, 4, stone, trim, 2.6);
  box(c, 17, -37, 19, 38, 4, stone, trim, 2.6);
  for (const bx of [-31, -7, 22]) {
    box(c, bx, -22, 9, 3, 1.5, light);
    box(c, bx + 2, -10, 9, 3, 1.5, shaded);
  }
  box(c, -11, -29, 22, 33, [11, 11, 3, 3], trim);
  box(c, -7, -24, 14, 28, [7, 7, 2, 2], side ? '#71374b' : '#66588e');
  shape(c, [[0, -24], [0, 2]], null, '#ffffff45', 1);
  box(c, -38, 0, 76, 8, 3, light, trim, 2.5);
  shape(c, [[-32, -65], [-22, -83], [-19, -94], [-8, -86], [9, -86], [19, -95], [22, -83], [32, -65]], accent, trim, 2.8);
  shape(c, [[-26, -68], [-20, -78], [-16, -84], [-8, -81], [8, -81], [17, -85], [24, -71]], null, '#ffffff60', 2.4);
  box(c, -32, -66, 64, 10, 3, light, trim, 2.5);
  oval(c, 0, -47, 9, 7.5, accent, trim, 1.8);
  if (side) shape(c, [[-4, -48], [0, -52], [4, -48], [0, -43]], light);
  else paw(c, 0, -47, .43, light);

  shape(c, [[2, -89], [2, -115]], null, trim, 2.4);
  oval(c, 2, -115, 2.6, 2.6, gold, trim, 1);
  const flap = Math.sin(time * 4) * 2;
  shape(c, [[3, -112], [14, -110 + flap], [27, -112 + flap], [22, -105 + flap], [28, -99 + flap], [14, -98 + flap], [3, -101]], accent, trim, 1.6);
  if (!side) {
    c.save();
    c.translate(29, -31);
    c.rotate(-.13);
    box(c, -11, -5, 14, 10, 4, '#9b82df', trim, 1.8);
    box(c, 0, -7, 12, 14, 3, '#c7b6ff', trim, 1.8);
    c.restore();
  }
  if (base.flash > 0) {
    c.globalAlpha = base.flash * 2;
    oval(c, 0, -34, 36, 41, '#fff6d5');
  }
  c.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.c = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.shots = [];
    this.beam = 0;
    this.shake = 0;
    this.time = 0;
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.w = width;
    this.h = height;
    this.ratio = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(width * this.ratio));
    this.canvas.height = Math.max(1, Math.round(height * this.ratio));
    this.small = width < 600;
    this.floor = height * (this.small ? .83 : .80);
    this.scale = clamp(width / 700, .66, 1.2);
    this.towerScale = this.small ? clamp(width / 460, .68, .94) : clamp(height / 425, .82, 1.36);
    this.edge = this.small ? 39 : 68;
  }

  x(world) {
    return this.edge + (world - FIELD.left) * (this.w - 2 * this.edge) / (FIELD.right - FIELD.left);
  }

  clear() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shots.length = 0;
    this.beam = 0;
    this.shake = 0;
  }

  burst(x, y, count, colors, spread, life, celebration = false) {
    for (let index = 0; index < count; index++) {
      const angle = -Math.PI * (.12 + Math.random() * .76);
      const speed = spread * (.3 + Math.random() * .7);
      const duration = life * (.65 + Math.random() * .55);
      this.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life: duration, duration, size: (celebration ? 3 : 1.8) + Math.random() * 3.8,
        color: colors[index % colors.length], angle, turn: (Math.random() - .5) * 8, celebration,
      });
    }
  }

  receive(events) {
    for (const event of events) {
      const x = this.x(event.x);
      const y = this.floor + (event.lane ?? 0) * this.scale;
      if (event.type === 'start') this.clear();
      if (event.type === 'spawn') this.burst(x, y, 9, [cream, event.side ? coral : mint], 48, .48);
      if (event.type === 'hit') {
        const lift = event.base ? 43 * this.towerScale : 23 * this.scale;
        this.burst(x, y - lift, event.base ? 6 : 4, [cream, gold, coral], 75, .36);
        if (event.base || event.damage >= 26) this.popups.push({ x, y: y - lift - 9, label: String(event.damage), color: event.side ? '#fff3a9' : '#ffd4dd', life: .67 });
        if (event.base) this.shake = Math.max(this.shake, 1.5);
      }
      if (event.type === 'shot') this.shots.push({ x, to: this.x(event.to), y: y - 24 * this.scale, life: .19, side: event.side });
      if (event.type === 'upgrade') {
        this.burst(x, y - 20, 18, [mint, cream, gold], 110, .85);
        this.popups.push({ x, y: y - 58, label: 'WALLET UP!', color: mint, life: 1.05 });
      }
      if (event.type === 'poof') this.burst(x, y - 12, 11, [cream, event.side ? '#f4a5aa' : '#d5bdff'], 68, .53);
      if (event.type === 'beam') {
        this.beam = .56;
        this.shake = 7;
        this.burst(this.edge + 31 * this.towerScale, this.floor - 31 * this.towerScale, 24, [mint, cream, '#87e8ff'], 150, .7);
      }
      if (event.type === 'collapse') {
        this.shake = 10;
        this.burst(x, y - 46, event.side ? 90 : 44, event.side ? confetti : [cream, coral, '#b98386'], 290, 2.6, Boolean(event.side));
      }
    }
  }

  scenery(c) {
    const { w, h, floor } = this;
    const sky = c.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#37b8eb');
    sky.addColorStop(.45, '#c8f4d3');
    sky.addColorStop(.68, '#9ddc52');
    sky.addColorStop(1, '#559837');
    c.fillStyle = sky;
    c.fillRect(0, 0, w, h);
    if (this.background.complete && this.background.naturalWidth) {
      const { naturalWidth, naturalHeight } = this.background;
      const scale = Math.max(w / naturalWidth, (floor + 8) / (naturalHeight * .79), (h - floor + 8) / (naturalHeight * .21));
      const width = naturalWidth * scale;
      const height = naturalHeight * scale;
      c.drawImage(this.background, (w - width) / 2, floor - height * .79, width, height);
    } else {
      oval(c, w * .12, floor - 37, w * .68, h * .19, '#a9de5d');
      oval(c, w * .92, floor - 30, w * .63, h * .17, '#79bb48');
      const lane = c.createLinearGradient(0, floor - 26, 0, floor + 38);
      lane.addColorStop(0, '#f9de8f');
      lane.addColorStop(1, '#ebaa66');
      c.fillStyle = lane;
      c.fillRect(0, floor - 26, w, 64);
    }
    const shade = c.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, '#2b37684a');
    shade.addColorStop(.22, '#3a5b8600');
    shade.addColorStop(.83, '#3a5b8600');
    shade.addColorStop(1, '#2c1e4260');
    c.fillStyle = shade;
    c.fillRect(0, 0, w, h);
  }

  atmosphere(c) {
    for (let i = 0; i < 21; i++) {
      const x = ((i * 137.5 + this.time * (6 + i % 3)) % (this.w + 20)) - 10;
      const y = this.floor - 8 - (i * 43 % 140) + Math.sin(this.time * 1.3 + i) * 11;
      c.globalAlpha = .28 + (Math.sin(this.time * 2 + i) + 1) * .19;
      oval(c, x, y, i % 4 === 0 ? 2 : 1.25, 1.15, i % 3 ? cream : gold);
    }
    c.globalAlpha = 1;
  }

  preview(c) {
    const span = this.w < 600 ? 54 : 108;
    const left = this.edge + 24 + (this.w < 600 ? 1 : 63);
    const right = this.w - left;
    const sway = Math.sin(this.time * 2.7);
    drawFighter(c, 'tank', left, this.floor + 7, this.scale * 1.06, { walk: sway * .65 });
    drawFighter(c, 'basic', left + span * .55, this.floor + 16, this.scale * .96, { walk: -sway });
    drawFighter(c, 'king', right, this.floor + 7, this.scale * .92, { walk: sway * .5 });
    drawFighter(c, 'mutt', right - span * .55, this.floor + 16, this.scale * .97, { walk: -sway });
  }

  battle(c, game) {
    const units = [...game.units].sort((a, b) => a.lane - b.lane || a.serial - b.serial);
    for (const unit of units) {
      const x = this.x(unit.x);
      const y = this.floor + unit.lane * this.scale + 6;
      drawFighter(c, unit.id, x, y, this.scale, {
        walk: unit.walking ? Math.sin(this.time * 11 + unit.serial * 1.7) : Math.sin(this.time * 4 + unit.serial) * .18,
        swing: Math.sin(unit.swing / .27 * Math.PI),
        flash: unit.flash,
        kick: unit.kick,
      });
      if (unit.hp < unit.maxHp || unit.id === 'king') {
        const width = 25 * this.scale;
        const top = y - (unit.stats.radius + 33) * this.scale;
        box(c, x - width / 2, top, width, 4, 2, '#392841d9');
        box(c, x - width / 2 + .7, top + .7, Math.max(.5, (width - 1.4) * unit.hp / unit.maxHp), 2.6, 1.3, unit.side ? coral : mint);
      }
    }
  }

  animateEffects(c, dt) {
    this.shake = Math.max(0, this.shake - dt * 18);
    this.beam = Math.max(0, this.beam - dt);
    if (this.beam > 0) {
      const beamY = this.floor - 29 * this.towerScale;
      const start = this.edge + 38 * this.towerScale;
      const end = this.w - this.edge - 4;
      const power = this.beam / .56;
      c.save();
      c.globalAlpha = Math.min(1, power * 1.8);
      c.shadowColor = '#b9fff0';
      c.shadowBlur = 21;
      c.lineCap = 'round';
      shape(c, [[start, beamY], [end, beamY + 7]], null, '#49e5dc', 26 * power + 3);
      shape(c, [[start, beamY], [end, beamY + 7]], null, '#fbffcf', 15 * power + 2);
      oval(c, start, beamY, 13 * power + 3, 15 * power + 3, '#fffde3');
      c.restore();
    }
    this.shots = this.shots.filter(shot => {
      shot.life -= dt;
      if (shot.life <= 0) return false;
      const progress = 1 - shot.life / .19;
      const x = shot.x + (shot.to - shot.x) * progress;
      const y = shot.y - Math.sin(progress * Math.PI) * 16;
      shape(c, [[x + (shot.side ? 11 : -11), y + 2], [x, y]], null, shot.side ? '#f7c3ff' : gold, 3);
      oval(c, x, y, 2.8, 2.8, cream);
      return true;
    });
    this.particles = this.particles.filter(bit => {
      bit.life -= dt;
      if (bit.life <= 0) return false;
      bit.x += bit.vx * dt;
      bit.y += bit.vy * dt;
      bit.vy += (bit.celebration ? 150 : 130) * dt;
      bit.angle += bit.turn * dt;
      c.globalAlpha = Math.min(1, bit.life / (bit.duration * .36));
      if (bit.celebration) {
        c.save();
        c.translate(bit.x, bit.y);
        c.rotate(bit.angle);
        c.fillStyle = bit.color;
        c.fillRect(-bit.size / 2, -bit.size / 2, bit.size, bit.size * .63);
        c.restore();
      } else oval(c, bit.x, bit.y, bit.size, bit.size * .75, bit.color);
      return true;
    });
    this.popups = this.popups.filter(popup => {
      popup.life -= dt;
      if (popup.life <= 0) return false;
      popup.y -= 30 * dt;
      c.globalAlpha = Math.min(1, popup.life * 4);
      c.font = '900 14px system-ui';
      c.textAlign = 'center';
      c.lineWidth = 3.5;
      c.strokeStyle = ink;
      c.strokeText(popup.label, popup.x, popup.y);
      c.fillStyle = popup.color;
      c.fillText(popup.label, popup.x, popup.y);
      return true;
    });
    c.globalAlpha = 1;
  }

  draw(game, dt) {
    this.time += dt;
    const c = this.c;
    c.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.scenery(c);
    c.save();
    const shake = this.shake;
    c.translate(Math.sin(this.time * 143) * shake, Math.cos(this.time * 167) * shake * .55);
    this.atmosphere(c);
    for (const [side, base] of game.bases.entries()) fortress(c, this.x(base.x), this.floor, this.towerScale, side, base, this.time);
    if (game.phase === 'title') this.preview(c);
    else this.battle(c, game);
    this.animateEffects(c, dt);
    c.restore();
  }
}
