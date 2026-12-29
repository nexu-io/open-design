import { PALETTE, TASKS } from "./config.js";

const paths = Object.fromEntries(Object.entries({
  arch: "M23 278V139C23 67 80 16 154 16S285 67 285 139V278Z",
  bangs: "M127 159Q122 133 142 128Q160 116 179 130Q191 140 187 159Q177 153 171 139Q151 160 127 159Z",
  coat: "M117 218Q120 190 142 184L153 191L167 184Q188 193 191 218Z",
  apron: "M139 187L145 201H167L173 187L181 218H132Z",
  canopy: "M34 102L55 69H254L276 102L272 121Q262 132 251 121Q238 134 223 121Q210 134 195 121Q181 134 167 121Q153 134 139 121Q125 134 111 121Q97 134 83 121Q69 134 55 121Q42 134 34 121Z",
  stripeLeft: "M68 69H92L83 102V121Q69 134 55 121L55 102Z",
  stripeMid: "M125 69H148L139 102V121Q125 134 111 121V102Z",
  stripeRight: "M183 69H206L223 102V121Q210 134 195 121V102Z",
  stripeEdge: "M229 69H250L273 102L272 121Q262 132 251 121V102Z",
  kettle: "M15 41Q4 37 3 25L0 23Q8 17 14 30L19 29Q20 20 29 18Q42 17 46 30Q54 37 50 44Q47 53 34 53H23Q15 49 15 41Z",
  crescent: "M162 21Q145 16 137 32Q130 51 150 57Q162 60 172 48Q155 52 149 42Q145 29 162 21Z",
}).map(([name, path]) => [name, new Path2D(path)]));

export function createRenderer(canvas) {
  const ctx = canvas.getContext("2d");
  const bg = new Image();
  bg.src = "./assets/bg.jpg";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let width = 1, height = 1, ratio = 1, art = { x: 0, y: 0, w: 1, h: 1 };
  let particles = [], labels = [], shake = 0;
  let reaction = 0, counterColor = "", counterLane = 0;
  let time = 0;

  function resize(root, slot) {
    width = root.width;
    height = root.height;
    art = { x: slot.left - root.left, y: slot.top - root.top, w: slot.width, h: slot.height };
    ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
  }

  function vertical(y, h, colors) {
    const paint = ctx.createLinearGradient(0, y, 0, y + h);
    colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
    return paint;
  }

  function rect(x, y, w, h, radius, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function oval(x, y, w, h, fill) {
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function line(points, color, width = 1) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  function stamp(name, fill, stroke) {
    ctx.fillStyle = fill;
    ctx.fill(paths[name]);
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke(paths[name]);
    }
  }

  function sparkle(x, y, radius, color) {
    ctx.beginPath();
    ctx.moveTo(x, y - radius);
    ctx.quadraticCurveTo(x + radius * .15, y - radius * .13, x + radius * .68, y);
    ctx.quadraticCurveTo(x + radius * .13, y + radius * .14, x, y + radius);
    ctx.quadraticCurveTo(x - radius * .13, y + radius * .14, x - radius * .68, y);
    ctx.quadraticCurveTo(x - radius * .13, y - radius * .13, x, y - radius);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function glow(x, y, radius, color) {
    const paint = ctx.createRadialGradient(x, y, 0, x, y, radius);
    paint.addColorStop(0, color);
    paint.addColorStop(1, "transparent");
    oval(x, y, radius, radius, paint);
  }

  function backdrop() {
    ctx.fillStyle = vertical(0, height, PALETTE.evening);
    ctx.fillRect(0, 0, width, height);
    if (bg.complete && bg.naturalWidth) {
      const scale = Math.max(width / bg.naturalWidth, height / bg.naturalHeight);
      const w = bg.naturalWidth * scale, h = bg.naturalHeight * scale;
      ctx.drawImage(bg, (width - w) * .60, (height - h) * .5, w, h);
    }
    ctx.fillStyle = vertical(0, height, ["#0c1617b8", "#10433826", "#10251b45", "#0c1617f8"]);
    ctx.fillRect(0, 0, width, height);
    const vignette = ctx.createRadialGradient(width / 2, height * .38, width * .21, width / 2, height * .47, height * .70);
    vignette.addColorStop(0, "transparent");
    vignette.addColorStop(1, "#081211b8");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  function drawLantern(x, y, sway) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(sway);
    glow(0, 30, 52, "#ffa34570");
    line([[0, -3], [0, 16]], "#ffd587", 1.4);
    rect(-9, 14, 18, 28, 7, vertical(14, 28, ["#aa5430", "#ffd77d", "#c56c45"]), "#ffde9a");
    rect(-10, 14, 20, 4, 2, "#673c31");
    rect(-9, 39, 18, 4, 2, "#743d30");
    line([[-4, 20], [-4, 37]], "#fff3b470");
    line([[4, 20], [4, 37]], "#873b3977");
    line([[0, 42], [0, 48]], "#ffc276", 2);
    ctx.restore();
  }

  function coin(x, y, r, alpha = 1, flip = 1) {
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, y);
    ctx.scale(flip, 1);
    oval(1.1, 1.8, r, r, "#8c4c24");
    oval(0, 0, r, r, vertical(-r, r * 2, PALETTE.brass));
    oval(0, 0, r * .72, r * .72, "#c37a36");
    oval(0, -.55, r * .62, r * .62, "#f7ba61");
    sparkle(0, 0, r * .53, "#fff1aa");
    ctx.restore();
  }

  function merchant(x) {
    ctx.save();
    ctx.translate(x, 0);
    oval(154, 162, 30, 33, "#242626");
    stamp("coat", vertical(184, 35, ["#fff0cc", "#ba956e"]), "#674b43");
    stamp("apron", vertical(185, 36, PALETTE.emerald), "#27574c");
    oval(128, 169, 4, 7, "#d88764");
    oval(180, 169, 4, 7, "#d88764");
    oval(154, 161, 25, 28, vertical(134, 55, ["#ffe0a9", "#e89d71", "#bc644b"]));
    stamp("bangs", vertical(124, 42, ["#65423b", "#34292b", "#221f20"]));
    line([[133, 147], [143, 139], [152, 136]], "#ad765269", 2.4);
    rect(167, 142, 14, 4, 2, "#ffc66f");
    const blink = time % 4.8 > 4.64 ? .7 : 3.5;
    oval(146, 164, 2.1, blink, "#3a2828");
    oval(164, 164, 2.1, blink, "#3a2828");
    oval(139, 172, 4.4, 2.4, "#c76f5d8a");
    oval(171, 172, 4.4, 2.4, "#c76f5d8a");
    line([[151, 174], [155, 176], [159, 174]], "#9a483e", 1.6);
    rect(148, 207, 14, 8, 2, "#efd392");
    ctx.restore();
  }

  function stand(view, factor) {
    oval(154, 291, 134, 15, "#050b0a95");
    glow(154, 156, 164, "#fdb65b35");
    stamp("arch", vertical(16, 260, ["#172e2ecf", "#25483ddc", "#3b2d269c"]), "#fbc57983");
    ctx.save();
    ctx.translate(154, 143);
    ctx.scale(.94, .94);
    ctx.translate(-154, -143);
    ctx.strokeStyle = "#f9d4913d";
    ctx.stroke(paths.arch);
    ctx.restore();
    glow(153, 35, 28, "#ffc46b63");
    stamp("crescent", vertical(20, 37, PALETTE.brass));
    sparkle(172, 31, 8, "#ffe5a6");
    sparkle(121, 42, 4, "#ffda91");
    for (let i = 0; i < 9; i++) sparkle(79 + i * 18, 59 - Math.sin(i / 8 * Math.PI) * 12, i % 2 ? 1.9 : 2.8, "#e9d39c8b");

    const sway = reducedMotion.matches ? 0 : Math.sin(time * 1.9) * .06;
    line([[4, 75], [46, 90], [83, 94]], "#d6a2659e");
    line([[225, 94], [264, 90], [304, 75]], "#d6a2659e");
    drawLantern(19, 81, sway);
    drawLantern(289, 81, -sway);
    rect(55, 113, 198, 146, 5, vertical(113, 146, ["#ae7753", "#523328", "#322420"]), "#f0b47d8c");
    rect(65, 119, 178, 99, 3, vertical(119, 99, ["#452d2a", "#644437", "#282724"]));
    glow(155, 160, 78, "#fcc17173");
    line([[68, 187], [240, 187]], "#e5a95c85", 2);
    line([[77, 119], [77, 216]], "#e0a37176", 2);
    line([[232, 119], [232, 215]], "#e0a37176", 2);
    for (const x of [83, 101, 199, 218]) {
      rect(x, 169, 11, 17, 3, vertical(169, 17, ["#b5dfa4", "#51735c", "#304738"]));
      rect(x + 1, 166, 9, 4, 1, "#bc9267");
    }
    merchant(view.x * 8);

    ctx.save();
    ctx.shadowColor = "#0a1010aa";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 6;
    stamp("canopy", vertical(69, 59, view.stage.awning), "#efc48b");
    ctx.restore();
    const stripe = vertical(69, 59, ["#ffedc4", "#e9b97f", "#ad7357"]);
    for (const name of ["stripeLeft", "stripeMid", "stripeRight", "stripeEdge"]) stamp(name, stripe);
    line([[36, 102], [274, 102]], "#fff4cf66", 1.5);
    line([[57, 71], [251, 71]], "#fff1c08b", 1.5);
    rect(113, 81, 83, 18, 7, "#3c2b25", "#ffc677ad");
    ctx.fillStyle = "#fff0c6";
    ctx.font = "750 8px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("MOON & MINT", 154, 93);

    rect(43, 218, 222, 64, 6, vertical(218, 64, ["#835232", "#54332a", "#3d2924"]), "#d38954aa");
    rect(54, 229, 200, 39, 4, "#322a24", "#b4775188");
    for (let x = 64; x < 250; x += 16) line([[x, 231], [x, 265]], "#c78d6040");
    rect(37, 209, 234, 15, 5, vertical(209, 15, ["#ffe0a1", "#bc7643", "#663d2c"]), "#f6b779b8");
    rect(119, 237, 70, 23, 5, vertical(237, 23, PALETTE.emerald), "#e4b373");
    sparkle(154, 248.5, 8, "#ffde8c");
    line([[132, 248], [145, 248]], "#ffc976a0");
    line([[163, 248], [176, 248]], "#ffc976a0");

    ctx.save();
    ctx.translate(54, 170);
    ctx.scale(.72, .72);
    oval(34, 53, 20, 4, "#351e1c8e");
    stamp("kettle", vertical(20, 36, ["#ffe3a6", "#c8774d", "#713c35"]), "#62362a");
    line([[39, 23], [43, 12], [51, 14], [49, 27]], "#e99a5d", 3);
    oval(33, 18, 11, 3.5, "#f2ac73");
    oval(33, 14, 3, 3, "#99603e");
    line([[24, 30], [22, 35], [23, 42]], "#ffe3ad9e", 2.8);
    ctx.restore();

    rect(210, 187, 38, 23, 2, vertical(187, 23, ["#ffc78c", "#a9714f"]), "#6d472e");
    line([[221, 188], [221, 208], [230, 208], [230, 188]], "#f5dfa8", 2.4);
    rect(198, 197, 22, 13, 2, "#537e63", "#abd4a4");
    coin(255, 205, 5);
    coin(247, 207, 4);
    for (const x of [71, 237]) {
      oval(x, 281, 16, 16, "#2d2823");
      oval(x, 281, 13, 13, vertical(268, 26, ["#bd875e", "#774631", "#533126"]));
      oval(x, 281, 9, 9, "#412e27");
      line([[x - 7, 281], [x + 7, 281]], "#9d684a");
      line([[x, 274], [x, 288]], "#9d684a");
      oval(x, 281, 3, 3, "#f6bd74");
    }

    for (let i = 0; i < 26; i++) {
      const phase = i * 2.31;
      const x = 154 + Math.cos(phase + time * .15) * (65 + i * 3.6);
      const y = 141 + Math.sin(phase * 2 + time * .29) * (50 + i * 2.8);
      const glitter = .42 + .28 * Math.sin(phase + time * 1.8);
      ctx.globalAlpha = reducedMotion.matches ? .45 : glitter;
      sparkle(x, y, i % 4 === 0 ? 4.5 : 1.9, i % 3 ? "#ffdb95" : "#aaffd3");
    }
    ctx.globalAlpha = 1;
    if (reaction > 0) {
      ctx.globalAlpha = reaction;
      glow(85 + counterLane * 69, 205, 37, counterColor);
      ctx.globalAlpha = 1;
    }
    if (!reducedMotion.matches && factor > .75) {
      for (let i = 0; i < 3; i++) {
        const age = (time * .72 + i / 3) % 1;
        ctx.globalAlpha = (1 - age) * .36;
        oval(77 + Math.sin(age * 6 + time) * 4, 178 - age * 25, 1.8 + age * 4, 2 + age * 2, "#fff3b4");
      }
      ctx.globalAlpha = 1;
    }
  }

  function onEvent(event) {
    if (event.kind === "start") {
      particles = [];
      labels = [];
      reaction = shake = 0;
      return;
    }
    const isMiss = event.kind === "miss";
    const burst = ["combo", "deal", "upgrade", "win"].includes(event.kind);
    const lane = event.lane ?? 1;
    const x = 85 + lane * 69, y = 204;
    const color = isMiss ? "#ff927e" : event.kind === "upgrade" ? "#9bf0ca" : TASKS[lane].color;
    if (event.label) {
      labels.push({ x, y, text: event.label, t: 0, color });
      if (event.kind === "combo") labels.push({ x, y: y + 24, text: event.streak + " IN A ROW", t: 0, color: "#fff1af" });
      reaction = .8;
      counterLane = lane;
      counterColor = color;
    }
    if (reducedMotion.matches || (!event.label && !burst)) return;
    if (burst || isMiss) shake = isMiss ? 5 : 3;
    for (let i = 0; i < (burst ? 22 : 6); i++) {
      particles.push({
        x, y: y - 4, vx: (Math.random() - .5) * 171, vy: -35 - Math.random() * 124,
        life: .4 + Math.random() * .43, size: 2 + Math.random() * 4, color,
        coin: !isMiss && i % 3 === 0,
      });
    }
    particles = particles.slice(-100);
    labels = labels.slice(-9);
  }

  function effects(dt) {
    particles = particles.filter((p) => p.life > 0);
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 154 * dt;
      p.life -= dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 2));
      if (p.coin) coin(p.x, p.y, p.size, 1, .25 + .75 * Math.abs(Math.sin(p.life * 16)));
      else sparkle(p.x, p.y, p.size, p.color);
    }
    labels = labels.filter((label) => label.t < .85);
    for (const label of labels) {
      label.t += dt;
      const y = label.y - 17 - (reducedMotion.matches ? 0 : label.t * 55);
      const x = Math.max(64, Math.min(244, label.x));
      ctx.globalAlpha = Math.max(0, Math.min(1, (1 - label.t / .85) * 2.5));
      ctx.font = "850 17px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.strokeStyle = "#28251f";
      ctx.lineWidth = 4;
      ctx.strokeText(label.text, x, y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, x, y);
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
  }

  function draw(dt, view) {
    if (!reducedMotion.matches) time += dt;
    reaction = Math.max(0, reaction - dt * 2.6);
    shake = Math.max(0, shake - dt * 26);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    backdrop();
    if (art.h < 12) return;
    const isTitle = view.phase === "title";
    const scale = Math.min(art.w / 300, art.h / (isTitle ? 291 : 325));
    const offset = isTitle ? 0 : 14;
    ctx.translate(art.x + art.w / 2 + Math.sin(time * 84) * shake, art.y + art.h / 2 + offset);
    ctx.scale(scale, scale);
    ctx.translate(-154, -149);
    stand(view, scale);
    effects(dt);
  }

  return { resize, draw, onEvent };
}
