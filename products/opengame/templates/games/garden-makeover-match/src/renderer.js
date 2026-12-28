import { BACKGROUND, COLORS, LEVELS, RULES, TILES, TRAY, VIEW, starPath } from "./config.js";
import { gradient, oval, paintEstate, paintIcon, rounded } from "./art.js";
import { randomFrom } from "./game.js";

const { width, height } = VIEW;
const half = RULES.tileSize / 2;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const stageNumber = level => String(level + 1).padStart(2, "0");
const easeOut = t => 1 - (1 - t) ** 3;
const trayX = slot => TRAY.x + TRAY.size / 2 + slot * TRAY.gap;
const trayY = TRAY.y + TRAY.size / 2;

function tileSprite(kind, open) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 136;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(2, 0, 0, 2, 68, 65);
  ctx.shadowColor = "#152c238f";
  ctx.shadowBlur = 9;
  ctx.shadowOffsetY = 3;
  rounded(ctx, -26, -25, 52, 54, 10, open ? "#af7e49" : "#5f7359");
  ctx.shadowColor = "transparent";
  const face = open
    ? gradient(ctx, -26, 25, "#fffdf2", "#fff3d6", "#eaca91")
    : gradient(ctx, -26, 25, "#d3d9bd", "#adc1a6", "#90a78b");
  ctx.lineWidth = 1;
  rounded(ctx, -26, -26, 52, 52, 10, face, open ? "#e8cf97" : "#c2cbb0");
  rounded(ctx, -22, -22, 44, 43, 7, null, open ? "#fffdf0" : "#ecedd257");
  oval(ctx, 0, 4, 17, 13, open ? "#e4bc7033" : "#49674a28");
  ctx.save();
  if (!open) ctx.globalAlpha = .76;
  ctx.shadowColor = "#613f3939";
  ctx.shadowBlur = 2;
  ctx.shadowOffsetY = 1.7;
  paintIcon(ctx, kind);
  ctx.restore();
  rounded(ctx, -15, -24, 30, 1.4, .7, open ? "#ffffffeb" : "#eef4d578");
  return canvas;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.scenery = document.createElement("canvas");
    this.sceneryCtx = this.scenery.getContext("2d");
    this.sprites = TILES.map((_, kind) => [tileSprite(kind, false), tileSprite(kind, true)]);
    this.background = new Image();
    this.background.onload = () => { this.scene = ""; };
    this.background.src = BACKGROUND;
    this.scene = "";
    this.clock = 0;
    this.clearEffects();
    const rng = randomFrom(113);
    this.fireflies = Array.from({ length: 26 }, () => ({
      x: rng() * width, y: rng() * height, size: .7 + rng() * 1.7, phase: rng() * Math.PI * 2,
    }));
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const density = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(bounds.width * density));
    this.canvas.height = Math.max(1, Math.round(bounds.height * density));
    this.scenery.width = this.canvas.width;
    this.scenery.height = this.canvas.height;
    this.scene = "";
  }

  clearEffects() {
    this.flight = [];
    this.particles = [];
    this.popups = [];
    this.hinted = null;
    this.blocked = null;
    this.shake = 0;
  }

  point(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - bounds.left) * width / bounds.width,
      y: (clientY - bounds.top) * height / bounds.height,
    };
  }

  hit(tiles, point) {
    return tiles.findLast(tile => !tile.gone &&
      Math.abs(tile.x - point.x) <= half - 1 && Math.abs(tile.y - point.y) <= half - 1);
  }

  burst(x, y, color, count) {
    if (reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 25 + Math.random() * 100;
      const lifetime = .35 + Math.random() * .45;
      this.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 24,
        life: lifetime, lifetime, color: i % 3 ? color : COLORS.gold, size: 1.5 + Math.random() * 3,
      });
    }
  }

  picked({ tile, slot, match }, combo) {
    const matchStart = match.length ? slot - 2 : slot;
    const duration = reducedMotion ? .06 : .21;
    const oldFlights = this.flight.filter(flight => flight.id !== tile.id &&
      !match.some(item => item.id === flight.id));
    this.flight = oldFlights;
    this.flight.push({ id: tile.id, tile, slot, duration, age: 0 });
    if (match.length) {
      this.popups.push({ x: trayX(matchStart + 1), y: trayY - 16,
        text: combo > 1 ? `COMBO ×${combo}   +1 ★` : "TRIPLE   +1 ★", age: -duration });
      for (const [index, item] of match.entries()) {
        this.flight.push({ tile: item, slot: matchStart + index, duration: .20,
          age: -duration, burst: true, wait: item !== tile });
      }
    }
  }

  focusHint(tile) {
    this.hinted = { id: tile.id, until: this.clock + 3 };
  }

  reject(tile) {
    this.blocked = { id: tile.id, until: this.clock + .28 };
  }

  celebrate() {
    this.burst(195, 337, "#ffe2a0", 34);
  }

  advance(dt) {
    this.clock += dt;
    this.shake = Math.max(0, this.shake - dt * 15);
    for (const item of this.flight) {
      const prev = item.age;
      item.age += dt;
      if (item.burst && prev < 0 && item.age >= 0) {
        this.burst(trayX(item.slot), trayY, TILES[item.tile.kind].shades[0], 13);
        this.shake = reducedMotion ? 0 : 2.4;
      }
    }
    this.flight = this.flight.filter(item => item.age < item.duration);
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 115 * dt;
      p.life -= dt;
    }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const popup of this.popups) popup.age += dt;
    this.popups = this.popups.filter(popup => popup.age < .93);
  }

  paint(game, garden, screen, focusId) {
    const ctx = this.ctx;
    const hasBoard = screen === "board" || screen === "paused" || screen === "win" || screen === "loss";
    const stage = hasBoard ? game.level + 1 : 0;
    const scene = `${stage}:${garden.restored.join(",")}`;
    const sx = this.canvas.width / width;
    const sy = this.canvas.height / height;
    if (scene !== this.scene) {
      this.sceneryCtx.setTransform(sx, 0, 0, sy, 0, 0);
      paintEstate(this.sceneryCtx, this.background, garden.restored, stage);
      this.scene = scene;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.scenery, 0, 0);
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
    for (const fly of this.fireflies) {
      const a = reducedMotion ? fly.phase : fly.phase + this.clock * .8;
      ctx.globalAlpha = .20 + .32 * (1 + Math.sin(a)) / 2;
      oval(ctx, fly.x + Math.cos(a) * 13, (fly.y - (reducedMotion ? 0 : this.clock * 9) % height + height) % height,
        fly.size, fly.size, "#fff0a9");
    }
    ctx.globalAlpha = 1;

    if (hasBoard) {
      ctx.save();
      if (this.shake) ctx.translate(Math.cos(this.clock * 100) * this.shake, 0);
      this.paintBoard(game, focusId);
      this.paintTray(game);
      ctx.restore();
    }
    this.paintEffects();
  }

  paintBoard(game, focusId) {
    const ctx = this.ctx;
    const fill = gradient(ctx, 194, 537, "#274d3dbd", "#173c30e6", "#284b3de3");
    ctx.shadowColor = "#142e2860";
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 7;
    rounded(ctx, 14, 187, 362, 349, 23, fill);
    ctx.shadowColor = "transparent";
    ctx.lineWidth = 1;
    rounded(ctx, 15.5, 188.5, 359, 346, 22, null, "#d8dfa859");
    rounded(ctx, 20.5, 193.5, 349, 336, 18, null, "#eefaaf16");
    ctx.fillStyle = "#dfe7b9";
    ctx.font = "700 9px system-ui";
    ctx.textAlign = "center";
    ctx.fillText(`ESTATE PLAN   /   ${stageNumber(game.level)}`, 195, 211);
    const openCount = game.tiles.filter(tile => !tile.gone).length;
    ctx.fillStyle = "#d4dfb8";
    ctx.fillText(`${openCount} TILES LEFT`, 195, 518);
    for (const tile of game.tiles) {
      if (tile.gone) continue;
      const open = game.isOpen(tile);
      const hinted = this.hinted?.id === tile.id && this.hinted.until > this.clock;
      const blocked = this.blocked?.id === tile.id && this.blocked.until > this.clock;
      const offset = blocked && !reducedMotion ? Math.sin(this.clock * 75) * 2 : 0;
      this.drawTile(tile, tile.x + offset, tile.y, 1, open);
      if (hinted || focusId === tile.id || blocked) {
        ctx.lineWidth = 2.4;
        rounded(ctx, tile.x - 27, tile.y - 27, 54, 54, 10, null, blocked ? "#e5978a" : COLORS.gold);
      }
    }
  }

  drawTile(tile, x, y, scale, open = true) {
    const size = 68 * scale;
    this.ctx.drawImage(this.sprites[tile.kind][Number(open)], x - size / 2, y - 32.5 * scale, size, size);
  }

  paintTray(game) {
    const ctx = this.ctx;
    const warning = game.tray.length >= RULES.traySize - 1;
    ctx.textAlign = "center";
    ctx.font = "750 9px system-ui";
    ctx.fillStyle = warning ? "#ffb8a1" : "#e9ebbe";
    ctx.fillText(warning ? "TRAY ALMOST FULL" : "MATCHING TRAY", 129, 555);
    ctx.fillText(`${game.tray.length} / ${RULES.traySize}`, 327, 555);
    ctx.shadowColor = "#142e28b0";
    ctx.shadowBlur = 13;
    ctx.shadowOffsetY = 4;
    rounded(ctx, 15, 562, 360, 64, 15, gradient(ctx, 562, 626, "#f4d38e", "#927050", "#e4b678"));
    ctx.shadowColor = "transparent";
    rounded(ctx, 20, 567, 350, 53, 11, gradient(ctx, 567, 621, "#563f31", "#795935"));
    for (let slot = 0; slot < RULES.traySize; slot++) {
      const x = TRAY.x + slot * TRAY.gap;
      const alert = warning && slot === RULES.traySize - 1;
      rounded(ctx, x, TRAY.y, TRAY.size, TRAY.size, 7, alert ? "#a6654c" : "#4f3d29");
      ctx.lineWidth = 1;
      rounded(ctx, x + 1.5, TRAY.y + 1.5, TRAY.size - 3, TRAY.size - 3, 6, null, "#ebbe7f51");
      starPath(ctx, trayX(slot), trayY, 6.5);
      ctx.fillStyle = "#e4bc7c35";
      ctx.fill();
    }
    for (const [slot, tile] of game.tray.entries()) {
      if (!this.flight.some(effect => effect.id === tile.id)) this.drawTile(tile, trayX(slot), trayY, .80);
    }
    for (const flight of this.flight) {
      const { tile, slot, age, duration } = flight;
      if (flight.burst) {
        if (age < 0 && !flight.wait) continue;
        ctx.globalAlpha = age < 0 ? 1 : 1 - age / duration;
        this.drawTile(tile, trayX(slot), trayY, .8 + Math.max(0, age) * .83);
        ctx.globalAlpha = 1;
      } else {
        const liveSlot = game.tray.findIndex(item => item.id === tile.id);
        const t = easeOut(Math.min(age / duration, 1));
        const x = tile.x + (trayX(liveSlot < 0 ? slot : liveSlot) - tile.x) * t;
        const y = tile.y + (trayY - tile.y) * t;
        this.drawTile(tile, x, y, 1 - .2 * t);
      }
    }
  }

  paintEffects() {
    const ctx = this.ctx;
    for (const p of this.particles) {
      ctx.globalAlpha = Math.min(1, p.life / p.lifetime * 1.6);
      starPath(ctx, p.x, p.y, p.size);
      ctx.fillStyle = p.color;
      ctx.fill();
    }
    ctx.font = "900 16px system-ui";
    ctx.textAlign = "center";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#355642";
    ctx.fillStyle = COLORS.gold;
    for (const popup of this.popups) {
      if (popup.age < 0) continue;
      ctx.globalAlpha = Math.min(1, (1 - popup.age) * 2);
      const y = popup.y - popup.age * (reducedMotion ? 0 : 64);
      ctx.strokeText(popup.text, popup.x, y);
      ctx.fillText(popup.text, popup.x, y);
    }
    ctx.globalAlpha = 1;
  }
}
