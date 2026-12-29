import { TREASURES, trayPoint, VIEW } from './config.js';

const TAU = Math.PI * 2;
const mix = (from, to, t) => from + (to - from) * t;
const clamp = value => Math.max(0, Math.min(1, value));

function ramp(ctx, x, y, endX, endY, ...colors) {
  const gradient = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function rounded(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function ellipse(ctx, x, y, rx, ry, fill, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function polygon(ctx, points, fill) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function sparkle(ctx, x, y, size, fill) {
  polygon(ctx, [[x, y-size], [x+size*.23, y-size*.22], [x+size*.75, y], [x+size*.23, y+size*.22],
    [x, y+size], [x-size*.23, y+size*.22], [x-size*.75, y], [x-size*.23, y-size*.22]], fill);
}

function jewel(ctx, kind) {
  const [light, middle, dark] = TREASURES[kind].colors;
  const glaze = ramp(ctx, -12, -19, 12, 22, light, middle, dark);
  ellipse(ctx, 1, 16, 17, 5, '#080f124a');
  switch (kind) {
    case 'a':
      polygon(ctx, [[0,-22],[16,-11],[18,8],[0,21],[-18,8],[-16,-11]], glaze);
      polygon(ctx, [[0,-22],[-16,-11],[-6,-5],[7,-9]], light);
      polygon(ctx, [[7,-9],[16,-11],[18,8],[0,21],[5,6]], dark);
      polygon(ctx, [[-6,-5],[7,-9],[5,6],[-8,11]], middle);
      break;
    case 'b':
      ellipse(ctx, 0, 1, 20, 19, glaze);
      ellipse(ctx, 0, 0, 16, 15, light);
      ellipse(ctx, 0, 0, 13, 12, middle);
      for (let i = 0; i < 7; i++) {
        ctx.save();
        ctx.rotate(i * TAU / 7);
        polygon(ctx, [[0,0],[-3,-9],[3,-9]], '#fff1c579');
        ctx.restore();
      }
      ellipse(ctx, 0, 0, 2.5, 2.5, light);
      break;
    case 'c':
      ctx.beginPath();
      ctx.moveTo(-16, 16);
      ctx.bezierCurveTo(-26,-5,-6,-22,18,-19);
      ctx.bezierCurveTo(23,2,6,25,-16,16);
      ctx.fillStyle = glaze;
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-16,16);
      ctx.quadraticCurveTo(4,4,14,-13);
      ctx.moveTo(-3,6);
      ctx.lineTo(-6,-5);
      ctx.moveTo(3,0);
      ctx.lineTo(11,1);
      ctx.strokeStyle = light;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      break;
    case 'd':
      rounded(ctx, -16, -19, 32, 38, 9, glaze);
      rounded(ctx, -12, -15, 24, 30, 7, ramp(ctx, 0, -15, 0, 15, '#e1fff469', '#4bdabb13'), '#d0fff174');
      ellipse(ctx, 6, 8, 3.5, 3.5, '#c7ffedab');
      ellipse(ctx, 1, 1, 2, 2, '#c7ffed83');
      break;
    case 'e':
      polygon(ctx, [[0,-23],[19,-5],[11,18],[-11,18],[-19,-5]], glaze);
      polygon(ctx, [[0,-23],[-7,-4],[7,5],[19,-5]], light);
      polygon(ctx, [[7,5],[19,-5],[11,18],[-11,18]], dark);
      polygon(ctx, [[-7,-4],[7,5],[-11,18],[-19,-5]], middle);
      break;
    case 'f':
      ctx.beginPath();
      ctx.moveTo(-18,-9);
      ctx.bezierCurveTo(-18,-22,19,-21,19,-7);
      ctx.quadraticCurveTo(18,8,7,16);
      ctx.quadraticCurveTo(0,22,-7,16);
      ctx.quadraticCurveTo(-18,5,-18,-9);
      ctx.fillStyle = glaze;
      ctx.fill();
      ctx.beginPath();
      for (const x of [-12, -5, 3, 11]) {
        ctx.moveTo(x, -12);
        ctx.quadraticCurveTo(x, 6, x / 3, 13);
      }
      ctx.strokeStyle = '#9c62717b';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ellipse(ctx, 0, 9, 6, 6, '#fff3e3');
      break;
    case 'g':
      ctx.beginPath();
      ctx.moveTo(0,-21);
      ctx.bezierCurveTo(6,-10,19,-10,19,4);
      ctx.bezierCurveTo(19,26,-19,26,-19,4);
      ctx.bezierCurveTo(-19,-8,-7,-11,0,-21);
      ctx.fillStyle = glaze;
      ctx.fill();
      ellipse(ctx, 0, 5, 12, 11, '#e89aab');
      for (const [x,y] of [[0,1],[-5,1],[5,2],[-7,6],[1,6],[6,8],[-3,10],[2,13]]) ellipse(ctx, x, y, 1.25, 1.75, light);
      break;
    case 'h':
      polygon(ctx, [[-14,-13],[-3,-23],[9,-20],[18,-3],[12,14],[-3,21],[-17,12]], glaze);
      polygon(ctx, [[-3,-23],[2,-9],[-3,21],[-17,12],[-14,-13]], middle);
      polygon(ctx, [[-3,-23],[2,-9],[18,-3],[9,-20]], light);
      polygon(ctx, [[2,-9],[18,-3],[12,14],[-3,21]], dark);
      break;
  }
  ellipse(ctx, -8, -10, 5, 1.9, '#ffffffbb', -.54);
  ellipse(ctx, -12, -6, 1.6, 1.2, '#ffffff82', -.54);
}

function tile(ctx, x, y, kind, size = 1, angle = 0) {
  const [light, middle, dark] = TREASURES[kind].colors;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size);
  rounded(ctx, -30, -25, 60, 61, 16, '#0e201b88');
  rounded(ctx, -29, -26, 58, 58, 15, dark);
  rounded(ctx, -29, -29, 58, 55, 15, ramp(ctx, -22, -29, 22, 28, light, middle, dark), light);
  rounded(ctx, -25, -25, 50, 48, 12, ramp(ctx, 0, -26, 0, 24, '#fff8e090', '#fff1d437'), '#fff6df64');
  jewel(ctx, kind);
  ctx.restore();
}

function surface(ctx, x, y, width, height, radius) {
  ctx.save();
  ctx.shadowColor = '#071713ba';
  ctx.shadowBlur = 23;
  ctx.shadowOffsetY = 11;
  rounded(ctx, x, y + 4, width, height, radius, '#102923');
  ctx.restore();
  rounded(ctx, x, y, width, height, radius, ramp(ctx, x, y, x+width, y+height, '#668477', '#2b5147', '#213b35'), '#a4b09a');
  rounded(ctx, x+8, y+8, width-16, height-16, radius-6, ramp(ctx, x, y, x+width, y+height, '#183931', '#416257', '#2b4b40'), '#142e2a');
}

function well(ctx, x, y) {
  rounded(ctx, x-31, y-31, 62, 62, 16, ramp(ctx, x, y-31, x, y+31, '#18302b', '#29473e'), '#81917c70');
}

const DISPLAY = [
  { x: 98, y: 204, kind: 'c', size: .88, angle: -.29 },
  { x: 276, y: 173, kind: 'd', size: .84, angle: .26 },
  { x: 291, y: 257, kind: 'f', size: .85, angle: -.25 },
  { x: 123, y: 278, kind: 'a', size: .77, angle: .17 },
  { x: 195, y: 216, kind: 'b', size: 1.65, angle: -.09 },
];

export class Renderer {
  constructor(canvas, reduced) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = document.createElement('canvas');
    this.image = new Image();
    this.image.onload = () => this.paintBackground();
    this.image.src = './assets/bg.jpg';
    this.time = 0;
    this.reduced = reduced;
    this.clearEffects();
    this.resize();
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    if (!this.width || !this.height) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.scale = Math.min(this.width / VIEW.width, this.height / VIEW.height);
    this.left = (this.width - VIEW.width * this.scale) / 2;
    this.top = (this.height - VIEW.height * this.scale) / 2;
    this.paintBackground();
  }

  paintBackground() {
    const { width, height, background, image } = this;
    if (!width || !height) return;
    background.width = width;
    background.height = height;
    const ctx = background.getContext('2d', { alpha: false });
    ctx.fillStyle = ramp(ctx, 0, 0, width, height, '#5e6851', '#21443c', '#122823');
    ctx.fillRect(0, 0, width, height);
    if (image.naturalWidth) {
      const fit = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * fit;
      const h = image.naturalHeight * fit;
      ctx.drawImage(image, (width-w)/2, (height-h)/2, w, h);
    }
    ctx.fillStyle = ramp(ctx, 0, 0, width*.42, height, '#0c2725de', '#18342bb8', '#0d2724ed');
    ctx.fillRect(0, 0, width, height);
    const halo = ctx.createRadialGradient(width*.5, height*.36, 0, width*.5, height*.36, Math.max(width*.47, height*.53));
    halo.addColorStop(0, '#e0a35127');
    halo.addColorStop(.55, '#18332b05');
    halo.addColorStop(1, '#081d1cc4');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);
  }

  point(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: (clientX - rect.left - this.left) / this.scale, y: (clientY - rect.top - this.top) / this.scale };
  }

  clearEffects() {
    this.flights = [];
    this.bursts = [];
    this.pops = [];
    this.shake = 0;
  }

  react(event) {
    if (event.type === 'start') this.clearEffects();
    if (event.type === 'pick' || event.type === 'undo') this.flights.push({ ...event, age: 0, duration: .21 });
    if (event.type !== 'match') return;
    this.flights = this.flights.filter(flight => flight.point.x !== event.point.x || flight.type !== 'pick');
    this.flights.push({ ...event, age: 0, duration: this.reduced ? .04 : .17 });
  }

  burst(event) {
    const { point, kind, points, combo, cleared } = event;
    const [light, middle] = TREASURES[kind].colors;
    this.shake = this.reduced ? 0 : cleared ? .25 : .13;
    this.pops.push({ ...point, age: 0, text: combo > 1 ? `+${points}  ·  ${combo}× combo` : `+${points}` });
    const count = this.reduced ? 5 : cleared ? 32 : 16;
    for (let i = 0; i < count; i++) {
      const angle = Math.random()*TAU;
      const speed = 42 + Math.random()*(cleared ? 210 : 135);
      this.bursts.push({ x: point.x, y: point.y, vx: Math.cos(angle)*speed, vy: Math.sin(angle)*speed-45,
        size: 1.5+Math.random()*4, life: .35+Math.random()*.4, color: i%2 ? light : middle });
    }
  }

  update(dt, paused) {
    this.time += dt;
    if (paused) return;
    this.shake = Math.max(0, this.shake - dt);
    for (const flight of this.flights) {
      flight.age += this.reduced && flight.type !== 'match' ? flight.duration : dt;
      if (flight.type === 'match' && flight.age >= flight.duration) this.burst(flight);
    }
    this.flights = this.flights.filter(flight => flight.age < flight.duration);
    for (const particle of this.bursts) {
      particle.x += particle.vx*dt;
      particle.y += particle.vy*dt;
      particle.vy += 210*dt;
      particle.life -= dt;
    }
    this.bursts = this.bursts.filter(particle => particle.life > 0);
    for (const pop of this.pops) pop.age += dt;
    this.pops = this.pops.filter(pop => pop.age < .95);
  }

  draw(game, focusId) {
    const { ctx, dpr, width, height, scale, left, top, time } = this;
    if (!width || !height) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(this.background, 0, 0, width, height);
    ctx.translate(left, top);
    ctx.scale(scale, scale);
    this.ambient();
    if (game.phase === 'title') {
      this.display();
      return;
    }
    ctx.save();
    ctx.translate(Math.sin(time*96)*this.shake*18, Math.cos(time*83)*this.shake*9);
    this.board(game, focusId);
    this.sortingTray(game);
    this.effects();
    ctx.restore();
  }

  ambient() {
    const { ctx, time } = this;
    for (let i = 0; i < 21; i++) {
      const x = 12 + (i*79)%366;
      const y = this.reduced ? 82 + (i*43)%590 : 82 + ((i*43 + time*8)%590);
      ctx.globalAlpha = .17 + .26*(.5 + .5*Math.sin(i*2 + time*.9));
      ellipse(ctx, x, y, i%3 ? 1.1 : 2, i%3 ? 1.1 : 2, '#fada9b');
    }
    ctx.globalAlpha = 1;
  }

  display() {
    const { ctx, time } = this;
    const halo = ctx.createRadialGradient(195, 214, 25, 195, 214, 150);
    halo.addColorStop(0, '#f0c37e55');
    halo.addColorStop(1, '#f0c37e00');
    ellipse(ctx, 195, 214, 150, 139, halo);
    for (const radius of [89, 109, 129]) {
      ctx.beginPath();
      ctx.ellipse(195, 220, radius, radius*.77, -.23, 0, TAU);
      ctx.strokeStyle = radius === 109 ? '#e9c48987' : '#e9c48945';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    for (const [i, item] of DISPLAY.entries()) {
      const bob = this.reduced ? 0 : Math.sin(time*1.8+i*1.5)*5;
      tile(ctx, item.x, item.y+bob, item.kind, item.size, item.angle);
    }
    for (const [i, [x,y,size]] of [[72,146,9], [317,211,11], [203,121,9], [230,299,8], [70,246,4], [267,124,4]].entries()) {
      ctx.globalAlpha = this.reduced ? .8 : .73 + Math.sin(time*2+i)*.25;
      sparkle(ctx, x, y, size, '#ffe0a0');
    }
    ctx.globalAlpha = 1;
  }

  board(game, focusId) {
    const { ctx } = this;
    surface(ctx, 22, 174, 346, 373, 28);
    ctx.beginPath();
    for (let y = 199; y < 522; y += 13) {
      for (let x = 47; x <= 344; x += 13) ctx.rect(x + (y % 2 ? 4 : 0), y, 1, 1);
    }
    ctx.fillStyle = '#c4d6ae27';
    ctx.fill();
    for (const x of [39, 351]) for (const y of [191, 530]) {
      ellipse(ctx, x, y+1, 3.7, 3.7, '#18342e');
      ellipse(ctx, x, y, 2.4, 2.4, '#c2b789');
    }
    rounded(ctx, 66, 522, 258, 4, 2, '#182f2b');
    const progress = (game.total-game.remaining)/game.total;
    if (progress) rounded(ctx, 66, 522, 258*progress, 4, 2, '#efc77b');
    for (const cell of game.cells) {
      const { x, y, stack, depth, held } = cell;
      const kind = stack[depth];
      const layers = stack.length-depth;
      well(ctx, x, y);
      if (kind) {
        for (let i = layers-1; i > 0; i--) {
          rounded(ctx, x-26, y-22+i*5, 52, 51, 13, '#b69c74', '#e0c7a5');
        }
        if (held && layers > 1) {
          rounded(ctx, x-26, y-26, 52, 51, 13, '#4a5a4a', '#879483');
          sparkle(ctx, x, y, 8, '#aeb398');
        }
        if (!held) {
          tile(ctx, x, y, kind);
          if (layers > 1) {
            ellipse(ctx, x+24, y-23, 9, 9, '#ffe7ae');
            ctx.fillStyle = '#294339';
            ctx.font = '800 10px system-ui';
            ctx.textAlign = 'center';
            ctx.fillText(layers, x+24, y-19.5);
          }
        }
      }
      if (focusId === cell.id) {
        ctx.lineWidth = 2.5;
        rounded(ctx, x-34, y-34, 68, 68, 18, null, '#fff1af');
        ctx.lineWidth = 1;
      }
    }
  }

  sortingTray(game) {
    const { ctx } = this;
    surface(ctx, 22, 610, 346, 76, 23);
    game.tray.forEach((cell, index) => {
      const { x, y } = trayPoint(index, game.stage.slots);
      well(ctx, x, y);
      if (cell && !this.flights.some(flight => flight.type === 'pick' && flight.id === cell.id)) {
        tile(ctx, x, y, cell.stack[cell.depth], .86);
      } else {
        sparkle(ctx, x, y, 6, '#698679');
      }
    });
  }

  effects() {
    const { ctx } = this;
    for (const flight of this.flights) {
      const t = clamp(flight.age / flight.duration);
      const ease = 1 - (1-t)**3;
      const x = mix(flight.from.x, flight.point.x, ease);
      const y = mix(flight.from.y, flight.point.y, ease) - Math.sin(t*Math.PI)*26;
      if (flight.type === 'match') tile(ctx, flight.point.x, flight.point.y, flight.kind, .86 + t*.08);
      tile(ctx, x, y, flight.kind, mix(.97,.84,t), Math.sin(t*Math.PI)*.16);
    }
    for (const particle of this.bursts) {
      ctx.globalAlpha = clamp(particle.life*2.8);
      sparkle(ctx, particle.x, particle.y, particle.size, particle.color);
    }
    ctx.textAlign = 'center';
    ctx.font = '800 17px system-ui';
    ctx.lineWidth = 4;
    for (const pop of this.pops) {
      ctx.globalAlpha = clamp((.95-pop.age)*3);
      const y = pop.y-27-(this.reduced ? 0 : pop.age*57);
      const x = Math.max(83, Math.min(307, pop.x));
      ctx.strokeStyle = '#18342d';
      ctx.fillStyle = '#ffe4a1';
      ctx.strokeText(pop.text, x, y);
      ctx.fillText(pop.text, x, y);
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
  }
}
