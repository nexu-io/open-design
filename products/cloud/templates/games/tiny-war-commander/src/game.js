import { FIELD, LEVELS, MODES, RULES, UNITS } from './config.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const angleTo = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
const formationAngle = 2.399963;

function move(unit, target, speed, dt) {
  const length = distance(unit, target);
  unit.moving = length > 0.08;
  if (!unit.moving) return;
  const step = Math.min(speed * dt, length) / length;
  unit.heading = angleTo(unit, target);
  unit.x += (target.x - unit.x) * step;
  unit.z += (target.z - unit.z) * step;
}

export function createGame(level = 0, mode = 'campaign') {
  const game = {
    level, mode, phase: 'title', result: null, tick: 0, time: 0, score: 0, combo: 0,
    lastCapture: -Infinity, nextId: 0, units: [], flags: [], supplies: [], events: [], target: null,
    shots: 0, recruits: 0, captureCount: 0,
  };
  const layout = LEVELS[level];
  game.player = addUnit(game, 'commander', 'blue', 0, FIELD.startZ);
  layout.start.forEach((type, i) => {
    const spot = formationSpot(game.player, i);
    addUnit(game, type, 'blue', spot.x, spot.z);
  });
  game.flags = layout.flags.map((point, i) => {
    const base = { x: point.x, z: point.z, index: i, captured: false, progress: 0, pressure: 0 };
    const types = [
      ...Array(point.infantry).fill('infantry'),
      ...Array(point.jeeps).fill('jeep'),
      ...Array(point.tanks).fill('tank'),
    ];
    types.forEach((type, j) => {
      const angle = j * Math.PI * 2 / types.length + i * 0.7;
      const radius = 1.05 + (j % 2) * 0.65;
      addUnit(game, type, 'red', base.x + Math.cos(angle) * radius, base.z + Math.sin(angle) * radius, base);
    });
    return base;
  });
  game.supplies = layout.supplies.map(supply => ({ ...supply, used: false }));
  return game;
}

function addUnit(game, type, team, x, z, base = null) {
  const stats = UNITS[type];
  const hp = stats.hp * (team === 'red' ? MODES[game.mode].enemyHealth : 1);
  const unit = {
    id: game.nextId++, type, team, x, z, home: { x, z }, base, hp, maxHp: hp,
    heading: team === 'blue' ? Math.PI : 0, moving: false, cooldown: 0, recoil: 0,
  };
  game.units.push(unit);
  return unit;
}

function formationSpot(player, index) {
  const radius = 0.85 + Math.sqrt(index) * 0.58;
  return {
    x: clamp(player.x + Math.sin(index * formationAngle + 1) * radius, -FIELD.x, FIELD.x),
    z: clamp(player.z + Math.cos(index * formationAngle + 1) * radius, -FIELD.z, FIELD.z),
  };
}

export function setTarget(game, x, z) {
  if (game.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
  game.target = { x: clamp(x, -FIELD.x, FIELD.x), z: clamp(z, -FIELD.z, FIELD.z) };
  return true;
}

function recruit(game) {
  for (const supply of game.supplies) {
    if (supply.used || distance(game.player, supply) > 1.6) continue;
    supply.used = true;
    let squadSize = game.units.filter(unit => unit.team === 'blue' && unit.hp > 0).length;
    let added = 0;
    for (const type of supply.units) {
      if (squadSize >= RULES.maxSquad) break;
      const spot = formationSpot(game.player, squadSize - 1);
      addUnit(game, type, 'blue', spot.x, spot.z);
      squadSize += 1;
      added += 1;
    }
    for (const unit of game.units) {
      if (unit.team === 'blue' && unit.hp > 0) unit.hp = Math.min(unit.maxHp, unit.hp + unit.maxHp * 0.38);
    }
    game.recruits += added;
    game.score += added * 25;
    game.events.push({ kind: 'recruit', x: supply.x, z: supply.z, text: added ? '+' + added + ' REINFORCEMENTS' : 'SQUAD RESUPPLIED' });
  }
}

function nearestRival(unit, units, range) {
  let best = null;
  for (const candidate of units) {
    if (candidate.team === unit.team || candidate.hp <= 0) continue;
    const gap = distance(unit, candidate);
    if (gap < range) {
      best = candidate;
      range = gap;
    }
  }
  return best;
}

function fire(game, unit, target) {
  const stats = UNITS[unit.type];
  const damage = stats.damage * (unit.team === 'red' ? MODES[game.mode].enemyDamage : 1);
  unit.cooldown = stats.rate;
  unit.recoil = 1;
  target.hp = Math.max(0, target.hp - damage);
  game.events.push({ kind: 'shot', team: unit.team, type: unit.type, x: unit.x, z: unit.z, toX: target.x, toZ: target.z });
  if (unit.team === 'blue') game.shots += 1;
  if (target.hp > 0) return;
  game.events.push({ kind: 'down', team: target.team, x: target.x, z: target.z });
  if (target.team === 'red') game.score += Math.round(30 * UNITS[target.type].weight * MODES[game.mode].score);
}

function updateUnits(game, dt) {
  let index = 0;
  for (const unit of game.units) {
    if (unit.hp <= 0) continue;
    unit.cooldown = Math.max(0, unit.cooldown - dt);
    unit.recoil = Math.max(0, unit.recoil - dt * 6);
    const stats = UNITS[unit.type];
    const rival = nearestRival(unit, game.units, stats.range);
    if (unit.team === 'blue') {
      if (unit !== game.player) move(unit, formationSpot(game.player, index++), RULES.speed + 1, dt);
    } else {
      const intruder = nearestRival(unit, game.units, stats.range + 1.25);
      const track = intruder && distance(intruder, unit.base) < 4.5 && !rival;
      move(unit, track ? intruder : rival ? unit : unit.home, 2.45, dt);
    }
    if (!rival) continue;
    unit.heading = angleTo(unit, rival);
    if (!unit.cooldown) fire(game, unit, rival);
  }
  game.units = game.units.filter(unit => unit.hp > 0);
}

function updateFlags(game, dt) {
  for (const flag of game.flags) {
    if (flag.captured) continue;
    let blue = 0;
    let red = 0;
    for (const unit of game.units) {
      if (distance(unit, flag) > FIELD.captureRadius) continue;
      if (unit.team === 'blue') blue += UNITS[unit.type].weight;
      else red += UNITS[unit.type].weight;
    }
    const leading = distance(game.player, flag) < FIELD.captureRadius && blue > red;
    flag.pressure = leading ? 1 : distance(game.player, flag) < FIELD.captureRadius ? -1 : 0;
    flag.progress = clamp(flag.progress + dt * (leading ? 1 / RULES.captureTime : -0.42), 0, 1);
    if (flag.progress < 1) continue;
    flag.captured = true;
    game.captureCount += 1;
    game.combo = game.time - game.lastCapture < RULES.comboWindow ? game.combo + 1 : 1;
    game.lastCapture = game.time;
    const points = Math.round((350 + 125 * (game.combo - 1)) * MODES[game.mode].score);
    game.score += points;
    for (const unit of game.units) {
      if (unit.team === 'blue') unit.hp = Math.min(unit.maxHp, unit.hp + unit.maxHp * RULES.captureHeal);
    }
    game.events.push({ kind: 'capture', x: flag.x, z: flag.z, text: game.combo > 1 ? '+' + points + '  /  ×' + game.combo + ' COMBO' : '+' + points + '  /  FLAG SECURED' });
  }
}

export function stepGame(game, dt) {
  if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
  game.tick += 1;
  game.time += dt;
  game.player.moving = false;
  if (game.target) move(game.player, game.target, RULES.speed, dt);
  recruit(game);
  updateUnits(game, dt);
  if (game.player.hp <= 0) {
    game.phase = 'gameover';
    game.result = 'loss';
    game.events.push({ kind: 'loss' });
    return;
  }
  updateFlags(game, dt);
  if (game.captureCount === game.flags.length) {
    game.phase = 'victory';
    game.result = 'win';
    game.events.push({ kind: 'win' });
  }
}

export function runSimulationTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      const pass = Boolean(test());
      results[name] = { pass, detail };
    } catch (error) {
      results[name] = { pass: false, detail: String(error) };
    }
  }
  const live = () => Object.assign(createGame(), { phase: 'playing' });
  check('stagedLayout', 'Ten distinct fields have spaced objectives and reinforcement drops.', () =>
    LEVELS.length === 10 && new Set(LEVELS.map(level => level.name)).size === 10 &&
    LEVELS.every(level => level.flags.length >= 2 && level.supplies.length >= 2 &&
      [...level.flags, ...level.supplies].every(point => Math.abs(point.x) < FIELD.x && Math.abs(point.z) < FIELD.z)));
  check('movementAndClock', 'Finite drag targets clamp to land and only live steps advance ticks.', () => {
    const game = live();
    if (setTarget(game, NaN, 0)) return false;
    setTarget(game, 100, 100);
    stepGame(game, 0.03);
    game.phase = 'paused';
    stepGame(game, 0.03);
    return game.tick === 1 && game.player.x > 0 && game.target.x === FIELD.x && game.target.z === FIELD.z;
  });
  check('reinforcement', 'A drop adds units and is consumed only once.', () => {
    const game = live();
    const drop = game.supplies[0];
    Object.assign(game.player, { x: drop.x, z: drop.z });
    stepGame(game, 0.03);
    stepGame(game, 0.03);
    return drop.used && game.recruits === drop.units.length && game.events.filter(event => event.kind === 'recruit').length === 1;
  });
  check('combat', 'Squads automatically fire, damage enemies and record shots.', () => {
    const game = live();
    const enemy = game.units.find(unit => unit.team === 'red');
    Object.assign(enemy, { x: game.player.x, z: game.player.z - 1 });
    stepGame(game, 0.03);
    return enemy.hp < enemy.maxHp && game.shots > 0;
  });
  check('captureAndCombo', 'Local superiority captures flags, rewards a combo and triggers victory.', () => {
    const game = live();
    game.units = game.units.filter(unit => unit.team === 'blue');
    for (const flag of game.flags) {
      Object.assign(game.player, { x: flag.x, z: flag.z });
      for (let i = 0; i < 85; i++) stepGame(game, 0.025);
    }
    return game.result === 'win' && game.combo === 2 && game.score >= 825;
  });
  check('lossAndMode', 'Veteran garrisons are tougher and a fallen commander ends the run.', () => {
    const game = live();
    const veteran = createGame(0, 'veteran');
    const red = state => state.units.find(unit => unit.team === 'red');
    game.player.hp = 0;
    stepGame(game, 0.03);
    return red(veteran).hp > red(game).hp && game.phase === 'gameover' && game.result === 'loss';
  });
  return results;
}
