import { CANNON, COLORS, FIELD, clamp } from './config.js';
import { flight } from './game.js';

const TAU = Math.PI * 2;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.labels = [];
    this.rings = [];
    this.shake = 0;
    this.kick = 0;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(bounds.width * ratio));
    this.canvas.height = Math.max(1, Math.round(bounds.height * ratio));
  }

  gradient(y, h, ...colors) {
    const gradient = this.ctx.createLinearGradient(0, y, 0, y + h);
    colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
    return gradient;
  }

  box(x, y, w, h, r, fill, stroke) {
    const c = this.ctx;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = 1.4;
      c.stroke();
    }
  }

  ellipse(x, y, rx, ry, fill) {
    const c = this.ctx;
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, TAU);
    c.fillStyle = fill;
    c.fill();
  }

  line(points, color, width = 2) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(...points[0]);
    for (const point of points.slice(1)) c.lineTo(...point);
    c.strokeStyle = color;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.lineWidth = width;
    c.stroke();
  }

  text(string, x, y, size, fill, outline) {
    const c = this.ctx;
    c.font = '900 ' + size + 'px system-ui';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    if (outline) {
      c.lineJoin = 'round';
      c.lineWidth = 4;
      c.strokeStyle = outline;
      c.strokeText(string, x, y);
    }
    c.fillStyle = fill;
    c.fillText(string, x, y);
  }

  scenery(time) {
    const c = this.ctx;
    const { width: w, height: h } = FIELD;
    c.fillStyle = this.gradient(0, h, '#1e8196', '#8be7d6', '#ffe0a1');
    c.fillRect(0, 0, w, h);
    if (this.background.naturalWidth) {
      const scale = Math.max(w / this.background.naturalWidth, h / this.background.naturalHeight);
      const iw = this.background.naturalWidth * scale;
      const ih = this.background.naturalHeight * scale;
      c.drawImage(this.background, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    c.fillStyle = this.gradient(0, h, '#072c35ad', '#0b5b671a', '#1fb2a046', '#132e3d58');
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 22; i++) {
      const y = 164 + (i * 37 % 525);
      const x = (i * 83 + time * (i % 2 ? 7 : -5) + 4000) % 410;
      c.globalAlpha = 0.24 + Math.sin(time * 2 + i) * 0.12;
      this.line([[x - 12, y], [x - 6, y - 1], [x + 8, y - 1]], '#e1fff4', 1.6);
    }
    c.globalAlpha = 1;
    c.fillStyle = this.gradient(525, 186, '#f8cc8500', '#ffdc9566', '#bc6d3e39');
    c.fillRect(0, 525, w, 186);
  }

  fort(target, time) {
    const c = this.ctx;
    const { hp, maxHp, flash } = target;
    this.ellipse(6, 23, 35, 12, '#1e5a5b47');
    this.box(-34, -20, 68, 45, 13, this.gradient(-20, 45, '#ffefb6', '#c9814d', '#8f4944'), '#774957');
    this.box(-31, -22, 62, 42, 11, this.gradient(-22, 42, '#fff0c0', '#ffd58c', '#ed9d62'));
    this.box(-20, -53, 40, 67, 8, this.gradient(-53, 67, flash ? '#fff7d5' : '#ffe6a2', '#d98955', '#a75a50'), '#945452');
    this.box(-25, -54, 50, 16, 5, this.gradient(-54, 16, '#ffb184', '#de5655', '#a83750'), '#944057');
    for (const x of [-25, -7, 11]) this.box(x, -65, 14, 19, 3, this.gradient(-65, 19, '#ffd4a4', '#ec6e65', '#be4156'), '#9b4259');
    this.line([[-16, -30], [-4, -30]], '#fff1bd', 2.5);
    this.line([[8, -8], [16, -8]], '#a95148', 2);
    this.box(-15, -20, 9, 8, [5, 5, 3, 3], '#7c4551');
    this.box(6, -20, 9, 8, [5, 5, 3, 3], '#7c4551');
    this.box(-9, -2, 18, 17, [9, 9, 3, 3], '#984f4d');
    this.box(-6, 1, 12, 14, [7, 7, 2, 2], '#5c3946');
    this.line([[13, -62], [13, -84]], '#764858', 2.5);
    c.beginPath();
    c.moveTo(14, -84);
    c.quadraticCurveTo(26, -89 + Math.sin(time * 7) * 3, 40, -79);
    c.quadraticCurveTo(26, -73 + Math.sin(time * 7) * 3, 14, -76);
    c.fillStyle = '#ff6a61';
    c.fill();
    this.box(-19, 30, 38, 5, 2.5, '#17484d94');
    this.box(-18, 31, 36 * hp / maxHp, 3, 1.5, hp === 1 ? COLORS.gold : COLORS.lime);
    if (hp < maxHp) this.line([[-19, -34], [-11, -28], [-15, -24], [-11, -19]], '#9b584b', 1.4);
  }

  crate() {
    this.ellipse(4, 10, 24, 8, '#164d524d');
    this.box(-18, -15, 36, 28, 5, this.gradient(-15, 28, '#ffd988', '#e69b43', '#9a562e'), '#814d36');
    this.box(-14, -12, 28, 20, 3, '#d08940');
    this.line([[-12, 6], [12, -10]], '#ffd58b', 5);
    this.line([[-12, -10], [12, 6]], '#be6e33', 4);
    for (const x of [-13, 13]) this.ellipse(x, 9, 1.4, 1.4, '#694939');
  }

  barrel(time) {
    this.ellipse(5, 11, 18, 7, '#194a534c');
    this.box(-13, -15, 26, 29, 6, this.gradient(-15, 29, '#ffbc83', '#ef6358', '#a82e46'), '#873952');
    this.ellipse(0, -14, 12, 4.5, '#ffaf82');
    for (const y of [-10, 6]) this.box(-14, y, 28, 3.5, 1.5, '#733f54');
    this.line([[1, -15], [5, -22], [10, -22]], '#4f4b52', 2);
    this.ellipse(11, -23, 3 + Math.sin(time * 13) * 1.1, 2.3, '#fff496');
    this.text('!', 0, 0, 10, '#fff3cc');
  }

  target(target, time) {
    const c = this.ctx;
    c.save();
    c.translate(target.x + Math.sin(target.flash * 25) * target.flash * 3, target.y);
    if (!target.hp) {
      const t = clamp(target.fall * 3, 0, 1);
      this.ellipse(0, 13, target.kind === 'fort' ? 29 : 17, 8, '#433d382e');
      for (let i = 0; i < 5; i++) this.box(-17 + i * 7, 10 + Math.sin(i * 7) * 6, 8, 5, 2, i % 2 ? '#c48a64' : '#f6ca85');
      if (t >= 1) { c.restore(); return; }
      c.globalAlpha = (1 - t) * 0.75;
      c.rotate(t * 0.35);
      c.translate(0, t * 18);
      c.scale(1 + t * 0.1, 1 - t * 0.5);
    }
    if (target.kind === 'fort') this.fort(target, time);
    if (target.kind === 'crate') this.crate();
    if (target.kind === 'barrel') this.barrel(time);
    c.restore();
  }

  gate(gate, time) {
    const c = this.ctx;
    c.save();
    c.translate(gate.x, gate.y);
    const color = gate.factor === 3 ? COLORS.lime : COLORS.aqua;
    this.ellipse(0, 8, 47, 8, '#15575f41');
    this.box(-40, -24, 80, 29, 8, this.gradient(-24, 29, '#265453', '#198786bc', '#a7ffd18f'));
    for (let i = 0; i < 8; i++) {
      const y = -18 + (time * 22 + i * 3.3) % 24;
      this.line([[-32, y], [32, y]], '#c9ffed24', 1);
    }
    c.shadowColor = color;
    c.shadowBlur = 6 + gate.flash * 19;
    this.line([[-42, -23], [42, -23]], color, 3);
    this.line([[-36, 2], [36, 2]], color, 2);
    c.shadowBlur = 0;
    for (const x of [-45, 35]) {
      this.box(x, -30, 10, 40, 3, this.gradient(-30, 40, '#e9fff2', '#48a8a0', '#154d5b'), '#286d73');
      this.ellipse(x + 5, -27, 3, 3, color);
    }
    this.text('×' + gate.factor, 0, -10, 17, color, '#174b53');
    c.restore();
  }

  cannon(angle, time) {
    const c = this.ctx;
    c.save();
    c.translate(CANNON.x, CANNON.y);
    this.ellipse(7, 15, 59, 19, '#563f4b42');
    this.ellipse(0, 12, 52, 16, '#a58761');
    this.ellipse(0, 7, 51, 15, '#fff0b4');
    this.ellipse(0, 6, 43, 11, '#d69557');
    for (const x of [-36, 36]) this.box(x - 8, 1, 16, 24, 5, this.gradient(1, 24, '#608f92', '#193b47'), '#183a49');
    this.box(-36, -14, 72, 31, 13, this.gradient(-14, 31, '#a1f3df', '#279b9b', '#1c5269'), '#214b59');
    this.ellipse(0, -1, 25, 17, '#376770');
    c.rotate(angle);
    c.translate(0, this.kick * 15);
    this.box(-18, -51, 36, 68, [13, 13, 17, 17], this.gradient(-51, 68, '#a1ffe6', '#3ebcb9', '#194a63'), '#185368');
    this.box(-13, -42, 5, 37, 2.5, '#e1fff389');
    this.box(-21, -49, 42, 11, 4, this.gradient(-49, 11, '#fff4b8', '#f8b85f', '#a95c47'), '#9b634e');
    this.box(-16, -14, 32, 7, 3, this.gradient(-14, 7, '#ffeda1', '#ce804b'));
    this.ellipse(0, -49, 21, 9, '#f9d992');
    this.ellipse(0, -50, 15, 5.5, '#144252');
    this.ellipse(-1, -49, 9, 2, '#2b6a73');
    this.ellipse(0, 5, 3, 3, Math.sin(time * 4) > 0 ? COLORS.lime : COLORS.aqua);
    c.restore();
  }

  trooper(x, y, rotation, t, powered) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.rotate(rotation);
    const swing = Math.sin(t * 22) * 5;
    const uniform = powered ? '#a0c94e' : '#2d9995';
    this.line([[-3, 4], [-6 + swing, 10], [-4 + swing, 13]], '#184d5b', 4.7);
    this.line([[3, 4], [6 - swing, 9], [7 - swing, 12]], '#184d5b', 4.7);
    this.line([[-4, -4], [-9, -2 + swing], [-10, -6 + swing]], '#ffce9c', 3.4);
    this.line([[4, -4], [9, -2 - swing], [10, -7 - swing]], '#ffce9c', 3.4);
    this.box(-5, -6, 10, 13, 3, this.gradient(-6, 13, '#e0ffb6', uniform, '#166472'), '#215866');
    this.ellipse(0, -10, 5.1, 5.4, '#ffc998');
    this.ellipse(-0.5, -13, 6.4, 3.7, uniform);
    this.line([[-6, -11], [5, -11]], '#dcffcf', 1.5);
    this.ellipse(1, -9, 1.1, 1.1, COLORS.ink);
    c.restore();
  }

  guide(game, aiming, time) {
    const c = this.ctx;
    const endTime = 0.52 + game.power * 0.44;
    for (let i = 1; i <= 19; i++) {
      const { x, y } = flight(game.angle, game.power, endTime * i / 19);
      if (x < 12 || x > 388) break;
      c.globalAlpha = (aiming ? 0.92 : 0.48) - i * 0.015;
      this.ellipse(x, y, i % 4 ? 2.3 : 3.8, i % 4 ? 2.3 : 3.8, i % 4 ? '#f5ffdd' : COLORS.lime);
    }
    c.globalAlpha = 1;
    if (!aiming) return;
    const end = flight(game.angle, game.power, endTime);
    c.beginPath();
    c.arc(end.x, end.y, 9 + Math.sin(time * 8) * 2, 0, TAU);
    c.strokeStyle = COLORS.lime;
    c.lineWidth = 2;
    c.stroke();
  }

  react(event) {
    const { type, x, y } = event;
    const bursts = {
      fire: [17, '#ffe9a0', 145], hit: [8, '#fff3bf', 91],
      break: [20, '#f4b768', 150], blast: [29, '#ff8959', 185],
      gate: [12, event.factor === 3 ? COLORS.lime : COLORS.aqua, 104],
      land: [7, '#efffdf', 50], win: [35, COLORS.lime, 165]
    };
    if (type === 'fire') this.kick = 1;
    if (type === 'blast' || type === 'break' || type === 'fire') {
      this.shake = this.reduced ? 0 : type === 'blast' ? 7 : 3;
      this.rings.push({ x, y, age: 0, color: type === 'blast' ? COLORS.coral : COLORS.gold, large: type === 'blast' });
    }
    if (type === 'tumble') {
      this.particles.push({ x, y, vx: Math.sin(event.angle) * 125 + 50, vy: -100, age: 0, life: 0.46, size: 1, trooper: true, color: event.multiplier });
    }
    if (bursts[type]) {
      const [count, color, speed] = bursts[type];
      for (let i = 0; i < (this.reduced ? Math.ceil(count / 3) : count); i++) {
        const angle = Math.random() * TAU;
        const force = speed * (0.26 + Math.random() * 0.74);
        this.particles.push({
          x, y, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force,
          age: 0, life: 0.22 + Math.random() * 0.42, size: 1.7 + Math.random() * 4.3,
          color: i % 3 ? color : '#fff5d9', chip: type === 'break' || type === 'blast'
        });
      }
    }
    if (this.particles.length > 250) this.particles.splice(0, this.particles.length - 250);
    if (event.points || type === 'gate') this.labels.push({
      x: clamp(x, 53, 347), y: y - 19, age: 0,
      text: type === 'gate' ? '×' + event.factor + ' BOOST' : '+' + event.points,
      combo: event.combo, color: type === 'gate' ? COLORS.lime : COLORS.gold
    });
  }

  effects(dt) {
    const c = this.ctx;
    this.rings = this.rings.filter(ring => {
      ring.age += dt;
      if (ring.age >= 0.34) return false;
      const t = ring.age / 0.34;
      c.globalAlpha = 0.6 * (1 - t);
      c.beginPath();
      c.arc(ring.x, ring.y, 8 + t * (ring.large ? 65 : 25), 0, TAU);
      c.lineWidth = 2 + (1 - t) * 4;
      c.strokeStyle = ring.color;
      c.stroke();
      return true;
    });
    this.particles = this.particles.filter(p => {
      p.age += dt;
      if (p.age >= p.life) return false;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 165 * dt;
      c.globalAlpha = 1 - p.age / p.life;
      if (p.trooper) this.trooper(p.x, p.y, p.age * 13, p.age, p.color > 1);
      else if (p.chip) {
        c.save();
        c.translate(p.x, p.y);
        c.rotate(p.age * 11 + p.size);
        this.box(-p.size / 2, -2, p.size, 4, 1, p.color);
        c.restore();
      } else this.ellipse(p.x, p.y, p.size, p.size * 0.8, p.color);
      return true;
    });
    this.labels = this.labels.filter(label => {
      label.age += dt;
      if (label.age >= 0.85) return false;
      c.globalAlpha = Math.min(1, (0.85 - label.age) * 5);
      const y = label.y - label.age * 39;
      this.text(label.text, label.x, y, 16, label.color, '#28515b');
      if (label.combo > 1) this.text(label.combo + ' HIT COMBO', label.x, y + 17, 9, COLORS.cream, '#28515b');
      return true;
    });
    c.globalAlpha = 1;
  }

  draw(game, time, dt, aiming) {
    const c = this.ctx;
    c.setTransform(this.canvas.width / FIELD.width, 0, 0, this.canvas.height / FIELD.height, 0, 0);
    this.scenery(time);
    this.shake = Math.max(0, this.shake - dt * 28);
    this.kick = Math.max(0, this.kick - dt * 6);
    c.save();
    c.translate(Math.sin(time * 107) * this.shake, Math.cos(time * 77) * this.shake * 0.6);
    const ready = game.phase === 'ready';
    for (const target of [...game.targets].sort((a, b) => a.y - b.y)) this.target(target, time);
    for (const gate of game.gates) this.gate(gate, time);
    if (game.phase === 'playing' && !game.cooldown && !game.finish) this.guide(game, aiming, time);
    if (ready && !this.reduced) {
      const t = time % 2.6;
      if (t < 0.65) {
        const { x, y } = flight(Math.sin(time * 2.4) * 0.12, 0.57, t);
        this.trooper(x, y - 71, t * 8, t, t > 0.21);
      }
    }
    for (const shot of game.shots) {
      const color = shot.multiplier > 1 ? COLORS.lime : COLORS.aqua;
      for (let i = 4; i > 0; i--) {
        c.globalAlpha = (5 - i) / 12;
        this.ellipse(shot.x - Math.sin(shot.angle) * i * 6, shot.y + i * 7, 2 + i * 0.7, 3.2, color);
      }
      c.globalAlpha = 1;
      this.ellipse(shot.x + 7, shot.y + 9, 10, 3.5, '#1242513d');
      this.trooper(shot.x, shot.y, shot.angle + Math.sin(shot.age * 14) * 0.7, shot.age, shot.multiplier > 1);
    }
    if (ready) c.translate(0, -71);
    this.cannon(ready && !this.reduced ? Math.sin(time * 1.6) * 0.15 : game.angle, time);
    if (ready) c.translate(0, 71);
    this.effects(dt);
    c.restore();
  }
}
