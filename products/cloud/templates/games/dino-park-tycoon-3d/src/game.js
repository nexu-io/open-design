import { HABITATS, LEVELS, RULES, TRAILS } from './config.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const distance = (player, [x, z]) => Math.hypot(player.x - x, player.z - z);

export function createRun(levelIndex = 0, phase = 'title') {
  const level = LEVELS[levelIndex];
  return {
    phase, levelIndex, level, tick: 0, elapsed: 0, remaining: level.time,
    player: { x: RULES.spawn[0], z: RULES.spawn[1], facing: Math.PI, moving: false },
    coins: 0, supplies: 0, score: 0, combo: 0, comboTime: 0, steps: 0,
    ranks: HABITATS.map(() => 0), hold: 0, income: RULES.incomePeriod,
    resources: TRAILS.map((position, index) => ({
      position, type: (index + Math.floor(index / 4) + level.seed) % 3 === 0 ? 'supplies' : 'coins',
      value: (index + level.seed) % 7 === 0 ? 2 : 1, delay: 0,
    })),
  };
}

export function objective(run) {
  const index = run.level.plan[run.steps];
  if (index === undefined) return null;
  const [coins, supplies] = run.level.bills[run.steps];
  return {
    index, habitat: HABITATS[index], coins, supplies,
    upgrade: run.ranks[index] > 0, affordable: run.coins >= coins && run.supplies >= supplies,
  };
}

export function movePlayer(player, direction, dt) {
  const length = Math.hypot(direction.x, direction.z);
  player.moving = length > 0.04;
  if (!player.moving) return;
  const stride = RULES.speed * dt / Math.max(1, length);
  const x = player.x + direction.x * stride;
  const z = player.z + direction.z * stride;
  const edge = Math.max(1, Math.hypot(x / RULES.islandX, z / RULES.islandZ));
  player.x = x / edge;
  player.z = z / edge;
  player.facing = Math.atan2(direction.x, direction.z);
}

export function stepRun(run, direction, dt) {
  if (run.phase !== 'playing' || dt <= 0) return [];
  const events = [];
  run.tick += 1;
  run.elapsed += dt;
  run.remaining = Math.max(0, run.remaining - dt);
  if (!run.remaining) {
    run.phase = 'gameover';
    run.player.moving = false;
    return [{ type: 'loss' }];
  }

  movePlayer(run.player, direction, dt);
  run.comboTime = Math.max(0, run.comboTime - dt);
  if (!run.comboTime) run.combo = 0;

  for (const resource of run.resources) {
    resource.delay = Math.max(0, resource.delay - dt);
    if (resource.delay || distance(run.player, resource.position) > RULES.pickupRadius) continue;
    run[resource.type] += resource.value;
    run.combo = Math.min(8, run.combo + 1);
    run.comboTime = RULES.comboWindow;
    run.score += resource.value * (10 + (run.combo - 1) * 4);
    resource.delay = RULES.resourceRespawn;
    events.push({ type: resource.type, position: resource.position, value: resource.value, combo: run.combo });
  }

  const dinosaurs = run.ranks.filter(Boolean).length;
  if (dinosaurs) {
    run.income -= dt;
    if (run.income <= 0) {
      run.coins += dinosaurs + run.ranks.filter(rank => rank > 1).length;
      run.supplies += dinosaurs;
      run.income += RULES.incomePeriod;
      events.push({ type: 'income', position: [run.player.x, run.player.z] });
    }
  }

  const target = objective(run);
  const atPad = distance(run.player, target.habitat.position) <= RULES.padRadius;
  run.hold = atPad && target.affordable ? run.hold + dt : 0;
  if (run.hold < RULES.buildHold) return events;

  run.coins -= target.coins;
  run.supplies -= target.supplies;
  run.hold = 0;
  run.ranks[target.index] += 1;
  run.steps += 1;
  run.score += target.upgrade ? 450 : 300;
  events.push({ type: target.upgrade ? 'upgrade' : 'hatch', position: target.habitat.home, habitat: target.habitat });
  if (run.steps === run.level.plan.length) {
    run.score += Math.floor(run.remaining) * 10;
    run.phase = 'victory';
    run.player.moving = false;
    events.push({ type: 'win' });
  }
  return events;
}

export function selfTests() {
  const results = {};
  const check = (name, detail, test) => {
    try { results[name] = { pass: Boolean(test()), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  };
  const idle = { x: 0, z: 0 };
  check('stage_plans', 'Ten stages define valid habitats and positive coin and supply costs.', () =>
    LEVELS.length === 10 && LEVELS.every(level => level.plan.length === level.bills.length &&
      level.plan.every(i => HABITATS[i]) &&
      level.bills.every(bill => bill.length === 2 && bill.every(cost => Number.isInteger(cost) && cost > 0))));
  check('movement_bounds', 'Movement advances and stops at the shoreline.', () => {
    const run = createRun();
    movePlayer(run.player, { x: 1, z: 0 }, 8);
    return run.player.x > 0 && Math.hypot(run.player.x / RULES.islandX, run.player.z / RULES.islandZ) <= 1.00001;
  });
  check('resource_collection', 'A pickup awards stock and score once before respawning.', () => {
    const run = createRun(0, 'playing');
    const resource = run.resources[0];
    [run.player.x, run.player.z] = resource.position;
    stepRun(run, idle, 0.02);
    stepRun(run, idle, 0.02);
    return run[resource.type] === resource.value && run.score > 0 && resource.delay > 0;
  });
  check('economy', 'Pads require payment and hatchlings produce income.', () => {
    const run = createRun(0, 'playing');
    const target = objective(run);
    [run.player.x, run.player.z] = target.habitat.position;
    stepRun(run, idle, RULES.buildHold);
    if (run.steps) return false;
    run.coins = target.coins;
    run.supplies = target.supplies;
    stepRun(run, idle, RULES.buildHold);
    run.income = 0.01;
    stepRun(run, idle, 0.02);
    return run.steps === 1 && run.ranks[0] === 1 && run.coins === 1 && run.supplies === 1;
  });
  check('victory', 'Each of the ten build plans awards victory when completed.', () => LEVELS.every((level, index) => {
    const run = createRun(index, 'playing');
    for (const habitat of level.plan) {
      const target = objective(run);
      if (target?.index !== habitat) return false;
      [run.player.x, run.player.z] = target.habitat.position;
      run.coins = target.coins;
      run.supplies = target.supplies;
      stepRun(run, idle, RULES.buildHold);
    }
    return run.phase === 'victory' && run.steps === level.plan.length && run.score > 0;
  }));
  check('pause_and_loss', 'The clock and tick freeze on pause and stop after a timeout.', () => {
    const run = createRun(0, 'paused');
    stepRun(run, idle, 1);
    if (run.tick !== 0 || run.remaining !== run.level.time) return false;
    run.phase = 'playing';
    run.remaining = 0.01;
    stepRun(run, idle, 0.02);
    stepRun(run, idle, 0.02);
    return run.phase === 'gameover' && run.tick === 1;
  });
  return results;
}
