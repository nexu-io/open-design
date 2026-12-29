import { OBJECTS, PALETTE as P, VIEW } from './config.js';
import { objectLane } from './game.js';

const { width: W, height: H, horizon: Y, camera: CAMERA, depth: DEPTH } = VIEW;
const ROAD = 385;
const SPAN = 276;
const NEAR = CAMERA * (SPAN / (H - Y + 4) - 1);
const wrap = (value, size) => ((value % size) + size) % size;
const stripes = ['#423143', '#3e2e40'];
const cliffs = [
  [[0,304],[76,253],[128,260],[170,231],[202,235],[238,269],[291,284],[357,276],[449,308]],
  [[0,335],[95,305],[148,321],[192,299],[280,304],[335,288],[377,289],[422,313],[556,325]],
  [[724,323],[831,290],[871,291],[937,265],[995,268],[1049,220],[1114,221],[1147,246],[1195,254],[1280,225]],
  [[842,335],[987,313],[1062,306],[1101,287],[1169,292],[1212,272],[1255,273],[1280,288]],
];

function polygon(ctx, ink, ...points) {
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.closePath();
  ctx.fill();
}

function ellipse(ctx, ink, x, y, rx, ry) {
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

function gradient(ctx, from, to, top, bottom) {
  const fill = ctx.createLinearGradient(0, from, 0, to);
  fill.addColorStop(0, top);
  fill.addColorStop(1, bottom);
  return fill;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
  }

  resize() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.canvas.clientWidth * ratio);
    this.canvas.height = Math.round(this.canvas.clientHeight * ratio);
  }

  project(z, lane = 0, width = 0) {
    const scale = CAMERA / (CAMERA + z);
    const center = this.vanish + (this.center - this.vanish) * scale +
      Math.sin((this.travel + z) * .007) * 54 * (1 - scale);
    return { x: center + (lane * ROAD * .58 + width) * scale, y: Y + SPAN * scale, scale };
  }

  impact(event) {
    if (event.type === 'boost') {
      this.shake = 5;
      return;
    }
    if (event.type !== 'damage' && event.type !== 'hit') return;
    const damage = event.type === 'damage';
    const { x, y } = this.project(1, event.x);
    this.shake = damage ? 12 : 7;
    this.flash = damage ? .3 : .12;
    for (let i = 0; i < 29; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 90 + Math.random() * 330;
      this.particles.push({ x, y: y - 64, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 95,
        life: .25 + Math.random() * .46, size: 1 + Math.random() * 6, color: i % 3 ? event.color : P.cream });
    }
    const popup = damage ? '−' + event.damage + ' HULL' : '+' + event.points;
    this.popups.push({ x, y: y - 200, life: 1.05, popup,
      label: damage ? 'IMPACT' : event.combo > 1 ? event.combo + '× COMBO' : 'SMASH',
      color: damage ? '#ff8b78' : P.amber });
  }

  sky() {
    const { ctx, bg } = this;
    ctx.fillStyle = gradient(ctx, 0, H, '#1b2650', '#e98562');
    ctx.fillRect(0, 0, W, H);
    if (bg.naturalWidth) {
      const scale = Math.max(W / bg.naturalWidth, H / bg.naturalHeight);
      const width = bg.naturalWidth * scale;
      const height = bg.naturalHeight * scale;
      ctx.drawImage(bg, (W - width) / 2, (H - height) / 2, width, height);
    }
    ctx.fillStyle = gradient(ctx, 0, Y + 48, '#1b122748', '#ff935461');
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(this.vanish + 5, Y - 12, 22, this.vanish + 5, Y - 12, 198);
    glow.addColorStop(0, '#ffd7a49c');
    glow.addColorStop(1, '#ff975400');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ellipse(ctx, gradient(ctx, Y - 100, Y + 20, '#ffeab9', '#ff9a58'), this.vanish + 5, Y - 8, 68, 68);
    cliffs.forEach((points, i) => {
      const fill = gradient(ctx, 215, 365, i % 2 ? '#744b62' : '#9f6274', i % 2 ? '#4d324e' : '#59415d');
      const [left] = points[0];
      const [right] = points.at(-1);
      polygon(ctx, fill, ...points, [right, 386], [left, 386]);
      for (let j = 2; j < points.length - 1; j += 3) {
        const [x, y] = points[j];
        polygon(ctx, '#fab18431', points[j - 1], [x, y], [x - 12, y + 39], [x - 40, y + 59]);
      }
    });
    ctx.fillStyle = gradient(ctx, Y + 15, H, '#a36065', '#593341');
    ctx.fillRect(0, Y + 17, W, H);
  }

  ribbon(a, b, left, right, color) {
    polygon(this.ctx, color,
      [a.x + left * a.scale, a.y], [a.x + right * a.scale, a.y],
      [b.x + right * b.scale, b.y], [b.x + left * b.scale, b.y]);
  }

  road(finish) {
    const { ctx } = this;
    let z = DEPTH * 2.5;
    const roadInk = gradient(ctx, Y, H, '#694353', P.asphalt);
    const far = this.project(z);
    this.ribbon({ x: this.vanish, y: Y, scale: .003 }, far, -ROAD, ROAD, '#835362');
    while (z > NEAR) {
      const end = Math.max(NEAR, z - Math.max(.8, z * .055));
      const a = this.project(z);
      const b = this.project(end);
      b.y += .45;
      const band = Math.floor((this.travel + (z + end) / 2) / 7);
      this.ribbon(a, b, -ROAD - 65, ROAD + 65, band % 2 ? '#8f504c' : '#a35d52');
      this.ribbon(a, b, -ROAD, ROAD, roadInk);
      if (band % 2) this.ribbon(a, b, -ROAD + 8, ROAD - 8, '#291f2b20');
      for (const side of [-1, 1]) {
        this.ribbon(a, b, side * ROAD - 3, side * ROAD + 3, '#f3af87');
        this.ribbon(a, b, side * (ROAD - 13) - 1.7, side * (ROAD - 13) + 1.7, '#e1a38199');
        if (band % 2 === 0) this.ribbon(a, b, side * ROAD * .29 - 2.4, side * ROAD * .29 + 2.4, '#ffd7adbd');
        this.ribbon(a, b, side * ROAD * .62 - 7, side * ROAD * .62 + 7, stripes[band % 2]);
      }
      z = end;
    }
    if (finish > NEAR && finish < DEPTH) {
      for (let row = 0; row < 2; row++) {
        const a = this.project(finish + (row + 1) * 1.4);
        const b = this.project(Math.max(NEAR, finish + row * 1.4));
        for (let col = 0; col < 18; col++) {
          const stride = ROAD / 9;
          this.ribbon(a, b, -ROAD + col * stride, -ROAD + (col + 1) * stride,
            (col + row) % 2 ? '#f3deb8' : '#281e2b');
        }
      }
    }
  }

  scenery() {
    const { ctx } = this;
    for (let i = 26; i >= 0; i--) {
      const z = i * 10 + 3 - wrap(this.travel, 10);
      if (z < NEAR) continue;
      const hash = Math.floor((this.travel + z) / 10);
      for (const side of [-1, 1]) {
        const spread = 50 + wrap(hash * 37 + side * 27, 225);
        const { x, y, scale: s } = this.project(z, 0, side * (ROAD + spread));
        if (x + 80 * s < 0 || x - 80 * s > W) continue;
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(side * s, s);
        ellipse(ctx, '#38233965', 3, 0, 45, 6);
        if (hash % 4 === 0) {
          polygon(ctx, '#573a46', [-35,0],[-19,-21],[3,-30],[25,-19],[39,0]);
          polygon(ctx, '#bb7872', [-35,0],[-19,-21],[3,-30],[13,-20],[-9,-11],[-17,0]);
          polygon(ctx, '#754954', [-17,0],[-9,-11],[13,-20],[25,-19],[39,0]);
        } else if (hash % 4 === 1) {
          ctx.fillStyle = '#3b343e';
          ctx.fillRect(-3, -51, 6, 51);
          ctx.fillStyle = '#b77a70';
          ctx.fillRect(-3, -51, 2, 48);
          ctx.fillStyle = '#dd936f';
          ctx.fillRect(-2, -49, 9, 11);
          ctx.fillStyle = '#ffd39a';
          ctx.fillRect(-2, -48, 7, 3);
        } else {
          polygon(ctx, '#583746', [-18,0],[-21,-14],[-8,-8],[-8,-22],[0,-7],[13,-17],[9,-6],[22,-8],[17,0]);
        }
        ctx.restore();
      }
    }
  }

  truck(x, y, scale, { rival = false, lean = 0, boost = false, pulse = 0, hero = false } = {}) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ellipse(ctx, '#160f24a8', 5, 0, 131, 20);
    ctx.transform(1, lean * .04, lean * .13, 1, 0, 0);
    const metal = rival ? '#288584' : '#aa3b39';
    const light = rival ? '#7ae8d3' : '#ff9455';
    const high = rival ? '#c0fff0' : '#ffd49a';
    const dark = rival ? '#1e4d57' : '#532637';
    if (boost) {
      const plume = gradient(ctx, -23, 54, '#fff9c7', '#ff713f00');
      for (const dx of [-48, 48]) {
        polygon(ctx, P.hot + 'c9', [dx-17,-24],[dx+17,-24],[dx+10,19],[dx,56+pulse*13],[dx-12,15]);
        polygon(ctx, plume, [dx-10,-22],[dx+10,-22],[dx,46+pulse*12]);
      }
    }
    for (const wheel of [-103, 100]) {
      ctx.fillStyle = gradient(ctx, -83, 6, '#4c3b45', P.tire);
      ctx.beginPath();
      ctx.roundRect(wheel - 21, -78, 44, 80, 12);
      ctx.fill();
      for (let i = 0; i < 6; i++) {
        const at = -70 + i * 12 + pulse % 9;
        polygon(ctx, '#6f596044', [wheel-18,at],[wheel+12,at+3],[wheel+14,at+8],[wheel-18,at+5]);
      }
      ctx.fillStyle = '#181424';
      ctx.fillRect(wheel + 14, -65, 7, 53);
    }
    polygon(ctx, '#211725', [-99,-64],[-65,-128],[58,-137],[115,-70],[111,-34],[87,-19],[-93,-19]);
    polygon(ctx, metal, [-100,-83],[-78,-120],[-66,-151],[-38,-174],[51,-174],[77,-158],[89,-127],[112,-83],[111,-44],[83,-34],[-101,-47]);
    polygon(ctx, light, [-66,-151],[-38,-174],[51,-174],[77,-158],[-53,-151]);
    polygon(ctx, high, [-38,-175],[49,-175],[67,-168],[-43,-164]);
    polygon(ctx, gradient(ctx, -150, -119, '#26314b', '#4f425a'), [-59,-148],[60,-153],[75,-123],[-65,-117]);
    polygon(ctx, '#ffc19c70', [-55,-146],[-15,-148],[-32,-121],[-60,-119]);
    polygon(ctx, '#f8e5d97a', [-2,-149],[7,-150],[-9,-122],[-20,-121]);
    polygon(ctx, dark, [60,-153],[78,-158],[91,-127],[75,-123]);
    polygon(ctx, light, [-101,-84],[-67,-115],[74,-120],[111,-83],[82,-77],[-85,-76]);
    polygon(ctx, '#382636', [-72,-105],[70,-110],[87,-86],[-89,-83]);
    polygon(ctx, '#674251', [-67,-101],[67,-104],[76,-92],[-78,-89]);
    for (let i = -53; i <= 60; i += 17) {
      polygon(ctx, '#2b2233', [i,-102],[i+6,-102],[i+8,-91],[i+1,-91]);
    }
    polygon(ctx, gradient(ctx, -85, -35, light, metal), [-102,-81],[-84,-75],[83,-77],[113,-84],[111,-47],[84,-33],[-99,-44]);
    polygon(ctx, dark, [83,-76],[113,-84],[111,-47],[84,-33]);
    polygon(ctx, high, [-96,-79],[-85,-75],[82,-77],[86,-72],[-85,-70]);
    polygon(ctx, '#261c2a', [-90,-63],[75,-63],[75,-44],[-90,-48]);
    for (const tx of [-81, 52]) {
      ctx.fillStyle = boost ? '#ffb75c' : '#ff634d';
      ctx.fillRect(tx, -59, 24, 8);
      ctx.fillStyle = '#ffcb98';
      ctx.fillRect(tx + 2, -58, 19, 2);
    }
    ctx.fillStyle = '#ba968a';
    ctx.fillRect(-23, -57, 31, 10);
    ctx.fillStyle = '#2d2133';
    ctx.font = '900 8px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(rival ? 'RIVAL' : 'IRON', -7, -49);
    polygon(ctx, '#ae9090', [-101,-42],[83,-32],[109,-44],[106,-34],[84,-24],[-100,-35]);
    polygon(ctx, '#45313f', [-90,-34],[78,-24],[76,-14],[-83,-17]);
    if (hero) {
      for (const lamp of [-42, -19, 4, 27, 50]) {
        ctx.fillStyle = '#372330';
        ctx.fillRect(lamp - 6, -185, 12, 12);
        ctx.fillStyle = '#ffd28d';
        ctx.fillRect(lamp - 4, -183, 8, 6);
        ctx.fillStyle = '#fff1be';
        ctx.fillRect(lamp - 3, -182, 6, 2);
      }
    }
    ctx.restore();
  }

  prop(type, x, y, scale) {
    if (type === 'rival') {
      this.truck(x, y, scale * .57, { rival: true, pulse: this.travel % 9 });
      return;
    }
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ellipse(ctx, '#1f14238f', 2, 0, 64, 11);
    if (type === 'crate') {
      polygon(ctx, '#eab375', [-43,-62],[-21,-79],[58,-76],[42,-61]);
      polygon(ctx, '#744044', [42,-62],[58,-77],[58,-17],[42,-2]);
      polygon(ctx, gradient(ctx, -62, 0, '#cb894f', '#94513d'), [-43,-62],[42,-62],[42,-2],[-43,-2]);
      ctx.strokeStyle = '#f9bf73';
      ctx.lineWidth = 5;
      ctx.strokeRect(-39, -58, 76, 52);
      polygon(ctx, '#e6a45c', [-38,-10],[-32,-6],[36,-51],[36,-58]);
      ctx.fillStyle = '#ffd59a';
      ctx.fillRect(-38, -57, 74, 2);
    } else {
      ctx.fillStyle = '#3c2931';
      ctx.fillRect(-40, -42, 9, 42);
      ctx.fillRect(31, -42, 9, 42);
      polygon(ctx, '#f79c6c', [-60,-48],[-49,-57],[66,-57],[56,-48]);
      ctx.fillStyle = '#5c3442';
      ctx.fillRect(-60, -48, 116, 29);
      for (let i = 0; i < 5; i++) {
        const lx = -58 + i * 23;
        polygon(ctx, '#ff9e64', [lx,-46],[lx+13,-46],[lx+20,-21],[lx+7,-21]);
      }
      ctx.fillStyle = '#ffe29d';
      ctx.fillRect(-57, -49, 111, 2);
    }
    ctx.restore();
  }

  effects(dt, boost) {
    const { ctx } = this;
    if (boost) {
      ctx.strokeStyle = '#ffd7a889';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 18; i++) {
        const side = i % 2 ? 1 : -1;
        const p = wrap(this.travel * .052 + i * .137, 1);
        const x = this.center + side * (390 + i * 24) * p;
        const y = Y + p * (470 - i * 13);
        ctx.moveTo(x, y);
        ctx.lineTo(x + side * 68 * p, y + p * 43);
      }
      ctx.stroke();
    }
    for (const part of this.particles) {
      part.life -= dt;
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.vy += 340 * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, part.life * 4));
      ctx.fillStyle = part.color;
      ctx.fillRect(part.x, part.y, part.size * 1.7, part.size);
    }
    this.particles = this.particles.filter(part => part.life > 0);
    for (const pop of this.popups) {
      pop.life -= dt;
      pop.y -= 42 * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, pop.life * 3));
      ctx.textAlign = 'center';
      ctx.shadowColor = '#211421';
      ctx.shadowBlur = 9;
      ctx.fillStyle = pop.color;
      ctx.font = 'italic 900 36px system-ui';
      ctx.fillText(pop.popup, pop.x, pop.y);
      ctx.font = '900 14px system-ui';
      ctx.fillText(pop.label, pop.x, pop.y + 21);
      ctx.shadowBlur = 0;
    }
    this.popups = this.popups.filter(pop => pop.life > 0);
    ctx.globalAlpha = 1;
  }

  draw(game, time, dt) {
    const { ctx, canvas } = this;
    const title = game.phase === 'ready';
    this.travel = title ? time * 23 : game.z;
    this.center = title ? 846 : 640;
    this.vanish = title ? 919 : 650;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    this.sky();
    ctx.save();
    this.shake = Math.max(0, this.shake - dt * 37);
    if (this.shake > 0) ctx.translate(Math.sin(time * 98) * this.shake, Math.cos(time * 119) * this.shake * .45);
    this.road(title ? Infinity : game.stage.length - game.z);
    this.scenery();
    const objects = title ? [
      { type: 'rival', lane: .48, z: 38 + Math.sin(time) * 3 },
      { type: 'rival', lane: -.42, z: 78 },
      { type: 'crate', lane: -.86, z: 24 },
      { type: 'barrier', lane: 1, z: 18 },
    ] : game.objects.filter(object => !object.spent && object.z >= game.z && object.z < game.z + DEPTH)
      .map(object => ({ type: object.type, lane: objectLane(object), z: object.z - game.z }))
      .sort((first, second) => second.z - first.z);
    for (const object of objects) {
      const { x, y, scale } = this.project(object.z, object.lane);
      this.prop(object.type, x, y, scale);
    }

    const boost = game.boostTime > 0 && game.phase === 'playing';
    const { x, y } = this.project(0, title ? Math.sin(time * 1.15) * .13 : game.x);
    const pulse = Math.sin(this.travel * .44) * 3;
    ctx.save();
    ctx.globalAlpha = .28;
    for (let i = 0; i < 13; i++) {
      const wave = wrap(this.travel * .11 + i / 13, 1);
      const side = i % 2 ? -1 : 1;
      ellipse(ctx, i % 3 ? '#dd8b68' : '#ffe1ae', x + side * (78 + wave * 111), y + wave * 83, 6 + wave * 26, 2 + wave * 4);
    }
    ctx.restore();
    this.truck(x, y + pulse * .48 + (title ? 29 : 0), title ? 1.42 : .89, {
      boost, pulse, lean: title ? Math.sin(time * 1.15) * .55 : game.lane - game.x, hero: true,
    });
    this.effects(dt, boost);
    ctx.restore();
    this.flash = Math.max(0, this.flash - dt * 1.8);
    if (this.flash > 0) {
      ctx.globalAlpha = this.flash;
      ctx.fillStyle = OBJECTS.barrier.color;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  }
}
