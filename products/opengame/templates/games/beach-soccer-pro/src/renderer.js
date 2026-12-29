import { COLORS, PITCH, VIEW, clamp, mix, project } from './config.js';
import { prepareShot, trajectory } from './game.js';

const { width, height } = VIEW;
const TAU = Math.PI * 2;
const white = COLORS.white;

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, points, stroke, size) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = size;
  ctx.stroke();
}

function polygon(ctx, points, fill) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x, y, end, stops) {
  const fill = ctx.createLinearGradient(x, y, x, end);
  stops.forEach(([at, color]) => fill.addColorStop(at, color));
  return fill;
}

function point(x, depth, h) {
  const position = project(x, depth, h);
  return [position.x, position.y];
}

function drawCourt(ctx, time) {
  const boundary = [point(-315, .02), point(315, .02), point(337, 1.12), point(-337, 1.12)];
  polygon(ctx, boundary, '#ffe5a020');
  line(ctx, [...boundary, boundary[0]], '#a6602840', 6);
  line(ctx, [...boundary, boundary[0]], '#fff3ccab', 3);
  line(ctx, [point(-290, .35), point(290, .35)], '#fff3cc7d', 2);
  line(ctx, [point(-286, .02), point(-275, .35)], '#fff3cc7d', 2);
  line(ctx, [point(286, .02), point(275, .35)], '#fff3cc7d', 2);
  ctx.beginPath();
  ctx.ellipse(...point(0, .62), 126, 32, 0, 0, TAU);
  ctx.strokeStyle = '#fff3cc81';
  ctx.lineWidth = 3;
  ctx.stroke();
  for (const side of [-1, 1]) {
    const x = side * 319;
    const [baseX, baseY] = point(x, .08);
    line(ctx, [[baseX, baseY], [baseX, baseY - 45]], white, 3);
    polygon(ctx, [[baseX, baseY - 44], [baseX + side * (32 + Math.sin(time * 5 + side) * 5), baseY - 36],
      [baseX, baseY - 28]], side === 1 ? COLORS.coral : COLORS.cyan);
  }
}

function drawGoal(ctx, pulse) {
  const half = PITCH.goalHalf;
  const bar = PITCH.bar;
  const front = (x, h) => point(x, 0, h);
  const back = (x, h) => point(x, -.17, h * .96);
  const frame = [front(-half, 0), front(-half, bar), front(half, bar), front(half, 0)];

  polygon(ctx, [back(-half, 0), back(-half, bar), back(half, bar), back(half, 0)], '#19424931');
  polygon(ctx, [frame[1], back(-half, bar), back(half, bar), frame[2]], '#dcfff849');
  polygon(ctx, [frame[0], back(-half, 0), back(-half, bar), frame[1]], '#f1fffb49');
  polygon(ctx, [frame[2], back(half, bar), back(half, 0), frame[3]], '#f1fffb49');
  for (let i = 0; i <= 24; i++) {
    const x = mix(-half, half, i / 24);
    const shift = pulse * Math.sin(i / 24 * Math.PI) * 8;
    line(ctx, [back(x, 0), back(x + shift, bar * .52), back(x, bar), front(x, bar)], '#ffffe9a6', 1.2);
  }
  for (let i = 0; i <= 7; i++) {
    const h = i * bar / 7;
    line(ctx, [front(-half, h), back(-half, h), back(half, h), front(half, h)], '#ffffe9a6', 1.2);
  }
  line(ctx, [frame[0], back(-half, 0), back(half, 0), frame[3]], '#b98f66', 5);
  line(ctx, frame, '#955929', 13);
  line(ctx, frame, '#f2dbad', 10);
  line(ctx, frame.map(([x, y]) => [x - 1, y - 2]), '#fffef0', 5);
  for (const x of [-half, half]) {
    line(ctx, [front(x, 8), front(x, 25)], COLORS.coral, 7);
  }
}

const kits = {
  home: { light: '#37dfd0', dark: '#08646a', shorts: '#124956', skin: '#ad6036', shine: '#efa875', hair: '#251d27' },
  away: { light: '#ff8262', dark: '#b54339', shorts: '#773b42', skin: '#c77f4f', shine: '#ffbc80', hair: '#402529' },
  keeper: { light: '#ffe166', dark: '#e7892d', shorts: '#214d55', skin: '#965332', shine: '#d88a57', hair: '#3a262a' },
};

function drawPlayer(ctx, actor) {
  const { x, y, scale } = project(actor.x, actor.depth);
  const kit = kits[actor.team];
  const stride = actor.stride ?? 0;
  const kick = actor.kick ?? 0;
  const dive = actor.dive ?? 0;
  const flip = actor.flip ?? 0;
  const reach = actor.reach ?? 0;
  ellipse(ctx, x + 5, y + 3, 23 * scale, 7 * scale, '#6e3c2056');

  ctx.save();
  ctx.translate(x, y - (Math.abs(dive) * 12 + Math.sin(flip * Math.PI) * 35) * scale);
  ctx.scale(scale, scale);
  ctx.translate(0, -32);
  ctx.rotate(dive * 1.06 + flip * 5.7 - kick * .22);
  ctx.translate(0, 32);
  const shoulders = [[-12, -42], [12, -42]];
  const legs = [[-7, -25, -15 + stride * 9, 0], [8, -25, 13 - stride * 9 + kick * 20, -4 - kick * 18]];
  legs.forEach(([hx, hy, fx, fy], i) => {
    const knee = [(hx + fx) / 2 + (i ? 4 : -2), (hy + fy) / 2 - kick * i * 6];
    line(ctx, [[hx, hy], knee, [fx, fy]], '#6e4332', 11);
    line(ctx, [[hx, hy], knee, [fx, fy]], i ? kit.shine : kit.skin, 8);
    line(ctx, [[hx, hy], knee], kit.shorts, 10);
    ellipse(ctx, fx + 2, fy, 6.4, 3.6, i ? kit.shine : kit.skin);
  });
  shoulders.forEach(([ax, ay], i) => {
    const side = i ? 1 : -1;
    const handLift = reach * 17 + Math.abs(dive) * 11;
    const end = [side * (22 + Math.abs(dive) * 10), -24 + side * stride * 7 - handLift];
    line(ctx, [[ax, ay], [side * 18, -33 - handLift * .45], end], '#7a4d39', 9);
    line(ctx, [[ax, ay], [side * 18, -33 - handLift * .45], end], i ? kit.shine : kit.skin, 6.5);
    if (actor.team === 'keeper') ellipse(ctx, ...end, 6, 6, white);
  });
  const jersey = gradient(ctx, 0, -47, -22, [[0, kit.light], [1, kit.dark]]);
  polygon(ctx, [[-15, -45], [-7, -49], [8, -49], [15, -44], [11, -25], [-10, -25]], jersey);
  line(ctx, [[-8, -45], [-6, -29]], '#ffffff45', 2);
  line(ctx, [[-10, -25], [10, -25]], kit.shorts, 3.5);
  ctx.font = '800 11px system-ui';
  ctx.textAlign = 'center';
  ctx.fillStyle = white;
  ctx.fillText(actor.number, 1, -33);
  ellipse(ctx, 0, -54, 9.5, 10, kit.skin);
  ellipse(ctx, 2, -53, 7.7, 8.4, kit.shine);
  const facing = actor.team === 'home' ? -1 : 1;
  ellipse(ctx, -1, -60, 10, 5.3, kit.hair);
  ellipse(ctx, facing * -6, -55, 3.5, 5.2, kit.hair);
  ellipse(ctx, facing * 4 + 1, -53, 1.15, 1.2, '#432c29');
  ctx.restore();

  if (actor.active) {
    const lift = Math.sin(actor.time * 6) * 3;
    polygon(ctx, [[x, y - 107 + lift], [x - 7, y - 118 + lift], [x + 7, y - 118 + lift]], COLORS.cyan);
    ellipse(ctx, x, y + 5, 16, 3, '#3bf4dcae');
  }
}

function drawBall(ctx, ball, time, moving) {
  const { x, y, scale } = project(ball.x, ball.depth, ball.h);
  const ground = project(ball.x, ball.depth);
  const radius = PITCH.ball * scale;
  ellipse(ctx, ground.x + 3, ground.y + 2, radius * (1.2 + ball.h * .003), radius * .34, '#61371c5c');
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(moving ? time * 12 : ball.x * .02);
  const fill = ctx.createRadialGradient(-radius * .42, -radius * .52, 1, 0, 0, radius);
  fill.addColorStop(0, '#fffff9');
  fill.addColorStop(.72, '#fff2cd');
  fill.addColorStop(1, '#b3a481');
  ellipse(ctx, 0, 0, radius, radius, fill);
  for (let i = 0; i < 5; i++) {
    const angle = i / 5 * TAU;
    const px = Math.cos(angle) * radius * .66;
    const py = Math.sin(angle) * radius * .66;
    ellipse(ctx, px, py, radius * .17, radius * .20, COLORS.ink);
    line(ctx, [[px * .38, py * .38], [px, py]], '#5477719c', 1);
  }
  ellipse(ctx, 0, 0, radius * .28, radius * .27, COLORS.ink);
  ctx.restore();
}

function drawAim(ctx, game, active) {
  const shot = prepareShot(game.ball, game.aim, game.volley > 0);
  const first = project(game.ball.x, game.ball.depth, game.ball.h);
  const target = trajectory(shot, shot.duration);
  const last = project(target.x, 0, target.h);
  const tint = game.volley ? COLORS.sun : COLORS.mint;
  ctx.save();
  ctx.globalAlpha = active ? 1 : .62;
  for (let i = 1; i < 17; i++) {
    const ball = trajectory(shot, shot.duration * i / 17);
    const dot = project(ball.x, ball.depth, ball.h);
    ellipse(ctx, dot.x + 1, dot.y + 1, mix(4.2, 2, i / 17), mix(4.2, 2, i / 17), '#28484c83');
    ellipse(ctx, dot.x, dot.y, mix(3, 1.5, i / 17), mix(3, 1.5, i / 17), tint);
  }
  ctx.strokeStyle = tint;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(last.x, last.y, active ? 16 : 11, 0, TAU);
  ctx.stroke();
  ellipse(ctx, last.x, last.y, 2.8, 2.8, tint);
  if (active) {
    ctx.strokeStyle = COLORS.sun;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(first.x, first.y, 22, -Math.PI / 2, -Math.PI / 2 + TAU * game.aim.power);
    ctx.stroke();
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.fx = [];
    this.trail = [];
    this.shake = 0;
    this.flash = 0;
    this.kick = 0;
    this.flip = 0;
  }

  fit() {
    const rect = this.canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const pixelsX = Math.round(rect.width * density);
    const pixelsY = Math.round(rect.height * density);
    if (pixelsX && pixelsY && (this.canvas.width !== pixelsX || this.canvas.height !== pixelsY)) {
      this.canvas.width = pixelsX;
      this.canvas.height = pixelsY;
    }
  }

  clear() {
    this.fx.length = 0;
    this.trail.length = 0;
    this.shake = 0;
    this.flash = 0;
    this.kick = 0;
    this.flip = 0;
  }

  event(event) {
    if (['kick', 'pass', 'blocked', 'woodwork', 'saved'].includes(event.type)) {
      const at = project(event.ball.x, event.ball.depth);
      this.burst(at.x, at.y, event.type === 'kick' ? 26 : 13, false);
    }
    if (event.type === 'kick') {
      this.kick = .45;
      this.flip = event.volley ? .45 : 0;
      this.shake = event.volley ? 6 : 3;
    }
    if (event.type === 'woodwork') this.shake = 5;
    if (event.type === 'goal') {
      const at = project(event.ball.x, event.ball.depth, event.ball.h);
      this.burst(at.x, at.y, 20, true);
      this.burst(VIEW.center - 310, 348, 35, true);
      this.burst(VIEW.center + 310, 338, 35, true);
      this.flash = .75;
      this.shake = 9;
    }
  }

  burst(x, y, count, confetti) {
    const tones = confetti ? [COLORS.cyan, COLORS.sun, COLORS.coral, white] : ['#edab61', '#ffe1a2', '#fff1c5'];
    for (let i = 0; i < count; i++) {
      const life = confetti ? mix(.75, 1.6, Math.random()) : mix(.24, .60, Math.random());
      this.fx.push({
        x, y, life, max: life, color: tones[i % tones.length], confetti,
        vx: (Math.random() - .5) * (confetti ? 520 : 210), vy: -Math.random() * (confetti ? 290 : 98),
        size: mix(2, confetti ? 7 : 10, Math.random()), rotation: Math.random() * TAU,
      });
    }
  }

  backdrop(ctx) {
    if (this.image.complete && this.image.naturalWidth) {
      const scale = Math.max(width / this.image.naturalWidth, height / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      ctx.drawImage(this.image, (width - w) / 2, (height - h) / 2, w, h);
    } else {
      ctx.fillStyle = gradient(ctx, 0, 0, height, [[0, '#3bafd3'], [.40, '#a4eef5'], [.41, '#46d6c9'],
        [.50, '#91ead9'], [.52, '#f6d29a'], [1, '#eab274']]);
      ctx.fillRect(0, 0, width, height);
      ellipse(ctx, 1050, 118, 67, 67, '#fff1b0');
    }
    const wash = ctx.createRadialGradient(780, 365, 140, 700, 350, 830);
    wash.addColorStop(0, '#f9c76900');
    wash.addColorStop(1, '#48281d52');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, width, height);
  }

  render(game, dt, aiming) {
    this.fit();
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    this.backdrop(ctx);
    this.shake = Math.max(0, this.shake - dt * 34);
    this.flash = Math.max(0, this.flash - dt * 2.4);
    this.kick = Math.max(0, this.kick - dt);
    this.flip = Math.max(0, this.flip - dt);
    ctx.save();
    ctx.translate(Math.sin(game.time * 147) * this.shake, Math.cos(game.time * 113) * this.shake * .46);
    drawCourt(ctx, game.time);
    drawGoal(ctx, this.flash);

    const liveReplay = game.phase === 'result' && game.replay && game.elapsed < .99;
    const replayIndex = liveReplay ? Math.floor(clamp((game.elapsed - .12) / .87, 0, 1) * (game.replay.length - 1)) : 0;
    const frame = liveReplay ? game.replay[replayIndex] : null;
    const keeper = frame?.keeper ?? game.keeper;
    const ball = frame?.ball ?? game.ball;
    if (game.phase === 'ready' && game.state === 'playing') drawAim(ctx, game, aiming);
    if (game.phase === 'shot' && dt) {
      this.trail.push(project(ball.x, ball.depth, ball.h));
      if (this.trail.length > 12) this.trail.shift();
    } else if (game.phase !== 'shot') {
      this.trail.length = 0;
    }
    this.trail.forEach((dot, i) => ellipse(ctx, dot.x, dot.y, 2 + i * .45, 2 + i * .45,
      game.shot.volley ? '#fff1ad8a' : '#fffce984'));

    const actors = [
      { ...keeper, team: 'keeper', depth: .015, number: '1' },
      ...game.defenders.map((back, i) => ({ ...back, team: 'away', number: i + 4, stride: Math.sin(game.time * 13 + i) * .65 })),
      ...[-1, 1].map(side => ({
        x: side * PITCH.playerLane - side * 23, depth: PITCH.shotDepth + .038, team: 'home',
        number: side < 0 ? '7' : '10', stride: Math.sin(game.time * 4 + side) * .24,
        active: side === game.side && game.state === 'playing' && game.phase === 'ready', time: game.time,
        kick: side === game.side ? Math.sin(this.kick / .45 * Math.PI) : 0,
        flip: side === game.side && this.flip ? 1 - this.flip / .45 : 0,
      })),
      { depth: ball.depth, ball },
    ];
    actors.sort((a, b) => a.depth - b.depth).forEach(actor => {
      if (actor.ball) drawBall(ctx, actor.ball, game.time, game.phase !== 'ready');
      else drawPlayer(ctx, actor);
    });

    this.fx = this.fx.filter(particle => {
      particle.life -= dt;
      if (particle.life <= 0) return false;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += (particle.confetti ? 240 : 118) * dt;
      const progress = particle.life / particle.max;
      ctx.globalAlpha = progress;
      if (particle.confetti) {
        ctx.save();
        ctx.translate(particle.x, particle.y);
        ctx.rotate(particle.rotation + progress * 9);
        ctx.fillStyle = particle.color;
        ctx.fillRect(0, 0, particle.size, particle.size * .52);
        ctx.restore();
      } else {
        const size = particle.size * (1.2 - progress * .5);
        ellipse(ctx, particle.x, particle.y, size, size * .54, particle.color);
      }
      return true;
    });
    ctx.restore();
    if (this.flash) {
      ctx.fillStyle = `rgba(255, 244, 181, ${this.flash * .23})`;
      ctx.fillRect(0, 0, width, height);
    }
  }
}
