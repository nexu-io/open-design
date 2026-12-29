import { WIDTH, HEIGHT, PALETTE, exposure } from "./config.js";

const TAU = Math.PI * 2;
const SYSTEM_FONT = "system-ui, sans-serif";

function ink(g, x, y, radiusX, radiusY, fill, rotation = 0) {
  g.fillStyle = fill;
  g.beginPath();
  g.ellipse(x, y, radiusX, radiusY, rotation, 0, TAU);
  g.fill();
}

function round(g, x, y, w, h, r, fill) {
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
}

function path(g, fill, draw) {
  g.beginPath();
  draw(g);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}

function shade(g, y, bottom, colors) {
  const gradient = g.createLinearGradient(0, y, 0, bottom);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function glow(g, x, y, radius, inner) {
  const fill = g.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, inner);
  fill.addColorStop(1, "transparent");
  return fill;
}

function star(g, x, y, radius, color, points = 4, twist = 0) {
  path(g, color, p => {
    for (let i = 0; i < 2 * points; i++) {
      const a = i * Math.PI / points + twist - Math.PI / 2;
      const r = i % 2 ? radius * .39 : radius;
      p.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
  });
}

function flower(g, x, y, size, petals) {
  g.save();
  g.translate(x, y);
  g.scale(size, size);
  ink(g, 1, 8, 11, 4, "#25472845");
  path(g, "#35663b", p => { p.moveTo(-1, 8); p.quadraticCurveTo(-4, 0, 0, -14); p.lineTo(2, -14); p.quadraticCurveTo(-1, 0, 1, 8); });
  ink(g, -5, 0, 5, 2, "#82b54f", .5);
  ink(g, 5, -3, 5, 2, "#a4ca5c", -.53);
  for (let i = 0; i < 5; i++) {
    const a = i * TAU / 5;
    ink(g, Math.cos(a) * 5, -14 + Math.sin(a) * 5, 5.5, 2.8, petals, a);
  }
  ink(g, 0, -14, 3.5, 3, "#f2b44d");
  ink(g, -1, -15, 1.3, 1, "#fff0a2");
  g.restore();
}

function tuft(g, x, y, size, color) {
  path(g, color, p => {
    p.moveTo(x - size * .62, y);
    p.quadraticCurveTo(x - size * .72, y - size * .66, x - size, y - size * .85);
    p.quadraticCurveTo(x - size * .3, y - size * .7, x - size * .23, y - size * .24);
    p.quadraticCurveTo(x - size * .3, y - size, x + size * .12, y - size * 1.17);
    p.quadraticCurveTo(x - size * .01, y - size * .65, x + size * .14, y - size * .29);
    p.quadraticCurveTo(x + size * .4, y - size * .86, x + size * .9, y - size * .82);
    p.quadraticCurveTo(x + size * .63, y - size * .48, x + size * .5, y);
  });
}

function meadow(g, image, holes) {
  g.fillStyle = shade(g, 0, HEIGHT, ["#264d57", "#1e5040", "#122923"]);
  g.fillRect(0, 0, WIDTH, HEIGHT);
  if (image.naturalWidth) {
    const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    g.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
  }

  g.save();
  g.beginPath();
  g.roundRect(12, 12, WIDTH - 24, HEIGHT - 24, 28);
  g.clip();
  g.globalAlpha = .95;
  g.fillStyle = shade(g, 0, 275, PALETTE.sky);
  g.fillRect(12, 12, WIDTH - 24, 300);
  g.globalAlpha = 1;
  ink(g, 1012, 77, 167, 167, glow(g, 1012, 77, 167, "#fff6a89e"));
  ink(g, 1012, 77, 42, 42, shade(g, 39, 119, ["#fff8ba", "#f6d676"]));

  for (const [x, y, s] of [[170, 83, 1], [430, 62, .68], [801, 111, .83], [1138, 114, .69]]) {
    ink(g, x, y, 78 * s, 10 * s, "#fff7ca50");
    ink(g, x + 11 * s, y - 5 * s, 44 * s, 12 * s, "#fffbd65b");
    ink(g, x - 15 * s, y - 6 * s, 24 * s, 15 * s, "#fffbd648");
  }

  path(g, "#b5c685", p => {
    p.moveTo(0, 160); p.bezierCurveTo(215, 78, 272, 185, 448, 149);
    p.bezierCurveTo(661, 94, 615, 107, 799, 152); p.bezierCurveTo(995, 207, 1040, 91, 1280, 173);
    p.lineTo(WIDTH, 310); p.lineTo(0, 310);
  });
  path(g, "#7ea879", p => {
    p.moveTo(0, 181); p.bezierCurveTo(172, 227, 251, 116, 431, 169);
    p.bezierCurveTo(601, 220, 685, 204, 819, 166); p.bezierCurveTo(1080, 101, 1053, 188, 1280, 179);
    p.lineTo(WIDTH, 310); p.lineTo(0, 310);
  });
  path(g, shade(g, 180, 707, PALETTE.field), p => {
    p.moveTo(0, 214); p.bezierCurveTo(238, 148, 349, 223, 552, 207);
    p.bezierCurveTo(838, 191, 1069, 183, 1280, 213); p.lineTo(WIDTH, HEIGHT); p.lineTo(0, HEIGHT);
  });
  path(g, "#488d4861", p => {
    p.moveTo(0, 390); p.bezierCurveTo(350, 160, 610, 355, 1280, 246); p.lineTo(WIDTH, 281);
    p.bezierCurveTo(664, 450, 417, 237, 0, 445);
  });
  path(g, "#bfda653e", p => {
    p.moveTo(0, 560); p.bezierCurveTo(376, 699, 891, 315, 1280, 355); p.lineTo(WIDTH, 408);
    p.bezierCurveTo(798, 371, 414, 710, 0, 614);
  });

  const fence = x => 216 - 16 * Math.sin(x / 180);
  for (let x = 20; x < WIDTH; x += 51) {
    for (const y of [-22, -9]) {
      path(g, y === -22 ? "#cfa967" : "#a67948", p => {
        p.moveTo(x, fence(x) + y); p.lineTo(x + 52, fence(x + 52) + y);
        p.lineTo(x + 52, fence(x + 52) + y + 5); p.lineTo(x, fence(x) + y + 5);
      });
    }
    const y = fence(x);
    ink(g, x + 5, y, 11, 4, "#46643d59");
    round(g, x - 4, y - 29, 8, 29, 3, shade(g, y - 29, y, ["#f4cc86", "#9c663d"]));
    ink(g, x + 1, y - 18, 1.3, 1.3, "#724e34");
  }

  let seed = 29;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 380; i++) {
    const x = 16 + random() * 1248;
    const y = 222 + random() * 477;
    if (holes.some(h => Math.hypot((x - h.x) * .62, (y - h.y) * 1.8) < 74)) continue;
    const scale = .35 + (y - 200) / 810;
    if (i % 12 === 0) flower(g, x, y, scale, i % 24 ? "#fff7c8" : "#ffc77d");
    else if (i % 3 === 0) tuft(g, x, y, (5 + random() * 12) * scale, "#d7e87a63");
    else ink(g, x, y, (2 + random() * 8) * scale, scale * 1.3, i % 2 ? "#264d2b29" : "#e7f48947", -.2);
  }

  for (const [x, y, s] of [[17, 677, 37], [55, 694, 30], [1220, 704, 27], [1263, 648, 40], [1182, 690, 20], [92, 705, 17]]) {
    tuft(g, x, y, s, "#235a39");
    tuft(g, x + 10, y + 7, s * .66, "#80af50");
    flower(g, x + 13, y - 14, s / 24, "#fff0bb");
  }
  g.fillStyle = shade(g, 638, 714, ["#142c2500", "#152e26a8"]);
  g.fillRect(12, 638, WIDTH - 24, 76);
  g.restore();
}

function burrowBack(g) {
  ink(g, 0, 16, 105, 29, "#29452873");
  ink(g, 0, 4, 101, 31, shade(g, -26, 34, PALETTE.bark));
  ink(g, 0, -5, 88, 25, shade(g, -30, 20, ["#dfae6d", "#9e6342"]));
  ink(g, 0, -3, 76, 19, shade(g, -24, 18, PALETTE.soil.slice().reverse()));
  ink(g, 0, 4, 65, 12.5, "#262020");
  for (const [x, y, r] of [[-97, 2, 5], [-83, -16, 3], [80, -14, 3], [93, 4, 5], [56, -23, 3]]) {
    ink(g, x, y, r, r * .58, "#edbe7ba8", -.2);
  }
}

function burrowLip(g, number) {
  path(g, shade(g, 11, 34, ["#bb784b", "#724730"]), p => {
    p.moveTo(-85, 9); p.quadraticCurveTo(0, 31, 85, 9);
    p.quadraticCurveTo(79, 35, 0, 35); p.quadraticCurveTo(-67, 35, -85, 9);
  });
  path(g, "#e5a96e", p => {
    p.moveTo(-69, 16); p.quadraticCurveTo(0, 30, 69, 16);
    p.quadraticCurveTo(40, 30, 0, 30); p.quadraticCurveTo(-40, 30, -69, 16);
  });
  tuft(g, -89, 19, 14, "#568e46");
  tuft(g, 83, 19, 11, "#8eb850");
  if (!number) return;
  ink(g, 0, 33, 14, 11, "#254320d9");
  g.fillStyle = "#f5e8af";
  g.font = "800 14px " + SYSTEM_FONT;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(number, 0, 33);
}

function eyes(g, y, closed) {
  if (closed) {
    g.beginPath();
    g.moveTo(-25, y + 1); g.quadraticCurveTo(-19, y + 6, -12, y);
    g.moveTo(12, y); g.quadraticCurveTo(19, y + 6, 25, y + 1);
    g.strokeStyle = "#3f2624";
    g.lineWidth = 3;
    g.lineCap = "round";
    g.stroke();
    return;
  }
  for (const x of [-19, 19]) {
    ink(g, x, y, 9, 10.5, "#fff4d8");
    ink(g, x + 1.8, y + 1, 5.4, 7.1, "#2c2323");
    ink(g, x + 3.3, y - 2, 2, 2.3, "#fffdf1");
  }
}

function mole(g, golden, blink) {
  const body = golden ? ["#c58444", "#78452c"] : ["#a36850", "#654130"];
  ink(g, 0, -37, 51, 51, shade(g, -79, 12, body));
  ink(g, 0, -5, 30, 21, "#d7a370");
  for (const x of [-41, 41]) {
    ink(g, x, -50, 14, 13, body[0]);
    ink(g, x, -50, 8, 7, "#de907a");
    ink(g, x, -5, 15, 9, shade(g, -15, 4, [body[0], body[1]]));
    for (let i = -1; i <= 1; i++) ink(g, x + i * 4, -2, 1.2, 2.7, "#593f32");
  }
  ink(g, 0, -40, 39, 34, shade(g, -75, -12, ["#c58f68", "#a26950"]));
  ink(g, 0, -27, 31, 19, shade(g, -42, -9, ["#f5c999", "#d89b6c"]));
  for (const x of [-25, 25]) ink(g, x, -30, 7, 3.5, "#ee9a7d", x * .012);
  eyes(g, -47, blink);
  ink(g, 0, -23, 11.5, 8, "#58322b");
  round(g, -4.5, -23, 9, 7, 2, "#fff4d8");
  ink(g, 0, -32, 9.5, 6.4, shade(g, -38, -25, ["#d9827b", "#984b4e"]));
  ink(g, -2.5, -34.5, 3.1, 1.5, "#ffd0b8");
  const helmet = golden ? ["#fff5aa", "#f5c751", "#d5792f"] : ["#d9f38d", "#93c454", "#497943"];
  path(g, shade(g, -105, -55, helmet), p => {
    p.moveTo(-46, -60); p.bezierCurveTo(-48, -82, -30, -105, 0, -105);
    p.bezierCurveTo(26, -105, 48, -84, 47, -60);
  });
  path(g, "#ffffff2d", p => {
    p.moveTo(-37, -78); p.quadraticCurveTo(-13, -107, 16, -96);
    p.quadraticCurveTo(-12, -96, -25, -73);
  });
  round(g, -52, -67, 104, 12, 6, shade(g, -68, -54, [helmet[0], helmet[2]]));
  ink(g, 0, -72, 12, 12, helmet[2]);
  star(g, 0, -72, 8, golden ? "#fff9cc" : "#fef1a6", 5);
}

function critter(g, blink) {
  for (const x of [-20, 20]) {
    const angle = x * .013;
    ink(g, x, -75, 14, 34, shade(g, -111, -44, ["#fff2de", "#d7a5a5"]), angle);
    ink(g, x, -80, 7, 24, "#efa7aa", angle);
    ink(g, x - 2, -88, 2, 11, "#ffd3c6", angle);
  }
  ink(g, 0, -29, 45, 38, shade(g, -68, 9, ["#fff8e2", "#dcc0af"]));
  for (const x of [-33, 33]) ink(g, x, -29, 11, 6, "#eb9f9d");
  eyes(g, -41, blink);
  ink(g, 0, -21, 10, 6, "#b36c79");
  round(g, -4, -20, 8, 8, 2, "#fffcee");
  ink(g, 0, -25, 7, 4.7, "#eea1a2");
  for (const x of [-34, 34]) ink(g, x, -3, 14, 8, "#fff4dd");
}

function bomb(g, time) {
  ink(g, 0, -36, 44, 43, shade(g, -82, 7, ["#738080", "#393e4a", "#232638"]));
  ink(g, -18, -58, 11, 16, "#bcc8b77d", .81);
  ink(g, -23, -62, 4, 7, "#ecedcf8f", .9);
  round(g, -13, -88, 29, 15, 4, shade(g, -88, -74, ["#a8b8a5", "#485259"]));
  g.beginPath();
  g.moveTo(3, -87);
  g.bezierCurveTo(4, -105, 19, -101, 26, -105);
  g.lineWidth = 5;
  g.lineCap = "round";
  g.strokeStyle = "#cc9b61";
  g.stroke();
  const radius = 17 + Math.sin(time * 39) * 5;
  ink(g, 27, -106, 27, 27, glow(g, 27, -106, 27, "#ffa455a1"));
  star(g, 27, -106, radius, "#ffc46a", 5, time * 4);
  star(g, 27, -106, radius * .57, "#fff2bb", 4);
  path(g, "#e68c67", p => { p.moveTo(0, -55); p.lineTo(16, -26); p.lineTo(-16, -26); });
  round(g, -1.8, -46, 3.6, 10, 1, "#342c32");
  ink(g, 0, -32, 1.9, 1.9, "#342c32");
}

function sprite(g, kind, time, blink = false) {
  if (kind === "bomb") bomb(g, time);
  else if (kind === "critter") critter(g, blink);
  else mole(g, kind === "gold", blink);
}

export function paintGuide(canvas) {
  const g = canvas.getContext("2d");
  g.translate(40, 64);
  g.scale(.56, .56);
  sprite(g, canvas.dataset.target, .2);
}

function mallet(g, x, y, age) {
  g.save();
  g.translate(x, y);
  g.rotate(-.53 - Math.sin(Math.min(1, age / .23) * Math.PI) * .65);
  g.translate(13, -36);
  round(g, -6, -6, 12, 85, 6, shade(g, 0, 70, ["#ffe597", "#b56837"]));
  round(g, -6, 39, 12, 35, 5, "#7b4b39");
  round(g, -37, -18, 74, 36, 11, shade(g, -18, 18, ["#ffd57f", "#c67c44", "#77402b"]));
  round(g, -37, -18, 15, 36, 7, shade(g, -18, 18, ["#fff3b0", "#d1aa63"]));
  round(g, 22, -18, 15, 36, 7, shade(g, -18, 18, ["#fff3b0", "#d1aa63"]));
  round(g, -25, -15, 47, 4, 2, "#fff6b17d");
  star(g, 0, 0, 9, "#fff5b6", 5);
  g.restore();
}

const DEMO = ["mole", null, "gold", "critter", "mole", null, null, "bomb", "mole"];

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext("2d", { alpha: false });
    this.backdrop = document.createElement("canvas");
    this.backdrop.width = WIDTH;
    this.backdrop.height = HEIGHT;
    this.image = new Image();
    this.image.addEventListener("load", () => this.cacheMeadow());
    this.image.src = "./assets/bg.jpg";
    this.motion = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.time = 0;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.labels = [];
    this.swings = [];
    this.shake = 0;
    this.banner = 0;
  }

  resize(holes) {
    this.holes = holes;
    const box = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(box.width * dpr));
    this.canvas.height = Math.max(1, Math.round(box.height * dpr));
    this.cacheMeadow();
  }

  cacheMeadow() {
    if (this.holes) meadow(this.backdrop.getContext("2d"), this.image, this.holes);
  }

  hitTest(x, y, game) {
    return this.holes.findIndex((hole, i) => {
      const dx = (x - hole.x) / hole.scale;
      const dy = (y - hole.y) / hole.scale;
      const lift = exposure(game.holes[i].target);
      return (dx / 99) ** 2 + ((dy - 5) / 40) ** 2 <= 1 ||
        (lift >= .3 && Math.abs(dx) <= 54 && dy >= 5 - lift * 113 && dy <= 10);
    });
  }

  effect(event) {
    if (event.type === "fever") { this.banner = 1.35; return; }
    if (event.type === "spawn" || !Number.isInteger(event.index)) return;
    const penalty = event.type === "penalty";
    const empty = event.type === "empty";
    const color = penalty ? PALETTE.penalty : empty ? PALETTE.empty : PALETTE.hit;
    const { x, y, scale } = this.holes[event.index];
    const lift = (event.height || 0) * 65 * scale;
    const origin = y - lift;
    const label = penalty
      ? [event.points ? "−" + event.points : "", event.time ? "−" + Math.ceil(event.time) + "s" : ""].filter(Boolean).join("  ") || "Oops!"
      : "+" + event.points;
    this.swings = this.swings.filter(swing => swing.index !== event.index);
    this.swings.push({ index: event.index, age: 0, lift });
    if (!empty) this.labels.push({ index: event.index, age: 0, label, lift, color, combo: event.combo });
    this.shake = this.motion ? Math.max(this.shake, penalty && event.kind === "bomb" ? 11 : empty ? 0 : 3.6) : 0;
    const amount = empty ? 6 : penalty ? 18 : 23;
    if (!this.motion) return;
    for (let i = 0; i < amount; i++) {
      const angle = Math.random() * TAU;
      const speed = 35 + Math.random() * 205;
      this.particles.push({
        x, y: origin, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 85,
        age: 0, life: .26 + Math.random() * .48, radius: 2 + Math.random() * 7, color, sharp: i % 3 === 0,
      });
    }
  }

  animate(dt) {
    this.time += dt;
    this.shake *= Math.exp(-dt * 13);
    this.banner = Math.max(0, this.banner - dt);
    for (const swing of this.swings) swing.age += dt;
    for (const label of this.labels) label.age += dt;
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 310 * dt;
    }
    this.swings = this.swings.filter(swing => swing.age < .24);
    this.labels = this.labels.filter(label => label.age < .76);
    this.particles = this.particles.filter(p => p.age < p.life);
  }

  draw(game, dt) {
    this.animate(game.phase === "paused" ? 0 : dt);
    const g = this.g;
    const w = this.canvas.width;
    const h = this.canvas.height;
    g.setTransform(w / WIDTH, 0, 0, h / HEIGHT, 0, 0);
    g.drawImage(this.backdrop, 0, 0);

    g.save();
    if (this.shake > .15) g.translate(Math.sin(this.time * 103) * this.shake, Math.cos(this.time * 117) * this.shake * .65);
    const ready = game.phase === "ready";
    for (const [i, hole] of this.holes.entries()) {
      const target = game.holes[i].target;
      const time = this.motion ? this.time : 0;
      const kind = ready ? DEMO[i] : target?.kind;
      const lift = ready ? .84 + .16 * Math.sin(time * 2.2 + i * 1.6) : exposure(target);
      g.save();
      g.translate(hole.x, hole.y);
      g.scale(hole.scale, hole.scale);
      burrowBack(g);
      if (kind && lift > 0) {
        g.save();
        g.beginPath();
        g.rect(-78, -130, 156, 144);
        g.clip();
        g.translate(0, 7 + 107 * (1 - lift));
        if (kind === "gold") ink(g, 0, -47, 74, 74, glow(g, 0, -47, 74, "#ffeb8098"));
        sprite(g, kind, time, (time + i * .48) % 3.8 > 3.64);
        g.restore();
      }
      burrowLip(g, ready ? null : i + 1);
      g.restore();
    }

    if (this.motion) {
      for (let i = 0; i < 20; i++) {
        const x = 35 + i * 61 + Math.sin(this.time * .5 + i * 3) * 21;
        const y = 145 + i * 83 % 524 + Math.sin(this.time * 1.3 + i) * 13;
        g.globalAlpha = .38 + .26 * Math.sin(this.time * 2 + i);
        ink(g, x, y, 2 + (i % 5 === 0), 2, "#fff5b4");
      }
      g.globalAlpha = 1;
    }
    for (const swing of this.swings) {
      const { x, y } = this.holes[swing.index];
      g.globalAlpha = Math.min(1, (.24 - swing.age) * 11);
      mallet(g, x + 3, y - swing.lift, this.motion ? swing.age : 0);
    }
    for (const p of this.particles) {
      g.globalAlpha = 1 - p.age / p.life;
      if (p.sharp) star(g, p.x, p.y, p.radius, p.color, 4, p.age * 6);
      else ink(g, p.x, p.y, p.radius * .69, p.radius * .69, p.color);
    }
    for (const label of this.labels) {
      const { x, y } = this.holes[label.index];
      g.globalAlpha = Math.min(1, (.76 - label.age) * 4);
      const height = y - label.lift - 20 - (this.motion ? label.age * 65 : 0);
      this.letter(label.label, x, height, 35, label.color);
      if (label.combo >= 2) this.letter("×" + label.combo + " COMBO", x, height + 25, 16, "#fff5c9");
    }
    g.globalAlpha = 1;
    if (game.fever > 0 && !ready) {
      g.strokeStyle = "#ffde7288";
      g.lineWidth = 4;
      g.beginPath();
      g.roundRect(15, 15, WIDTH - 30, HEIGHT - 30, 26);
      g.stroke();
      if (this.banner > 0) {
        g.globalAlpha = Math.min(1, this.banner * 3);
        const x = this.holes[1].x;
        round(g, x - 133, 54, 266, 60, 30, "#4f3925ef");
        this.letter("FEVER  ×2", x, 84, 38, "#ffe18b");
        g.globalAlpha = 1;
      }
    }
    g.restore();
  }

  letter(text, x, y, size, color) {
    const g = this.g;
    g.font = "950 " + size + "px " + SYSTEM_FONT;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineJoin = "round";
    g.lineWidth = Math.max(3, size * .16);
    g.strokeStyle = "#342b23";
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
  }
}
