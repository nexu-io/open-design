import { FIELD, RULES, TEAMS } from './config.js';
import { clamp } from './game.js';

const { width, height, floor, left, right } = FIELD;
const tau = Math.PI * 2;

export function createRenderer(canvas, reducedMotion = false) {
  const ctx = canvas.getContext('2d');
  const photo = new Image();
  photo.src = './assets/bg.jpg';
  const particles = [];
  const labels = [];
  const trail = [];
  let age = 0, shake = 0, afterglow = 0;

  function gradient(y1, color1, y2, color2) {
    const paint = ctx.createLinearGradient(0, y1, 0, y2);
    paint.addColorStop(0, color1);
    paint.addColorStop(1, color2);
    return paint;
  }

  function shape(points, fill, stroke, weight = 1) {
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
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

  function ellipse(x, y, rx, ry, paint) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, tau);
    ctx.fillStyle = paint;
    ctx.fill();
  }

  function box(x, y, w, h, radius, fill) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function backdrop(stage) {
    ctx.fillStyle = gradient(0, '#3488af', height, '#f0b16c');
    ctx.fillRect(-12, -12, width + 24, height + 24);
    if (photo.complete && photo.naturalWidth) {
      const scale = Math.max((width + 20) / photo.naturalWidth, (height + 20) / photo.naturalHeight);
      const w = photo.naturalWidth * scale, h = photo.naturalHeight * scale;
      ctx.drawImage(photo, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.globalAlpha = 0.19;
    ctx.fillStyle = stage.wash;
    ctx.fillRect(-12, -12, width + 24, height + 24);
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient(0, 'rgba(6,23,50,.30)', 435, 'rgba(6,23,50,0)');
    ctx.fillRect(0, 0, width, 435);
    const vignette = ctx.createRadialGradient(645, 370, 300, 645, 370, 745);
    vignette.addColorStop(0, '#07264800');
    vignette.addColorStop(1, '#07264869');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    for (let i = 0; i < 25; i++) {
      const x = (i * 173 + age * (7 + i % 5)) % width;
      const y = 150 + (i * 137 % 410) + Math.sin(age * 1.6 + i) * 13;
      ctx.globalAlpha = 0.09 + 0.21 * (0.5 + Math.sin(age * 2 + i) * 0.5);
      ellipse(x, y, 1 + i % 3, 1 + i % 2, '#fff6cb');
    }
    ctx.globalAlpha = 1;
  }

  function pitch() {
    shape([[175, 385], [1105, 385], [1305, 693], [-25, 693]],
      gradient(385, '#f5ca7d35', 693, '#9654205c'));
    for (let i = 0; i < 10; i += 2) {
      const top = 175 + i * 93, base = -25 + i * 133;
      shape([[top, 385], [top + 93, 385], [base + 133, 693], [base, 693]], '#fff1b419');
    }
    const line = '#fff6d6a0';
    shape([[36, 646], [177, 396], [1103, 396], [1244, 646], [36, 646]], null, line, 3);
    shape([[640, 397], [640, 646]], null, line, 3);
    ctx.beginPath();
    ctx.ellipse(640, 514, 124, 51, 0, 0, tau);
    ctx.strokeStyle = line;
    ctx.lineWidth = 3;
    ctx.stroke();
    ellipse(640, 514, 6, 3, line);
    shape([[116, 503], [263, 503], [220, 607], [57, 607]], null, line, 3);
    shape([[1164, 503], [1017, 503], [1060, 607], [1223, 607]], null, line, 3);
    ctx.fillStyle = gradient(590, '#21183700', height, '#1b1b32ad');
    ctx.fillRect(0, 590, width, height - 590);
  }

  function net(x, direction, bar, color) {
    ctx.save();
    ctx.translate(x, floor);
    ctx.scale(direction, 1);
    const front = -bar, back = front + 19;
    ellipse(35, 5, 76, 12, '#44284138');
    shape([[0, front], [50, back], [72, -4], [0, 0]], '#24435048', '#fff4d59c', 2);
    for (let i = 1; i < 8; i++) {
      const t = i / 8;
      shape([[0, front * (1 - t)], [50 + 22 * t, back * (1 - t) - 4 * t]], null, '#fff7d897');
      shape([[50 * t, front + 19 * t], [72 * t, -4 * t]], null, '#fff7d897');
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    shape([[0, 0], [0, front], [50, back]], null, '#362f4d', 12);
    shape([[0, 0], [0, front], [50, back]], null, '#ffefc9', 8);
    shape([[0, front + 1], [49, back]], null, color, 4);
    for (let y = front + 18; y < -6; y += 23) shape([[0, y], [0, y + 8]], null, color, 6);
    ctx.restore();
  }

  function limb(points, color, size) {
    shape(points, null, '#192c42', size + 5);
    shape(points, null, color, size);
  }

  function character(actor, team, player, idle) {
    const run = Math.sin(actor.stride) * clamp(Math.abs(actor.vx) / 235, 0, 1);
    const air = actor.z > 1;
    const swing = actor.swing ? Math.sin(actor.swing / RULES.kickWindow * Math.PI) : 0;
    const bob = idle ? Math.sin(age * 4 + (player ? 0 : 2)) * 2 : Math.abs(run) * 4;
    const y = floor - actor.z - bob;
    ellipse(actor.x, floor + 4, 37 - Math.min(actor.z / 10, 18), 9, '#45243d47');
    if (player) {
      ctx.save();
      ctx.globalAlpha = air ? 0.5 : 0.9;
      ellipse(actor.x, floor + 10, 20, 4, team.shirt);
      ctx.restore();
    }
    ctx.save();
    ctx.translate(actor.x, y);
    ctx.scale(actor.face, 1);
    ctx.lineCap = ctx.lineJoin = 'round';

    const rear = air ? -26 : -13 - run * 18;
    const lead = air ? 21 : 11 + run * 22;
    const foot = lead + swing * 42;
    const lift = 8 + (air ? 12 : 0) + swing * 33;
    limb([[-8, -31], [rear + 9, -18], [rear, -8]], '#1f5361', 12);
    box(rear - 10, -13, 24, 12, 5, '#182842');
    box(rear - 9, -8, 22, 4, 2, team.dark);
    limb([[7, -31], [lead + swing * 19, -19 - swing * 15], [foot, -lift]], team.skin, 12);
    box(foot - 7, -lift - 6, 25, 13, 5, '#13273e');
    box(foot - 5, -lift - 4, 21, 5, 2, team.light);
    box(-19, -45, 38, 22, 7, '#192d46');
    box(-16, -43, 32, 16, 5, team.shorts);
    limb([[11, -66], [21 - run * 15, -54], [24 - run * 21, -47]], team.skin, 10);

    shape([[-19, -71], [-8, -76], [13, -75], [22, -66], [14, -42], [-14, -40], [-22, -62]],
      gradient(-74, team.light, -41, team.dark), '#172d44', 4);
    shape([[-16, -63], [16, -66], [14, -56], [-14, -51]], team.shirt);
    ctx.fillStyle = '#10293c';
    ctx.font = '900 13px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(team.number, -1, -48);
    limb([[-15, -65], [-24 + run * 15, -55], [-15 + run * 14, -49]], team.skin, 10);

    ellipse(1, -91, 23, 24, '#17253a');
    ellipse(3, -90, 19, 20, gradient(-111, '#ffd1a2', -69, team.skin));
    ellipse(-15, -88, 6, 7, team.skin);
    shape([[-20, -94], [-20, -105], [-11, -117], [3, -121], [17, -113], [26, -112],
      [21, -98], [13, -104], [8, -98], [-3, -103], [-12, -92]], team.hair, '#19283c', 2);
    shape([[-13, -107], [-4, -114], [10, -114]], null, '#ffffff3b', 3);
    ellipse(12, -91, 2.5, 3.8, '#18263e');
    shape([[8, -97], [16, -97]], null, team.hair, 2.6);
    shape([[11, -81], [17, -82]], null, '#783b3e', 2);
    ctx.restore();
  }

  function pentagon(x, y, size, a) {
    shape(Array.from({ length: 5 }, (_, i) => [x + Math.cos(a + i * tau / 5) * size,
      y + Math.sin(a + i * tau / 5) * size]), '#24344e');
  }

  function football(ball, visible) {
    const y = floor - ball.z, r = RULES.radius;
    for (const ghost of trail) {
      ellipse(ghost.x, floor - ghost.z, r * ghost.life * 3, r * ghost.life * 3, '#f7fff34a');
    }
    if (!visible) return;
    ellipse(ball.x, floor + 6, Math.max(7, 18 - ball.z * 0.05), 4, '#4727355c');
    ctx.save();
    ctx.translate(ball.x, y);
    ctx.rotate(ball.spin);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, tau);
    const gloss = ctx.createRadialGradient(-5, -7, 0, 1, 2, r + 2);
    gloss.addColorStop(0, '#ffffff');
    gloss.addColorStop(0.62, '#fff5db');
    gloss.addColorStop(1, '#8ca5b0');
    ctx.fillStyle = gloss;
    ctx.fill();
    ctx.strokeStyle = '#283753';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.clip();
    pentagon(0, 0, 6, -1);
    for (let i = 0; i < 5; i++) {
      const a = -1 + i * tau / 5;
      shape([[Math.cos(a) * 4, Math.sin(a) * 4], [Math.cos(a) * 14, Math.sin(a) * 14]], null, '#687a8d', 1);
      pentagon(Math.cos(a) * 14, Math.sin(a) * 14, 4.8, a);
    }
    ctx.restore();
    ellipse(ball.x - 5, y - 7, 4, 2, '#ffffffb6');
  }

  function burst(event) {
    if (!['goal', 'volley', 'kick', 'post', 'overtime'].includes(event.kind)) return;
    const goal = event.kind === 'goal';
    const volley = event.kind === 'volley';
    const color = event.rival || event.playerScored === false ? '#ff8c65' : '#58ffe3';
    if (goal || volley || event.kind === 'overtime') {
      labels.push({
        text: goal ? event.playerScored ? 'GOAL!  +1' : 'RIVAL GOAL' : volley ? 'POWER VOLLEY' : 'GOLDEN GOAL',
        sub: goal && event.streak > 1 ? event.streak + ' GOALS IN A ROW' : '',
        x: clamp(event.x ?? width / 2, 210, width - 210), y: goal ? 272 : 317,
        life: goal ? 1.25 : 0.95, color,
      });
    }
    if (reducedMotion || event.x === undefined) return;
    shake = Math.max(shake, goal ? 12 : volley ? 6 : 2.5);
    afterglow = goal ? 0.25 : afterglow;
    const count = goal ? 62 : volley ? 22 : 9;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * tau, v = 80 + Math.random() * (goal ? 470 : 220);
      particles.push({ x: event.x, y: floor - event.z, vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - (goal ? 135 : 0), life: 0.28 + Math.random() * (goal ? 0.8 : 0.33),
        color: [color, '#ffdb75', '#fff5d9'][i % 3], size: 2 + Math.random() * 6, angle: a, goal });
    }
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 410 * dt;
      p.angle += dt * 7;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.globalAlpha = clamp(p.life * 3, 0, 1);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size, -1, p.size * (p.goal ? 1.45 : 2.8), p.size * 0.55);
      ctx.restore();
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) { labels.splice(i, 1); continue; }
      label.y -= reducedMotion ? 0 : dt * 37;
      ctx.save();
      ctx.globalAlpha = clamp(label.life * 4, 0, 1);
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.font = 'italic 950 46px system-ui';
      ctx.lineWidth = 9;
      ctx.strokeStyle = '#152338';
      ctx.strokeText(label.text, label.x, label.y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, label.x, label.y);
      if (label.sub) {
        ctx.font = '900 19px system-ui';
        ctx.lineWidth = 6;
        ctx.strokeText(label.sub, label.x, label.y + 29);
        ctx.fillStyle = '#fff3d2';
        ctx.fillText(label.sub, label.x, label.y + 29);
      }
      ctx.restore();
    }
  }

  function render(game, dt) {
    age += reducedMotion ? 0 : dt;
    const idle = game.phase === 'title';
    const halted = game.phase === 'paused';
    const frame = halted ? 0 : dt;
    shake = Math.max(0, shake - frame * 28);
    afterglow = Math.max(0, afterglow - frame);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.save();
    ctx.translate(Math.sin(age * 90) * shake * 0.7, Math.cos(age * 119) * shake * 0.5);
    backdrop(game.stage);
    pitch();
    net(left, -1, game.stage.bar, TEAMS.player.shirt);
    net(right, 1, game.stage.bar, TEAMS.rival.shirt);
    const player = idle ? { ...game.player, x: 302, z: Math.max(0, Math.sin(age * 2.8)) * 10 } : game.player;
    const rival = idle ? { ...game.rival, x: 943, z: Math.max(0, Math.cos(age * 2.1)) * 11 } : game.rival;
    const ball = idle ? { x: 640 + Math.sin(age * 1.6) * 36, z: 20 + Math.abs(Math.sin(age * 3)) * 36, spin: age * 4 } : game.ball;
    character(rival, TEAMS.rival, false, idle);
    character(player, TEAMS.player, true, idle);
    if (frame) {
      for (const ghost of trail) ghost.life -= frame;
      while (trail.length && (trail[0].life <= 0 || trail.length > 12)) trail.shift();
      if (!reducedMotion && !idle && !game.goalDelay && Math.abs(ball.vx) > 490) {
        trail.push({ x: ball.x, z: ball.z, life: 0.17 });
      }
    }
    football(ball, game.goalDelay <= 0);
    effects(frame);
    ctx.restore();
    if (afterglow) {
      ctx.fillStyle = 'rgba(255,244,201,' + afterglow * 0.5 + ')';
      ctx.fillRect(0, 0, width, height);
    }
  }

  return {
    render, burst,
    reset() {
      particles.length = labels.length = trail.length = 0;
      shake = afterglow = 0;
    },
  };
}
