import { FIELD, LEVELS, RULES, SLIMES, UPGRADES } from './config.js';

const { width, turretX, turretY, gateY, integrity } = FIELD;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function createGame() {
  return {
    phase: 'title', level: 0, tick: 0, score: 0, coins: 0, integrity, charge: 0, kills: 0,
    upgrades: { rapid: 0, power: 0, chain: 0 }, cursor: { x: turretX, y: 290 },
    firing: false, time: 0, cooldown: 0, combo: 0, chainTime: 0, spawnIndex: 0,
    enemies: [], shots: [], drops: [], events: [], schedule: [], settling: 0, checkpoint: null
  };
}

function scheduleFor(level) {
  let time = .55;
  return level.groups.flatMap(([type, count, spacing, lanes], group) => {
    const entries = Array.from({ length: count }, (_, index) => ({
      type, lane: lanes[index % lanes.length], time: time + index * spacing, seed: (index + 1) * 1.7 + group
    }));
    time += (count - 1) * spacing + 1.7;
    return entries;
  });
}

function startStage(game, index, checkpoint) {
  const stage = LEVELS[index];
  const entry = checkpoint ?? {
    score: 0, coins: 0, kills: 0,
    upgrades: Object.fromEntries(Object.keys(UPGRADES).map((id, slot) => [id, stage.kit[slot]]))
  };
  Object.assign(game, createGame(), entry, {
    phase: 'playing', level: index, tick: game.tick, upgrades: { ...entry.upgrades },
    schedule: scheduleFor(stage), checkpoint: entry
  });
}

export function upgradeCost(game, id) {
  const upgrade = UPGRADES[id];
  return upgrade.cost + upgrade.step * game.upgrades[id];
}

function aim(game, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  game.cursor = { x: clamp(x, 0, width), y: clamp(y, 0, turretY - 36) };
  return true;
}

function fire(game) {
  if (game.cooldown > 0) return;
  const angle = Math.atan2(game.cursor.y - turretY, game.cursor.x - turretX);
  const vx = Math.cos(angle), vy = Math.sin(angle);
  const x = turretX + vx * 34, y = turretY + vy * 34;
  game.shots.push({ x, y, vx, vy, damage: RULES.shotDamage + game.upgrades.power });
  game.cooldown = RULES.shotDelay * .8 ** game.upgrades.rapid;
  game.events.push({ type: 'fire', x, y, angle });
}

function collect(game, drop) {
  game.coins += drop.value;
  game.events.push({ type: 'coin', x: drop.x, y: drop.y, label: '+' + drop.value });
}

function hit(game, enemy, amount) {
  enemy.hp -= amount;
  if (enemy.hp > 0) {
    enemy.flash = .12;
    game.events.push({ type: 'hit', x: enemy.x, y: enemy.y, color: enemy.spec.palette[0] });
    return;
  }
  game.combo += 1;
  game.chainTime = RULES.comboTime;
  game.kills += 1;
  const multiplier = Math.min(5, 1 + Math.floor((game.combo - 1) / 3));
  const points = enemy.spec.points * multiplier;
  game.score += points;
  game.drops.push({ x: enemy.x, y: enemy.y, life: RULES.coinLife, value: enemy.spec.coins });
  game.events.push({
    type: 'pop', x: enemy.x, y: enemy.y, color: enemy.spec.palette[1],
    label: multiplier > 1 ? '+' + points + '  ×' + multiplier : '+' + points,
    heavy: enemy.type === 'crown' || enemy.type === 'bramble'
  });
}

function pulse(game) {
  if (game.charge < RULES.pulseCost || game.enemies.length === 0) return false;
  const available = [...game.enemies];
  let origin = game.cursor;
  const nodes = [];
  for (let i = 0; i < 4 + game.upgrades.chain && available.length; i += 1) {
    available.sort((a, b) => distance(a, origin) - distance(b, origin));
    const enemy = available.shift();
    if (i > 0 && distance(enemy, origin) > RULES.chainRadius + i * 22) break;
    nodes.push({ x: enemy.x, y: enemy.y });
    hit(game, enemy, RULES.pulseDamage + game.upgrades.chain);
    origin = enemy;
  }
  game.charge = 0;
  game.enemies = game.enemies.filter(enemy => enemy.hp > 0);
  game.events.push({ type: 'pulse', nodes });
  return true;
}

export function applyAction(game, input) {
  const action = typeof input === 'string' ? { type: input } : input;
  const type = action?.type ?? action?.action;
  switch (type) {
    case 'select_stage':
      if (game.phase !== 'title' || !Number.isInteger(action.level) || !LEVELS[action.level - 1]) return false;
      game.level = action.level - 1;
      return true;
    case 'title':
      Object.assign(game, createGame(), { level: game.level, tick: game.tick });
      return true;
    case 'start': {
      const level = action.level === undefined ? game.level : action.level - 1;
      if (game.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level]) return false;
      startStage(game, level);
      return true;
    }
    case 'restart':
      startStage(game, game.level, game.checkpoint);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      game.firing = false;
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      return true;
    case 'next_level':
      if (game.phase !== 'victory' || !LEVELS[game.level + 1]) return false;
      startStage(game, game.level + 1, {
        score: game.score, coins: game.coins, kills: game.kills, upgrades: { ...game.upgrades }
      });
      return true;
    case 'upgrade': {
      const id = action.id;
      if (game.phase !== 'victory' || !LEVELS[game.level + 1] || !Object.hasOwn(UPGRADES, id)
          || game.upgrades[id] >= UPGRADES[id].max || game.coins < upgradeCost(game, id)) return false;
      game.coins -= upgradeCost(game, id);
      game.upgrades[id] += 1;
      game.events.push({ type: 'upgrade' });
      return true;
    }
    default:
      break;
  }
  if (game.phase !== 'playing') return false;
  switch (type) {
    case 'aim': {
      if (!aim(game, action.x, action.y ?? action.z)) return false;
      game.drops = game.drops.filter(drop => {
        if (distance(drop, game.cursor) > RULES.coinRadius) return true;
        collect(game, drop);
        return false;
      });
      return true;
    }
    case 'shoot':
    case 'fire':
    case 'tap':
    case 'fire_start':
      if ((action.x !== undefined || action.y !== undefined || action.z !== undefined)
          && !applyAction(game, { ...action, type: 'aim' })) return false;
      if (type === 'fire_start') game.firing = true;
      fire(game);
      return true;
    case 'fire_stop':
      game.firing = false;
      return true;
    case 'blast':
    case 'pulse':
      return pulse(game);
    default:
      return false;
  }
}

function spawn(game, entry) {
  const spec = SLIMES[entry.type];
  const hp = Math.round(spec.hp * LEVELS[game.level].scale);
  const base = 51 + entry.lane * 75;
  game.enemies.push({
    ...entry, spec, hp, maxHp: hp, base, x: base, y: 124, depth: 132, flash: 0, hop: 0
  });
}

function moveEnemies(game, dt) {
  game.enemies = game.enemies.filter(enemy => {
    const beat = game.time * (enemy.type === 'dart' ? 9 : 6) + enemy.seed;
    enemy.hop = Math.abs(Math.sin(beat)) * 17;
    enemy.depth += enemy.spec.speed * (1 + game.level * .026) * dt;
    enemy.x = enemy.base + Math.sin(game.time * 2.1 + enemy.seed) * enemy.spec.sway;
    enemy.y = enemy.depth - enemy.hop;
    enemy.flash = Math.max(0, enemy.flash - dt);
    if (enemy.depth + enemy.spec.radius * .55 < gateY) return true;
    game.integrity = Math.max(0, game.integrity - enemy.spec.breach);
    game.events.push({ type: 'breach', x: enemy.x, y: gateY, color: '#ff896f' });
    return false;
  });
}

function moveShots(game, dt) {
  game.shots = game.shots.filter(shot => {
    const travel = RULES.projectileSpeed * dt;
    let target, nearest = Infinity;
    for (const enemy of game.enemies) {
      if (enemy.hp <= 0) continue;
      const dx = enemy.x - shot.x, dy = enemy.y - shot.y;
      const along = clamp(dx * shot.vx + dy * shot.vy, 0, travel);
      if (along < nearest && Math.hypot(dx - along * shot.vx, dy - along * shot.vy) < enemy.spec.radius * .93 + 3) {
        target = enemy;
        nearest = along;
      }
    }
    if (target) {
      game.charge = Math.min(RULES.pulseCost, game.charge + RULES.chargePerHit);
      hit(game, target, shot.damage);
      return false;
    }
    shot.x += shot.vx * travel;
    shot.y += shot.vy * travel;
    return shot.x > -20 && shot.x < width + 20 && shot.y > 33;
  });
  game.enemies = game.enemies.filter(enemy => enemy.hp > 0);
}

export function advance(game, dt) {
  if (game.phase !== 'playing' || dt <= 0) return;
  game.tick += 1;
  game.time += dt;
  game.chainTime = Math.max(0, game.chainTime - dt);
  if (game.chainTime === 0) game.combo = 0;
  game.cooldown = Math.max(0, game.cooldown - dt);
  while (game.schedule[game.spawnIndex]?.time <= game.time) {
    spawn(game, game.schedule[game.spawnIndex++]);
  }
  if (game.firing) fire(game);
  moveEnemies(game, dt);
  if (game.integrity === 0) {
    game.phase = 'gameover';
    game.firing = false;
    game.events.push({ type: 'loss' });
    return;
  }
  moveShots(game, dt);
  game.drops = game.drops.filter(drop => {
    drop.life -= dt;
    if (distance(drop, game.cursor) <= RULES.coinRadius) {
      collect(game, drop);
      return false;
    }
    return drop.life > 0;
  });
  if (game.spawnIndex !== game.schedule.length || game.enemies.length) return;
  game.settling += dt;
  if (game.settling < .9) return;
  for (const drop of game.drops) collect(game, drop);
  game.drops = [];
  game.coins += RULES.completionBonus;
  game.phase = 'victory';
  game.firing = false;
  game.events.push({ type: 'clear' });
}
