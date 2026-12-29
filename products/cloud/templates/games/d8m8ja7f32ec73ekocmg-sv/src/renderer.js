import { HEROES, PALETTES, WORLD } from './config.js';

const wrap = (n, range) => ((n % range) + range) % range;
const noise = seed => wrap(Math.sin(seed * 127.1 + 16.2) * 43758.54, 1);

function ready(image) {
  return image?.complete && image.naturalWidth > 0;
}

function cover(ctx, image, x, y, w, h) {
  const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
  const sw = w / scale, sh = h / scale;
  ctx.drawImage(image, (image.naturalWidth - sw) / 2, (image.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}

function gradient(ctx, y, h, colors) {
  const paint = ctx.createLinearGradient(0, y, 0, y + h);
  colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
  return paint;
}

function box(ctx, x, y, w, h, r, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

function polygon(ctx, points, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  points.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
  ctx.closePath();
  ctx.fill();
}

function limb(ctx, points, color, width) {
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  points.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
  ctx.stroke();
}

export class TrailRenderer {
  constructor(canvas, portraits) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.portraits = portraits;
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.particles = [];
    this.labels = [];
    this.shake = 0;
    this.flash = 0;
    this.clock = 0;
    this.dustClock = 0;
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.height = Math.max(1, height * WORLD.width / Math.max(width, 1));
    this.baseline = Math.floor(this.height * WORLD.ground);
  }

  get ground() { return this.baseline; }

  burst(x, y, color, count, force) {
    if (this.reduced.matches) count = Math.min(count, 5);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = force * (.35 + Math.random() * .65);
      const life = .27 + Math.random() * .38;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 18,
        life, max: life, color, size: 1 + Math.random() * 3 });
    }
  }

  event(event, game) {
    const x = WORLD.runnerX, y = Math.floor(this.height * WORLD.ground) - game.run.height;
    const hero = HEROES[game.heroIndex];
    if (event.type === 'start') {
      this.particles.length = this.labels.length = 0;
      this.shake = this.flash = this.dustClock = 0;
    } else if (event.type === 'clear') {
      this.burst(x + 18, y - 15, '#e8ff94', 11, 105);
      this.labels.push({ y: y - 64, life: .85, text: `+${event.points}`, combo: event.combo });
    } else if (event.type === 'gameover') {
      this.burst(x + 17, y - 27, '#ffc270', 24, 242);
      this.shake = .28;
      this.flash = .22;
    } else if (event.type === 'victory') {
      for (let i = 0; i < 5; i++) this.burst(45 + i * 73, this.ground - 135 - noise(i) * 90, HEROES[i].color, 12, 245);
    } else {
      const color = event.air ? hero.color : '#d3ebae';
      this.burst(x - 8, y, color, event.air ? 13 : 7, event.type === 'slide' ? 90 : 58);
      if (event.air) this.labels.push({ y: y - 67, life: .65, text: 'DOUBLE JUMP' });
    }
  }

  advance(dt, game) {
    if (game.phase === 'paused') return;
    this.clock += dt;
    this.shake = Math.max(0, this.shake - dt);
    this.flash = Math.max(0, this.flash - dt);
    if (game.phase === 'playing' && game.run.height === 0) {
      this.dustClock += dt;
      if (this.dustClock > (game.run.slide ? .045 : .105)) {
        this.dustClock = 0;
        this.burst(WORLD.runnerX - 13, this.ground - 2, '#e0d694', 2, 43);
      }
    }
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 110 * dt;
    }
    for (const label of this.labels) {
      label.life -= dt;
      label.y -= 29 * dt;
    }
    this.particles = this.particles.filter(p => p.life > 0);
    this.labels = this.labels.filter(label => label.life > 0);
  }

  draw(dt, game) {
    const idle = game.phase === 'title';
    this.baseline = Math.floor(this.height * (idle ? .593 : WORLD.ground));
    this.advance(dt, game);
    const ctx = this.ctx, w = WORLD.width, h = this.height, floor = this.ground;
    const palette = PALETTES[game.stage.palette];
    const scroll = idle ? this.clock * 29 : game.run.distance;
    ctx.setTransform(this.canvas.width / w, 0, 0, this.canvas.height / h, 0, 0);
    this.landscape(scroll, palette);
    ctx.save();
    if (this.shake > 0 && !this.reduced.matches) {
      const strength = this.shake * 24;
      ctx.translate(Math.sin(this.clock * 86) * strength, Math.cos(this.clock * 65) * strength * .45);
    }
    this.terrain(scroll, palette);
    if (idle) {
      this.obstacle({ type: 'log', width: 41 }, 244, floor);
      this.obstacle({ type: 'gate', width: 44 }, 322, floor);
    } else {
      this.finishLine(game.run.finish - game.run.distance + WORLD.runnerX);
      const cue = game.run.obstacles.find(obstacle => !obstacle.passed);
      for (const obstacle of game.run.obstacles) {
        const x = WORLD.runnerX + obstacle.at - game.run.distance;
        if (x > -75 && x < w + 40) {
          this.obstacle(obstacle, x, floor);
          if (obstacle === cue && game.phase === 'playing') this.cue(obstacle, x, floor);
        }
      }
    }
    const heroX = idle ? w * .38 : WORLD.runnerX;
    this.hero(heroX, floor, game, scroll);
    this.effects();
    ctx.restore();
    if (this.flash > 0 && !this.reduced.matches) {
      ctx.fillStyle = `rgba(255,190,105,${this.flash * .62})`;
      ctx.fillRect(0, 0, w, h);
    }
  }

  landscape(scroll, palette) {
    const ctx = this.ctx, w = WORLD.width, h = this.height, ground = this.ground;
    ctx.fillStyle = gradient(ctx, 0, h, [palette.sky, '#f6e8b7', palette.ridge]);
    ctx.fillRect(0, 0, w, h);
    if (ready(this.background)) {
      const sway = Math.sin(scroll * .0017) * 9;
      cover(ctx, this.background, -12 + sway, -h * .12, w + 24, h * 1.06);
    } else {
      ellipse(ctx, w * .73, h * .19, 49, 49, '#fff1bc');
      polygon(ctx, [[0, h*.48],[62,h*.26],[121,h*.39],[193,h*.22],[278,h*.43],[337,h*.30],[w,h*.43],[w,ground],[0,ground]], '#759b91');
      polygon(ctx, [[0,h*.56],[89,h*.4],[141,h*.5],[239,h*.34],[w,h*.57],[w,ground],[0,ground]], palette.ridge);
    }
    ctx.globalAlpha = .20;
    ctx.fillStyle = palette.tint;
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 1;
    const haze = ctx.createRadialGradient(w * .72, h * .33, 9, w * .72, h * .33, h * .54);
    haze.addColorStop(0, '#fff0aa43');
    haze.addColorStop(.55, '#779d7330');
    haze.addColorStop(1, '#0a304971');
    ctx.fillStyle = haze;
    ctx.fillRect(0, 0, w, h);

    for (let band = 0; band < 2; band++) {
      const y = ground - 48 + band * 37;
      const offset = scroll * (.17 + band * .14);
      const shift = Math.floor(offset / 31);
      ctx.globalAlpha = band === 0 ? .43 : .67;
      for (let i = -1; i <= 14; i++) {
        const seed = i + shift + band * 313;
        const x = i * 31 - wrap(offset, 31);
        const base = y + noise(seed + 12) * 15;
        const size = 17 + noise(seed) * (26 + band * 14);
        this.pine(x, base, size, band ? palette.woods : palette.ridge);
      }
      ctx.globalAlpha = 1;
    }
    for (let i = 0; i < 17; i++) {
      const x = wrap(noise(i + 180) * w - scroll * (.12 + noise(i) * .15), w);
      const y = h * (.19 + noise(i + 32) * .53) + Math.sin(this.clock * (1 + noise(i)) + i) * 7;
      const alpha = .32 + Math.sin(this.clock * 1.8 + i) * .22;
      ctx.globalAlpha = alpha;
      ellipse(ctx, x, y, 2.8, 2.8, '#ffffb741');
      ellipse(ctx, x, y, 1.1, 1.1, '#fffbd2');
    }
    ctx.globalAlpha = 1;
  }

  pine(x, y, size, color) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.fillRect(x - 1.6, y - size * .42, 3.2, size * .65);
    for (let j = 0; j < 3; j++) {
      const tip = y - size + j * size * .21, reach = size * (.22 + j * .045);
      polygon(ctx, [[x,tip],[x+reach,tip+size*.49],[x+3,tip+size*.46],[x-reach,tip+size*.49]], color);
    }
  }

  terrain(scroll, p) {
    const ctx = this.ctx, floor = this.ground, w = WORLD.width;
    ctx.fillStyle = gradient(ctx, floor, this.height - floor, [p.earth, '#102b2d', '#10272c']);
    ctx.fillRect(-15, floor, w + 30, this.height - floor + 15);
    ctx.fillStyle = gradient(ctx, floor - 1, 25, [p.light, p.verge, p.earth]);
    ctx.fillRect(-15, floor - 2, w + 30, 25);
    ctx.fillStyle = '#fff4bd72';
    ctx.fillRect(-15, floor + 2, w + 30, 1.5);
    // Terrain details are seeded by world position and stay anchored as the trail scrolls.
    for (let i = -2; i < 17; i++) {
      const seed = Math.floor(scroll / 29) + i;
      const x = 29 * i - wrap(scroll, 29);
      const y = floor + 27 + noise(seed + 31) * 68;
      ellipse(ctx, x, y, 5 + noise(seed) * 12, 2 + noise(seed + 10) * 2.5, '#081c2836');
      ellipse(ctx, x + 1, y - 2, 4 + noise(seed) * 10, 1.4, '#aecdb92c');
      if (noise(seed + 11) > .24) {
        polygon(ctx, [[x-5,floor+4],[x-8,floor-7],[x-1,floor-1],[x+2,floor-13],[x+4,floor-2],[x+11,floor-7],[x+7,floor+4]], p.verge);
        if (noise(seed + 44) > .62) {
          limb(ctx, [[x + 2,floor + 2],[x + 3,floor - 12]], p.verge, 1.2);
          ellipse(ctx, x + 3, floor - 13, 2.5, 1.8, p.light);
        }
      }
    }
  }

  obstacle(obstacle, x, y) {
    const ctx = this.ctx, width = obstacle.width;
    ellipse(ctx, x + width * .53, y + 2, width * .78, 5, '#10202077');
    if (obstacle.type === 'gate') {
      const top = y - 104;
      limb(ctx, [[x + 5,top + 7],[x - 8,y]], '#28555a', 7);
      limb(ctx, [[x + 6,top + 7],[x - 7,y]], '#83bdbb', 1.5);
      limb(ctx, [[x + width - 6,top + 7],[x + width + 8,y]], '#28555a', 7);
      limb(ctx, [[x + width - 5,top + 7],[x + width + 9,y]], '#83bdbb', 1.5);
      box(ctx, x - 4, top, width + 8, 74, 8, '#17454f');
      box(ctx, x, top + 3, width, 67, 5, gradient(ctx, top + 3, 67, ['#8eece4','#419f9f','#287381']));
      box(ctx, x + 5, top + 7, width - 10, 9, 3, '#c3fcf092');
      for (let i = 0; i < 3; i++) {
        const v = x + 7 + i * 12;
        polygon(ctx, [[v,top+54],[v+6,top+54],[v+12,top+66],[v+6,top+66]], '#e7ffe2d1');
      }
      limb(ctx, [[x + 13,top + 30],[x + 22,top + 39],[x + 31,top + 30]], '#e9fff4', 3);
    } else if (obstacle.type === 'stack') {
      this.crate(x, y - 34, width, 34);
      this.crate(x + 5, y - 63, width - 10, 29);
    } else {
      box(ctx, x - 2, y - 35, width + 4, 35, 11, gradient(ctx, y - 35, 35, ['#f4bf77','#a76c46','#633e30']));
      ellipse(ctx, x + width - 8, y - 17, 11, 16, '#784933');
      ellipse(ctx, x + width - 8, y - 17, 8, 13, '#deb476');
      ellipse(ctx, x + width - 8, y - 17, 5, 9, '#ab774d');
      ellipse(ctx, x + width - 8, y - 17, 3, 6, '#e6ac68');
      limb(ctx, [[x + 4,y - 25],[x + 12,y - 27],[x + 21,y - 25]], '#ffe3a0b3', 2);
      limb(ctx, [[x + 2,y - 11],[x + 12,y - 13],[x + 19,y - 11]], '#523f2d83', 2);
    }
  }

  crate(x, y, w, h) {
    const ctx = this.ctx;
    box(ctx, x, y, w, h, 4, '#623d30');
    box(ctx, x + 2, y + 2, w - 4, h - 4, 3, gradient(ctx, y, h, ['#f9ca7d','#c17e4e','#82533a']));
    limb(ctx, [[x + 5,y + 5],[x + w - 5,y + 5]], '#ffe7a6ad', 2);
    limb(ctx, [[x + 7,y + h - 7],[x + w - 7,y + 7]], '#865538', 5);
    limb(ctx, [[x + 7,y + h - 8],[x + w - 7,y + 6]], '#ffd58d98', 2);
    ellipse(ctx, x + 6, y + 6, 1.3, 1.3, '#805239');
    ellipse(ctx, x + w - 6, y + h - 6, 1.3, 1.3, '#805239');
  }

  cue(obstacle, x, y) {
    const ctx = this.ctx, center = x + obstacle.width / 2;
    if (x < WORLD.runnerX - 6 || center > WORLD.width - 33) return;
    const text = obstacle.type === 'stack' ? 'JUMP ×2' : obstacle.call;
    const width = obstacle.type === 'stack' ? 66 : 53;
    const top = y - obstacle.top - 32 + Math.sin(this.clock * 5) * 2;
    box(ctx, center - width / 2, top, width, 21, 5, '#112e34eb');
    polygon(ctx, [[center - 4,top+20],[center+4,top+20],[center,top+25]], '#112e34eb');
    ctx.fillStyle = obstacle.type === 'gate' ? '#a5ffef' : '#fff0b6';
    ctx.textAlign = 'center';
    ctx.font = '850 10px system-ui';
    ctx.fillText(text, center, top + 14);
  }

  finishLine(x) {
    if (x > WORLD.width + 42 || x < -48) return;
    const ctx = this.ctx, y = this.ground;
    ellipse(ctx, x + 12, y, 26, 4, '#102d3290');
    limb(ctx, [[x, y], [x, y - 123]], '#caecb6', 3);
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 4; col++) {
        ctx.fillStyle = (row + col) % 2 ? '#1b4141' : '#e6fc92';
        const flagY = y - 120 + row * 9 + Math.sin(this.clock * 5 - col * .7) * 2;
        ctx.fillRect(x + col * 9, flagY, 9, 9.5);
      }
    }
  }

  hero(x, y, game, scroll) {
    const ctx = this.ctx, run = game.run, hero = HEROES[game.heroIndex];
    const lifted = run.height > 0, sliding = run.slide > 0 && !lifted;
    const gait = game.phase === 'title' ? this.clock * 12 : scroll * .07;
    const stride = Math.sin(gait), counter = Math.cos(gait);
    let bob = lifted || sliding ? 0 : -Math.abs(counter) * 3;
    if (game.phase === 'title' && !this.reduced.matches) {
      const leap = Math.min(1, wrap(this.clock + .8, 2.8) / .76);
      bob -= 20 * Math.sin(Math.PI * leap);
    }
    const scale = game.phase === 'title' ? 1.55 : 1;
    ellipse(ctx, x + 4, y + 2, sliding ? 29 : 23, 5, lifted ? '#10232841' : '#0b292a71');
    ctx.save();
    ctx.translate(x, y - run.height + bob);
    ctx.scale(scale, scale);
    if (sliding) {
      limb(ctx, [[-10,-12],[4,-8],[21,-5]], '#385766', 9);
      limb(ctx, [[15,-6],[26,-5]], '#102a34', 7);
      limb(ctx, [[-9,-14],[-17,-6],[-25,-5]], '#87a6a3', 6);
      ctx.translate(-6, -11);
      ctx.rotate(Math.PI / 2.65);
      ctx.translate(0, 25);
    } else {
      const knee = lifted ? 8 : stride * 12;
      const foot = lifted ? -12 : stride * 18;
      limb(ctx, [[0,-23],[-knee,-13],[-foot,-4 - Math.max(0, counter) * 10]], '#294854', 8);
      limb(ctx, [[0,-23],[knee,-12],[foot,-4 - Math.max(0, -counter) * 10]], '#527884', 8);
      const sole = lifted ? -8 : -4 - Math.max(0, -counter) * 10;
      limb(ctx, [[foot-1, sole],[foot+6, sole+1]], '#172f3b', 7);
      limb(ctx, [[foot, sole+2],[foot+6, sole+3]], hero.color, 1.8);
      if (lifted) ctx.rotate(-.07);
      else ctx.rotate(.14);
    }
    const arm = sliding ? -14 : lifted ? 10 : counter * 10;
    limb(ctx, [[4,-37],[-arm,-30],[-arm + 7,-33]], '#315562', 6);
    box(ctx, -15, -42, 14, 18, 4, '#264552');
    box(ctx, -14, -39, 4, 10, 2, hero.color);
    box(ctx, -10, -43, 22, 23, 7, gradient(ctx, -43, 24, [hero.color, '#568189', '#2b4a5d']));
    limb(ctx, [[-3,-42],[-4,-23]], '#244858', 3);
    limb(ctx, [[5,-36],[arm,-30],[arm + 7,-34]], '#769b9f', 6);
    ellipse(ctx, arm + 8, -34, 3.7, 3.7, hero.color);
    box(ctx, -13, -67, 33, 32, 10, '#112c3c');
    const image = this.portraits[game.heroIndex];
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-11, -65, 29, 27, 8);
    ctx.clip();
    if (ready(image)) cover(ctx, image, -11, -65, 29, 27);
    else {
      box(ctx, -11, -65, 29, 27, 8, hero.color);
      ctx.fillStyle = '#17313c';
      ctx.font = '900 17px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(hero.name[0], 3, -45);
    }
    ctx.restore();
    limb(ctx, [[-8,-63],[-4,-65],[9,-65]], '#fffdeaa4', 1.5);
    ctx.restore();
  }

  effects() {
    const ctx = this.ctx;
    for (const p of this.particles) {
      ctx.globalAlpha = Math.min(1, p.life / (p.max * .6));
      box(ctx, p.x, p.y, p.size * 1.7, p.size, p.size * .48, p.color);
    }
    ctx.textAlign = 'center';
    for (const label of this.labels) {
      ctx.globalAlpha = Math.min(1, label.life * 4);
      ctx.strokeStyle = '#172f36';
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      const x = WORLD.runnerX + 24;
      ctx.font = label.combo ? '950 22px system-ui' : '900 12px system-ui';
      ctx.fillStyle = '#f1ffac';
      ctx.strokeText(label.text, x, label.y);
      ctx.fillText(label.text, x, label.y);
      if (label.combo > 1) {
        ctx.font = '850 10px system-ui';
        ctx.strokeText(`CHAIN ×${label.combo}`, x, label.y + 13);
        ctx.fillText(`CHAIN ×${label.combo}`, x, label.y + 13);
      }
    }
    ctx.globalAlpha = 1;
  }
}
