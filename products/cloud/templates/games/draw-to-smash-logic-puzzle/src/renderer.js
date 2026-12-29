(() => {
  const app = window.DrawToSmash;
  const C = app.config;
  const { width: W, height: H, colors } = C;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const TAU = Math.PI * 2;

  function gradient(ctx, y, end, stops) {
    const fill = ctx.createLinearGradient(0, y, 0, end);
    stops.forEach(([offset, color]) => fill.addColorStop(offset, color));
    return fill;
  }

  function oval(ctx, x, y, rx, ry, fill) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function route(ctx, points) {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    points.slice(1).forEach(p => ctx.lineTo(p.x, p.y));
  }

  function label(ctx, value, x, y, color = '#6e4355', size = 13) {
    ctx.fillStyle = color;
    ctx.font = '850 ' + size + 'px system-ui';
    ctx.textAlign = 'left';
    ctx.fillText(value, x, y);
  }

  function eggOutline(ctx) {
    ctx.beginPath();
    ctx.moveTo(0, -36);
    ctx.bezierCurveTo(17, -36, 31, -9, 31, 7);
    ctx.bezierCurveTo(31, 26, 17, 36, 0, 36);
    ctx.bezierCurveTo(-18, 36, -31, 26, -31, 7);
    ctx.bezierCurveTo(-31, -9, -17, -36, 0, -36);
    ctx.closePath();
  }

  function drawEgg(ctx, x, y, size, time, index = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    ctx.rotate(Math.sin(time * 2.4 + index) * .043);
    const gold = ctx.createRadialGradient(-13, -24, 2, 5, 4, 47);
    gold.addColorStop(0, '#fff9d6');
    gold.addColorStop(.44, '#ffd784');
    gold.addColorStop(.76, '#fca959');
    gold.addColorStop(1, '#e37155');
    eggOutline(ctx);
    ctx.fillStyle = gold;
    ctx.shadowColor = '#6d2a533f';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 5;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.lineWidth = .9;
    ctx.strokeStyle = '#a1474645';
    ctx.stroke();
    ctx.rotate(.38);
    oval(ctx, -15, -17, 5.2, 10, '#fffaf1aa');
    ctx.rotate(-.38);
    oval(ctx, -16, 13, 6.8, 3.6, '#f576667b');
    oval(ctx, 16, 13, 6.8, 3.6, '#f576667b');
    const blink = Math.sin(time * 1.7 + index * 1.4) > .985;
    oval(ctx, -9, 5, 2.5, blink ? .65 : 4.1, '#532840');
    oval(ctx, 9, 5, 2.5, blink ? .65 : 4.1, '#532840');
    ctx.beginPath();
    ctx.arc(0, 11, 4, .05, Math.PI - .05);
    ctx.strokeStyle = '#7f394a';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  function drawRail(ctx, rail) {
    const { a, b, type } = rail;
    const run = Math.hypot(b.x - a.x, b.y - a.y);
    const tones = {
      solid: ['#ad5c7d', '#6f3159', '#e4879e', '#945174'],
      slick: ['#429e9d', '#276a77', '#9fdbcf', '#56a6a3'],
      spring: ['#e99d49', '#a45342', '#ffdd81', '#ef9a48']
    }[type];
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
    ctx.beginPath();
    ctx.roundRect(-3, 0, run + 6, 24, [6, 6, 10, 10]);
    ctx.fillStyle = gradient(ctx, 0, 24, [[0, tones[0]], [1, tones[1]]]);
    ctx.shadowColor = '#4a294544';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 9;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.save();
    ctx.clip();
    ctx.fillStyle = gradient(ctx, 0, 9, [[0, tones[2]], [1, tones[3]]]);
    ctx.fillRect(-3, 0, run + 6, 9);
    ctx.fillStyle = '#ffffff75';
    ctx.fillRect(5, 1, Math.max(0, run - 10), 1);
    if (type === 'spring') {
      ctx.strokeStyle = '#8239417a';
      ctx.lineWidth = 13;
      for (let x = 12; x < run; x += 26) {
        ctx.beginPath();
        ctx.moveTo(x, 26);
        ctx.lineTo(x + 22, 6);
        ctx.stroke();
      }
    }
    ctx.restore();
    oval(ctx, 12, 15, 2, 2, '#fff8de92');
    oval(ctx, run - 12, 15, 2, 2, '#fff8de92');
    ctx.restore();
  }

  function grid(ctx, x, y, w, h, title) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 24);
    ctx.fillStyle = gradient(ctx, y, y + h, [[0, '#fffdf1d9'], [1, '#fff0df84']]);
    ctx.fill();
    ctx.strokeStyle = '#a6657287';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 7]);
    ctx.stroke();
    ctx.clip();
    ctx.setLineDash([]);
    ctx.fillStyle = '#aa64704d';
    for (let col = x + 19; col < x + w - 10; col += 19) {
      for (let row = y + 19; row < y + h - 10; row += 19) {
        ctx.fillRect(col, row, 1.65, 1.65);
      }
    }
    ctx.fillStyle = '#fff8ec';
    ctx.fillRect(x + 17, y + 13, title === 'DRAW ZONE' ? 115 : 151, 26);
    label(ctx, title, x + 23, y + 31);
    ctx.restore();
  }

  function ink(ctx, points, ghost = false) {
    if (!points.length) return;
    ctx.save();
    if (ghost) ctx.globalAlpha = .40;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.shadowColor = '#72254e4f';
    ctx.shadowOffsetY = 5;
    ctx.shadowBlur = 9;
    if (points.length === 1) {
      oval(ctx, points[0].x, points[0].y, C.radius, C.radius, colors.ink);
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      oval(ctx, points[0].x - 3, points[0].y - 4, 4, 2, '#e497bd');
    } else {
      route(ctx, points);
      ctx.strokeStyle = '#54203e';
      ctx.lineWidth = C.radius * 2;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.translate(0, -3);
      route(ctx, points);
      ctx.strokeStyle = '#912654';
      ctx.lineWidth = C.radius * 1.28;
      ctx.stroke();
      ctx.translate(0, -4);
      route(ctx, points);
      ctx.strokeStyle = '#f49cbaaa';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.restore();
  }

  function sparkle(ctx, x, y, size, color) {
    ctx.beginPath();
    ctx.moveTo(x, y - size);
    ctx.quadraticCurveTo(x + 2, y - 2, x + size, y);
    ctx.quadraticCurveTo(x + 2, y + 2, x, y + size);
    ctx.quadraticCurveTo(x - 2, y + 2, x - size, y);
    ctx.quadraticCurveTo(x - 2, y - 2, x, y - size);
    ctx.fillStyle = color;
    ctx.fill();
  }

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.background = new Image();
      this.background.src = './assets/bg.jpg';
      this.backdrop = document.createElement('canvas');
      this.backdrop.width = W;
      this.backdrop.height = H;
      this.paintBackdrop();
      this.background.addEventListener('load', () => this.paintBackdrop());
      this.resize();
      this.reset();
    }

    resize() {
      const bounds = this.canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.max(1, Math.round(bounds.width * ratio));
      this.canvas.height = Math.max(1, Math.round(bounds.height * ratio));
    }

    reset() {
      this.particles = [];
      this.popups = [];
      this.shake = 0;
    }

    event(type, data) {
      if (type === 'load') this.reset();
      if (type !== 'crack') return;
      this.shake = Math.min(16, this.shake + 9);
      const count = reducedMotion.matches ? 8 : 32;
      for (let i = 0; i < count; i++) {
        const a = Math.random() * TAU;
        const speed = 65 + Math.random() * 320;
        this.particles.push({
          x: data.x, y: data.y, vx: Math.cos(a) * speed + data.vx * .14, vy: Math.sin(a) * speed - 105,
          life: .45 + Math.random() * .58, age: 0, angle: a, size: 2 + Math.random() * 9,
          color: ['#fff7d4', colors.gold, colors.coral, '#b35077'][i % 4], shell: i < count / 3
        });
      }
      this.popups.push({ ...data, age: 0 });
    }

    paintBackdrop() {
      const ctx = this.backdrop.getContext('2d');
      ctx.fillStyle = gradient(ctx, 0, H, [[0, '#fff0d9'], [.53, '#f8e0d7'], [1, '#efbcc9']]);
      ctx.fillRect(0, 0, W, H);
      const image = this.background;
      if (image.naturalWidth) {
        const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
        const w = image.naturalWidth * scale;
        const h = image.naturalHeight * scale;
        ctx.globalAlpha = .40;
        ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
        ctx.globalAlpha = 1;
      }
      const bloom = ctx.createRadialGradient(840, 270, 0, 830, 280, 700);
      bloom.addColorStop(0, '#fff1cbcf');
      bloom.addColorStop(.75, '#f8c8cf35');
      bloom.addColorStop(1, '#9d5a8630');
      ctx.fillStyle = bloom;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = gradient(ctx, 612, H, [[0, '#a46a8a17'], [1, '#fff2df4c']]);
      ctx.fillRect(0, 612, W, 108);
      ctx.fillStyle = '#fff8e789';
      ctx.fillRect(0, 612, W, 1);
    }

    title(ctx, game, t, portrait) {
      ctx.save();
      if (portrait) {
        ctx.translate(W / 2, H / 2);
        ctx.scale(1.32, 1.32);
        ctx.translate(-908, -H / 2);
      }
      grid(ctx, 628, 116, 556, 215, 'DROP TEST');
      const orbit = (x, y, rx, ry) => {
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, -.19, 0, TAU);
        ctx.strokeStyle = '#fff7ea';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      };
      orbit(913, 445, 266, 105);
      orbit(904, 447, 295, 121);
      const lift = Math.sin(t * 2.1) * 10;
      ctx.save();
      ctx.translate(0, lift);
      ink(ctx, [{ x: 754, y: 236 }, { x: 843, y: 282 }, { x: 908, y: 201 }, { x: 984, y: 276 }, { x: 1068, y: 228 }]);
      ctx.restore();
      ctx.strokeStyle = '#a865796e';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 7]);
      ctx.beginPath();
      ctx.moveTo(909, 342);
      ctx.lineTo(909, 406);
      ctx.stroke();
      ctx.setLineDash([]);
      route(ctx, [{ x: 899, y: 398 }, { x: 909, y: 409 }, { x: 919, y: 398 }]);
      ctx.stroke();
      ctx.fillStyle = '#b8789850';
      ctx.beginPath();
      ctx.ellipse(908, 575, 191, 19, 0, 0, TAU);
      ctx.fill();
      drawRail(ctx, { a: { x: 753, y: 556 }, b: { x: 1073, y: 556 }, type: 'solid' });
      oval(ctx, 906, 550, 80, 8, '#63294335');
      const extras = Math.min(game.eggs.length - 1, 2);
      for (let i = 0; i < extras; i++) drawEgg(ctx, i ? 1013 : 805, 509, 1.25, t, i + 1);
      drawEgg(ctx, 908, 479 + Math.sin(t * 2) * 4, 2, t);
      for (const [i, p] of [[717, 388], [1125, 418], [1017, 385], [782, 460]].entries()) {
        sparkle(ctx, p[0], p[1], 8 + Math.sin(t * 2 + i) * 3, i % 2 ? '#dc825d' : '#fffbed');
      }
      ctx.restore();
    }

    playfield(ctx, game, t, cursor) {
      const { x, y, w, h } = C.drawZone;
      if (!game.body) {
        grid(ctx, x, y, w, h, 'DRAW ZONE');
        if (game.hint) ink(ctx, game.level.path, true);
      }
      for (const rail of game.level.rails) drawRail(ctx, rail);
      game.eggs.forEach((egg, i) => {
        if (egg.broken) return;
        if (egg.travel) {
          ctx.save();
          ctx.setLineDash([4, 7]);
          route(ctx, [{ x: egg.baseX - egg.travel, y: egg.y + 23 }, { x: egg.baseX + egg.travel, y: egg.y + 23 }]);
          ctx.strokeStyle = '#af5e7a';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.restore();
        }
        oval(ctx, egg.x, egg.y + 36, 32, 5, '#62204329');
        drawEgg(ctx, egg.x, egg.y, 1, t, i);
      });
      if (game.body) {
        ctx.save();
        ctx.translate(game.body.x, game.body.y);
        ctx.rotate(game.body.angle);
        ink(ctx, game.body.line);
        ctx.restore();
      } else {
        ink(ctx, game.line);
        if (cursor) {
          ctx.beginPath();
          ctx.arc(cursor.x, cursor.y, 17, 0, TAU);
          ctx.strokeStyle = '#7d2856';
          ctx.lineWidth = 3;
          ctx.stroke();
        }
      }
    }

    effects(ctx, dt) {
      for (const p of this.particles) {
        p.age += dt;
        p.vy += 640 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle + p.age * 5);
        ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
        if (p.shell) {
          ctx.beginPath();
          ctx.moveTo(-p.size, p.size * .6);
          ctx.lineTo(-p.size * .5, -p.size);
          ctx.lineTo(p.size, -p.size * .3);
          ctx.closePath();
          ctx.fillStyle = p.color;
          ctx.fill();
        } else sparkle(ctx, 0, 0, p.size, p.color);
        ctx.restore();
      }
      this.particles = this.particles.filter(p => p.age < p.life);
      for (const p of this.popups) {
        p.age += dt;
        ctx.save();
        ctx.globalAlpha = Math.min(1, Math.max(0, (1.15 - p.age) * 3));
        ctx.textAlign = 'center';
        ctx.font = '900 32px system-ui';
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#fff9e3';
        ctx.fillStyle = colors.ink;
        const y = p.y - 40 - 72 * p.age;
        ctx.strokeText('+' + p.points, p.x, y);
        ctx.fillText('+' + p.points, p.x, y);
        if (p.combo > 1) {
          ctx.font = '900 14px system-ui';
          ctx.strokeText(p.combo + '× COMBO', p.x, y + 22);
          ctx.fillText(p.combo + '× COMBO', p.x, y + 22);
        }
        ctx.restore();
      }
      this.popups = this.popups.filter(p => p.age < 1.15);
      this.shake = Math.max(0, this.shake - dt * 48);
    }

    draw(game, clock, dt, cursor) {
      const ctx = this.ctx;
      const t = reducedMotion.matches ? 0 : clock;
      ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
      ctx.drawImage(this.backdrop, 0, 0);
      ctx.save();
      if (!reducedMotion.matches && this.shake) ctx.translate(Math.sin(t * 137) * this.shake, Math.cos(t * 113) * this.shake * .67);
      if (game.phase === 'ready') this.title(ctx, game, t, innerHeight > innerWidth);
      else this.playfield(ctx, game, t, cursor);
      this.effects(ctx, dt);
      ctx.restore();
    }
  }

  app.Renderer = Renderer;
})();
