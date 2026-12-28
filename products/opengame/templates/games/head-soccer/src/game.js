import { BRIDGE_PHASE, FIELD, OVERTIME_SECONDS, PLAYER, STAGES } from './config.js';

const { width, leftGoal, rightGoal, goalHeight, ballRadius, gravity } = FIELD;
const center = width / 2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const towards = (value, target, step) => value + clamp(target - value, -step, step);

function footballer(x, side) {
  return { x, z: 0, vx: 0, vz: 0, side, facing: side, kick: 0, hit: false, gait: 0, header: 0 };
}

export function createGame() {
  const game = {
    phase: 'title', level: 0, tick: 0, elapsed: 0, events: [], move: 0,
    jump: false, kick: false, burst: 0, burstDirection: 0,
    score: [0, 0], combo: 0, bestCombo: 0, shots: 0, headers: 0,
  };

  function clearInput() {
    game.move = game.burst = 0;
    game.jump = game.kick = false;
  }

  function resetRally(server = 1) {
    game.player = footballer(center - 139, 1);
    game.cpu = footballer(center + 139, -1);
    game.ball = { x: center, z: 103, vx: -88 * server, vz: 50, spin: 0, last: 0 };
    game.serve = 0.64;
    game.cpuWait = 0;
    game.cpuMove = 0;
    game.slowBall = 0;
  }

  function setup(level, phase) {
    game.level = level;
    game.stage = STAGES[level];
    game.phase = phase;
    game.score = [0, 0];
    game.combo = game.bestCombo = game.shots = game.headers = 0;
    game.cpuKicks = 0;
    game.remaining = game.stage.seconds;
    game.extra = false;
    game.goalDelay = 0;
    game.events.length = 0;
    clearInput();
    resetRally();
  }

  function finish(index) {
    game.phase = index === 0 ? 'victory' : 'gameover';
    clearInput();
    game.events.push({ type: index === 0 ? 'win' : 'loss' });
  }

  function goal(index) {
    game.score[index]++;
    game.goalDelay = 0.97;
    game.server = index === 0 ? -1 : 1;
    game.events.push({ type: 'goal', index, x: game.ball.x, z: game.ball.z, combo: game.combo });
    game.combo = 0;
    if (game.extra || game.score[index] >= game.stage.target) finish(index);
  }

  function action(input) {
    const { type, level } = typeof input === 'string' ? { type: input } : input ?? {};
    switch (type) {
      case 'start':
        setup(Number.isInteger(level) ? clamp(level - 1, 0, STAGES.length - 1) : game.level, 'playing');
        return true;
      case 'restart':
        setup(game.level, 'playing');
        return true;
      case 'title':
        setup(game.level, 'title');
        return true;
      case 'select':
        if (game.phase !== 'title' || !Number.isInteger(level)) return false;
        setup(clamp(level - 1, 0, STAGES.length - 1), 'title');
        return true;
      case 'next_level':
        if (game.phase !== 'victory' || game.level >= STAGES.length - 1) return false;
        setup(game.level + 1, 'playing');
        return true;
      case 'pause':
        if (game.phase !== 'playing') return false;
        game.phase = 'paused';
        clearInput();
        return true;
      case 'resume':
        if (game.phase !== 'paused') return false;
        game.phase = 'playing';
        return true;
      default:
        if (game.phase !== 'playing') return false;
    }
    switch (type) {
      case 'left':
      case 'move_left':
      case 'right':
      case 'move_right':
        game.burstDirection = type.endsWith('left') ? -1 : 1;
        game.burst = .23;
        return true;
      case 'jump':
        game.jump = true;
        return true;
      case 'kick':
      case 'shoot':
      case 'tap':
        game.kick = true;
        return true;
      default:
        return false;
    }
  }

  function moveActor(actor, direction, jumping, kicking, speed, jumpScale, dt) {
    actor.vx = towards(actor.vx, direction * speed, PLAYER.acceleration * dt);
    actor.x = clamp(actor.x + actor.vx * dt, leftGoal + 18, rightGoal - 18);
    if (Math.abs(actor.vx) > 15) actor.gait += Math.abs(actor.vx) * dt * .043;
    actor.z = Math.max(0, actor.z + actor.vz * dt);
    actor.vz = actor.z > 0 ? actor.vz - gravity * dt : 0;
    actor.kick = Math.max(0, actor.kick - dt);
    actor.header = Math.max(0, actor.header - dt);
    if (jumping && actor.z === 0) {
      actor.vz = PLAYER.jump * jumpScale;
      actor.z = .01;
      if (actor.side === 1) game.events.push({ type: 'jump' });
    }
    if (kicking && actor.kick === 0) {
      actor.hit = false;
      actor.kick = PLAYER.kickDuration;
      if (actor.side === 1) game.events.push({ type: 'swing' });
    }
    const ballSide = Math.sign(game.ball.x - actor.x);
    if (Math.abs(game.ball.x - actor.x) > 12) actor.facing = ballSide;
  }

  function contact(actor) {
    const ball = game.ball;
    const dx = ball.x - actor.x;
    const dz = ball.z - actor.z;
    const boost = actor.side === 1 ? 1 : game.stage.shot;
    if (actor.kick > PLAYER.kickDuration - PLAYER.kickWindow && !actor.hit &&
        dx * actor.facing >= -15 && Math.abs(dx) < PLAYER.kickReach && dz > -19 && dz < PLAYER.kickHeight) {
      actor.hit = true;
      const chip = actor.side === -1 && ++game.cpuKicks % 3 === 0 && actor.z < 18;
      ball.vx = actor.side * (640 + .27 * Math.abs(actor.vx)) * boost;
      ball.vz = chip ? 417 : (actor.z > 14 ? 155 : 260) * boost;
      strike(actor, 'kick');
      return;
    }

    const headOffset = dz - PLAYER.headHeight;
    const headDistance = Math.hypot(dx, headOffset);
    const separation = PLAYER.radius + ballRadius;
    if (headDistance < separation) {
      const nx = headDistance > .01 ? dx / headDistance : actor.side;
      const nz = headDistance > .01 ? headOffset / headDistance : 0;
      ball.x = actor.x + nx * separation;
      ball.z = actor.z + PLAYER.headHeight + nz * separation;
      const approach = (ball.vx - actor.vx) * nx + (ball.vz - actor.vz) * nz;
      if (approach < 0) {
        const attack = actor.header === 0 && (actor.z > 12 || actor.vx * actor.side > 70) && dx * actor.side >= -8;
        if (attack) {
          actor.header = .22;
          ball.vx = actor.side * (400 + .35 * Math.abs(actor.vx)) * boost;
          ball.vz = actor.z > 12 ? 135 : 270;
          strike(actor, 'header');
        } else {
          ball.vx -= 1.56 * approach * nx;
          ball.vz -= 1.56 * approach * nz;
        }
      }
      return;
    }

    if (Math.abs(dx) < 27 && dz > -10 && dz < 43) {
      const side = Math.sign(dx) || actor.side;
      ball.x = actor.x + side * 27;
      if ((ball.vx - actor.vx) * side < 0) {
        ball.vx = side * (90 + Math.abs(actor.vx) * .7);
        ball.vz = Math.max(95, ball.vz);
      }
    }
  }

  function strike(actor, type) {
    if (actor.side === 1) {
      game.shots++;
      if (type === 'header') game.headers++;
      game.combo++;
      game.bestCombo = Math.max(game.bestCombo, game.combo);
    } else {
      game.combo = 0;
    }
    game.ball.last = actor.side;
    game.events.push({ type, index: actor.side === 1 ? 0 : 1, x: game.ball.x, z: game.ball.z, combo: game.combo });
  }

  function updateCpu(dt) {
    const { cpu, ball, stage } = game;
    game.cpuWait -= dt;
    let jump = false;
    let kick = false;
    if (game.cpuWait <= 0) {
      game.cpuWait = stage.reaction;
      const predicted = ball.x + ball.vx * (.12 - stage.reaction * .19);
      const pursuit = game.extra ? Math.min(stage.pressure, .25) : stage.pressure;
      const target = clamp(predicted + 31, width * pursuit, rightGoal - 27);
      game.cpuMove = Math.abs(target - cpu.x) > 13 ? Math.sign(target - cpu.x) : 0;
      const near = Math.abs(ball.x - cpu.x);
      jump = near < 120 && ball.z > 106 && ball.z < 220 && ball.vz < 140;
      kick = near < 70 && ball.z - cpu.z < 71 && ball.z - cpu.z > -16 && ball.x < cpu.x + 12;
    }
    moveActor(cpu, game.cpuMove, jump, kick, PLAYER.speed * stage.speed, stage.jump, dt);
  }

  function updateBall(dt) {
    const ball = game.ball;
    ball.x += ball.vx * dt;
    ball.z += ball.vz * dt;
    ball.vz -= gravity * dt;
    ball.spin += ball.vx * dt / ballRadius * .7;

    if (ball.z <= ballRadius) {
      ball.z = ballRadius;
      if (ball.vz < -95) {
        if (ball.vz < -230) game.events.push({ type: 'bounce', x: ball.x, z: ball.z });
        ball.vz *= -.66;
      } else {
        ball.vz = 0;
        ball.vx *= Math.pow(.2, dt);
      }
    }
    if (ball.z > 369) {
      ball.z = 369;
      ball.vz = -Math.abs(ball.vz) * .65;
    }

    for (const line of [leftGoal, rightGoal]) {
      const dx = ball.x - line;
      const dz = ball.z - goalHeight;
      const distance = Math.hypot(dx, dz);
      const radius = ballRadius + 4;
      if (distance > 0 && distance < radius) {
        const nx = dx / distance;
        const nz = dz / distance;
        ball.x = line + nx * radius;
        ball.z = goalHeight + nz * radius;
        const approach = ball.vx * nx + ball.vz * nz;
        if (approach < 0) {
          ball.vx -= 1.8 * approach * nx;
          ball.vz -= 1.8 * approach * nz;
          game.events.push({ type: 'post', x: ball.x, z: ball.z });
        }
      }
    }
    if (ball.z + ballRadius < goalHeight - 4) {
      if (ball.x <= leftGoal - ballRadius) goal(1);
      if (ball.x >= rightGoal + ballRadius) goal(0);
    }
    if (ball.x < leftGoal - 23 || ball.x > rightGoal + 23) {
      ball.x = clamp(ball.x, leftGoal - 23, rightGoal + 23);
      ball.vx *= -.72;
    }
    game.slowBall = ball.z === ballRadius && Math.abs(ball.vx) < 25 ? game.slowBall + dt : 0;
    if (game.slowBall > 2.7) {
      ball.vx = ball.x < center ? 210 : -210;
      ball.vz = 295;
      game.slowBall = 0;
    }
  }

  function step(dt) {
    if (game.phase !== 'playing' || dt <= 0) return;
    game.tick++;
    game.elapsed += dt;
    if (game.goalDelay > 0) {
      game.goalDelay = Math.max(0, game.goalDelay - dt);
      if (!game.goalDelay) resetRally(game.server);
      game.jump = game.kick = false;
      return;
    }

    const direction = game.move || (game.burst > 0 ? game.burstDirection : 0);
    game.burst = Math.max(0, game.burst - dt);
    moveActor(game.player, direction, game.jump, game.kick, PLAYER.speed, 1, dt);
    game.jump = game.kick = false;
    if (game.serve > 0) {
      game.serve = Math.max(0, game.serve - dt);
      if (!game.serve) game.events.push({ type: 'whistle' });
      return;
    }

    let remainingStep = dt;
    while (remainingStep > 0 && game.phase === 'playing' && game.goalDelay === 0) {
      const slice = Math.min(remainingStep, 1 / 180);
      updateCpu(slice);
      updateBall(slice);
      if (!game.goalDelay) {
        contact(game.player);
        contact(game.cpu);
      }
      remainingStep -= slice;
    }

    if (game.phase !== 'playing' || game.goalDelay > 0) return;
    game.remaining = Math.max(0, game.remaining - dt);
    if (game.remaining > 0) return;
    if (game.extra) {
      finish(1);
    } else if (game.score[0] !== game.score[1]) {
      finish(game.score[0] > game.score[1] ? 0 : 1);
    } else {
      game.extra = true;
      game.remaining = OVERTIME_SECONDS;
      game.events.push({ type: 'extra' });
    }
  }

  function getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
      phase: BRIDGE_PHASE[game.phase] ?? game.phase,
      result: game.phase === 'victory' ? 'win' : game.phase === 'gameover' ? 'loss' : null,
    };
  }

  function getStats() {
    return {
      score: game.score[0], opponentScore: game.score[1], level: game.level + 1,
      tick: game.tick, seconds: Math.ceil(game.remaining), elapsed: game.elapsed,
      shots: game.shots, headers: game.headers, combo: game.combo, bestCombo: game.bestCombo,
    };
  }

  setup(0, 'title');
  return Object.assign(game, { action, step, clearInput, getState, getStats });
}

export function runSelfTests() {
  const result = {};
  function check(name, detail, verify) {
    try {
      result[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      result[name] = { pass: false, detail: String(error) };
    }
  }
  function playing(level = 1) {
    const game = createGame();
    game.action({ type: 'start', level });
    game.serve = 0;
    return game;
  }
  function placeBall(game, x, z, vx) {
    Object.assign(game.ball, { x, z, vx, vz: 0 });
    game.step(1 / 60);
  }

  check('stage selection', 'All ten stages start with their authored rules and a fresh score.', () =>
    STAGES.length === 10 && STAGES.every((stage, index) => {
      const game = playing(index + 1);
      return game.remaining === stage.seconds && game.stage.target === stage.target &&
        game.getStats().level === index + 1 && game.getStats().score === 0;
    }));

  check('live movement', 'The bridge reports movement and a grounded jump through the live coordinates.', () => {
    const game = playing();
    const start = game.getState().players['player-1'].x;
    game.action('right');
    game.action('jump');
    for (let frame = 0; frame < 8; frame++) game.step(1 / 60);
    const player = game.getState().players['player-1'];
    return player.x > start && player.z > 20;
  });

  check('shot contact', 'A close-range shot accelerates the ball and increments the shot counter.', () => {
    const game = playing();
    Object.assign(game.ball, { x: game.player.x + 47, z: 26 });
    game.action('kick');
    game.step(1 / 60);
    return game.ball.vx > 500 && game.getStats().shots === 1;
  });

  check('goal geometry', 'A low ball scores while a ball above the crossbar stays in play.', () => {
    const game = playing();
    placeBall(game, rightGoal + 12, goalHeight + 55, 310);
    const clear = game.score[0] === 0;
    placeBall(game, rightGoal + 12, ballRadius + 12, 310);
    return clear && game.score[0] === 1 && game.goalDelay > 0;
  });

  check('match outcomes', 'A winning goal advances the cup and a CPU winner reports a loss.', () => {
    const game = playing();
    game.score[0] = game.stage.target - 1;
    placeBall(game, rightGoal + 12, 30, 300);
    const win = game.getState().result === 'win' && game.action('next_level') && game.getStats().level === 2;
    game.serve = 0;
    game.score[1] = game.stage.target - 1;
    placeBall(game, leftGoal - 12, 30, -300);
    return win && game.getState().result === 'loss';
  });

  check('pause and ticks', 'Reading stats and stepping paused matches leaves ticks unchanged.', () => {
    const game = playing();
    game.step(1 / 60);
    const { tick } = game.getStats();
    game.action('pause');
    game.step(1 / 60);
    const frozen = game.getStats().tick === tick && game.getState().phase === 'paused';
    game.action('resume');
    game.step(1 / 60);
    return frozen && game.getStats().tick === tick + 1;
  });

  check('golden goal', 'Overtime ends on the next goal or when the draw runs out of time.', () => {
    const game = playing();
    game.remaining = .01;
    game.step(1 / 60);
    if (!game.extra || game.getState().phase !== 'playing') return false;
    placeBall(game, rightGoal + 12, 30, 300);
    const drawn = playing();
    drawn.extra = true;
    drawn.remaining = .01;
    drawn.step(1 / 60);
    return game.getState().result === 'win' && drawn.getState().result === 'loss';
  });

  return result;
}
