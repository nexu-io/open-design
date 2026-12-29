import { FIELD, MODES, RULES, STAGES } from './config.js';

const { width, height, left, right, top, bottom } = FIELD;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const overlap = (a, b) => distance(a, b) < a.radius + b.radius;

export function createGame(random = Math.random) {
  const game = { phase: 'title', selected: 0, mode: 0, score: 0, tick: 0, level: 0, events: [] };

  function emit(type, entity = game.player, label = '') {
    game.events.push({ type, x: entity.x, y: entity.y, label });
  }

  function enter(level, hull = RULES.hull) {
    const stage = STAGES[level];
    Object.assign(game, {
      level, remaining: stage.time, elapsed: 0, spawnIn: 1.45, orbIn: 1.08, wave: 0,
      player: { x: width / 2, y: 558, radius: 12, tilt: 0 },
      hull, charge: 0, shield: 0, immunity: 1.4, combo: 0, comboTime: 0,
      hostiles: [], orbs: [], pulse: null, transition: 0,
      boss: stage.boss && {
        ...stage.boss, hp: stage.boss.hull, x: width / 2, y: 194, radius: 35, fireIn: 1.9, flash: 0,
      },
    });
    emit('stage', game.player, stage.name);
  }

  function finish(phase) {
    game.phase = phase;
    game.pulse = null;
    emit(phase === 'victory' ? 'win' : 'loss');
  }

  function clearStage(defeated = false) {
    game.score += RULES.stageScore + game.level * 100 + (defeated ? 900 : 0);
    game.hostiles = [];
    game.orbs = [];
    game.boss = null;
    game.pulse = null;
    game.transition = 1.65;
    emit('clear', game.player, defeated ? 'BOSS DOWN' : 'STAGE CLEAR');
  }

  function advance() {
    if (MODES[game.mode].single || game.level === STAGES.length - 1) {
      finish('victory');
    } else {
      enter(game.level + 1, Math.min(RULES.hull, game.hull + 1));
    }
  }

  function activate() {
    if (game.phase !== 'playing' || game.transition || game.charge < RULES.charge) return false;
    game.charge = 0;
    game.shield = RULES.shieldTime;
    game.pulse = { x: game.player.x, y: game.player.y, radius: 0, bossHit: false };
    emit('super');
    return true;
  }

  function action(name) {
    switch (name) {
      case 'start':
        if (game.phase !== 'title') return false;
        // Fall through so starting and retrying always build the same fresh run.
      case 'restart':
        Object.assign(game, { phase: 'playing', score: 0, tick: 0, events: [] });
        enter(game.selected);
        return true;
      case 'pause':
        if (game.phase !== 'playing') return false;
        game.phase = 'paused';
        return true;
      case 'resume':
        if (game.phase !== 'paused') return false;
        game.phase = 'playing';
        return true;
      case 'next_level':
        if (game.phase !== 'playing' && game.phase !== 'paused') return false;
        advance();
        return true;
      case 'super':
        return activate();
      case 'menu':
        Object.assign(game, { phase: 'title', player: null, score: 0, tick: 0, events: [] });
        return true;
      default:
        return false;
    }
  }

  function launch(type, side, lane, stage) {
    const alongX = side < 2;
    const x = alongX ? lane * width : side === 2 ? -22 : width + 22;
    const y = alongX ? side === 0 ? top - 28 : bottom + 35 : top + lane * (bottom - top);
    const angle = Math.atan2(game.player.y - y, game.player.x - x);
    const speed = stage.pace * (type === 'lancer' ? 200 : type === 'sweeper' ? 128 : 83);
    game.hostiles.push({ type, x, y, radius: type === 'lancer' ? 11 : 13, angle, speed, age: 0, seed: random() * 6.28 });
  }

  function spawn(stage) {
    const type = stage.waves[game.wave % stage.waves.length];
    const side = Math.floor(random() * 4);
    const lane = 0.19 + random() * 0.62;
    if (type === 'pair') {
      launch('lancer', side, lane, stage);
      launch('lancer', side ^ 1, 1 - lane, stage);
    } else {
      launch(type, side, lane, stage);
    }
    game.wave += 1;
  }

  function movePlayer(dt, input) {
    const player = game.player;
    let { x = 0, y = 0 } = input;
    if (input.target) {
      x = (input.target.x - player.x) / 28;
      y = (input.target.y - player.y) / 28;
    }
    const scale = Math.max(1, Math.hypot(x, y));
    player.x = clamp(player.x + x / scale * RULES.speed * dt, left, right);
    player.y = clamp(player.y + y / scale * RULES.speed * dt, top, bottom);
    player.tilt += (x / scale * 0.35 - player.tilt) * Math.min(1, 12 * dt);
  }

  function updateBoss(dt) {
    const boss = game.boss;
    if (!boss) return;
    boss.x = width / 2 + Math.sin(game.elapsed * 1.15) * boss.drift;
    boss.y = 202 + Math.sin(game.elapsed * 1.65) * 19;
    boss.flash = Math.max(0, boss.flash - dt);
    boss.fireIn -= dt;
    if (boss.fireIn > 0) return;
    const angle = Math.atan2(game.player.y - boss.y, game.player.x - boss.x);
    for (let index = 0; index < boss.fan; index += 1) {
      game.hostiles.push({
        type: 'bolt', x: boss.x, y: boss.y, radius: 6,
        angle: angle + (index - (boss.fan - 1) / 2) * 0.28, speed: 140 + boss.fan * 11, age: 0,
      });
    }
    boss.fireIn = boss.salvo;
    emit('salvo', boss);
  }

  function updatePulse(dt) {
    const pulse = game.pulse;
    if (!pulse) return;
    pulse.radius = Math.min(RULES.shockRadius, pulse.radius + dt * 650);
    const boss = game.boss;
    if (boss && !pulse.bossHit && distance(pulse, boss) < pulse.radius + boss.radius) {
      pulse.bossHit = true;
      boss.hp -= 1;
      boss.flash = 0.25;
      emit('bossHit', boss);
      if (boss.hp === 0) clearStage(true);
    }
  }

  function updateHostiles(dt) {
    const player = game.player;
    game.hostiles = game.hostiles.filter((enemy) => {
      enemy.age += dt;
      if (enemy.type === 'seeker') {
        const target = Math.atan2(player.y - enemy.y, player.x - enemy.x);
        const turn = Math.atan2(Math.sin(target - enemy.angle), Math.cos(target - enemy.angle));
        enemy.angle += clamp(turn, -dt * 3, dt * 3);
      }
      if (enemy.type === 'sweeper') enemy.angle += Math.sin(enemy.age * 4 + enemy.seed) * dt * 2.6;
      enemy.x += Math.cos(enemy.angle) * enemy.speed * dt;
      enemy.y += Math.sin(enemy.angle) * enemy.speed * dt;
      if (enemy.x < -65 || enemy.x > width + 65 || enemy.y < -65 || enemy.y > height + 65 || enemy.age > 22) return false;
      const hit = overlap(player, enemy);
      if ((game.pulse && distance(game.pulse, enemy) < game.pulse.radius + enemy.radius) || (hit && game.shield > 0)) {
        const points = enemy.type === 'bolt' ? 20 : 75;
        game.score += points;
        emit('burst', enemy, '+' + points);
        return false;
      }
      if (hit && game.immunity === 0) {
        damage(enemy);
        return false;
      }
      return true;
    });
    if (game.boss && overlap(player, game.boss) && game.shield === 0 && game.immunity === 0) damage(player);
  }

  function damage(entity) {
    game.hull -= 1;
    game.combo = 0;
    game.comboTime = 0;
    game.immunity = RULES.immunity;
    emit('hit', entity);
  }

  function updateOrbs(dt, stage) {
    game.orbIn -= dt;
    if (game.orbIn <= 0 && game.orbs.length < 4) {
      game.orbs.push({ x: 65 + random() * (width - 130), y: 270 + random() * 350, radius: 12, life: 9 });
      game.orbIn = stage.orb;
    }
    game.orbs = game.orbs.filter((orb) => {
      orb.life -= dt;
      if (orb.life <= 0) return false;
      if (!overlap(game.player, orb)) return true;
      game.combo = Math.min(5, game.combo + 1);
      game.comboTime = RULES.comboWindow;
      const points = RULES.orbScore * game.combo;
      game.score += points;
      const wasFull = game.charge === RULES.charge;
      game.charge = Math.min(RULES.charge, game.charge + 1);
      emit('orb', orb, '+' + points + (game.combo > 1 ? '  ×' + game.combo : ''));
      if (!wasFull && game.charge === RULES.charge) emit('charged');
      return false;
    });
  }

  function step(dt, input = {}) {
    if (game.phase !== 'playing' || dt <= 0) return;
    game.tick += 1;
    if (game.transition > 0) {
      game.transition -= dt;
      if (game.transition <= 0) advance();
      return;
    }
    const stage = STAGES[game.level];
    game.elapsed += dt;
    game.remaining = Math.max(0, game.remaining - dt);
    game.immunity = Math.max(0, game.immunity - dt);
    game.shield = Math.max(0, game.shield - dt);
    game.comboTime = Math.max(0, game.comboTime - dt);
    if (game.comboTime === 0) game.combo = 0;
    movePlayer(dt, input);
    game.spawnIn -= dt;
    if (game.spawnIn <= 0) {
      spawn(stage);
      game.spawnIn = stage.spawn;
    }
    updateBoss(dt);
    updatePulse(dt);
    if (game.transition > 0) return;
    updateHostiles(dt);
    if (game.pulse?.radius === RULES.shockRadius) game.pulse = null;
    if (game.hull === 0) {
      finish('gameover');
      return;
    }
    updateOrbs(dt, stage);
    if (game.remaining === 0) clearStage();
  }

  return { game, action, step };
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  check('initialState', 'Ready until a run begins, with a fresh hull and zero ticks on start.', () => {
    const { game, action } = createGame();
    return game.phase === 'title' && action('start') && game.phase === 'playing' && game.hull === RULES.hull && game.tick === 0;
  });
  check('movementAndPause', 'Live movement updates position and tick. Pausing freezes both.', () => {
    const { game, action, step } = createGame();
    action('start');
    step(0.03, { x: 1 });
    action('pause');
    step(0.03, { x: -1 });
    return game.tick === 1 && game.player.x > width / 2 && action('resume');
  });
  check('orbCombo', 'Consecutive pickups build a score multiplier and fill the super meter.', () => {
    const { game, action, step } = createGame();
    action('start');
    let expectedScore = 0;
    for (let index = 0; index < RULES.charge; index += 1) {
      game.orbs.push({ ...game.player, life: 2 });
      step(0.01);
      expectedScore += RULES.orbScore * Math.min(5, index + 1);
    }
    return game.charge === RULES.charge && game.score === expectedScore;
  });
  check('bossShockwave', 'The super consumes charge, protects the ship and clears a boss on its final hit.', () => {
    const { game, action, step } = createGame();
    game.selected = STAGES.findIndex((stage) => stage.boss);
    action('start');
    game.player.y = game.boss.y;
    game.boss.hp = 1;
    game.charge = RULES.charge;
    action('super');
    step(0.03);
    return game.charge === 0 && game.shield > 0 && !game.boss && game.score >= 900;
  });
  check('stageProgression', 'A timed clear advances the run. Surviving the final boss ends in victory.', () => {
    const { game, action, step } = createGame();
    action('start');
    game.remaining = 0.01;
    step(0.03);
    for (let index = 0; index < 60; index += 1) step(0.03);
    if (game.level !== 1 || game.score !== RULES.stageScore) return false;
    while (game.level < STAGES.length - 1) action('next_level');
    game.remaining = 0.01;
    step(0.03);
    for (let index = 0; index < 60; index += 1) step(0.03);
    return game.phase === 'victory';
  });
  check('lossAndRestart', 'A lethal collision ends the run. Retry resets score, hull and ticks.', () => {
    const { game, action, step } = createGame();
    action('start');
    Object.assign(game, { immunity: 0, hull: 1, score: 325 });
    game.hostiles.push({ ...game.player, type: 'bolt', angle: 0, speed: 0, age: 0 });
    step(0.03);
    return game.phase === 'gameover' && action('restart') && game.score === 0 && game.tick === 0 && game.hull === RULES.hull;
  });
  return checks;
}
