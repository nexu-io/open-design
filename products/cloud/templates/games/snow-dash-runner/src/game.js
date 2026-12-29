import { LEVELS, RULES } from "./config.js";

const TURN = Math.PI * 2;
export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export function snowLine(level, x) {
  return 505 + Math.sin(x / 460) * level.relief + Math.sin(x / 208 + 0.8) * level.relief * 0.42;
}

export function slopeAt(level, x) {
  return Math.atan2(snowLine(level, x + 5) - snowLine(level, x - 5), 10);
}

export function rampLift(level, x) {
  const ramp = level.objects.find(object => object.kind === "ramp" && x >= object.x - object.width && x < object.x);
  return ramp ? ramp.height * ((x - ramp.x + ramp.width) / ramp.width) ** 1.7 : 0;
}

export class SkiGame {
  constructor() {
    this.tick = 0;
    this.levelIndex = 0;
    this.reset("title");
  }

  get level() { return LEVELS[this.levelIndex]; }

  reset(phase) {
    this.phase = phase;
    this.player = { x: 0, z: 0, vy: 0, rotation: 0, airtime: 0, airborne: false };
    this.elapsed = 0;
    this.speed = this.level.speed;
    this.gap = RULES.initialGap;
    this.held = false;
    this.queued = false;
    this.boost = 0;
    this.stumble = 0;
    this.flips = 0;
    this.combo = 0;
    this.hits = 0;
    this.bonus = 0;
    this.objectIndex = 0;
    this.events = [];
  }

  select(index) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.levelIndex = index;
    this.reset(this.phase === "title" ? "title" : "playing");
    return true;
  }

  action(action) {
    switch (action) {
      case "start":
        if (this.phase !== "title") return false;
        this.reset("playing");
        return true;
      case "restart":
        this.reset("playing");
        return true;
      case "title":
        this.reset("title");
        return true;
      case "next_level":
        if (this.phase !== "victory" || this.levelIndex === LEVELS.length - 1) return false;
        return this.select(this.levelIndex + 1);
      case "pause":
        if (this.phase !== "playing") return false;
        this.phase = "paused";
        this.held = this.queued = false;
        return true;
      case "resume":
        if (this.phase !== "paused") return false;
        this.phase = "playing";
        return true;
      case "jump":
      case "press":
        if (this.phase !== "playing") return false;
        if (action === "press") this.held = true;
        this.queued = !this.player.airborne;
        return true;
      case "hold":
        if (this.phase !== "playing") return false;
        this.held = true;
        return true;
      case "release":
        this.held = false;
        return true;
      default:
        return false;
    }
  }

  launch(velocity, height, fromRamp = false) {
    Object.assign(this.player, { z: height, vy: velocity, airborne: true, airtime: 0, rotation: 0 });
    this.events.push({ type: fromRamp ? "ramp" : "jump" });
  }

  land() {
    const rotation = this.player.rotation;
    Object.assign(this.player, { z: 0, vy: 0, airborne: false, rotation: 0 });
    if (rotation >= TURN - 0.42) {
      this.flips++;
      this.combo++;
      this.boost = RULES.boostDuration;
      this.bonus += RULES.flipBonus * Math.min(this.combo, 5);
      this.events.push({ type: "flip", combo: this.combo, points: RULES.flipBonus * Math.min(this.combo, 5) });
    } else if (rotation > 0.66) {
      this.hit(true);
    } else {
      this.events.push({ type: "land" });
    }
  }

  hit(rough) {
    this.hits++;
    this.combo = 0;
    this.boost = 0;
    this.stumble = rough ? 0.38 : 0.58;
    this.gap -= rough ? RULES.roughGap : RULES.hitGap;
    this.events.push({ type: rough ? "rough" : "hit" });
  }

  step(dt) {
    if (this.phase !== "playing" || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    const { player, level } = this;
    if (this.queued && !player.airborne) this.launch(RULES.jumpVelocity, rampLift(level, player.x));
    this.queued = false;

    const cruising = level.speed + slopeAt(level, player.x) * 200;
    this.boost = Math.max(0, this.boost - dt);
    this.stumble = Math.max(0, this.stumble - dt);
    this.speed = this.stumble ? cruising * 0.63 : cruising + (this.boost ? RULES.boostSpeed : 0);
    player.x = Math.min(level.finish, player.x + this.speed * dt);

    if (player.airborne) {
      player.airtime += dt;
      player.z += player.vy * dt - 0.5 * RULES.gravity * dt ** 2;
      player.vy -= RULES.gravity * dt;
      const spinningTime = clamp(player.airtime - RULES.flipDelay, 0, dt);
      if (this.held) player.rotation = Math.min(TURN, player.rotation + spinningTime * RULES.flipRate);
      if (player.z <= rampLift(level, player.x) && player.vy < 0) this.land();
    }

    while (this.objectIndex < level.objects.length) {
      const object = level.objects[this.objectIndex];
      const ramp = object.kind === "ramp";
      if (player.x < (ramp ? object.x : object.x - object.width * 0.29)) break;
      this.objectIndex++;
      if (ramp) {
        if (!player.airborne) this.launch(RULES.rampVelocity, object.height, true);
      } else if (player.z < object.height * 0.78) {
        this.hit(false);
      }
    }

    const leadRate = Math.min(this.speed - level.speed, RULES.boostLeadRate);
    this.gap = Math.min(RULES.maxGap, this.gap + (leadRate - level.pressure) * dt);
    if (this.gap <= RULES.caughtGap) this.finish("gameover");
    else if (player.x >= level.finish) this.finish("victory");
  }

  finish(phase) {
    this.phase = phase;
    this.held = this.queued = false;
    this.events.push({ type: phase });
  }

  getState() {
    const phase = { title: "ready", victory: "win", gameover: "loss" }[this.phase] ?? this.phase;
    const { x, z } = this.player;
    return {
      selfId: "player-1",
      players: { "player-1": { connected: true, x, z } },
      phase,
      result: phase === "win" || phase === "loss" ? phase : null,
    };
  }

  getStats() {
    return {
      tick: this.tick,
      score: Math.floor(this.player.x / RULES.unitsPerMeter) + this.bonus,
      level: this.levelIndex + 1,
      distance: Math.floor(this.player.x / RULES.unitsPerMeter),
      speed: Math.round(this.speed / RULES.unitsPerMeter),
      flips: this.flips,
      combo: this.combo,
      hits: this.hits,
      avalancheGap: Math.max(0, Math.round(this.gap / RULES.unitsPerMeter)),
    };
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      const pass = Boolean(test(new SkiGame()));
      checks[name] = { pass, detail: pass ? detail : "Expected behavior did not occur." };
    } catch (error) {
      checks[name] = { pass: false, detail: String(error) };
    }
  }

  check("bridgeState", "A fresh run is ready with a connected skier.", game => {
    const state = game.getState();
    return state.phase === "ready" && state.result === null && state.players[state.selfId].connected;
  });
  check("simulationTick", "Only a live step advances the tick and moves the skier.", game => {
    game.step(1 / 60);
    if (game.getStats().tick !== 0) return false;
    game.action("start");
    game.step(1 / 60);
    game.action("pause");
    game.step(1 / 60);
    const before = game.getStats();
    return before.tick === 1 && game.getStats().tick === 1 && game.player.x > 0 && game.action("resume");
  });
  check("tapJump", "A tap clears the ground and lands without adding a flip.", game => {
    game.action("start");
    game.action("jump");
    game.step(1 / 60);
    if (game.player.z <= 0) return false;
    for (let i = 0; i < 40; i++) game.step(1 / 60);
    return !game.player.airborne && game.flips === 0 && game.hits === 0;
  });
  check("cleanFlip", "Holding through a jump awards points and a speed boost.", game => {
    game.action("start");
    game.action("press");
    for (let i = 0; i < 40; i++) game.step(1 / 60);
    return game.flips === 1 && game.bonus === RULES.flipBonus && game.speed > game.level.speed;
  });
  check("rampLaunch", "Crossing a ramp lip launches the skier.", game => {
    game.action("start");
    const ramp = game.level.objects.find(object => object.kind === "ramp");
    game.player.x = ramp.x - 1;
    game.objectIndex = game.level.objects.indexOf(ramp);
    game.step(1 / 60);
    return game.player.z >= ramp.height && game.events.some(event => event.type === "ramp");
  });
  check("avalancheLoss", "The avalanche ends the run and restart clears the damage.", game => {
    game.action("start");
    game.gap = RULES.caughtGap - 1;
    game.step(1 / 60);
    const lost = game.getState().result === "loss";
    game.action("restart");
    return lost && game.phase === "playing" && game.gap === RULES.initialGap;
  });
  check("finishAndAdvance", "The finish records a win and loads the next authored course.", game => {
    game.action("start");
    game.player.x = game.level.finish - 1;
    game.objectIndex = game.level.objects.length;
    game.step(1 / 60);
    const won = game.getState().result === "win";
    return won && game.action("next_level") && game.getStats().level === 2 && game.player.x === 0;
  });
  return checks;
}
