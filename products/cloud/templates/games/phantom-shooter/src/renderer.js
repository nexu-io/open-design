'use strict';

const PhantomRenderer = (() => {
  const { width: W, height: H, arena, palette } = PHANTOM_CONFIG;
  const { amber, hot, mint, steel, ink } = palette;
  const tau = Math.PI * 2;

  function gradient(ctx, x, y, x2, y2, colors) {
    const fill = ctx.createLinearGradient(x, y, x2, y2);
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
    return fill;
  }

  function polygon(ctx, color, points, edge) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  function line(ctx, color, size, points) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.stroke();
  }

  function ellipse(ctx, color, x, y, rx, ry = rx) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, tau);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function glow(ctx, x, y, radius, color) {
    const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
    fill.addColorStop(0, color);
    fill.addColorStop(1, 'transparent');
    ctx.fillStyle = fill;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  function label(ctx, value, x, y, color = steel) {
    ctx.font = '600 9px ui-monospace, monospace';
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.backdrop = new Image();
      this.backdrop.src = './assets/bg.jpg';
      this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
      this.clock = 0;
      this.reset();
    }

    reset() {
      this.particles = [];
      this.popups = [];
      this.flash = null;
      this.shake = 0;
    }

    resize() {
      const bounds = this.canvas.getBoundingClientRect();
      const scale = Math.min(devicePixelRatio || 1, 2);
      this.canvas.width = Math.max(1, Math.round(bounds.width * scale));
      this.canvas.height = Math.max(1, Math.round(bounds.height * scale));
    }

    consume(event) {
      if (event.type === 'start') this.reset();
      if (event.type === 'shot') {
        this.flash = { life: 0.23, path: event.path };
        this.shake = 2;
        const start = event.path.segments[0].from;
        this.burst(start.x, start.y, mint, 10);
        for (const segment of event.path.segments) {
          if (segment.ricochet || segment.cover) this.burst(segment.to.x, segment.to.y, segment.ricochet ? mint : steel, 9);
        }
      }
      if (event.type === 'hit' || event.type === 'armor') {
        const color = event.type === 'armor' ? steel : amber;
        this.shake = 4;
        this.burst(event.x, event.y, color, 21);
        this.popups.push({
          x: event.x, y: event.y, life: 0.82, color,
          title: event.combo > 1 ? 'COMBO ×' + event.combo : event.banks ? 'BANK SHOT' : event.type === 'armor' ? 'SHIELD BREAK' : '',
          points: '+' + event.points
        });
      }
    }

    burst(x, y, color, count) {
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * tau;
        const speed = 35 + Math.random() * 160;
        const life = 0.18 + Math.random() * 0.38;
        this.particles.push({ x, y, color, life, max: life,
          vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, size: 1 + Math.random() * 2 });
      }
    }

    update(dt) {
      this.clock += dt;
      this.shake = Math.max(0, this.shake - dt * 23);
      if (this.flash) this.flash.life -= dt;
      for (const particle of this.particles) {
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.vy += 95 * dt;
        particle.life -= dt;
      }
      for (const popup of this.popups) {
        popup.y -= 27 * dt;
        popup.life -= dt;
      }
      this.particles = this.particles.filter(particle => particle.life > 0);
      this.popups = this.popups.filter(popup => popup.life > 0);
    }

    sky(ctx, title) {
      ctx.fillStyle = gradient(ctx, 0, 0, 0, H, ['#101c2e', '#243348', '#ae653e', '#0b1423']);
      ctx.fillRect(0, 0, W, H);
      const image = this.backdrop;
      if (image.naturalWidth) {
        const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
        const w = image.naturalWidth * scale;
        const h = image.naturalHeight * scale;
        ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
      }
      ctx.fillStyle = gradient(ctx, 0, 0, 0, H, title
        ? ['#09101dc7', '#10192d22', '#0a132272', '#070c16']
        : ['#091220', '#10234069', '#0b1325b7', '#070c16']);
      ctx.fillRect(0, 0, W, H);
      const phase = this.reduced.matches ? 0 : this.clock;
      for (let i = 0; i < 25; i++) {
        const x = (i * 83.71 + phase * (4 + i % 6)) % W;
        const y = (i * 34.1 + 5 * Math.sin(phase + i)) % H;
        ctx.globalAlpha = 0.18 + (i % 4) * 0.11;
        ellipse(ctx, i % 3 ? amber : mint, x, y, 0.5 + (i % 4) * 0.26);
      }
      ctx.globalAlpha = 1;
    }

    title(ctx) {
      const t = this.reduced.matches ? 0 : this.clock;
      glow(ctx, 243, 401, 147, '#ff884853');
      ctx.save();
      ctx.translate(207, 391);
      ctx.rotate(-0.16);
      for (const r of [80, 114, 143]) {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, tau);
        ctx.strokeStyle = r === 114 ? '#ffd1a15f' : '#e8a97837';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.rotate(t * 0.08);
      for (let i = 0; i < 48; i++) {
        ctx.rotate(tau / 48);
        line(ctx, i % 4 === 0 ? '#ffbc70a2' : '#ffbc7054', 1, [[0, -119], [0, i % 4 === 0 ? -131 : -124]]);
      }
      ctx.restore();
      line(ctx, '#efaa725d', 1, [[18, 365], [86, 365], [116, 393]]);
      line(ctx, '#efaa725d', 1, [[375, 433], [323, 433], [296, 405]]);
      label(ctx, 'OPTICS', 20, 359, amber);
      label(ctx, 'ONLINE', 329, 447, amber);

      ctx.save();
      ctx.translate(6, Math.sin(t * 1.5) * 2);
      const jacket = gradient(ctx, 99, 410, 284, 575, ['#45566b', '#182537', '#080f1b']);
      const hood = gradient(ctx, 124, 285, 268, 422, ['#60748a', '#1b2a3e', '#091321']);
      const rim = '#b5a28b';
      polygon(ctx, jacket, [[33, 548], [66, 483], [110, 449], [142, 426], [238, 416], [281, 438], [323, 480], [369, 553], [316, 593], [73, 581]], '#65758a');
      polygon(ctx, '#26374b', [[53, 539], [83, 482], [136, 460], [104, 507], [107, 541], [78, 570], [44, 566]], '#526278');
      polygon(ctx, '#172739', [[293, 462], [323, 481], [350, 529], [320, 561], [291, 533], [280, 490]], '#566276');
      polygon(ctx, hoodieLight(ctx), [[96, 420], [114, 357], [133, 306], [170, 279], [219, 282], [255, 302], [284, 353], [291, 396], [256, 455], [208, 490], [144, 461]], rim);
      polygon(ctx, hood, [[105, 413], [130, 337], [157, 303], [185, 288], [220, 293], [250, 313], [273, 352], [279, 392], [254, 439], [205, 477], [150, 451]], '#5d6e82');
      polygon(ctx, '#0b1421', [[136, 370], [155, 335], [181, 320], [215, 317], [247, 332], [265, 360], [260, 410], [230, 443], [199, 459], [159, 437], [138, 412]], '#526073');
      polygon(ctx, '#324558', [[141, 403], [163, 403], [185, 420], [222, 419], [243, 398], [261, 390], [252, 430], [229, 451], [201, 463], [162, 445]], '#65768a');
      polygon(ctx, '#151f30', [[163, 428], [190, 438], [223, 428], [239, 411], [234, 437], [204, 455], [173, 444]]);
      polygon(ctx, '#886049', [[138, 368], [161, 355], [233, 349], [257, 358], [255, 385], [233, 402], [183, 402], [151, 390]], '#ce966d');
      polygon(ctx, '#291c21', [[144, 371], [163, 361], [231, 356], [251, 361], [248, 379], [228, 391], [181, 392], [154, 384]]);
      ctx.shadowColor = hot;
      ctx.shadowBlur = 19;
      polygon(ctx, gradient(ctx, 153, 365, 231, 389, ['#ffedc2', '#ffab64', '#f86d40']), [[153, 373], [174, 366], [241, 360], [247, 365], [228, 381], [181, 384], [159, 380]]);
      ctx.shadowBlur = 0;
      line(ctx, '#fff1c5', 1.4, [[159, 373], [178, 369], [230, 365]]);
      line(ctx, '#afbed0a3', 1.2, [[121, 391], [140, 337], [170, 308], [190, 300]]);
      line(ctx, '#e4ac7669', 1, [[221, 298], [247, 317], [271, 356], [277, 381]]);
      line(ctx, '#688298', 1, [[73, 511], [90, 492], [125, 482]]);
      line(ctx, '#c98760', 2, [[267, 459], [294, 469], [307, 490]]);
      polygon(ctx, '#172438', [[122, 480], [161, 496], [192, 532], [184, 564], [153, 566], [105, 527]], '#64768c');
      polygon(ctx, '#293c52', [[259, 477], [277, 503], [257, 545], [225, 559], [204, 542], [221, 511]], '#62758b');
      line(ctx, '#f0ae73', 2, [[212, 502], [221, 503], [227, 494]]);
      ctx.restore();
      ctx.fillStyle = gradient(ctx, 0, 465, 0, 593, ['#0b112000', '#0b112052', '#080d18']);
      ctx.fillRect(0, 465, W, 130);
    }

    board(ctx) {
      const { left, right, top, bottom } = arena;
      polygon(ctx, gradient(ctx, 0, top, 0, bottom, ['#1a2c3eee', '#0f1b2bf9', '#121e30']), [
        [left, top], [right, top], [right, bottom], [left, bottom]
      ], '#425674');
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, right - left, bottom - top);
      ctx.clip();
      for (let x = 42; x < right; x += 24) line(ctx, '#91bac518', 1, [[x, top], [x, bottom]]);
      for (let y = top + 20; y < bottom; y += 24) line(ctx, '#90b9c71b', 1, [[left, y], [right, y]]);
      line(ctx, '#64849659', 1, [[198, top], [198, bottom]]);
      line(ctx, '#64849659', 1, [[left, 375], [right, 375]]);
      glow(ctx, 198, 370, 150, '#4eabb01c');
      for (const x of [left, right]) {
        line(ctx, '#53d6cd32', 12, [[x, top], [x, bottom]]);
        line(ctx, '#72dbcb9b', 2, [[x, top], [x, bottom]]);
      }
      for (const x of [left, right]) for (let y = top + 43; y < bottom; y += 53) {
        line(ctx, mint, 2, [[x, y], [x, y + 10]]);
      }
      ctx.restore();
      for (let i = 0; i < 8; i++) {
        label(ctx, String(i + 1).padStart(2, '0'), 7, top + 38 + i * 52, '#7493aa');
        line(ctx, '#7493aa85', 1, [[right + 5, top + 35 + i * 52], [right + 11, top + 35 + i * 52]]);
      }
      label(ctx, 'FIELD GRID', left + 7, top - 9, '#a3bac7');
      label(ctx, 'LIVE', right - 27, top - 9, mint);
    }

    cover(ctx, box) {
      const { x, y, w, h, mirror } = box;
      const edge = mirror ? mint : '#627289';
      ctx.fillStyle = '#050a13a5';
      ctx.fillRect(x + 3, y + 6, w, h);
      polygon(ctx, gradient(ctx, x, y, x, y + h, mirror ? ['#4a747c', '#243e4f', '#1b3545'] : ['#435167', '#253246', '#1a2639']),
        [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], edge);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x + 4, y + 4, w - 8, h - 8);
      ctx.clip();
      for (let i = x - h; i < x + w + h; i += 12) {
        line(ctx, mirror ? '#a0f7e44c' : '#a2845a56', 4, [[i, y + h], [i + h, y]]);
      }
      ctx.restore();
      for (const bx of [x + 5, x + w - 5]) for (const by of [y + 5, y + h - 5]) ellipse(ctx, edge, bx, by, 1.25);
    }

    target(ctx, target) {
      if (target.hp <= 0) return;
      const { x, y, hp } = target;
      ctx.save();
      ctx.translate(x, y);
      if (target.travel) line(ctx, '#b6cad33b', 1, [[target.home - x - target.travel, 28], [target.home - x + target.travel, 28]]);
      glow(ctx, 0, 0, 36, hp > 1 ? '#ffad4d68' : '#ff716638');
      ellipse(ctx, '#060c18bd', 1, 16, 24, 9);
      ctx.beginPath();
      ctx.arc(0, 0, 21, 0, tau);
      ctx.strokeStyle = hp > 1 ? amber : '#ff8a795e';
      ctx.lineWidth = hp > 1 ? 2.5 : 1;
      ctx.stroke();
      polygon(ctx, gradient(ctx, 0, -17, 0, 16, ['#718099', '#334158', '#202938']),
        [[-19, -7], [-12, -15], [12, -15], [19, -7], [16, 9], [9, 15], [-9, 15], [-16, 9]], '#a1aeb9');
      polygon(ctx, '#171b2a', [[-16, -6], [16, -6], [12, 5], [-12, 5]]);
      ctx.shadowColor = hp > 1 ? amber : '#ff635f';
      ctx.shadowBlur = 9;
      polygon(ctx, hp > 1 ? '#ffd287' : '#ff8f82', [[-13, -3], [13, -3], [10, 2], [-10, 2]]);
      line(ctx, '#ffdfbc', 1, [[-9, -2], [9, -2]]);
      ctx.shadowBlur = 0;
      line(ctx, '#92a7b8', 1, [[-7, 10], [7, 10]]);
      ctx.restore();
    }

    sight(ctx, path, active) {
      for (const segment of path.segments) {
        const points = [[segment.from.x, segment.from.y], [segment.to.x, segment.to.y]];
        line(ctx, active ? '#63fce468' : '#61ecd53c', active ? 8 : 4, points);
        ctx.setLineDash(active ? [] : [6, 5]);
        line(ctx, active ? '#e7fff8' : mint, active ? 2.8 : 1.25, points);
        ctx.setLineDash([]);
        if (segment.ricochet) ellipse(ctx, mint, segment.to.x, segment.to.y, active ? 4 : 3);
      }
    }

    launcher(ctx, game) {
      const { x, y } = game.origin;
      ellipse(ctx, '#050b14', x, y + 12, 29, 8);
      ellipse(ctx, '#2d5162', x, y + 9, 25, 8);
      ellipse(ctx, '#121f30', x, y + 8, 19, 6);
      const angle = game.aim ? Math.atan2(game.aim.x - x, y - game.aim.y) : 0;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      polygon(ctx, gradient(ctx, -12, 0, 12, 0, ['#26384c', '#7a9aac', '#26384c']),
        [[-12, 10], [-10, -10], [0, -17], [10, -10], [12, 10]], '#b8cad8');
      polygon(ctx, ink, [[-6, 6], [-5, -8], [0, -12], [5, -8], [6, 6]]);
      line(ctx, mint, 2, [[0, -7], [0, 2]]);
      ctx.restore();
    }

    draw(game) {
      const { ctx, canvas } = this;
      ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
      const title = game.phase === 'title';
      this.sky(ctx, title);
      if (title) {
        this.title(ctx);
        return;
      }
      ctx.save();
      if (!this.reduced.matches && this.shake > 0) {
        ctx.translate(Math.sin(this.clock * 132) * this.shake, Math.cos(this.clock * 107) * this.shake * 0.65);
      }
      this.board(ctx);
      for (const box of game.stage.covers) this.cover(ctx, box);
      for (const target of game.targets) this.target(ctx, target);
      this.launcher(ctx, game);
      if (game.aim) {
        const path = game.trace(game.aim);
        this.sight(ctx, path, false);
        const { x, y } = game.aim;
        const color = path.contacts.length ? mint : '#d6e6ee';
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, tau);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.stroke();
        line(ctx, color, 1, [[x - 15, y], [x - 6, y]]);
        line(ctx, color, 1, [[x + 6, y], [x + 15, y]]);
        ellipse(ctx, color, x, y, 1.5);
      }
      if (this.flash?.life > 0) {
        ctx.globalAlpha = Math.min(1, this.flash.life / 0.13);
        this.sight(ctx, this.flash.path, true);
      }
      for (const p of this.particles) {
        ctx.globalAlpha = p.life / p.max;
        line(ctx, p.color, p.size, [[p.x, p.y], [p.x - p.vx * 0.024, p.y - p.vy * 0.024]]);
      }
      ctx.textAlign = 'center';
      for (const popup of this.popups) {
        ctx.globalAlpha = Math.min(1, popup.life * 3);
        ctx.shadowColor = ink;
        ctx.shadowBlur = 6;
        ctx.font = '800 20px system-ui';
        ctx.fillStyle = popup.color;
        const x = Math.min(W - 49, Math.max(49, popup.x));
        ctx.fillText(popup.points, x, popup.y - 25);
        if (popup.title) label(ctx, popup.title, x, popup.y - 41, '#fff2d8');
      }
      ctx.restore();
    }
  }

  function hoodieLight(ctx) {
    return gradient(ctx, 111, 324, 278, 449, ['#9e9b99', '#394b60', '#233046']);
  }

  return Renderer;
})();
