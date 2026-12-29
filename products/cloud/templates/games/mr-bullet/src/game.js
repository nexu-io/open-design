import { BOARD, CELL_RADIUS, LEVELS, ORB } from './config.js';

const EPS = 0.02;
const LIMITS = {
  left: BOARD.left + ORB.radius, right: BOARD.right - ORB.radius,
  top: BOARD.top + ORB.radius, bottom: BOARD.bottom - ORB.radius,
};

function boxEntry(orb, [x, y, width, height]) {
  const radius = ORB.radius;
  function slab(start, direction, low, high) {
    if (Math.abs(direction) < 1e-9) {
      return start >= low && start <= high ? [-Infinity, Infinity] : [Infinity, -Infinity];
    }
    const enter = (low - start) / direction;
    const leave = (high - start) / direction;
    return [Math.min(enter, leave), Math.max(enter, leave)];
  }
  const [nearX, farX] = slab(orb.x, orb.dx, x - radius, x + width + radius);
  const [nearY, farY] = slab(orb.y, orb.dy, y - radius, y + height + radius);
  const distance = Math.max(nearX, nearY);
  if (distance < -EPS / 2 || distance > Math.min(farX, farY)) return null;
  return { distance: Math.max(0, distance), nx: nearX >= nearY, ny: nearY >= nearX };
}

function circleEntry(orb, cell) {
  const x = cell.x - orb.x;
  const y = cell.y - orb.y;
  const projection = x * orb.dx + y * orb.dy;
  const offset = x * orb.dy - y * orb.dx;
  const radius = CELL_RADIUS + ORB.radius;
  if (x * x + y * y <= radius * radius) return 0;
  if (projection < 0 || Math.abs(offset) > radius) return Infinity;
  return projection - Math.sqrt(radius * radius - offset * offset);
}

function nextContact(orb, blocks, cells = []) {
  const tx = orb.dx ? ((orb.dx > 0 ? LIMITS.right : LIMITS.left) - orb.x) / orb.dx : Infinity;
  const ty = orb.dy ? ((orb.dy > 0 ? LIMITS.bottom : LIMITS.top) - orb.y) / orb.dy : Infinity;
  let hit = { distance: Math.min(tx, ty), nx: tx <= ty, ny: ty <= tx, kind: 'bank' };
  for (const block of blocks) {
    const entry = boxEntry(orb, block);
    if (entry && entry.distance < hit.distance) hit = { ...entry, kind: block[4] ? 'bank' : 'absorb' };
  }
  for (const cell of cells) {
    if (cell.lit || cell.banks > orb.banks) continue;
    const distance = circleEntry(orb, cell);
    if (distance < hit.distance) hit = { distance, kind: 'cell', cell };
  }
  return hit;
}

function advance(orb, distance) {
  orb.x += orb.dx * distance;
  orb.y += orb.dy * distance;
  orb.range -= distance;
}

function reflect(orb, hit) {
  if (hit.nx) orb.dx *= -1;
  if (hit.ny) orb.dy *= -1;
  orb.banks++;
  advance(orb, EPS);
}

export function createGame(emit = () => {}) {
  const state = { phase: 'ready', index: 0, tick: 0 };
  function reset(index, phase) {
    const level = LEVELS[index];
    const [x, y] = level.origin;
    Object.assign(state, {
      phase, index, level, x, y, ammo: level.orbs, score: 0, shots: 0,
      angle: 0, orb: null,
      cells: level.cells.map(([x, y, banks]) => ({ x, y, banks, lit: false })),
    });
    emit({ type: 'reset' });
  }

  function aimAt(x, y) {
    if (state.phase !== 'playing' || state.orb || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (Math.hypot(x - state.x, y - state.y) < 10) return false;
    state.angle = Math.atan2(y - state.y, x - state.x);
    return true;
  }

  function launch(angle = state.angle) {
    if (state.phase !== 'playing' || state.orb || !state.ammo || !Number.isFinite(angle)) return false;
    state.angle = angle;
    state.ammo--;
    state.shots++;
    state.orb = { x: state.x, y: state.y, dx: Math.cos(angle), dy: Math.sin(angle),
      range: ORB.range, banks: 0, combo: 0 };
    emit({ type: 'launch', x: state.x, y: state.y });
    return true;
  }

  function endShot() {
    state.orb = null;
    if (state.ammo === 0) {
      state.phase = 'loss';
      emit({ type: 'loss' });
    }
  }

  function update(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick++;
    const orb = state.orb;
    if (!orb) return;
    let travel = Math.min(dt * ORB.speed, orb.range);
    while (travel > 0 && state.orb) {
      const hit = nextContact(orb, state.level.blocks, state.cells);
      const step = Math.min(Math.max(0, hit.distance), travel);
      advance(orb, step);
      travel -= step;
      if (step < hit.distance) break;
      const event = { x: orb.x, y: orb.y };
      if (hit.kind === 'cell') {
        hit.cell.lit = true;
        orb.combo++;
        const points = 200 + orb.banks * 75 + (orb.combo - 1) * 100;
        state.score += points;
        emit({ ...event, x: hit.cell.x, y: hit.cell.y, type: 'cell', points, combo: orb.combo });
        if (state.cells.every((cell) => cell.lit)) {
          state.score += state.ammo * 100;
          state.phase = 'win';
          state.orb = null;
          emit({ type: 'win' });
        }
      } else if (hit.kind === 'bank' && orb.banks < ORB.banks) {
        reflect(orb, hit);
        travel -= EPS;
        emit({ ...event, type: 'bank', count: orb.banks });
      } else {
        endShot();
        emit({ ...event, type: 'absorb' });
      }
    }
    if (state.orb && orb.range <= EPS) {
      emit({ type: 'absorb', x: orb.x, y: orb.y });
      endShot();
    }
  }

  function guide() {
    const ray = { x: state.x, y: state.y, dx: Math.cos(state.angle), dy: Math.sin(state.angle), banks: 0, range: ORB.range };
    const hit = nextContact(ray, state.level.blocks);
    const points = [[ray.x, ray.y]];
    advance(ray, hit.distance);
    points.push([ray.x, ray.y]);
    if (hit.kind === 'bank') {
      reflect(ray, hit);
      advance(ray, Math.min(190, nextContact(ray, state.level.blocks).distance));
      points.push([ray.x, ray.y]);
    }
    return points;
  }

  function action(input) {
    const command = typeof input === 'string' ? { type: input } : input;
    if (!command) return false;
    switch (command.type ?? command.action) {
      case 'start':
      case 'restart':
        reset(state.index, 'playing');
        return true;
      case 'menu':
        reset(state.index, 'ready');
        return true;
      case 'select_level':
        if (!Number.isInteger(command.level) || !LEVELS[command.level - 1] || state.phase !== 'ready') return false;
        reset(command.level - 1, 'ready');
        return true;
      case 'next_level':
        if (state.phase !== 'win' || state.index + 1 >= LEVELS.length) return false;
        reset(state.index + 1, 'playing');
        return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'aim':
        return aimAt(command.x, command.y);
      case 'fire':
      case 'shoot':
      case 'tap':
        if (command.x !== undefined || command.y !== undefined) {
          return aimAt(command.x, command.y) && launch();
        }
        return launch(command.angle);
      default:
        return false;
    }
  }

  reset(0, 'ready');
  return { state, action, update, guide };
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

  function setup(level = 1) {
    const game = createGame();
    game.action({ type: 'select_level', level });
    game.action('start');
    return game;
  }
  function shot(game, [x, y]) {
    game.action({ type: 'shoot', x, y });
    for (let frame = 0; frame < 240 && game.state.orb; frame++) game.update(1 / 60);
  }

  check('directCharge', 'A direct shot powers the first cell and awards points.', () => {
    const game = setup();
    shot(game, LEVELS[0].solution[0]);
    return game.state.phase === 'win' && game.state.score === 400;
  });

  check('bankRequirement', 'A ringed cell ignores an unbanked shot and accepts a bank.', () => {
    const game = setup(3);
    shot(game, LEVELS[2].cells[0]);
    if (game.state.cells[0].lit) return false;
    shot(game, LEVELS[2].solution[0]);
    return game.state.phase === 'win';
  });

  check('mirrorReturn', 'A teal bumper returns the orb to the first cell.', () => {
    const game = setup(6);
    shot(game, LEVELS[5].solution[0]);
    return game.state.cells[0].lit && !game.state.cells[1].lit;
  });

  check('ammoAndRestart', 'Misses exhaust the stage, and restart restores the orb supply.', () => {
    const game = setup(2);
    for (let attempt = 0; attempt < 3; attempt++) shot(game, [572, 378]);
    if (game.state.phase !== 'loss') return false;
    game.action('restart');
    return game.state.ammo === 3 && game.state.shots === 0 && game.state.phase === 'playing';
  });

  check('pauseAndTick', 'Tick and flight advance during play and freeze during pause.', () => {
    const game = setup();
    game.action('shoot');
    game.update(1 / 60);
    game.action('pause');
    const { x } = game.state.orb;
    game.update(1 / 60);
    if (game.state.tick !== 1 || game.state.orb.x !== x) return false;
    game.action('resume');
    game.update(1 / 60);
    return game.state.tick === 2 && game.state.orb.x > x;
  });

  check('stageProgression', 'Every authored stage is solvable and next level advances the stage.', () => {
    const failed = [];
    for (const [index, level] of LEVELS.entries()) {
      const game = setup(index + 1);
      for (const target of level.solution) shot(game, target);
      if (game.state.phase !== 'win') failed.push(level.name);
      if (index === 0 && (!game.action('next_level') || game.state.index !== 1)) return false;
    }
    if (failed.length) throw new Error('Check stage solutions: ' + failed.join(', '));
    return true;
  });

  return checks;
}
