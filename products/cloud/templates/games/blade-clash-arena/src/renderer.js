import { FIELD, PALETTE } from "./config.js";
import { orbit } from "./game.js";

const TAU = Math.PI * 2;

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function polygon(ctx, points, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function sword(ctx, x, y, angle, color, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size);
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  polygon(ctx, [[-5, -3], [8, -2.4], [14, 0], [8, 2.4], [-5, 3]], PALETTE.steel);
  ctx.shadowBlur = 0;
  polygon(ctx, [[-5, 0], [14, 0], [8, 2.4], [-5, 3]], color);
  polygon(ctx, [[-6, -4.6], [-3.8, -4], [-3.8, 4], [-6, 4.6]], PALETTE.gold);
  polygon(ctx, [[-10, -1.2], [-6, -1.2], [-6, 1.2], [-10, 1.2]], "#53352c");
  ctx.restore();
}

function glow(ctx, x, y, radius, color) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, color);
  light.addColorStop(1, "transparent");
  ctx.fillStyle = light;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

export class ArenaRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.background = new Image();
    this.background.src = "./assets/bg.jpg";
    this.effects = [];
    this.popups = [];
    this.time = 0;
    this.shake = 0;
    this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(box.width * ratio));
    this.canvas.height = Math.max(1, Math.round(box.height * ratio));
  }

  reset() {
    this.effects = [];
    this.popups = [];
    this.shake = 0;
  }

  addEvent(event) {
    const count = { collect: 9, hit: 13, clash: 8, defeat: 26, dash: 10, burn: 5, win: 35 }[event.type] ?? 0;
    for (let index = 0; index < count && this.effects.length < 240; index += 1) {
      const angle = Math.random() * TAU;
      const speed = 25 + Math.random() * 115;
      const life = 0.23 + Math.random() * 0.38;
      this.effects.push({ x: event.x, y: event.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life, color: index % 3 ? event.color : PALETTE.gold });
    }
    if (event.label && this.popups.length < 12) {
      const x = Math.max(36, Math.min(FIELD.width - 36, event.x));
      let y = event.y;
      for (const popup of this.popups) {
        const previousY = popup.y - (0.85 - popup.life) * 26;
        if (Math.abs(x - popup.x) < 61 && Math.abs(y - previousY) < 13) y = previousY - 14;
      }
      this.popups.push({ ...event, x, y, life: 0.85 });
    }
    if (event.type === "hit" || event.type === "defeat" || event.type === "clash") {
      this.shake = Math.max(this.shake, event.type === "defeat" ? 3.2 : event.player ? 2.5 : 1.9);
    }
  }

  backdrop(isTitle) {
    const { ctx } = this;
    const { width, height, x, y } = FIELD;
    const base = ctx.createRadialGradient(x, y, 18, x, y, 425);
    base.addColorStop(0, "#a48a65");
    base.addColorStop(0.56, "#655548");
    base.addColorStop(1, "#222730");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    if (this.background.naturalWidth) ctx.drawImage(this.background, 0, 0, width, height);
    const wash = ctx.createLinearGradient(0, 0, 0, height);
    wash.addColorStop(0, isTitle ? "#0a1015c9" : "#100e0ce8");
    wash.addColorStop(0.20, isTitle ? "#11161944" : "#16141165");
    wash.addColorStop(0.55, isTitle ? "#11151948" : "#17171329");
    wash.addColorStop(1, "#100e0bed");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < 19; i += 1) {
      const row = (i * 53 - this.time * (8 + i % 4)) % height;
      const ex = (i * 91) % width + Math.cos(this.time + i) * 10;
      const ey = (row + height) % height;
      ctx.fillStyle = i % 2 ? "#ffca6999" : "#ff9b4770";
      circle(ctx, ex, ey, i % 4 ? 0.8 : 1.6);
      ctx.fill();
    }
  }

  ring(radius, idle = false) {
    const { ctx } = this;
    const { x, y, width, height } = FIELD;
    ctx.save();
    if (!idle) {
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.arc(x, y, radius, 0, TAU);
      ctx.fillStyle = "#29131862";
      ctx.fill("evenodd");
    }
    ctx.strokeStyle = idle ? "#ffd29242" : "#ffbd6b9c";
    ctx.lineWidth = 1.4;
    circle(ctx, x, y, radius);
    ctx.stroke();
    ctx.strokeStyle = idle ? "#f5d7aa40" : "#ffe1a0c9";
    ctx.setLineDash([2, 6]);
    circle(ctx, x, y, radius - 5);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = "#ffdda27a";
    for (let i = 0; i < 8; i += 1) {
      const angle = i * TAU / 8;
      ctx.beginPath();
      ctx.arc(x, y, radius + 3, angle - 0.045, angle + 0.045);
      ctx.stroke();
    }
    ctx.restore();
  }

  item(item) {
    const { ctx, time } = this;
    const height = Math.sin(time * 3 + item.phase) * 2;
    const color = item.blade ? PALETTE.gold : PALETTE.jade;
    const y = item.y + height;
    glow(ctx, item.x, y, 12, color + "7e");
    if (item.blade) {
      sword(ctx, item.x, y, -0.8 + Math.sin(time * 2 + item.phase) * 0.17, color, 0.66);
      return;
    }
    polygon(ctx, [[item.x, y - 4.8], [item.x + 3.5, y], [item.x, y + 4.8], [item.x - 3.5, y]], color, "#eaffdbaa");
    ctx.fillStyle = PALETTE.steel;
    ctx.fillRect(item.x - 0.65, y - 2, 1.3, 2);
  }

  fighter(actor, player = false, ornament = false) {
    const { ctx, time } = this;
    const { x, y, color, blades, phase, heading, hp, maxHp, dashLeft } = actor;
    ctx.save();
    if (actor.immunity > 0 && Math.floor(actor.immunity * 24) % 2) ctx.globalAlpha = 0.64;
    const { x: bladeX, y: bladeY } = orbit(actor, 0);
    const radius = Math.hypot(bladeX - x, bladeY - y);
    if (actor.windup) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(heading);
      polygon(ctx, [[8, -7], [78, -2], [87, 0], [78, 2], [8, 7]], "#ff916858", "#ffd68e");
      ctx.restore();
    }
    if (dashLeft > 0) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(actor.dashHeading);
      const trail = ctx.createLinearGradient(-67, 0, 0, 0);
      trail.addColorStop(0, "transparent");
      trail.addColorStop(1, color + "88");
      polygon(ctx, [[-67, -2], [-5, -10], [10, 0], [-5, 10], [-67, 2]], trail);
      ctx.restore();
    }
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = color + "72";
    circle(ctx, x, y, radius);
    ctx.stroke();
    for (let i = 0; i < blades; i += 1) {
      const blade = orbit(actor, i);
      const angle = phase + i * TAU / blades;
      const direction = player ? 1 : -(actor.direction ?? 1);
      for (let trail = 0; trail < 5; trail += 1) {
        const from = angle - direction * trail * 0.18;
        const to = from - direction * 0.19;
        ctx.strokeStyle = color + ["b5", "8c", "66", "40", "21"][trail];
        ctx.lineWidth = Math.max(1, 3.4 - trail * 0.48);
        ctx.beginPath();
        ctx.arc(x, y, radius, from, to, direction > 0);
        ctx.stroke();
      }
      sword(ctx, blade.x, blade.y, blade.angle, color, dashLeft > 0 ? 1.22 : 0.96);
    }
    ctx.translate(x, y);
    ctx.fillStyle = "#14161572";
    ctx.beginPath();
    ctx.ellipse(0, 4, 16, 11, 0, 0, TAU);
    ctx.fill();
    ctx.rotate(heading + Math.PI / 2);
    polygon(ctx, [[-8, -3], [7, -3], [11, 12], [2, 16], [-9, 13]], color + "ae", "#192323");
    polygon(ctx, [[-13, -3], [-6, -8], [-3, 3], [-10, 6]], "#56636a", "#e6cfaa");
    polygon(ctx, [[13, -3], [6, -8], [3, 3], [10, 6]], "#46545c", "#e6cfaa");
    const shell = ctx.createLinearGradient(-7, -7, 7, 9);
    shell.addColorStop(0, "#fff2cb");
    shell.addColorStop(0.42, "#97a6a3");
    shell.addColorStop(0.56, "#51636c");
    shell.addColorStop(1, "#26313d");
    polygon(ctx, [[0, -11], [7, -6], [8, 2], [3, 8], [-3, 8], [-8, 2], [-7, -6]], shell, "#222b30");
    polygon(ctx, [[-6, -1], [0, 1], [6, -1], [4, 3], [-4, 3]], "#191e24");
    ctx.fillStyle = color;
    ctx.fillRect(-3.5, 0.1, 7, 1.2);
    ctx.restore();
    if (ornament) return;
    ctx.save();
    if (player) {
      const marker = Math.sin(time * 5) * 1.4;
      polygon(ctx, [[x - 3, y + 22 + marker], [x + 3, y + 22 + marker], [x, y + 26 + marker]], PALETTE.jade);
    } else {
      ctx.fillStyle = "#171519c9";
      ctx.fillRect(x - 11, y - 18, 22, 3);
      ctx.fillStyle = color;
      ctx.fillRect(x - 11, y - 18, 22 * hp / maxHp, 3);
    }
    ctx.restore();
  }

  insignia() {
    const { ctx, time } = this;
    const x = FIELD.x;
    const y = 173;
    glow(ctx, x, y, 60, "#ffd68c45");
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#ffda99a2";
    circle(ctx, x, y, 36);
    ctx.stroke();
    ctx.setLineDash([1, 4]);
    circle(ctx, x, y, 43);
    ctx.stroke();
    ctx.setLineDash([]);
    polygon(ctx, [[x, y - 34], [x + 25, y], [x, y + 34], [x - 25, y]], "#241e1abf", "#bd904e");
    sword(ctx, x - 1, y + 2, -Math.PI * 0.27, PALETTE.gold, 2.3);
    sword(ctx, x + 1, y + 2, -Math.PI * 0.73, "#dac394", 2.3);
    for (const side of [-1, 1]) {
      const dx = x + side * (59 + Math.sin(time * 2) * 2);
      polygon(ctx, [[dx, y - 4], [dx + 4, y], [dx, y + 4], [dx - 4, y]], "#ffdb98");
    }
    ctx.restore();
  }

  titleActors(game) {
    this.insignia();
    const positions = [[59, 284], [337, 323], [98, 548]];
    const cast = [game.player, ...game.rivals];
    positions.forEach(([x, y], index) => {
      const actor = cast[index];
      this.fighter({
        ...actor, x: x + Math.cos(this.time + index) * 7, y: y + Math.sin(this.time + index) * 10,
        phase: this.time * (index % 2 ? -2.8 : 2.8), heading: this.time * 0.5 + index,
      }, index === 0, true);
    });
    for (const item of game.pickups.slice(0, 8)) this.item(item);
  }

  particles(dt) {
    const { ctx } = this;
    this.effects = this.effects.filter((spark) => {
      spark.life -= dt;
      if (spark.life <= 0) return false;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      ctx.globalAlpha = spark.life / spark.max;
      ctx.strokeStyle = spark.color;
      ctx.lineWidth = 1.45;
      ctx.beginPath();
      ctx.moveTo(spark.x, spark.y);
      ctx.lineTo(spark.x - spark.vx * 0.034, spark.y - spark.vy * 0.034);
      ctx.stroke();
      return true;
    });
    this.popups = this.popups.filter((popup) => {
      popup.life -= dt;
      if (popup.life <= 0) return false;
      ctx.globalAlpha = Math.min(1, popup.life * 4);
      ctx.font = "800 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#261a15";
      ctx.fillStyle = popup.type === "collect" ? PALETTE.jade : PALETTE.gold;
      const y = popup.y - 24 - (0.85 - popup.life) * 26;
      ctx.strokeText(popup.label, popup.x, y);
      ctx.fillText(popup.label, popup.x, y);
      return true;
    });
    ctx.globalAlpha = 1;
  }

  draw(game, dt, stick) {
    const { ctx, canvas } = this;
    const title = game.status === "title";
    if (game.status !== "paused") this.time += this.reduced.matches ? 0 : dt;
    this.shake = Math.max(0, this.shake - 16 * dt);
    ctx.setTransform(canvas.width / FIELD.width, 0, 0, canvas.height / FIELD.height, 0, 0);
    this.backdrop(title);
    this.ring(game.radius, title);
    if (title) {
      this.titleActors(game);
      return;
    }
    ctx.save();
    if (this.shake && !this.reduced.matches) {
      ctx.translate((Math.random() - 0.5) * this.shake * 2, (Math.random() - 0.5) * this.shake * 2);
    }
    for (const item of game.pickups) this.item(item);
    for (const rival of game.rivals) this.fighter(rival);
    this.fighter(game.player, true);
    this.particles(game.status === "paused" ? 0 : dt);
    ctx.restore();
    if (stick && game.status === "playing") {
      ctx.fillStyle = "#15191ab3";
      ctx.strokeStyle = "#fff0c082";
      ctx.lineWidth = 1;
      circle(ctx, stick.x, stick.y, 31);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#d2fce0a8";
      circle(ctx, stick.x + stick.dx * 25, stick.y + stick.dy * 25, 10);
      ctx.fill();
    }
  }
}
