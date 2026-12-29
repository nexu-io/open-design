import { clamp, ECHO, exitOf, PALETTES, VIEW } from "./config.js";
import { tramAt } from "./game.js";

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;
const randomAt = seed => {
  const value = Math.sin(seed * 78.233 + 45.13) * 43758.5453;
  return value - Math.floor(value);
};

function polygon(g, points, fill) {
  g.beginPath();
  points.forEach(([x, y], index) => index ? g.lineTo(x, y) : g.moveTo(x, y));
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}

function line(g, points, color, width = 1) {
  g.beginPath();
  points.forEach(([x, y], index) => index ? g.lineTo(x, y) : g.moveTo(x, y));
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

function ellipse(g, x, y, rx, ry, fill) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, TAU);
  g.fillStyle = fill;
  g.fill();
}

function gradient(g, x, top, bottom, stops) {
  const fill = g.createLinearGradient(x, top, x, bottom);
  stops.forEach(([at, color]) => fill.addColorStop(at, color));
  return fill;
}

function round(g, x, y, w, h, radius, fill) {
  g.beginPath();
  g.roundRect(x, y, w, h, radius);
  g.fillStyle = fill;
  g.fill();
}

function diamond(g, x, y, radius, fill) {
  polygon(g, [[x, y - radius], [x + radius * 0.62, y], [x, y + radius], [x - radius * 0.62, y]], fill);
}

function cloud(g, x, y, scale, echo) {
  g.save();
  g.translate(x, y);
  g.scale(scale, scale);
  const fill = gradient(g, 0, -155, 16, [[0, "#fffdf5"], [0.62, echo ? "#ffdfeb" : "#fffbef"], [1, echo ? "#b88fc4" : "#a8c4da"]]);
  g.beginPath();
  g.moveTo(-160, 5);
  g.bezierCurveTo(-159, -12, -133, -33, -98, -31);
  g.bezierCurveTo(-103, -65, -73, -90, -49, -72);
  g.bezierCurveTo(-52, -115, -12, -137, 12, -120);
  g.bezierCurveTo(36, -167, 98, -150, 108, -98);
  g.bezierCurveTo(136, -111, 163, -80, 160, -54);
  g.bezierCurveTo(201, -55, 214, -24, 201, -15);
  g.bezierCurveTo(236, -11, 234, 9, 198, 12);
  g.bezierCurveTo(99, 21, -53, 28, -160, 5);
  g.fillStyle = fill;
  g.fill();
  g.globalAlpha = 0.37;
  g.beginPath();
  g.moveTo(-96, -11);
  g.bezierCurveTo(-41, -32, -37, -5, 0, -29);
  g.bezierCurveTo(44, -56, 53, -17, 98, -38);
  g.bezierCurveTo(133, -50, 152, -29, 165, -24);
  g.bezierCurveTo(77, 7, -19, 15, -96, -11);
  g.fillStyle = echo ? "#bc9ccf" : "#a4c8dc";
  g.fill();
  g.restore();
}

function backdrop(g, palette, image, echo) {
  g.fillStyle = gradient(g, 0, 0, 370, [[0, palette.sky], [0.72, palette.haze], [1, palette.sun]]);
  g.fillRect(0, 0, W, H);
  const halo = g.createRadialGradient(1019, 149, 10, 1019, 149, 230);
  halo.addColorStop(0, "#fff8ce");
  halo.addColorStop(0.28, "#fff0bc91");
  halo.addColorStop(1, "#fff0bc00");
  g.fillStyle = halo;
  g.fillRect(780, 0, 500, 380);
  ellipse(g, 1019, 149, 53, 53, "#fff8d5");
  for (const [x, y, s] of [[198, 155, 1.05], [493, 247, 0.53], [790, 195, 1.17], [1191, 259, 0.71], [89, 268, 0.55]]) cloud(g, x, y, s, echo);
  for (let index = 0; index < 12; index += 1) {
    const x = index * 127 - 61;
    ellipse(g, x, 280 + 28 * randomAt(index), 40 + 70 * randomAt(index + 43), 2 + 5 * randomAt(index + 61), "#fdf8e3a5");
  }
  for (let layer = 0; layer < 3; layer += 1) {
    const ridge = [[0, 371]];
    for (let index = 0; index <= 34; index += 1) {
      const hill = Math.max(0, Math.sin(index * 0.25 + layer * 2));
      ridge.push([index * 40, 347 + layer * 16 - hill * (71 - layer * 9) - randomAt(index + layer * 11) * 23]);
    }
    ridge.push([W + 80, 388], [0, 388]);
    g.globalAlpha = 0.36 + layer * 0.17;
    polygon(g, ridge, layer === 2 ? palette.deep : palette.ridge);
  }
  g.globalAlpha = 1;
  g.fillStyle = gradient(g, 0, 363, H, [[0, palette.ridge], [0.21, palette.sea], [1, palette.deep]]);
  g.fillRect(0, 363, W, H - 363);
  if (image.naturalWidth) {
    const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    g.save();
    g.beginPath();
    g.rect(0, 367, W, H - 367);
    g.clip();
    g.globalAlpha = echo ? 0.16 : 0.31;
    g.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    g.restore();
  }
  g.fillStyle = gradient(g, 0, 363, H, [[0, "#ffe9c359"], [0.19, "#eeffea05"], [0.63, "#09698600"], [1, "#122f58b8"]]);
  g.fillRect(0, 363, W, H - 363);
  line(g, [[0, 363], [W, 363]], "#fff6cf78", 2);
  for (let index = 0; index < 80; index += 1) {
    const depth = randomAt(index * 3 + 20);
    const y = 367 + depth ** 2 * 331;
    const x = randomAt(index * 7 + 91) * W;
    const length = 6 + (14 + depth * 125) * randomAt(index * 13);
    line(g, [[x, y], [x + length, y]], index % 3 ? "#d6ffeb26" : "#ffeec64d", 0.7 + depth * 1.6);
  }
}

function torii(g, x, y, scale, lit) {
  g.save();
  g.translate(x, y);
  g.scale(scale, scale);
  ellipse(g, 3, 1, 62, 11, "#102c465c");
  for (const side of [-1, 1]) {
    const start = side * 42;
    polygon(g, [[start - 7, 0], [start + 8, 0], [side * 36 + 6, -110], [side * 36 - 6, -110]],
      gradient(g, 0, -112, 0, [[0, "#f38d69"], [0.52, "#c75849"], [1, "#963e41"]]));
    line(g, [[start - 3, -12], [side * 36 - 2, -101]], "#ffc29096", 2);
    round(g, start - 10, -10, 21, 11, 2, "#383b4d");
  }
  round(g, -56, -82, 112, 10, 2, "#a24643");
  round(g, -56, -83, 112, 3, 1, "#f9a972");
  polygon(g, [[-65, -108], [65, -108], [59, -99], [-59, -99]], "#e27a57");
  polygon(g, [[-74, -119], [-50, -114], [50, -114], [74, -119], [64, -108], [-64, -108]], "#32394c");
  line(g, [[-72, -120], [-49, -115], [49, -115], [72, -120]], "#74849a", 2);
  round(g, -9, -110, 18, 28, 2, "#534154");
  diamond(g, 0, -96, 5, lit ? "#fff0a6" : "#bd8a72");
  if (lit) {
    const glow = g.createRadialGradient(0, -42, 4, 0, -42, 62);
    glow.addColorStop(0, "#fff8ad90");
    glow.addColorStop(1, "#ffe99a00");
    ellipse(g, 0, -42, 62, 62, glow);
    line(g, [[-24, -3], [-24, -66], [24, -66], [24, -3]], "#fff4b0aa", 2);
  }
  g.restore();
}

function lantern(g, x, y, time, seed) {
  const shift = Math.sin(time * 2 + seed) * 1.5;
  line(g, [[x, y], [x, y - 39], [x + 12, y - 39], [x + 12 + shift, y - 32]], "#253f4e", 3);
  const halo = g.createRadialGradient(x + 12, y - 25, 2, x + 12, y - 25, 23);
  halo.addColorStop(0, "#ffdfa77f");
  halo.addColorStop(1, "#ffdfa700");
  ellipse(g, x + 12, y - 25, 23, 23, halo);
  round(g, x + 7 + shift, y - 33, 10, 14, 3, "#ffe4a7");
  line(g, [[x + 6 + shift, y - 31], [x + 18 + shift, y - 31]], "#ad7055", 2);
  line(g, [[x + 7 + shift, y - 21], [x + 17 + shift, y - 21]], "#ad7055", 2);
}

function pine(g, x, y, scale, flip, tint) {
  g.save();
  g.translate(x, y);
  g.scale(scale * flip, scale);
  line(g, [[0, 0], [1, -18], [9, -34], [12, -51]], "#594955", 5);
  line(g, [[3, -21], [-12, -31], [-24, -32]], "#594955", 3);
  for (const [tx, ty, rx] of [[-19, -33, 23], [16, -48, 25], [10, -60, 18], [24, -55, 17]]) {
    ellipse(g, tx, ty, rx, 8, "#315c63");
    ellipse(g, tx - 2, ty - 4, rx * 0.93, 6, tint);
    ellipse(g, tx - 3, ty - 7, rx * 0.57, 3, "#c8d68c89");
  }
  g.restore();
}

function island(g, [x, y, width], index, palette, time) {
  const depth = Math.min(162, H - y);
  const profile = [[x - 9, y + 4], [x + width + 8, y + 5], [x + width - 7, y + depth * 0.28],
    [x + width * 0.82, y + depth * 0.78], [x + width * 0.63, y + depth], [x + width * 0.21, y + depth * 0.87], [x + 1, y + depth * 0.53]];
  ellipse(g, x + width / 2, y + depth - 3, width * 0.6, 14, "#112f4f50");
  g.save();
  polygon(g, profile, gradient(g, 0, y, y + depth, [[0, "#a4a9a2"], [0.36, "#667d86"], [1, "#314d65"]]));
  g.clip();
  for (let n = 0; n < Math.ceil(width / 16); n += 1) {
    const seed = n + index * 13;
    const xx = x - 10 + n * 17;
    const bend = 10 + randomAt(seed + 12) * 28;
    polygon(g, [[xx, y], [xx + bend, y + 7], [xx - 16 + bend, y + depth * (0.45 + randomAt(seed) * 0.5)],
      [xx - 24, y + depth]], n % 3 === 0 ? "#243c5559" : "#c9c9ad42");
  }
  polygon(g, [[x - 10, y + 12], [x + width + 20, y + 16], [x + width, y + 32], [x - 12, y + 44]], "#b7a78d78");
  polygon(g, [[x - 10, y + depth * 0.76], [x + width + 12, y + depth * 0.64], [x + width + 12, y + depth], [x - 10, y + depth]], "#24637d40");
  g.restore();
  round(g, x - 4, y - 2, width + 8, 14, 7, "#4a7668");
  round(g, x, y - 3, width, 8, 4, palette.grass);
  line(g, [[x + 4, y - 2], [x + width - 5, y - 2]], "#f4dfa98c", 2);
  for (let n = 0; n < width / 8; n += 1) {
    const seed = n + index * 41;
    const xx = x + n * 8 + 2;
    const yy = y - 4 - randomAt(seed) * 4;
    line(g, [[xx, y], [xx - 2 + Math.sin(time * 1.7 + seed) * 2, yy]], n % 3 ? palette.grass : "#e2d597", 1.5);
    if (n % 5 === 0) ellipse(g, xx, yy, 1.7, 1.7, n % 2 ? "#facdb6" : "#fff1a6");
  }
  if (index > 0) pine(g, x + width * 0.2, y, 0.68 + randomAt(index) * 0.23, index % 2 ? 1 : -1, palette.grass);
  lantern(g, x + width - 30, y, time, index);
}

function rail(g, level) {
  const [start, end, y] = level.rail;
  for (let x = start + 32; x < end; x += 100) {
    polygon(g, [[x - 8, y], [x + 10, y], [x + 10, 653], [x - 9, 653]], "#3b5c6b");
    line(g, [[x - 7, y], [x - 7, 641]], "#adac92", 2);
    ellipse(g, x, 649, 28, 4, "#baf0e24e");
  }
  line(g, [[start - 46, y + 3], [end + 46, y + 3]], "#314756", 9);
  line(g, [[start - 46, y - 2], [end + 46, y - 2]], "#c0b99a", 3);
  for (let x = start - 33; x <= end + 36; x += 17) line(g, [[x, y - 3], [x + 4, y + 3]], "#464759", 2);
}

function train(g, tram) {
  g.save();
  g.translate(tram.x, tram.y);
  g.scale(tram.direction, 1);
  ellipse(g, 6, 6, 92, 6, "#1130475e");
  for (const offset of [-38, 36]) {
    ellipse(g, offset - 20, -7, 8, 8, "#243644");
    ellipse(g, offset + 20, -7, 8, 8, "#243644");
    round(g, offset - 37, -54, 72, 44, 7, gradient(g, 0, -54, -10, [[0, "#fff6dc"], [0.64, "#d9e4ca"], [0.65, "#40958a"], [1, "#256c72"]]));
    round(g, offset - 39, -57, 76, 7, 3, "#4b6974");
    line(g, [[offset - 34, -55], [offset + 31, -55]], "#fff0c6", 1);
    for (let win = -26; win < 31; win += 18) {
      round(g, offset + win - 5, -47, 14, 19, 2, "#30536b");
      polygon(g, [[offset + win - 4, -46], [offset + win + 8, -46], [offset + win + 4, -41], [offset + win - 4, -37]], "#9ad8d4bd");
    }
    line(g, [[offset - 33, -23], [offset + 33, -23]], "#f9daa0", 2);
  }
  ellipse(g, 68, -18, 3.5, 3.5, "#fff2ab");
  g.restore();
}

function wings(g, time) {
  const lift = Math.sin(time * 9) * 7;
  for (const side of [-1, 1]) {
    g.save();
    g.scale(side, 1);
    g.beginPath();
    g.moveTo(2, 3);
    g.bezierCurveTo(14, -22, 42, -25, 73, -43 + lift);
    g.bezierCurveTo(68, -25, 55, -7, 41, 2);
    g.lineTo(52, -2);
    g.quadraticCurveTo(45, 12, 24, 12);
    g.lineTo(31, 14);
    g.quadraticCurveTo(18, 24, 3, 14);
    g.closePath();
    g.shadowColor = "#a1ffed";
    g.shadowBlur = 17;
    g.fillStyle = gradient(g, 0, -36, 20, [[0, "#fff5c8"], [0.43, "#ddfff1"], [1, "#40bcc794"]]);
    g.fill();
    g.shadowBlur = 0;
    g.strokeStyle = "#fff8da";
    g.lineWidth = 1.4;
    g.stroke();
    for (let feather = 0; feather < 4; feather += 1) {
      line(g, [[7 + feather * 4, 8 + feather * 2], [20 + feather * 7, -3 + feather], [43 + feather * 6, -22 + lift + feather * 5]], "#329faa72", 1.2);
    }
    g.restore();
  }
}

function rider(g, p, time, scale = 1, aim = 0) {
  g.save();
  g.translate(p.x, p.y);
  g.scale(scale, scale);
  g.rotate(p.wings ? clamp(p.vy / 1900 + aim * 0.11, -0.25, 0.25) : 0);
  g.scale(p.facing, 1);
  if (p.wings) wings(g, time);
  const stride = p.grounded ? Math.sin(time * 23) * Math.min(6, Math.abs(p.vx) / 32) : -3;
  g.beginPath();
  g.moveTo(-3, -8);
  g.quadraticCurveTo(-25, -14 + Math.sin(time * 12) * 5, -35, -5);
  g.quadraticCurveTo(-17, -1, -5, -2);
  g.fillStyle = "#e7835e";
  g.fill();
  line(g, [[-5, 5], [-7 + stride, 14], [-3 + stride, 16]], "#243951", 5);
  line(g, [[4, 5], [3 - stride, 14], [8 - stride, 16]], "#37516b", 5);
  round(g, -10, -11, 20, 22, 6, gradient(g, 0, -11, 11, [[0, "#fff0d0"], [0.55, "#debea1"], [1, "#69758a"]]));
  line(g, [[-8, -7], [6, 7]], "#367b83", 3);
  ellipse(g, 8, 2, 4, 5, "#f1a782");
  ellipse(g, 2, -15, 9, 10, "#ffd4af");
  g.beginPath();
  g.moveTo(-7, -12);
  g.quadraticCurveTo(-13, -27, 2, -27);
  g.quadraticCurveTo(15, -26, 12, -18);
  g.lineTo(4, -19);
  g.lineTo(-4, -13);
  g.fillStyle = "#263b55";
  g.fill();
  line(g, [[-6, -21], [0, -24], [7, -23]], "#7398ae", 1.5);
  ellipse(g, 8, -15, 1.15, 1.2, "#263a51");
  round(g, -8, -9, 18, 4, 2, "#e98a65");
  g.restore();
}

function seal(g, x, y, time, index) {
  const bob = Math.sin(time * 3.1 + index) * 5;
  g.save();
  g.translate(x, y + bob);
  const halo = g.createRadialGradient(0, 0, 4, 0, 0, 33);
  halo.addColorStop(0, "#fff4be92");
  halo.addColorStop(1, "#fff3b800");
  ellipse(g, 0, 0, 33, 33, halo);
  g.beginPath();
  g.arc(0, 0, 15, time + index, time + index + Math.PI * 1.51);
  g.strokeStyle = "#fff5bc";
  g.lineWidth = 1.55;
  g.stroke();
  diamond(g, 0, 0, 12, "#fff6ca");
  polygon(g, [[0, -10], [0, 11], [6, 0]], "#f0a85e");
  diamond(g, 12, -10, 3, "#fff4e5");
  g.restore();
}

function rift(g, x, y, time) {
  g.save();
  g.translate(x, y);
  const halo = g.createRadialGradient(0, 0, 5, 0, 0, 50);
  halo.addColorStop(0, "#f5adff95");
  halo.addColorStop(1, "#e6aaff00");
  ellipse(g, 0, 0, 50, 50, halo);
  const shape = [[0, -32], [18, -15], [13, 9], [0, 34], [-19, 12], [-15, -11], [0, -32]];
  polygon(g, shape, gradient(g, 0, -32, 34, [[0, "#f9d0f2"], [0.56, "#675495"], [1, "#be84c9"]]));
  line(g, shape, "#ffeaf6", 2);
  line(g, [[0, -32], [-4, -10], [7, 1], [-8, 13], [0, 34]], "#ffecfac7", 1.7);
  for (let i = 0; i < 4; i += 1) {
    const angle = i * TAU / 4 + time;
    diamond(g, Math.cos(angle) * 30, Math.sin(angle) * 37, 2.6, "#ffe2f2");
  }
  g.restore();
}

function gust(g, [x, y, w, h, force], time, echo) {
  const direction = Math.sign(force) * (echo ? -1 : 1);
  for (let i = 0; i < 12; i += 1) {
    const xx = x + 8 + randomAt(i + x) * (w - 16);
    const phase = ((time * 0.55 + i / 12) % 1);
    const yy = y + 13 + (direction > 0 ? phase : 1 - phase) * (h - 26);
    line(g, [[xx - 4, yy - 9 * direction], [xx, yy], [xx + 3, yy + 11 * direction]], "#ddfff46b", 1.3);
    if (i % 4 === 0) line(g, [[xx - 4, yy + 6 * direction], [xx + 3, yy + 11 * direction], [xx + 6, yy + 4 * direction]], "#f3ffdbad", 1);
  }
}

const EFFECTS = {
  seal: [19, "#fff0a7", 117, 0.68], rift: [31, "#f5b9ff", 235, 0.78],
  shatter: [18, "#e0cbff", 157, 0.65], wing: [15, "#d7fff0", 95, 0.58],
  splash: [27, "#d2f6f4", 165, 0.7], win: [54, "#ffed9f", 235, 1.15],
  rewind: [20, "#aeefff", 112, 0.75], tram: [9, "#ffe6af", 75, 0.5],
};

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext("2d", { alpha: false });
    this.buffer = document.createElement("canvas");
    this.buffer.width = W;
    this.buffer.height = H;
    this.image = new Image();
    this.image.src = "./assets/bg.jpg";
    this.particles = [];
    this.labels = [];
    this.wave = null;
    this.shake = 0;
    this.time = 0;
    this.look = { x: 0, y: 0 };
    this.trail = 0;
    this.reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  reset() {
    this.particles.length = 0;
    this.labels.length = 0;
    this.wave = null;
    this.shake = 0;
  }

  consume(events) {
    for (const { type, x, y, label } of events) {
      const effect = EFFECTS[type];
      if (effect) {
        const [count, color, speed, life] = effect;
        for (let n = 0; n < (this.reduceMotion ? count / 3 : count); n += 1) {
          const angle = Math.random() * TAU;
          const velocity = speed * (0.25 + Math.random() * 0.75);
          const vx = Math.cos(angle) * velocity;
          const vy = Math.sin(angle) * velocity - (type === "splash" ? 92 : 0);
          this.particles.push({ x, y, vx, vy, color, life, age: 0, size: 1.3 + Math.random() * 3.7 });
        }
      }
      if (label) this.labels.push({ x, y, text: label, age: 0, color: type === "rift" ? "#ffdcfc" : "#fff5d6" });
      if (["shatter", "splash", "win", "rewind"].includes(type)) {
        this.wave = { x, y, age: 0, color: effect[1] };
        this.shake = this.reduceMotion ? 0 : type === "rewind" ? 2 : 7;
      }
    }
  }

  effects(dt, p, rewind) {
    if (p.wings || rewind) {
      this.trail += dt;
      if (this.trail > 0.037) {
        this.trail = 0;
        this.particles.push({ x: p.x - p.facing * (19 + Math.random() * 14), y: p.y + Math.random() * 15,
          vx: -p.facing * 38, vy: 15, color: rewind ? "#acdefe" : "#f1fdd7", life: 0.45, age: 0, size: 2.3 });
      }
    }
    this.particles = this.particles.filter(particle => particle.age < particle.life);
    this.labels = this.labels.filter(label => label.age < 1.05);
    const g = this.g;
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      g.globalAlpha = clamp(1 - p.age / p.life, 0, 1);
      diamond(g, p.x, p.y, p.size, p.color);
    }
    for (const label of this.labels) {
      label.age += dt;
      g.globalAlpha = clamp((1.05 - label.age) * 2, 0, 1);
      g.font = "700 18px system-ui";
      g.textAlign = "center";
      g.lineWidth = 3;
      g.strokeStyle = "#243d57";
      const x = clamp(label.x, 105, W - 105);
      const y = label.y - 32 - label.age * 46;
      g.strokeText(label.text, x, y);
      g.fillStyle = label.color;
      g.fillText(label.text, x, y);
    }
    if (this.wave && this.wave.age < 0.5) {
      this.wave.age += dt;
      g.globalAlpha = clamp(0.79 - this.wave.age * 1.55, 0, 1);
      g.beginPath();
      g.arc(this.wave.x, this.wave.y, 3 + this.wave.age * 342, 0, TAU);
      g.strokeStyle = this.wave.color;
      g.lineWidth = 3;
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  draw(game, dt, pointer) {
    this.time += dt;
    this.look.x += (pointer.x - this.look.x) * Math.min(1, dt * 5);
    this.look.y += (pointer.y - this.look.y) * Math.min(1, dt * 5);
    const t = this.time;
    const g = this.g;
    const sx = this.canvas.width / W;
    const sy = this.canvas.height / H;
    g.setTransform(sx, 0, 0, sy, 0, 0);
    const palette = game.echo ? ECHO : PALETTES[game.level.tint];
    const imageReady = Boolean(this.image.naturalWidth);
    if (this.cachedPalette !== palette || this.cachedImage !== imageReady) {
      backdrop(this.buffer.getContext("2d"), palette, this.image, game.echo);
      this.cachedPalette = palette;
      this.cachedImage = imageReady;
    }
    const lookPower = this.reduceMotion ? 0 : 1;
    const bx = this.look.x * 8 * lookPower;
    const by = this.look.y * 5 * lookPower;
    g.drawImage(this.buffer, -11 + bx, -7 + by, W + 22, H + 14);
    this.shake = Math.max(0, this.shake - dt * 26);
    g.save();
    g.translate(Math.sin(t * 113) * this.shake, Math.cos(t * 137) * this.shake * 0.62);
    for (let i = 0; i < 36; i += 1) {
      const y = 380 + randomAt(i * 19) * 337;
      const x = ((randomAt(i * 3) * W + t * (8 + i % 4 * 3)) % (W + 90)) - 45;
      const length = 12 + randomAt(i * 4) * 71 + (y - 380) / 11;
      g.globalAlpha = 0.32 + 0.22 * Math.sin(t * 1.7 + i);
      line(g, [[x, y], [x + length, y]], i % 2 ? "#d2f7e8" : "#fff0bc", i % 6 === 0 ? 2 : 1);
    }
    g.globalAlpha = 1;
    for (let i = 0; i < 29; i += 1) {
      const y = 374 + randomAt(i + 287) * 313;
      const x = 1019 + (randomAt(i + 93) - 0.5) * (70 + (y - 374) * 0.82);
      const w = 4 + randomAt(i + 139) * 24;
      g.globalAlpha = 0.3 + 0.21 * Math.sin(t * 3 + i);
      line(g, [[x, y], [x + w, y]], "#fff6c8", 1.5);
    }
    g.globalAlpha = 1;
    for (let i = 0; i < 6; i += 1) {
      const x = (t * (12 + i * 1.2) + 530 + i * 45) % (W + 110) - 40;
      const y = 193 + i * 12 + Math.sin(t * 0.7 + i) * 12;
      const up = Math.sin(t * 5 + i) * 3;
      line(g, [[x - 8, y + up - 2], [x - 3, y - 1], [x, y + 1], [x + 4, y - 1], [x + 8, y + up - 1]], "#445a72a2", 1.3);
    }
    torii(g, 1032, 399, 0.45, false);
    torii(g, 1080, 410, 0.58, false);
    for (const current of game.level.gusts) gust(g, current, t, game.echo);
    rail(g, game.level);
    train(g, tramAt(game.level, game.phase === "title" ? t + 3.5 : game.time));
    game.level.islands.forEach((land, index) => island(g, land, index, palette, t));
    const gate = exitOf(game.level);
    torii(g, gate.x, gate.y - 2, 0.91, game.unlocked() || game.phase === "title");
    game.level.seals.forEach(([x, y], index) => {
      if (!(game.collected & (1 << index))) seal(g, x, y, t, index);
    });
    game.level.rifts.forEach(([x, y], index) => {
      if (!(game.broken & (1 << index))) rift(g, x, y, t);
    });
    const p = game.phase === "title" ? {
      x: 858 + Math.sin(t * 0.85) * 52, y: 316 + Math.sin(t * 1.3) * 18,
      wings: true, facing: 1, vy: Math.cos(t * 1.3) * 135,
    } : game.player;
    rider(g, p, t, game.phase === "title" ? 1.52 : 1, this.look.y);
    this.effects(dt, p, game.rewinding);
    if (game.rewinding) {
      g.strokeStyle = "#c4eaff82";
      g.lineWidth = 9;
      g.strokeRect(4, 4, W - 8, H - 8);
    }
    g.restore();
  }
}
