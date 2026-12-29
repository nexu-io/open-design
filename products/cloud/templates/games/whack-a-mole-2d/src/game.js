import { COUNT, RULES, STAGES, TARGETS, exposure, isMole } from "./config.js";

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.tick = 0;
    this.phase = "ready";
    this.prepare(0);
  }

  prepare(level) {
    this.level = level;
    this.stage = STAGES[level];
    this.waves = this.stage.waves.split(".");
    this.wave = 0;
    this.untilWave = .35;
    this.remaining = this.stage.time;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.feverCharge = 0;
    this.fever = 0;
    this.hits = 0;
    this.misses = 0;
    this.penalties = 0;
    this.lastHole = -1;
    this.holes = Array.from({ length: COUNT }, () => ({ target: null, cooldown: 0 }));
    this.events = [];
  }

  start(level = this.level) {
    if (!Number.isInteger(level) || !STAGES[level]) return false;
    this.prepare(level);
    this.phase = "playing";
    return true;
  }

  select(level) {
    if (this.phase !== "ready" || !Number.isInteger(level) || !STAGES[level]) return false;
    this.prepare(level);
    return true;
  }

  next() {
    return this.phase === "win" && this.start(this.level + 1);
  }

  title() {
    this.prepare(this.level);
    this.phase = "ready";
  }

  pause() {
    if (this.phase !== "playing") return false;
    this.phase = "paused";
    return true;
  }

  resume() {
    if (this.phase !== "paused") return false;
    this.phase = "playing";
    return true;
  }

  step(dt) {
    if (this.phase !== "playing" || dt <= 0) return;
    this.tick++;
    this.remaining = Math.max(0, this.remaining - dt);
    this.fever = Math.max(0, this.fever - dt);

    for (const hole of this.holes) {
      hole.cooldown = Math.max(0, hole.cooldown - dt);
      if (!hole.target) continue;
      hole.target.age += dt;
      if (hole.target.age < hole.target.life) continue;
      if (isMole(hole.target.kind)) {
        this.misses++;
        this.breakCombo();
      }
      hole.target = null;
    }

    if (!this.remaining) {
      this.finish();
      return;
    }

    this.untilWave -= dt;
    if (this.untilWave <= 0) {
      const wave = this.waves[this.wave++ % this.waves.length];
      for (const code of wave.replaceAll("+", "")) this.spawn(TARGETS[code]);
      this.untilWave += this.stage.every;
    }
  }

  spawn(kind) {
    const free = this.holes.map((hole, index) => ({ hole, index }))
      .filter(({ hole }) => !hole.target && hole.cooldown <= 0);
    const fresh = free.filter(({ index }) => index !== this.lastHole);
    const choices = fresh.length ? fresh : free;
    if (!choices.length) return;
    const { hole, index } = choices[Math.floor(this.random() * choices.length)];
    this.lastHole = index;
    hole.target = { kind, age: 0, life: this.stage.stay };
    this.events.push({ type: "spawn", index, kind });
  }

  breakCombo() {
    this.combo = 0;
    this.feverCharge = 0;
  }

  hit(index) {
    if (this.phase !== "playing" || !Number.isInteger(index) || index < 0 || index >= COUNT) return false;

    const hole = this.holes[index];
    const target = hole.target;
    if (hole.cooldown > 0) return false;
    if (exposure(target) < .3) {
      this.events.push({ type: "empty", index });
      this.misses++;
      this.breakCombo();
      return true;
    }

    const height = exposure(target);
    hole.target = null;
    hole.cooldown = RULES.recovery;
    if (isMole(target.kind)) {
      this.hits++;
      this.combo++;
      this.bestCombo = Math.max(this.combo, this.bestCombo);
      const base = target.kind === "gold" ? RULES.goldPoints : RULES.basePoints;
      const points = (base + 25 * Math.min(this.combo - 1, 4)) * (this.fever > 0 ? 2 : 1);
      this.score += points;
      this.events.push({ type: "hit", index, kind: target.kind, height, points, combo: this.combo });
      if (!this.fever && ++this.feverCharge === RULES.feverHits) {
        this.feverCharge = 0;
        this.fever = RULES.feverSeconds;
        this.events.push({ type: "fever" });
      }
    } else {
      const bomb = target.kind === "bomb";
      this.penalties++;
      const points = Math.min(this.score, bomb ? RULES.bombPenalty : RULES.critterPenalty);
      this.score -= points;
      const time = bomb ? Math.min(RULES.bombSeconds, this.remaining) : 0;
      this.remaining -= time;
      this.fever = 0;
      this.breakCombo();
      this.events.push({ type: "penalty", index, kind: target.kind, height, points, time });
      if (!this.remaining) this.finish();
    }

    return true;
  }

  finish() {
    this.phase = this.score >= this.stage.goal ? "win" : "loss";
    this.events.push({ type: this.phase });
  }

  drainEvents() {
    return this.events.splice(0);
  }

  getState() {
    return {
      selfId: "player-1",
      players: { "player-1": { connected: true, x: 0, z: 0 } },
      phase: this.phase,
      result: this.phase === "win" || this.phase === "loss" ? this.phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, time: this.remaining,
      target: this.stage.goal, combo: this.combo, bestCombo: this.bestCombo, fever: this.fever,
      hits: this.hits, misses: this.misses, penalties: this.penalties,
    };
  }
}

export function runSelfTests() {
  const results = {};
  function test(name, detail, check) {
    try {
      results[name] = { pass: !!check(), detail };
    } catch (error) {
      results[name] = { pass: false, detail: String(error) };
    }
  }
  function fresh() {
    const game = new Game(() => .4);
    game.start();
    return game;
  }
  function show(game, kind, index = 0) {
    game.holes[index] = { cooldown: 0, target: { kind, age: .25, life: 1.5 } };
  }

  test("bridgeState", "Ready state exposes the connected local player.", () => {
    const state = new Game().getState();
    return state.phase === "ready" && state.result === null && state.players[state.selfId].connected;
  });
  test("liveTick", "Only a running simulation advances tick or time.", () => {
    const game = fresh();
    game.step(.02);
    game.pause();
    game.step(.02);
    const before = game.getStats();
    const after = game.getStats();
    game.resume();
    game.step(.02);
    return before.tick === 1 && after.tick === 1 && game.tick === 2 && game.remaining < before.time;
  });
  test("scoringAndFever", "Five clean hits trigger Fever and double a golden mole's points.", () => {
    const game = fresh();
    for (let index = 0; index < 5; index++) { show(game, "mole", index); game.hit(index); }
    const score = game.score;
    show(game, "gold", 5);
    game.hit(5);
    return game.fever === RULES.feverSeconds && game.combo === 6 && game.score - score === 600;
  });
  test("penalties", "Bombs cost score and time. Critters cost score only.", () => {
    const game = fresh();
    game.score = 500;
    game.combo = 3;
    show(game, "bomb");
    show(game, "critter", 1);
    game.hit(0);
    const time = game.remaining;
    game.hit(1);
    return game.score === 200 && game.combo === 0 && game.penalties === 2 &&
      time === STAGES[0].time - RULES.bombSeconds && time === game.remaining;
  });
  test("missAndRecovery", "Settling burrows reject repeat hits and missed moles reset streaks.", () => {
    const game = fresh();
    show(game, "mole");
    game.hit(0);
    const blocked = !game.hit(0);
    show(game, "mole", 1);
    game.holes[1].target.age = 1.49;
    game.step(.02);
    return blocked && game.score === 100 && game.misses === 1 && game.combo === 0;
  });
  test("stageProgression", "Meeting the goal at time-up opens the next stage. Time-up below goal is a loss.", () => {
    const game = fresh();
    game.remaining = .01;
    game.score = game.stage.goal;
    game.step(.02);
    const advanced = game.getState().result === "win" && game.next() && game.level === 1 && game.score === 0;
    game.remaining = .01;
    game.step(.02);
    return advanced && game.getState().result === "loss" && !game.next();
  });
  test("balancedWaves", "Each handcrafted stage can be won by hitting exposed moles and avoiding penalties.", () =>
    STAGES.every((stage, level) => {
      const game = new Game(() => .42);
      game.start(level);
      while (game.phase === "playing") {
        game.step(1 / 60);
        game.holes.forEach(({ target }, index) => {
          if (target && isMole(target.kind) && exposure(target) >= .6) game.hit(index);
        });
      }
      return game.phase === "win";
    }));
  return results;
}
