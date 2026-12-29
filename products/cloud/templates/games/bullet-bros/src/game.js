import { FIELD, RULES, STAGES } from './config.js';

const epsilon = 1e-8;

function travel(shot, distance, walls) {
  const r = RULES.shotRadius;
  const { x, y, dx, dy } = shot;
  const railX = dx > 0 ? FIELD.right - r : FIELD.left + r;
  const railY = dy > 0 ? FIELD.bottom - r : FIELD.top + r;
  const timeX = dx ? (railX - x) / dx : Infinity;
  const timeY = dy ? (railY - y) / dy : Infinity;
  let impact = Math.min(timeX, timeY);
  let flipX = Math.abs(timeX - impact) < epsilon;
  let flipY = Math.abs(timeY - impact) < epsilon;

  for (const wall of walls) {
    const minX = wall.x - r;
    const maxX = wall.x + wall.w + r;
    const minY = wall.y - r;
    const maxY = wall.y + wall.h + r;
    if (x < minX - distance || x > maxX + distance || y < minY - distance || y > maxY + distance) continue;
    if ((!dx && (x <= minX || x >= maxX)) || (!dy && (y <= minY || y >= maxY))) continue;

    const nearX = dx ? ((dx > 0 ? minX : maxX) - x) / dx : -Infinity;
    const farX = dx ? ((dx > 0 ? maxX : minX) - x) / dx : Infinity;
    const nearY = dy ? ((dy > 0 ? minY : maxY) - y) / dy : -Infinity;
    const farY = dy ? ((dy > 0 ? maxY : minY) - y) / dy : Infinity;
    const entry = Math.max(nearX, nearY);
    if (entry < -epsilon || entry >= Math.min(farX, farY) || entry >= impact) continue;
    impact = entry;
    flipX = Math.abs(nearX - entry) < epsilon;
    flipY = Math.abs(nearY - entry) < epsilon;
  }

  shot.distance += distance;
  if (impact > distance) {
    shot.x += dx * distance;
    shot.y += dy * distance;
    return null;
  }

  const before = Math.max(0, impact);
  const contact = { x: x + dx * before, y: y + dy * before };
  if (flipX) shot.dx *= -1;
  if (flipY) shot.dy *= -1;
  shot.x = contact.x + shot.dx * (distance - before);
  shot.y = contact.y + shot.dy * (distance - before);
  shot.banks++;
  return contact;
}

function makeShot(player, angle) {
  return { x: player.x, y: player.y, dx: Math.cos(angle), dy: Math.sin(angle), banks: 0, distance: 0, chain: 0 };
}

function positionTargets(targets, time) {
  targets.forEach((target, index) => {
    if (!target.axis) return;
    target[target.axis] = target.origin + Math.sin(time * target.rate + index * 1.8) * target.range;
  });
}

function reaches(shot, target) {
  const radius = target.kind === 'shield' ? 23 : 20;
  return (shot.x - target.x) ** 2 + (shot.y - target.y) ** 2 < radius ** 2;
}

export function createGame() {
  const game = { tick: 0, events: [] };

  function load(index, phase = 'title', baseScore = 0) {
    const stage = STAGES[index];
    const [x, y] = stage.player;
    Object.assign(game, {
      index, stage, phase, baseScore, score: baseScore, rounds: stage.rounds,
      hits: 0, shots: 0, bestCombo: 0, time: 0, shot: null,
      player: { x, y, angle: stage.angle },
      targets: stage.targets.map(target => ({ ...target, origin: target[target.axis], alive: true, blocked: false })),
    });
    positionTargets(game.targets, 0);
    game.events.length = 0;
    return true;
  }

  game.select = index => Number.isInteger(index) && STAGES[index] && load(index);
  game.start = () => game.phase === 'title' && load(game.index, 'playing');
  game.restart = () => load(game.index, 'playing', game.baseScore);
  game.menu = () => load(game.index);
  game.pause = () => {
    if (game.phase !== 'playing') return false;
    game.phase = 'paused';
    return true;
  };
  game.resume = () => {
    if (game.phase !== 'paused') return false;
    game.phase = 'playing';
    return true;
  };
  game.next = () => game.phase === 'victory' && game.index + 1 < STAGES.length
    && load(game.index + 1, 'playing', game.score);

  game.aim = angle => {
    if (game.phase !== 'playing' || !Number.isFinite(angle)) return false;
    game.player.angle = Math.atan2(Math.sin(angle), Math.cos(angle));
    return true;
  };

  game.fire = angle => {
    if (game.phase !== 'playing' || game.shot || !game.rounds) return false;
    if (angle !== undefined && !game.aim(angle)) return false;
    game.targets.forEach(target => { target.blocked = false; });
    game.shot = makeShot(game.player, game.player.angle);
    game.rounds--;
    game.shots++;
    game.events.push({ type: 'fire', ...game.shot });
    return true;
  };

  game.update = dt => {
    if (game.phase !== 'playing' || !(dt > 0 && Number.isFinite(dt))) return;
    game.tick++;
    const shot = game.shot;
    if (!shot) {
      game.time += dt;
      positionTargets(game.targets, game.time);
      return;
    }

    const steps = Math.ceil(dt * RULES.shotSpeed / RULES.maxStep);
    const distance = dt * RULES.shotSpeed / steps;
    for (let step = 0; step < steps; step++) {
      game.time += dt / steps;
      positionTargets(game.targets, game.time);
      const contact = travel(shot, distance, game.stage.walls);
      if (contact && shot.banks <= RULES.maxBanks) {
        game.events.push({ type: 'bank', ...contact, banks: shot.banks });
      }
      if (shot.banks > RULES.maxBanks || shot.distance > RULES.maxDistance) {
        game.shot = null;
        break;
      }

      for (const target of game.targets) {
        if (!target.alive || !reaches(shot, target)) continue;
        if (target.kind === 'shield' && shot.banks === 0) {
          if (!target.blocked) game.events.push({ type: 'block', x: target.x, y: target.y });
          target.blocked = true;
          continue;
        }

        target.alive = false;
        game.hits++;
        shot.chain++;
        game.bestCombo = Math.max(game.bestCombo, shot.chain);
        const points = (target.kind === 'shield' ? 180 : 100) + shot.banks * 30 + (shot.chain - 1) * 80;
        game.score += points;
        game.events.push({ type: 'hit', x: target.x, y: target.y, kind: target.kind, points, chain: shot.chain });
      }

      if (game.hits === game.targets.length) {
        const bonus = game.rounds * RULES.roundBonus;
        game.score += bonus;
        game.shot = null;
        game.phase = 'victory';
        game.events.push({ type: 'win', bonus });
        break;
      }
    }

    if (game.phase === 'playing' && !game.shot && !game.rounds) {
      game.phase = 'gameover';
      game.events.push({ type: 'loss' });
    }
  };

  load(0);
  return game;
}

export function traceAim(player, walls, angle = player.angle) {
  const shot = makeShot(player, angle);
  const segments = [{ x: shot.x, y: shot.y }];
  let segmentStart = 0;
  while (shot.banks <= RULES.maxBanks && shot.distance < RULES.maxDistance) {
    const contact = travel(shot, RULES.maxStep, walls);
    if (contact) {
      segments.push(contact);
      segmentStart = shot.distance;
    }
  }
  if (shot.distance > segmentStart) segments.push({ x: shot.x, y: shot.y });
  return segments;
}

export function runSelfTests() {
  const outcomes = {};
  function check(name, detail, verify) {
    try {
      outcomes[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      outcomes[name] = { pass: false, detail: String(error) };
    }
  }

  const play = (index = 0) => {
    const game = createGame();
    game.select(index);
    game.start();
    return game;
  };
  const settle = game => {
    for (let step = 0; game.shot && step < 300; step++) game.update(1 / 60);
  };

  check('stageSelection', 'Ten authored rooms load their own walls, targets and rounds.', () => {
    const game = createGame();
    return STAGES.length === 10 && STAGES.every((stage, index) =>
      game.select(index) && game.phase === 'title' && game.stage === stage &&
      game.rounds === stage.rounds && game.targets.length === stage.targets.length);
  });
  check('pauseAndTick', 'Only an active step advances the simulation tick.', () => {
    const game = createGame();
    game.update(1 / 60);
    game.start();
    game.update(1 / 60);
    game.pause();
    game.update(1 / 60);
    const paused = game.phase === 'paused' && game.tick === 1 && !game.fire();
    game.resume();
    game.update(1 / 60);
    return paused && game.tick === 2;
  });
  check('aimAndFire', 'A valid shot travels along the aim and uses one round.', () => {
    const game = play();
    if (game.fire(NaN) || !game.fire(0) || game.fire(0)) return false;
    game.update(1 / 60);
    return game.shot.x > game.player.x && game.rounds === 4 && game.shots === 1;
  });
  check('shieldRicochet', 'A direct hit leaves the shield intact while a bank shot opens it.', () => {
    const game = play(1);
    const target = game.targets[0];
    const { x, y } = game.player;
    game.fire(Math.atan2(target.y - y, target.x - x));
    settle(game);
    if (!target.alive || !game.events.some(event => event.type === 'block')) return false;
    game.fire(Math.atan2(2 * (FIELD.top + RULES.shotRadius) - target.y - y, target.x - x));
    settle(game);
    return !target.alive && game.events.some(event => event.type === 'bank');
  });
  check('barrierPreview', 'The aim guide and live shot reflect from the same metal barrier.', () => {
    const game = play(2);
    const path = traceAim(game.player, game.stage.walls, 0);
    game.fire(0);
    settle(game);
    const bank = game.events.find(event => event.type === 'bank');
    return bank?.x === game.stage.walls[0].x - RULES.shotRadius && bank.x === path[1].x && bank.y === path[1].y;
  });
  check('winAndAdvance', 'Clearing a room awards a round bonus and carries score to the next room.', () => {
    const game = play();
    for (const target of game.targets) {
      if (!target.alive) continue;
      game.fire(Math.atan2(target.y - game.player.y, target.x - game.player.x));
      settle(game);
    }
    const score = game.score;
    return game.phase === 'victory' && score > 200 && game.next() && game.index === 1 &&
      game.score === score && game.hits === 0;
  });
  check('lossAndRestart', 'An empty launcher loses after the last shot and can restart cleanly.', () => {
    const game = play();
    const rounds = game.rounds;
    for (let i = 0; i < rounds; i++) {
      game.fire(-Math.PI / 2);
      settle(game);
    }
    return game.phase === 'gameover' && game.restart() && game.phase === 'playing' &&
      game.rounds === rounds && game.shots === 0 && game.score === 0;
  });
  return outcomes;
}
