import { COLORS as C, FIELD, SCORING, WATER } from './config.js';
import { fillRatio } from './game.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d');
  const paper = document.createElement('canvas');
  const background = new Image();
  let scale = 1;
  let dpr = 1;
  let offsetX = 0;
  let offsetY = 0;
  let particles = [];
  let popups = [];
  let shake = 0;
  let surface = 0;

  function gradient(target, x0, y0, x1, y1, stops) {
    const g = target.createLinearGradient(x0, y0, x1, y1);
    stops.forEach(([position, color]) => g.addColorStop(position, color));
    return g;
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    scale = Math.min(rect.width / W, rect.height / H);
    offsetX = (rect.width - W * scale) / 2;
    offsetY = (rect.height - H * scale) / 2;
    canvas.width = paper.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = paper.height = Math.max(1, Math.round(rect.height * dpr));
    paintPaper();
  }

  function paintPaper() {
    const p = paper.getContext('2d');
    const w = paper.width;
    const h = paper.height;
    p.fillStyle = gradient(p, 0, 0, w * .52, h, [[0, '#b1ecea'], [.52, '#e1f5ee'], [1, '#fff2d9']]);
    p.fillRect(0, 0, w, h);
    if (background.naturalWidth) {
      const fit = Math.max(w / background.naturalWidth, h / background.naturalHeight);
      const bw = background.naturalWidth * fit;
      const bh = background.naturalHeight * fit;
      p.globalAlpha = .58;
      p.drawImage(background, (w - bw) / 2, (h - bh) / 2, bw, bh);
      p.globalAlpha = 1;
    }
    const glow = p.createRadialGradient(w * .48, h * .4, 1, w * .48, h * .4, h * .59);
    glow.addColorStop(0, '#ffffff25');
    glow.addColorStop(.7, '#35a8ae06');
    glow.addColorStop(1, '#28738931');
    p.fillStyle = glow;
    p.fillRect(0, 0, w, h);
  }
  background.onload = paintPaper;
  background.src = new URL('../assets/bg.jpg', import.meta.url).href;

  function position(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left - offsetX) / scale, y: (event.clientY - rect.top - offsetY) / scale };
  }

  function oval(x, y, rx, ry, color) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function pill(x, y, w, h, radius, fill) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function path(points, color, width) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const p of points.slice(1)) ctx.lineTo(...p);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.stroke();
  }

  function spark(x, y, radius, color) {
    ctx.beginPath();
    ctx.moveTo(x, y - radius);
    ctx.quadraticCurveTo(x + radius * .13, y - radius * .13, x + radius, y);
    ctx.quadraticCurveTo(x + radius * .13, y + radius * .13, x, y + radius);
    ctx.quadraticCurveTo(x - radius * .13, y + radius * .13, x - radius, y);
    ctx.quadraticCurveTo(x - radius * .13, y - radius * .13, x, y - radius);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function droplet(x, y, size, lean = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(lean);
    ctx.beginPath();
    ctx.moveTo(0, -size * 1.6);
    ctx.bezierCurveTo(size * .65, -size * .55, size, -size * .02, size, size * .44);
    ctx.bezierCurveTo(size, size * 1.62, -size, size * 1.62, -size, size * .44);
    ctx.bezierCurveTo(-size, -size * .02, -size * .65, -size * .55, 0, -size * 1.6);
    ctx.fillStyle = gradient(ctx, -size, -size, size, size, [[0, '#e2ffff'], [.33, '#5bf9ee'], [.72, '#2ecee9'], [1, '#119fce']]);
    ctx.fill();
    ctx.strokeStyle = '#e4ffffb8';
    ctx.lineWidth = Math.min(1.5, size / 5);
    ctx.stroke();
    oval(-size * .4, size * .1, size * .16, size * .32, '#f2ffffe6');
    ctx.restore();
  }

  function nozzle(source, time, flowing) {
    ctx.save();
    ctx.translate(source.x, source.y - 7);
    ctx.rotate(-source.velocity * .003);
    ctx.shadowColor = '#174f6250';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 7;
    pill(-23, -31, 46, 28, 11, gradient(ctx, 0, -31, 0, -3, [[0, '#6196a6'], [.35, '#326b7b'], [1, '#124858']]));
    ctx.shadowColor = 'transparent';
    pill(-17, -28, 34, 5, 3, '#a3d0d6b3');
    pill(-14, -12, 28, 12, 5, gradient(ctx, 0, -12, 0, 0, [[0, '#c8ffef'], [.5, '#5ae9d4'], [1, '#229f9e']]));
    oval(0, 0, 10, 2.7, '#0d6474');
    oval(-12, -20, 3, 3, flowing ? '#8cffe1' : '#f6c982');
    if (!flowing) {
      const bounce = reducedMotion() ? 0 : Math.sin(time * 3) * 2;
      droplet(0, 11 + bounce, 4);
    }
    ctx.restore();
  }

  function rail(r) {
    ctx.save();
    ctx.translate(r.x1, r.y1);
    ctx.rotate(Math.atan2(r.y2 - r.y1, r.x2 - r.x1));
    const length = Math.hypot(r.x2 - r.x1, r.y2 - r.y1);
    const radius = r.radius;
    ctx.shadowColor = '#9f64584b';
    ctx.shadowOffsetY = 5;
    ctx.shadowBlur = 8;
    pill(-radius, -radius, length + radius * 2, radius * 2, radius,
      gradient(ctx, 0, -radius, 0, radius, [[0, '#ffdbbd'], [.35, C.coral], [1, '#cf746a']]));
    ctx.shadowColor = 'transparent';
    path([[3, -radius + 3], [length - 3, -radius + 3]], '#fff0d6b0', 2);
    for (const x of [1, length - 1]) {
      oval(x, 1, 3.1, 3.1, '#9e54558c');
      path([[x - 1.4, 0], [x + 1.4, 0]], '#ffe0be', 1);
    }
    ctx.restore();
  }

  function glassShape(w, h) {
    ctx.beginPath();
    ctx.moveTo(-w / 2, 2);
    ctx.bezierCurveTo(-w * .34, -9, w * .34, -9, w / 2, 2);
    ctx.lineTo(w * .39, h - 15);
    ctx.quadraticCurveTo(w * .37, h, w * .22, h + 1);
    ctx.quadraticCurveTo(0, h + 5, -w * .22, h + 1);
    ctx.quadraticCurveTo(-w * .37, h, -w * .39, h - 15);
    ctx.closePath();
  }

  function cup(x, y, w, h, fill, time, happy, hero = false) {
    ctx.save();
    ctx.translate(x, y);
    oval(0, h + 6, w * .55, h * .08, '#26778926');
    oval(0, h + 4, w * .41, h * .055, '#26778925');
    glassShape(w, h);
    ctx.fillStyle = gradient(ctx, -w * .5, 0, w * .45, h * .8, [[0, '#ffffffd9'], [.46, '#f1fffa78'], [.79, '#94d9e19c'], [1, '#5ba9bfaa']]);
    ctx.fill();
    ctx.save();
    ctx.clip();
    const target = h * .28;
    if (fill > .002) {
      const top = h - 5 - (h - target - 5) * fill;
      ctx.beginPath();
      ctx.moveTo(-w / 2, top);
      for (let px = -w / 2; px <= w / 2 + 4; px += 4) {
        ctx.lineTo(px, top + Math.sin(px * .064 + time * 6) * (reducedMotion() ? 0 : 1.3 + surface * 5));
      }
      ctx.lineTo(w / 2 + 4, h + 6);
      ctx.lineTo(-w / 2, h + 6);
      ctx.closePath();
      ctx.fillStyle = gradient(ctx, 0, top, 4, h, [[0, '#6bffed'], [.36, C.water], [1, C.deepWater]]);
      ctx.fill();
      if (fill > .14) {
        for (let i = 0; i < 7; i++) {
          const px = ((i * 61) % 77 - 38) / 85 * w;
          const py = h - 6 - (((i * .313 + time * .1) % 1) * (h - top - 5));
          oval(px, py, 1.5 + (i % 3), 1.5 + (i % 3), '#e6fff881');
        }
      }
    }
    path([[-w * .37, h * .21], [-w * .29, h * .79]], '#ffffffa8', hero ? 5 : 3);
    path([[-w * .29, h * .84], [-w * .27, h * .9]], '#ffffff9e', 2.5);
    path([[w * .38, h * .23], [w * .31, h * .7]], '#e9fff965', 2);
    if (!hero) {
      ctx.setLineDash([4, 4]);
      path([[-w * .39, target], [w * .39, target]], '#1b7f8b9e', 1.5);
      ctx.setLineDash([]);
    }
    ctx.restore();
    glassShape(w, h);
    ctx.lineWidth = hero ? 2.5 : 1.8;
    ctx.strokeStyle = '#f5ffffea';
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 1, w / 2, hero ? 10 : 6, 0, 0, TAU);
    ctx.strokeStyle = '#f4ffff';
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 2, w * .48, hero ? 9 : 5, 0, .16, Math.PI - .16);
    ctx.strokeStyle = '#458fa475';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    const faceY = h * .56;
    const blink = !reducedMotion() && (time + .18) % 5.2 < .13;
    for (const direction of [-1, 1]) {
      const ex = w * .135 * direction;
      oval(ex, faceY, w * .033, blink ? 1.1 : h * .044, C.ink);
      if (!blink) oval(ex - 1, faceY - 1.5, w * .01, h * .013, '#fff');
      oval(direction * w * .245, faceY + h * .105, w * .047, h * .032, '#ff9a97a7');
    }
    ctx.beginPath();
    ctx.moveTo(-w * .074, faceY + h * .07);
    ctx.quadraticCurveTo(0, faceY + h * (happy ? .255 : .165), w * .074, faceY + h * .07);
    ctx.lineWidth = hero ? 3 : 2;
    ctx.strokeStyle = C.ink;
    ctx.lineCap = 'round';
    if (happy) {
      ctx.closePath();
      ctx.fillStyle = C.ink;
      ctx.fill();
      oval(0, faceY + h * .145, w * .034, h * .018, C.coral);
    } else ctx.stroke();
    ctx.restore();
  }

  function board() {
    pill(15, 135, 360, 487, 31, '#ffffff42');
    ctx.strokeStyle = '#ffffffa8';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = '#47798530';
    for (let y = 155; y < 608; y += 16) {
      for (let x = 35; x <= 355; x += 16) ctx.fillRect(x, y, 1.35, 1.35);
    }
  }

  function hero(time) {
    const bob = reducedMotion() ? 0 : Math.sin(time * 2.3) * 4.5;
    const halo = ctx.createRadialGradient(195, 356, 15, 195, 356, 145);
    halo.addColorStop(0, '#ffffffd9');
    halo.addColorStop(.58, '#e6ffff92');
    halo.addColorStop(1, '#effff900');
    oval(195, 356, 145, 145, halo);
    ctx.save();
    ctx.translate(195, 352);
    ctx.rotate(-.35);
    ctx.beginPath();
    ctx.ellipse(0, 0, 127, 70, 0, 0, TAU);
    ctx.setLineDash([2, 7]);
    ctx.strokeStyle = '#4fa4ad76';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
    spark(84, 331 - bob, 13, '#fff');
    spark(308, 344 + bob, 11, '#fff');
    spark(272, 275, 7, '#fff');
    spark(104, 421, 5, '#fdbf82');
    droplet(117, 376 - bob * 1.7, 10, -.5);
    droplet(292, 392 - bob, 7.5, .48);
    droplet(155, 281 + bob * .5, 7, -.45);
    droplet(216, 284 - bob * .85, 19, .18);
    droplet(238, 306 + bob, 5, .34);
    cup(194, 315 + bob, 141, 137, .77, time, true, true);
  }

  function pencil(game, time) {
    if (game.points.length < 2) {
      if (game.levelIndex !== 0 || game.pouring) return;
      ctx.setLineDash([3, 7]);
      path(game.level.reference, '#7854afab', 3);
      ctx.setLineDash([]);
      const [[ax, ay], [bx, by]] = game.level.reference;
      oval(ax, ay, 5, 5, C.pencil);
      const pulse = reducedMotion() ? .7 : (time * .55) % 1;
      oval(ax + (bx - ax) * pulse, ay + (by - ay) * pulse, 5, 5, '#fbf0ff');
      return;
    }
    const points = game.points.map(p => [p.x, p.y]);
    ctx.shadowColor = '#6c47914d';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 4;
    path(points, C.pencil, 9);
    ctx.shadowColor = 'transparent';
    path(points.map(([x, y]) => [x, y - 1.3]), C.pencilShine, 2.5);
    if (game.drawing) {
      const [x, y] = points.at(-1);
      oval(x, y, 6.5, 6.5, '#f7e8ff');
      oval(x, y, 3, 3, C.pencil);
    }
  }

  function drawDrop(drop) {
    const speed = Math.hypot(drop.vx, drop.vy);
    ctx.save();
    ctx.translate(drop.x, drop.y);
    ctx.rotate(-Math.atan2(drop.vx, drop.vy));
    oval(0, 0, drop.size * .8, drop.size * (1 + speed / 700), C.water);
    oval(-drop.size * .25, -drop.size * .45, drop.size * .24, drop.size * .58, '#d5fffbc7');
    ctx.restore();
  }

  function burst(x, y, count, colors, confetti = false) {
    if (reducedMotion()) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI;
      const speed = (confetti ? 100 : 36) + Math.random() * (confetti ? 165 : 72);
      const life = confetti ? .58 + Math.random() * .55 : .19 + Math.random() * .38;
      particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: -Math.sin(angle) * speed,
        life, initial: life, size: 1.4 + Math.random() * (confetti ? 4 : 2.6),
        color: colors[i % colors.length], confetti,
      });
    }
  }

  function event(name, game, data) {
    const { cup } = game.level;
    if (name === 'start') {
      particles = [];
      popups = [];
      shake = surface = 0;
    } else if (name === 'catch') {
      surface = 1;
      if (game.caught % 3 === 1) burst(data.x, data.y + cup.height * (1 - fillRatio(game)) * .52, 5, ['#fff', C.aqua, C.water]);
      if (game.caught % SCORING.milestone === 0) {
        popups.push({ x: cup.x, y: cup.y - 20, text: '+' + SCORING.milestone * SCORING.drop, life: .8 });
      }
    } else if (name === 'win') {
      shake = reducedMotion() ? 0 : 4;
      burst(cup.x, cup.y + 30, 47, [C.aqua, C.gold, C.coral, C.pencilShine, '#fff'], true);
    } else if (name === 'loss') shake = reducedMotion() ? 0 : 3;
  }

  function frame(game, dt, time) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(paper, 0, 0);
    const k = dpr * scale;
    shake *= Math.exp(-10 * dt);
    surface *= Math.exp(-5 * dt);
    ctx.setTransform(k, 0, 0, k, (offsetX + Math.sin(time * 78) * shake) * dpr, offsetY * dpr);
    if (game.phase === 'ready') {
      hero(time);
      return;
    }
    board();
    for (const r of game.level.rails) rail(r);
    for (const source of game.level.sources) nozzle(source, time, game.pouring && game.emitted < WATER.supply);
    pencil(game, time);
    const { cup: target } = game.level;
    cup(target.x, target.y, target.width, target.height, fillRatio(game), time, game.phase === 'win');
    for (const drop of game.drops) drawDrop(drop);
    const motion = game.phase === 'paused' ? 0 : dt;
    particles = particles.filter(p => p.life > 0);
    for (const p of particles) {
      p.life -= motion;
      p.vy += 220 * motion;
      p.x += p.vx * motion;
      p.y += p.vy * motion;
      ctx.globalAlpha = Math.max(0, p.life / p.initial);
      if (p.confetti) spark(p.x, p.y, p.size * 1.5, p.color);
      else oval(p.x, p.y, p.size, p.size, p.color);
    }
    popups = popups.filter(p => p.life > 0);
    for (const p of popups) {
      p.life -= motion;
      if (!reducedMotion()) p.y -= motion * 31;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 3));
      ctx.font = '800 15px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#f4ffff';
      ctx.lineWidth = 4;
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = C.navy;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'start';
  }

  return { resize, position, frame, event };
}
