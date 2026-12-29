(() => {
  'use strict';

  const { rules, palette, enemies } = window.BulletStorm;
  const { width, height } = rules;
  const tau = 2 * Math.PI;

  function shape(ctx, fill, points, stroke, weight = 1) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = weight;
      ctx.stroke();
    }
  }

  function ellipse(ctx, x, y, rx, ry, fill) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, tau);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function ring(ctx, x, y, radius, color, line = 1, start = 0, end = tau) {
    ctx.beginPath();
    ctx.arc(x, y, radius, start, end);
    ctx.strokeStyle = color;
    ctx.lineWidth = line;
    ctx.stroke();
  }

  function steel(ctx, top, bottom, y = 18) {
    const shade = ctx.createLinearGradient(0, -y, 0, y);
    shade.addColorStop(0, top);
    shade.addColorStop(.44, bottom);
    shade.addColorStop(.52, top);
    shade.addColorStop(1, bottom);
    return shade;
  }

  function flare(ctx, x, y, radius, center, edge) {
    const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, center);
    light.addColorStop(1, edge);
    ellipse(ctx, x, y, radius, radius, light);
  }

  function operator(ctx, p, scale = 1) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(scale, scale);
    ellipse(ctx, -4, 10, 24, 12, '#050910a0');
    ctx.rotate(p.angle);
    if (p.invincible > 0) ring(ctx, 0, 0, 26, '#a4f9de88', 2, p.step, p.step + 5);
    const stride = Math.sin(p.step) * 4;
    shape(ctx, '#2a2730', [[-19, -12], [-6 + stride, -15], [2, -5], [-16, -3]], '#111c24', 2);
    shape(ctx, '#2a2730', [[-19, 12], [-6 - stride, 15], [2, 5], [-16, 3]], '#111c24', 2);
    shape(ctx, steel(ctx, '#ffdb87', '#8d4c31'), [[-13,-11], [-4,-20], [11,-17], [17,-8], [15,8], [6,19], [-8,17], [-15,8]], '#231d24', 2);
    shape(ctx, '#6f4031', [[-13,-8], [-5,-12], [-5,12], [-13,8]]);
    shape(ctx, '#ffdfa0', [[-6,-19], [10,-16], [13,-13], [0,-14]]);
    shape(ctx, '#e29854', [[-5,15], [4,13], [10,15], [6,18]]);
    shape(ctx, steel(ctx, '#ffe6b6', '#7d5140', 9), [[-7,-7], [4,-10], [14,-6], [16,2], [7,9], [-5,7]], '#292332', 1.5);
    shape(ctx, '#133341', [[7,-8], [14,-5], [15,2], [9,6], [8,1]]);
    shape(ctx, '#acffdc', [[10,-6], [14,-4], [14,0], [11,2]]);
    shape(ctx, steel(ctx, '#a0c2bf', '#42515c', 13), [[5,9], [13,7], [23,8], [26,11], [35,11], [35,15], [21,15], [17,18], [8,17]], '#18232c', 1.2);
    shape(ctx, '#ffd181', [[14,9], [23,9], [26,11], [16,11]]);
    if (p.flash > 0) {
      flare(ctx, 39, 13, 27, '#ffd580c7', '#ff7d1a00');
      shape(ctx, '#fff4b9', [[34,12], [43,8], [41,11], [55,13], [41,15], [43,18], [34,15]]);
    }
    ctx.restore();
  }

  function monster(ctx, enemy, scale = 1) {
    const { radius: r, color, dark, type, hit, cycle } = enemy;
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    ctx.scale(scale, scale);
    ellipse(ctx, -1, r * .54, r * 1.24, r * .66, '#070a1490');
    ctx.rotate(enemy.angle);
    const armor = steel(ctx, color, dark, r);
    for (const side of [-1, 1]) {
      const y = r * side;
      const kick = Math.sin(cycle + side) * r * .26;
      shape(ctx, dark, [[-r*.69,y*.42], [-r*.73+kick,y*1.2], [-r*.28,y*.9], [r*.19,y*.51]], '#1e1724', 1.3);
      shape(ctx, armor, [[-r*.20,y*.62], [r*.17,y*1.14], [r*.9+kick,y*.96], [r*.61,y*.49]], '#241825', 1.5);
    }
    const crown = type === 'boss' || type === 'brute';
    const body = [[-r,-r*.35], [-r*.54,-r*.86], [r*.25,-r*.76], [r*.81,-r*.49], [r*1.02,0], [r*.81,r*.56], [-r*.47,r*.82], [-r,r*.42]];
    shape(ctx, hit > .07 ? '#fff1d9' : armor, body, '#271b25', 1.5);
    shape(ctx, crown ? '#673149' : dark, [[-r*.85,0], [-r*.30,-r*.59], [r*.37,-r*.46], [r*.58,0], [r*.37,r*.46], [-r*.30,r*.59]]);
    if (crown || type === 'runner') {
      for (const side of [-1, 1]) {
        shape(ctx, '#fbd7ad', [[r*.2,r*side*.53], [r*.88,r*side*.75], [r*.58,r*side*.28]], '#713e4b');
      }
    } else {
      ellipse(ctx, -r*.32, 0, r*.38, r*.32, type === 'spitter' ? '#ad7bd9' : '#ff9368');
      ellipse(ctx, -r*.39, -r*.12, r*.15, r*.07, '#fff0ceaa');
    }
    for (const side of [-1, 1]) {
      const eye = type === 'spitter' ? '#edd7ff' : '#ffde86';
      ellipse(ctx, r*.53, r*side*.23, r*.28, r*.13, eye + '66');
      ellipse(ctx, r*.59, r*side*.22, r*.17, r*.064, eye);
    }
    ctx.restore();
  }

  function tracer(ctx, x, y, angle, color, length = 19) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    const shade = ctx.createLinearGradient(-length, 0, 5, 0);
    shade.addColorStop(0, color + '00');
    shade.addColorStop(.75, color);
    shade.addColorStop(1, '#fff7df');
    shape(ctx, shade, [[-length,0], [-3,-3.3], [4,-1.4], [5,0], [4,1.4], [-3,3.3]]);
    ctx.restore();
  }

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.backdrop = document.createElement('canvas');
      this.backdrop.width = width * 2;
      this.backdrop.height = height * 2;
      this.particles = [];
      this.rings = [];
      this.labels = [];
      this.shake = 0;
      this.flash = 0;
      this.time = 0;
      this.background = new Image();
      this.background.onload = () => this.paintBackdrop();
      this.background.src = './assets/bg.jpg';
      this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.paintBackdrop();
      this.resize();
      new ResizeObserver(() => this.resize()).observe(canvas);
    }

    resize() {
      const box = this.canvas.getBoundingClientRect();
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      this.canvas.width = Math.max(1, Math.round(box.width * ratio));
      this.canvas.height = Math.max(1, Math.round(box.height * ratio));
      if (Math.abs(box.width / Math.max(1, box.height) - this.aspect) < .0001) return;
      this.aspect = box.width / Math.max(1, box.height);
      this.paintBackdrop();
    }

    paintBackdrop() {
      const ctx = this.backdrop.getContext('2d');
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, '#192a39');
      sky.addColorStop(.56, '#6b5250');
      sky.addColorStop(.74, '#b5683c');
      sky.addColorStop(1, '#121923');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);
      if (this.background.naturalWidth) {
        const aspect = this.aspect || width / height;
        const sourceWidth = Math.min(this.background.naturalWidth, this.background.naturalHeight * aspect);
        const sourceHeight = sourceWidth / aspect;
        ctx.drawImage(this.background, (this.background.naturalWidth - sourceWidth) / 2,
          (this.background.naturalHeight - sourceHeight) / 2, sourceWidth, sourceHeight, 0, 0, width, height);
      }
      const edge = ctx.createRadialGradient(width / 2, height * .53, 70, width / 2, height * .54, 360);
      edge.addColorStop(0, '#0a101800');
      edge.addColorStop(1, '#07101be0');
      ctx.fillStyle = edge;
      ctx.fillRect(0, 0, width, height);
    }

    clear() {
      this.particles.length = this.rings.length = this.labels.length = 0;
      this.shake = this.flash = 0;
    }

    burst(event, count, speed, color) {
      for (let i = 0; i < count && this.particles.length < 360; i++) {
        const angle = event.angle === undefined ? Math.random() * tau : event.angle + (Math.random() - .5) * .7;
        const velocity = speed * (.25 + Math.random() * .85);
        const life = .15 + Math.random() * .42;
        this.particles.push({ x: event.x, y: event.y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity, life, max: life, color, size: 1 + Math.random() * 3 });
      }
    }

    ingest(events) {
      for (const event of events) {
        switch (event.type) {
          case 'shoot': this.burst(event, 2 + event.count, 195, palette.amber); break;
          case 'spark': this.burst(event, 5, 120, event.color); break;
          case 'pickup': this.burst(event, 6, 115, palette.mint); break;
          case 'kill':
            this.burst(event, event.boss ? 45 : 15, event.boss ? 310 : 184, event.color);
            this.burst(event, 5, 132, palette.light);
            this.labels.push({ x: event.x, y: event.y - 12, life: .88, text: event.combo >= 4 ? `+${event.points}  ×${event.combo}` : `+${event.points}`, color: event.combo >= 4 ? palette.amber : palette.light });
            if (event.boss) this.shake = 11;
            break;
          case 'damage':
            this.flash = .38;
            this.shake = 7;
            this.burst(event, 18, 220, palette.ember);
            break;
          case 'blast':
          case 'surge': {
            const color = event.type === 'surge' ? palette.mint : palette.amber;
            this.rings.push({ ...event, color, life: .53 });
            this.burst(event, 36, 295, color);
            this.shake = event.type === 'surge' ? 9 : 4;
            break;
          }
          case 'boss':
          case 'level':
            this.labels.push({ x: event.x, y: event.y, life: 1.1, text: event.type === 'boss' ? 'COMMANDER INBOUND' : 'LEVEL UP', color: palette.amber });
            break;
        }
      }
    }

    ambient(ctx) {
      for (let i = 0; i < 43; i++) {
        const x = ((i * 91.73 + this.time * (i % 4 + 2) * 6) % (width + 30)) - 15;
        const y = height - ((i * 42.83 + this.time * (9 + i % 5 * 4)) % height);
        const size = i % 6 ? 1 : 2;
        ctx.globalAlpha = .20 + .27 * (1 + Math.sin(i + this.time * 1.7));
        ellipse(ctx, x, y, size, size * .72, i % 5 ? '#f9a15f' : '#99f5ee');
      }
      ctx.globalAlpha = 1;
    }

    title(ctx, tint) {
      const t = this.time;
      const x = width * .49;
      const y = height * .567;
      flare(ctx, x, y + 25, 150, tint + '57', '#ff944600');
      ctx.save();
      ctx.translate(x, y + 35);
      ctx.scale(1, .36);
      ring(ctx, 0, 0, 115, '#f8bd7677');
      ring(ctx, 0, 0, 106, '#e3b88843', 2);
      ring(ctx, 0, 0, 96, '#f8bd76ad', 2, -t * .38, -t * .38 + 2.1);
      ring(ctx, 0, 0, 96, '#b3ffdc90', 2, -t * .38 + Math.PI, -t * .38 + Math.PI + 2.1);
      ring(ctx, 0, 0, 69, '#e3b88859');
      for (let i = 0; i < 48; i++) ring(ctx, 0, 0, 121, '#ffd1979a', i % 4 ? 1 : 3, i / 48 * tau, i / 48 * tau + .028);
      ctx.restore();
      for (let i = 0; i < 4; i++) {
        const kind = ['spitter', 'crawler', 'runner', 'brute'][i];
        const position = [[62, 384], [330, 381], [83, 473], [323, 461]][i];
        const mx = position[0] + Math.sin(t * .9 + i * 2) * 8;
        const my = position[1] + Math.cos(t * .8 + i) * 5;
        ctx.globalAlpha = i < 2 ? .70 : .96;
        monster(ctx, { ...enemies[kind], type: kind, x: mx, y: my, angle: Math.atan2(y - my, x - mx), cycle: t * 4 + i, hit: 0 }, i < 2 ? 1.08 : 1.27);
      }
      ctx.globalAlpha = 1;
      const angle = -.72 + Math.sin(t * 1.1) * .28;
      const flash = (t % .67) < .13 ? 1 : 0;
      for (let i = 0; i < 5; i++) {
        const travel = (i * 26 + t * 230) % 150;
        const offset = i % 3 - 1;
        tracer(ctx, x + 55 + travel * .75, y - 12 - travel * .48 + offset * 14, -.63, tint, 24 + i * 4);
      }
      operator(ctx, { x, y: y - 5 + Math.sin(t * 2.6) * 3, angle, step: t * 2.8, flash, invincible: 0 }, 2.58);
      for (let i = 0; i < 4; i++) {
        const px = 50 + 90 * i;
        const py = 499 + Math.sin(i * 2 + t * 2) * 9;
        this.gem(ctx, { x: px, y: py, value: 3, phase: i });
      }
    }

    gem(ctx, gem) {
      const y = gem.y + Math.sin(this.time * 4 + gem.phase) * 2.5;
      const size = gem.value > 5 ? 8 : 6;
      flare(ctx, gem.x, y, size * 2.5, '#66ffe669', '#66ffe600');
      shape(ctx, '#27c3b5', [[gem.x,y-size], [gem.x+size*.6,y-1], [gem.x,y+size], [gem.x-size*.6,y-1]]);
      shape(ctx, '#c4ffdf', [[gem.x,y-size], [gem.x,y+size], [gem.x-size*.6,y-1]]);
    }

    field(ctx, game) {
      ctx.fillStyle = '#0a1420ab';
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = game.stage.tint + '22';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let y = 32; y < height; y += 47) {
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      for (let x = 8; x < width; x += 47) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      ctx.stroke();
      for (let i = 0; i < 28; i++) {
        const x = (i * 149 + 71) % width;
        const y = (i * 183 + 97) % height;
        ellipse(ctx, x, y, 11 + i % 6, 3, '#080d171c');
        ellipse(ctx, x, y, 2, 2, '#b0d8df37');
      }
      for (const gem of game.gems) this.gem(ctx, gem);
      for (const mine of game.mines) {
        ring(ctx, mine.x, mine.y, 18 + (1 - mine.life / .53) * 19, '#f9c78a88', 1.6);
        ring(ctx, mine.x, mine.y, 8, '#fff2b4', 2);
      }
      for (const enemy of game.enemies) if (enemy.hp > 0) monster(ctx, enemy);
      for (const round of game.rounds) tracer(ctx, round.x, round.y, round.angle, palette.amber);
      for (const hazard of game.hazards) {
        tracer(ctx, hazard.x, hazard.y, hazard.angle, '#ff66b0', 13);
        ring(ctx, hazard.x, hazard.y, 6, '#ff75c1b0', 1.5);
      }
      for (const blade of game.bladePoints()) {
        const p = game.player;
        const r = Math.hypot(blade.x - p.x, blade.y - p.y);
        ring(ctx, p.x, p.y, r, '#45f2d98a', 3, blade.angle - .85, blade.angle);
        ctx.save();
        ctx.translate(blade.x, blade.y);
        ctx.rotate(blade.angle);
        shape(ctx, '#58dab9', [[-6,11], [-4,-7], [4,-15], [9,-3], [4,8]], '#afffee', 1.4);
        shape(ctx, '#cfffe7', [[-4,7], [0,-8], [4,-15], [4,3]]);
        ctx.restore();
      }
      operator(ctx, game.player);
    }

    effects(ctx, dt) {
      this.particles = this.particles.filter(particle => {
        particle.life -= dt;
        if (particle.life <= 0) return false;
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.vx *= 1 - dt * 3;
        particle.vy *= 1 - dt * 3;
        ctx.globalAlpha = Math.min(1, particle.life / particle.max);
        ellipse(ctx, particle.x, particle.y, particle.size, particle.size * .63, particle.color);
        return true;
      });
      this.rings = this.rings.filter(effect => {
        effect.life -= dt;
        if (effect.life <= 0) return false;
        ctx.globalAlpha = effect.life / .53;
        const radius = 8 + (1 - (effect.life / .53) ** 2) * effect.radius;
        ring(ctx, effect.x, effect.y, radius, effect.color, 6);
        ring(ctx, effect.x, effect.y, radius * .86, effect.color, 1.5);
        return true;
      });
      ctx.font = '900 14px system-ui';
      ctx.textAlign = 'center';
      this.labels = this.labels.filter(label => {
        label.life -= dt;
        if (label.life <= 0) return false;
        label.y -= dt * 29;
        ctx.globalAlpha = Math.min(1, label.life * 2.5);
        ctx.strokeStyle = '#111a24';
        ctx.lineWidth = 3;
        ctx.lineJoin = 'round';
        ctx.strokeText(label.text, label.x, label.y);
        ctx.fillStyle = label.color;
        ctx.fillText(label.text, label.x, label.y);
        return true;
      });
      ctx.globalAlpha = 1;
    }

    draw(game, dt, tint, joystick) {
      this.time += this.reduced ? dt * .35 : dt;
      this.shake = Math.max(0, this.shake - dt * 31);
      this.flash = Math.max(0, this.flash - dt);
      const { ctx, canvas } = this;
      ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
      ctx.drawImage(this.backdrop, 0, 0, width, height);
      this.ambient(ctx);
      if (game.phase === 'title') {
        this.title(ctx, tint);
        return;
      }
      ctx.save();
      if (this.shake && !this.reduced) ctx.translate(Math.sin(this.time * 123) * this.shake, Math.cos(this.time * 91) * this.shake * .66);
      this.field(ctx, game);
      this.effects(ctx, dt);
      ctx.restore();
      if (joystick) {
        const { x, y, dx, dy } = joystick;
        ellipse(ctx, x, y, 38, 38, '#16263061');
        ring(ctx, x, y, 38, '#e8f7e268', 1.2);
        ellipse(ctx, x + dx * 32, y + dy * 32, 13, 13, '#bcffe16e');
      }
      if (this.flash && !this.reduced) {
        ctx.strokeStyle = `rgba(255,81,86,${this.flash * 1.55})`;
        ctx.lineWidth = 14;
        ctx.strokeRect(0, 0, width, height);
      }
    }
  }

  window.BulletStorm.Renderer = Renderer;
})();
