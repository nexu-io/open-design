import { LEVELS, RULES } from './config.js';

const creatures = ['slime', 'imp', 'wraith', 'golem'];

export function createGame(level = 0, phase = 'title', tick = 0) {
  const stage = LEVELS[level];
  const rooms = stage.rows.flatMap((row, floor) => row.map((power, lane) => ({
    id: floor * 2 + lane + 1, power, floor, lane,
    kind: creatures[(level + floor + lane) % creatures.length],
    cleared: false,
  })));
  rooms.push({
    id: rooms.length + 1, power: stage.boss, floor: stage.rows.length,
    lane: null, kind: 'dragon', cleared: false,
  });
  return {
    level, phase, tick, power: stage.power, rooms, score: 0, cleared: 0,
    combo: 0, sinceStrike: Infinity, elapsed: 0, position: 0, opponent: null,
  };
}

export function isOpen(game, room) {
  if (!room || room.cleared) return false;
  if (room.kind === 'dragon') return game.cleared === game.rooms.length - 1;
  return room.floor === 0 || game.rooms.some(neighbor => neighbor.cleared && (
    (neighbor.floor === room.floor - 1 && neighbor.lane === room.lane) ||
    neighbor.floor === room.floor
  ));
}

export function attack(game, id) {
  if (game.phase !== 'playing') return null;
  const room = game.rooms.find(candidate => candidate.id === id);
  if (!room || room.cleared) return null;
  if (!isOpen(game, room)) return { type: 'locked', room };
  if (game.power <= room.power) {
    game.phase = 'gameover';
    game.opponent = room;
    return { type: 'loss', room };
  }

  game.combo = game.sinceStrike <= RULES.comboWindow ? game.combo + 1 : 1;
  game.sinceStrike = 0;
  game.power += room.power;
  const points = room.power * 10 + (game.combo - 1) * 25;
  game.score += points;
  game.position = room.id;
  game.cleared++;
  room.cleared = true;

  if (game.cleared === game.rooms.length) {
    game.phase = 'victory';
    game.score += RULES.winBonus;
    return { type: 'win', room };
  }
  return { type: 'strike', room, points };
}

export function advance(game, dt) {
  if (game.phase !== 'playing') return;
  game.tick++;
  game.elapsed += dt;
  game.sinceStrike += dt;
  if (game.sinceStrike > RULES.comboWindow) game.combo = 0;
}

export function runSelfTests() {
  const checks = {};
  const record = (name, pass, detail) => { checks[name] = { pass, detail }; };
  const game = createGame(0, 'playing');
  record('stageSetup', game.power === 5 && game.rooms.length === 5 &&
    new Set(game.rooms.map(room => room.id)).size === 5, 'The first stage has four guards and one boss.');
  record('stairAccess', attack(game, 3)?.type === 'locked' && game.cleared === 0 &&
    !isOpen(game, game.rooms.at(-1)), 'Higher rooms and the boss require a cleared route.');
  record('powerAndScore', attack(game, 1)?.type === 'strike' && game.power === 8 &&
    game.score === 30 && game.position === 1 && attack(game, 1) === null,
  'A weaker monster grants its power and score once.');
  const tie = createGame(0, 'playing');
  tie.power = 3;
  record('strictComparison', attack(tie, 1)?.type === 'loss' && tie.phase === 'gameover' &&
    tie.power === 3 && tie.cleared === 0, 'Matching an enemy’s power loses the duel.');
  advance(game, 1 / 60);
  game.phase = 'paused';
  advance(game, 1 / 60);
  record('simulationClock', game.tick === 1 && game.elapsed === 1 / 60 &&
    attack(game, 2) === null, 'Paused simulation ignores time and attacks.');
  game.phase = 'playing';
  attack(game, 2);
  const chain = game.combo === 2 && game.score === 125;
  advance(game, RULES.comboWindow + 0.1);
  record('comboWindow', chain && game.combo === 0, 'Quick strikes award bonus points before the chain expires.');

  const complete = LEVELS.every((_, index) => {
    const trial = createGame(index, 'playing');
    while (trial.phase === 'playing') {
      const choice = trial.rooms.find(room => isOpen(trial, room) && room.power < trial.power);
      if (!choice) return false;
      attack(trial, choice.id);
    }
    return trial.phase === 'victory' && trial.rooms.every(room => room.cleared);
  });
  record('campaignSolvable', complete, 'All ten stages can be cleared using the normal room rules.');
  return checks;
}
