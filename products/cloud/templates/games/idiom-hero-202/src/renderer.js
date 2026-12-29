import { PALETTE as C } from "./config.js";

const TAU = Math.PI * 2;
const FONT = '"Songti SC", SimSun, Georgia, serif';
const ridge = [
  [[0,.84],[.13,.63],[.21,.69],[.42,.32],[.51,.51],[.63,.68],[.74,.53],[1,.79]],
  [[0,.73],[.12,.65],[.26,.48],[.36,.64],[.45,.82],[.63,.71],[.77,.45],[.88,.57],[1,.65]],
  [[0,.67],[.09,.61],[.22,.77],[.34,.84],[.51,.86],[.72,.78],[.86,.68],[1,.63]],
];

export function createRenderer(canvas) {
  const ctx = canvas.getContext("2d");
  const background = new Image();
  background.src = "./assets/bg.jpg";
  const motion = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const motes = Array.from({ length: 34 }, (_, i) => ({
    u: ((i * 157 + 23) % 521) / 521, v: (i * 73 % 353) / 353, size: .75 + i % 5 * .38,
    rate: .006 + i % 7 * .002,
  }));
  let w = 1, h = 1, pixelRatio = 1, time = 0, shake = 0, flash = null;
  let boardRect, artRect, playBounds, titleBounds, grid;
  let sparks = [], labels = [];

  function resize() {
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(w * pixelRatio));
    canvas.height = Math.max(1, Math.round(h * pixelRatio));
  }

  function layout(board, art, play, title, state) {
    boardRect = board;
    artRect = art;
    playBounds = play;
    titleBounds = title;
    if (!state.board || !board.width || !board.height) {
      grid = null;
      return;
    }
    const gap = board.width < 340 || state.board.cols >= 8 ? 3 : 4;
    const { cols, rows } = state.board;
    const stride = Math.min(64, (board.width - 22) / cols, (board.height - 24) / rows);
    grid = { stride, size: Math.max(1, stride - gap),
      x: (board.width - cols * stride + gap) / 2, y: (board.height - rows * stride + gap) / 2 };
  }

  function tileRect(cell) {
    return grid && {
      x: grid.x + cell.col * grid.stride, y: grid.y + cell.row * grid.stride,
      size: grid.size,
    };
  }

  function round(x, y, width, height, radius) {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
  }

  function line(points, color, width = 1) {
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function vertical(y, height, stops) {
    const gradient = ctx.createLinearGradient(0, y, 0, y + height);
    for (const [stop, color] of stops) gradient.addColorStop(stop, color);
    return gradient;
  }

  function glow(x, y, radius, color) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, "#0000");
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  function backdrop(active) {
    ctx.fillStyle = vertical(0, h, [[0, "#263a34"], [.52, C.jade], [1, C.deep]]);
    ctx.fillRect(0, 0, w, h);
    if (background.complete && background.naturalWidth) {
      const scale = Math.max(w / background.naturalWidth, h / background.naturalHeight);
      const bw = background.naturalWidth * scale, bh = background.naturalHeight * scale;
      ctx.drawImage(background, (w - bw) / 2, (h - bh) / 2, bw, bh);
    }
    ctx.fillStyle = vertical(0, h, [[0, "#0b211de6"], [.22, "#253b30b2"],
      [.53, active ? "#0b2725d9" : "#173530ac"], [1, "#061715f7"]]);
    ctx.fillRect(0, 0, w, h);
    const vignette = ctx.createRadialGradient(w / 2, h * .37, Math.min(w, h) * .15,
      w / 2, h * .47, Math.max(w * .67, h * .65));
    vignette.addColorStop(0, "#03131200");
    vignette.addColorStop(1, "#031312ed");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
  }

  function ornaments(bounds) {
    if (!bounds?.width) return;
    const { x, width } = bounds;
    const left = x + 9, right = x + width - 9, top = 12, bottom = h - 11;
    for (const [edge, sign] of [[left, 1], [right, -1]]) {
      line([[edge, bottom - 18], [edge, top + 18]], "#e4bb7737");
      for (const [y, direction] of [[top, 1], [bottom, -1]]) {
        line([[edge, y + 22 * direction], [edge, y + 7 * direction], [edge + 7 * sign, y],
          [edge + 25 * sign, y]], "#edcb8475");
        line([[edge + 4 * sign, y + 15 * direction], [edge + 4 * sign, y + 8 * direction],
          [edge + 9 * sign, y + 4 * direction], [edge + 17 * sign, y + 4 * direction]], "#edcb843f");
      }
    }
  }

  function mountainArt() {
    if (!artRect || artRect.height < 65) return;
    const { x, y, height, width } = artRect;
    const sceneWidth = Math.min(w, width + 58);
    const left = x + width / 2 - sceneWidth / 2;
    const cy = y + height * .51, cx = w / 2, radius = Math.min(height * .32, width * .26);
    glow(cx, cy, radius * 2.2, "#ffdb8866");
    ctx.fillStyle = vertical(cy - radius, 2 * radius, [[0, "#ffe8ad"], [.6, "#dc9f5c"], [1, "#b0663b"]]);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, TAU);
    ctx.fill();
    for (const [extra, color] of [[5, "#ffd68063"], [12, "#ffd6803c"], [19, "#ffd68021"]]) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius + extra, 0, TAU);
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, y, sceneWidth, height + 3);
    ctx.clip();
    ridge.forEach((points, i) => {
      const coords = points.map(([u, v]) => [left + sceneWidth * u, y + height * v]);
      ctx.beginPath();
      coords.forEach(([px, py], j) => j ? ctx.lineTo(px, py) : ctx.moveTo(px, py));
      ctx.lineTo(left + sceneWidth, y + height + 4);
      ctx.lineTo(left, y + height + 4);
      ctx.closePath();
      const tones = [["#45615a", "#29453912"], ["#234a43", "#1737317a"], ["#112f2a", "#102a2400"]];
      ctx.fillStyle = vertical(y + height * .3, height * .7, [[0, tones[i][0]], [1, tones[i][1]]]);
      ctx.fill();
      line(coords, ["#d3bd8466", "#86a48a57", "#c0ad6a32"][i]);
    });
    for (let i = 0; i < 5; i++) {
      const drift = motion ? Math.sin(time * .35 + i) * 9 : 0;
      const px = cx + (i - 2) * width * .20 + drift;
      const py = y + height * (.71 + i % 3 * .063);
      const fog = ctx.createLinearGradient(px - 55, py, px + 55, py);
      fog.addColorStop(0, "#e6c18700");
      fog.addColorStop(.5, "#e6c18750");
      fog.addColorStop(1, "#e6c18700");
      ctx.fillStyle = fog;
      ctx.fillRect(px - 55, py, 110, 1);
    }
    pagoda(left + sceneWidth * .76, y + height * .75, Math.min(1.25, height / 200));
    ctx.restore();
  }

  function pagoda(x, y, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.fillStyle = "#0c2523";
    ctx.fillRect(-12, -34, 24, 35);
    ctx.fillRect(-7, -48, 14, 17);
    for (const [top, span] of [[-45, 24], [-29, 35], [-12, 43]]) {
      ctx.beginPath();
      ctx.moveTo(-span / 2, top + 4);
      ctx.quadraticCurveTo(-span / 4, top + 4, 0, top - 6);
      ctx.quadraticCurveTo(span / 4, top + 4, span / 2, top + 4);
      ctx.quadraticCurveTo(span / 3, top + 8, -span / 2, top + 7);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "#d1aa6d74";
      ctx.stroke();
    }
    ctx.fillStyle = "#e5b06a";
    ctx.fillRect(-2, -17, 4, 7);
    ctx.fillRect(-2, -2, 4, 4);
    line([[0, -52], [0, -59]], C.amber);
    ctx.restore();
  }

  function stars() {
    const field = Math.min(w - 10, 570);
    for (const p of motes) {
      const x = (w - field) / 2 + p.u * field + (motion ? Math.sin(time + p.v * 8) * 7 : 0);
      const y = h * ((p.v + 1 - (time * p.rate % 1)) % 1);
      ctx.globalAlpha = .25 + .18 * Math.sin(time * 1.4 + p.u * 19);
      ctx.fillStyle = C.gold;
      ctx.beginPath();
      ctx.arc(x, y, p.size, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function boardArt(state) {
    if (!grid) return;
    const { x, y, width, height } = boardRect;
    ctx.save();
    ctx.translate(x, y);
    round(0, 0, width, height, 12);
    ctx.fillStyle = vertical(0, height, [[0, "#163c35f6"], [.49, "#0e2b29f4"], [1, "#082323f8"]]);
    ctx.shadowColor = "#020b0dbb";
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "#dcbd7866";
    ctx.stroke();
    glow(width / 2, height / 2, Math.min(width, height) * .58, "#77af8833");
    for (const [px, dx] of [[6, 1], [width - 6, -1]]) {
      for (const [py, dy] of [[6, 1], [height - 6, -1]]) {
        line([[px, py + 13 * dy], [px, py + 5 * dy], [px + 5 * dx, py], [px + 13 * dx, py]], "#e5c58c91");
      }
    }
    ctx.translate(motion ? Math.sin(time * 85) * shake * 6 : 0, 0);
    const selected = state.board.cells.get(state.selected);
    for (const cell of state.board.tiles) drawTile(cell, state, selected);
    ctx.restore();
  }

  function drawTile(cell, state, selected) {
    const { x, y, size } = tileRect(cell);
    const unfinished = cell.blank && !state.filled.has(cell.id);
    const filled = cell.blank && !unfinished;
    const focused = cell === selected;
    const linked = selected && cell.words.some(word => selected.words.includes(word));
    const solved = cell.words.every(word => state.complete.has(word));
    const radius = Math.min(6, size * .15);
    const error = flash?.id === cell.id && flash.wrong;
    round(x, y + 2, size, size, radius);
    ctx.fillStyle = "#031513eb";
    ctx.fill();
    round(x, y, size, size, radius);
    let tones = ["#f6e5bb", "#d6b77d"];
    if (filled || solved) tones = ["#438f78", "#255b4d"];
    else if (unfinished) tones = focused ? ["#286056", "#123832"] : ["#163f3a", "#0b2828"];
    if (error) tones = ["#a34035", "#612821"];
    ctx.fillStyle = vertical(y, size, [[0, tones[0]], [1, tones[1]]]);
    ctx.fill();
    ctx.strokeStyle = focused ? "#ffdd8a" : linked ? "#dfbc76" : unfinished ? "#80aba17a" : "#ffe9b08f";
    ctx.lineWidth = focused ? 2 : 1;
    ctx.stroke();
    ctx.lineWidth = 1;
    if (size > 16) line([[x + 5, y + 3], [x + size - 5, y + 3]], unfinished ? "#d9d48724" : "#fff5d951");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (unfinished) {
      const middle = y + size / 2;
      const cx = x + size / 2, mark = size * (focused ? .11 : .071);
      line([[cx, middle - mark], [cx + mark, middle], [cx, middle + mark],
        [cx - mark, middle], [cx, middle - mark]], focused ? C.gold : "#8fc7b279");
    } else {
      ctx.font = `800 ${Math.floor(size * .54)}px ${FONT}`;
      ctx.fillStyle = filled || solved ? "#f5ebc7" : "#35281f";
      ctx.fillText(cell.char, x + size / 2, y + size / 2 + 1);
    }
  }

  function effect(event, state) {
    if (!event || event.type !== "right" && event.type !== "wrong") return;
    const cell = state.board.cells.get(event.id);
    const tile = cell && tileRect(cell);
    if (!tile) return;
    const x = boardRect.x + tile.x + tile.size / 2, y = boardRect.y + tile.y + tile.size / 2;
    const wrong = event.type === "wrong";
    flash = { id: cell.id, wrong, left: .36 };
    if (wrong) shake = 1;
    if (!motion) return;
    const count = wrong ? 9 : 13 + event.completed.length * 8;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU, speed = 25 + Math.random() * 128;
      sparks.push({x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 20,
        life: .34 + Math.random() * .42, size: 1.5 + Math.random() * 3, color: wrong ? "#f5a18c" : i % 3 ? C.gold : C.mint});
    }
    const message = wrong ? "再想一想" : event.hinted ? "锦囊解字" : event.combo > 1 ?
      `+${event.points} · ${event.combo} 连击` : `+${event.points}`;
    labels.push({ x, y: y - tile.size / 2, text: message, life: .84, color: wrong ? "#ffc1a7" : "#ffeab6" });
  }

  function effects(dt) {
    shake = Math.max(0, shake - dt * 4.5);
    if (flash && (flash.left -= dt) <= 0) flash = null;
    sparks = sparks.filter(p => (p.life -= dt) > 0);
    for (const p of sparks) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 130 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    }
    labels = labels.filter(p => (p.life -= dt) > 0);
    ctx.font = "700 14px system-ui";
    ctx.textAlign = "center";
    for (const p of labels) {
      p.y -= 37 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.strokeStyle = C.deep;
      ctx.lineWidth = 4;
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
  }

  return {
    resize, layout, tileRect, effect,
    reset() { sparks = []; labels = []; flash = null; shake = 0; },
    draw(state, dt) {
      if (motion) time += dt;
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      const active = state.phase !== "title";
      backdrop(active);
      ornaments(active ? playBounds : titleBounds);
      if (active) boardArt(state);
      else mountainArt();
      stars();
      effects(dt);
    },
  };
}
