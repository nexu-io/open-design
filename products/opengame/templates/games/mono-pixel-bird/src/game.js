import { FIELD, FLIGHT, STAGES } from './config.js';

export const makeRun = (level = 0, phase = 'title') => {
  const stage = STAGES[level];
  return {
    level, phase, stage, tick: 0, score: 0, combo: 0, bestCombo: 0,
    bird: { x: FLIGHT.x, y: FLIGHT.startY, vy: 0, cooldown: 0 },
    gates: stage.centers.map((center, index) => ({
      x: FLIGHT.firstGateX + index * stage.spacing, center, sampled: false, centered: false, passed: false,
    })),
  };
};

export function flap(run) {
  const bird = run.bird;
  if (run.phase !== 'playing' || bird.cooldown > 0) return false;
  bird.vy = FLIGHT.flapVelocity;
  bird.cooldown = FLIGHT.flapCooldown;
  return true;
}

export function step(run, dt, emit = () => {}) {
  if (run.phase !== 'playing') return;
  const { bird, stage, gates } = run;
  run.tick += 1;
  bird.cooldown = Math.max(0, bird.cooldown - dt);
  bird.vy = Math.min(FLIGHT.maxFall, bird.vy + FLIGHT.gravity * dt);
  bird.y += bird.vy * dt;

  for (const gate of gates) gate.x -= stage.speed * dt;
  const hitsBoundary = bird.y - FLIGHT.halfHeight < FIELD.ceiling
    || bird.y + FLIGHT.halfHeight > FIELD.floor;
  const hitsGate = gates.some((gate) => {
    const capLeft = gate.x - FLIGHT.capOverhang;
    const capRight = gate.x + FLIGHT.pipeWidth + FLIGHT.capOverhang;
    return bird.x + FLIGHT.radius > capLeft && bird.x - FLIGHT.radius < capRight
      && Math.abs(bird.y - gate.center) + FLIGHT.halfHeight > stage.gap / 2;
  });

  if (hitsBoundary || hitsGate) {
    run.phase = 'gameover';
    emit('crash', bird.x, bird.y);
    return;
  }
  for (const gate of gates) {
    if (gate.passed) continue;
    if (!gate.sampled && gate.x + FLIGHT.pipeWidth / 2 <= bird.x) {
      gate.sampled = true;
      gate.centered = Math.abs(bird.y - gate.center) <= FLIGHT.perfectWindow;
    }
    if (gate.x + FLIGHT.pipeWidth + FLIGHT.capOverhang >= bird.x - FLIGHT.radius) continue;
    gate.passed = true;
    run.score += 1;
    run.combo = gate.centered ? run.combo + 1 : 0;
    run.bestCombo = Math.max(run.combo, run.bestCombo);
    emit(gate.centered ? 'perfect' : 'point', bird.x, bird.y, run.combo);
    if (run.score === gates.length) {
      run.phase = 'victory';
      emit('clear', bird.x, bird.y);
    }
  }
}

export function createGame(onEvent) {
  let run = makeRun();
  const reset = (level, phase) => {
    run = makeRun(level, phase);
    onEvent('reset');
  };
  return {
    get run() { return run; },
    update(dt) { step(run, dt, onEvent); },
    select(level) {
      if (run.phase === 'title' && Number.isInteger(level) && STAGES[level]) reset(level, 'title');
    },
    action(action) {
      switch (action) {
        case 'start':
          if (run.phase !== 'title') return false;
          reset(run.level, 'playing');
          break;
        case 'restart':
          reset(run.level, 'playing');
          break;
        case 'pause':
          if (run.phase !== 'playing') return false;
          run.phase = 'paused';
          break;
        case 'resume':
          if (run.phase !== 'paused') return false;
          run.phase = 'playing';
          break;
        case 'next_level':
          if (run.phase !== 'victory' || !STAGES[run.level + 1]) return false;
          reset(run.level + 1, 'playing');
          break;
        case 'menu':
          reset(run.level, 'title');
          break;
        case 'flap':
          if (!flap(run)) return false;
          onEvent('flap', run.bird.x, run.bird.y);
          break;
        default: return false;
      }
      return true;
    },
  };
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const dt = FLIGHT.step;
  const grounded = makeRun(0, 'playing');
  grounded.bird.y = FIELD.floor;
  step(grounded, dt);
  const launch = makeRun(0, 'playing');
  const flapped = flap(launch);
  const repeat = flap(launch);
  step(launch, dt);
  const pipe = makeRun(0, 'playing');
  pipe.gates[0].x = pipe.bird.x;
  pipe.bird.y = pipe.gates[0].center + pipe.stage.gap / 2;
  step(pipe, dt);
  const clean = makeRun(0, 'playing');
  clean.gates = [{ x: clean.bird.x - FLIGHT.pipeWidth - FLIGHT.capOverhang - FLIGHT.radius, center: clean.bird.y }];
  step(clean, dt);
  step(clean, dt);
  const play = createGame(() => {});
  play.action('start');
  play.update(dt);
  play.action('pause');
  play.update(dt);
  const held = play.run.phase === 'paused' && play.run.tick === 1;
  play.action('resume');
  play.update(dt);
  const resumed = play.run.tick === 2;
  play.action('restart');

  return {
    stageDesign: check(STAGES.length >= 8 && STAGES.length <= 12 && STAGES.every((stage, index) =>
      stage.centers.every((center) => center - stage.gap / 2 > FIELD.ceiling && center + stage.gap / 2 < FIELD.floor)
      && (!index || stage.speed > STAGES[index - 1].speed && stage.gap < STAGES[index - 1].gap)), 'Every opening fits the course and difficulty increases.'),
    flap: check(flapped && !repeat && launch.bird.y < FLIGHT.startY, 'Flapping rises immediately and filters repeated inputs during cooldown.'),
    boundary: check(grounded.phase === 'gameover', 'Touching the floor ends the run.'),
    gateCollision: check(pipe.phase === 'gameover', 'The gate cap collides outside its open gap.'),
    scoring: check(clean.score === 1 && clean.combo === 1 && clean.phase === 'victory', 'A centered pass scores once and clearing the final gate wins.'),
    pauseClock: check(held && resumed, 'Paused steps freeze the clock and resumed steps advance it.'),
    restart: check(play.run.tick === 0 && play.run.score === 0 && play.run.phase === 'playing', 'Restart creates a fresh run at the selected stage.'),
  };
}
