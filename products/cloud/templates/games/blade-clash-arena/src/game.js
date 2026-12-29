import { FIELD, RULES, STAGES, MODES, RIVALS, PALETTE } from "./config.js";

const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function fighter(x, y, hp, blades, color, phase = 0, role = "player") {
  return {
    x, y, hp, maxHp: hp, blades, color, phase, role, heading: -Math.PI / 2,
    dashHeading: 0, dashLeft: 0, cooldown: 0, immunity: 0, burn: 0,
    charge: 0, windup: 0, direction: 1, dashHits: new Set(),
  };
}

export function orbit(fighter, index) {
  const angle = fighter.phase + index * TAU / fighter.blades;
  const radius = 24 + fighter.blades * 1.25 + (fighter.dashLeft > 0 ? 8 : 0);
  return {
    x: fighter.x + Math.cos(angle) * radius,
    y: fighter.y + Math.sin(angle) * radius,
    angle: angle + 1.08,
  };
}

function bladeTouches(blade, target, radius) {
  const dx = target.x - blade.x;
  const dy = target.y - blade.y;
  const ux = Math.cos(blade.angle);
  const uy = Math.sin(blade.angle);
  const along = clamp(dx * ux + dy * uy, -5, 11);
  return Math.hypot(dx - ux * along, dy - uy * along) < radius;
}

export class Arena {
  constructor(random = Math.random) {
    this.random = random;
    this.events = [];
    this.status = "title";
    this.selectedStage = 0;
    this.mode = "tournament";
    this.resetRound();
  }

  select(stage, mode = this.mode) {
    if (this.status !== "title" || !Number.isInteger(stage) || !STAGES[stage] || !Object.hasOwn(MODES, mode)) return false;
    this.selectedStage = stage;
    this.mode = mode;
    this.resetRound();
    return true;
  }

  resetRound(carry = {}) {
    const stage = STAGES[this.selectedStage];
    this.elapsed = 0;
    this.tick = 0;
    this.radius = 173;
    this.score = carry.score ?? 0;
    this.kills = carry.kills ?? 0;
    this.clashCooldown = 0;
    this.pickupClock = 0;
    this.motion = { x: 0, y: 0, dash: false };
    this.player = fighter(FIELD.x, FIELD.y + 58, MODES[this.mode].health, carry.blades ?? 2, PALETTE.jade);
    this.rivals = stage.roster.map((role, index) => {
      const angle = stage.formation - Math.PI / 2 + index * TAU / stage.roster.length;
      const enemy = fighter(
        FIELD.x + Math.cos(angle) * (115 + index % 2 * 22),
        FIELD.y + Math.sin(angle) * (115 + index % 2 * 22),
        stage.hp, stage.blades + Number(role === "warden"), PALETTE.rival[index % PALETTE.rival.length], angle, role,
      );
      enemy.direction = index % 2 ? -1 : 1;
      enemy.cooldown = 2.5 + index * 0.52;
      return enemy;
    });
    this.pickups = Array.from({ length: stage.pickups }, (_, index) => {
      const angle = index * 2.39996 + stage.formation;
      const radius = 30 + 127 * Math.sqrt((index + 0.5) / stage.pickups);
      return this.pickup(FIELD.x + Math.cos(angle) * radius, FIELD.y + Math.sin(angle) * radius, index % 5 === 0);
    });
    this.events.length = 0;
  }

  transition(action) {
    switch (action) {
      case "start":
        if (this.status !== "title") return false;
        this.resetRound();
        this.status = "playing";
        break;
      case "restart":
        this.resetRound();
        this.status = "playing";
        break;
      case "pause":
        if (this.status !== "playing") return false;
        this.status = "paused";
        this.motion = { x: 0, y: 0, dash: false };
        break;
      case "resume":
        if (this.status !== "paused") return false;
        this.status = "playing";
        break;
      case "next_level":
        if (this.status !== "victory" || this.selectedStage === STAGES.length - 1) return false;
        this.selectedStage += 1;
        this.resetRound({ score: this.score, kills: this.kills, blades: Math.max(2, this.player.blades - 1) });
        this.status = "playing";
        break;
      case "title":
        this.status = "title";
        this.resetRound();
        break;
      default:
        return false;
    }
    return true;
  }

  getStats() {
    return {
      score: this.score, level: this.selectedStage + 1, kills: this.kills, health: this.player.hp,
      maxHealth: this.player.maxHp, blades: this.player.blades, rivals: this.rivals.length,
      ringRadius: Math.round(this.radius), elapsed: Math.floor(this.elapsed), tick: this.tick,
      dashReady: this.player.cooldown <= 0 ? 1 : 0,
    };
  }

  steer(x, y) {
    if (this.status !== "playing" || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const length = Math.max(1, Math.hypot(x, y));
    this.motion.x = x / length;
    this.motion.y = y / length;
    return true;
  }

  setDash(held) {
    if (this.status !== "playing") return false;
    this.motion.dash = held;
    if (held && this.player.cooldown <= 0) {
      const { x, y } = this.motion;
      if (x || y) this.player.heading = Math.atan2(y, x);
      this.dash(this.player);
    }
    return true;
  }

  dash(actor) {
    actor.dashHeading = actor.heading;
    actor.dashLeft = RULES.dashTime;
    actor.cooldown = actor === this.player ? RULES.dashCooldown : RIVALS[actor.role].dash;
    actor.dashHits.clear();
    this.emit("dash", actor, actor === this.player);
  }

  pickup(x, y, blade) {
    return { x, y, blade, phase: this.random() * TAU };
  }

  emit(type, actor, player = false, label = "") {
    this.events.push({ type, x: actor.x, y: actor.y, color: actor.color ?? PALETTE.gold, player, label });
  }

  move(actor, x, y, pace, dt) {
    if (actor.dashLeft > 0) {
      const speed = actor === this.player ? RULES.dashSpeed : RULES.dashSpeed * 0.57;
      x = Math.cos(actor.dashHeading);
      y = Math.sin(actor.dashHeading);
      pace = speed;
    }
    actor.x += x * pace * dt;
    actor.y += y * pace * dt;
    const dx = actor.x - FIELD.x;
    const dy = actor.y - FIELD.y;
    const length = Math.hypot(dx, dy);
    if (length > FIELD.edge) {
      actor.x = FIELD.x + dx / length * FIELD.edge;
      actor.y = FIELD.y + dy / length * FIELD.edge;
    }
  }

  moveRival(actor, index, dt) {
    const behavior = RIVALS[actor.role];
    const dx = this.player.x - actor.x;
    const dy = this.player.y - actor.y;
    const angle = Math.atan2(dy, dx);
    const range = Math.hypot(dx, dy);
    const centerDistance = distance(actor, FIELD);
    if (actor.windup > 0) {
      actor.windup -= dt;
      if (actor.windup <= 0) this.dash(actor);
      return;
    }
    if (actor.dashLeft <= 0) actor.heading = angle;
    if (actor.cooldown <= 0 && range > 52 && range < 105 && centerDistance < this.radius - 9) {
      actor.windup = 0.33;
      this.emit("warn", actor);
      return;
    }
    const radial = clamp((range - behavior.reach) / 24, -0.65, 1);
    const drift = behavior.sway * actor.direction * (0.72 + 0.25 * Math.sin(this.elapsed * 2.5 + index));
    const inward = clamp((centerDistance - this.radius + 24) / 30, 0, 1.9);
    let x = Math.cos(angle) * radial - Math.sin(angle) * drift;
    let y = Math.sin(angle) * radial + Math.cos(angle) * drift;
    x += (FIELD.x - actor.x) / Math.max(1, centerDistance) * inward;
    y += (FIELD.y - actor.y) / Math.max(1, centerDistance) * inward;
    for (const other of this.rivals) {
      const gap = distance(actor, other);
      if (gap > 0 && gap < 43) {
        const push = (43 - gap) / 43;
        x += (actor.x - other.x) / gap * push;
        y += (actor.y - other.y) / gap * push;
      }
    }
    const speed = behavior.pace * STAGES[this.selectedStage].speed * MODES[this.mode].speed;
    const length = Math.max(1, Math.hypot(x, y));
    this.move(actor, x / length, y / length, speed, dt);
  }

  damage(target, amount, type) {
    target.hp = Math.max(0, target.hp - amount);
    if (type !== "burn") target.immunity = target === this.player ? 0.62 : 0.26;
    this.emit(type, target, target === this.player, amount > 1 && target.hp > 0 ? "DASH HIT" : "");
  }

  strike(attacker, defender, blades) {
    if (defender.hp <= 0 || defender.dashLeft > 0 || distance(attacker, defender) > 72) return;
    const dashCanDamage = attacker === this.player || defender.immunity <= 0;
    if (attacker.dashLeft > 0 && dashCanDamage && distance(attacker, defender) < 43 && !attacker.dashHits.has(defender)) {
      attacker.dashHits.add(defender);
      this.damage(defender, attacker === this.player ? 3 : 1, "hit");
    } else if (defender.immunity <= 0 && blades.some((blade) => bladeTouches(blade, defender, 12))) {
      this.damage(defender, 1, "hit");
    }
  }

  resolveCombat(dt) {
    const player = this.player;
    const playerBlades = Array.from({ length: player.blades }, (_, index) => orbit(player, index));
    for (const rival of this.rivals) {
      if (distance(player, rival) > 100) continue;
      const rivalBlades = Array.from({ length: rival.blades }, (_, index) => orbit(rival, index));
      this.strike(player, rival, playerBlades);
      if (rival.hp <= 0) continue;
      this.strike(rival, player, rivalBlades);
      if (this.clashCooldown <= 0) {
        const impact = playerBlades.find((blade) => rivalBlades.some((other) => distance(blade, other) < 10));
        if (impact) {
          this.emit("clash", impact, true);
          this.clashCooldown = 0.17;
        }
      }
    }
    for (const actor of [player, ...this.rivals]) {
      actor.burn = distance(actor, FIELD) > this.radius ? actor.burn + dt : 0;
      if (actor.hp > 0 && actor.burn >= RULES.ringTick) {
        this.damage(actor, 1, "burn");
        actor.burn = 0;
      }
    }
    this.rivals = this.rivals.filter((rival) => {
      if (rival.hp > 0) return true;
      this.kills += 1;
      const points = 250 * MODES[this.mode].multiplier;
      this.score += points;
      this.emit("defeat", rival, true, "+" + points);
      this.pickups.push(this.pickup(rival.x, rival.y, true));
      return false;
    });
  }

  collect() {
    const player = this.player;
    this.pickups = this.pickups.filter((item) => {
      if (distance(player, item) > RULES.pickupRange) return true;
      const gainsBlade = (item.blade || ++player.charge >= 2) && player.blades < RULES.maxBlades;
      if (gainsBlade) {
        player.blades += 1;
        player.charge = 0;
      }
      const points = (item.blade ? 40 : 20) * MODES[this.mode].multiplier;
      this.score += points;
      this.emit("collect", item, true, gainsBlade ? "+1 BLADE" : "+" + points);
      return false;
    });
  }

  update(dt) {
    if (this.status !== "playing") return;
    this.elapsed += dt;
    this.tick += 1;
    const stage = STAGES[this.selectedStage];
    const roundTime = stage.time * (this.mode === "blitz" ? 0.77 : 1);
    const shrink = clamp((this.elapsed - RULES.ringGrace) / (roundTime - RULES.ringGrace), 0, 1);
    this.radius = 173 + (stage.radius - 173) * shrink;
    this.clashCooldown -= dt;
    for (const actor of [this.player, ...this.rivals]) {
      actor.cooldown -= dt;
      actor.dashLeft = Math.max(0, actor.dashLeft - dt);
      actor.immunity = Math.max(0, actor.immunity - dt);
      actor.phase += dt * (actor === this.player ? 3.5 : -2.8 * actor.direction);
    }
    const { x, y, dash } = this.motion;
    if ((x || y) && this.player.dashLeft <= 0) this.player.heading = Math.atan2(y, x);
    if (dash && this.player.cooldown <= 0) this.dash(this.player);
    this.move(this.player, x, y, RULES.playerSpeed, dt);
    this.rivals.forEach((rival, index) => this.moveRival(rival, index, dt));
    this.collect();
    this.resolveCombat(dt);
    // Replace inaccessible supplies gradually as the ring contracts.
    this.pickupClock += dt;
    if (this.pickupClock > 2.8) {
      this.pickupClock = 0;
      this.pickups = this.pickups.filter((item) => distance(item, FIELD) < this.radius + 12);
      if (this.pickups.length < 6) {
        const angle = this.random() * TAU;
        const reach = (0.25 + this.random() * 0.58) * this.radius;
        this.pickups.push(this.pickup(FIELD.x + Math.cos(angle) * reach, FIELD.y + Math.sin(angle) * reach, false));
      }
    }
    if (this.player.hp <= 0) {
      this.status = "gameover";
      this.emit("loss", this.player, true);
    } else if (!this.rivals.length) {
      this.score += 500 * MODES[this.mode].multiplier;
      this.status = "victory";
      this.emit("win", this.player, true);
    }
  }
}

export function runArenaTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      const game = new Arena(() => 0.42);
      results[name] = { pass: Boolean(test(game)), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  check("stageConfiguration", "Ten rounds have distinct names and increasing pressure.", () =>
    STAGES.length === 10 && new Set(STAGES.map((stage) => stage.name)).size === 10 &&
    STAGES.every((stage, index) => !index || stage.radius < STAGES[index - 1].radius));
  check("flowAndPause", "Stage selection, start, pause, resume and restart preserve the expected flow.", (game) => {
    const selected = game.select(2, "blitz");
    game.transition("start");
    game.transition("pause");
    game.update(0.1);
    const frozen = game.elapsed === 0 && game.status === "paused";
    game.transition("resume");
    game.update(0.1);
    const running = game.elapsed > 0 && game.status === "playing";
    game.transition("restart");
    return selected && frozen && running && game.getStats().level === 3 && game.elapsed === 0 && game.score === 0;
  });
  check("steering", "Movement normalizes diagonals and stays inside the stone boundary.", (game) => {
    game.transition("start");
    game.steer(10, 10);
    game.move(game.player, game.motion.x, game.motion.y, RULES.playerSpeed, 10);
    return Math.abs(Math.hypot(game.motion.x, game.motion.y) - 1) < 0.001 && Math.abs(distance(game.player, FIELD) - FIELD.edge) < 0.001;
  });
  check("pickupGrowth", "Swords and pairs of orbs grow the ring up to its blade cap.", (game) => {
    const { x, y } = game.player;
    game.pickups = [game.pickup(x, y, true), game.pickup(x, y, false), game.pickup(x, y, false)];
    game.collect();
    const grew = game.player.blades === 4 && game.score === 80;
    game.player.blades = RULES.maxBlades;
    game.pickups = [game.pickup(x, y, true)];
    game.collect();
    return grew && game.player.blades === RULES.maxBlades && game.pickups.length === 0;
  });
  check("dashHitAndCooldown", "Dash damage registers once and cooldown blocks an immediate second lunge.", (game) => {
    game.transition("start");
    const enemy = game.rivals[0];
    enemy.x = game.player.x + 12;
    enemy.y = game.player.y;
    enemy.hp = 5;
    game.setDash(true);
    game.setDash(true);
    game.strike(game.player, enemy, []);
    game.strike(game.player, enemy, []);
    return enemy.hp === 2 && game.player.dashHits.size === 1 && game.player.cooldown > 0;
  });
  check("ringAndDefeat", "The field closes and exposure outside the ring can end a round.", (game) => {
    game.transition("start");
    game.elapsed = 29;
    game.player.x = FIELD.x + FIELD.edge;
    game.player.y = FIELD.y;
    game.player.hp = 1;
    game.player.burn = RULES.ringTick;
    game.update(1 / 120);
    return game.radius < 173 && game.status === "gameover";
  });
  check("victoryAndAdvance", "Victory banks score and unlocks the next round. The finale stops at round ten.", (game) => {
    game.transition("start");
    game.rivals.forEach((enemy) => { enemy.hp = 0; });
    game.update(1 / 120);
    const cleared = game.status === "victory" && game.score >= 1000;
    const score = game.score;
    const advanced = game.transition("next_level") && game.score === score && game.getStats().level === 2;
    game.transition("title");
    game.select(9);
    game.transition("start");
    game.rivals.forEach((enemy) => { enemy.hp = 0; });
    game.update(1 / 120);
    return cleared && advanced && game.status === "victory" && !game.transition("next_level");
  });
  return results;
}
