import { LEVELS, RULES, VIEW } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const approach = (value, target, delta) => value + clamp(target - value, -delta, delta);

export function createGame() {
  const game = {};
  loadStage(game, 0, 'ready');
  return game;
}

export function loadStage(game, index, phase = 'playing', score = 0) {
  const stage = LEVELS[index];
  const ground = stage.ground.map(([x, end, y]) => ({ x, end, y, ground: true }));
  const branches = stage.branches.map(([x, y, width]) => ({ x, y, end: x + width }));
  const floorAt = (x, branch) => branch === undefined
    ? ground.find(tile => x >= tile.x && x <= tile.end)
    : branches[branch];
  const foes = stage.foes.map(([x, kind, branch], id) => {
    const tile = floorAt(x, branch);
    return {
      x, y: tile.y, floor: tile.y, kind, id, direction: id % 2 ? 1 : -1, alive: true,
      left: Math.min(x, Math.max(tile.x + 20, x - 88)),
      right: Math.max(x, Math.min(tile.end - 20, x + 88)),
    };
  });
  const props = stage.props.map(([x, kind, branch]) => {
    const y = floorAt(x, branch).y;
    return { x, y, homeX: x, homeY: y, kind, mode: 'idle', vx: 0, vy: 0, angle: 0 };
  });
  const nuts = stage.nuts.flatMap(([x, y, count, spacing, arch]) =>
    Array.from({ length: count }, (_, i) => ({
      x: x + i * spacing, y: y - Math.sin(Math.PI * i / Math.max(1, count - 1)) * arch, taken: false,
    })));
  const exit = { x: ground.at(-1).end - 85, y: ground.at(-1).y };

  Object.assign(game, {
    stage, index, phase, ground, branches, platforms: [...ground, ...branches],
    foes, props, nuts, exit, width: ground.at(-1).end, checkpoint: ground[0],
    player: {
      x: 100, y: ground[0].y, vx: 0, vy: 0, facing: 1, grounded: true,
      health: RULES.health, held: null, invincible: 0, coyote: RULES.coyote, buffer: 0,
    },
    score, entryScore: score, collected: 0, defeated: 0, combo: 0, comboTime: 0,
    tick: game.tick ?? 0, time: 0, camera: 0, events: [], exitHint: 0,
  });
}

export function controlGame(game, action, index = game.index) {
  switch (action) {
    case 'start':
      if (game.phase === 'ready') loadStage(game, index);
      else if (game.phase === 'loss' || game.phase === 'win') loadStage(game, index);
      break;
    case 'restart':
      loadStage(game, game.index, 'playing', game.entryScore);
      break;
    case 'pause':
      if (game.phase === 'playing') game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase === 'paused') game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase === 'win' && game.index < LEVELS.length - 1) {
        loadStage(game, game.index + 1, 'playing', game.score);
      }
      break;
    case 'title':
      loadStage(game, index, 'ready');
      break;
    default:
      return false;
  }
  return true;
}

function emit(game, type, x, y, label) {
  game.events.push({ type, x, y, label });
}

function landing(platforms, x, from, to, margin) {
  if (from > to) return null;
  let surface = null;
  for (const tile of platforms) {
    if (x + margin <= tile.x || x - margin >= tile.end || from > tile.y || to < tile.y) continue;
    if (!surface || tile.y < surface.y) surface = tile;
  }
  return surface;
}

export function nearbyProp(game) {
  const player = game.player;
  let closest = null;
  let distance = RULES.pickup;
  for (const prop of game.props) {
    if (prop.mode !== 'idle') continue;
    const gap = Math.hypot(player.x - prop.x, player.y - prop.y);
    if (gap >= distance) continue;
    distance = gap;
    closest = prop;
  }
  return closest;
}

function handleProp(game, input) {
  const player = game.player;
  if ((input.interact || input.throw) && player.held) {
    const prop = player.held;
    prop.mode = 'thrown';
    prop.x = player.x + 17 * player.facing;
    prop.y = player.y - 41;
    prop.vx = RULES.throwSpeed * player.facing;
    prop.vy = -115;
    prop.angle = 0;
    player.held = null;
    emit(game, 'throw', prop.x, prop.y);
  } else if ((input.interact || input.pickup) && !player.held) {
    const prop = nearbyProp(game);
    if (!prop) return;
    prop.mode = 'held';
    player.held = prop;
    emit(game, 'pickup', prop.x, prop.y - 16);
  }
}

function movePlayer(game, dt, input) {
  const player = game.player;
  player.invincible = Math.max(0, player.invincible - dt);
  player.buffer = input.jump ? RULES.buffer : Math.max(0, player.buffer - dt);
  player.coyote = player.grounded ? RULES.coyote : Math.max(0, player.coyote - dt);
  const axis = (Number(Boolean(input.right)) - Number(Boolean(input.left)));
  if (axis) player.facing = axis;
  player.vx = approach(player.vx, axis * RULES.speed, RULES.accel * dt);
  if (player.buffer && player.coyote) {
    player.vy = -RULES.jump;
    player.coyote = 0;
    player.buffer = 0;
    player.grounded = false;
    emit(game, 'jump', player.x, player.y);
  }
  if (input.cutJump && player.vy < -235) player.vy = -235;

  const previousY = player.y;
  player.x = clamp(player.x + player.vx * dt, 17, game.width - 17);
  player.y += (player.vy += RULES.gravity * dt) * dt;
  const surface = landing(game.platforms, player.x, previousY, player.y, 12);
  if (surface) {
    if (!player.grounded && player.vy > 295) emit(game, 'land', player.x, surface.y);
    player.y = surface.y;
    player.vy = 0;
    if (surface.ground && player.x > surface.x + 30 && player.x < surface.end - 30) {
      game.checkpoint = surface;
    }
  }
  player.grounded = Boolean(surface);
}

function awardFoe(game, foe) {
  foe.alive = false;
  game.defeated += 1;
  game.combo = game.comboTime > 0 ? game.combo + 1 : 1;
  game.comboTime = 3;
  const award = RULES.foePoints * Math.min(4, game.combo);
  game.score += award;
  const label = game.combo > 1 ? `+${award}  ×${game.combo} COMBO` : `+${award}`;
  emit(game, 'hit', foe.x, foe.y - 25, label);
}

function moveProps(game, dt) {
  for (const prop of game.props) {
    if (prop.mode === 'returning') {
      prop.delay -= dt;
      if (prop.delay <= 0) {
        Object.assign(prop, { mode: 'idle', x: prop.homeX, y: prop.homeY, angle: 0 });
        emit(game, 'respawn', prop.x, prop.y - 17);
      }
      continue;
    }
    if (prop.mode !== 'thrown') continue;
    const previousY = prop.y;
    prop.x += prop.vx * dt;
    prop.y += (prop.vy += RULES.gravity * 0.51 * dt) * dt;
    prop.angle += Math.sign(prop.vx) * 10 * dt;
    for (const foe of game.foes) {
      if (foe.alive && Math.abs(prop.x - foe.x) < 32 && Math.abs(prop.y - foe.y + 12) < 27) {
        awardFoe(game, foe);
      }
    }
    const surface = landing(game.platforms, prop.x, previousY, prop.y, 9);
    if (surface) {
      Object.assign(prop, { mode: 'idle', y: surface.y, vx: 0, vy: 0, angle: 0 });
      emit(game, 'land', prop.x, prop.y);
    } else if (prop.y > VIEW.height + 64 || prop.x < 0 || prop.x > game.width) {
      Object.assign(prop, { mode: 'returning', delay: 0.65 });
    }
  }
}

function moveFoes(game, dt) {
  game.foes.forEach(foe => {
    if (!foe.alive) return;
    const speed = { beetle: 64, hopper: 94, hornet: 112 }[foe.kind] + game.index * 2;
    foe.x = clamp(foe.x + foe.direction * speed * dt, foe.left, foe.right);
    if (foe.x === foe.left) foe.direction = 1;
    if (foe.x === foe.right) foe.direction = -1;
    const cycle = game.time * 2.6 + foe.id * 1.4;
    const lift = foe.kind === 'hopper' ? Math.max(0, Math.sin(cycle)) * 54 : 0;
    foe.y = foe.floor - (foe.kind === 'hornet' ? 47 + Math.sin(cycle) * 18 : lift);
  });
}

function hurt(game, fall, source) {
  const player = game.player;
  player.health = Math.max(0, player.health - 1);
  emit(game, 'hurt', player.x, Math.min(player.y - 20, VIEW.height - 28));
  if (!player.health) {
    game.phase = 'loss';
    emit(game, 'loss', player.x, player.y);
    return;
  }
  player.invincible = 1.45;
  if (fall) {
    player.x = Math.max(100, game.checkpoint.x + 38);
    player.y = game.checkpoint.y;
    player.vx = 0;
    player.vy = 0;
    player.grounded = true;
    game.camera = clamp(player.x - 305, 0, game.width - VIEW.width);
  } else {
    player.vx = player.x < source ? -235 : 235;
    player.vy = -260;
    player.grounded = false;
    player.coyote = 0;
  }
}

export function stepGame(game, dt, input = {}) {
  if (game.phase !== 'playing') return;
  game.tick += 1;
  game.time += dt;
  game.comboTime = Math.max(0, game.comboTime - dt);
  game.exitHint = Math.max(0, game.exitHint - dt);
  movePlayer(game, dt, input);
  handleProp(game, input);
  moveFoes(game, dt);
  moveProps(game, dt);

  const player = game.player;
  if (player.y > VIEW.height + 84) {
    hurt(game, true);
    if (game.phase === 'loss') return;
  }
  const threat = game.foes.find(foe => foe.alive && Math.abs(foe.x - player.x) < 25 &&
    Math.abs(foe.y - player.y + 6) < 30);
  if (threat && !player.invincible) {
    hurt(game, false, threat.x);
    if (game.phase === 'loss') return;
  }

  for (const nut of game.nuts) {
    if (nut.taken || Math.hypot(player.x - nut.x, player.y - 22 - nut.y) > 27) continue;
    nut.taken = true;
    game.collected += 1;
    game.score += RULES.nutPoints;
    emit(game, 'nut', nut.x, nut.y, `+${RULES.nutPoints}`);
  }

  if (Math.abs(player.x - game.exit.x) < 31 && Math.abs(player.y - game.exit.y) < 34) {
    if (game.collected >= game.stage.quota) {
      game.phase = 'win';
      game.score += RULES.clearPoints;
      emit(game, 'win', game.exit.x, game.exit.y - 53);
    } else {
      game.exitHint = 0.65;
    }
  }

  const cameraTarget = clamp(player.x - 315, 0, game.width - VIEW.width);
  game.camera += (cameraTarget - game.camera) * Math.min(1, dt * 6);
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      const game = createGame();
      controlGame(game, 'start');
      checks[name] = { pass: Boolean(test(game)), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  check('movementAndJump', 'Movement advances the player and a grounded jump lifts off.', game => {
    stepGame(game, RULES.step, { right: true });
    stepGame(game, RULES.step, { right: true, jump: true });
    return game.player.x > 100 && game.player.y < game.ground[0].y && game.tick === 2;
  });
  check('pickupAndThrow', 'A lifted crate can strike a beetle and award points.', game => {
    const foe = game.foes[0];
    game.player.x = game.props[0].x;
    stepGame(game, RULES.step, { pickup: true });
    if (!game.player.held) return false;
    stepGame(game, RULES.step, { throw: true });
    for (let frame = 0; frame < 55; frame++) stepGame(game, RULES.step);
    return !game.player.held && !foe.alive && game.score === RULES.foePoints;
  });
  check('collectOnce', 'A nut increases the score and count only once.', game => {
    const nut = game.nuts[0];
    game.player.x = nut.x;
    game.player.y = nut.y + 22;
    stepGame(game, RULES.step);
    stepGame(game, RULES.step);
    return nut.taken && game.collected === 1 && game.score === RULES.nutPoints;
  });
  check('quotaAndWin', 'The gate checks the nut quota before granting a clear bonus.', game => {
    Object.assign(game.player, game.exit);
    stepGame(game, RULES.step);
    if (game.phase !== 'playing' || game.exitHint <= 0) return false;
    game.collected = game.stage.quota;
    stepGame(game, RULES.step);
    return game.phase === 'win' && game.score === RULES.clearPoints;
  });
  check('progression', 'Next stage carries score forward and restores health.', game => {
    game.collected = game.stage.quota;
    Object.assign(game.player, game.exit, { health: 1 });
    stepGame(game, RULES.step);
    controlGame(game, 'next_level');
    return game.index === 1 && game.phase === 'playing' &&
      game.entryScore === RULES.clearPoints && game.player.health === RULES.health;
  });
  check('lossAndRestart', 'Falling removes hearts, ends the run, then restarts the selected stage.', game => {
    for (let attempt = 0; attempt < RULES.health; attempt++) {
      game.player.y = VIEW.height + 100;
      stepGame(game, RULES.step);
    }
    if (game.phase !== 'loss' || game.player.health !== 0) return false;
    controlGame(game, 'restart');
    return game.phase === 'playing' && game.player.health === RULES.health && game.collected === 0;
  });
  check('pauseFreezesTick', 'Simulation ticks stop during pause and resume on the next step.', game => {
    controlGame(game, 'pause');
    stepGame(game, RULES.step);
    if (game.tick !== 0) return false;
    controlGame(game, 'resume');
    stepGame(game, RULES.step);
    return game.tick === 1;
  });
  return checks;
}
