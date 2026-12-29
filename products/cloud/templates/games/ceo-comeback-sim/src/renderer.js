import { ART, STAGES } from "./config.js";

const buildings = [
  { x: 94, y: 205, w: 55, d: 30, h: 89, rows: 7, unlock: 0 },
  { x: 226, y: 227, w: 51, d: 36, h: 113, rows: 8, unlock: 3 },
  { x: 171, y: 250, w: 62, d: 42, h: 173, rows: 12, unlock: 6 },
  { x: 104, y: 254, w: 37, d: 27, h: 59, rows: 4, unlock: 1 },
  { x: 268, y: 262, w: 33, d: 25, h: 60, rows: 4, unlock: 8 },
];

const chart = [[10, 206], [48, 186], [69, 198], [103, 152], [127, 163],
  [163, 107], [196, 124], [224, 73], [258, 86], [298, 33], [333, 28]];

export function createRenderer(canvas) {
  const ctx = canvas.getContext("2d");
  const image = new Image();
  image.src = "./assets/bg.jpg";
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const particles = [];
  const callouts = [];
  let width = 1;
  let height = 1;
  let density = 1;
  let scene = { top: 0, height: 0 };
  let shake = 0;
  let time = 0;

  function resize(bounds, slotBounds) {
    width = bounds.width;
    height = bounds.height;
    density = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(width * density));
    canvas.height = Math.max(1, Math.round(height * density));
    scene = { top: slotBounds.top - bounds.top, height: slotBounds.height };
  }

  function gradient(x1, y1, x2, y2, stops) {
    const paint = ctx.createLinearGradient(x1, y1, x2, y2);
    stops.forEach(([position, color]) => paint.addColorStop(position, color));
    return paint;
  }

  function polygon(points, fill, stroke) {
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  function line(points, color, size = 1) {
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  function backdrop() {
    ctx.fillStyle = gradient(0, 0, width, height, [[0, "#223c2d"], [.54, "#0f251d"], [1, ART.ink]]);
    ctx.fillRect(0, 0, width, height);
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.globalAlpha = .27;
      ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const glow = ctx.createRadialGradient(width * .62, height * .56, 2, width * .62, height * .56, width * .75);
    glow.addColorStop(0, "#47826143");
    glow.addColorStop(1, "#08151100");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
  }

  function tower({ x, y, w, d, h, rows }, index, level) {
    const roof = y - h;
    const near = [x, y];
    const left = [x - w * .58, y - w * .31];
    const right = [x + d * .78, y - d * .45];
    const roofNear = [x, roof];
    const roofLeft = [left[0], left[1] - h];
    const roofRight = [right[0], right[1] - h];
    const far = [roofLeft[0] + right[0] - x, roofLeft[1] + roofRight[1] - roof];
    polygon([left, near, right, [right[0] + 33, right[1] + 10], [x + 16, y + 11]], "#06110d93");
    polygon([left, near, roofNear, roofLeft],
      gradient(left[0], roof, x, y, [[0, "#396855"], [.35, "#214e41"], [1, "#0c231c"]]), "#698d7766");
    polygon([near, right, roofRight, roofNear],
      gradient(x, roof, right[0], y, [[0, "#568771"], [.48, "#224c3d"], [1, "#102a22"]]), "#8da99160");
    polygon([roofLeft, far, roofRight, roofNear],
      gradient(far[0], far[1], x, roof, [[0, "#c2c89b"], [.45, "#5c8970"], [1, "#315e4b"]]), "#bfd6a69c");
    polygon([[x - w * .24, roof - w * .18], [far[0] - 1, far[1] + 5],
      [roofRight[0] - 8, roofRight[1] + 4], [x, roof - 5]], "#143e32b8");
    for (let row = 0; row < rows; row++) {
      const dy = 8 + row * (h - 12) / rows;
      line([[left[0] + 2, roofLeft[1] + dy], [x - 2, roof + dy]], "#76a88a3f");
      for (let col = 0; col < 3; col++) {
        const a = .1 + col * .29;
        const b = a + .20;
        const lit = (row * 7 + col * 11 + index * 3) % 13 < 4 + level / 3;
        const flicker = Math.sin(time * 1.1 + row * 7 + col * 2 + index);
        line([[x + d * .78 * a, roof + dy - d * .45 * a],
          [x + d * .78 * b, roof + dy - d * .45 * b]],
        lit ? (flicker > .55 ? ART.paper : "#dbbe7e") : "#7fc8a56b", lit ? 1.65 : 1.05);
      }
    }
    line([roofNear, near], "#d7ecb785");
    if (index === 2) {
      line([[far[0] + 7, far[1] + 9], [far[0] + 7, far[1] - 15]], "#bccc9e");
      ctx.fillStyle = ART.paper;
      ctx.fillRect(far[0] + 6, far[1] - 16, 2, 2);
    }
  }

  function skyline(state) {
    const scale = Math.min(width / 360, scene.height / 289);
    if (scale < .25) return;
    ctx.save();
    ctx.translate((width - 360 * scale) / 2, scene.top + (scene.height - 289 * scale) * .56);
    ctx.scale(scale, scale);
    const sheen = ctx.createRadialGradient(193, 184, 9, 193, 184, 176);
    sheen.addColorStop(0, "#a3be7754");
    sheen.addColorStop(1, "#aed18900");
    ctx.fillStyle = sheen;
    ctx.fillRect(15, 9, 340, 290);

    ctx.save();
    ctx.strokeStyle = "#b9d8ac27";
    ctx.setLineDash([2, 5]);
    for (const radius of [88, 125, 161]) {
      ctx.beginPath();
      ctx.ellipse(180, 226, radius, radius * .29, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    const active = state.phase === "title" ? chart.length - 1 : Math.min(chart.length - 1, state.level + 1);
    const points = chart.map(([x, y], index) => [x, y + (index > active ? 8 : 0)]);
    polygon([...points, [333, 236], [10, 236]],
      gradient(0, 28, 0, 238, [[0, "#85e0a13e"], [1, "#85e0a100"]]));
    line(points, "#a6dbb74f", 1);
    ctx.save();
    ctx.shadowColor = "#9efbd1";
    ctx.shadowBlur = 9;
    line(points.slice(0, active + 1), "#a7efc0", 1.5);
    const [cx, cy] = points[active];
    ctx.fillStyle = ART.paper;
    ctx.beginPath();
    ctx.arc(cx, cy, 2.4 + Math.sin(time * 3) * .5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const level = state.phase === "title" ? STAGES.length : state.level + 1;
    const progress = level / STAGES.length * 10;
    buildings.forEach((building, index) => {
      const rise = Math.min(1, Math.max(.14, (progress - building.unlock) / (10 - building.unlock) * .82 + .18));
      tower({ ...building, h: building.h * rise, rows: Math.max(1, Math.round(building.rows * rise)) }, index, level);
    });

    for (let i = 0; i < 24; i++) {
      const x = 8 + i * 47 % 340;
      const y = 17 + ((i * 37 - time * (3 + i % 3)) % 246 + 246) % 246;
      ctx.globalAlpha = .22 + .14 * Math.sin(time * 2 + i);
      ctx.fillStyle = i % 3 ? ART.gold : ART.mint;
      ctx.fillRect(x, y, i % 4 ? 1.2 : 2, i % 4 ? 1.2 : 2);
    }
    ctx.restore();
  }

  function burst(label, negative, big = false) {
    const x = width * .52;
    const y = scene.top + scene.height * .47;
    const color = negative ? ART.loss : ART.gold;
    if (!motion.matches) {
      shake = negative ? 6 : big ? 4 : 0;
      const count = big ? 36 : 15;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const force = 22 + Math.random() * (big ? 147 : 81);
        particles.push({ x, y, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force - 35,
          life: .45 + Math.random() * .7, size: 1 + Math.random() * 3, color: i % 3 ? color : ART.mint });
      }
      if (particles.length > 145) particles.splice(0, particles.length - 145);
    }
    if (label) callouts.push({ label, x, y, color, life: 1.35 });
    if (callouts.length > 3) callouts.shift();
  }

  function effects(dt) {
    for (let index = particles.length - 1; index >= 0; index--) {
      const p = particles[index];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(index, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 82 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 2.4);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size * .65);
    }
    for (let index = callouts.length - 1; index >= 0; index--) {
      const p = callouts[index];
      p.life -= dt;
      if (p.life <= 0) { callouts.splice(index, 1); continue; }
      if (!motion.matches) p.y -= dt * 24;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.font = "800 20px system-ui";
      ctx.textAlign = "center";
      ctx.lineWidth = 5;
      ctx.strokeStyle = ART.ink;
      ctx.strokeText(p.label, p.x, p.y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.label, p.x, p.y);
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
  }

  function draw(dt, state) {
    if (!motion.matches) time += dt;
    shake = Math.max(0, shake - dt * 29);
    ctx.setTransform(density, 0, 0, density, 0, 0);
    backdrop();
    ctx.save();
    if (shake && !motion.matches) ctx.translate(Math.sin(time * 105) * shake, Math.cos(time * 96) * shake * .35);
    skyline(state);
    ctx.restore();
    effects(dt);
  }

  function clear() {
    particles.length = 0;
    callouts.length = 0;
    shake = 0;
  }

  return { resize, draw, burst, clear };
}
