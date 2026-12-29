import { DRIVERS, MODES, ROAD, STAGES, TUNING as T, clamp, gateZ, randomFrom } from './config.js';

export function createGame(level = 0, mode = 'story', phase = 'title') {
  const stage = STAGES[level];
  const random = randomFrom(617 + level * 97);
  const gates = stage.lanes.map((lane, i) => ({ x: ROAD.lanes[lane], z: gateZ(i), used: false }));
  const finish = gates.at(-1).z - 98;
  const heat = clamp(stage.heat + MODES[mode].patrol, 1, 6);
  const entities = [];
  for (let i = 0; i < stage.lanes.length; i++) {
    const lane = stage.lanes[i];
    const trafficLane = (lane + 1 + Math.floor(random() * 3)) % 4;
    entities.push({ type: 'traffic', x: ROAD.lanes[trafficLane], z: gates[i].z - 53, speed: 9 + random() * 10, color: i % 4 });
    if (i < stage.traffic && (heat >= 3 || i % 2 === 1)) {
      entities.push({ type: 'barrier', x: ROAD.lanes[(lane + 2) % 4], z: gates[i].z - 81, speed: 0 });
    }
    if (i < stage.traffic && heat >= 5 && i % 2 === 1) {
      entities.push({ type: 'barrier', x: ROAD.lanes[(lane + 3) % 4], z: gates[i].z - 84, speed: 0 });
    }
  }
  for (let i = 0; i < Math.min(heat + 1, 6); i++) {
    entities.push({ type: 'police', x: ROAD.lanes[(i + 3) % 4], z: 23 + i * 46, speed: 0, delay: i * 3, side: i % 2 === 0 ? -1 : 1 });
  }
  return {
    phase, level, mode, gates, finish, heat, entities, events: [],
    player: { x: ROAD.lanes[1], z: 0, speed: 0, steer: 0, form: 'car', driver: 0, color: -1, aim: false, aimX: null },
    time: stage.time * MODES[mode].time, elapsed: 0, tick: 0, armor: T.armor, charge: 66,
    score: 0, combo: 0, cleared: 0, missed: 0, nextGate: 0, disabled: 0,
    cooldown: 0, switchCooldown: 0, hurt: 0, reason: '',
  };
}

function emit(game, type, extra = {}) {
  const { x, z } = game.player;
  game.events.push({ type, x, z, ...extra });
}

function setForm(game, form) {
  game.player.form = form;
  game.player.speed *= form === 'foot' ? .28 : .84;
  emit(game, 'transform', { label: { car: 'STREET MODE', mecha: 'MECHA ONLINE', foot: 'ON FOOT' }[form] });
}

function enterOrExit(game) {
  const p = game.player;
  if (p.form === 'mecha') return setForm(game, 'car');
  if (p.form === 'car') {
    game.entities.push({ type: 'parked', x: p.x, z: p.z, speed: 0, color: p.color, driver: p.driver });
    p.x = clamp(p.x + (p.x > 0 ? -2.4 : 2.4), -ROAD.halfWidth + 1, ROAD.halfWidth - 1);
    return setForm(game, 'foot');
  }
  let nearest;
  let distance = 9;
  for (const entity of game.entities) {
    if (entity.dead || !['traffic', 'parked'].includes(entity.type)) continue;
    const gap = Math.hypot(p.x - entity.x, p.z - entity.z);
    if (gap < distance) {
      distance = gap;
      nearest = entity;
    }
  }
  if (!nearest) return emit(game, 'hint', { label: 'MOVE CLOSER TO A CAR' });
  nearest.dead = true;
  p.x = nearest.x;
  p.z = nearest.z;
  p.color = nearest.color;
  p.speed = nearest.speed;
  setForm(game, 'car');
}

function beam(game) {
  const p = game.player;
  if (game.cooldown > 0) return;
  if (p.form !== 'mecha') return emit(game, 'hint', { label: 'TRANSFORM TO USE THE RIFLE' });
  let target;
  let best = Infinity;
  for (const entity of game.entities) {
    if (entity.dead || entity.type === 'parked') continue;
    const forward = p.z - entity.z;
    const gap = Math.abs((p.aim && p.aimX !== null ? p.aimX : p.x) - entity.x);
    if (forward < (p.aim ? -28 : -8) || forward > T.shotRange || gap > (p.aim ? 7 : 4.5)) continue;
    const rank = gap * 6 + Math.abs(forward) + (entity.type === 'traffic' ? 20 : 0);
    if (rank < best) {
      best = rank;
      target = entity;
    }
  }
  game.cooldown = T.shotDelay;
  game.charge = Math.max(0, game.charge - 3);
  emit(game, 'beam', { targetX: target?.x ?? p.aimX ?? p.x, targetZ: target?.z ?? p.z - T.shotRange });
  if (!target) return;
  target.dead = true;
  if (target.type === 'police' || target.type === 'barrier') {
    game.score += 200;
    game.disabled++;
    game.charge = Math.min(T.boostMax, game.charge + 7);
    emit(game, 'disable', { x: target.x, z: target.z, label: '+200 INTERCEPT' });
  } else {
    emit(game, 'disable', { x: target.x, z: target.z });
  }
}

export function command(game, action) {
  if (action === 'pause' && game.phase === 'playing') {
    game.phase = 'paused';
    return true;
  }
  if (action === 'resume' && game.phase === 'paused') {
    game.phase = 'playing';
    return true;
  }
  if (game.phase !== 'playing') return false;
  const p = game.player;
  switch (action) {
    case 'interact': enterOrExit(game); break;
    case 'transform':
      if (p.form === 'mecha') setForm(game, 'car');
      else if (p.form === 'foot') emit(game, 'hint', { label: 'ENTER A CAR TO TRANSFORM' });
      else if (game.charge >= T.transformCost) {
        game.charge -= T.transformCost;
        setForm(game, 'mecha');
      } else emit(game, 'hint', { label: 'MECHA CHARGE LOW' });
      break;
    case 'fire': beam(game); break;
    case 'switch':
      if (game.switchCooldown > 0) return false;
      p.driver = 1 - p.driver;
      game.switchCooldown = T.switchDelay;
      emit(game, 'switch', { label: DRIVERS[p.driver].name.toUpperCase() + ' AT THE WHEEL' });
      break;
    case 'aim': p.aim = true; break;
    case 'release_aim': p.aim = false; p.aimX = null; break;
    default: return false;
  }
  return true;
}

export function advance(game, dt, input) {
  if (game.phase !== 'playing' || !(dt > 0)) return;
  dt = Math.min(dt, T.maxDt);
  game.tick++;
  game.elapsed += dt;
  game.time = Math.max(0, game.time - dt);
  game.cooldown = Math.max(0, game.cooldown - dt);
  game.switchCooldown = Math.max(0, game.switchCooldown - dt);
  game.hurt = Math.max(0, game.hurt - dt);
  const p = game.player;
  const driver = DRIVERS[p.driver];
  const isMecha = p.form === 'mecha';
  const isFoot = p.form === 'foot';
  const cap = isMecha ? T.mechaSpeed : isFoot ? T.footSpeed : T.carSpeed * driver.speed;
  const drive = Number(!!input.up) - Number(!!input.down);
  const steer = Number(!!input.right) - Number(!!input.left);
  const targetSpeed = drive * (drive < 0 ? cap * .3 : cap);
  const rate = (drive === 0 ? 2.5 : drive < 0 ? 4 : 1.9) * dt;
  p.speed += (targetSpeed - p.speed) * Math.min(1, rate);
  p.steer += (steer - p.steer) * Math.min(1, dt * 8);
  p.x = clamp(p.x + p.steer * dt * (isFoot ? 12 : 13 + Math.abs(p.speed) * .155) * driver.grip, -ROAD.halfWidth + 1.2, ROAD.halfWidth - 1.2);
  p.z = Math.min(16, p.z - p.speed * dt);
  game.charge = clamp(game.charge + (isMecha ? -T.mechaDrain : T.recharge) * dt, 0, T.boostMax);
  if (isMecha && game.charge === 0) setForm(game, 'car');

  while (game.gates[game.nextGate] && p.z <= game.gates[game.nextGate].z) {
    const gate = game.gates[game.nextGate++];
    gate.used = true;
    if (Math.abs(p.x - gate.x) <= ROAD.gateWidth) {
      game.cleared++;
      game.combo++;
      const points = 250 + (game.combo - 1) * 75;
      game.score += points;
      game.charge = Math.min(T.boostMax, game.charge + 13);
      game.armor = Math.min(T.armor, game.armor + 4);
      emit(game, 'gate', { x: gate.x, z: gate.z, label: '+' + points + (game.combo > 1 ? '  /  x' + game.combo : '') });
    } else {
      game.missed++;
      game.combo = 0;
      emit(game, 'hint', { label: 'GATE MISSED' });
    }
  }

  for (const entity of game.entities) {
    if (entity.dead || entity.type === 'parked') continue;
    if (entity.type === 'police') {
      if (game.elapsed < entity.delay) continue;
      const gap = entity.z - p.z;
      const flank = Math.abs(gap) > 14 ? entity.side * 3.2 : entity.side * .75;
      entity.x += (clamp(p.x + flank, -10, 10) - entity.x) * dt * (1 + game.heat * .14);
      const chaseSpeed = gap < -7 ? 14 : 42 + game.heat * 6 + Math.min(13, Math.max(0, gap) * .35);
      entity.speed += (chaseSpeed - entity.speed) * dt * 2.5;
    }
    entity.z -= entity.speed * dt;
    const barrier = entity.type === 'barrier';
    if (Math.abs(entity.z - p.z) > (barrier ? 2.6 : 3.7) || Math.abs(entity.x - p.x) > (barrier ? 2.5 : 2.2) || game.hurt > 0 || game.elapsed < .85) continue;
    if (isMecha && entity.type !== 'police') {
      entity.dead = true;
      game.score += 100;
      emit(game, 'disable', { x: entity.x, z: entity.z, label: '+100 SMASH' });
      continue;
    }
    game.armor = Math.max(0, game.armor - (isMecha ? 9 : barrier ? 24 : 17) * MODES[game.mode].damage);
    p.speed *= .53;
    game.combo = 0;
    game.hurt = 1.25;
    if (entity.type === 'police') entity.z = p.z + 10;
    else entity.dead = true;
    emit(game, 'hit', { label: 'ARMOR HIT' });
  }

  if (!game.armor || !game.time) {
    game.phase = 'gameover';
    game.reason = game.armor ? 'Time ran out.' : 'Armor destroyed.';
  } else if (p.z <= game.finish) {
    const qualified = game.cleared >= STAGES[game.level].need;
    game.phase = qualified ? 'victory' : 'gameover';
    game.reason = qualified ? 'You lost the pursuit.' : 'You missed too many gates.';
    if (qualified) game.score += Math.floor(game.time) * 25;
  }
}

export function stateOf(game) {
  const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[game.phase] ?? game.phase;
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.phase === 'title' ? 0 : game.player.x, z: game.player.z } },
    phase, result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

export function statsOf(game) {
  return {
    score: game.score, level: game.level + 1, tick: game.tick, armor: Math.round(game.armor),
    charge: Math.round(game.charge), gates: game.cleared, combo: game.combo,
    heat: game.heat, speed: Math.round(Math.abs(game.player.speed) * 3.6),
    time: Math.ceil(game.time), distance: Math.floor(Math.max(0, -game.player.z)),
    disabled: game.disabled, driver: game.player.driver, form: ['foot', 'car', 'mecha'].indexOf(game.player.form),
  };
}
