import { clamp, exitOf, FLIGHT, LEVELS, MODES, VIEW } from "./config.js";

const STEP = 1 / 60;
const BODY = 17;
const SELF = "player-1";

export function tramAt(level, time) {
  const [left, right, y] = level.rail;
  const wave = 0.5 - 0.5 * Math.cos(time * 0.37);
  return { x: left + (right - left) * wave, y, direction: Math.sin(time * 0.37) < 0 ? -1 : 1 };
}

function freshPlayer(level) {
  return { x: 110, y: level.islands[0][1] - BODY, vx: 0, vy: 0, wings: false,
    energy: 100, facing: 1, grounded: true, riding: false, dock: 0 };
}

export class Game {
  constructor() {
    this.tick = 0;
    this.levelIndex = 0;
    this.mode = MODES.voyage;
    this.events = [];
    this.reset("title");
  }

  get level() { return LEVELS[this.levelIndex]; }

  reset(phase) {
    this.phase = phase;
    this.player = freshPlayer(this.level);
    this.time = 0;
    this.remaining = this.level.seconds * this.mode.time;
    this.hearts = this.mode.hearts;
    this.score = 0;
    this.collected = 0;
    this.broken = 0;
    this.echo = false;
    this.combo = 0;
    this.comboTime = 0;
    this.rewindEnergy = 100;
    this.rewindPulse = 0;
    this.history = [];
    this.historyClock = 0;
    this.rewinding = false;
    this.riftCooldown = 0;
    this.pendingJump = false;
    this.accumulator = 0;
    this.events.length = 0;
  }

  select(index, mode) {
    if (this.phase !== "title" || !Number.isInteger(index) || !LEVELS[index] || !Object.hasOwn(MODES, mode)) return false;
    this.levelIndex = index;
    this.mode = MODES[mode];
    this.reset("title");
    return true;
  }

  signal(type, x = this.player.x, y = this.player.y, label = "") {
    this.events.push({ type, x, y, label });
  }

  action(action) {
    if (action === "start" && this.phase === "title" || action === "restart") {
      this.reset("playing");
      this.signal("start");
      return true;
    }
    if (action === "pause" && this.phase === "playing") {
      this.phase = "paused";
      return true;
    }
    if (action === "resume" && this.phase === "paused") {
      this.phase = "playing";
      return true;
    }
    if (action === "title") {
      this.reset("title");
      return true;
    }
    if (action === "next_level" && this.phase === "victory" && this.levelIndex < LEVELS.length - 1) {
      this.levelIndex += 1;
      return this.action("restart");
    }
    if (this.phase !== "playing") return false;
    switch (action) {
      case "fly": return this.toggleWings();
      case "ride": return this.toggleRide();
      case "shatter": return this.shatter();
      case "rewind": this.rewindPulse = 0.85; return true;
      case "jump": this.pendingJump = true; return true;
      default: return false;
    }
  }

  toggleWings() {
    const p = this.player;
    if (!p.wings && p.energy < 8) return false;
    p.wings = !p.wings;
    if (p.wings) {
      p.riding = false;
      p.grounded = false;
      p.vy = Math.min(p.vy, -230);
      this.signal("wing");
    }
    return true;
  }

  canRide() {
    const tram = tramAt(this.level, this.time);
    return Math.abs(this.player.x - tram.x) < 93 && Math.abs(this.player.y - (tram.y - 64)) < 96;
  }

  toggleRide() {
    const p = this.player;
    if (p.riding) {
      p.riding = false;
      p.vy = -315;
      this.signal("wing");
      return true;
    }
    if (!this.canRide()) {
      this.signal("hint", p.x, p.y, "Fly closer to the tram");
      return false;
    }
    p.riding = true;
    p.grounded = false;
    p.wings = false;
    this.signal("tram");
    return true;
  }

  shatter() {
    if (this.riftCooldown > 0) return false;
    this.echo = !this.echo;
    this.riftCooldown = 0.48;
    let opened = 0;
    for (const [index, [x, y]] of this.level.rifts.entries()) {
      const bit = 1 << index;
      if (this.broken & bit || Math.hypot(this.player.x - x, this.player.y - y) > FLIGHT.pulseRadius) continue;
      this.broken |= bit;
      this.score += 250;
      opened += 1;
      this.signal("rift", x, y, "+250");
    }
    this.signal("shatter", this.player.x, this.player.y, opened ? "Rift shattered" : this.echo ? "Echo world" : "Sunlit world");
    return true;
  }

  advance(dt, input = {}) {
    if (this.phase !== "playing") return;
    this.accumulator += clamp(dt, 0, 0.05);
    while (this.accumulator >= STEP && this.phase === "playing") {
      this.accumulator -= STEP;
      this.step(input);
      this.tick += 1;
    }
  }

  record() {
    this.history.push({
      player: { ...this.player }, time: this.time, remaining: this.remaining, hearts: this.hearts,
      score: this.score, collected: this.collected, broken: this.broken, echo: this.echo,
      combo: this.combo, comboTime: this.comboTime, riftCooldown: this.riftCooldown,
    });
    if (this.history.length > FLIGHT.history * 30) this.history.shift();
  }

  step(input) {
    this.rewindPulse = Math.max(0, this.rewindPulse - STEP);
    const wantsRewind = (input.rewind || this.rewindPulse > 0) && this.history.length > 0 && this.rewindEnergy >= 1;
    if (wantsRewind) {
      if (!this.rewinding) this.signal("rewind");
      this.rewinding = true;
      const past = this.history.pop();
      Object.assign(this, past);
      this.rewindEnergy = Math.max(0, this.rewindEnergy - STEP * 39);
      this.pendingJump = false;
      this.historyClock = 0;
      return;
    }
    this.rewinding = false;
    if (this.historyClock === 0) this.record();
    this.historyClock = (this.historyClock + 1) % 2;
    this.time += STEP;
    this.remaining = Math.max(0, this.remaining - STEP);
    this.rewindEnergy = Math.min(100, this.rewindEnergy + STEP * 5);
    this.riftCooldown = Math.max(0, this.riftCooldown - STEP);
    this.comboTime -= STEP;
    if (this.comboTime <= 0) this.combo = 0;

    this.move(input);
    this.pendingJump = false;
    this.grabSeals();
    if (this.remaining <= 0 || this.hearts <= 0) {
      this.phase = "gameover";
      this.signal("loss");
      return;
    }
    const gate = exitOf(this.level);
    if (this.unlocked() && Math.abs(this.player.x - gate.x) < 37 &&
      this.player.y > gate.y - 103 && this.player.y < gate.y + 3) {
      this.score += 500 + Math.floor(this.remaining) * 10;
      this.phase = "victory";
      this.signal("win", gate.x, gate.y - 60);
    }
  }

  move(input) {
    const p = this.player;
    if (p.riding) {
      const tram = tramAt(this.level, this.time);
      Object.assign(p, { x: tram.x, y: tram.y - 76, vx: 0, vy: 0, facing: tram.direction });
      p.energy = Math.min(100, p.energy + STEP * FLIGHT.recharge);
      return;
    }
    const steer = Number(Boolean(input.right)) - Number(Boolean(input.left));
    const vertical = Number(Boolean(input.down)) - Number(Boolean(input.up));
    if (steer) p.facing = steer;
    const targetX = steer * (p.wings ? FLIGHT.fly : FLIGHT.run);
    p.vx += (targetX - p.vx) * (p.wings ? 0.105 : 0.19);
    const oldY = p.y;
    const oldX = p.x;
    if (p.wings) {
      const targetY = vertical < 0 ? -FLIGHT.lift : vertical > 0 ? FLIGHT.dive : FLIGHT.glide;
      p.vy += (targetY - p.vy) * 0.115;
      p.energy = Math.max(0, p.energy - FLIGHT.drain * this.mode.drain * STEP * (vertical < 0 ? 1.65 : 1));
      if (p.energy === 0) {
        p.wings = false;
        this.signal("hint", p.x, p.y, "Land to refill wings");
      }
    } else {
      if (this.pendingJump && p.grounded) {
        p.vy = -FLIGHT.jump;
        p.grounded = false;
        this.signal("jump");
      }
      p.vy += FLIGHT.gravity * STEP;
    }
    for (const [x, y, w, h, force] of this.level.gusts) {
      if (p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h) {
        p.vy += force * this.mode.wind * STEP * (this.echo ? -1 : 1);
      }
    }
    p.x = clamp(p.x + p.vx * STEP, 17, VIEW.width - 17);
    p.y = Math.max(127, p.y + p.vy * STEP);
    if (p.y <= 127) p.vy = Math.max(0, p.vy);
    p.grounded = false;
    for (const [index, [x, y, w]] of this.level.islands.entries()) {
      if (p.x < x - 4 || p.x > x + w + 4 || p.y + BODY < y) continue;
      if (oldY + BODY > y + 1) {
        if (p.y - BODY < y + 30 && (oldX < x || oldX > x + w)) {
          p.x = oldX;
          p.vx = 0;
        }
        continue;
      }
      p.y = y - BODY;
      p.vy = 0;
      p.grounded = true;
      p.wings = false;
      p.dock = index;
      p.energy = Math.min(100, p.energy + STEP * FLIGHT.recharge);
      break;
    }
    if (p.y + BODY > VIEW.tide) this.splash();
  }

  splash() {
    const [left, y, width] = this.level.islands[this.player.dock];
    this.hearts -= 1;
    this.signal("splash", this.player.x, VIEW.tide);
    this.player = { ...freshPlayer(this.level), x: left + width * 0.46, y: y - BODY, dock: this.player.dock };
    this.combo = 0;
  }

  grabSeals() {
    for (const [index, [x, y]] of this.level.seals.entries()) {
      const bit = 1 << index;
      if (this.collected & bit || Math.hypot(this.player.x - x, this.player.y - y) > 32) continue;
      this.collected |= bit;
      this.combo += 1;
      this.comboTime = 4.2;
      const points = 100 + 50 * (this.combo - 1);
      this.score += points;
      this.signal("seal", x, y, this.combo > 1 ? `+${points}  ×${this.combo}` : `+${points}`);
    }
  }

  sealCount() { return this.level.seals.filter((_, index) => this.collected & (1 << index)).length; }
  riftCount() { return this.level.rifts.filter((_, index) => this.broken & (1 << index)).length; }
  unlocked() { return this.sealCount() === this.level.seals.length && this.riftCount() === this.level.rifts.length; }

  getState() {
    const phase = { title: "ready", victory: "win", gameover: "loss" }[this.phase] || this.phase;
    return { selfId: SELF, players: { [SELF]: { connected: true, x: this.player.x, z: this.player.y } },
      phase, result: phase === "win" || phase === "loss" ? phase : null };
  }

  getStats() {
    return { tick: this.tick, score: this.score, level: this.levelIndex + 1, seals: this.sealCount(),
      rifts: this.riftCount(), energy: this.player.energy, rewind: this.rewindEnergy,
      time: this.remaining, hearts: this.hearts, combo: this.combo };
  }
}

export function runSelfTests() {
  const test = (name, detail, check) => {
    try { return [name, { pass: Boolean(check()), detail }]; }
    catch (error) { return [name, { pass: false, detail: error.message }]; }
  };
  const live = () => {
    const game = new Game();
    game.action("start");
    return game;
  };
  return Object.fromEntries([
    test("stageData", "Ten courses have distinct names and valid routes.", () =>
      LEVELS.length === 10 && new Set(LEVELS.map(level => level.name)).size === 10 &&
      LEVELS.every(level => level.seals.length > 0 && level.islands[0][0] === 0 && exitOf(level).x < VIEW.width)),
    test("bridgeClock", "Reading stats and pausing leave the simulation clock unchanged.", () => {
      const game = new Game();
      if (game.getState().phase !== "ready") return false;
      game.advance(0.05);
      if (game.tick !== 0) return false;
      game.action("start");
      game.advance(0.05);
      const tick = game.getStats().tick;
      game.action("pause");
      game.advance(0.05);
      const paused = game.getStats().tick === tick && game.getState().phase === "paused";
      game.action("resume");
      game.advance(0.05);
      return paused && tick > 0 && game.getStats().tick > tick;
    }),
    test("flightAndTram", "Wings lift the rider and the moving tram restores energy.", () => {
      const game = live();
      const y = game.player.y;
      game.action("fly");
      game.advance(0.05, { up: true });
      const climbed = game.player.y < y && game.player.energy < 100;
      const boarded = game.action("ride");
      game.advance(0.05);
      return climbed && boarded && game.player.riding && game.player.energy === 100;
    }),
    test("riftPulse", "A nearby mirror rift breaks once and updates the world and score.", () => {
      const game = new Game();
      game.select(2, "voyage");
      game.action("start");
      [game.player.x, game.player.y] = game.level.rifts[0];
      return game.action("shatter") && game.echo && game.broken === 1 &&
        !game.action("shatter") && game.score === 250;
    }),
    test("rewind", "Rewind restores seals, position and score while spending rewind charge.", () => {
      const game = live();
      game.advance(0.05);
      [game.player.x, game.player.y] = game.level.seals[0];
      game.advance(0.05);
      if (game.score !== 100) return false;
      game.action("rewind");
      game.advance(0.05);
      return game.score === 0 && game.collected === 0 && game.player.x === 110 && game.rewindEnergy < 100;
    }),
    test("finishAndNext", "The gate checks seals before winning and advances to the next route.", () => {
      const game = live();
      const gate = exitOf(game.level);
      Object.assign(game.player, { x: gate.x, y: gate.y - BODY });
      game.advance(0.05);
      if (game.phase !== "playing") return false;
      game.collected = (1 << game.level.seals.length) - 1;
      game.advance(0.05);
      return game.getState().result === "win" && game.action("next_level") && game.getStats().level === 2;
    }),
    test("splashAndRestart", "Water costs a life, the final splash loses and restart resets the run.", () => {
      const game = live();
      game.hearts = 1;
      game.player.y = VIEW.tide;
      game.advance(0.05);
      return game.getState().result === "loss" && game.action("restart") &&
        game.getState().phase === "playing" && game.hearts === 3 && game.score === 0;
    }),
  ]);
}
