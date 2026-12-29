import { LEVELS, RULES, WARDS } from './config.js';

export function createGame(level = 0) {
  return {
    level, phase: 'title', tick: 0, time: 0, cash: 0, earned: 0, cured: 0,
    missed: 0, combo: 0, lastCollect: -Infinity, selected: 0,
    serial: 0, nextArrival: 0.5, queue: [], events: [],
    rooms: WARDS.map((_, index) => ({
      beds: index === 0 ? 1 : 0, staff: index === 0 ? 1 : 0, treating: [], fees: 0
    }))
  };
}

export function begin(game, level = game.level) {
  const tick = game.tick;
  Object.assign(game, createGame(level), { phase: 'playing', cash: LEVELS[level].cash, tick });
  game.events.push({ type: 'start' });
}

export function price(game, type, index) {
  const room = game.rooms[index], ward = WARDS[index];
  if (type === 'build') return ward.cost;
  if (type === 'upgrade') return ward.bed * room.beds;
  return ward.hire * room.staff;
}

export function dispatch(game, type, index = game.selected) {
  if (game.phase !== 'playing' || !Number.isInteger(index) || !game.rooms[index]) return false;
  const room = game.rooms[index], ward = WARDS[index];
  if (type === 'select') {
    game.selected = index;
    return true;
  }
  if (type === 'collect') {
    const fee = room.fees;
    if (!fee) return false;
    game.combo = game.time - game.lastCollect <= RULES.comboWindow
      ? Math.min(RULES.maxCombo, game.combo + 1) : 1;
    game.lastCollect = game.time;
    const payout = fee + Math.floor(fee * (game.combo - 1) * 0.12);
    game.cash += payout;
    game.earned += payout;
    room.fees = 0;
    game.events.push({ type, index, payout, combo: game.combo });
    if (game.cured >= LEVELS[game.level].target && game.rooms.every(ward => !ward.fees)) {
      finish(game, 'victory');
    }
    return true;
  }
  const building = type === 'build' && !room.beds && index < LEVELS[game.level].wards;
  const upgrading = type === 'upgrade' && room.beds > 0 && room.beds < RULES.maxBeds;
  const hiring = type === 'hire' && room.staff > 0 && room.staff < RULES.maxStaff;
  if (!building && !upgrading && !hiring) return false;
  const cost = price(game, type, index);
  if (game.cash < cost) {
    game.events.push({ type: 'short', index, amount: cost - game.cash });
    return false;
  }
  game.cash -= cost;
  if (building || upgrading) room.beds++;
  if (building || hiring) room.staff++;
  game.events.push({ type, index, doctor: ward.doctor });
  return true;
}

function finish(game, phase) {
  game.phase = phase;
  game.events.push({ type: phase });
}

export function step(game, dt) {
  if (game.phase !== 'playing' || dt <= 0) return;
  const level = LEVELS[game.level];
  game.tick++;
  game.time = Math.min(game.time + dt, level.seconds);
  if (game.time >= game.nextArrival && game.cured < level.target) {
    const id = game.serial++;
    const index = level.wave[id % level.wave.length];
    const ward = WARDS[index];
    game.queue.push({ id, index, name: ward.cases[Math.floor(id / level.wave.length + id) % ward.cases.length],
      deadline: game.time + RULES.wait - game.level * 0.48, start: game.time });
    game.nextArrival += level.gap;
  }

  for (let index = 0; index < game.rooms.length; index++) {
    const room = game.rooms[index], ward = WARDS[index];
    const speed = 1 + RULES.staffSpeed * Math.max(0, room.staff - 1)
      + RULES.bedSpeed * Math.max(0, room.beds - 1);
    for (const patient of room.treating) {
      patient.progress += dt * speed / ward.time;
      if (patient.progress < 1) continue;
      room.fees += ward.fee;
      game.cured++;
      game.events.push({ type: 'cure', index, patient });
    }
    room.treating = room.treating.filter(patient => patient.progress < 1);
  }
  // Once the quota is reached, finish the shift at the register.
  if (game.cured >= level.target) {
    game.queue.length = 0;
    game.rooms.forEach(room => { room.treating.length = 0; });
    if (game.time >= level.seconds) finish(game, 'victory');
    return;
  }

  game.queue = game.queue.filter(patient => {
    if (patient.deadline > game.time) return true;
    game.missed++;
    game.events.push({ type: 'miss', index: patient.index, patient });
    return false;
  });
  if (game.missed >= level.misses || game.time >= level.seconds) {
    finish(game, 'gameover');
    return;
  }
  game.queue = game.queue.filter(patient => {
    const room = game.rooms[patient.index];
    if (room.treating.length >= Math.min(room.beds, room.staff)) return true;
    room.treating.push({ ...patient, progress: 0 });
    return false;
  });
}

export function snapshot(game) {
  const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[game.phase] || game.phase;
  return {
    selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase, result: phase === 'win' || phase === 'loss' ? phase : null
  };
}

export function stats(game) {
  return {
    score: game.earned, level: game.level + 1, tick: game.tick, cash: game.cash,
    cured: game.cured, missed: game.missed, queued: game.queue.length,
    uncollected: game.rooms.reduce((sum, room) => sum + room.fees, 0),
    remaining: Math.max(0, Math.ceil(LEVELS[game.level].seconds - game.time))
  };
}
