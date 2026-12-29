import { CLASSES, DIFFICULTIES, ENEMIES, ITEMS, RULES, WAVES } from './config.js';

const cellKey = (x, y) => y * RULES.columns + x;
const onGrid = (x, y) => Number.isInteger(x) && Number.isInteger(y)
  && x >= 0 && y >= 0 && x < RULES.columns && y < RULES.rows;
const gear = Object.keys(ITEMS).filter(type => type !== 'tile');

export function createGame(seed = 36702, state = 'title', classId = 'knight', difficulty = 'standard') {
  const profile = CLASSES[classId];
  const unlocked = [];
  for (let y = 0; y < RULES.initialRows; y++) {
    for (let x = 0; x < RULES.initialColumns; x++) unlocked.push(cellKey(x, y));
  }
  return {
    state, classId, difficulty, phase: 'pack', wave: 1, coins: RULES.startingCoins, score: 0, hp: RULES.maxHp, guard: 0,
    unlocked, seed: seed >>> 0, combatSeed: (seed ^ 0xa77ac3) >>> 0, nextId: 3, time: 0, events: [], shots: [], enemy: null,
    enemyIndex: 0, gap: 0, offers: ['dagger', profile.shop, 'tile'].map(type => ({ type, tier: 1 })),
    inventory: [
      { id: 1, type: profile.starter, tier: 1, x: 0, y: 0, cooldown: 0 },
      { id: 2, type: 'dagger', tier: 1, x: classId === 'ranger' ? 2 : 1, y: 0, cooldown: 0 },
    ],
  };
}

function random(game, stream = 'seed') {
  game[stream] = (Math.imul(game[stream], 1664525) + 1013904223) >>> 0;
  return game[stream] / 4294967296;
}

function rollShop(game) {
  const choices = game.unlocked.length === RULES.columns * RULES.rows ? gear : [...gear, 'tile'];
  return Array.from({ length: 3 }, () => {
    const type = choices[Math.floor(random(game) * choices.length)];
    const tier = type !== 'tile' && game.wave >= 5 && random(game) < 0.32
      ? (game.wave >= 10 && random(game) < 0.25 ? 3 : 2) : 1;
    return { type, tier };
  });
}

export const isUnlocked = (game, x, y) => onGrid(x, y) && game.unlocked.includes(cellKey(x, y));
export const priceOf = item => ITEMS[item.type].cost + (item.tier - 1) * 3;
export const itemAt = (game, x, y) => game.inventory.find(item =>
  ITEMS[item.type].footprint.some(([dx, dy]) => item.x + dx === x && item.y + dy === y));

export function getSource(game, source) {
  if (source?.kind === 'shop') return Number.isInteger(source.index) ? game.offers[source.index] : null;
  if (source?.kind === 'bag') return game.inventory.find(item => item.id === source.id);
  return null;
}

export function planDrop(game, source, x, y, hoverX = x, hoverY = y) {
  const item = getSource(game, source);
  if (game.state !== 'playing' || game.phase !== 'pack' || !item || !onGrid(hoverX, hoverY)) return null;
  if (source.kind === 'shop' && game.coins < priceOf(item)) return null;
  if (item.type === 'tile') {
    const adjacent = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    return !isUnlocked(game, hoverX, hoverY) && adjacent.some(([dx, dy]) => isUnlocked(game, hoverX + dx, hoverY + dy))
      ? { kind: 'unlock', x: hoverX, y: hoverY } : null;
  }
  const target = itemAt(game, hoverX, hoverY);
  if (target && target !== item && target.type === item.type && target.tier === item.tier && item.tier < RULES.maxTier) {
    return { kind: 'merge', target };
  }
  const fits = ITEMS[item.type].footprint.every(([dx, dy]) => {
    const cellX = x + dx;
    const cellY = y + dy;
    const occupant = itemAt(game, cellX, cellY);
    return isUnlocked(game, cellX, cellY) && (!occupant || occupant === item);
  });
  return fits ? { kind: 'place', x, y } : null;
}

function emit(game, kind, data = {}) {
  game.events.push({ kind, ...data });
}

export function dropItem(game, source, x, y, hoverX = x, hoverY = y) {
  const plan = planDrop(game, source, x, y, hoverX, hoverY);
  if (!plan) return false;
  const item = getSource(game, source);
  if (source.kind === 'shop') {
    game.coins -= priceOf(item);
    game.offers[source.index] = null;
  }
  if (plan.kind === 'unlock') game.unlocked.push(cellKey(plan.x, plan.y));
  if (plan.kind === 'merge') {
    plan.target.tier++;
    if (source.kind === 'bag') game.inventory = game.inventory.filter(weapon => weapon.id !== item.id);
  }
  let placed = plan.target;
  if (plan.kind === 'place') {
    if (source.kind === 'bag') {
      Object.assign(item, { x: plan.x, y: plan.y });
      placed = item;
    } else {
      placed = { ...item, id: game.nextId++, x: plan.x, y: plan.y, cooldown: 0 };
      game.inventory.push(placed);
    }
  }
  emit(game, plan.kind, {
    x: plan.target?.x ?? plan.x, y: plan.target?.y ?? plan.y,
    id: placed?.id, type: item.type,
    name: ITEMS[item.type].name, tier: plan.target?.tier ?? item.tier,
  });
  return true;
}

export function autoBuy(game, index) {
  const source = { kind: 'shop', index };
  const item = getSource(game, source);
  if (!item) return false;
  const match = game.inventory.find(candidate =>
    candidate.type === item.type && candidate.tier === item.tier && candidate.tier < RULES.maxTier);
  if (match) return dropItem(game, source, match.x, match.y);
  for (let y = 0; y < RULES.rows; y++) {
    for (let x = 0; x < RULES.columns; x++) {
      if (dropItem(game, source, x, y)) return true;
    }
  }
  return false;
}

export function refreshShop(game) {
  if (game.state !== 'playing' || game.phase !== 'pack' || game.coins < RULES.refreshPrice) return false;
  game.coins -= RULES.refreshPrice;
  game.offers = rollShop(game);
  emit(game, 'refresh');
  return true;
}

export const enemyMaxHp = (type, wave, difficulty = 'standard') =>
  Math.round(ENEMIES[type].hp * (1 + (wave - 1) * RULES.enemyHealthGrowth) * DIFFICULTIES[difficulty].health);

function spawnEnemy(game) {
  const type = WAVES[game.wave - 1][game.enemyIndex];
  const profile = ENEMIES[type];
  const maxHp = enemyMaxHp(type, game.wave, game.difficulty);
  game.enemy = {
    type, hp: maxHp, maxHp, age: 0, chill: 0,
    cooldown: profile.boss ? .87 : Math.max(.9, profile.interval + .28 - game.wave * .036),
  };
}

export function battle(game) {
  if (game.state !== 'playing' || game.phase !== 'pack') return false;
  game.phase = 'battle';
  game.enemyIndex = 0;
  game.guard = 0;
  game.gap = 0;
  game.shots = [];
  game.inventory.forEach((item, index) => { item.cooldown = 0.65 + index * 0.11; });
  spawnEnemy(game);
  emit(game, 'battle');
  return true;
}

export function nextWave(game) {
  if (game.state !== 'victory' || game.wave >= WAVES.length) return false;
  game.state = 'playing';
  game.phase = 'pack';
  game.wave++;
  game.hp = Math.min(RULES.maxHp, game.hp + RULES.betweenWaveHeal);
  game.guard = 0;
  game.offers = rollShop(game);
  game.enemy = null;
  game.shots = [];
  return true;
}

function damageEnemy(game, power, action, crit) {
  const enemy = game.enemy;
  const spec = ENEMIES[enemy.type];
  const amount = Math.max(1, power - (action === 'frost' ? 0 : spec.armor ?? 0));
  enemy.hp = Math.max(0, enemy.hp - amount);
  if (action === 'frost') enemy.chill = CLASSES[game.classId].chill ?? 0.85;
  emit(game, 'enemyHit', { amount, crit, action, enemyAge: enemy.age });

  if (enemy.hp > 0) return;
  game.score += 80 + game.wave * 15;
  game.coins += 1;
  emit(game, 'enemyDown', { type: enemy.type, boss: Boolean(spec.boss), enemyAge: enemy.age });
  game.enemy = null;
  game.shots = [];
  game.enemyIndex++;
  if (game.enemyIndex === WAVES[game.wave - 1].length) {
    game.score += 100 * game.wave;
    game.coins += 6 + Math.floor(game.wave / 3);
    game.state = 'victory';
    emit(game, 'win');
  } else {
    game.gap = 0.63;
  }
}

function launch(game, action, power, fromEnemy, crit = false) {
  const duration = action === 'arrow' ? 0.29 : 0.42;
  game.shots.push({ action, power, fromEnemy, crit, duration, remaining: duration });
}

function triggerGear(game, item) {
  const { action, cooldown, power } = ITEMS[item.type];
  const profile = CLASSES[game.classId];
  const offensive = action !== 'guard' && action !== 'heal';
  const crit = offensive && random(game, 'combatSeed') < RULES.critChance + (profile.bonusCrit ?? 0);
  const amount = Math.round(power * RULES.tierMultiplier ** (item.tier - 1)
    * (profile.bonuses[action] ?? 1) * (crit ? RULES.critMultiplier : 1));
  item.cooldown = cooldown;
  emit(game, action, { id: item.id, tier: item.tier, type: item.type });
  switch (action) {
    case 'slash': damageEnemy(game, amount, action, crit); break;
    case 'arrow':
    case 'frost': launch(game, action, amount, false, crit); break;
    case 'guard': game.guard = Math.min(60, game.guard + amount); break;
    case 'heal': {
      const restored = Math.min(RULES.maxHp - game.hp, amount);
      game.hp += restored;
      if (restored) emit(game, 'healed', { amount: restored });
      break;
    }
  }
}

function damageHero(game, raw, action) {
  const blocked = Math.min(game.guard, raw);
  const amount = raw - blocked;
  game.guard -= blocked;
  game.hp = Math.max(0, game.hp - amount);
  emit(game, 'heroHit', { amount, blocked, action });
  if (game.hp === 0) {
    game.state = 'gameover';
    emit(game, 'loss');
  }
}

export function updateGame(game, dt) {
  if (game.state !== 'playing' || game.phase !== 'battle' || !Number.isFinite(dt) || dt <= 0) return;
  game.time += dt;
  for (const item of game.inventory) item.cooldown = Math.max(0, item.cooldown - dt);
  if (!game.enemy) {
    game.gap -= dt;
    if (game.gap <= 0) spawnEnemy(game);
    return;
  }
  const enemy = game.enemy;
  enemy.age += dt;
  for (const shot of game.shots) {
    shot.remaining -= dt;
    if (shot.remaining > 0) continue;
    if (shot.fromEnemy) damageHero(game, shot.power, shot.action);
    else damageEnemy(game, shot.power, shot.action, shot.crit);
    if (!game.enemy || game.state !== 'playing') return;
  }
  game.shots = game.shots.filter(shot => shot.remaining > 0);
  for (const item of game.inventory) {
    if (item.cooldown === 0) triggerGear(game, item);
    if (!game.enemy) return;
  }
  enemy.cooldown -= dt - Math.min(enemy.chill, dt) * 0.42;
  enemy.chill = Math.max(0, enemy.chill - dt);
  if (enemy.cooldown > 0) return;
  const spec = ENEMIES[enemy.type];
  const raw = Math.round(spec.power * (1 + (game.wave - 1) * RULES.enemyDamageGrowth)
    * DIFFICULTIES[game.difficulty].damage);
  enemy.cooldown = spec.interval * (spec.boss && enemy.hp * 2 < enemy.maxHp ? .73 : 1);
  emit(game, 'enemyAttack', { action: spec.attack });
  if (spec.attack === 'melee') damageHero(game, raw, spec.attack);
  else launch(game, spec.attack, raw, true);
}
