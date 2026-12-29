import { FIELD, TEAMS, clamp } from './config.js';

const { halfWidth, halfLength, goalHeight } = FIELD;
const TAU = Math.PI * 2;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.staticLayer = document.createElement('canvas');
    this.stadium = this.staticLayer.getContext('2d');
    this.particles = [];
    this.trail = [];
    this.shake = 0;
    this.flash = 0;
    this.banner = null;
    this.age = 0;
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.bg.addEventListener('load', () => { this.cache = ''; });
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    if (this.w === clientWidth && this.h === clientHeight && this.ratio === ratio) return;
    this.w = clientWidth;
    this.h = clientHeight;
    this.ratio = ratio;
    this.canvas.width = this.staticLayer.width = Math.round(this.w * ratio);
    this.canvas.height = this.staticLayer.height = Math.round(this.h * ratio);
    this.cache = '';
  }

  point(x, z, elevation = 0) {
    const depth = (z + halfLength) / (2 * halfLength);
    const s = this.w / 320 * (.65 + .46 * depth);
    return { x: this.w / 2 + x * s, y: this.h * (.246 + .524 * depth) - elevation * s * .82, s };
  }

  paint(points, fill, stroke, width = 1, close = true, ctx = this.ctx) {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    if (close) ctx.closePath();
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

  line3(points, color, width, ctx = this.ctx) {
    this.paint(points.map(([x, z, h]) => this.point(x, z, h)), null, color, width, false, ctx);
  }

  ellipse(x, y, rx, ry, color, ctx = this.ctx) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fill();
  }

  pitch(stage) {
    const c = this.stadium;
    const { w, h } = this;
    c.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    const base = c.createLinearGradient(0, 0, 0, h);
    base.addColorStop(0, '#273945');
    base.addColorStop(.53, '#152930');
    base.addColorStop(1, '#0b151d');
    c.fillStyle = base;
    c.fillRect(0, 0, w, h);
    if (this.bg.naturalWidth) {
      const scale = Math.max(w / this.bg.naturalWidth, h / this.bg.naturalHeight);
      const bw = this.bg.naturalWidth * scale;
      const bh = this.bg.naturalHeight * scale;
      c.drawImage(this.bg, (w - bw) / 2, (h - bh) / 2, bw, bh);
    }

    const shade = c.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, '#07131fdc');
    shade.addColorStop(.34, '#101c2280');
    shade.addColorStop(.71, '#09131936');
    shade.addColorStop(1, '#091319f0');
    c.fillStyle = shade;
    c.fillRect(0, 0, w, h);

    const rectangle = (x1, z1, x2, z2) => [
      this.point(x1, z1), this.point(x2, z1), this.point(x2, z2), this.point(x1, z2),
    ];
    this.paint(rectangle(-halfWidth - 6, -halfLength - 12, halfWidth + 6, halfLength + 12), '#0b2025', '#7ca5a37a', 1, true, c);
    for (let stripe = 0; stripe < 10; stripe++) {
      const z = -halfLength + stripe * halfLength / 5;
      this.paint(rectangle(-halfWidth, z, halfWidth, z + halfLength / 5), stage.turf[stripe % 2], null, 0, true, c);
    }

    c.save();
    const corners = rectangle(-halfWidth, -halfLength, halfWidth, halfLength);
    this.paint(corners, null, null, 0, true, c);
    c.clip();
    const turfLight = c.createRadialGradient(w * .51, h * .47, 15, w * .51, h * .51, h * .35);
    turfLight.addColorStop(0, '#a1e79d3d');
    turfLight.addColorStop(.70, '#60c6b310');
    turfLight.addColorStop(1, '#06191f91');
    c.fillStyle = turfLight;
    c.fillRect(0, h * .24, w, h * .55);
    for (let i = 0; i < 2600; i++) {
      const x = Math.sin(i * 157.19) * halfWidth;
      const z = Math.cos(i * 321.19) * halfLength;
      const p = this.point(x, z);
      c.fillStyle = i % 3 === 0 ? '#c6ffbd24' : '#041f2c33';
      c.fillRect(p.x, p.y, p.s * 1.65, 1);
    }
    c.restore();

    const ink = '#e5fff387';
    this.paint(corners, null, ink, 1.3, true, c);
    this.line3([[-halfWidth, 0], [halfWidth, 0]], ink, 1.3, c);
    const ring = Array.from({ length: 60 }, (_, i) => this.point(Math.cos(i * TAU / 60) * 35, Math.sin(i * TAU / 60) * 35));
    this.paint(ring, null, ink, 1.25, true, c);
    const dot = this.point(0, 0);
    this.ellipse(dot.x, dot.y, 2.6, 2.1, '#e5fff3ae', c);
    for (const end of [-1, 1]) {
      const edge = end * halfLength;
      this.line3([[-78, edge], [-78, edge - end * 44], [78, edge - end * 44], [78, edge]], ink, 1.2, c);
      this.line3([[-stage.goal, edge], [-stage.goal, edge - end * 19], [stage.goal, edge - end * 19], [stage.goal, edge]], ink, 1, c);
      const mark = this.point(0, edge - end * 32);
      this.ellipse(mark.x, mark.y, 2, 1.6, ink, c);
    }
    for (const side of [-1, 1]) {
      const rail = side * (halfWidth + 5);
      this.line3([[rail, -halfLength], [rail, halfLength]], '#102731', 6, c);
      this.line3([[rail, -halfLength], [rail, halfLength]], '#517984', 1, c);
      for (let z = -168; z < 175; z += 24) {
        this.line3([[rail, z], [rail, z + 11]], stage.accent + 'aa', 1.5, c);
      }
    }
    this.goal(stage, -1, c);
    this.goal(stage, 1, c);

    const vignette = c.createRadialGradient(w / 2, h * .5, w * .28, w / 2, h * .5, h * .62);
    vignette.addColorStop(0, '#050c1300');
    vignette.addColorStop(1, '#050c1385');
    c.fillStyle = vignette;
    c.fillRect(0, 0, w, h);
  }

  goal(stage, end, c) {
    const z = end * halfLength;
    const back = z + end * 18;
    const g = stage.goal;
    const color = end < 0 ? '#ffc783' : '#84eefc';
    const top = [[-g, z, 0], [-g, z, goalHeight], [g, z, goalHeight], [g, z, 0]];
    const depth = [[-g, z, goalHeight], [-g, back, 5], [g, back, 5], [g, z, goalHeight]];
    this.paint(depth.map(p => this.point(...p)), '#0d1a27a5', color + '80', 1, true, c);
    for (let i = 0; i <= 12; i++) {
      const x = -g + i * 2 * g / 12;
      this.line3([[x, z, goalHeight], [x, back, 5]], color + '4d', .7, c);
    }
    for (let i = 1; i < 6; i++) {
      const t = i / 6;
      this.line3([[-g, z + (back - z) * t, goalHeight * (1 - t) + 5 * t], [g, z + (back - z) * t, goalHeight * (1 - t) + 5 * t]], color + '4d', .7, c);
    }
    c.save();
    c.lineJoin = 'round';
    c.shadowColor = color;
    c.shadowBlur = 9;
    this.line3(top, color, 2.3, c);
    c.shadowBlur = 0;
    this.line3(top, '#fff5e2da', .9, c);
    c.restore();
  }

  athlete(actor, preview = false) {
    const c = this.ctx;
    const foot = this.point(actor.x, actor.z);
    const p = this.point(actor.x, actor.z, actor.h);
    const team = TEAMS[actor.side];
    const size = p.s * (preview ? 1.45 : 1.07);
    const motion = preview ? .72 : Math.min(1, Math.hypot(actor.vx, actor.vz) / 88);
    const swing = Math.sin(actor.stride) * 9 * motion;
    const face = actor.facingX || (actor.side === 'home' ? .25 : -.25);
    this.ellipse(foot.x + 2, foot.y + 2, 19 * size, 6 * size, '#08131b91');
    if (!preview) {
      c.strokeStyle = team.color + 'bc';
      c.lineWidth = 1.4;
      c.beginPath();
      c.ellipse(foot.x, foot.y, 16 * p.s, 5 * p.s, 0, 0, TAU);
      c.stroke();
    }
    c.save();
    c.translate(p.x, p.y);
    c.scale(size, size);
    c.lineCap = c.lineJoin = 'round';

    const limb = (coordinates, color, weight) => {
      const points = coordinates.map(([x, y]) => ({ x, y }));
      this.paint(points, null, team.dark, weight + 3.2, false);
      this.paint(points, null, color, weight, false);
    };
    const bootX = face * 4;
    const leg = actor.kick ? 13 : swing;
    const lift = actor.kick ? 6 : 0;
    limb([[-4, -21], [-7 - swing * .6, -10], [-7 - swing, -2], [-7 - swing + bootX, -2]], team.mid, 5);
    limb([[4, -21], [6 + leg * .5, -11 - lift], [7 + leg, -1 - lift], [11 + leg + bootX, -1 - lift]], team.light, 5);
    limb([[-8, -35], [-14 - swing * .35, -28], [-12 - swing * .5, -22]], team.mid, 4.6);

    const jersey = c.createLinearGradient(-10, -40, 10, -19);
    jersey.addColorStop(0, team.light);
    jersey.addColorStop(.35, team.color);
    jersey.addColorStop(1, team.mid);
    this.paint([{ x: -10, y: -39 }, { x: 7, y: -40 }, { x: 12, y: -32 }, { x: 6, y: -20 }, { x: -5, y: -19 }, { x: -10, y: -27 }], jersey, team.dark, 2.4);
    this.paint([{ x: -7, y: -36 }, { x: 8, y: -33 }], null, team.trim + 'a8', 1.4, false);
    c.fillStyle = team.dark;
    c.font = '900 9px system-ui';
    c.textAlign = 'center';
    c.fillText(actor.side === 'home' ? '7' : '9', 0, -24);
    limb([[10, -35], [14 + swing * .4, -27], [16 + swing * .45, -31]], team.color, 4.8);

    const helmet = c.createRadialGradient(-5, -57, 1, 1, -51, 16);
    helmet.addColorStop(0, '#ffffff');
    helmet.addColorStop(.48, team.light);
    helmet.addColorStop(.83, team.color);
    helmet.addColorStop(1, team.mid);
    this.ellipse(0, -49, 14.7, 14.7, team.dark);
    this.ellipse(0, -50, 12.8, 12.8, helmet);
    this.ellipse(face * 4, -48, 9, 5.2, '#122735');
    this.ellipse(face * 4 - 2.6, -48, 1.45, 1.3, '#e7fbff');
    this.ellipse(face * 4 + 3, -48, 1.45, 1.3, '#e7fbff');
    this.ellipse(-4, -58, 4.1, 1.3, '#ffffffab');
    c.restore();
  }

  football(ball, preview = false) {
    const c = this.ctx;
    const floor = this.point(ball.x, ball.z);
    const p = this.point(ball.x, ball.z, ball.h);
    const radius = (preview ? 8.6 : 7.2) * p.s;
    this.ellipse(floor.x + 2, floor.y + 1, radius * 1.25, radius * .52, '#07151ca0');
    c.save();
    c.translate(p.x, p.y);
    c.rotate(this.age * (preview ? 1.5 : Math.min(12, .8 + Math.abs(ball.vz) * .018)));
    const leather = c.createRadialGradient(-radius * .34, -radius * .4, 0, 0, 0, radius);
    leather.addColorStop(0, '#fff');
    leather.addColorStop(.65, '#e2f0ed');
    leather.addColorStop(1, '#718b98');
    this.ellipse(0, 0, radius, radius, leather);
    const pentagon = (x, y, scale) => Array.from({ length: 5 }, (_, index) => {
      const angle = index * TAU / 5 - Math.PI / 2;
      return { x: x + Math.cos(angle) * scale, y: y + Math.sin(angle) * scale };
    });
    this.paint(pentagon(0, 0, radius * .39), '#233743', null);
    for (let i = 0; i < 3; i++) {
      const angle = i * TAU / 3 + .48;
      this.paint(pentagon(Math.cos(angle) * radius * .69, Math.sin(angle) * radius * .69, radius * .24), '#304450', null);
    }
    c.restore();
  }

  resetEffects() {
    this.particles.length = this.trail.length = 0;
    this.shake = this.flash = 0;
    this.banner = null;
  }

  event(event) {
    const { type, x, z, side, power, corner, streak, volley } = event;
    const color = side ? TEAMS[side].color : '#e6ffff';
    let count = 0;
    if (type === 'goal') {
      count = 53;
      this.shake = 8;
      this.flash = .45;
      this.banner = {
        title: side === 'away' ? 'RIVAL SCORES' : corner ? 'TOP CORNER!' : 'GOAL!',
        subtitle: side === 'away' ? '' : streak > 1 ? '×' + streak + ' GOAL STREAK' : power > .7 ? 'POWER SHOT' : 'ONE FOR THE HOME SIDE',
        color, life: 1.28, max: 1.28,
      };
    } else if (type === 'shot') {
      count = power > .65 ? 23 : 10;
      this.shake = power > .65 ? 3 : 0;
      if (side === 'home' && (volley || power > .72)) {
        this.banner = { title: volley ? 'VOLLEY' : 'POWER SHOT', subtitle: '', color, life: .62, max: .62, small: true };
      }
    } else if (type === 'overtime') {
      this.banner = { title: 'GOLDEN GOAL', subtitle: 'NEXT GOAL WINS', color: '#ffe19a', life: 1.55, max: 1.55 };
    } else if (type === 'wall' || type === 'jump' || type === 'tackle') {
      count = type === 'tackle' ? 11 : 5;
    }
    if (this.reduceMotion) count = Math.floor(count / 3);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 20 + Math.random() * (type === 'goal' ? 132 : 76);
      const life = .24 + Math.random() * (type === 'goal' ? .66 : .32);
      this.particles.push({ x, z, h: event.h ?? 3, dx: Math.cos(angle) * speed, dz: Math.sin(angle) * speed, dy: 22 + Math.random() * 89, life, max: life, color: i % 5 ? color : '#faffcc', size: 1 + Math.random() * 3 });
    }
  }

  effects(dt, ball, running) {
    const c = this.ctx;
    if (running) {
      for (const particle of this.particles) {
        particle.x += particle.dx * dt;
        particle.z += particle.dz * dt;
        particle.h = Math.max(0, particle.h + particle.dy * dt);
        particle.dy -= dt * 205;
        particle.life -= dt;
      }
      this.particles = this.particles.filter(particle => particle.life > 0);
      for (const trail of this.trail) trail.life -= dt;
      this.trail = this.trail.filter(trail => trail.life > 0);
      if (!this.reduceMotion && ball.power > .55 && Math.abs(ball.vz) > 175) {
        this.trail.push({ x: ball.x, z: ball.z, h: ball.h, life: .14, color: TEAMS[ball.last].color });
        if (this.trail.length > 24) this.trail.shift();
      }
      if (this.banner) {
        this.banner.life -= dt;
        if (this.banner.life <= 0) this.banner = null;
      }
    }
    c.save();
    for (const trail of this.trail) {
      const p = this.point(trail.x, trail.z, trail.h);
      c.globalAlpha = trail.life * 2.4;
      this.ellipse(p.x, p.y, 8 * p.s, 5 * p.s, trail.color);
    }
    for (const particle of this.particles) {
      const p = this.point(particle.x, particle.z, particle.h);
      c.globalAlpha = particle.life / particle.max;
      this.ellipse(p.x, p.y, particle.size * p.s, particle.size * p.s * .68, particle.color);
    }
    c.restore();
  }

  lettering(game) {
    const c = this.ctx;
    const banner = this.banner ?? (game.kickoff > .29 && !game.goalPause
      ? { title: game.overtime ? 'GOLDEN GOAL' : 'KICK OFF', subtitle: '', color: '#e8fbff', life: 1, max: 1, small: true }
      : null);
    if (!banner) return;
    const y = this.h * .433 - (this.reduceMotion ? 0 : (1 - banner.life / banner.max) * 14);
    c.save();
    c.globalAlpha = clamp(banner.life * 5, 0, 1);
    c.textAlign = 'center';
    c.lineJoin = 'round';
    c.font = 'italic 950 ' + this.w * (banner.small ? .062 : .10) + 'px system-ui';
    c.strokeStyle = '#142335';
    c.lineWidth = 6;
    c.strokeText(banner.title, this.w / 2, y);
    c.fillStyle = banner.color;
    c.fillText(banner.title, this.w / 2, y);
    if (banner.subtitle) {
      c.font = '850 11px system-ui';
      c.lineWidth = 4;
      c.strokeText(banner.subtitle, this.w / 2, y + 21);
      c.fillStyle = '#f5fff4';
      c.fillText(banner.subtitle, this.w / 2, y + 21);
    }
    c.restore();
  }

  draw(game, dt) {
    this.resize();
    if (!this.w || !this.h) return;
    const c = this.ctx;
    const preview = game.phase === 'ready';
    const running = game.phase === 'playing';
    if (running || preview && !this.reduceMotion) this.age += dt;
    if (running) {
      this.shake = Math.max(0, this.shake - dt * 21);
      this.flash = Math.max(0, this.flash - dt * 1.9);
    }
    if (this.cache !== game.stage.name) {
      this.pitch(game.stage);
      this.cache = game.stage.name;
    }
    c.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    c.drawImage(this.staticLayer, 0, 0, this.w, this.h);
    c.save();
    if (running && !this.reduceMotion) c.translate(Math.sin(this.age * 126) * this.shake, Math.cos(this.age * 92) * this.shake * .48);
    if (preview) {
      const shade = c.createLinearGradient(0, 0, 0, this.h);
      shade.addColorStop(0, '#07121a71');
      shade.addColorStop(.43, '#0a1421aa');
      shade.addColorStop(.66, '#122a3307');
      shade.addColorStop(1, '#08141baf');
      c.fillStyle = shade;
      c.fillRect(0, 0, this.w, this.h);
      for (let n = 0; n < 18; n++) {
        const x = this.w * ((n * .618 + Math.sin(this.age * .5 + n) * .025) % 1);
        const y = this.h * (.43 + ((n * .142 + this.age * .021) % .39));
        this.ellipse(x, y, n % 4 === 0 ? 1.6 : .8, 1, n % 2 ? '#9ff5ee85' : '#ffe1ab89');
      }
      const home = { side: 'home', x: -49 + Math.sin(this.age * 2.4) * 7, z: 102, facingX: 1, h: Math.max(0, Math.sin(this.age * 4)) * 3, stride: this.age * 6, kick: 0 };
      const away = { side: 'away', x: 49 + Math.cos(this.age * 2.4) * 5, z: 76, facingX: -1, h: 0, stride: this.age * 5, kick: 0 };
      this.athlete(away, true);
      this.athlete(home, true);
      this.football({ x: Math.sin(this.age * 2.4) * 19, z: 109, h: 7 + Math.abs(Math.sin(this.age * 3.3)) * 10 }, true);
    } else {
      this.effects(dt, game.ball, running);
      const items = [game.home, game.away, game.ball].sort((a, b) => a.z - b.z);
      for (const item of items) {
        if (item.side) this.athlete(item);
        else this.football(item);
      }
      if (this.flash && !this.reduceMotion) {
        c.fillStyle = 'rgba(192, 255, 191, ' + this.flash * .22 + ')';
        c.fillRect(0, 0, this.w, this.h);
      }
      this.lettering(game);
    }
    c.restore();
  }
}
