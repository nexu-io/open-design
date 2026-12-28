import { WIDTH, HEIGHT, COLORS, FOES } from './config.js';

const TAU = Math.PI * 2;
const TORCHES = [[75, 116], [376, 116], [72, 685], [377, 685]];
const MOTES = Array.from({ length: 34 }, (_, i) => [(i * 137.51) % WIDTH, (i * 87.23) % HEIGHT, i % 5]);

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = WIDTH * 2;
    this.backdrop.height = HEIGHT * 2;
    this.image = new Image();
    this.image.onload = () => this.paintBackdrop();
    this.image.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.ripples = [];
    this.shake = 0;
    this.impact = 0;
    this.time = 0;
    this.dustClock = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.resize();
    this.paintBackdrop();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = Math.min(2.5, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(rect.width * ratio));
    this.canvas.height = Math.max(1, Math.round(rect.height * ratio));
  }

  paintBackdrop() {
    const c = this.backdrop.getContext('2d');
    c.setTransform(2, 0, 0, 2, 0, 0);
    if (this.image.naturalWidth) {
      const scale = Math.max(WIDTH / this.image.naturalWidth, HEIGHT / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      c.drawImage(this.image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    } else {
      const sand = c.createLinearGradient(0, 0, WIDTH, HEIGHT);
      sand.addColorStop(0, '#7a5938');
      sand.addColorStop(0.48, '#d4aa69');
      sand.addColorStop(1, '#8e633d');
      c.fillStyle = sand;
      c.fillRect(0, 0, WIDTH, HEIGHT);
      c.strokeStyle = '#70533866';
      c.lineWidth = 1.5;
      for (let row = 0; row < 17; row++) {
        for (let col = 0; col < 11; col++) {
          c.beginPath();
          c.roundRect(col * 48 - (row % 2) * 24, row * 49, 47, 48, 3);
          c.stroke();
        }
      }
    }
    const vignette = c.createRadialGradient(225, 390, 155, 225, 390, 465);
    vignette.addColorStop(0, '#251a1000');
    vignette.addColorStop(1, '#181b12a1');
    c.fillStyle = vignette;
    c.fillRect(0, 0, WIDTH, HEIGHT);
  }

  ellipse(x, y, rx, ry, fill, stroke, width = 1) {
    const c = this.ctx;
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, TAU);
    if (fill) {
      c.fillStyle = fill;
      c.fill();
    }
    if (stroke) {
      c.lineWidth = width;
      c.strokeStyle = stroke;
      c.stroke();
    }
  }

  polygon(points, fill, stroke, width = 1.4) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(...points[0]);
    for (const point of points.slice(1)) c.lineTo(...point);
    c.closePath();
    if (fill) {
      c.fillStyle = fill;
      c.fill();
    }
    if (stroke) {
      c.lineWidth = width;
      c.strokeStyle = stroke;
      c.stroke();
    }
  }

  glow(x, y, radius, color) {
    const c = this.ctx;
    const light = c.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, color);
    light.addColorStop(1, '#00000000');
    c.fillStyle = light;
    c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  clearEffects() {
    this.particles.length = this.popups.length = this.ripples.length = 0;
    this.shake = this.impact = 0;
  }

  burst(at, color, count, speed, angle) {
    for (let index = 0; index < count; index++) {
      const direction = angle === undefined ? Math.random() * TAU : angle + (Math.random() - 0.5) * 1.25;
      const velocity = speed * (0.25 + Math.random() * 0.75);
      const life = 0.18 + Math.random() * 0.32;
      this.particles.push({ x: at.x, y: at.y - 6, vx: Math.cos(direction) * velocity, vy: Math.sin(direction) * velocity,
        life, total: life, size: 1.2 + Math.random() * 3.2, color });
    }
  }

  ring(at, color, radius = 34) {
    this.ripples.push({ x: at.x, y: at.y, color, radius, age: 0 });
  }

  consume(events) {
    for (const event of events) {
      switch (event.type) {
        case 'room':
          this.clearEffects();
          this.ring(event, COLORS.jade, 47);
          this.burst(event, COLORS.jade, 20, 90);
          break;
        case 'shoot':
          this.burst(event, event.blaze ? '#ffc36d' : COLORS.jade, 5, 88, event.angle);
          break;
        case 'hit':
        case 'burn': {
          const burned = event.type === 'burn';
          const color = burned ? '#ffb564' : event.crit ? COLORS.gold : COLORS.ivory;
          this.popups.push({ x: event.x + (Math.random() - 0.5) * 17, y: event.y - 20, life: burned ? 0.45 : 0.69,
            text: event.crit ? `CRIT ${event.amount}` : String(event.amount), color, crit: event.crit });
          this.burst(event, color, burned ? 3 : event.crit ? 12 : 6, event.crit ? 125 : 74);
          if (event.crit) this.shake = Math.max(this.shake, 2.4);
          break;
        }
        case 'kill':
          this.ring(event, FOES[event.foe].color, event.foe === 'boss' ? 90 : 34);
          this.burst(event, FOES[event.foe].color, event.foe === 'boss' ? 42 : 18, 125);
          this.shake = Math.max(this.shake, event.foe === 'boss' ? 12 : 3);
          if (event.combo > 1) this.popups.push({ x: event.x, y: event.y - 34, life: 0.9, text: `${event.combo}× CHAIN`, color: COLORS.jade, crit: true });
          break;
        case 'hurt':
          this.shake = 8;
          this.impact = 0.65;
          this.burst(event, COLORS.red, 19, 130);
          this.popups.push({ x: event.x, y: event.y - 22, life: 0.65, text: `−${event.amount}`, color: '#ff8b78', crit: true });
          break;
        case 'ricochet':
          this.ring(event, COLORS.jade, 26);
          break;
        case 'volley':
          this.burst(event, FOES[event.foe].color, 7, 80);
          if (event.foe === 'boss') this.ring(event, COLORS.gold, 63);
          break;
        case 'charge':
          this.burst(event, COLORS.red, 13, 95);
          break;
        case 'wall':
          this.burst(event, COLORS.gold, 3, 68);
          break;
        case 'clear':
          this.ring(event, COLORS.gold, 107);
          this.burst(event, COLORS.gold, 31, 176);
          break;
      }
    }
    if (this.particles.length > 330) this.particles.splice(0, this.particles.length - 330);
    if (this.popups.length > 42) this.popups.splice(0, this.popups.length - 42);
  }

  ambient() {
    const c = this.ctx;
    for (const [index, [x, y]] of TORCHES.entries()) {
      const flicker = Math.sin(this.time * 9 + index * 2) * 4;
      this.glow(x, y - 8, 38 + flicker, '#ffb45455');
      this.ellipse(x, y - 5, 4 + flicker * 0.3, 10, '#ffe19e54');
    }
    for (const [x, y, seed] of MOTES) {
      c.globalAlpha = 0.13 + (Math.sin(this.time * 1.7 + x) + 1) * 0.19;
      this.ellipse(x + Math.sin(this.time + y) * 12, (y + HEIGHT - (this.time * (7 + seed)) % HEIGHT) % HEIGHT,
        0.8 + seed * 0.24, 0.8 + seed * 0.24, '#fff2b2');
    }
    c.globalAlpha = 1;
  }

  wall(wall) {
    const { x, y, w, h } = wall;
    const c = this.ctx;
    c.fillStyle = '#38281969';
    c.beginPath();
    c.roundRect(x - 4, y - 3, w + 10, h + 10, 5);
    c.fill();
    this.polygon([[x, y - 8], [x + w, y - 8], [x + w, y + h], [x, y + h]], '#58513c', '#392e22', 2);
    const cap = c.createLinearGradient(x, y - 11, x, y + h - 10);
    cap.addColorStop(0, '#c2ad75');
    cap.addColorStop(1, '#877b54');
    this.polygon([[x, y - 8], [x + 5, y - 13], [x + w - 4, y - 13], [x + w, y - 8], [x + w, y + h - 10], [x, y + h - 10]], cap, '#62513a');
    c.strokeStyle = '#ebce8475';
    c.beginPath();
    c.moveTo(x + 4, y - 8);
    c.lineTo(x + w - 4, y - 8);
    c.stroke();
    for (let i = 1; i <= Math.floor(w / 26); i++) {
      const joint = x + i * w / (Math.floor(w / 26) + 1);
      c.strokeStyle = '#493d2c95';
      c.beginPath();
      c.moveTo(joint, y - 11);
      c.lineTo(joint - 2, y + h);
      c.stroke();
    }
    this.ellipse(x + w * 0.19, y + h - 11, 5, 2.1, '#667246');
    this.ellipse(x + w * 0.81, y - 9, 4.5, 2, '#667246');
  }

  hero(player, title = false) {
    const c = this.ctx;
    const { x, y } = player;
    const stride = player.moving ? Math.sin(this.time * 23) * 4 : Math.sin(this.time * 3.2);
    this.ellipse(x, y + 7, 19, 8, '#251b146f');
    this.ellipse(x, y + 4, 17, 12, '#69dca51e', '#b5ffcc91', 1.5);
    c.save();
    c.translate(x, y - 5);
    c.scale(title ? 1.26 : 1, title ? 1.26 : 1);
    if (player.invulnerable > 0 && Math.floor(this.time * 20) % 2) c.globalAlpha = 0.58;
    const facing = Math.cos(player.angle) < -0.12 ? -1 : 1;
    c.scale(facing, 1);
    this.ellipse(-6, 11 + stride, 4.7, 5, '#352b27', '#211c1b');
    this.ellipse(6, 11 - stride, 4.7, 5, '#3f3026', '#211c1b');
    this.polygon([[-7, -14], [6, -13], [11, 3], [12, 11], [4, 9], [0, 15], [-13, 10], [-12, 1]],
      '#235947', '#18372f', 2);
    this.polygon([[-8, -11], [0, -6], [-5, 8], [-11, 11], [-12, 4]], '#3b8a66');
    this.polygon([[-8, -1], [4, 3], [10, 0], [10, 4], [3, 7], [-8, 3]], '#7d5235', '#332b20');
    this.polygon([[0, 1], [4, 2], [4, 7], [0, 6]], '#edc576');
    const hood = c.createLinearGradient(-9, -24, 10, -6);
    hood.addColorStop(0, '#adf1ba');
    hood.addColorStop(0.48, '#53a978');
    hood.addColorStop(1, '#2b634c');
    this.ellipse(0, -14, 11, 11, hood, '#254739', 2);
    this.ellipse(4, -13, 6.3, 6.7, '#765339');
    this.ellipse(5.5, -13.8, 3, 4.7, '#edba82');
    this.ellipse(7, -15, 1.3, 1.35, '#242723');
    this.polygon([[-5, -8], [6, -7], [5, -3], [-4, -3], [-10, 1], [-9, -4]], '#d9a459', '#553b26');
    this.ellipse(10, -2, 4, 3.5, '#e1a674', '#503326');
    c.restore();

    c.save();
    c.translate(x, y - 5);
    c.rotate(player.angle);
    c.strokeStyle = '#392519';
    c.lineWidth = 5.5;
    c.beginPath();
    c.ellipse(14, 0, 8, 12, 0, -1.47, 1.47);
    c.stroke();
    c.strokeStyle = '#ffc66f';
    c.lineWidth = 2.6;
    c.stroke();
    c.strokeStyle = '#fff0bf';
    c.lineWidth = 0.85;
    c.beginPath();
    c.moveTo(14.8, -11.9);
    c.lineTo(player.moving ? 12 : 8, 0);
    c.lineTo(14.8, 11.9);
    c.stroke();
    c.restore();
  }

  foe(foe) {
    const c = this.ctx;
    const { x, y, r, type } = foe;
    const color = FOES[type].color;
    const pulse = 0.5 + Math.sin(this.time * 5 + foe.id) * 0.5;
    this.ellipse(x, y + 5, r * 1.1, r * 0.48, '#271a146e');
    if (foe.burn > 0) {
      this.glow(x, y, r * 1.6, '#ff91335e');
      this.ellipse(x, y + 2, r + 2, r * 0.63, null, '#ffbf62', 1.5);
    }
    c.save();
    c.translate(x, y - 5);
    if (type === 'slime') {
      const slime = c.createLinearGradient(0, -19, 0, 10);
      slime.addColorStop(0, '#e6ff9b');
      slime.addColorStop(0.45, '#97d66c');
      slime.addColorStop(1, '#488e57');
      this.ellipse(0, -3 + pulse * 2, 15 + pulse * 1.7, 13 - pulse * 2, slime, '#31523a', 2.4);
      this.ellipse(-5, -9, 6, 3, '#ecffbb94');
      this.ellipse(6, -3, 2.5, 3, '#294634');
      this.ellipse(-2, -3, 2.5, 3, '#294634');
      this.ellipse(1.8, 3, 3, 1, '#518c58');
    } else if (type === 'mage') {
      this.polygon([[-9, -14], [7, -14], [14, 10], [4, 12], [-1, 8], [-11, 12], [-14, 6]], '#554169', '#30233f', 2);
      this.polygon([[-7, -11], [1, -5], [-3, 9], [-9, 10]], '#865998');
      this.ellipse(0, -11, 11.5, 11, '#744c8e', '#32213e', 2);
      this.ellipse(1, -10, 7, 6.5, '#eae0b5', '#b5a37e');
      this.ellipse(-1.8, -11, 1.6, 2, '#453147');
      this.ellipse(4.4, -11, 1.6, 2, '#453147');
      this.polygon([[0, -5], [4, -5], [3, -1], [0, -1]], '#e8d8ad');
      c.lineWidth = 2.5;
      c.strokeStyle = '#ad784c';
      c.beginPath();
      c.moveTo(16, 10);
      c.lineTo(18, -17);
      c.stroke();
      this.glow(18, -17, 13, '#e497ff9d');
      this.polygon([[18, -23], [23, -17], [18, -11], [13, -17]], '#f0bfff', '#6a4585');
    } else if (type === 'knight') {
      this.polygon([[-10, -11], [8, -11], [13, 6], [8, 13], [-11, 11], [-13, 0]], '#843c36', '#452a27', 2);
      this.polygon([[-12, -10], [-17, -4], [-13, 5], [-5, 3], [-5, -6]], '#ae825d', '#4a342b', 2);
      this.polygon([[-8, -19], [4, -22], [11, -16], [12, -6], [2, -1], [-9, -6]], '#bb9a79', '#503c32', 2);
      this.polygon([[-6, -11], [10, -14], [10, -10], [-5, -7]], '#432e2d');
      this.ellipse(5, -11, 2.6, 1.2, '#ff9674');
      this.polygon([[13, -3], [16, -3], [22, -20], [23, -13], [19, 5], [16, 7]], '#ffcc93', '#5f4032', 1.5);
      this.polygon([[11, 2], [21, 5], [20, 8], [10, 5]], '#cc8c54', '#51342a');
    } else {
      const rock = c.createLinearGradient(0, -39, 0, 20);
      rock.addColorStop(0, '#d9b47d');
      rock.addColorStop(0.54, '#8e8063');
      rock.addColorStop(1, '#524e44');
      this.polygon([[-22, -20], [19, -20], [24, -3], [13, 17], [-15, 17], [-24, 2]], rock, '#46382e', 3);
      this.polygon([[-24, -14], [-34, -9], [-37, 2], [-30, 12], [-19, 8], [-15, -1]], rock, '#46382e', 2.5);
      this.polygon([[24, -14], [33, -10], [36, 3], [28, 12], [18, 7], [15, -3]], rock, '#46382e', 2.5);
      this.polygon([[-17, -33], [-8, -39], [11, -37], [18, -29], [16, -15], [9, -10], [-10, -11], [-17, -18]], rock, '#46382e', 3);
      this.polygon([[-12, -27], [-6, -24], [-3, -20], [-10, -22]], '#ffe391');
      this.polygon([[12, -27], [6, -24], [3, -20], [10, -22]], '#ffe391');
      this.glow(0, -1, 21 + pulse * 4, '#ffa45190');
      this.polygon([[0, -14], [10, -3], [0, 9], [-10, -3]], '#ffaf59', '#5d432c', 2);
      this.polygon([[0, -9], [6, -2], [0, 5], [-6, -2]], '#fff3a8');
    }
    if (foe.flash > 0) this.ellipse(0, -5, r * 0.8, r * 0.67, '#fff6d878');
    c.restore();
    if (foe.hp < foe.maxHp && type !== 'boss') {
      c.fillStyle = '#2a2018';
      c.fillRect(x - r, y - r - 15, r * 2, 4);
      c.fillStyle = color;
      c.fillRect(x - r + 1, y - r - 14, (r * 2 - 2) * Math.max(0, foe.hp / foe.maxHp), 2);
    }
  }

  telegraph(foe) {
    if (foe.windup <= 0 && foe.charge <= 0) return;
    const c = this.ctx;
    c.save();
    c.translate(foe.x, foe.y);
    if (foe.type === 'knight') {
      c.rotate(foe.angle);
      const line = c.createLinearGradient(0, 0, 165, 0);
      line.addColorStop(0, '#ff4d3277');
      line.addColorStop(1, '#ff723719');
      this.polygon([[0, -14], [142, -14], [165, 0], [142, 14], [0, 14]], line, '#ffb579b8', 1.4);
      this.polygon([[134, -5], [147, 0], [134, 5], [139, 0]], '#ffd093');
    } else {
      const radius = foe.r * (1.1 + (0.43 - foe.windup) * 1.35);
      this.ellipse(0, 1, radius, radius * 0.73, '#a53a2528', '#ffc087b6', 1.4);
    }
    c.restore();
  }

  projectile(projectile, arrow, blaze) {
    const c = this.ctx;
    const tint = arrow ? (blaze ? COLORS.gold : COLORS.jade) : FOES[projectile.foe].color;
    c.save();
    c.translate(projectile.x, projectile.y - 5);
    c.rotate(projectile.angle);
    const length = arrow ? 30 : 18;
    const beam = c.createLinearGradient(-length, 0, 4, 0);
    beam.addColorStop(0, '#00000000');
    beam.addColorStop(1, tint);
    this.polygon([[-length, 0], [-7, -3], [5, 0], [-7, 3]], beam);
    if (arrow) {
      c.fillStyle = blaze ? '#fff1a8' : '#e0fff0';
      c.fillRect(-13, -1, 13, 2.2);
      this.polygon([[7, 0], [-1, -4], [-1, 4]], c.fillStyle);
    } else {
      this.glow(0, 0, 12, `${tint}bd`);
      this.ellipse(0, 0, 5, 4.1, tint, '#713b33', 1.2);
      this.ellipse(1, -0.5, 2.3, 2, '#fff5d5');
    }
    c.restore();
  }

  effects(dt) {
    const c = this.ctx;
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 36 * dt;
      p.life -= dt;
      if (p.life <= 0) continue;
      c.globalAlpha = p.life / p.total;
      this.polygon([[p.x, p.y - p.size], [p.x + p.size * 0.75, p.y], [p.x, p.y + p.size], [p.x - p.size * 0.75, p.y]], p.color);
    }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const ripple of this.ripples) {
      ripple.age += dt * 2.5;
      if (ripple.age >= 1) continue;
      c.globalAlpha = (1 - ripple.age) * 0.75;
      const r = 2 + ripple.radius * ripple.age;
      this.ellipse(ripple.x, ripple.y, r, r * 0.7, null, ripple.color, 2.2);
    }
    this.ripples = this.ripples.filter(ripple => ripple.age < 1);
    c.textAlign = 'center';
    c.lineJoin = 'round';
    for (const p of this.popups) {
      p.life -= dt;
      p.y -= dt * 39;
      if (p.life <= 0) continue;
      c.globalAlpha = Math.min(1, p.life * 5);
      c.font = `900 ${p.crit ? 17 : 13}px system-ui`;
      c.lineWidth = p.crit ? 4 : 3;
      c.strokeStyle = '#35241a';
      c.fillStyle = p.color;
      c.strokeText(p.text, p.x, p.y);
      c.fillText(p.text, p.x, p.y);
    }
    c.globalAlpha = 1;
  }

  joystick(pad) {
    this.ellipse(pad.x, pad.y, 34, 34, '#1b2a208a', '#ffe5ad92', 1.4);
    this.ellipse(pad.x, pad.y, 22, 22, null, '#ffe5ad48');
    this.ellipse(pad.x + pad.dx * 30, pad.y + pad.dy * 30, 13, 13, '#b7d298c4', '#fff4bfce', 1.5);
  }

  draw(game, dt, pad) {
    const c = this.ctx;
    this.time = (this.time + dt) % 3600;
    c.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    c.drawImage(this.backdrop, 0, 0, WIDTH, HEIGHT);
    c.save();
    if (this.shake > 0 && !this.reduced.matches) {
      c.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    }
    this.ambient();
    if (game.state !== 'title') {
      for (const foe of game.enemies) this.telegraph(foe);
      const actors = [
        ...game.walls.map(wall => ({ y: wall.y + wall.h, draw: () => this.wall(wall) })),
        ...game.enemies.map(foe => ({ y: foe.y, draw: () => this.foe(foe) })),
        { y: game.player.y, draw: () => this.hero(game.player) },
      ];
      if (game.player.moving && game.state === 'playing') {
        this.dustClock -= dt;
        if (this.dustClock <= 0) {
          this.dustClock = 0.065;
          this.burst({ x: game.player.x, y: game.player.y + 7 }, '#edce94', 2, 40, game.player.angle + Math.PI);
        }
      }
      actors.sort((a, b) => a.y - b.y);
      for (const actor of actors) actor.draw();
      for (const arrow of game.arrows) this.projectile(arrow, true, game.skills.blaze);
      for (const bolt of game.bolts) this.projectile(bolt, false, 0);
      this.effects(dt);
    } else {
      const hero = { x: 225 + Math.sin(this.time * 1.7) * 5, y: 159 + Math.sin(this.time * 2) * 3, angle: -1.15 };
      this.glow(hero.x, hero.y, 55, '#a6edaf64');
      this.hero(hero, true);
    }
    c.restore();
    if (pad && game.state === 'playing') this.joystick(pad);
    if (this.impact > 0 && !this.reduced.matches) {
      const vignette = c.createRadialGradient(225, 400, 205, 225, 400, 440);
      vignette.addColorStop(0, '#fc473e00');
      vignette.addColorStop(1, '#fc473ebd');
      c.globalAlpha = this.impact;
      c.fillStyle = vignette;
      c.fillRect(0, 0, WIDTH, HEIGHT);
      c.globalAlpha = 1;
    }
    this.shake = Math.max(0, this.shake - dt * 30);
    this.impact = Math.max(0, this.impact - dt * 2.5);
  }
}
