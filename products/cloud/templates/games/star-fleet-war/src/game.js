import { ENEMIES, FIELD, PALETTE, PILOT, STAGES } from "./config.js";

const { width, height, top, margin } = FIELD;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const near = (a, b, radius) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2 <= radius ** 2;
const newPilot = () => ({
  x: width / 2, z: height - 110, hull: PILOT.hull, power: 1,
  invulnerable: 0, recovery: 0, bank: 0,
});

export function createGame() {
  const game = {
    phase: "title", stageIndex: 0, player: newPilot(), aim: null, tick: 0, events: [],
    select(index) {
      if (this.phase !== "title" || !Number.isInteger(index) || !STAGES[index]) return false;
      this.stageIndex = index;
      return true;
    },
    start(index = this.stageIndex, carriedScore = 0) {
      if (!Number.isInteger(index) || !STAGES[index]) return false;
      Object.assign(this, {
        phase: "playing", stageIndex: index, player: newPilot(), aim: null,
        score: carriedScore, kills: 0, combo: 0, peakCombo: 0, comboLeft: 0, elapsed: 0,
        wave: 0, waveAt: 1.45, pending: [], enemies: [], lasers: [], plasma: [], drops: [], boss: null,
        events: [], banner: STAGES[index].name, bannerLeft: 1.45, stageBase: carriedScore,
      });
      return true;
    },
    move(x, z) {
      if (this.phase !== "playing" || !Number.isFinite(x) || !Number.isFinite(z)) return false;
      this.aim = { x: clamp(x, margin, width - margin), z: clamp(z, top, height - 29) };
      return true;
    },
    pause() {
      if (this.phase !== "playing") return false;
      this.phase = "paused";
      this.aim = null;
      return true;
    },
    resume() {
      if (this.phase !== "paused") return false;
      this.phase = "playing";
      return true;
    },
    next() {
      if (this.phase !== "victory" || this.stageIndex >= STAGES.length - 1) return false;
      return this.start(this.stageIndex + 1, this.score);
    },
    title() {
      this.phase = "title";
      this.player = newPilot();
      this.aim = null;
      this.events.length = 0;
      this.score = this.kills = this.combo = this.peakCombo = this.wave = this.elapsed = 0;
      return true;
    },
    step(dt) {
      if (this.phase !== "playing" || dt <= 0 || !Number.isFinite(dt)) return;
      const stage = STAGES[this.stageIndex];
      this.tick++;
      this.elapsed += dt;
      this.bannerLeft -= dt;
      this.comboLeft -= dt;
      if (this.comboLeft <= 0) this.combo = 0;
      updatePilot(this, dt);
      updateFlights(this, stage);
      for (const enemy of this.enemies) updateEnemy(this, enemy, stage, dt);
      if (this.boss) updateBoss(this, stage, dt);
      updateDrops(this, dt);
      updateLasers(this, dt);
      if (this.phase === "playing") updateThreats(this, dt);
      this.enemies = this.enemies.filter(enemy => enemy.hp > 0 && enemy.z < height + 45);
    },
  };
  return game;
}

function emit(game, type, x, z, color, label) {
  game.events.push({ type, x, z, color, label });
}

function updatePilot(game, dt) {
  const pilot = game.player;
  pilot.invulnerable = Math.max(0, pilot.invulnerable - dt);
  let horizontal = 0;
  if (game.aim) {
    const dx = game.aim.x - pilot.x;
    const dz = game.aim.z - pilot.z;
    const ratio = Math.min(1, PILOT.speed * dt / (Math.hypot(dx, dz) || 1));
    pilot.x += dx * ratio;
    pilot.z += dz * ratio;
    horizontal = dx * ratio / dt;
  }
  pilot.bank += (clamp(horizontal / PILOT.speed, -1, 1) - pilot.bank) * Math.min(1, dt * 11);
  pilot.recovery -= dt;
  if (pilot.recovery > 0) return;
  pilot.recovery = PILOT.fireDelay[pilot.power - 1];
  const spread = [0, 0, 0.13, 0.21][pilot.power - 1];
  const barrels = pilot.power === 1 ? [[0, 0]] : [[-10,-spread], [10,spread]];
  if (pilot.power >= 3) barrels.push([0, 0]);
  if (pilot.power === 4) barrels.push([-20,-0.09], [20,0.09]);
  for (const [offset, angle] of barrels) {
    game.lasers.push({
      x: pilot.x + offset, z: pilot.z - 16, vx: Math.sin(angle) * PILOT.laserSpeed,
      vz: -Math.cos(angle) * PILOT.laserSpeed,
    });
  }
  emit(game, "laser", pilot.x, pilot.z - 18, PALETTE.ice);
}

function updateFlights(game, stage) {
  if (game.elapsed >= game.waveAt && !game.boss) {
    const formation = stage.flights[game.wave];
    if (formation) {
      const dropIndex = Math.floor((formation.lanes.length - 1) / 2);
      formation.lanes.forEach((lane, index) => {
        game.pending.push({
          at: game.elapsed + index * 0.19, lane, index, ship: formation.ship, route: formation.route,
          drop: index === dropIndex ? formation.drop : null,
        });
      });
      game.wave++;
      game.waveAt += 5.55 / stage.tempo;
    } else if (game.enemies.length === 0 || game.elapsed > game.waveAt + 3.8) {
      game.enemies = [];
      game.boss = { x: width / 2, z: -70, hp: stage.hull, radius: 49, time: 0, cooldown: 1.35, salvo: 0, flash: 0 };
      game.banner = stage.boss + " inbound";
      game.bannerLeft = 2.4;
      emit(game, "warning");
    }
  }
  while (game.pending.length && game.pending[0].at <= game.elapsed) {
    const entry = game.pending.shift();
    const spec = ENEMIES[entry.ship];
    game.enemies.push({
      ...entry, ...spec, hp: spec.hull, x: entry.lane * width, z: -30, time: 0,
      flash: 0, cooldown: 1.8 + (entry.index % 3) * .33,
    });
  }
}

function fire(game, x, z, angle, speed, color, radius = 4) {
  game.plasma.push({ x, z, vx: Math.sin(angle) * speed, vz: Math.cos(angle) * speed, color, radius });
}

function updateEnemy(game, enemy, stage, dt) {
  enemy.time += dt;
  enemy.flash -= dt;
  enemy.z += enemy.speed * dt * (0.93 + stage.tempo * 0.12);
  const wave = Math.sin(enemy.time * 2.45 + enemy.index * 1.38);
  const sweep = Math.sin(enemy.time * 1.25) * (enemy.index % 2 ? -1 : 1);
  const offset = enemy.route === "weave" ? wave * 32 : enemy.route === "sweep" ? sweep * 53 : wave * 6;
  enemy.x = clamp(enemy.lane * width + offset, margin, width - margin);
  if (enemy.z < top - 5 || enemy.z > game.player.z - 58) return;
  enemy.cooldown -= dt;
  if (enemy.cooldown > 0) return;
  const aim = Math.atan2(game.player.x - enemy.x, game.player.z - enemy.z);
  const angles = enemy.ship === "cruiser" || enemy.ship === "gunship" ? [-.27, 0, .27] : [0];
  for (const offset of angles) fire(game, enemy.x, enemy.z + 13, aim + offset, 139 + stage.tempo * 21, PALETTE.plasma);
  enemy.cooldown = (enemy.ship === "cruiser" ? 1.55 : 2.2) / stage.tempo;
}

function updateBoss(game, stage, dt) {
  const boss = game.boss;
  boss.time += dt;
  boss.flash -= dt;
  const advance = Math.min(1, boss.time / 2.35);
  boss.z = -70 + 230 * (1 - (1 - advance) ** 2) + Math.sin(boss.time * .92) * 9 * advance;
  boss.x = width / 2 + Math.sin(boss.time * .76) * 100 * advance;
  if (advance < 1) return;
  boss.cooldown -= dt;
  if (boss.cooldown > 0) return;

  const enraged = boss.hp < stage.hull * .46;
  const pattern = stage.pattern === "all" ? ["fan", "spiral", "cross", "rain"][Math.floor(boss.salvo / 2) % 4] : stage.pattern;
  const speed = 126 + stage.tempo * 30 + (enraged ? 24 : 0);
  const z = boss.z + 31;
  const aim = Math.atan2(game.player.x - boss.x, game.player.z - z);
  if (pattern === "rain") {
    const gap = 1 + boss.salvo % 5;
    for (let column = 0; column < 7; column++) {
      if (column !== gap) fire(game, 29 + column * 57, z, 0, speed, PALETTE.plasma, 5);
    }
  } else if (pattern === "cross") {
    for (const side of [-1, 1]) {
      for (const angle of [-.21, 0, .21]) fire(game, boss.x + side * 38, z, aim - side * .37 + angle, speed, PALETTE.violet, 5);
    }
  } else if (pattern === "spiral") {
    for (let index = 0; index < 8; index++) fire(game, boss.x, boss.z, index * Math.PI / 4 + boss.salvo * .31, speed, PALETTE.violet, 5);
  } else {
    for (let index = -3; index <= 3; index++) fire(game, boss.x, z, aim + index * .19, speed, PALETTE.plasma, 5);
  }
  boss.salvo++;
  boss.cooldown = (enraged ? .58 : .92) / stage.tempo;
  emit(game, "salvo", boss.x, z, PALETTE.plasma);
}

function updateDrops(game, dt) {
  for (const drop of game.drops) {
    drop.time += dt;
    drop.z += 77 * dt;
    if (drop.z > height + 20) { drop.used = true; continue; }
    const pilot = game.player;
    if (near(drop, pilot, 75)) {
      drop.x += (pilot.x - drop.x) * dt * 6;
      drop.z += (pilot.z - drop.z) * dt * 6;
    }
    if (!near(drop, pilot, 22)) continue;
    const repair = drop.kind === "repair";
    const maxed = repair ? pilot.hull >= PILOT.hull : pilot.power >= PILOT.maxPower;
    if (repair) pilot.hull = Math.min(PILOT.hull, pilot.hull + 1);
    else pilot.power = Math.min(PILOT.maxPower, pilot.power + 1);
    game.score += maxed ? 400 : 150;
    drop.used = true;
    const label = maxed ? "+400" : repair ? "HULL RESTORED" : "WEAPON UPGRADE";
    emit(game, "pickup", drop.x, drop.z, PALETTE[drop.kind], label);
  }
  game.drops = game.drops.filter(drop => !drop.used);
}

function updateLasers(game, dt) {
  for (const laser of game.lasers) {
    const old = { x: laser.x, z: laser.z };
    laser.x += laser.vx * dt;
    laser.z += laser.vz * dt;
    const midpoint = { x: (old.x + laser.x) / 2, z: (old.z + laser.z) / 2 };
    const boss = game.boss;
    const target = boss && near(boss, midpoint, boss.radius)
      ? boss : game.enemies.find(enemy => enemy.hp > 0 && near(enemy, midpoint, enemy.radius));
    if (!target) continue;
    laser.used = true;
    target.hp--;
    target.flash = .072;
    if (target.hp > 0) {
      emit(game, "spark", laser.x, laser.z, PALETTE.ice);
      continue;
    }
    if (target === boss) {
      const bonus = 2500 + 250 * game.player.hull;
      game.score += bonus;
      game.phase = "victory";
      game.boss = null;
      game.plasma.length = 0;
      emit(game, "victory", boss.x, boss.z, PALETTE.gold, "+" + bonus);
      break;
    }
    game.combo++;
    game.comboLeft = PILOT.comboTime;
    game.peakCombo = Math.max(game.peakCombo, game.combo);
    game.kills++;
    const points = target.points * Math.min(4, 1 + Math.floor((game.combo - 1) / 3));
    game.score += points;
    const label = game.combo >= 3 ? "+" + points + "  /  " + game.combo + " HIT" : "+" + points;
    emit(game, "explosion", target.x, target.z, target.color, label);
    if (target.drop || game.kills % 8 === 0) {
      game.drops.push({ x: target.x, z: target.z, kind: target.drop || "core", time: 0 });
    }
  }
  game.lasers = game.lasers.filter(laser => !laser.used && laser.z > -32 && laser.x > -30 && laser.x < width + 30);
}

function updateThreats(game, dt) {
  const pilot = game.player;
  for (const shot of game.plasma) {
    shot.x += shot.vx * dt;
    shot.z += shot.vz * dt;
    if (pilot.invulnerable <= 0 && near(shot, pilot, shot.radius + PILOT.radius)) {
      shot.used = true;
      damage(game);
    }
  }
  if (pilot.invulnerable <= 0) {
    const ram = game.enemies.find(enemy => enemy.hp > 0 && near(enemy, pilot, enemy.radius + PILOT.radius));
    if (ram) {
      ram.hp = 0;
      emit(game, "explosion", ram.x, ram.z, ram.color);
      if (ram.drop) game.drops.push({ x: ram.x, z: ram.z, kind: ram.drop, time: 0 });
      damage(game);
    } else if (game.boss && near(game.boss, pilot, game.boss.radius + PILOT.radius)) {
      damage(game);
    }
  }
  game.plasma = game.plasma.filter(shot => !shot.used && shot.x > -24 && shot.x < width + 24 && shot.z > -42 && shot.z < height + 24);
}

function damage(game) {
  const pilot = game.player;
  pilot.hull--;
  pilot.power = Math.max(1, pilot.power - 1);
  pilot.invulnerable = PILOT.invulnerability;
  game.combo = 0;
  emit(game, "damage", pilot.x, pilot.z, PALETTE.plasma, "HULL HIT");
  if (pilot.hull <= 0) {
    game.phase = "gameover";
    emit(game, "loss", pilot.x, pilot.z, PALETTE.plasma);
  }
}
