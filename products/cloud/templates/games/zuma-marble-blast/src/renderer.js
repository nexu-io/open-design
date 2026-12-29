import { BOARD, PALETTE } from "./config.js";

const { width, height, launch, radius } = BOARD;
const TAU = Math.PI * 2;

function surface(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext("2d");
}

function ellipse(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function polygon(ctx, points, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function gradient(ctx, x, top, bottom, ...colors) {
  const paint = ctx.createLinearGradient(x, top, x, bottom);
  colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
  return paint;
}

function randomAt(index) {
  const value = Math.sin(index * 74.673 + 23.083) * 75364.28;
  return value - Math.floor(value);
}

function marbleSprite(color) {
  const ctx = surface(72, 72);
  ctx.scale(2, 2);
  const { light, base, dark, mark } = color;
  const glass = ctx.createRadialGradient(14, 12, 1, 19, 20, 15);
  glass.addColorStop(0, light);
  glass.addColorStop(0.35, base);
  glass.addColorStop(0.73, base);
  glass.addColorStop(1, dark);
  ellipse(ctx, 18, 21, 15, 13, "#0006");
  ellipse(ctx, 18, 18, 14, 14, "#081415");
  ellipse(ctx, 18, 17, radius, radius, glass);
  ellipse(ctx, 13.5, 10, 5.4, 2.3, "#fff9", -0.49);
  ellipse(ctx, 10.7, 12, 1.45, 1.45, "#fffe");
  ctx.strokeStyle = dark;
  ctx.lineWidth = 1.75;
  ctx.lineCap = "round";
  ctx.beginPath();
  switch (mark) {
    case "diamond":
      ctx.moveTo(18, 12); ctx.lineTo(23, 18); ctx.lineTo(18, 24); ctx.lineTo(13, 18); ctx.closePath();
      break;
    case "sun":
      ctx.moveTo(21, 18); ctx.arc(18, 18, 3, 0, TAU);
      for (let i = 0; i < 8; i++) {
        const a = i * TAU / 8;
        ctx.moveTo(18 + Math.cos(a) * 5, 18 + Math.sin(a) * 5);
        ctx.lineTo(18 + Math.cos(a) * 6.6, 18 + Math.sin(a) * 6.6);
      }
      break;
    case "leaf":
      ctx.moveTo(14, 22); ctx.quadraticCurveTo(12, 15, 23, 13);
      ctx.quadraticCurveTo(24, 21, 14, 22); ctx.lineTo(20, 16);
      break;
    case "wave":
      ctx.moveTo(12, 16); ctx.bezierCurveTo(17, 10, 19, 22, 24, 16);
      ctx.moveTo(12, 21); ctx.bezierCurveTo(17, 15, 19, 27, 24, 21);
      break;
    case "ring":
      ctx.arc(18, 18, 5, 0, TAU);
      break;
  }
  ctx.stroke();
  return ctx.canvas;
}

function leaf(ctx, x, y, size, turn, dark, light) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  const paint = ctx.createLinearGradient(0, 0, size, 0);
  paint.addColorStop(0, dark);
  paint.addColorStop(0.62, light);
  paint.addColorStop(1, dark);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(size * 0.25, -size * 0.25, size * 0.72, -size * 0.24, size, 0);
  ctx.bezierCurveTo(size * 0.69, size * 0.22, size * 0.32, size * 0.26, 0, 0);
  ctx.fillStyle = paint;
  ctx.fill();
  ctx.strokeStyle = "#bbcf7740";
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(1, 0);
  ctx.quadraticCurveTo(size * 0.55, -4, size * 0.88, 0);
  ctx.stroke();
  ctx.restore();
}

function frond(ctx, x, y, turn, size, lit) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.lineWidth = 3;
  ctx.strokeStyle = lit ? "#627d48" : "#274438";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(size * 0.35, -size * 0.13, size, 0);
  ctx.stroke();
  for (let i = 1; i < 11; i++) {
    const t = i / 12;
    const length = size * (0.34 - 0.21 * t) * Math.sin(Math.PI * (0.14 + t * 0.85));
    const yy = -size * 0.21 * t * (1 - t);
    leaf(ctx, size * t, yy, length, -1.05 + t * 0.35, "#102b22", lit ? "#609355" : "#294e38");
    leaf(ctx, size * t, yy, length * 0.89, 0.98 - t * 0.28, "#0e2b22", lit ? "#3d7447" : "#214736");
  }
  ctx.restore();
}

function drawGround(ctx, image) {
  ctx.fillStyle = gradient(ctx, 0, 0, height, "#102d28", "#294a36", "#0b211b");
  ctx.fillRect(0, 0, width, height);
  if (image.complete && image.naturalWidth) {
    const fit = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const w = image.naturalWidth * fit;
    const h = image.naturalHeight * fit;
    ctx.globalAlpha = 0.29;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient(ctx, 0, 0, height, "#031e1e66", "#33603f55", "#001b17b8");
    ctx.fillRect(0, 0, width, height);
  }

  const tiles = ["#35574c", "#416358", "#476653", "#3f5e4e", "#3a5744", "#55725b"];
  for (let row = 0; row < 13; row++) {
    for (let col = 0; col < 19; col++) {
      const seed = 1 + row * 19 + col;
      const x = col * 76 - (row % 2) * 38 - 26;
      const y = 47 + row * 52;
      const distance = Math.hypot((x - 610) / 620, (y - 365) / 325);
      ctx.globalAlpha = Math.max(0.09, 0.73 - distance * 0.41) * (0.65 + randomAt(seed) * 0.35);
      polygon(ctx, [[x + 2, y + 5], [x + 68, y + 2], [x + 74, y + 13], [x + 70, y + 48],
        [x + 11, y + 50], [x, y + 39]], tiles[Math.floor(randomAt(seed + 2) * tiles.length)], "#0b3026");
      ctx.strokeStyle = "#a1b49636";
      ctx.beginPath();
      ctx.moveTo(x + 5, y + 9);
      ctx.lineTo(x + 68, y + 6);
      ctx.stroke();
      if (seed % 5 === 0) {
        ctx.strokeStyle = "#193e35";
        ctx.beginPath();
        ctx.moveTo(x + 36, y + 4);
        ctx.lineTo(x + 42, y + 19);
        ctx.lineTo(x + 36, y + 28);
        ctx.lineTo(x + 54, y + 49);
        ctx.stroke();
      }
    }
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < 1550; i++) {
    const x = randomAt(i + 941) * width;
    const y = randomAt(i + 1425) * height;
    ellipse(ctx, x, y, 0.6 + randomAt(i) * 2.4, 0.6 + randomAt(i + 43) * 1.7,
      i % 4 ? "#112e2433" : "#b0bf793c");
  }

  const moss = ctx.createRadialGradient(655, 341, 54, 655, 341, 495);
  moss.addColorStop(0, "#b6c26720");
  moss.addColorStop(1, "#10261900");
  ctx.fillStyle = moss;
  ctx.fillRect(0, 0, width, height);

  drawAltar(ctx);
}

function drawAltar(ctx) {
  ctx.save();
  ctx.translate(launch.x, launch.y);
  ellipse(ctx, 0, 9, 117, 115, "#051e1b76");
  ellipse(ctx, 0, 0, 109, 109, gradient(ctx, 0, -109, 109, "#8a8d5e", "#506957", "#203d34"));
  ellipse(ctx, 0, 0, 101, 101, "#213f35");
  ellipse(ctx, 0, 0, 96, 96, gradient(ctx, 0, -96, 96, "#455e4a", "#2e4a3e"));
  for (let i = 0; i < 36; i++) {
    ctx.save();
    ctx.rotate(i * TAU / 36);
    const tall = i % 3 === 0;
    polygon(ctx, [[-3, -91], [3, -91], [tall ? 6 : 2, -81], [-2, -79]], tall ? "#c1a86a" : "#9c996556");
    if (tall) polygon(ctx, [[0, -76], [4, -71], [0, -66], [-4, -71]], "#172e28");
    ctx.restore();
  }
  ellipse(ctx, 0, 0, 58, 58, "#0e2621");
  ellipse(ctx, 0, -1, 53, 53, gradient(ctx, 0, -55, 55, "#355a48", "#162e28"));
  ctx.restore();
}

function trace(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
}

function drawTrack(ctx, track) {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.save();
  ctx.translate(0, 7);
  trace(ctx, track.points);
  ctx.lineWidth = 61;
  ctx.strokeStyle = "#07171491";
  ctx.stroke();
  ctx.restore();

  trace(ctx, track.points);
  for (const [line, color] of [
    [55, "#20342a"], [49, "#697154"], [43, "#999272"], [36, "#3f4b39"], [31, "#242f28"], [23, "#182b23"],
  ]) {
    ctx.lineWidth = line;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.setLineDash([2, 11]);
  ctx.lineWidth = 1.7;
  ctx.strokeStyle = "#87907362";
  ctx.stroke();
  ctx.setLineDash([]);

  for (let s = 13; s < track.length - 26; s += 31) {
    const { x, y, tx, ty } = track.at(s);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x - ty * side * 19, y + tx * side * 19);
      ctx.lineTo(x - ty * side * 26, y + tx * side * 26);
      ctx.strokeStyle = "#283b31";
      ctx.stroke();
      ellipse(ctx, x - ty * side * 22, y + tx * side * 22, 1.7, 1.4, "#e0c48670");
    }
  }
}

function drawSkull(ctx, end, glow) {
  ctx.save();
  ctx.translate(end.x, end.y);
  const halo = ctx.createRadialGradient(0, 4, 8, 0, 4, 64);
  halo.addColorStop(0, `rgba(255,105,39,${glow * 0.58})`);
  halo.addColorStop(1, "#ff681d00");
  ellipse(ctx, 0, 4, 64, 64, halo);
  ellipse(ctx, 0, 7, 37, 37, "#041410b9");
  ellipse(ctx, 0, 0, 35, 35, gradient(ctx, 0, -35, 35, "#997747", "#3c4633"));
  ellipse(ctx, 0, 0, 30, 30, "#18241e");
  polygon(ctx, [[-24, -10], [-18, -26], [-10, -30], [12, -30], [23, -21], [25, -4],
    [21, 9], [13, 12], [12, 23], [6, 28], [-7, 28], [-13, 22], [-13, 12], [-21, 8]],
  gradient(ctx, 0, -30, 28, "#fff1b9", "#c6a66a", "#695039"), "#4d4631");
  ellipse(ctx, -11, -5, 8.5, 6.7, "#251721", 0.24);
  ellipse(ctx, 11, -5, 8.5, 6.7, "#251721", -0.24);
  if (glow > 0.25) {
    ellipse(ctx, -11, -4, 4.4, 3.1, glow > 0.72 ? "#fff496" : "#e66b3c");
    ellipse(ctx, 11, -4, 4.4, 3.1, glow > 0.72 ? "#fff496" : "#e66b3c");
  }
  polygon(ctx, [[0, -2], [4, 7], [-4, 7]], "#554133");
  ellipse(ctx, 0, 17, 12, 7.4, "#242021");
  for (let x = -8; x <= 8; x += 5.4) {
    ctx.fillStyle = "#d7bd83";
    ctx.fillRect(x, 11, 3.6, 5.5);
  }
  ctx.restore();
}

function drawCanopy(ctx) {
  const shade = ctx.createRadialGradient(640, 359, 315, 640, 359, 714);
  shade.addColorStop(0, "#07191500");
  shade.addColorStop(1, "#030f0cdd");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);
  const banks = [
    [-28, 83, -0.28], [-29, 173, 0.1], [-25, 516, -0.28], [29, 741, -0.97],
    [165, 735, -1.38], [1228, 735, -2.14], [1320, 626, -2.72],
    [1296, 139, -2.95], [1310, 21, 2.71], [376, -23, 2.38], [934, -24, 0.66],
  ];
  banks.forEach(([x, y, turn], i) => {
    for (let k = 0; k < 5; k++) {
      const angle = turn + (k - 2) * 0.34;
      leaf(ctx, x, y, 90 + randomAt(i * 8 + k) * 104, angle, "#091e19", k % 2 ? "#274e38" : "#355f41");
    }
    frond(ctx, x, y, turn + 0.27, 110 + randomAt(i * 12) * 78, true);
    frond(ctx, x, y, turn - 0.41, 94 + randomAt(i + 66) * 68, false);
  });
}

export class Renderer {
  constructor(canvas, reduceMotion) {
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.reduceMotion = reduceMotion;
    this.ground = surface(width, height);
    this.scene = surface(width, height);
    this.canopy = surface(width, height);
    this.sprites = PALETTE.map(marbleSprite);
    drawCanopy(this.canopy);
    this.image = new Image();
    this.image.addEventListener("load", () => { this.track = null; });
    this.image.src = "./assets/bg.jpg";
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.rings = [];
    this.shake = 0;
    this.kick = 0;
  }

  stage(track) {
    this.track = track;
    drawGround(this.ground, this.image);
    this.scene.drawImage(this.ground.canvas, 0, 0);
    drawTrack(this.scene, track);
    this.scene.drawImage(this.canopy.canvas, 0, 0);
  }

  marble(ctx, color, x, y, scale = 1) {
    const size = 36 * scale;
    ctx.drawImage(this.sprites[color], x - size / 2, y - size / 2, size, size);
  }

  launcher(current, next, angle, aiming) {
    const ctx = this.ctx;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    if (aiming) {
      const paint = ctx.createLinearGradient(launch.x, launch.y, launch.x + cos * 183, launch.y + sin * 183);
      paint.addColorStop(0, PALETTE[current].light);
      paint.addColorStop(1, "#fef3c500");
      for (let i = 0; i < 9; i++) {
        const distance = 77 + i * 12;
        ellipse(ctx, launch.x + cos * distance, launch.y + sin * distance, i % 3 === 0 ? 3 : 2, 2, paint);
      }
    }
    ctx.save();
    ctx.translate(launch.x, launch.y);
    ctx.rotate(angle);
    ctx.translate(-this.kick * 7, 0);

    const metal = gradient(ctx, 0, -34, 34, "#b8a46a", "#544f37", "#1c2b27");
    const jade = gradient(ctx, 0, -30, 32, "#a6c880", "#4b845d", "#1c4036");
    ellipse(ctx, -5, 5, 55, 38, "#041311b8");
    polygon(ctx, [[-52, -15], [-38, -31], [-11, -37], [18, -30], [56, -14],
      [63, -7], [63, 7], [56, 14], [18, 30], [-11, 37], [-38, 31], [-52, 15]], metal, "#271f18");
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(1, side);
      polygon(ctx, [[-45, -14], [-33, -26], [-12, -31], [13, -26], [35, -17],
        [8, -14], [-9, -6], [-36, -7]], jade, "#b79859");
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = "#cfdda272";
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(-34 + i * 10, -10);
        ctx.lineTo(-27 + i * 13, -25);
        ctx.stroke();
      }
      ctx.restore();
    }
    ellipse(ctx, -29, 0, 15, 13, "#0a211b");
    ellipse(ctx, 46, 0, 16, 15, "#b99c5b");
    ellipse(ctx, 49, 0, 13, 12, "#152923");
    this.marble(ctx, next, -29, 0, 0.64);
    this.marble(ctx, current, 48, 0);
    polygon(ctx, [[-8, -10], [4, -12], [15, 0], [4, 12], [-8, 10], [-15, 0]], "#132d28", "#a98852");
    polygon(ctx, [[-5, -6], [3, -8], [10, 0], [3, 8], [-5, 6], [-10, 0]], "#57cb97");
    polygon(ctx, [[-5, -6], [3, -8], [5, -2], [-3, 2], [-10, 0]], "#a7ffd0");
    ctx.restore();
  }

  event(event) {
    if (event.type === "fire") {
      this.kick = 1;
      if (!this.reduceMotion) {
        for (let i = 0; i < 6; i++) {
          const spray = (Math.random() - 0.5) * 105;
          this.particles.push({ x: event.x, y: event.y, vx: event.dx * 95 - event.dy * spray,
            vy: event.dy * 95 + event.dx * spray, life: 0.22 + Math.random() * 0.1,
            color: "#ffd88a", size: 1.5 + Math.random() * 2 });
        }
      }
    }
    if (event.type === "insert") {
      this.rings.push({ x: event.x, y: event.y, life: 0.15, duration: 0.15, color: "#d9c690" });
    }
    if (event.type === "match") {
      const center = event.points[Math.floor(event.points.length / 2)];
      this.popups.push({ ...center, text: `+${event.amount}`, depth: event.depth, life: 0.95 });
      this.rings.push({ ...center, life: 0.42, duration: 0.42, color: PALETTE[event.color].light });
      this.shake = Math.min(7, 2 + event.depth * 1.5);
      if (this.reduceMotion) return;
      for (const point of event.points) {
        for (let i = 0; i < 8; i++) {
          const angle = Math.random() * TAU;
          const speed = 40 + Math.random() * 195;
          this.particles.push({ ...point, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
            life: 0.29 + Math.random() * 0.42, color: i % 3 ? PALETTE[event.color].base : "#fff3bd",
            size: 2 + Math.random() * 4 });
        }
      }
      this.particles = this.particles.slice(-240);
    }
    if (event.type === "loss") this.shake = 8;
  }

  effects(dt) {
    const ctx = this.ctx;
    for (const ring of this.rings) {
      ring.life -= dt;
      ctx.globalAlpha = Math.max(0, ring.life) / ring.duration * 0.85;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, this.reduceMotion ? 24 : 13 + (ring.duration - ring.life) * 133, 0, TAU);
      ctx.stroke();
    }
    this.rings = this.rings.filter((ring) => ring.life > 0);
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 230 * dt;
      p.life -= dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, p.life * 3));
      polygon(ctx, [[p.x, p.y - p.size], [p.x + p.size, p.y], [p.x, p.y + p.size], [p.x - p.size, p.y]], p.color);
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    ctx.textAlign = "center";
    for (const popup of this.popups) {
      popup.life -= dt;
      if (!this.reduceMotion) popup.y -= dt * 46;
      ctx.globalAlpha = Math.min(1, Math.max(0, popup.life * 3));
      ctx.font = "900 27px system-ui";
      ctx.lineWidth = 5;
      ctx.strokeStyle = "#1a241a";
      ctx.fillStyle = "#ffdf94";
      ctx.strokeText(popup.text, popup.x, popup.y);
      ctx.fillText(popup.text, popup.x, popup.y);
      if (popup.depth > 1) {
        ctx.font = "800 13px system-ui";
        const combo = `COMBO ×${popup.depth}`;
        ctx.strokeText(combo, popup.x, popup.y + 19);
        ctx.fillText(combo, popup.x, popup.y + 19);
      }
    }
    this.popups = this.popups.filter((popup) => popup.life > 0);
    ctx.globalAlpha = 1;
  }

  draw(game, time, dt) {
    if (this.track !== game.track) this.stage(game.track);
    const ctx = this.ctx;
    const lively = this.reduceMotion ? 0 : time;
    const shake = this.reduceMotion ? 0 : this.shake;
    this.shake = Math.max(0, this.shake - dt * 33);
    this.kick = Math.max(0, this.kick - dt * 8);
    ctx.drawImage(this.scene.canvas, 0, 0);
    ctx.save();
    ctx.translate(Math.sin(time * 103) * shake, Math.cos(time * 86) * shake * 0.7);
    if (shake) ctx.drawImage(this.scene.canvas, 0, 0);

    const danger = (game.chain.at(-1)?.s ?? 0) / game.track.length;
    const pulse = 0.5 + Math.sin(lively * 7) * 0.5;
    drawSkull(ctx, game.track.at(game.track.length), danger > 0.78 ? 0.5 + pulse * 0.5 : 0.18 + pulse * 0.15);
    for (const ball of game.chain) {
      const s = ball.s + (game.phase === "ready" ? Math.sin(lively * 0.85) * 48 : 0);
      if (s < 0) continue;
      const { x, y } = game.track.at(s);
      this.marble(ctx, ball.color, x, y);
    }

    this.launcher(game.current, game.next,
      game.angle + (game.phase === "ready" ? Math.sin(lively * 0.75) * 0.28 : 0), game.phase === "playing");
    const shot = game.projectile;
    if (shot) {
      for (let n = 4; n > 0; n--) {
        ctx.globalAlpha = (5 - n) * 0.09;
        ellipse(ctx, shot.x - shot.dx * n * 8, shot.y - shot.dy * n * 8, 9 - n, 9 - n, PALETTE[shot.color].light);
      }
      ctx.globalAlpha = 1;
      this.marble(ctx, shot.color, shot.x, shot.y);
    }

    for (let i = 0; i < 32; i++) {
      const x = randomAt(i + 401) * width + Math.sin(lively * 0.7 + i) * 16;
      const y = randomAt(i + 776) * height + Math.cos(lively * 0.9 + i) * 13;
      const alpha = Math.max(0, Math.sin(lively * 1.3 + i) * 0.58);
      ctx.globalAlpha = alpha;
      ellipse(ctx, x, y, 6, 6, "#fff08729");
      ellipse(ctx, x, y, 1.8, 1.8, "#fff3a8");
    }
    ctx.globalAlpha = 1;
    this.effects(game.phase === "paused" ? 0 : dt);
    ctx.restore();
  }
}
