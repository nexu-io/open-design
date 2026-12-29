import { BOARD, LEVELS } from "./config.js";

const { width, height, launch, spacing, radius, projectileSpeed, recoilSpeed } = BOARD;
const TAU = Math.PI * 2;
const CONTACT = spacing + 0.15;

export function buildTrack(route) {
  const points = [{ x: route[0][0], y: route[0][1], s: 0 }];
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[Math.max(0, i - 1)];
    const b = route[i];
    const c = route[i + 1];
    const d = route[Math.min(route.length - 1, i + 2)];
    for (let step = 1; step <= 24; step++) {
      const t = step / 24;
      const spline = (j) => b[j] + 0.5 * t * (c[j] - a[j] + t *
        (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j] + t * (3 * (b[j] - c[j]) + d[j] - a[j])));
      const x = spline(0);
      const y = spline(1);
      const previous = points.at(-1);
      points.push({ x, y, s: previous.s + Math.hypot(x - previous.x, y - previous.y) });
    }
  }
  const length = points.at(-1).s;

  function at(distance) {
    const s = Math.max(0, Math.min(length, distance));
    let low = 0;
    let high = points.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (points[middle].s < s) low = middle;
      else high = middle;
    }
    const a = points[low];
    const b = points[high];
    const span = b.s - a.s;
    const tx = (b.x - a.x) / span;
    const ty = (b.y - a.y) / span;
    return { x: a.x + tx * (s - a.s), y: a.y + ty * (s - a.s), tx, ty };
  }

  return { points, at, length };
}

const tracks = LEVELS.map((level) => buildTrack(level.route));

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.tick = 0;
    this.events = [];
    this.load(0);
  }

  load(index, phase = "ready") {
    this.index = index;
    this.level = LEVELS[index];
    this.track = tracks[index];
    this.phase = phase;
    this.chain = [...this.level.sequence].map((color, i, all) => ({
      color: Number(color),
      s: (i + this.level.visible - all.length + 1) * spacing,
    }));
    this.score = this.removed = this.shots = this.combo = this.bestCombo = 0;
    this.projectile = null;
    this.events.length = 0;
    this.current = this.chain.at(-1).color;
    this.next = this.pickColor();
    const target = this.track.at(this.chain.at(-1).s - spacing);
    this.angle = Math.atan2(target.y - launch.y, target.x - launch.x);
  }

  pickColor() {
    const visible = this.chain.filter((ball) => ball.s >= spacing);
    const candidates = visible.length ? visible : this.chain;
    const pairs = candidates.filter((ball, i) => i > 0 &&
      candidates[i - 1].color === ball.color && ball.s - candidates[i - 1].s <= CONTACT);
    const choices = pairs.length ? pairs : candidates;
    return choices[Math.floor(this.random() * choices.length)]?.color ?? 0;
  }

  aim(x, y) {
    if (Number.isFinite(x) && Number.isFinite(y) && Math.hypot(x - launch.x, y - launch.y) > 2) {
      this.angle = Math.atan2(y - launch.y, x - launch.x);
    }
  }

  fire() {
    if (this.phase !== "playing" || this.projectile) return false;
    const dx = Math.cos(this.angle);
    const dy = Math.sin(this.angle);
    this.projectile = { x: launch.x + dx * 54, y: launch.y + dy * 54, dx, dy, color: this.current };
    this.current = this.next;
    this.next = this.pickColor();
    this.shots++;
    this.events.push({ type: "fire", x: launch.x + dx * 62, y: launch.y + dy * 62, dx, dy });
    return true;
  }

  swap() {
    if (this.phase !== "playing") return false;
    [this.current, this.next] = [this.next, this.current];
    this.events.push({ type: "swap" });
    return true;
  }

  removeMatch(index, depth) {
    const ball = this.chain[index];
    if (!ball) return false;
    let from = index;
    let to = index;
    while (from > 0 && this.chain[from - 1].color === ball.color &&
      this.chain[from].s - this.chain[from - 1].s <= CONTACT) from--;
    while (to + 1 < this.chain.length && this.chain[to + 1].color === ball.color &&
      this.chain[to + 1].s - this.chain[to].s <= CONTACT) to++;
    if (to - from < 2) return false;

    const removed = this.chain.splice(from, to - from + 1);
    const points = removed.map(({ s }) => this.track.at(s));
    const amount = removed.length * 100 * depth;
    this.score += amount;
    this.removed += removed.length;
    this.combo = depth;
    this.bestCombo = Math.max(this.bestCombo, depth);
    this.events.push({ type: "match", color: ball.color, points, amount, depth });
    if (from > 0 && this.chain[from]) this.chain[from].link = depth + 1;
    const colors = new Set(this.chain.map(({ color }) => color));
    if (!colors.has(this.current)) this.current = this.pickColor();
    if (!colors.has(this.next)) this.next = this.pickColor();
    return true;
  }

  moveChain(dt) {
    const advance = this.level.speed * dt;
    for (const [index, ball] of this.chain.entries()) {
      ball.s += advance;
      if (index > 0) {
        const target = this.chain[index - 1].s + spacing;
        ball.s = Math.max(target, ball.s - recoilSpeed * dt);
      }
    }
    for (let index = 1; index < this.chain.length; index++) {
      const ball = this.chain[index];
      if (ball.link && ball.s - this.chain[index - 1].s <= CONTACT) {
        const depth = ball.link;
        delete ball.link;
        if (this.removeMatch(index, depth)) index = 0;
      }
    }
  }

  moveShot(dt) {
    const shot = this.projectile;
    const travel = projectileSpeed * dt;
    let nearest = travel + 1;
    let hit = -1;
    let impact;
    for (const [index, ball] of this.chain.entries()) {
      if (ball.s < 0) continue;
      const point = this.track.at(ball.s);
      const dx = point.x - shot.x;
      const dy = point.y - shot.y;
      const along = dx * shot.dx + dy * shot.dy;
      const cross = dx * shot.dy - dy * shot.dx;
      const limit = radius * 1.8;
      if (along < -limit || Math.abs(cross) > limit) continue;
      const enter = Math.max(0, along - Math.sqrt(limit ** 2 - cross ** 2));
      if (enter <= travel && enter < nearest) {
        nearest = enter;
        hit = index;
        impact = point;
      }
    }
    if (hit !== -1) {
      const side = (shot.x + nearest * shot.dx - impact.x) * impact.tx +
        (shot.y + nearest * shot.dy - impact.y) * impact.ty;
      const index = hit + Number(side >= 0);
      const s = this.chain[hit].s + (side >= 0 ? spacing : 0);
      this.chain.splice(index, 0, { color: shot.color, s });
      for (let i = index + 1; i < this.chain.length; i++) {
        this.chain[i].s = Math.max(this.chain[i].s, this.chain[i - 1].s + spacing);
      }
      this.projectile = null;
      this.combo = 0;
      if (!this.removeMatch(index, 1)) this.events.push({ type: "insert", x: impact.x, y: impact.y });
      return;
    }
    shot.x += shot.dx * travel;
    shot.y += shot.dy * travel;
    if (shot.x < -30 || shot.y < -30 || shot.x > width + 30 || shot.y > height + 30) {
      this.projectile = null;
      this.combo = 0;
    }
  }

  update(dt) {
    if (this.phase !== "playing" || dt <= 0) return;
    this.tick++;
    this.moveChain(dt);
    if (this.projectile) this.moveShot(dt);
    if (!this.chain.length) this.finish("win");
    else if (this.chain.at(-1).s >= this.track.length) this.finish("loss");
  }

  finish(phase) {
    this.phase = phase;
    this.projectile = null;
    this.events.push({ type: phase });
  }

  action(input) {
    const command = typeof input === "string" ? { type: input } : input;
    switch (command?.type) {
      case "start": {
        const index = Number.isInteger(command.level) ? command.level - 1 : this.index;
        this.load(Math.min(LEVELS.length - 1, Math.max(index, 0)), "playing");
        return true;
      }
      case "restart": this.load(this.index, "playing"); return true;
      case "menu": this.load(this.index); return true;
      case "pause":
        if (this.phase !== "playing") return false;
        this.phase = "paused";
        return true;
      case "resume":
        if (this.phase !== "paused") return false;
        this.phase = "playing";
        return true;
      case "next_level":
        if (this.index === LEVELS.length - 1) return false;
        this.load(this.index + 1, "playing");
        return true;
      case "aim":
        if (this.phase !== "playing") return false;
        this.aim(command.x, command.y);
        return true;
      case "shoot":
      case "fire":
        if (this.phase !== "playing") return false;
        this.aim(command.x, command.y);
        return this.fire();
      case "rotate":
        if (this.phase !== "playing" || !Number.isFinite(command.amount)) return false;
        this.angle = (this.angle + command.amount) % TAU;
        return true;
      case "swap": return this.swap();
      default: return false;
    }
  }

  state() {
    return {
      selfId: "player-1",
      players: { "player-1": { connected: true, x: launch.x, z: launch.y } },
      phase: this.phase,
      result: this.phase === "win" || this.phase === "loss" ? this.phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.index + 1, tick: this.tick,
      marbles: this.chain.length, shots: this.shots, cleared: this.removed,
      combo: this.combo, bestCombo: this.bestCombo,
      distance: Math.max(0, this.track.length - (this.chain.at(-1)?.s ?? this.track.length)),
    };
  }
}

export function runSelfTests() {
  const check = (test, detail) => {
    try { return { pass: Boolean(test(new Game(() => 0))), detail }; }
    catch (error) { return { pass: false, detail: error.message }; }
  };
  return {
    stages: check(() => new Set(tracks.map((track) => track.length)).size === 10 &&
      tracks.every((track, i) => track.length > LEVELS[i].visible * spacing),
    "Ten distinct routes have room for their opening chains."),
    lifecycle: check((game) => {
      const ready = game.state();
      game.action("start");
      game.update(1 / 60);
      game.action("pause");
      const tick = game.stats().tick;
      game.update(1 / 60);
      game.stats();
      if (game.state().phase !== "paused" || game.stats().tick !== tick) return false;
      game.action("resume");
      game.update(1 / 60);
      return ready.phase === "ready" && ready.players[ready.selfId].connected &&
        game.stats().tick === tick + 1;
    }, "Only active simulation advances the tick."),
    sweptShot: check((game) => {
      game.action("start");
      game.chain = [{ color: 2, s: 520 }, { color: 2, s: 547 }];
      game.current = 2;
      const target = game.track.at(547);
      game.action({ type: "fire", x: target.x, y: target.y });
      for (let i = 0; i < 60 && game.projectile; i++) game.update(1 / 60);
      return game.stats().shots === 1 && game.score === 300 && game.state().result === "win";
    }, "A fired marble hits a moving pair and clears the stage."),
    cascade: check((game) => {
      game.action("start");
      game.chain = [1, 1, 0, 0, 0, 1].map((color, i) => ({ color, s: 300 + i * spacing }));
      game.removeMatch(3, 1);
      for (let i = 0; i < 40; i++) game.update(1 / 60);
      return game.score === 900 && game.bestCombo === 2 && game.state().result === "win";
    }, "Closing a gap connects matching neighbors and doubles their points."),
    separated: check((game) => {
      game.chain = [{ color: 0, s: 100 }, { color: 0, s: 127 }, { color: 0, s: 200 }];
      return !game.removeMatch(1, 1) && game.chain.length === 3;
    }, "Matching colors across an open gap do not clear early."),
    lossAndRestart: check((game) => {
      game.action({ type: "start", level: 4 });
      const offset = game.track.length - 0.1 - game.chain.at(-1).s;
      for (const ball of game.chain) ball.s += offset;
      game.update(1 / 60);
      if (game.state().result !== "loss") return false;
      game.action("restart");
      return game.phase === "playing" && game.state().result === null && game.stats().level === 4;
    }, "The skull ends the run and Restart reloads the same stage."),
    advance: check((game) => {
      game.action({ type: "start", level: 9 });
      return game.action("next_level") && game.stats().level === 10 &&
        !game.action("next_level") && game.stats().level === 10;
    }, "Stage advancement stops at the final route."),
  };
}
