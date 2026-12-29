import { HEIGHT, METALS, PARK_START, SOCKETS, WIDTH } from './config.js';

const TAU = Math.PI * 2;
const FLIGHT = 0.26;
const FALL_TIME = 0.86;
const midpoint = (a, b) => (a + b) / 2;
const ease = (t) => 1 - (1 - t) ** 3;

function linear(ctx, x1, y1, x2, y2, stops) {
  const gradient = ctx.createLinearGradient(x1, y1, x2, y2);
  for (const [position, color] of stops) gradient.addColorStop(position, color);
  return gradient;
}

function rect(ctx, x, y, width, height, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function circle(ctx, x, y, radius, fill) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function ring(ctx, x, y, radius, color, width = 1) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function track(ctx, points, width, color, dx = 0, dy = 0) {
  ctx.beginPath();
  points.forEach(({ x, y }, index) => {
    if (index) ctx.lineTo(x + dx, y + dy);
    else ctx.moveTo(x + dx, y + dy);
  });
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function label(ctx, content, x, y, color, size = 8, weight = 800, align = 'left') {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.fillStyle = color;
  ctx.fillText(content, x, y);
}

function plate(ctx, points, metal) {
  const y1 = Math.min(...points.map(({ y }) => y)) - 21;
  const y2 = Math.max(...points.map(({ y }) => y)) + 21;
  track(ctx, points, 48, '#1418154d', 1, 7);
  track(ctx, points, 44, metal.dark, 0, 3);
  track(ctx, points, 41, metal.edge);
  track(ctx, points, 37, linear(ctx, 42, y1, 318, y2, [
    [0, metal.light], [.22, metal.mid], [.56, metal.mid], [.76, metal.edge], [1, metal.mid],
  ]));
  track(ctx, points, 26, '#140c182b', 0, 2);
  track(ctx, points, 24, linear(ctx, 25, y1, 327, y2, [
    [0, '#ffffff7c'], [.24, '#ffffff15'], [.48, '#ffffff51'], [.66, '#ffffff0c'], [1, '#ffffff55'],
  ]), 0, -2);

  for (let i = 1; i < points.length; i++) {
    const { x, y } = points[i - 1];
    const end = points[i];
    ctx.save();
    ctx.translate(midpoint(x, end.x), midpoint(y, end.y));
    ctx.rotate(Math.atan2(end.y - y, end.x - x));
    for (let offset = -5; offset <= 5; offset += 5) {
      rect(ctx, -7, offset - 1, 14, 2, 1, '#18202968');
      rect(ctx, -6, offset + 1, 12, 1, .5, '#fff9dd68');
    }
    ctx.restore();
  }
  for (const { x, y } of points) {
    circle(ctx, x, y, 15, metal.edge);
    ring(ctx, x, y, 15.7, '#fff4d67f', 1.2);
  }
}

function socket(ctx, x, y, target = 0) {
  circle(ctx, x, y + 1, 13.5, '#fff0c37b');
  circle(ctx, x, y, 12.7, linear(ctx, x, y - 13, x, y + 13, [
    [0, '#3c312c'], [.46, '#69615a'], [1, '#f9ddae'],
  ]));
  circle(ctx, x, y, 10.6, '#25282a');
  circle(ctx, x, y + .6, 8.7, linear(ctx, x, y - 9, x, y + 9, [
    [0, '#080e12'], [.64, '#1a2225'], [1, '#5d4e3f'],
  ]));
  if (target) {
    ring(ctx, x, y, 12.3, '#fff2b4', 2);
    ctx.globalAlpha *= target;
    ring(ctx, x, y, 17.3, '#fff2b4', 1.7);
    ctx.globalAlpha /= target;
  }
}

function bolt(ctx, x, y, angle, lift = 0) {
  circle(ctx, x + 1, y + 3 + lift * .4, 13, '#15161468');
  ctx.save();
  ctx.translate(x, y - lift);
  ctx.rotate(angle);
  ctx.beginPath();
  for (let i = 0; i < 6; i++) ctx.lineTo(Math.cos(i * TAU / 6) * 13.5, Math.sin(i * TAU / 6) * 13.5);
  ctx.closePath();
  ctx.fillStyle = linear(ctx, -8, -13, 8, 13, [[0, '#fff2c4'], [.24, '#d2a979'], [.6, '#775130'], [1, '#482d21']]);
  ctx.fill();
  circle(ctx, 0, -.6, 10.4, linear(ctx, -6, -10, 6, 10, [
    [0, '#fff8e8'], [.24, '#fff0ce'], [.48, '#dfb777'], [.56, '#ba8552'], [.77, '#f4ca8a'], [1, '#a36742'],
  ]));
  ring(ctx, 0, -.6, 9.6, '#fff5d189', .8);
  track(ctx, [{ x: -5.4, y: 0 }, { x: 5.4, y: 0 }], 3.6, '#4b3327');
  track(ctx, [{ x: 0, y: -5.4 }, { x: 0, y: 5.4 }], 3.6, '#4b3327');
  track(ctx, [{ x: -4.3, y: 1 }, { x: 4.3, y: 1 }], .8, '#ac7c51');
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.back = document.createElement('canvas');
    this.back.width = WIDTH * 2;
    this.back.height = HEIGHT * 2;
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.photo = new Image();
    this.photo.onload = () => this.paintCabinet();
    this.photo.src = './assets/bg.jpg';
    this.clock = 0;
    this.paintCabinet();
    this.clear();
  }

  clear() {
    this.falls = [];
    this.sparks = [];
    this.popups = [];
    this.flights = [];
    this.shake = 0;
    this.feedback = null;
  }

  paintCabinet() {
    const ctx = this.back.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = linear(ctx, 0, 0, WIDTH, HEIGHT, [[0, '#a47951'], [.29, '#e8bd87'], [.71, '#d5a775'], [1, '#836147']]);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.photo.naturalWidth) {
      const scale = Math.max(WIDTH / this.photo.naturalWidth, HEIGHT / this.photo.naturalHeight);
      const w = this.photo.naturalWidth * scale;
      const h = this.photo.naturalHeight * scale;
      ctx.drawImage(this.photo, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    }

    ctx.fillStyle = linear(ctx, 0, 0, 0, HEIGHT, [
      [0, '#101c23'], [.18, '#20343b'], [.225, '#233a3ef0'], [.26, '#35291a17'],
      [.73, '#281c1314'], [.81, '#222c2ac4'], [.89, '#192b30'], [1, '#101c23'],
    ]);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    rect(ctx, 34, 148, 292, 344, 16, '#37251810');
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#5d402928';
    ctx.stroke();
    for (let i = 0; i < PARK_START; i++) {
      const { x, y } = SOCKETS[i];
      circle(ctx, x, y, 3, '#5b402641');
      circle(ctx, x, y + 1, 1.2, '#fff0c876');
    }
    for (const x of [35, 325]) {
      for (const y of [146, 495]) {
        circle(ctx, x, y, 4.2, '#51382cd3');
        circle(ctx, x, y - 1, 3.4, '#b59473');
        track(ctx, [{ x: x - 1.6, y }, { x: x + 1.6, y: y - 2 }], 1, '#493728');
      }
    }
    rect(ctx, 33, 511, 294, 51, 11, '#152127');
    rect(ctx, 34, 510, 292, 49, 10, linear(ctx, 0, 510, 0, 559, [[0, '#35464a'], [.33, '#26363b'], [1, '#19292e']]));
    ctx.strokeStyle = '#f0d4a85b';
    ctx.stroke();
    label(ctx, 'P A R K I N G   S O C K E T S', 180, 521, '#e0bf8f', 6.2, 750, 'center');
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2.5);
    const width = Math.max(1, Math.round(bounds.width * ratio));
    const height = Math.max(1, Math.round(bounds.height * ratio));
    if (width === this.canvas.width && height === this.canvas.height) return;
    this.canvas.width = width;
    this.canvas.height = height;
  }

  effect(event, game) {
    if (['reset', 'undo'].includes(event.type)) this.clear();
    if (event.type === 'empty') this.feedback = { socket: event.socket, time: 0 };
    if (event.type === 'move') {
      this.flights = this.flights.filter(({ from, to }) => from !== event.from && to !== event.from && to !== event.to);
      if (!this.motion.matches) this.flights.push({ from: event.from, to: event.to, time: 0 });
      return;
    }
    if (event.type !== 'drop') return;

    const origin = SOCKETS[event.from];
    if (!this.motion.matches) {
      this.shake = Math.min(6, 2 + event.dropped.length);
      event.dropped.forEach((index) => {
        const points = game.level.plates[index].map((socketIndex) => SOCKETS[socketIndex]);
        const pivot = points[Math.floor(points.length / 2)];
        this.falls.push({ index, points, pivot, time: 0, direction: index % 2 ? -1 : 1 });
        for (let i = 0; i < 15; i++) {
          const { x, y } = points[i % points.length];
          const angle = Math.random() * TAU;
          const speed = 35 + Math.random() * 125;
          this.sparks.push({
            x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 45,
            time: 0, life: .25 + Math.random() * .42, size: 1 + Math.random() * 2,
            color: i % 3 ? METALS[index % METALS.length].light : '#ffcf77',
          });
        }
      });
    }
    this.popups.push({
      x: Math.max(76, Math.min(WIDTH - 76, origin.x)), y: origin.y - 22,
      time: 0, text: `+${event.points}`, extra: event.combo > 1 ? `×${event.combo} COMBO` : 'PLATE FREE',
    });
  }

  update(dt, frozen) {
    if (frozen) return;
    this.clock += dt;
    this.shake = Math.max(0, this.shake - dt * 27);
    for (const [list, lifetime] of [[this.falls, FALL_TIME], [this.flights, FLIGHT], [this.sparks, 0], [this.popups, 1.1]]) {
      for (let index = list.length - 1; index >= 0; index--) {
        const item = list[index];
        item.time += dt;
        if (item.time >= (lifetime || item.life)) list.splice(index, 1);
      }
    }
    if (this.feedback) this.feedback.time += dt;
  }

  draw(game, keyboardSocket) {
    const { ctx, canvas, clock } = this;
    ctx.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / HEIGHT, 0, 0);
    ctx.drawImage(this.back, 0, 0, WIDTH, HEIGHT);
    ctx.save();
    const shake = this.motion.matches ? 0 : this.shake;
    ctx.translate(Math.sin(clock * 95) * shake, Math.cos(clock * 77) * shake * .45);

    const isTitle = game.phase === 'title';
    if (isTitle) {
      const x = this.motion.matches ? 180 : 180 + Math.sin(clock * .8) * 52;
      const glow = ctx.createRadialGradient(x, 305, 20, x, 305, 180);
      glow.addColorStop(0, '#ffe4ab60');
      glow.addColorStop(1, '#ffdd9b00');
      ctx.fillStyle = glow;
      ctx.fillRect(20, 146, 320, 347);
    }
    for (const { index, points, pivot, time, direction } of this.falls) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (FALL_TIME - time) * 4);
      ctx.translate(pivot.x + direction * time * 47, pivot.y + time * 32 + time * time * 440);
      ctx.rotate(direction * (time * 1.35 + time * time));
      ctx.translate(-pivot.x, -pivot.y);
      plate(ctx, points, METALS[index % METALS.length]);
      ctx.restore();
    }
    game.level.plates.forEach((indices, index) => {
      if (game.active[index]) plate(ctx, indices.map((id) => SOCKETS[id]), METALS[index % METALS.length]);
    });

    const pulse = this.motion.matches ? .68 : .68 + Math.sin(clock * 6) * .28;
    for (const id of game.level.sockets) {
      const { x, y } = SOCKETS[id];
      const selected = game.selected === id;
      const held = game.hasBolt(id);
      socket(ctx, x, y, !held && game.selected !== null ? pulse : 0);
      if (selected) ring(ctx, x, y, 17.5 + pulse, '#fff0a9', 2.1);
      if (held && !this.flights.some(({ to }) => to === id)) {
        const angle = id * 1.27 + (isTitle && !this.motion.matches ? Math.sin(clock * 1.15 + id * .67) * .35 : 0);
        bolt(ctx, x, y, angle, selected ? 3 : 0);
      }
      if (id === keyboardSocket && game.phase === 'playing') ring(ctx, x, y, 21, '#e7fffb', 2);
    }
    for (const { from, to, time } of this.flights) {
      const start = SOCKETS[from], end = SOCKETS[to], t = ease(time / FLIGHT);
      bolt(ctx, start.x + (end.x - start.x) * t, start.y + (end.y - start.y) * t,
        to * 1.27 - (1 - t) * TAU, Math.sin(t * Math.PI) * 28);
    }
    if (this.feedback && this.feedback.time < .32) {
      const { x, y } = SOCKETS[this.feedback.socket];
      ctx.globalAlpha = 1 - this.feedback.time / .32;
      ring(ctx, x, y, 15 + this.feedback.time * 19, '#fff1bb', 2);
      ctx.globalAlpha = 1;
    }
    for (const { x, y, vx, vy, size, color, time, life } of this.sparks) {
      ctx.globalAlpha = 1 - time / life;
      circle(ctx, x + vx * time, y + vy * time + 180 * time * time, size, color);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    for (const { x, y, time, text, extra } of this.popups) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (1.1 - time) * 4);
      const top = y - (this.motion.matches ? 0 : time * 30);
      rect(ctx, x - 39, top - 21, 78, 37, 9, '#17242cec');
      label(ctx, text, x, top - 3, '#fff2af', 18, 900, 'center');
      label(ctx, extra, x, top + 9, '#d4fff2', 7.5, 850, 'center');
      ctx.restore();
    }
  }
}
