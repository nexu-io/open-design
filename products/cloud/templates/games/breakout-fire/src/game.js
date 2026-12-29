import { LEVELS, RULES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const isGate = ({ kind }) => ['recruit', 'multiply', 'upgrade'].includes(kind);
export const gateLabel = ({ kind, value }) => kind === 'recruit' ? '+' + value : kind === 'multiply' ? '×' + value : 'UPGRADE';

function makeCourse(level) {
  const course = level.rows.flatMap((row, index) => row.flatMap((cell, lane) => {
    if (!cell) return [];
    const hp = isGate(cell) ? 0 : cell.value;
    return [{ ...cell, id: index * 3 + lane, x: (lane - 1) * RULES.lane,
      at: RULES.firstRow + index * RULES.rowGap, hp, maxHp: hp }];
  }));
  course.push({ id: course.length + level.rows.length * 3, kind: 'boss', x: 0,
    at: RULES.firstRow + (level.rows.length - 1) * RULES.rowGap + RULES.bossGap,
    hp: level.hp, maxHp: level.hp });
  return course;
}

export function createGame() {
  const state = {};
  const events = [];
  let course;
  let cursor;
  let cooldown;
  let attackTimer;
  let serial;
  let attempt = 0;

  function load(level, phase = 'title') {
    const stage = LEVELS[level];
    course = makeCourse(stage);
    cursor = 0;
    cooldown = 0;
    attackTimer = 0.72;
    serial = 0;
    events.length = 0;
    Object.assign(state, {
      level, stage, phase, attempt: ++attempt, x: 0, target: 0, distance: 0, time: 0, tick: 0,
      squad: RULES.startSquad, weapon: 1, score: 0, combo: 0, bestCombo: 0,
      entities: [], shots: [], warning: null, boss: null, length: course.at(-1).at,
    });
  }

  function emit(type, x = state.x, z = 0, label = '') {
    events.push({ type, x, z, label });
  }

  function award(points, x, z) {
    state.combo++;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    const earned = points * Math.min(5, state.combo);
    state.score += earned;
    emit('score', x, z, '+' + earned + (state.combo > 1 ? '  ×' + state.combo : ''));
  }

  function applyGate(entity) {
    if (entity.kind === 'recruit') state.squad = Math.min(RULES.maxSquad, state.squad + entity.value);
    if (entity.kind === 'multiply') state.squad = Math.min(RULES.maxSquad, state.squad * entity.value);
    if (entity.kind === 'upgrade') state.weapon = Math.min(RULES.maxWeapon, state.weapon + 1);
    emit(entity.kind === 'upgrade' ? 'upgrade' : 'gate', entity.x, 0, gateLabel(entity));
    award(50, entity.x, -1.5);
  }

  function damage(amount) {
    state.squad = Math.max(0, state.squad - amount);
    state.combo = 0;
    emit('damage', state.x, 0, '−' + amount + ' SQUAD');
    if (!state.squad) {
      state.phase = 'gameover';
      emit('loss');
    }
  }

  function action(input) {
    const { type, level, x, direction } = typeof input === 'string' ? { type: input } : input ?? {};
    if (type === 'start' || type === 'restart') load(Number.isInteger(level) ? clamp(level - 1, 0, LEVELS.length - 1) : state.level, 'playing');
    else if (type === 'select_level' && state.phase === 'title' && Number.isInteger(level)) load(clamp(level - 1, 0, LEVELS.length - 1));
    else if (type === 'next_level' && state.phase === 'victory' && state.level + 1 < LEVELS.length) load(state.level + 1, 'playing');
    else if (type === 'title') load(state.level);
    else if (type === 'pause' && state.phase === 'playing') state.phase = 'paused';
    else if (type === 'resume' && state.phase === 'paused') state.phase = 'playing';
    else if (state.phase === 'playing') {
      if ((type === 'move' || type === 'steer') && Number.isFinite(x)) state.target = clamp(x, -RULES.edge, RULES.edge);
      else if (type === 'left' || type === 'right' || (type === 'move' && Number.isFinite(direction))) {
        const step = type === 'left' ? -1 : type === 'right' ? 1 : Math.sign(direction);
        state.target = clamp(state.target + step * RULES.lane, -RULES.edge, RULES.edge);
      } else return false;
    } else return false;
    return true;
  }

  function update(dt) {
    if (state.phase !== 'playing' || dt <= 0) return;
    state.tick++;
    state.time += dt;
    const previous = state.x;
    state.x += clamp(state.target - state.x, -RULES.steer * dt, RULES.steer * dt);
    state.distance = Math.min(state.length - 15, state.distance + RULES.speed * state.stage.tempo * dt);

    while (cursor < course.length && course[cursor].at - state.distance < RULES.visibility) {
      state.entities.push({ ...course[cursor++], z: 0, flash: 0 });
    }
    let target;
    for (const entity of state.entities) {
      entity.z = state.distance - entity.at;
      entity.flash = Math.max(0, entity.flash - dt);
      if (entity.kind === 'boss' && entity.z > -34) {
        state.boss = entity;
        entity.x = Math.sin(state.time * 1.15) * 1.35;
      }
      if (isGate(entity) || entity.dead || entity.z >= -0.4 || entity.z < -32) continue;
      if (entity.kind === 'boss' && entity.z < -17) continue;
      const reach = entity.kind === 'boss' ? 6 : 1.5;
      if (Math.abs(state.x - entity.x) < reach && (!target || target.z < entity.z)) target = entity;
    }

    cooldown -= dt;
    if (target && cooldown <= 0) {
      cooldown = 0.28 - state.weapon * 0.029;
      state.shots.push({ id: serial++, x: state.x, z: -0.6, target,
        damage: Math.round((2 + state.squad * 0.77) * (0.75 + state.weapon * 0.31)) });
      emit('fire', state.x, -0.6);
    }
    for (const shot of state.shots) {
      const gap = Math.max(0.01, shot.z - shot.target.z);
      const travel = RULES.shotSpeed * dt;
      shot.x += (shot.target.x - shot.x) * Math.min(1, travel / gap);
      shot.z -= travel;
      if (travel < gap && !shot.target.dead && shot.z > -64) continue;
      shot.done = true;
      const entity = shot.target;
      if (entity.dead) continue;
      entity.hp = Math.max(0, entity.hp - shot.damage);
      entity.flash = 0.09;
      if (entity.hp > 0) continue;
      entity.dead = true;
      emit('burst', entity.x, entity.z);
      award(entity.kind === 'boss' ? 1000 : 100, entity.x, entity.z);
      if (entity.kind === 'boss') {
        state.phase = 'victory';
        state.warning = null;
        emit('win');
        break;
      }
    }
    state.shots = state.shots.filter(shot => !shot.done);
    if (state.phase !== 'playing') return;

    for (const entity of state.entities) {
      if (entity.dead || entity.z < 0 || entity.kind === 'boss') continue;
      entity.dead = true;
      if (Math.min(Math.abs(state.x - entity.x), Math.abs(previous - entity.x)) > 1.51) continue;
      if (isGate(entity)) applyGate(entity);
      else damage(entity.kind === 'drone' ? 4 : 2);
      if (state.phase !== 'playing') break;
    }
    state.entities = state.entities.filter(entity => !entity.dead);
    if (!state.boss || state.boss.z < -17 || state.phase !== 'playing') return;

    attackTimer -= dt;
    if (state.warning) {
      state.warning.time -= dt;
      if (state.warning.time > 0) return;
      const { x, width } = state.warning;
      emit('strike', x, -3);
      if (Math.abs(state.x - x) < width / 2) damage(2 + Math.floor(state.level / 4));
      state.warning = null;
      attackTimer = 1.05 / state.stage.tempo;
    } else if (attackTimer <= 0) {
      const duration = 1.12 / state.stage.tempo;
      state.warning = { x: state.x, width: 3.05 + state.level * 0.08, time: duration, duration };
      emit('warning', state.x, -3);
    }
  }

  load(0);
  return { state, action, update, drain: () => events.splice(0) };
}

export function runSelfTests() {
  const drive = (game, frames, steer) => {
    for (let n = 0; n < frames && game.state.phase === 'playing'; n++) {
      if (steer) game.action({ type: 'steer', x: steer(game.state) });
      game.update(1 / 60);
      game.drain();
    }
  };
  const gate = createGame();
  gate.action('start');
  drive(gate, 233, () => RULES.lane);
  const doubled = gate.state.squad === 8;
  drive(gate, 162, () => RULES.lane);

  const phase = createGame();
  phase.action('start');
  drive(phase, 12);
  phase.action('pause');
  phase.update(1);
  const froze = phase.state.tick === 12;
  phase.action('resume');
  phase.update(1 / 60);

  const winner = createGame();
  winner.action('start');
  drive(winner, 3600, s => {
    if (s.warning) return s.warning.x > 0 ? -RULES.lane : RULES.lane;
    return s.distance < 57 ? RULES.lane : s.distance < 80 ? -RULES.lane : 0;
  });
  const won = winner.state.phase === 'victory' && winner.state.score >= 1000;
  winner.action('next_level');
  const next = winner.state.level === 1 && winner.state.phase === 'playing' && winner.state.score === 0;

  const loser = createGame();
  loser.action({ type: 'start', level: LEVELS.length });
  drive(loser, 3900, () => 0);
  const lost = loser.state.phase === 'gameover' && loser.state.squad === 0;
  loser.action('restart');

  return {
    steering: { pass: Math.abs(gate.state.x - RULES.lane) < 0.01, detail: 'Steering settles inside the selected lane.' },
    multiplier: { pass: doubled, detail: 'The first multiplier doubles the starting squad.' },
    upgrade: { pass: gate.state.weapon === 2 && gate.state.score >= 150, detail: 'The second gate upgrades firepower and awards combo points.' },
    pause: { pass: froze && phase.state.tick === 13, detail: 'Only playing updates advance the tick.' },
    victory: { pass: won, detail: 'The opening route defeats the boss and awards score.' },
    progression: { pass: next, detail: 'Next level starts a fresh operation.' },
    loss: { pass: lost && loser.state.squad === RULES.startSquad && loser.state.tick === 0, detail: 'A squad wipe loses the mission. Restart clears the run.' },
  };
}
