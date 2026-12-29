import { ENEMIES, FIELD, GEAR, RULES, STAGES, UPGRADES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function createGame(level = 0) {
  return {
    level, phase: 'title', result: null, tick: 0, time: 0, score: 0, kills: 0,
    combo: 0, comboTime: 0, bestCombo: 0, hp: RULES.maxHealth, maxHp: RULES.maxHealth,
    wave: 0, spawned: 0, spawnIn: RULES.waveDelay, fireIn: 0, towerIn: [0, 0.4],
    skillIn: 0, enemies: [], arrows: [], events: [], x: 216, targetX: 216, aimX: 216,
    aimTime: 0, opened: GEAR.map(() => false), gear: -1, ranks: {},
  };
}

function emit(game, type, details = {}) {
  game.events.push({ type, ...details });
}

export function start(game) {
  startWave(game);
}

export function openChest(game, index) {
  if (!['title', 'armory'].includes(game.phase) || !GEAR[index] || !Number.isInteger(index)) return false;
  if (!game.opened[index]) emit(game, 'chest', { index });
  game.opened[index] = true;
  game.gear = index;
  return true;
}

export function aim(game, x) {
  if (game.phase !== 'playing' || !Number.isFinite(x)) return false;
  game.aimX = clamp(x, 0, FIELD.width);
  game.targetX = clamp(x, 62, FIELD.width - 62);
  game.aimTime = RULES.aimGrace;
  return true;
}

function rank(game, id) {
  return game.ranks[id] ?? 0;
}

function enemyX(enemy) {
  const spread = 0.59 + (enemy.y - FIELD.spawnY) * 0.0011;
  return FIELD.width / 2 + (FIELD.lanes[enemy.lane] - FIELD.width / 2) * spread + Math.sin(enemy.y * 0.031 + enemy.seed) * 7;
}

function spawn(game, type, lane) {
  const kind = ENEMIES[type];
  const maxHp = Math.round(kind.hp * (STAGES[game.level].power + game.wave * 0.10));
  const enemy = { type, lane, y: FIELD.spawnY, x: 0, hp: maxHp, maxHp, flash: 0, seed: game.spawned * 2.4 };
  enemy.x = enemyX(enemy);
  game.enemies.push(enemy);
  emit(game, 'spawn', { x: enemy.x, y: enemy.y });
}

function hit(game, enemy, damage) {
  if (enemy.hp <= 0) return;
  enemy.hp = Math.max(0, enemy.hp - damage);
  enemy.flash = 0.13;
  emit(game, 'hit', { x: enemy.x, y: enemy.y - 11, kind: enemy.type });
  if (enemy.hp) return;
  game.kills++;
  game.combo = game.comboTime > 0 ? game.combo + 1 : 1;
  game.comboTime = RULES.comboWindow;
  game.bestCombo = Math.max(game.bestCombo, game.combo);
  const points = ENEMIES[enemy.type].score + Math.min(10, game.combo - 1) * 20;
  game.score += points;
  emit(game, 'kill', { x: enemy.x, y: enemy.y - 10, kind: enemy.type, points, combo: game.combo });
}

export function useSkill(game) {
  if (game.phase !== 'playing' || game.skillIn > 0) return false;
  const boost = rank(game, 'dawn');
  game.skillIn = Math.max(3, RULES.skillCooldown - boost * 2);
  emit(game, 'skill', { x: game.x, y: FIELD.heroY - 20 });
  for (const enemy of game.enemies) {
    hit(game, enemy, RULES.skillDamage * (GEAR[game.gear]?.skill ?? 1) * (1 + boost * 0.55));
  }
  return true;
}

function shoot(game, enemy, x, y, damage, tower) {
  game.arrows.push({ x, y, enemy, damage, tower, angle: Math.atan2(enemy.y - 12 - y, enemy.x - x) });
  if (!tower) emit(game, 'shot', { x, y });
}

function updateArrows(game, dt) {
  game.arrows = game.arrows.filter(arrow => {
    const enemy = arrow.enemy;
    if (enemy.hp <= 0) return false;
    const dx = enemy.x - arrow.x;
    const dy = enemy.y - 12 - arrow.y;
    const distance = Math.hypot(dx, dy);
    const step = RULES.arrowSpeed * dt;
    if (distance <= step) {
      hit(game, enemy, arrow.damage);
      return false;
    }
    arrow.x += dx / distance * step;
    arrow.y += dy / distance * step;
    arrow.angle = Math.atan2(dy, dx);
    return true;
  });
}

function fireDefenses(game, dt) {
  game.fireIn -= dt;
  const living = game.enemies.filter(enemy => enemy.hp > 0);
  const priority = enemy => enemy.y - (game.aimTime > 0 ? Math.abs(enemy.x - game.aimX) * 1.35 : 0);
  if (living.length && game.fireIn <= 0) {
    living.sort((a, b) => priority(b) - priority(a));
    const gear = GEAR[game.gear];
    const damage = RULES.damage * (gear?.damage ?? 1) * (1 + rank(game, 'damage') * 0.45);
    const targets = Math.min(living.length, 1 + rank(game, 'volley'));
    for (let i = 0; i < targets; i++) shoot(game, living[i], game.x, FIELD.heroY - 24, damage, false);
    game.fireIn = RULES.fireInterval / ((gear?.rate ?? 1) * (1 + rank(game, 'haste') * 0.30));
  }
  const towers = rank(game, 'towers');
  for (const [index, x] of [61, 371].entries()) {
    game.towerIn[index] -= dt;
    if (game.towerIn[index] > 0) continue;
    const target = living.reduce((closest, enemy) => {
      const distance = monster => Math.hypot(monster.x - x, FIELD.gateY - monster.y);
      if (distance(enemy) > 263 + towers * 16) return closest;
      return !closest || distance(enemy) < distance(closest) ? enemy : closest;
    }, null);
    if (target) {
      shoot(game, target, x, FIELD.gateY - 47, RULES.towerDamage + towers * 5, true);
      game.towerIn[index] = RULES.towerInterval / (1 + towers * 0.35);
    }
  }
}

export function choicesFor(game) {
  const offset = (game.level + game.wave * 2) % UPGRADES.length;
  return Array.from({ length: 3 }, (_, i) => UPGRADES[(offset + i) % UPGRADES.length]);
}

export function chooseUpgrade(game, id) {
  if (game.phase !== 'upgrade' || !choicesFor(game).some(option => option.id === id)) return false;
  game.ranks[id] = rank(game, id) + 1;
  if (id === 'repair') {
    game.maxHp += 10;
    game.hp = Math.min(game.maxHp, game.hp + 35);
  }
  game.wave++;
  game.spawned = 0;
  game.spawnIn = RULES.waveDelay;
  game.arrows = [];
  emit(game, 'upgrade');
  startWave(game);
  return true;
}

function startWave(game) {
  game.phase = 'playing';
  emit(game, 'wave', { wave: game.wave + 1 });
}

function finish(game, won) {
  game.phase = won ? 'victory' : 'gameover';
  game.result = won ? 'win' : 'loss';
  emit(game, game.result);
}

export function advance(game, dt) {
  if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
  game.tick++;
  game.time += dt;
  game.x += clamp(game.targetX - game.x, -RULES.moveSpeed * dt, RULES.moveSpeed * dt);
  game.skillIn = Math.max(0, game.skillIn - dt);
  game.aimTime = Math.max(0, game.aimTime - dt);
  game.comboTime -= dt;
  if (game.comboTime <= 0) game.combo = 0;

  const stage = STAGES[game.level];
  const wave = stage.waves[game.wave];
  game.spawnIn -= dt;
  if (game.spawnIn <= 0 && game.spawned < wave.length) {
    const lane = stage.formation[(game.spawned + game.wave) % stage.formation.length];
    spawn(game, wave[game.spawned++], lane);
    game.spawnIn += stage.pace * (1 - game.wave * 0.07);
  }

  updateArrows(game, dt);
  for (const enemy of game.enemies) {
    if (enemy.hp <= 0) continue;
    enemy.flash = Math.max(0, enemy.flash - dt);
    enemy.y += ENEMIES[enemy.type].speed * (1 + game.level * 0.025) * dt;
    enemy.x = enemyX(enemy);
    if (enemy.y >= FIELD.gateY) {
      enemy.hp = 0;
      game.hp = Math.max(0, game.hp - ENEMIES[enemy.type].breach);
      emit(game, 'breach', { x: enemy.x, y: FIELD.gateY });
    }
  }
  game.enemies = game.enemies.filter(enemy => enemy.hp > 0);
  if (!game.hp) return finish(game, false);
  if (game.spawned === wave.length && !game.enemies.length) {
    game.arrows = [];
    if (game.wave + 1 === stage.waves.length) return finish(game, true);
    game.phase = 'upgrade';
    emit(game, 'clear');
    return;
  }
  fireDefenses(game, dt);
}

export function runSelfTests() {
  const tests = {
    'Handcrafted campaign'() {
      return STAGES.length === 10 && STAGES.every(stage =>
        stage.formation.every(lane => FIELD.lanes[lane] !== undefined) &&
        stage.waves.every(wave => [...wave].every(type => ENEMIES[type])));
    },
    'Starter gear equips'() {
      const game = createGame();
      return openChest(game, 1) && game.opened[1] && game.gear === 1 && !openChest(game, 3);
    },
    'Simulation clock and movement'() {
      const game = createGame();
      advance(game, .02);
      if (game.tick !== 0) return false;
      start(game);
      aim(game, 350);
      advance(game, .02);
      const moved = game.tick === 1 && game.x > 216;
      game.phase = 'paused';
      advance(game, .02);
      return moved && game.tick === 1;
    },
    'Dawnburst and combo scoring'() {
      const game = createGame();
      game.phase = 'playing';
      spawn(game, 's', 0);
      spawn(game, 's', 1);
      return useSkill(game) && !useSkill(game) && game.kills === 2 && game.bestCombo === 2 && game.score === 180;
    },
    'Wave clear opens three upgrades'() {
      const game = createGame();
      start(game);
      game.spawned = STAGES[0].waves[0].length;
      advance(game, .02);
      const options = choicesFor(game);
      if (game.phase !== 'upgrade' || options.length !== 3 || chooseUpgrade(game, 'invalid')) return false;
      return chooseUpgrade(game, options[0].id) && game.wave === 1 && game.ranks[options[0].id] === 1;
    },
    'Final wave wins'() {
      const game = createGame();
      start(game);
      game.wave = STAGES[0].waves.length - 1;
      game.spawned = STAGES[0].waves.at(-1).length;
      advance(game, .02);
      return game.phase === 'victory' && game.result === 'win';
    },
    'Gate breach ends the run'() {
      const game = createGame();
      start(game);
      game.hp = 1;
      spawn(game, 'r', 0);
      game.enemies[0].y = FIELD.gateY - .1;
      advance(game, .02);
      return game.hp === 0 && game.phase === 'gameover' && game.result === 'loss';
    },
  };

  return Object.fromEntries(Object.entries(tests).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Verified on a fresh simulation.' : 'Simulation assertion failed.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
