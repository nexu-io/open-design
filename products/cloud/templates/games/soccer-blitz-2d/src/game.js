import { FIELD, RULES, STAGES } from './config.js';

const midpoint = FIELD.width / 2;
const { left, right } = FIELD;
const radius = RULES.radius;
export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

function athlete(x, face) {
  return { x, z: 0, vx: 0, vz: 0, face, stride: 0, cooldown: 0, swing: 0, usedKick: false };
}

function kickoff(game) {
  game.player = athlete(midpoint - 221, 1);
  game.rival = athlete(midpoint + 221, -1);
  const serve = game.scorer === 'player' ? game.stage.serve + 24 :
    game.scorer === 'rival' ? game.stage.serve - 24 : game.stage.serve;
  game.ball = { x: midpoint + serve, z: radius, vx: 0, vz: 0, spin: 0 };
  game.brain = { next: game.elapsed + game.stage.reaction * 0.65, move: 0, jump: false, kick: false };
  game.lastTouch = '';
}

export function createGame(level = 0, phase = 'title') {
  const stage = STAGES[level];
  const game = {
    level, phase, stage, time: stage.time, score: 0, conceded: 0, volleys: 0,
    streak: 0, bestStreak: 0, tick: 0, elapsed: 0, goalDelay: 0, scorer: '',
    overtime: false, events: [],
  };
  kickoff(game);
  return game;
}

function finish(game, won) {
  game.phase = won ? 'victory' : 'gameover';
  game.events.push({ kind: won ? 'win' : 'loss' });
}

function move(actor, direction, jump, kick, speed, dt) {
  if (direction) actor.face = Math.sign(direction);
  actor.vx += clamp(direction * speed - actor.vx, -RULES.acceleration * dt, RULES.acceleration * dt);
  actor.x = clamp(actor.x + actor.vx * dt, left + 22, right - 22);
  actor.stride += Math.abs(actor.vx) * dt * 0.038;
  if (jump && actor.z === 0) {
    actor.vz = RULES.jump;
    actor.z = 0.01;
  }
  if (actor.z > 0) {
    actor.vz -= RULES.gravity * dt;
    actor.z += actor.vz * dt;
    if (actor.z <= 0) actor.z = actor.vz = 0;
  }
  actor.cooldown = Math.max(0, actor.cooldown - dt);
  actor.swing = Math.max(0, actor.swing - dt);
  if (kick && actor.cooldown === 0) {
    actor.cooldown = RULES.kickCooldown;
    actor.swing = RULES.kickWindow;
    actor.usedKick = false;
  }
}

function rivalInput(game) {
  const { rival, ball, brain, stage } = game;
  if (game.elapsed < brain.next) return brain;
  brain.next = game.elapsed + stage.reaction;
  const predict = clamp(ball.x + ball.vx * 0.13, left + 22, right - 22);
  const guard = stage.style === 'guard' && predict < midpoint - 120 && ball.vx < 150;
  const target = clamp(guard ? midpoint + 145 : predict + 42, left + 22, right - 22);
  brain.move = Math.abs(target - rival.x) < 12 ? 0 : Math.sign(target - rival.x);
  brain.jump = stage.style === 'air' && Math.abs(predict - rival.x) < 105 && ball.z > 65 && ball.z < 185;
  const readableShot = ball.vx < 880 - stage.reaction * 1100;
  brain.kick = readableShot && ball.x < rival.x + 28 &&
    Math.abs(ball.x - rival.x) < 105 && Math.abs(ball.z - rival.z - 28) < 72;
  return brain;
}

function strike(game, actor, rival) {
  const { ball, stage } = game;
  const dx = ball.x - actor.x;
  if (actor.usedKick || actor.swing <= 0 || Math.abs(dx) > RULES.kickRange ||
      Math.abs(ball.z - actor.z - 28) > 62 || (!rival && dx * actor.face < -26)) return;
  actor.usedKick = true;
  const volley = actor.z > 20 && ball.z > 32;
  const dir = rival ? -1 : actor.face;
  const pace = rival ? 420 + stage.speed * 0.59 : 695;
  ball.vx = dir * (pace + (volley ? 140 : 0) + Math.max(0, actor.vx * dir) * 0.17);
  ball.vz = volley ? 122 : rival && stage.style === 'lob' ? 500 : 230;
  game.lastTouch = rival ? 'rival' : 'player';
  if (volley && !rival) game.volleys++;
  game.events.push({ kind: volley ? 'volley' : 'kick', x: ball.x, z: ball.z, dir, rival });
}

function dribble(actor, ball, dt) {
  const dx = ball.x - actor.x;
  if (Math.abs(dx) >= 35 || Math.abs(ball.z - actor.z - 34) >= 45) return;
  const direction = Math.sign(dx) || actor.face;
  ball.x = actor.x + direction * 35;
  if (ball.vx * direction < 95) {
    ball.vx += direction * (190 + Math.max(actor.vx * direction, 0)) * dt * 15;
    ball.vz = Math.max(ball.vz, 55);
  }
}

function goal(game, playerScored) {
  game.scorer = playerScored ? 'player' : 'rival';
  if (playerScored) {
    game.score++;
    game.streak++;
    game.bestStreak = Math.max(game.streak, game.bestStreak);
  } else {
    game.conceded++;
    game.streak = 0;
  }
  game.goalDelay = RULES.goalHold;
  game.events.push({ kind: 'goal', x: game.ball.x, z: game.ball.z, playerScored, streak: game.streak });
}

function moveBall(game, dt) {
  const { ball, stage } = game;
  ball.x += ball.vx * dt;
  ball.z += ball.vz * dt;
  ball.vz -= RULES.gravity * dt;
  if (ball.z < radius) {
    ball.z = radius;
    ball.vz = ball.vz < -92 ? -ball.vz * 0.59 : 0;
    ball.vx *= Math.pow(0.35, dt);
  }
  ball.spin += ball.vx * dt / radius;
  if (ball.x > right || ball.x < left) {
    if (ball.z + radius < stage.bar) {
      goal(game, ball.x > right);
    } else {
      ball.x = clamp(ball.x, left, right);
      ball.vx *= -0.71;
      if (ball.z - radius < stage.bar) {
        ball.vz = Math.abs(ball.vz) * 0.45 + 75;
        game.events.push({ kind: 'post', x: ball.x, z: ball.z });
      }
    }
  }
}

export function stepGame(game, input, dt) {
  if (game.phase !== 'playing' || dt <= 0) return;
  game.tick++;
  game.elapsed += dt;
  if (game.goalDelay > 0) {
    game.goalDelay -= dt;
    if (game.goalDelay > 0) return;
    if (game.overtime || Math.max(game.score, game.conceded) >= game.stage.target) {
      finish(game, game.score > game.conceded);
    } else {
      kickoff(game);
    }
    return;
  }

  game.time = Math.max(0, game.time - dt);
  if (game.time === 0) {
    if (game.score !== game.conceded || game.overtime) {
      finish(game, game.score > game.conceded);
      return;
    }
    game.overtime = true;
    game.time = RULES.overtime;
    game.events.push({ kind: 'overtime' });
  }

  const { player, rival, ball, stage } = game;
  const ai = rivalInput(game);
  move(player, input.move, input.jump, input.kick, RULES.speed, dt);
  move(rival, ai.move, ai.jump, ai.kick, stage.speed, dt);
  strike(game, player, false);
  strike(game, rival, true);
  dribble(player, ball, dt);
  dribble(rival, ball, dt);
  moveBall(game, dt);
}

export function selfTests() {
  const idle = { move: 0, jump: false, kick: false };
  const step = (game, input = idle) => stepGame(game, input, RULES.step);
  const active = () => createGame(0, 'playing');
  const result = {};
  function check(name, detail, probe) {
    try {
      result[name] = { pass: Boolean(probe()), detail };
    } catch (error) {
      result[name] = { pass: false, detail: String(error) };
    }
  }
  check('clock', 'Only playing simulation advances the tick and match clock.', () => {
    const game = createGame();
    step(game);
    if (game.tick !== 0) return false;
    game.phase = 'playing';
    step(game);
    game.phase = 'paused';
    step(game);
    return game.tick === 1 && game.time < game.stage.time;
  });
  check('controls', 'Movement changes horizontal position and jump gains height.', () => {
    const game = active();
    const start = game.player.x;
    step(game, { ...idle, move: 1, jump: true });
    return game.player.x > start && game.player.z > 0;
  });
  check('volley', 'An airborne kick launches the ball and records a volley.', () => {
    const game = active();
    game.player.z = 55;
    Object.assign(game.ball, { x: game.player.x + 48, z: 80 });
    step(game, { ...idle, kick: true });
    return game.ball.vx > 700 && game.volleys === 1 && game.events[0]?.kind === 'volley';
  });
  check('goals', 'Both goal lines count once and a scoring streak resets on conceding.', () => {
    const game = active();
    game.ball.x = right + 1;
    step(game);
    step(game);
    if (game.score !== 1) return false;
    game.goalDelay = 0.001;
    step(game);
    game.ball.x = left - 1;
    step(game);
    return game.conceded === 1 && game.streak === 0 && game.bestStreak === 1;
  });
  check('crossbar', 'A high shot rebounds without scoring.', () => {
    const game = active();
    Object.assign(game.ball, { x: right + 1, z: game.stage.bar, vx: 400 });
    step(game);
    return game.ball.vx < 0 && game.score === 0 && game.events[0]?.kind === 'post';
  });
  check('outcomes', 'A tie triggers golden goal, the next score wins, and a trailing side loses at the buzzer.', () => {
    const game = active();
    game.time = 0;
    step(game);
    if (!game.overtime) return false;
    game.ball.x = right + 1;
    step(game);
    game.goalDelay = 0.001;
    step(game);
    const loss = active();
    loss.time = 0;
    loss.conceded = 1;
    step(loss);
    return game.phase === 'victory' && loss.phase === 'gameover';
  });
  check('stages', 'Ten distinct stages increase rival pace and stay within playable goal dimensions.', () =>
    STAGES.length === 10 && new Set(STAGES.map(stage => stage.name)).size === 10 &&
    STAGES.every((stage, index) => stage.target >= 2 && stage.bar > radius * 4 &&
      (index === 0 || stage.speed > STAGES[index - 1].speed)));
  return result;
}
