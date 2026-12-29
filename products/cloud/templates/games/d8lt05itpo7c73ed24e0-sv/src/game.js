import { FIELD, FLIGHT, FORMATIONS, RULES, STAGES } from './config.js';

export function createGame() {
  const game = { phase: 'title', selection: 0, events: [] };
  buildRun(game);
  return game;
}

function cue(game, type, data = {}) {
  game.events.push({ type, ...data });
}

function buildRun(game) {
  Object.assign(game, {
    level: game.selection < STAGES.length ? game.selection : 0,
    endless: game.selection === STAGES.length,
    player: { x: FLIGHT.x, y: FLIGHT.startY, vy: 0 },
    distance: 0, time: 0, tick: 0, bonus: 0, score: 0,
    combo: 0, comboTime: 0, picked: 0, held: false,
    gates: [], nextGate: RULES.firstGate, finish: 0, sectorStart: 0, upcomingFinish: null,
  });
  game.events.length = 0;
  game.finish = addCourse(game, game.level);
  game.speed = STAGES[game.level].speed;
}

function addCourse(game, level) {
  const stage = STAGES[level];
  for (const name of stage.gates) {
    const { span, floor, roof, trail } = FORMATIONS[name];
    const x = game.nextGate;
    const spikes = [];
    for (const [side, shape] of [['floor', floor], ['roof', roof]]) {
      if (!shape) continue;
      const [height, width, shift = 0] = shape;
      const count = Math.round(width / 31);
      const tooth = width / count;
      for (let i = 0; i < count; i++) {
        spikes.push({ side, h: height * (i % 2 === 0 ? 1 : 0.87), w: tooth, x: x + shift - width / 2 + i * tooth });
      }
    }
    game.gates.push({ x, spikes, pickups: trail.map(([offset, y, prism]) => ({ x: x + offset, y, prism, taken: false })) });
    game.nextGate += span;
  }
  return game.nextGate - 48;
}

export function selectCourse(game, selection) {
  if (game.phase !== 'title' || !Number.isInteger(selection) || selection < 0 || selection > STAGES.length) return false;
  game.selection = selection;
  buildRun(game);
  return true;
}

export function act(game, action) {
  switch (action) {
    case 'start':
      if (game.phase !== 'title') return false;
      break;
    case 'restart':
      break;
    case 'next_level':
      if (game.phase !== 'victory' || game.selection >= STAGES.length - 1) return false;
      game.selection++;
      break;
    case 'menu':
      buildRun(game);
      game.phase = 'title';
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.held = false;
      game.phase = 'paused';
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      return true;
    case 'press':
      if (game.phase === 'title') act(game, 'start');
      if (game.phase !== 'playing') return false;
      game.held = true;
      return true;
    case 'release':
      game.held = false;
      return true;
    default:
      return false;
  }
  buildRun(game);
  game.phase = 'playing';
  cue(game, 'launch');
  return true;
}

function hitsSpike(player, spike, distance) {
  const left = spike.x - distance;
  const right = left + spike.w;
  const reach = FLIGHT.radius - 2;
  if (player.x + reach <= left || player.x - reach >= right) return false;
  const base = spike.side === 'floor' ? FIELD.floor : FIELD.ceiling;
  const mid = left + spike.w / 2;
  const nearest = Math.max(player.x - reach, Math.min(mid, player.x + reach));
  const height = spike.h * (1 - Math.abs(nearest - mid) / (spike.w / 2));
  return spike.side === 'floor' ? player.y + reach >= base - height : player.y - reach <= base + height;
}

export function step(game, dt) {
  if (game.phase !== 'playing' || dt <= 0) return;
  const player = game.player;
  const stage = STAGES[game.endless ? 0 : game.level];
  game.tick++;
  game.time += dt;
  game.speed = Math.min(480, stage.speed + game.time * (game.endless ? 3.2 : stage.ramp));
  game.distance += game.speed * dt;
  game.score = Math.floor(game.distance / 12) + game.bonus;
  game.comboTime -= dt;
  if (game.comboTime <= 0) game.combo = 0;

  player.vy += (game.held ? -FLIGHT.rise : FLIGHT.fall) * dt;
  player.vy = Math.max(-FLIGHT.maxSpeed, Math.min(FLIGHT.maxSpeed, player.vy));
  player.y += player.vy * dt;
  if (player.y < FIELD.ceiling + FLIGHT.radius) {
    player.y = FIELD.ceiling + FLIGHT.radius;
    player.vy = Math.max(0, player.vy);
  }

  game.gates = game.gates.filter(gate => gate.x >= game.distance - 125);
  const nearby = game.gates.filter(gate => Math.abs(gate.x - game.distance - player.x) < 145);
  if (player.y + FLIGHT.radius >= FIELD.floor || nearby.some(gate => gate.spikes.some(spike => hitsSpike(player, spike, game.distance)))) {
    player.y = Math.min(player.y, FIELD.floor - FLIGHT.radius);
    game.phase = 'gameover';
    game.held = false;
    cue(game, 'crash', { x: player.x, y: player.y });
    return;
  }

  for (const gate of nearby) {
    for (const pickup of gate.pickups) {
      const x = pickup.x - game.distance;
      if (pickup.taken || Math.hypot(x - player.x, pickup.y - player.y) > FLIGHT.radius + 9) continue;
      pickup.taken = true;
      game.combo++;
      game.picked++;
      game.comboTime = RULES.comboTime;
      const points = (pickup.prism ? RULES.prism : RULES.coin) * Math.min(4, 1 + Math.floor((game.combo - 1) / 3));
      game.bonus += points;
      game.score += points;
      cue(game, 'pickup', { x, y: pickup.y, prism: pickup.prism, points, combo: game.combo });
    }
  }

  if (game.endless && game.upcomingFinish === null && game.finish - game.distance < FIELD.width * 1.5) {
    game.upcomingFinish = addCourse(game, (game.level + 1) % STAGES.length);
  }
  if (game.endless && player.x + game.distance >= game.finish) {
    game.level = (game.level + 1) % STAGES.length;
    game.sectorStart = game.finish - player.x;
    game.finish = game.upcomingFinish;
    game.upcomingFinish = null;
  }
  if (!game.endless && player.x + game.distance >= game.finish) {
    game.phase = 'victory';
    game.held = false;
    cue(game, 'clear', { x: player.x, y: player.y });
  }
}

export function progress(game) {
  return Math.min(1, (game.distance - game.sectorStart) / (game.finish - FLIGHT.x - game.sectorStart));
}

export function selfTests() {
  const tests = {};
  function check(name, detail, scenario) {
    try {
      tests[name] = { pass: Boolean(scenario(createGame())), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: String(error) };
    }
  }
  check('input', 'Holding raises the cube and release applies gravity.', game => {
    act(game, 'press');
    step(game, RULES.step);
    const rise = game.player.vy;
    act(game, 'release');
    step(game, RULES.step);
    return rise < 0 && game.player.vy > rise;
  });
  check('pause', 'A paused course advances only after resume.', game => {
    act(game, 'start');
    step(game, RULES.step);
    act(game, 'pause');
    const tick = game.tick;
    step(game, RULES.step);
    if (game.tick !== tick) return false;
    act(game, 'resume');
    step(game, RULES.step);
    return game.tick === tick + 1;
  });
  check('pickup', 'A collected coin adds score and combo only once.', game => {
    act(game, 'start');
    const coin = { x: game.player.x + 2, y: game.player.y };
    game.gates = [{ x: coin.x, spikes: [], pickups: [coin] }];
    step(game, RULES.step);
    step(game, RULES.step);
    return coin.taken && game.bonus === RULES.coin && game.combo === 1;
  });
  check('ground', 'Ground contact ends the run.', game => {
    act(game, 'start');
    game.player.y = FIELD.floor - FLIGHT.radius;
    step(game, RULES.step);
    return game.phase === 'gameover';
  });
  check('spikes', 'A triangular spike ends the run above the ground.', game => {
    act(game, 'start');
    const x = game.player.x;
    game.gates = [{ x, pickups: [], spikes: [{ x: x - 14, w: 32, h: 170, side: 'floor' }] }];
    game.player.y = FIELD.floor - 140;
    step(game, RULES.step);
    return game.phase === 'gameover';
  });
  check('finish', 'Crossing a goal clears the stage and unlocks the next run.', game => {
    act(game, 'start');
    game.distance = game.finish - game.player.x - 1;
    step(game, RULES.step);
    const cleared = game.phase === 'victory';
    act(game, 'next_level');
    return cleared && game.level === 1 && game.phase === 'playing' && game.tick === 0;
  });
  check('endless', 'Endless extends its course and restart resets the run.', game => {
    selectCourse(game, STAGES.length);
    act(game, 'start');
    const firstFinish = game.finish;
    game.distance = firstFinish - 400;
    step(game, RULES.step);
    const prefetched = game.upcomingFinish > firstFinish && game.level === 0;
    game.distance = firstFinish - game.player.x;
    step(game, RULES.step);
    const extended = prefetched && game.finish > firstFinish && game.level === 1 && game.phase === 'playing';
    act(game, 'restart');
    return extended && game.endless && game.tick === 0 && game.score === 0;
  });
  return tests;
}
