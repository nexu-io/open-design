import { COLORS, TILES, VIEW } from "./config.js";
import { randomFrom } from "./game.js";

export function gradient(ctx, y, end, ...colors) {
  const fill = ctx.createLinearGradient(0, y, 0, end);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

export function rounded(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

export function oval(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function shape(ctx, fill, draw, stroke) {
  ctx.beginPath();
  draw(ctx);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function line(ctx, color, width, ...points) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.stroke();
}

function flower(ctx, x, y, size, petals, center, count = 5) {
  for (let i = 0; i < count; i++) {
    const a = i * Math.PI * 2 / count;
    oval(ctx, x + Math.cos(a) * size * .54, y + Math.sin(a) * size * .54, size * .58, size * .40, petals, a);
  }
  oval(ctx, x, y, size * .33, size * .33, center);
  oval(ctx, x - size * .1, y - size * .1, size * .12, size * .1, "#fff7bd");
}

export function paintIcon(ctx, kind) {
  const [light, mid, dark] = TILES[kind].shades;
  const enamel = gradient(ctx, -17, 17, light, mid, dark);
  const gleam = gradient(ctx, -14, 12, "#ffffffb8", "#ffffff00");
  const green = "#548448";
  ctx.lineWidth = 1.2;
  switch (kind) {
    case 0:
      line(ctx, "#447749", 3, [-2, 17], [0, 2]);
      oval(ctx, 5, 10, 6, 2.6, "#7cab54", -.5);
      flower(ctx, 0, -4, 14, enamel, "#e9a73b", 6);
      break;
    case 1:
      line(ctx, dark, 2.4, [-10, 16], [-3, 3], [9, -15]);
      for (let i = 0; i < 5; i++) {
        const x = -6 + i * 3.1;
        const y = 9 - i * 5.2;
        oval(ctx, x - 4, y - 4, 7 - i * .6, 2.9, enamel, .87);
        oval(ctx, x + 6, y + 2, 7 - i * .6, 2.8, enamel, -.28);
      }
      oval(ctx, 11, -12, 5, 2.4, light, -.85);
      break;
    case 2:
      oval(ctx, 0, 3, 15, 14, enamel);
      oval(ctx, -5, -3, 7, 4, gleam, -.55);
      oval(ctx, 5, -12, 8, 3.6, green, -.45);
      oval(ctx, -6, -13, 6, 2.7, "#85ad58", .32);
      line(ctx, "#875a39", 1.5, [0, -9], [1, -15]);
      for (const [x, y] of [[7, 7], [8, 3], [10, 5], [4, 9], [-4, 12]]) oval(ctx, x, y, .9, .9, "#ffdf85");
      break;
    case 3:
      ctx.beginPath();
      ctx.arc(-9, -1, 7, 0, Math.PI * 2);
      ctx.strokeStyle = dark;
      ctx.lineWidth = 3.5;
      ctx.stroke();
      shape(ctx, mid, p => {
        p.moveTo(6, 5); p.lineTo(15, -9); p.lineTo(19, -7); p.lineTo(12, 9);
      }, dark);
      rounded(ctx, 12, -12, 9, 4, 2, light, dark);
      rounded(ctx, -10, -7, 22, 22, [4, 4, 7, 7], enamel, dark);
      oval(ctx, 1, -7, 10, 3, dark);
      oval(ctx, -3, 1, 3, 5, gleam);
      break;
    case 4:
      rounded(ctx, -5, -3, 10, 19, 4, gradient(ctx, -2, 17, "#fff3cd", "#cf9765"));
      oval(ctx, 0, 3, 14, 4, dark);
      shape(ctx, enamel, p => {
        p.moveTo(-15, 2); p.bezierCurveTo(-14, -22, 14, -22, 15, 2); p.quadraticCurveTo(0, 7, -15, 2);
      });
      for (const [x, y, r] of [[-6, -6, 3], [3, -10, 2.5], [8, -3, 2], [-10, -1, 1.5]]) oval(ctx, x, y, r, r * .82, "#fff4d5");
      break;
    case 5:
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side, 1);
        shape(ctx, enamel, p => {
          p.moveTo(1, 3); p.bezierCurveTo(1, -8, 14, -19, 17, -12);
          p.bezierCurveTo(21, -4, 15, 4, 8, 5); p.bezierCurveTo(19, 6, 12, 20, 5, 13);
        }, dark);
        oval(ctx, 11, -6, 4.2, 2.4, "#ffe2f2", -.7);
        oval(ctx, 7, 9, 2.2, 1.5, "#ffc4e7", .7);
        line(ctx, dark, 1.2, [0, -3], [4, -11], [6, -12]);
        ctx.restore();
      }
      oval(ctx, 0, 3, 2, 8, dark);
      break;
    case 6:
      shape(ctx, enamel, p => {
        p.moveTo(0, 16); p.bezierCurveTo(-11, 11, -23, -9, -8, -12);
        p.bezierCurveTo(-2, -13, 2, -13, 8, -12); p.bezierCurveTo(23, -9, 11, 11, 0, 16);
      });
      for (const [x, y] of [[-8, -4], [0, -5], [8, -4], [-6, 3], [3, 2], [7, 6], [-2, 9]]) oval(ctx, x, y, 1.1, 1.8, "#ffe399", -.25);
      for (const x of [-6, 0, 6]) oval(ctx, x, -12, 5, 2.2, x ? green : "#a7c76b", x * .11);
      line(ctx, green, 1.8, [0, -10], [1, -16]);
      break;
    case 7:
      oval(ctx, -4, -7, 5, 9, "#bce8e7", -.6);
      oval(ctx, 4, -8, 5, 8, "#d9f0f2", .65);
      oval(ctx, -1, 4, 13, 9, enamel, .32);
      line(ctx, "#784b32", 3.1, [-7, -3], [-8, 3], [-6, 10]);
      line(ctx, "#784b32", 3.1, [-1, -5], [-3, 3], [-1, 12]);
      oval(ctx, 9, 3, 6, 6, "#825239");
      oval(ctx, 11, 2, 1.2, 1.2, "#fff5bd");
      line(ctx, "#825239", 1.3, [10, -1], [14, -5], [16, -5]);
      break;
    case 8:
      for (const [x, y] of [[-6, -4], [4, 0]]) {
        ctx.save();
        ctx.translate(x, y);
        shape(ctx, enamel, p => {
          p.moveTo(-6, -10); p.lineTo(4, -10); p.lineTo(3, 1);
          p.lineTo(10, 3); p.quadraticCurveTo(14, 6, 10, 11); p.lineTo(-7, 11);
        }, dark);
        line(ctx, light, 2, [-5, -7], [2, -7]);
        line(ctx, dark, 2.3, [-6, 10], [10, 10]);
        ctx.restore();
      }
      break;
    case 9:
      ctx.rotate(-.15);
      rounded(ctx, -12, -16, 24, 32, 3, enamel, dark);
      rounded(ctx, -9, -8, 18, 17, 2, "#fff0c5");
      line(ctx, dark, 1, [-9, -12], [9, -12]);
      line(ctx, dark, 1, [-9, 12], [9, 12]);
      flower(ctx, 0, 0, 6, "#e89473", "#b76b3b");
      break;
  }
}

function shrubs(ctx, random, base, count, tones) {
  for (let i = 0; i < count; i++) {
    const x = random() * VIEW.width;
    const y = base + random() * 44 - Math.sin(x / 64) * 16;
    const size = 8 + random() * 38;
    oval(ctx, x, y, size, size * .8, tones[i % tones.length], -.2);
  }
}

function sprig(ctx, rng, x, y, size, bloom) {
  const lean = (rng() - .5) * size;
  line(ctx, "#60865b", Math.max(1, size * .055), [x, y], [x + lean, y - size]);
  for (let i = 0; i < 3; i++) {
    const step = i / 4;
    const side = i % 2 ? 1 : -1;
    oval(ctx, x + lean * step + side * size * .13, y - size * step - size * .1,
      size * .21, size * .08, i % 2 ? "#a5b85a" : "#557c51", side * -.58);
  }
  if (bloom) flower(ctx, x + lean, y - size, size * .23, bloom, "#dfad52");
}

function glasshouse(ctx, restored, detailed) {
  ctx.save();
  ctx.translate(194, 0);
  const frame = restored ? "#edf2c6" : "#b8b994";
  const glass = gradient(ctx, 139, 291, restored ? "#b8e7cc" : "#ccd4ab", restored ? "#76b7a2" : "#8a9d7c", "#526e60");
  oval(ctx, -3, 300, 149, 20, "#28453855");
  rounded(ctx, -108, 279, 216, 18, 5, gradient(ctx, 279, 300, "#bccaac", "#758b71"));
  shape(ctx, glass, p => {
    p.moveTo(-103, 282); p.lineTo(-103, 213); p.lineTo(-80, 196);
    p.lineTo(-80, 177); p.lineTo(0, 129); p.lineTo(80, 177);
    p.lineTo(80, 196); p.lineTo(103, 213); p.lineTo(103, 282);
  }, frame);
  for (const x of [-99, -76, -54, -29, 0, 29, 54, 76, 99]) {
    const roof = Math.abs(x) > 80 ? 216 : 133 + Math.abs(x) * .59;
    line(ctx, frame, 2.8, [x, roof], [x, 281]);
  }
  for (const y of [182, 213, 247, 280]) {
    const w = y < 200 ? 80 : 103;
    line(ctx, frame, 3, [-w, y], [w, y]);
  }
  for (const x of [-72, -46, 32, 63]) {
    line(ctx, "#fff7c83d", 3, [x, 228], [x + 12, 204]);
    line(ctx, "#fff7c829", 1.5, [x, 237], [x + 17, 210]);
  }
  if (!restored) {
    shape(ctx, "#3e5a4d", p => {
      p.moveTo(-52, 218); p.lineTo(-32, 218); p.lineTo(-45, 230); p.lineTo(-52, 242);
    });
    line(ctx, "#d5d4aa85", 1, [76, 248], [67, 259], [73, 269], [68, 277]);
  }
  shape(ctx, gradient(ctx, 187, 292, "#8eb7a9", "#3d6254"), p => {
    p.moveTo(-26, 286); p.lineTo(-26, 213); p.quadraticCurveTo(-26, 195, 0, 184);
    p.quadraticCurveTo(26, 195, 26, 213); p.lineTo(26, 286);
  }, frame);
  line(ctx, frame, 2.5, [0, 191], [0, 283]);
  line(ctx, frame, 2, [-24, 219], [24, 219]);
  for (const x of [-5, 5]) oval(ctx, x, 255, 1.9, 2.6, "#f3cb76");
  line(ctx, "#ecdfaa", 1.8, [0, 130], [0, 118]);
  oval(ctx, 0, 117, 3, 3.8, "#ecdfaa");
  if (detailed) {
    const rng = randomFrom(28);
    for (let i = 0; i < 60; i++) {
      const side = i % 2 ? -1 : 1;
      sprig(ctx, rng, side * (30 + rng() * 74), 282, 8 + rng() * 44, restored && i % 5 === 0 ? "#eaa18a" : null);
    }
  }
  ctx.restore();
}

export function paintEstate(ctx, image, restored, scene) {
  const { width: w, height: h } = VIEW;
  ctx.fillStyle = gradient(ctx, 0, h, "#b9c9ab", "#a8c4a3", "#31533b");
  ctx.fillRect(0, 0, w, h);
  if (image.naturalWidth) {
    const fit = Math.max(w / image.naturalWidth, h / image.naturalHeight);
    const iw = image.naturalWidth * fit;
    const ih = image.naturalHeight * fit;
    ctx.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih);
  }
  ctx.fillStyle = gradient(ctx, 0, h, "#284c3eaa", "#7ea67555", "#19392af0");
  ctx.fillRect(0, 0, w, h);
  const rng = randomFrom(510 + scene * 29);
  const sun = ctx.createRadialGradient(232, 137, 9, 232, 137, 153);
  sun.addColorStop(0, "#fff4b7d9");
  sun.addColorStop(1, "#fff1bd00");
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, w, 339);
  shrubs(ctx, rng, 182, 64, ["#91ac90", "#a5b49a", "#b0bd9c", "#96ad91"]);
  shrubs(ctx, rng, 230, 70, ["#6e936e", "#8eab79", "#7f9b72", "#99ad78"]);

  ctx.save();
  if (scene) {
    ctx.translate(55, 16);
    ctx.scale(.72, .72);
  }
  glasshouse(ctx, restored[2], true);
  ctx.restore();

  const horizon = scene ? 211 : 294;
  shape(ctx, gradient(ctx, horizon, h, "#9fb68a", "#548361", "#173f32"), p => {
    p.moveTo(0, horizon + 9); p.bezierCurveTo(95, horizon - 9, 287, horizon + 20, w, horizon - 3);
    p.lineTo(w, h); p.lineTo(0, h);
  });
  shape(ctx, gradient(ctx, horizon, h, "#cace9b", "#aeb37c", "#49664e"), p => {
    p.moveTo(180, horizon); p.bezierCurveTo(157, horizon + 88, 116, h - 123, 65, h);
    p.lineTo(328, h); p.bezierCurveTo(278, h - 156, 231, horizon + 86, 210, horizon);
  });
  for (let i = 0; i < 12; i++) {
    const t = (i + .6) / 12;
    const y = horizon + (h - horizon) * t ** 1.65;
    oval(ctx, w / 2 + (rng() - .5) * 48 * t, y, 12 + 71 * t, 2 + 5 * t, "#f8e6ad23", .025);
  }

  if (restored[1]) {
    const fy = horizon + 53;
    oval(ctx, 195, fy + 8, 54, 12, "#36594e53");
    oval(ctx, 195, fy + 4, 47, 11, "#778c7b");
    oval(ctx, 195, fy, 47, 11, "#dedeb6");
    oval(ctx, 195, fy, 41, 7, "#7ec2b5");
    oval(ctx, 195, fy - 14, 5, 15, "#c2ebe0");
    oval(ctx, 195, fy - 23, 13, 4, "#dcebcf");
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(195, fy - 24);
      ctx.quadraticCurveTo(195 + dir * 16, fy - 30, 195 + dir * 18, fy - 2);
      ctx.strokeStyle = "#d7f2e9";
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }
  }
  const petals = ["#f4b8ad", "#f4d994", "#cf779b", "#eee3c2"];
  for (let i = 0; i < 232; i++) {
    const y = horizon + rng() * (h - horizon);
    const t = (y - horizon) / (h - horizon);
    const width = 26 + t * 114;
    const x = 195 + (i % 2 ? -1 : 1) * (width + rng() * (211 - width));
    const size = 6 + rng() * (16 + t * 38);
    if (i % 3 === 0) oval(ctx, x, y, size * .88, size * .24, "#1d4b3748");
    const bloom = rng() < (restored[0] ? .48 : .15) ? petals[i % petals.length] : null;
    sprig(ctx, rng, x, y, size, bloom);
  }

  if (restored[3]) {
    for (const dir of [-1, 1]) for (let i = 0; i < 3; i++) {
      const x = 195 + dir * (55 + i * 32);
      const y = horizon + 59 + i * 81;
      const glow = ctx.createRadialGradient(x, y - 23, 0, x, y - 23, 30);
      glow.addColorStop(0, "#ffe69bba");
      glow.addColorStop(1, "#ffe69b00");
      oval(ctx, x, y - 23, 30, 30, glow);
      line(ctx, "#524736", 2, [x, y], [x, y - 29]);
      rounded(ctx, x - 5, y - 27, 10, 12, 3, "#ffdb77", "#705839");
    }
  }

  if (restored[4]) {
    const top = horizon - 15;
    ctx.beginPath();
    ctx.moveTo(134, top + 108);
    ctx.lineTo(134, top + 41);
    ctx.bezierCurveTo(134, top - 15, 256, top - 15, 256, top + 41);
    ctx.lineTo(256, top + 108);
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#c0b783";
    ctx.stroke();
    for (let i = 0; i < 37; i++) {
      const angle = Math.PI + i / 36 * Math.PI;
      const x = 195 + Math.cos(angle) * 61;
      const y = top + 42 + Math.sin(angle) * 44;
      oval(ctx, x, y, 7, 4, COLORS.jade, angle);
      if (i % 2 === 0) flower(ctx, x, y, 6, petals[i % 3], "#f2bc69");
    }
  }

  shrubs(ctx, rng, -13, 38, ["#294e40", "#355c46", "#43694e", "#4b7257"]);
  for (const side of [-1, 1]) {
    const edge = side < 0 ? 0 : w;
    for (let i = 0; i < 36; i++) {
      const y = rng() * 160 + 534;
      const x = edge - side * rng() * (60 * (y - 520) / 174 + 12);
      oval(ctx, x, y, 8 + rng() * 28, 5 + rng() * 12,
        ["#1d4738", "#295541", "#3a6748", "#527d50"][i % 4], side * .47);
    }
  }
  const vignette = ctx.createRadialGradient(195, 298, 135, 195, 330, 403);
  vignette.addColorStop(0, "#123c2000");
  vignette.addColorStop(1, "#0d281fbf");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
}
