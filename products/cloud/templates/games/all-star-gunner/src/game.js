import { ENEMIES, FIELD, GUNS, RULES, STAGES, cellPosition } from './config.js';

const makeGun = (tier = 0) => ({ tier, cooldown: .14 });
const record = (game, type, data = {}) => game.events.push({ type, ...data });

export function createGame(stage = 0) {
  const slots = Array(FIELD.grid.cols * FIELD.grid.rows).fill(null);
  const { cash, reserveTier } = STAGES[stage];
  slots[1] = makeGun();
  slots[2] = makeGun();
  if (reserveTier) slots[FIELD.grid.cols] = makeGun(reserveTier - 1);
  return {
    stage, phase: 'title', result: null, tick: 0, elapsed: 0, wave: 0, cursor: 0,
    spawnIn: RULES.startTime, credits: cash, purchases: 0, slots,
    health: RULES.baseHealth, score: 0, kills: 0, combo: 0, bestCombo: 0, comboLeft: 0, merges: 0,
    enemies: [], events: [], heroX: FIELD.width / 2, heroAim: 0, heroCooldown: .25,
  };
}

export const priceFor = game => Math.min(RULES.maxCost, RULES.firstCost + game.purchases * RULES.costStep);
const validCell = (game, index) => Number.isInteger(index) && index >= 0 && index < game.slots.length;

export function buy(game) {
  const index = game.slots.indexOf(null);
  const cost = priceFor(game);
  if (game.phase !== 'playing' || index < 0 || game.credits < cost) return false;
  game.credits -= cost;
  game.purchases += 1;
  game.slots[index] = makeGun();
  record(game, 'buy', cellPosition(index));
  return true;
}

export function canMerge(game, from, to) {
  const source = game.slots[from];
  return Boolean(from !== to && source && source.tier < GUNS.length - 1 && game.slots[to]?.tier === source.tier);
}

export function move(game, from, to) {
  if (game.phase !== 'playing' || !validCell(game, from) || !validCell(game, to) || from === to) return false;
  const source = game.slots[from];
  if (!source) return false;
  if (!game.slots[to]) {
    game.slots[to] = source;
    game.slots[from] = null;
    return true;
  }
  if (!canMerge(game, from, to)) return false;
  const tier = source.tier + 1;
  game.slots[to] = makeGun(tier);
  game.slots[from] = null;
  game.merges += 1;
  game.score += 25 * tier;
  record(game, 'merge', { ...cellPosition(to), tier, name: GUNS[tier].name });
  return true;
}

export function mergeFirstPair(game) {
  const from = game.slots.findIndex((_, index) => game.slots.some((_, to) => canMerge(game, index, to)));
  return from >= 0 && move(game, from, game.slots.findIndex((_, to) => canMerge(game, from, to)));
}

function spawn(game, type) {
  const stage = STAGES[game.stage];
  const spec = ENEMIES[type];
  const lane = RULES.lanes[(game.cursor * 3 + game.wave * 2 + game.stage) % RULES.lanes.length];
  const hp = Math.round(spec.hp * stage.scale);
  game.enemies.push({
    type, lane, x: lane, y: FIELD.enemyTop - spec.size, age: 0,
    hp, maxHp: hp, speed: spec.speed * (1 + game.stage * .023), hit: 0,
  });
}

function hurt(game, enemy, damage) {
  if (enemy.hp <= 0) return;
  enemy.hp -= damage;
  enemy.hit = .11;
  if (enemy.hp > 0) return;
  const spec = ENEMIES[enemy.type];
  game.credits += spec.bounty;
  game.kills += 1;
  game.combo += 1;
  game.comboLeft = RULES.comboTime;
  game.bestCombo = Math.max(game.bestCombo, game.combo);
  const points = spec.bounty * 10 + Math.min(game.combo - 1, 10) * 10;
  game.score += points;
  record(game, 'kill', { x: enemy.x, y: enemy.y, color: spec.color, points, combo: game.combo });
}

function fire(game, x, y, target, weapon, tier) {
  record(game, 'shot', { x, y, tx: target.x, ty: target.y, color: weapon.color, tier });
  hurt(game, target, weapon.damage);
  if (!weapon.splash) return;
  for (const enemy of game.enemies) {
    if (enemy !== target && Math.hypot(enemy.x - target.x, enemy.y - target.y) <= weapon.splash) {
      hurt(game, enemy, Math.ceil(weapon.damage * .42));
    }
  }
}

function targetFor(game, x) {
  let target;
  let priority = -Infinity;
  for (const enemy of game.enemies) {
    const value = enemy.y + ENEMIES[enemy.type].size - Math.abs(enemy.x - x) * .22;
    if (enemy.hp > 0 && value > priority) {
      target = enemy;
      priority = value;
    }
  }
  return target;
}

function end(game, result) {
  game.phase = result === 'win' ? 'victory' : 'gameover';
  game.result = result;
  record(game, result);
}

const COMMANDER = { damage: 10, rate: .64, color: '#fbe6a5' };

export function advance(game, dt) {
  if (game.phase !== 'playing' || !(dt > 0)) return;
  game.tick += 1;
  game.elapsed += dt;
  game.comboLeft -= dt;
  if (game.comboLeft <= 0) game.combo = 0;

  const stage = STAGES[game.stage];
  const wave = stage.waves[game.wave];
  game.spawnIn -= dt;
  while (game.spawnIn <= 0 && game.cursor < wave.length) {
    const type = wave[game.cursor++];
    if (type !== ' ') spawn(game, type);
    game.spawnIn += stage.cadence * (type === ' ' ? 1.42 : 1);
  }

  for (const enemy of game.enemies) {
    enemy.age += dt;
    enemy.y += enemy.speed * dt;
    enemy.x = enemy.lane + Math.sin(enemy.age * 2.5 + enemy.lane) * (enemy.type === 'r' ? 21 : 10);
    enemy.hit -= dt;
  }
  const lead = targetFor(game, game.heroX);
  const goal = lead ? Math.max(60, Math.min(330, lead.x)) : FIELD.width / 2;
  game.heroX += (goal - game.heroX) * Math.min(1, dt * 3.8);
  game.heroAim = lead ? Math.atan2(lead.x - game.heroX, FIELD.heroY - lead.y) : 0;
  game.heroCooldown -= dt;
  if (lead && game.heroCooldown <= 0) {
    fire(game, game.heroX, FIELD.heroY - 17, lead, COMMANDER, -1);
    game.heroCooldown = COMMANDER.rate;
  }
  game.slots.forEach((gun, index) => {
    if (!gun) return;
    gun.cooldown -= dt;
    if (gun.cooldown > 0) return;
    const { x, y } = cellPosition(index);
    const target = targetFor(game, x);
    if (!target) return;
    const weapon = GUNS[gun.tier];
    fire(game, x, y - 10, target, weapon, gun.tier);
    gun.cooldown = weapon.rate;
  });

  game.enemies = game.enemies.filter(enemy => {
    if (enemy.hp <= 0) return false;
    if (enemy.y < FIELD.defenseY) return true;
    game.health = Math.max(0, game.health - ENEMIES[enemy.type].damage);
    record(game, 'breach', { x: enemy.x, y: FIELD.defenseY });
    return false;
  });
  if (!game.health) {
    end(game, 'loss');
  } else if (game.cursor === wave.length && !game.enemies.length) {
    if (game.wave === stage.waves.length - 1) {
      game.score += game.health * 100;
      end(game, 'win');
    } else {
      game.wave += 1;
      game.cursor = 0;
      game.spawnIn = RULES.breakTime;
      const bonus = 17 + game.wave * 3;
      game.credits += bonus;
      record(game, 'wave', { bonus });
    }
  }
}

export function runSelfTests() {
  const fresh = () => Object.assign(createGame(), { phase: 'playing' });
  const checks = {
    purchase: ['Charges the current price once and equips a free cell.', () => {
      const game = fresh();
      return buy(game) && game.credits === 40 && game.slots.filter(Boolean).length === 3;
    }],
    merge: ['Identical weapons upgrade in place and free the source cell.', () => {
      const game = fresh();
      return move(game, 1, 2) && !game.slots[1] && game.slots[2].tier === 1 && game.merges === 1;
    }],
    invalidDrop: ['Different tiers and out-of-grid drops preserve the armory.', () => {
      const game = fresh();
      move(game, 1, 2);
      buy(game);
      return !move(game, 0, 2) && !move(game, 2, 8) && game.slots[2].tier === 1 && game.slots[0].tier === 0;
    }],
    pausedClock: ['The simulation clock advances only while playing.', () => {
      const game = fresh();
      advance(game, .016);
      game.phase = 'paused';
      advance(game, .016);
      return game.tick === 1 && game.elapsed === .016;
    }],
    rewards: ['A defeated enemy grants credits, score, and combo.', () => {
      const game = fresh();
      spawn(game, 'd');
      game.enemies[0].hp = 1;
      advance(game, .3);
      return game.kills === 1 && game.credits === 75 && game.score === 50 && game.combo === 1;
    }],
    finalWave: ['Clearing the last wave records a victory and gives a base bonus.', () => {
      const game = fresh();
      game.wave = STAGES[0].waves.length - 1;
      game.cursor = STAGES[0].waves.at(-1).length;
      advance(game, .016);
      return game.phase === 'victory' && game.result === 'win' && game.score === 1000;
    }],
    breach: ['A fatal breach empties base health and records a defeat.', () => {
      const game = fresh();
      game.health = 1;
      spawn(game, 'h');
      game.enemies[0].y = FIELD.defenseY;
      advance(game, .016);
      return game.health === 0 && game.phase === 'gameover' && game.result === 'loss';
    }],
  };
  return Object.fromEntries(Object.entries(checks).map(([name, [detail, test]]) => [name, { pass: test(), detail }]));
}
