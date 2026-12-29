import { FIELD, PLAYER, TEAMS } from './config.js';

const { width, height, floor, leftGoal, rightGoal, goalHeight, goalDepth, ballRadius } = FIELD;
const TAU = Math.PI * 2;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const scenery = document.createElement('canvas');
  scenery.width = width;
  scenery.height = height;
  const backdrop = scenery.getContext('2d', { alpha: false });
  const image = new Image();
  let tint;
  image.onload = () => { tint = undefined; };
  image.src = './assets/bg.jpg';

  const particles = [];
  const captions = [];
  const trail = [];
  let phase = 0;
  let shake = 0;
  let pulse = 0;
  let titleLast = true;
  let trailTimer = 0;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');

  function gradient(context, top, bottom, stops) {
    const fill = context.createLinearGradient(0, top, 0, bottom);
    stops.forEach(([at, color]) => fill.addColorStop(at, color));
    return fill;
  }

  function oval(x, y, rx, ry, fill) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function path(points, fill, stroke, weight = 1) {
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    if (fill) {
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = weight;
      ctx.stroke();
    }
  }

  function rounded(x, y, w, h, radius, fill) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function bakeScenery(stageTint) {
    if (image.naturalWidth) {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      backdrop.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    } else {
      backdrop.fillStyle = gradient(backdrop, 0, height, [[0, '#226784'], [.47, '#92d8cd'], [.51, '#e9bd78'], [1, '#b46f48']]);
      backdrop.fillRect(0, 0, width, height);
    }
    backdrop.globalAlpha = .14;
    backdrop.fillStyle = stageTint;
    backdrop.fillRect(0, 0, width, height);
    backdrop.globalAlpha = 1;
    backdrop.fillStyle = gradient(backdrop, 0, height, [[0, '#12394268'], [.41, '#14383b09'], [.66, '#163a3a00'], [1, '#352430b5']]);
    backdrop.fillRect(0, 0, width, height);
    tint = stageTint;
  }

  function field() {
    path([[171, 296], [789, 296], [932, 473], [28, 473]], '#ffedaf27', '#fff3cead', 2.5);
    path([[480, 296], [480, 473]], null, '#fff3ceaa', 2.5);
    ctx.beginPath();
    ctx.ellipse(480, 385, 82, 29, 0, 0, TAU);
    ctx.strokeStyle = '#fff3ceaa';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    oval(480, 385, 4, 2, '#fff3cee0');
    for (const side of [1, -1]) {
      const at = side === 1 ? 0 : width;
      const x = offset => at + offset * side;
      path([[x(96), 389], [x(204), 389], [x(239), 447], [x(49), 447]], null, '#fff3ce98', 2.5);
    }
    const glow = ctx.createRadialGradient(480, 391, 20, 480, 391, 430);
    glow.addColorStop(0, '#fff2b225');
    glow.addColorStop(1, '#fff2b200');
    oval(480, 392, 435, 82, glow);
  }

  function goal(line, side, front) {
    const x = line - goalDepth * side;
    const top = floor - goalHeight;
    const backTop = top + 25;
    const backFloor = floor + 5;
    if (front) {
      const paint = side === 1 ? '#bdfce6' : '#ffc0aa';
      path([[line, floor], [line, top], [x, backTop]], null, '#3c514a', 10);
      path([[line, floor], [line, top], [x, backTop]], null, paint, 6);
      path([[line - 1, floor - 3], [line - 1, top + 1], [x, backTop]], null, '#fff9db', 2);
      for (let i = 0; i < 3; i++) {
        const y = top + 23 + i * 27;
        path([[line, y], [line, y + 7]], null, side === 1 ? '#4e9f92' : '#cb6b5a', 5);
      }
      return;
    }
    oval((x + line) / 2, backFloor + 1, 42, 8, '#3d34395b');
    path([[line, top], [x, backTop], [x, backFloor], [line, floor]], '#15464b49', '#254c526c', 4);
    for (let i = 1; i < 7; i++) {
      const t = i / 7;
      path([[line, top + goalHeight * t], [x, backTop + (backFloor - backTop) * t]], null, '#fffbd39a');
    }
    for (let i = 1; i < 6; i++) {
      const t = i / 6;
      path([[line + (x - line) * t, top + (backTop - top) * t], [line + (x - line) * t, floor + (backFloor - floor) * t]], null, '#fffbd39a');
    }
  }

  function footballer(actor, kit, idle, side) {
    const x = actor.x;
    const y = floor - actor.z;
    const pace = Math.min(Math.abs(actor.vx) / PLAYER.speed, 1);
    const stride = Math.sin(actor.gait) * pace * 11;
    const breath = Math.sin(phase * 3 + side) * (idle ? 2.5 : 1);
    const extension = actor.kick > 0 ? Math.sin(actor.kick / PLAYER.kickDuration * Math.PI) * 25 : 0;
    oval(x, floor + 4, 29 - actor.z * .055, 7, actor.z > 3 ? '#4a38363f' : '#4a38366a');

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(actor.facing, 1);
    ctx.lineJoin = ctx.lineCap = 'round';
    const rearFoot = -10 - stride;
    const nearFoot = 10 + stride + extension;
    const raisedFoot = actor.z > 5 ? -5 : 0;
    path([[-11, -20], [rearFoot - 2, -10 + raisedFoot], [rearFoot, -4 + raisedFoot]], null, kit.dark, 10);
    rounded(rearFoot - 5, -7 + raisedFoot, 15, 8, 4, kit.shorts);
    path([[8, -21], [nearFoot - 3, -9 - extension * .45], [nearFoot, -4 - extension * .65]], null, kit.light, 10);
    rounded(nearFoot - 6, -8 - extension * .65, 19, 9, 4, kit.shorts);
    path([[nearFoot - 4, -2 - extension * .65], [nearFoot + 10, -2 - extension * .65]], null, kit.trim, 2);

    ctx.translate(0, breath);
    path([[-14, -43], [-23, -28 + stride * .4]], null, kit.dark, 10);
    oval(-24, -27 + stride * .4, 5, 5, kit.skin);
    rounded(-16, -27, 31, 13, 5, kit.shorts);
    rounded(-18, -51, 37, 30, 10, gradient(ctx, -51, -21, [[0, kit.light], [.37, kit.main], [1, kit.dark]]));
    path([[-13, -44], [-11, -25]], null, '#fff9de69', 2);
    ctx.fillStyle = '#fff8e0';
    ctx.font = '900 13px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(kit.number, 2, -29);
    path([[15, -44], [22, -33 - stride * .45]], null, kit.main, 9);
    oval(23, -31 - stride * .45, 5, 5, kit.skin);

    oval(-1, -65, 29, 29, kit.shorts);
    oval(1, -67, 26.5, 27, gradient(ctx, -94, -40, [[0, '#ffe0aa'], [.35, kit.skin], [1, '#713f3d']]));
    oval(-24, -65, 6, 7, kit.skin);
    oval(25, -65, 6, 5, kit.skin);
    ctx.beginPath();
    ctx.moveTo(-27, -67);
    ctx.bezierCurveTo(-34, -94, -8, -103, 11, -96);
    ctx.quadraticCurveTo(25, -96, 28, -81);
    ctx.quadraticCurveTo(10, -75, -3, -84);
    ctx.quadraticCurveTo(-7, -73, -19, -75);
    ctx.lineTo(-22, -64);
    ctx.fillStyle = kit.hair;
    ctx.fill();
    path([[-23, -84], [-12, -92], [1, -92]], null, '#fff2d732', 2);
    path([[-22, -78], [-7, -80], [14, -78], [25, -81]], null, kit.trim, 4.5);
    path([[4, -74], [13, -75]], null, kit.hair, 2.4);
    path([[18, -73], [24, -72]], null, kit.hair, 2);
    oval(10, -69, 3.8, 4.2, '#fff5dd');
    oval(21, -68, 3, 3.6, '#fff5dd');
    oval(12, -69, 1.9, 2.5, '#222c33');
    oval(22, -68, 1.6, 2.1, '#222c33');
    path([[12, -56], [20, -57]], null, '#622f36', 2);
    oval(1, -61, 5, 2.4, '#ffad8d6e');
    ctx.restore();
    if (!idle) {
      path([[x - 5, y - 110], [x + 5, y - 110], [x, y - 104]], kit.trim);
    }
  }

  function soccerBall(ball) {
    const y = floor - ball.z;
    oval(ball.x, floor + 3, Math.max(5, 15 - ball.z * .035), 4, '#4e3a4053');
    ctx.save();
    ctx.translate(ball.x, y);
    ctx.rotate(ball.spin);
    const surface = ctx.createRadialGradient(-4, -5, 0, 0, 1, ballRadius + 1);
    surface.addColorStop(0, '#fffdf2');
    surface.addColorStop(.68, '#f0ecd4');
    surface.addColorStop(1, '#819d9c');
    oval(0, 0, ballRadius, ballRadius, surface);
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, ballRadius - .6, 0, TAU);
    ctx.clip();
    for (let i = 0; i < 5; i++) {
      const angle = i * TAU / 5;
      path([[Math.cos(angle) * 4, Math.sin(angle) * 4], [Math.cos(angle) * 14, Math.sin(angle) * 14]], null, '#698386', 1);
      oval(Math.cos(angle) * 12, Math.sin(angle) * 12, 2.7, 2.7, '#12333c');
    }
    path(Array.from({ length: 5 }, (_, i) => [Math.cos(i * TAU / 5) * 4.7, Math.sin(i * TAU / 5) * 4.7]), '#12333c');
    ctx.restore();
    ctx.restore();
    oval(ball.x - 4, y - 6, 2.7, 1.4, '#ffffffc7');
  }

  function effect(event) {
    const { type, x, z, index, combo } = event;
    if (!Number.isFinite(x)) return;
    const y = floor - z;
    const goalScored = type === 'goal';
    const strong = type === 'kick' || type === 'header' || type === 'post';
    const count = goalScored ? 58 : strong ? 15 : 7;
    const colors = index === 1 ? ['#ff9a83', '#ffe69b', '#fff4cb'] : ['#a9ffd2', '#ffde78', '#fff5c9'];
    if (!motion.matches) {
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const speed = (goalScored ? 300 : 155) * (.32 + Math.random() * .68);
        const life = (goalScored ? .65 : .24) + Math.random() * .33;
        particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 45, life, max: life,
          size: 2 + Math.random() * (goalScored ? 6 : 3), color: colors[i % colors.length], angle });
      }
      shake = goalScored ? 10 : strong ? Math.max(shake, 2.6) : shake;
    }
    if (goalScored || type === 'header' || combo > 1) {
      const label = goalScored ? (index === 0 ? 'GOAL!  +1' : 'CPU GOAL  +1') :
        combo > 1 ? `×${combo} COMBO` : 'HEADER!';
      captions.push({ x: Math.max(125, Math.min(width - 125, x)), y: y - 32, label,
        color: colors[0], life: goalScored ? .94 : .66, size: goalScored ? 31 : 18 });
    }
    if (goalScored) pulse = .18;
  }

  function clearEffects() {
    particles.length = captions.length = trail.length = 0;
    shake = pulse = trailTimer = 0;
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 340 * dt;
      ctx.save();
      ctx.globalAlpha = Math.min(p.life / p.max * 1.5, 1);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle + p.life * 7);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * .66);
      ctx.restore();
    }
    for (let i = captions.length - 1; i >= 0; i--) {
      const label = captions[i];
      label.life -= dt;
      if (label.life <= 0) {
        captions.splice(i, 1);
        continue;
      }
      if (!motion.matches) label.y -= 30 * dt;
      ctx.save();
      ctx.globalAlpha = Math.min(1, label.life * 5);
      ctx.textAlign = 'center';
      ctx.font = `italic 950 ${label.size}px system-ui`;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#11343e';
      ctx.lineWidth = 6;
      ctx.strokeText(label.label, label.x, label.y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.label, label.x, label.y);
      ctx.restore();
    }
  }

  function draw(game, dt) {
    const title = game.phase === 'title';
    const animDt = game.phase === 'paused' ? 0 : dt;
    phase += animDt;
    if (title && !titleLast) clearEffects();
    titleLast = title;
    if (tint !== game.stage.tint) bakeScenery(game.stage.tint);
    ctx.drawImage(scenery, 0, 0);
    shake = Math.max(0, shake - animDt * 45);
    ctx.save();
    if (shake && !motion.matches) ctx.translate(Math.sin(phase * 132) * shake, Math.cos(phase * 117) * shake * .5);
    field();
    goal(leftGoal, 1, false);
    goal(rightGoal, -1, false);
    const drift = motion.matches ? 0 : Math.sin(phase * 2);
    const player = title ? { ...game.player, x: 202 + drift * 10, z: Math.max(0, drift) * 7 } : game.player;
    const cpu = title ? { ...game.cpu, x: 758 + drift * 10, z: Math.max(0, -drift) * 7 } : game.cpu;
    footballer(player, TEAMS[0], title, 1);
    footballer(cpu, TEAMS[1], title, -1);

    const ball = title ? { x: 480 + drift * 92, z: 13 + Math.abs(drift) * 15, spin: phase * 2 } : game.ball;
    trailTimer += animDt;
    if (!title && !motion.matches && trailTimer >= .018 && Math.abs(ball.vx) > 320 && !game.goalDelay && game.phase === 'playing') {
      trailTimer = 0;
      trail.push({ x: ball.x, z: ball.z, life: .17, last: ball.last });
    }
    for (let i = trail.length - 1; i >= 0; i--) {
      const ghost = trail[i];
      ghost.life -= animDt;
      if (ghost.life <= 0) {
        trail.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = ghost.life * 1.45;
      oval(ghost.x, floor - ghost.z, 9, 9, ghost.last === 1 ? '#d9ffb3' : '#ffd596');
    }
    ctx.globalAlpha = 1;
    soccerBall(ball);
    goal(leftGoal, 1, true);
    goal(rightGoal, -1, true);
    effects(animDt);
    if (pulse > 0) {
      ctx.fillStyle = `rgba(255, 224, 144, ${pulse * .7})`;
      ctx.fillRect(0, 0, width, height);
      pulse = Math.max(0, pulse - animDt);
    }
    ctx.restore();
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(rect.width * scale));
    canvas.height = Math.max(1, Math.round(rect.height * scale));
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  }

  new ResizeObserver(resize).observe(canvas);
  resize();
  return { draw, effect, clearEffects };
}
