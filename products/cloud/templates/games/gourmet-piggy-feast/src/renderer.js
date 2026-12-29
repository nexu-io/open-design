'use strict';

class FeastRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.labels = [];
    this.shake = 0;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(bounds.width * pixelRatio));
    this.canvas.height = Math.max(1, Math.round(bounds.height * pixelRatio));
  }

  gradient(y, height, stops) {
    const gradient = this.ctx.createLinearGradient(0, y, 0, y + height);
    stops.forEach((color, index) => gradient.addColorStop(index / (stops.length - 1), color));
    return gradient;
  }

  box(x, y, w, h, radius, fill, stroke, width = 2) {
    const c = this.ctx;
    c.beginPath();
    c.roundRect(x, y, w, h, radius);
    this.finish(fill, stroke, width);
  }

  oval(x, y, rx, ry, fill, stroke, width = 2, rotation = 0) {
    const c = this.ctx;
    c.beginPath();
    c.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
    this.finish(fill, stroke, width);
  }

  finish(fill, stroke, width = 2) {
    const c = this.ctx;
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
  }

  line(stroke, width, trace, fill) {
    const c = this.ctx;
    c.beginPath();
    trace(c);
    this.finish(fill, stroke, width);
  }

  diamond(x, y, size, fill) {
    this.line(null, 0, c => {
      c.moveTo(x, y - size);
      c.quadraticCurveTo(x + 1, y - 1, x + size, y);
      c.quadraticCurveTo(x + 1, y + 1, x, y + size);
      c.quadraticCurveTo(x - 1, y + 1, x - size, y);
      c.quadraticCurveTo(x - 1, y - 1, x, y - size);
    }, fill);
  }

  sky(w, h, time, title, level) {
    const c = this.ctx;
    const image = this.background;
    const { width, height } = Festival;
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * scale;
      const ih = image.naturalHeight * scale;
      c.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih);
    } else {
      c.fillStyle = this.gradient(0, h, ['#f9dfac', '#8dcfd8', '#ddedb2', '#6da986']);
      c.fillRect(0, 0, w, h);
    }
    c.setTransform(w / width, 0, 0, h / height, 0, 0);
    c.fillStyle = this.gradient(0, height, title
      ? ['#fff0c969', '#ffffed06', '#fff0d218', '#134f4798']
      : ['#174d4d56', '#fffdf347', '#fff0d224', '#144d4498']);
    c.fillRect(0, 0, width, height);
    if (!title && level >= 7) {
      c.fillStyle = this.gradient(0, height, ['#2a2e744a', '#414a7b1e', '#382f6650']);
      c.fillRect(0, 0, width, height);
    }
    for (let index = 0; index < 16; index++) {
      const x = (index * 89 + 29) % 400 + Math.sin(time * .62 + index) * 7;
      const y = (index * 73 + 170) % 600 + 40 + Math.cos(time * .83 + index) * 8;
      this.diamond(x, y, 1.5 + index % 3, index % 2 ? '#fff8c4a0' : '#ffffff70');
    }
  }

  lantern(x, y, scale, swing) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.rotate(swing);
    c.scale(scale, scale);
    this.line('#77503e', 2, p => { p.moveTo(0, -4); p.lineTo(0, 61); });
    this.oval(0, 29, 40, 39, '#ffe69d37');
    this.oval(0, 28, 26, 22, '#7c352953');
    this.oval(0, 26, 26, 22, this.gradient(4, 44, ['#ffc38b', '#ec6352', '#9f343d']), '#9f423b');
    this.oval(0, 26, 16, 21, null, '#ffd1849c', 1.3);
    this.oval(0, 26, 6, 20, null, '#ffd18478', 1.15);
    this.box(-12, 3, 24, 5, 2, '#ffe6a3', '#965447', 1);
    this.box(-12, 43, 24, 5, 2, '#ffc76c', '#965447', 1);
    this.box(-3, 53, 6, 10, 2, '#ad4741');
    c.restore();
  }

  garland(time) {
    this.line('#754d37a8', 2, c => {
      c.moveTo(-15, 7);
      c.quadraticCurveTo(190, 92, 418, 7);
    });
    const flags = ['#b84b42', '#f3b859', '#3f8e72', '#ec774d'];
    for (let index = 0; index < 11; index++) {
      const x = 15 + index * 37;
      const offset = (x - 200) / 215;
      const y = 48 - offset * offset * 38;
      this.line('#764b335a', 1, c => {
        c.moveTo(x - 7, y - 2);
        c.lineTo(x + 7, y - 2);
        c.lineTo(x + Math.sin(time * 1.8 + index) * 4, y + 13);
        c.closePath();
      }, flags[index % flags.length]);
    }
    this.lantern(37, 28, .92, Math.sin(time * 1.6) * .08);
    this.lantern(362, 28, .92, Math.sin(time * 1.6 + 2) * .08);
    this.lantern(78, 42, .51, Math.sin(time * 2 + 1) * .1);
    this.lantern(320, 42, .51, Math.sin(time * 2 + 3) * .1);
  }

  stall() {
    const c = this.ctx;
    const { jade, deepJade, gold, cream, cherry } = Festival.colors;
    this.oval(200, 693, 185, 27, '#223a3059');
    this.box(49, 403, 302, 243, 12, this.gradient(403, 243, ['#386f59', '#234e45', '#193e38']), '#693e36', 4);
    this.box(69, 421, 262, 216, 10, this.gradient(421, 216, ['#21483f', '#356154', '#173f35']), '#eab877', 3);
    this.oval(200, 498, 106, 100, '#ffc97b22');
    for (const x of [55, 335]) {
      this.box(x, 402, 12, 235, 4, this.gradient(402, 235, ['#ffdf99', '#bd764c', '#7a4b3b']));
      this.box(x + 2, 426, 2, 196, 1, '#ffcc8f8f');
    }
    this.line('#7b4137', 4, p => {
      p.moveTo(69, 340);
      p.quadraticCurveTo(200, 326, 331, 340);
      p.lineTo(370, 413);
      p.quadraticCurveTo(200, 431, 30, 413);
      p.closePath();
    }, this.gradient(337, 88, ['#ffe9b6', '#ffd18b', '#dc9567']));
    for (let index = 0; index < 9; index++) {
      const roofX = 69 + index * 29.1;
      const rimX = 31 + index * 37.55;
      const ridge = 340 - Math.sin(index / 9 * Math.PI) * 10;
      const rimY = 413 + Math.sin(index / 9 * Math.PI) * 10;
      this.line(null, 0, p => {
        p.moveTo(roofX, ridge);
        p.lineTo(roofX + 29, ridge);
        p.lineTo(rimX + 38, rimY);
        p.quadraticCurveTo(rimX + 36, rimY + 19, rimX + 19, rimY + 20);
        p.quadraticCurveTo(rimX + 2, rimY + 18, rimX, rimY);
        p.closePath();
      }, index % 2
        ? this.gradient(330, 112, ['#fff3cb', '#ffd99a', '#f7aa6c'])
        : this.gradient(330, 112, ['#ed8b72', '#ca504b', cherry]));
    }
    this.box(135, 356, 130, 34, 16, this.gradient(356, 34, [jade, deepJade]), gold, 2.5);
    c.font = '800 10px system-ui';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = cream;
    c.fillText('PIGGY’S KITCHEN', 200, 373);
    this.diamond(122, 372, 6, cream);
    this.diamond(278, 372, 6, cream);
    this.lantern(55, 437, .61, .12);
    this.lantern(346, 437, .61, -.12);
  }

  counter(y, title) {
    const { jade, gold, cream, cherry, deepJade, ink } = Festival.colors;
    const x = title ? 34 : 5;
    const w = 400 - x * 2;
    this.box(x + 8, y + 12, w - 16, 83, 13, this.gradient(y, 95, ['#712e39', cherry, '#762e39']), ink, 3);
    this.box(x + 16, y + 23, w - 32, 55, 9, this.gradient(y + 25, 58, [jade, deepJade]), gold, 2);
    this.box(x + 23, y + 28, w - 46, 45, 6, null, '#ffdc8773', 1);
    for (let index = 0; index < 5; index++) {
      const center = x + 44 + (w - 88) * index / 4;
      this.diamond(center, y + 51, index === 2 ? 13 : 5, index === 2 ? cream : gold);
      if (index === 2) this.diamond(center, y + 51, 6, '#cf6752');
    }
    this.box(x, y, w, 20, 8, this.gradient(y, 20, ['#fff0b6', '#ffce82', '#c47e53']), '#834737', 3);
    this.box(x + 8, y + 4, w - 16, 2, 1, '#fff9d8bd');
  }

  pig(x, y, scale, time, smile, facing) {
    const c = this.ctx;
    const { jade, deepJade, cream, gold, ink } = Festival.colors;
    c.save();
    c.translate(x, y);
    c.scale(scale, scale);
    c.rotate(facing * .065);
    this.oval(0, 68, 63, 12, '#162f2966');
    this.oval(0, 38, 50, 41, this.gradient(3, 76, ['#fff5d5', '#f8ddb3', '#d58e72']), ink, 3);
    this.oval(0, 52, 35, 29, this.gradient(25, 57, [jade, deepJade]), ink, 2.5);
    this.box(-17, 39, 34, 28, 7, '#fbdb94', '#173e36', 2);
    this.diamond(0, 53, 8, '#b34843');
    const skin = this.gradient(-43, 84, ['#ffe1bc', '#ffbb9d', '#e97c82']);
    for (const side of [-1, 1]) {
      this.line(ink, 3, p => {
        p.moveTo(side * 30, -19);
        p.bezierCurveTo(side * 51, -58, side * 78, -40, side * 62, -10);
        p.quadraticCurveTo(side * 55, 2, side * 45, -2);
        p.closePath();
      }, skin);
      this.oval(side * 53, -22, 10, 15, '#df777f', null, 0, side * .46);
    }
    this.oval(0, -3, 56, 46, skin, ink, 3.5);
    this.oval(-16, -34, 22, 5, '#fff3d39c', null, 0, -.28);
    this.line(ink, 2.8, p => {
      p.moveTo(-30, -4);
      p.quadraticCurveTo(-17, 32, 0, 33);
      p.quadraticCurveTo(17, 32, 30, -4);
    }, '#993e4b');
    this.oval(0, 27, 11, 4, '#ff96a0');
    this.oval(0, 9, 23, 15, this.gradient(-8, 31, ['#ffd1ad', '#f49a95', '#dc707d']), '#b75d69', 2);
    this.oval(-6, 2, 11, 3, '#ffe4c497', null, 0, -.12);
    for (const side of [-1, 1]) {
      this.oval(side * 8, 10, 3.2, 4.4, '#a05261');
      this.oval(side * 40, 12, 10, 5, '#ea7785');
      this.oval(side * 41, 11, 4.5, 1.3, '#ffc3ac');
      if (time % 4.6 > 4.45 || smile) {
        this.line(ink, 3, p => {
          p.moveTo(side * 35, -6);
          p.quadraticCurveTo(side * 28, -15, side * 21, -6);
        });
      } else {
        this.oval(side * 28, -8, 5.5, 8, '#503137');
        this.oval(side * 28 - 1.4, -10, 2, 2.3, '#fff9db');
      }
      this.line('#a35355', 2, p => {
        p.moveTo(side * 35, -21);
        p.quadraticCurveTo(side * 28, -24, side * 22, -20);
      });
      this.oval(side * 47, 51, 14, 11, skin, ink, 2.5, side * .2);
    }
    this.line(ink, 3, p => {
      p.moveTo(-32, -35);
      p.lineTo(-35, -54);
      p.bezierCurveTo(-62, -56, -60, -87, -34, -84);
      p.bezierCurveTo(-31, -104, 2, -107, 11, -88);
      p.bezierCurveTo(38, -99, 54, -75, 42, -61);
      p.quadraticCurveTo(38, -56, 34, -55);
      p.lineTo(32, -35);
      p.closePath();
    }, this.gradient(-103, 70, ['#fffdf0', cream, '#edb985']));
    this.box(-34, -53, 68, 17, 6, this.gradient(-53, 18, ['#fff3c5', '#f8d290', '#e7a771']), '#986451', 2);
    this.oval(-21, -83, 15, 5, '#ffffffa3', null, 0, -.5);
    this.diamond(0, -45, 7, '#ce6a52');
    this.diamond(0, -45, 3, gold);
    c.restore();
  }

  plate(x, y, width, rush) {
    const { jade, gold, cream, ink } = Festival.colors;
    this.oval(x, y + 5, width, 12, '#452f2f65');
    this.oval(x, y, width, 12, this.gradient(y - 11, 23, [cream, gold, '#c57d4b']), ink, 2.5);
    this.oval(x, y - 2, width - 8, 6, rush ? gold : jade, rush ? '#fff4b6' : '#fff5ce', 1.6);
  }

  food(kind, x, y, angle = 0, scale = 1) {
    const c = this.ctx;
    const { cream, ink } = Festival.colors;
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.scale(scale, scale);
    this.oval(1, 10, 19, 7, '#462d3d47');
    if (kind === 'D') {
      this.line(ink, 2, p => {
        p.moveTo(-19, 5);
        p.quadraticCurveTo(-23, -4, -13, -9);
        p.quadraticCurveTo(-9, -16, -4, -12);
        p.quadraticCurveTo(1, -19, 5, -12);
        p.quadraticCurveTo(11, -16, 13, -8);
        p.quadraticCurveTo(23, -4, 19, 7);
        p.quadraticCurveTo(11, 17, -12, 13);
        p.quadraticCurveTo(-18, 10, -19, 5);
        p.closePath();
      }, this.gradient(-16, 30, ['#fff5ca', '#ffda92', '#dd9957']));
      for (const crease of [-9, 0, 9]) {
        this.line('#b96f45', 1.4, p => {
          p.moveTo(crease + 2, -8);
          p.quadraticCurveTo(crease - 4, -5, crease - 3, 0);
        });
      }
      this.oval(-9, 4, 6, 2, '#fff8dcbe');
    } else if (kind === 'B' || kind === 'G') {
      const golden = kind === 'G';
      this.oval(0, 0, 19, 16, this.gradient(-16, 33, golden ? ['#fff9b8', '#ffcf60', '#dd872c'] : ['#fff9e0', '#ffdcb2', '#e6a185']), ink);
      this.oval(-6, -8, 8, 3, '#fffce3a8', null, 0, -.38);
      for (const fold of [-1, 0, 1]) {
        this.line('#ba754e', 1.35, p => {
          p.moveTo(0, -9);
          p.quadraticCurveTo(fold * 9, -6, fold * 10, 0);
        });
      }
      if (golden) { this.diamond(12, -11, 7, '#fff8c6'); this.diamond(-14, 5, 4, '#fff3a3'); }
    } else if (kind === 'T') {
      this.box(-17, 0, 34, 13, 4, this.gradient(0, 13, ['#ffdd92', '#c58149']), ink);
      for (const rib of [-10, -5, 0, 5, 10]) this.box(rib, 4, 1.5, 6, 0, '#9a5435a0');
      this.oval(0, -1, 18, 8, this.gradient(-9, 16, ['#ffde86', '#ef8e57']), ink, 1.7);
      this.oval(1, -6, 9, 6, this.gradient(-13, 13, ['#ffb58c', '#ed6f65', '#a83b4b']), '#a73947', 1.2);
      this.oval(-2, -8, 3.5, 1.3, '#ffe9b9');
      this.oval(5, -13, 5, 2.5, '#52966c', null, 0, -.55);
    } else if (kind === 'K') {
      c.rotate(-.8);
      this.box(-25, -2, 49, 4, 2, '#ffe4a3', '#784834', 1);
      for (const [index, px] of [-12, 0, 12].entries()) {
        this.oval(px, 0, 7, 9, this.gradient(-9, 18, index === 1
          ? ['#ffec8c', '#f3a64e', '#bc622e']
          : ['#ffab76', '#e4684d', '#9e4241']), '#823f35', 1.5);
        this.oval(px - 1, -4, 3.4, 1.5, '#ffd8a37d', null, 0, -.3);
        this.line('#9e513cd0', 1.1, p => { p.moveTo(px - 4, 2); p.lineTo(px + 4, 4); });
      }
    } else {
      this.oval(0, 0, 18, 14, this.gradient(-14, 29, ['#ac8189', '#654953', '#422f3b']), '#4b303c', 2);
      this.line(cream, 2.5, p => { p.moveTo(-5, -6); p.lineTo(5, 4); p.moveTo(5, -6); p.lineTo(-5, 4); });
      this.oval(-12, -12, 3, 2, '#ad8aa8');
    }
    c.restore();
  }

  steamer(x, y, time, kind, scale) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.scale(scale, scale);
    this.oval(0, 12, 31, 10, '#382d2866');
    this.box(-29, -2, 58, 18, 7, this.gradient(-3, 19, ['#ffcf7a', '#b47044', '#81523c']), '#734638', 2);
    this.oval(0, -2, 29, 10, this.gradient(-12, 20, ['#ffedb0', '#d5915b', '#97563d']), '#7f5140', 2);
    this.oval(0, -3, 22, 5, '#8c5d42');
    this.food(kind, -9, -8, -.16, .69);
    this.food(kind, 11, -11, .19, .65);
    for (const offset of [-12, 6, 19]) {
      const drift = Math.sin(time * 2 + offset) * 5;
      this.line('#fff5d67b', 2, p => {
        p.moveTo(offset, -25);
        p.bezierCurveTo(offset + drift, -34, offset - drift, -43, offset + drift, -51);
      });
    }
    c.restore();
  }

  splash(type, event) {
    const accent = event.color ?? (type === 'miss' ? '#ffc49f' : '#ffe38f');
    this.labels.push({ x: clamp(event.x, 83, 317), y: event.y - 35, text: event.label, age: 0, accent });
    this.shake = type === 'miss' ? 6 : type === 'rush' ? 5 : Math.min(4, (event.combo || 1) * .55);
    const count = this.reduceMotion ? 0 : type === 'rush' ? 27 : 12;
    for (let index = 0; index < count; index++) {
      const angle = -Math.PI * index / (count - 1);
      const speed = 45 + Math.random() * 135;
      this.particles.push({
        x: event.x, y: event.y - 10, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        age: 0, life: .35 + Math.random() * .37, size: 2 + Math.random() * 4,
        color: index % 3 ? accent : '#fff4c5',
      });
    }
  }

  reset() {
    this.labels = [];
    this.particles = [];
    this.shake = 0;
  }

  effects(dt) {
    const c = this.ctx;
    this.particles = this.particles.filter(particle => particle.age < particle.life);
    for (const particle of this.particles) {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 190 * dt;
      c.globalAlpha = clamp(1 - particle.age / particle.life, 0, 1);
      this.diamond(particle.x, particle.y, particle.size, particle.color);
    }
    this.labels = this.labels.filter(label => label.age < 1.05);
    for (const label of this.labels) {
      label.age += dt;
      c.globalAlpha = clamp((1.05 - label.age) * 3, 0, 1);
      c.font = '900 14px system-ui';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineJoin = 'round';
      c.lineWidth = 4;
      c.strokeStyle = '#5d3839';
      c.fillStyle = label.accent;
      const y = label.y - (this.reduceMotion ? 0 : label.age * 56);
      c.strokeText(label.text, label.x, y);
      c.fillText(label.text, label.x, y);
    }
    c.globalAlpha = 1;
  }

  draw(game, time, dt) {
    const c = this.ctx;
    const title = game.phase === 'title';
    const motion = this.reduceMotion ? 0 : time;
    this.sky(this.canvas.width, this.canvas.height, motion, title, game.level);
    c.save();
    this.shake = Math.max(0, this.shake - dt * 28);
    const shake = this.reduceMotion ? 0 : this.shake;
    c.translate(Math.sin(time * 85) * shake, Math.cos(time * 69) * shake * .42);
    c.lineJoin = 'round';
    c.lineCap = 'round';
    this.garland(motion);
    if (title) {
      this.stall();
      this.pig(200, 546 + Math.sin(motion * 2.5) * 3, 1.13, motion, false, 0);
      this.counter(612, true);
      this.steamer(91, 607, motion, 'D', 1.1);
      this.steamer(309, 607, motion + 1, 'T', 1.1);
      this.plate(200, 616, 38, false);
      this.food('G', 200, 604, .12, .92);
    } else {
      this.counter(687, false);
      for (const [index, x] of Festival.lanes.entries()) {
        this.line('#fff5cd53', 1, p => { p.moveTo(x, 164); p.lineTo(x, Festival.counter - 11); });
        this.oval(x, 167, 2.5, 2.5, '#fff1b2a0');
        this.diamond(x, Festival.counter + 15, 4, index === 2 ? '#fff4cd' : '#fff4cd98');
      }
      const lean = clamp((game.target - game.x) / 50, -1, 1);
      this.pig(game.x, 622 + Math.sin(motion * 3.2) * 1.5, .76, motion, this.labels.some(label => label.age < .22), lean);
      if (game.rush > 0) {
        const halo = c.createRadialGradient(game.x, Festival.counter, 8, game.x, Festival.counter, game.reach + 11);
        halo.addColorStop(0, '#fff1b652');
        halo.addColorStop(1, '#fff1b600');
        this.oval(game.x, Festival.counter, game.reach + 10, 36, halo, '#fff2b375', 1.5);
      }
      this.plate(game.x, Festival.counter, Festival.baseReach + game.tray * 10, game.rush > 0);
      for (const dish of game.drops) {
        if (dish.y < 151) continue;
        const glow = dish.kind === 'X' ? '#a54b6f50' : '#fff1af85';
        this.oval(dish.x, dish.y, 25, 20, glow);
        this.food(dish.kind, dish.x, dish.y, Math.sin(dish.age * 4) * .19);
      }
      this.effects(dt);
    }
    c.restore();
  }
}
