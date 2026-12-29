import { BEACON, clamp, CREATURES, ENDLESS, FIELD, KEEPER, LEVELS } from './config.js';

export function createGame() {
  return { ...newRun(0), phase: 'title' };
}

function newRun(selection) {
  return {
    selection, endless: selection === ENDLESS, phase: 'playing', player: makeKeeper(),
    beacon: BEACON.health, tick: 0, time: 0, score: 0, kills: 0, combo: 0, comboTime: 0,
    flare: 0, wave: 0, spawnIndex: 0, spawnIn: 1.35, bannerTime: 1.8,
    seed: 48271 + selection * 29, enemies: [], bullets: [], bolts: [], drops: [], events: [],
  };
}

function makeKeeper() {
  return { x: KEEPER.x, y: KEEPER.y, angle: Math.PI, health: KEEPER.health,
    cooldown: 0, dash: 0, dashCooldown: 0, dashX: 0, dashY: 0, guard: 0 };
}

export function start(game, selection = game.selection) {
  if (!Number.isInteger(selection) || selection < 0 || selection > ENDLESS) return false;
  Object.assign(game, newRun(selection));
  return true;
}

export function nextLevel(game) {
  return game.phase === 'victory' && !game.endless && game.selection < LEVELS.length - 1
    && start(game, game.selection + 1);
}

export function stageFor(game) {
  if (!game.endless) return LEVELS[game.selection];
  return LEVELS[Math.min(LEVELS.length - 1, Math.floor(game.wave / 2))];
}

function waveFor(game) {
  const { waves } = stageFor(game);
  if (!game.endless) return waves[game.wave];
  return waves[game.wave % waves.length];
}

function random(game) {
  game.seed = (Math.imul(1664525, game.seed) + 1013904223) >>> 0;
  return game.seed / 4294967296;
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function onIsland(x, y) {
  return ((x - FIELD.x) / FIELD.rx) ** 2 + ((y - FIELD.y) / FIELD.ry) ** 2 <= 1;
}

function moveKeeper(player, dx, dy) {
  player.x += dx;
  player.y += dy;
  const x = player.x - FIELD.x;
  const y = player.y - FIELD.y;
  const edge = Math.max(1, Math.hypot(x / FIELD.rx, y / FIELD.ry));
  player.x = FIELD.x + x / edge;
  player.y = FIELD.y + y / edge;
  const gap = distance(player, BEACON);
  const clearance = BEACON.radius + KEEPER.radius;
  if (gap < clearance) {
    const angle = gap > 0 ? Math.atan2(player.y - BEACON.y, player.x - BEACON.x) : Math.PI / 2;
    player.x = BEACON.x + Math.cos(angle) * clearance;
    player.y = BEACON.y + Math.sin(angle) * clearance;
  }
}

export function dodge(game, dx = 0, dy = 0) {
  const p = game.player;
  if (game.phase !== 'playing' || p.dashCooldown > 0) return false;
  const angle = dx || dy ? Math.atan2(dy, dx) : p.angle;
  p.dashX = Math.cos(angle);
  p.dashY = Math.sin(angle);
  p.dash = KEEPER.dashTime;
  p.dashCooldown = KEEPER.dashDelay;
  p.guard = KEEPER.dashTime + 0.12;
  emit(game, 'dash', p);
  return true;
}

export function ignite(game) {
  if (game.phase !== 'playing' || game.flare < 100) return false;
  game.flare = 0;
  game.bolts.length = 0;
  for (const enemy of [...game.enemies]) wound(game, enemy, 4, false);
  emit(game, 'flare', BEACON);
  return true;
}

function emit(game, type, point, extra = {}) {
  game.events.push({ type, x: point.x, y: point.y, ...extra });
}

function spawn(game, wave) {
  const kind = wave.roster[game.spawnIndex];
  const stats = CREATURES[kind];
  const lane = game.spawnIndex % 4;
  const side = wave.pattern === 'surround' ? ['west', 'south', 'east', 'north'][lane]
    : wave.pattern === 'cross' ? ['west', 'east'][lane % 2] : wave.pattern;
  const along = random(game);
  const x = side === 'west' ? 30 : side === 'east' ? FIELD.width - 26 : 445 + along * 725;
  const y = side === 'north' ? 22 : side === 'south' ? FIELD.height - 23 : 225 + along * 415;
  const pressure = game.endless ? Math.min(2.2, 1 + game.wave * 0.032) : 1;
  const health = Math.ceil(stats.health * pressure);
  const enemy = { kind, x, y, health, maxHealth: health, radius: stats.radius, pressure,
    angle: 0, clock: random(game) * 6, attack: 0.6, flash: 0 };
  game.enemies.push(enemy);
  emit(game, 'spawn', enemy, { kind });
}

function aimAtNearest(game) {
  const p = game.player;
  let nearest = Infinity;
  for (const enemy of game.enemies) {
    const gap = distance(enemy, p);
    if (gap >= nearest) continue;
    nearest = gap;
    p.angle = Math.atan2(enemy.y - p.y, enemy.x - p.x);
  }
}

function updateKeeper(game, dt, input) {
  const p = game.player;
  p.guard = Math.max(0, p.guard - dt);
  p.dashCooldown = Math.max(0, p.dashCooldown - dt);
  p.cooldown = Math.max(0, p.cooldown - dt);
  const { aim, fire, target } = input;
  let dx = clamp(input.dx || 0, -1, 1);
  let dy = clamp(input.dy || 0, -1, 1);
  if (target && !dx && !dy) {
    dx = (target.x - p.x) / 22;
    dy = (target.y - p.y) / 22;
  }
  const magnitude = Math.max(1, Math.hypot(dx, dy));
  if (p.dash > 0) {
    p.dash = Math.max(0, p.dash - dt);
    moveKeeper(p, p.dashX * dt * 665, p.dashY * dt * 665);
    emit(game, 'trail', p);
  } else moveKeeper(p, dx / magnitude * KEEPER.speed * dt, dy / magnitude * KEEPER.speed * dt);
  if (aim && distance(aim, p) > 1) p.angle = Math.atan2(aim.y - p.y, aim.x - p.x);
  else if (fire && game.enemies.length) aimAtNearest(game);
  else if (Math.hypot(dx, dy) > 0.1) p.angle = Math.atan2(dy, dx);
  if (!fire || p.cooldown > 0) return;
  const vx = Math.cos(p.angle);
  const vy = Math.sin(p.angle);
  game.bullets.push({ x: p.x + vx * 19, y: p.y + vy * 19, vx: vx * KEEPER.shotSpeed, vy: vy * KEEPER.shotSpeed });
  p.cooldown = KEEPER.fireDelay;
  emit(game, 'shot', p, { angle: p.angle });
}

function wound(game, enemy, amount, charge = true) {
  enemy.health -= amount;
  enemy.flash = 0.13;
  emit(game, 'hit', enemy, { kind: enemy.kind });
  if (enemy.health > 0) return;
  game.enemies.splice(game.enemies.indexOf(enemy), 1);
  game.kills++;
  game.combo++;
  game.comboTime = 3.6;
  if (charge) game.flare = Math.min(100, game.flare + (enemy.kind === 'leviathan' ? 45 : 19));
  const points = Math.round(CREATURES[enemy.kind].worth * (1 + Math.min(10, game.combo - 1) * 0.1));
  game.score += points;
  emit(game, 'kill', enemy, { kind: enemy.kind, points, combo: game.combo });
  if (game.kills % 6 === 0 || enemy.kind === 'leviathan') {
    const angle = Math.atan2(enemy.y - FIELD.y, enemy.x - FIELD.x);
    game.drops.push({ x: FIELD.x + Math.cos(angle) * 145, y: FIELD.y + Math.sin(angle) * 85, life: 10 });
  }
}

function updateShots(game, dt) {
  for (let i = game.bullets.length - 1; i >= 0; i--) {
    const shot = game.bullets[i];
    shot.x += shot.vx * dt;
    shot.y += shot.vy * dt;
    const enemy = game.enemies.find(candidate => distance(shot, candidate) < candidate.radius + 3);
    if (enemy) wound(game, enemy, 1);
    if (enemy || shot.x < -30 || shot.x > FIELD.width + 30 || shot.y < -30 || shot.y > FIELD.height + 30) {
      game.bullets.splice(i, 1);
    }
  }
}

function damage(game, target, amount) {
  if (target === BEACON) game.beacon = Math.max(0, game.beacon - amount);
  else {
    if (target.guard > 0) return;
    target.health = Math.max(0, target.health - amount);
    target.guard = 0.48;
  }
  emit(game, 'hurt', target);
}

function updateEnemies(game, dt) {
  const p = game.player;
  for (const enemy of game.enemies) {
    const stats = CREATURES[enemy.kind];
    enemy.clock += dt;
    enemy.attack -= dt;
    enemy.flash = Math.max(0, enemy.flash - dt);
    const huntsKeeper = enemy.kind === 'razor' || enemy.kind === 'spitter';
    const target = huntsKeeper && distance(enemy, p) < 275 ? p : BEACON;
    const gap = distance(enemy, target);
    const radius = target === BEACON ? BEACON.radius : KEEPER.radius;
    const reach = stats.range || enemy.radius + radius + 4;
    enemy.angle = Math.atan2(target.y - enemy.y, target.x - enemy.x);
    if (gap > reach) {
      const travel = Math.min(gap - reach, dt * stats.speed * Math.sqrt(enemy.pressure));
      const steer = Math.sin(enemy.clock * 7) * (enemy.kind === 'razor' ? 0.32 : 0.12);
      enemy.x += Math.cos(enemy.angle + steer) * travel;
      enemy.y += Math.sin(enemy.angle + steer) * travel;
    } else if (enemy.attack <= 0) {
      if (stats.range) {
        const speed = enemy.kind === 'leviathan' ? 244 : 202;
        const angles = enemy.kind === 'leviathan' ? [-0.21, 0, 0.21] : [0];
        for (const spread of angles) {
          game.bolts.push({ x: enemy.x, y: enemy.y, vx: Math.cos(enemy.angle + spread) * speed,
            vy: Math.sin(enemy.angle + spread) * speed, life: 4, power: stats.power });
        }
        emit(game, 'spit', enemy, { kind: enemy.kind });
      } else {
        damage(game, target, stats.power);
      }
      enemy.attack = stats.range ? 1.95 : 1.32;
    }
  }
  game.bolts = game.bolts.filter(bolt => {
    bolt.x += bolt.vx * dt;
    bolt.y += bolt.vy * dt;
    bolt.life -= dt;
    if (distance(bolt, p) < KEEPER.radius + 7 && p.guard <= 0) {
      damage(game, p, bolt.power);
      return false;
    }
    if (distance(bolt, BEACON) < BEACON.radius + 5) {
      damage(game, BEACON, bolt.power);
      return false;
    }
    return bolt.life > 0;
  });
}

function updateDrops(game, dt) {
  game.drops = game.drops.filter(drop => {
    drop.life -= dt;
    if (distance(drop, game.player) < KEEPER.radius + 16) {
      game.player.health = Math.min(100, game.player.health + 20);
      game.beacon = Math.min(100, game.beacon + 12);
      emit(game, 'repair', drop);
      return false;
    }
    return drop.life > 0;
  });
}

export function advance(game, dt, input = {}) {
  if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
  dt = Math.min(dt, 1 / 30);
  game.tick++;
  game.time += dt;
  game.comboTime -= dt;
  if (game.comboTime <= 0) game.combo = 0;
  game.bannerTime = Math.max(0, game.bannerTime - dt);
  const wave = waveFor(game);
  game.spawnIn -= dt;
  if (game.spawnIndex < wave.roster.length && game.spawnIn <= 0) {
    spawn(game, wave);
    game.spawnIndex++;
    game.spawnIn = wave.interval;
  }

  updateKeeper(game, dt, input);
  updateShots(game, dt);
  updateEnemies(game, dt);
  updateDrops(game, dt);
  if (game.beacon <= 0 || game.player.health <= 0) {
    game.phase = 'gameover';
    emit(game, 'loss', BEACON);
    return;
  }
  if (game.spawnIndex < wave.roster.length || game.enemies.length || game.bolts.length) return;
  game.score += 200 + game.wave * 75;
  game.player.health = Math.min(100, game.player.health + 12);
  game.beacon = Math.min(100, game.beacon + 8);
  if (!game.endless && game.wave + 1 === stageFor(game).waves.length) {
    game.phase = 'victory';
    emit(game, 'win', BEACON);
    return;
  }
  game.wave++;
  game.spawnIndex = 0;
  game.spawnIn = 2.1;
  game.bannerTime = 2.1;
  emit(game, 'wave', BEACON);
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try { checks[name] = { pass: Boolean(test()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }
  check('Start and reset', 'A fresh watch resets health, position, score and tick.', () => {
    const game = createGame();
    const ready = game.phase === 'title';
    start(game, 2);
    advance(game, 0.02, { dx: 1 });
    return ready && game.player.x > KEEPER.x && start(game, 2) && game.tick === 0 && game.beacon === 100;
  });
  check('Pause and clock', 'A paused watch leaves time, position and tick frozen.', () => {
    const game = newRun(0);
    advance(game, 5);
    game.phase = 'paused';
    advance(game, 0.03, { dx: 1 });
    return game.tick === 1 && game.time <= 1 / 30 && game.player.x === KEEPER.x;
  });
  check('Keeper boundary', 'Movement and dodges stay on the island.', () => {
    const game = newRun(0);
    const dodged = dodge(game, 1, 0);
    for (let i = 0; i < 120; i++) advance(game, 1 / 60, { dx: 1 });
    return dodged && onIsland(game.player.x - 0.001, game.player.y) && game.player.x > FIELD.x + 150;
  });
  check('Shots and scoring', 'Aimed shots defeat a creature and charge the flare.', () => {
    const game = newRun(0);
    const enemy = { kind: 'razor', x: 714, y: 472, radius: 14, health: 1, pressure: 1, clock: 0, attack: 0, flash: 0 };
    game.enemies.push(enemy);
    for (let i = 0; i < 20; i++) advance(game, 1 / 60, { aim: enemy, fire: true });
    return game.kills === 1 && game.score === 150 && game.flare === 19;
  });
  check('Flare and loss', 'The flare clears enemy fire and an extinguished beacon ends the run.', () => {
    const game = newRun(0);
    game.flare = 100;
    game.bolts.push({});
    const fired = ignite(game);
    game.beacon = 0;
    advance(game, 1 / 60);
    return fired && game.flare === 0 && game.bolts.length === 0 && game.phase === 'gameover';
  });
  check('Campaign and endless', 'Clearing a final wave wins the watch, and endless advances its wave.', () => {
    const game = newRun(0);
    game.wave = 1;
    game.spawnIndex = waveFor(game).roster.length;
    advance(game, 1 / 60);
    const unlocked = game.phase === 'victory' && nextLevel(game) && game.selection === 1;
    start(game, ENDLESS);
    game.spawnIndex = waveFor(game).roster.length;
    advance(game, 1 / 60);
    return unlocked && game.phase === 'playing' && game.wave === 1;
  });
  return checks;
}
