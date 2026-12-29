import { FIELD, PALETTE, STAGES } from "./config.js";

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;
const polygon = (ctx, points) => {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
};
function metal(ctx, points, color, edge) {
  polygon(ctx, points);
  ctx.fillStyle = color;
  ctx.fill();
  if (edge) {
    ctx.lineWidth = .8;
    ctx.strokeStyle = edge;
    ctx.stroke();
  }
}
function gradient(ctx, x0, y0, x1, y1, stops) {
  const shade = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([at, color]) => shade.addColorStop(at, color));
  return shade;
}
function halo(ctx, x, y, radius, color) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
  glow.addColorStop(0, color);
  glow.addColorStop(1, "transparent");
  ctx.fillStyle = glow;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}
function line(ctx, x, y, x2, y2, color, size = 1) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x2, y2);
  ctx.lineWidth = size;
  ctx.strokeStyle = color;
  ctx.stroke();
}
function disc(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function drawStarfighter(ctx, x, y, scale, bank, time, hero = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(bank * .24);
  ctx.scale(scale, scale);
  const flicker = Math.sin(time * 42) * 5 + Math.sin(time * 61) * 2;
  ctx.save();
  ctx.translate(2, 4);
  ctx.shadowBlur = hero ? 12 : 5;
  ctx.shadowColor = "#020715";
  metal(ctx, [[0,-32],[13,-11],[24,1],[35,-7],[34,9],[43,24],[19,16],[7,22],[-7,22],[-19,16],[-43,24],[-34,9],[-35,-7],[-24,1],[-13,-11]], "#030b1cb3");
  ctx.restore();
  halo(ctx, 0, 24, hero ? 64 : 36, "#3cabfb50");
  ctx.globalCompositeOperation = "lighter";
  for (const side of [-1, 1]) {
    const engine = side * 8;
    const end = (hero ? 75 : 44) + flicker * .75;
    const flame = gradient(ctx, engine, 17, engine, end, [[0,"#f3ffff"], [.19,"#74f6ff"], [.5,"#3a8df6c0"], [1,"#6a66ff00"]]);
    metal(ctx, [[engine - 3.8,15],[engine + 3.8,15],[engine + 2,33],[engine,end],[engine - 2,32]], flame);
    line(ctx, engine, 18, engine, 31 + flicker, "#efffffbb", 1.25);
  }
  ctx.globalCompositeOperation = "source-over";
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    const wing = gradient(ctx, 8, -15, 36, 22, [[0,"#d8eeff"], [.23,"#9bb6d4"], [.43,"#4f6996"], [.65,"#263b68"], [.85,"#8b9ecb"], [1,"#273557"]]);
    metal(ctx, [[4,-17],[13,-11],[24,1],[35,-7],[34,9],[43,24],[32,22],[19,16],[9,22]], wing, "#b9e2ff");
    metal(ctx, [[11,-5],[27,6],[33,6],[29,15],[15,12]], "#121e3e");
    metal(ctx, [[14,-2],[27,7],[32,0],[32,7],[28,10],[15,5]], "#91e5ff");
    metal(ctx, [[34,10],[41,22],[35,21],[31,16]], "#dcfbff");
    const pod = gradient(ctx, 11, 0, 20, 0, [[0,"#24355a"], [.34,"#e0eaff"], [.56,"#7991b7"], [1,"#273659"]]);
    metal(ctx, [[13,-17],[17,-21],[20,-12],[20,14],[16,20],[12,15]], pod, "#849fd2");
    line(ctx, 16.5, -19, 16.5, -7, "#ffffff", 1.2);
    line(ctx, 16, 1, 16, 12, "#81e8ff", 1.3);
    ctx.restore();
  }
  const body = gradient(ctx, -12, 0, 12, 0, [[0,"#33466d"], [.23,"#adc5e5"], [.48,"#f4faff"], [.59,"#829ccd"], [.8,"#43648f"], [1,"#18264a"]]);
  metal(ctx, [[0,-32],[5,-24],[11,-5],[11,14],[7,22],[0,17],[-7,22],[-11,14],[-11,-5],[-5,-24]], body, "#c0e9ff");
  const canopy = gradient(ctx, 0, -18, 0, 9, [[0,"#d3ffff"], [.27,"#63dfff"], [.43,"#3570be"], [.8,"#101f47"], [1,"#315a94"]]);
  metal(ctx, [[0,-20],[6,-7],[5,3],[0,8],[-5,3],[-6,-7]], canopy, "#7de8ff");
  line(ctx, -2, -12, -3, -5, "#ffffffc9", 1);
  line(ctx, -6, 12, 6, 12, "#87e9ff", 1);
  ctx.restore();
}

function drawFoe(ctx, foe, time, boss = false) {
  const scale = boss ? 2.16 : { scout: .72, dart: .76, gunship: 1.03, cruiser: 1.24 }[foe.ship];
  ctx.save();
  ctx.translate(foe.x, foe.z);
  ctx.scale(scale, scale);
  ctx.rotate(boss ? Math.sin(time * 1.3) * .035 : Math.sin(foe.time * 2.45) * .11);
  const color = boss ? "#fa88e7" : foe.color;
  halo(ctx, 0, -7, boss ? 42 : 29, color + "40");
  const shell = gradient(ctx, 0, -24, 0, 24, [[0,"#efe1ff"], [.21,boss ? "#ac8cde" : color], [.44,"#5e416e"], [.62,"#2a2147"], [1,"#af7da8"]]);
  const bulk = boss || foe.ship === "cruiser" ? 8 : foe.ship === "dart" ? -6 : 0;
  const swept = foe.ship === "dart" ? 8 : 0;
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    metal(ctx, [[4,-16],[15,-20],[26 + bulk,-11 + swept],[30 + bulk,3 + swept],[23 + bulk,4],[20 + bulk,17],[12,13],[8,21]], shell, "#c998d599");
    metal(ctx, [[8,-12],[16,-15],[25 + bulk,-8],[20 + bulk,-1],[12,4]], "#1c1731");
    line(ctx, 13, -10, 23 + bulk, -6, color, 2);
    line(ctx, 19 + bulk, 6, 17 + bulk, 12, "#ffecfc", 1.3);
    if (boss) {
      metal(ctx, [[25,-15],[35,-23],[41,-13],[42,10],[38,18],[30,11]], shell, "#ca8de8");
      line(ctx, 36, -14, 38, 8, "#f9a6ff", 1.8);
      disc(ctx, 38, 13, 2, "#ffdefb");
    }
    ctx.restore();
  }
  metal(ctx, [[0,-24],[10,-15],[13,4],[8,18],[0,25],[-8,18],[-13,4],[-10,-15]], foe.flash > 0 ? "#f9f1ff" : shell, "#e3b3e190");
  const pulse = 4 + Math.sin(time * 7) * .65;
  halo(ctx, 0, 4, boss ? 18 : 12, color + "c0");
  metal(ctx, [[0,4-pulse],[pulse,4],[0,4+pulse],[-pulse,4]], "#fff1ff", color);
  ctx.restore();
}

function drawPlanet(ctx, time, accent) {
  const cx = 254;
  const cy = 289;
  const r = 111;
  halo(ctx, cx, cy, 173, accent + "39");
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-.34);
  ctx.beginPath();
  ctx.ellipse(0, 6, 170, 39, 0, Math.PI, TAU);
  ctx.lineWidth = 2;
  ctx.strokeStyle = accent + "52";
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.clip();
  const surface = ctx.createRadialGradient(-39,-58,4, 17,35,151);
  surface.addColorStop(0, "#b5bdff");
  surface.addColorStop(.29, "#586da9");
  surface.addColorStop(.60, "#26335e");
  surface.addColorStop(.83, "#10142e");
  surface.addColorStop(1, "#090d22");
  ctx.fillStyle = surface;
  ctx.fillRect(-r, -r, r * 2, r * 2);
  for (let index = 0; index < 19; index++) {
    const y = (index - 8.5) * 11;
    ctx.beginPath();
    ctx.moveTo(-r, y);
    ctx.bezierCurveTo(-47, y - 22, 28, y + 20 + Math.sin(index + time * .2) * 6, r, y - 13);
    ctx.lineWidth = 2 + index % 4;
    ctx.strokeStyle = index % 3 === 0 ? "#bbc6ff26" : "#99b2ff17";
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, r - 1, 3.3, 5.55);
  ctx.lineWidth = 3;
  ctx.strokeStyle = accent + "b0";
  ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-.34);
  for (let index = 0; index < 4; index++) {
    ctx.beginPath();
    ctx.ellipse(0, 6, 158 + index * 6, 35 + index * 2.3, 0, 0, Math.PI);
    ctx.strokeStyle = accent + (index % 2 ? "4d" : "85");
    ctx.lineWidth = index === 0 ? 1.9 : .8;
    ctx.stroke();
  }
  ctx.restore();
}

function drawReticle(ctx, time, accent) {
  ctx.save();
  ctx.translate(193, 330);
  ctx.rotate(time * .11);
  ctx.setLineDash([15, 7, 2, 7]);
  ctx.beginPath();
  ctx.arc(0, 0, 111, -.15, 2.75);
  ctx.arc(0, 0, 111, 3.25, 4.85);
  ctx.strokeStyle = accent + "58";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
  line(ctx, 50, 344, 80, 344, "#a0caff7d");
  line(ctx, 320, 309, 353, 309, "#a0caff7d");
  for (const [x,y] of [[50,344],[353,309],[76,406],[329,222]]) {
    line(ctx, x - 4, y, x + 4, y, "#bce9ff9c");
    line(ctx, x, y - 4, x, y + 4, "#bce9ff9c");
  }
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext("2d", { alpha: false });
  const backdrop = new Image();
  backdrop.src = "./assets/bg.jpg";
  const background = document.createElement("canvas");
  background.width = W * 2;
  background.height = H * 2;
  const bg = background.getContext("2d", { alpha: false });
  const stars = Array.from({ length: 94 }, (_, i) => ({
    x: (i * 137.93 + 17) % W, z: (i * i * 13.77 + i * 41) % H, size: i % 11 === 0 ? 1.65 : .48 + i % 5 * .17,
    speed: 13 + i % 7 * 7, seed: i * 1.321,
  }));
  const particles = [];
  const popups = [];
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let accentCache = "";
  let loadedCache = false;
  let flash = 0;
  let shake = 0;
  let time = 0;
  let travel = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    accentCache = "";
  }

  function drawBackground(accent, title) {
    const ready = backdrop.complete && backdrop.naturalWidth > 0;
    const shade = accent + title;
    if (accentCache !== shade || loadedCache !== ready) {
      accentCache = shade;
      loadedCache = ready;
      bg.setTransform(2, 0, 0, 2, 0, 0);
      bg.fillStyle = gradient(bg, 0, 0, 0, H, [[0,"#111329"], [.33,"#202750"], [.73,"#090b21"], [1,"#0e112a"]]);
      bg.fillRect(0, 0, W, H);
      if (ready) {
        const scale = Math.max(canvas.width / backdrop.naturalWidth, canvas.height / backdrop.naturalHeight);
        const dw = backdrop.naturalWidth * scale * W / canvas.width;
        const dh = backdrop.naturalHeight * scale * H / canvas.height;
        bg.drawImage(backdrop, (W - dw) / 2, (H - dh) / 2, dw, dh);
      }
      halo(bg, 218, 284, 264, accent + (title ? "4d" : "2c"));
      halo(bg, 118, 464, 215, "#6356f03a");
      if (!title) {
        bg.save();
        bg.translate(294, 558);
        bg.rotate(-.39);
        for (let i = 0; i < 3; i++) {
          bg.beginPath();
          bg.ellipse(0, 0, 258 + i * 11, 120 + i * 7, 0, 3.05, 5.6);
          bg.strokeStyle = accent + (i === 0 ? "22" : "12");
          bg.lineWidth = i === 0 ? 1.5 : .75;
          bg.stroke();
        }
        bg.restore();
      }
      bg.fillStyle = gradient(bg, 0, 0, 0, H, [[0,"#07091abf"], [.23,"#050c1c59"], [.54,"#0a0d2709"], [.8,"#080b20a8"], [1,"#070a1bf2"]]);
      bg.fillRect(0, 0, W, H);
    }
    ctx.drawImage(background, 0, 0, W, H);
    for (const star of stars) {
      const z = (star.z + travel * star.speed) % H;
      ctx.globalAlpha = .27 + .28 * (.5 + .5 * Math.sin(time * 2 + star.seed)) + star.size * .12;
      if (star.size > 1.2) line(ctx, star.x, z - (title ? 2 : 8), star.x, z + 2, accent, 1.15);
      disc(ctx, star.x, z, star.size, "#deefff");
    }
    ctx.globalAlpha = 1;
  }

  function consume(events) {
    for (const event of events) {
      const { type, x, z, color, label } = event;
      const sizes = { laser: 2, spark: 4, explosion: 21, pickup: 16, damage: 27, victory: 88, loss: 50, salvo: 7 };
      const power = type === "victory" || type === "loss" ? 178 : 97;
      const count = sizes[type] || 0;
      for (let i = 0; i < count && particles.length < 480; i++) {
        const direction = Math.random() * TAU;
        const speed = 13 + Math.random() * power;
        const life = .16 + Math.random() * (count > 15 ? .66 : .26);
        particles.push({
          x, z, vx: Math.cos(direction) * speed, vz: Math.sin(direction) * speed,
          life, max: life, size: 1 + Math.random() * (count > 15 ? 4 : 1.5), color: i % 5 === 0 ? "#fff4df" : color,
        });
      }
      if (label) popups.push({ x, z, color, label, life: .92 });
      if (type === "damage" || type === "victory" || type === "loss") {
        shake = type === "damage" ? 7 : 12;
        flash = type === "damage" ? .32 : .48;
      }
      if (type === "explosion" || type === "victory" || type === "damage") {
        particles.push({ x, z, vx: 0, vz: 0, life: .40, max: .40, size: power * .4, color, ring: true });
      }
    }
  }

  function drawEffects(dt) {
    ctx.globalCompositeOperation = "lighter";
    for (let index = particles.length - 1; index >= 0; index--) {
      const p = particles[index];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(index, 1); continue; }
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      ctx.globalAlpha = p.life / p.max;
      if (p.ring) {
        const radius = (1 - p.life / p.max) * p.size + 5;
        ctx.beginPath();
        ctx.arc(p.x, p.z, radius, 0, TAU);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2;
        ctx.stroke();
        halo(ctx, p.x, p.z, radius + 8, p.color + "55");
      } else {
        line(ctx, p.x, p.z, p.x - p.vx * .039, p.z - p.vz * .039, p.color, p.size);
      }
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.textAlign = "center";
    ctx.font = "800 12px system-ui";
    for (let index = popups.length - 1; index >= 0; index--) {
      const popup = popups[index];
      popup.life -= dt;
      if (popup.life <= 0) { popups.splice(index, 1); continue; }
      popup.z -= dt * 41;
      ctx.globalAlpha = Math.min(1, popup.life * 2.5);
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#0a1025";
      ctx.fillStyle = popup.color;
      const x = Math.max(55, Math.min(W - 55, popup.x));
      ctx.strokeText(popup.label, x, popup.z);
      ctx.fillText(popup.label, x, popup.z);
    }
    ctx.globalAlpha = 1;
  }

  function drawCombat(game) {
    for (const drop of game.drops) {
      const color = PALETTE[drop.kind];
      halo(ctx, drop.x, drop.z, 28, color + "88");
      ctx.save();
      ctx.translate(drop.x, drop.z);
      ctx.rotate(drop.time * 1.7);
      metal(ctx, [[0,-11],[11,0],[0,11],[-11,0]], "#123953", color);
      ctx.rotate(-drop.time * 1.7);
      line(ctx, -4, 0, 4, 0, color, 2);
      line(ctx, 0, -4, 0, 4, color, 2);
      ctx.restore();
    }
    ctx.lineCap = "round";
    ctx.globalCompositeOperation = "lighter";
    for (const beam of game.lasers) {
      const tailX = beam.x - beam.vx * .033;
      const tailZ = beam.z - beam.vz * .033;
      line(ctx, beam.x, beam.z, tailX, tailZ, "#4dd9ff60", 7);
      line(ctx, beam.x, beam.z, tailX, tailZ, "#85f3ff", 2.5);
      line(ctx, beam.x, beam.z, beam.x - beam.vx * .016, beam.z - beam.vz * .016, "#f3ffff", 1.15);
    }
    for (const shot of game.plasma) {
      line(ctx, shot.x, shot.z, shot.x - shot.vx * .04, shot.z - shot.vz * .04, shot.color + "88", shot.radius * 1.7);
      disc(ctx, shot.x, shot.z, shot.radius + 2, shot.color + "88");
      disc(ctx, shot.x, shot.z, shot.radius, shot.color);
      disc(ctx, shot.x, shot.z, shot.radius * .49, "#fff2fe");
    }
    ctx.globalCompositeOperation = "source-over";
    for (const enemy of game.enemies) drawFoe(ctx, enemy, time);
    if (game.boss) drawFoe(ctx, game.boss, time, true);
    const pilot = game.player;
    if (pilot.hull <= 0) return;
    if (pilot.invulnerable > 0) {
      ctx.globalAlpha = .58 + Math.sin(time * 24) * .28;
      ctx.beginPath();
      ctx.arc(pilot.x, pilot.z, 27, 0, TAU);
      ctx.strokeStyle = PALETTE.ice;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    drawStarfighter(ctx, pilot.x, pilot.z, .82, pilot.bank, time);
    ctx.globalAlpha = 1;
  }

  function drawBanner(game, accent) {
    if (game.bannerLeft <= 0) return;
    ctx.globalAlpha = Math.min(1, game.bannerLeft * 2);
    ctx.fillStyle = gradient(ctx, 16, 0, W - 16, 0, [[0,"transparent"], [.5,"#131b37e8"], [1,"transparent"]]);
    ctx.fillRect(16, 323, W - 32, 51);
    ctx.fillStyle = accent;
    ctx.textAlign = "center";
    ctx.font = "800 16px system-ui";
    ctx.fillText(game.banner.toUpperCase(), W / 2, 354, W - 60);
    ctx.globalAlpha = 1;
  }

  return {
    resize,
    reset() { particles.length = 0; popups.length = 0; shake = flash = 0; },
    consume,
    draw(game, dt) {
      const title = game.phase === "title";
      const active = game.phase !== "paused";
      if (active) time += reducedMotion.matches && title ? 0 : dt;
      if (active && !(title && reducedMotion.matches)) travel += dt * (title ? .47 : 1);
      const accent = STAGES[game.stageIndex].accent;
      ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
      drawBackground(accent, title);
      if (title) {
        const compact = canvas.clientHeight < 550;
        ctx.save();
        if (compact) ctx.translate(0, -21);
        drawPlanet(ctx, time, accent);
        drawReticle(ctx, time, accent);
        const hover = Math.sin(time * 2.1);
        drawStarfighter(ctx, 191, 323 + hover * 5, compact ? 1.87 : 2.48, -.43 + hover * .11, time, true);
        ctx.restore();
      } else {
        ctx.save();
        if (!reducedMotion.matches) ctx.translate(Math.sin(time * 97) * shake, Math.cos(time * 72) * shake * .7);
        drawCombat(game);
        drawEffects(active ? dt : 0);
        ctx.restore();
        if (game.phase === "playing") drawBanner(game, accent);
        if (flash > 0 && !reducedMotion.matches) {
          ctx.fillStyle = `rgba(209,156,255,${flash * .36})`;
          ctx.fillRect(0, 0, W, H);
        }
        if (active) {
          flash = Math.max(0, flash - dt * 1.7);
          shake = Math.max(0, shake - dt * 30);
        }
      }
    },
  };
}
