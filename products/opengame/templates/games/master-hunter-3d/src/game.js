import { RANGE, STAGES } from './config.js';

const patterns = ['surge', 'wave', 'hop', 'switch'];

function moveTarget(target, stage, elapsed) {
  const clock = elapsed * stage.speed / (RANGE.halfWidth * 2) * (1 + target.lane * .09);
  const phase = (clock + target.offset) % 2;
  const progress = phase < 1 ? phase : 2 - phase;
  const lap = Math.floor((clock + target.offset) / 2);
  const pattern = stage.pattern === 'mixed' ? patterns[(target.lane + lap) % patterns.length] : stage.pattern;
  let along = progress;
  if (pattern === 'surge') along -= Math.sin(progress * Math.PI * 2) * .105;
  if (pattern === 'switch') along = progress + Math.sin(progress * Math.PI * 3) * .105;
  target.x = (along * 2 - 1) * RANGE.halfWidth * target.direction;
  target.y = RANGE.targetHeight;
  if (pattern === 'wave') target.y += Math.sin(elapsed * 3.8 + target.lane) * .34;
  if (pattern === 'hop') target.y += Math.max(0, Math.sin(elapsed * 4.6 + target.lane * 2)) ** 2 * .76;
}

export function createGame() {
  const state = { phase: 'title', level: 0, elapsed: 0, tick: 0, targets: [] };
  const stage = () => STAGES[state.level];

  function setup(phase) {
    const config = stage();
    Object.assign(state, {
      phase, elapsed: 0, bonusTime: 0, remaining: config.seconds, score: 0, hits: 0, shots: 0,
      combo: 0, bestCombo: 0, bullseyes: 0, cooldown: 0,
      targets: config.lanes.map((lane, index) => ({
        lane, z: RANGE.lanes[lane], radius: config.radius,
        offset: (index * .43 + .29 + state.level * .04) % 1,
        direction: index % 2 ? -1 : 1, respawn: 0
      }))
    });
    state.targets.forEach(target => moveTarget(target, config, 0));
  }

  function select(level) {
    if (state.phase !== 'title' || !Number.isInteger(level) || !STAGES[level]) return false;
    state.level = level;
    setup('title');
    return true;
  }

  function start() {
    if (state.phase !== 'title') return false;
    setup('playing');
    return true;
  }

  function restart() {
    setup('playing');
    return true;
  }

  function next() {
    if (state.phase !== 'victory' || state.level >= STAGES.length - 1) return false;
    state.level++;
    return restart();
  }

  function pause() {
    if (state.phase !== 'playing') return false;
    state.phase = 'paused';
    return true;
  }

  function resume() {
    if (state.phase !== 'paused') return false;
    state.phase = 'playing';
    return true;
  }

  function extendTime(seconds = 15) {
    if (state.phase !== 'gameover' || !(seconds > 0)) return false;
    state.elapsed = Math.min(state.elapsed, stage().seconds + (state.bonusTime || 0));
    state.bonusTime = (state.bonusTime || 0) + seconds;
    state.remaining = Math.max(0, stage().seconds + state.bonusTime - state.elapsed);
    state.cooldown = 0;
    state.phase = 'playing';
    return true;
  }

  function update(dt) {
    const playing = state.phase === 'playing';
    if (!playing && state.phase !== 'title') return;
    state.elapsed += dt;
    if (playing) {
      state.tick++;
      state.remaining = Math.max(0, stage().seconds + (state.bonusTime || 0) - state.elapsed);
      state.cooldown = Math.max(0, state.cooldown - dt);
      if (state.remaining === 0) state.phase = 'gameover';
    }
    for (const target of state.targets) {
      target.respawn = Math.max(0, target.respawn - dt);
      moveTarget(target, stage(), state.elapsed);
    }
  }

  function fire(hit) {
    if (state.phase !== 'playing' || state.cooldown > 0) return null;
    state.cooldown = RANGE.shotCooldown;
    state.shots++;
    if (!hit || !state.targets.includes(hit.target) || hit.target.respawn > 0 || hit.distance > 1) {
      state.combo = 0;
      return { type: 'miss' };
    }
    const bullseye = hit.distance <= .30;
    hit.target.respawn = RANGE.respawnTime;
    state.hits++;
    state.combo++;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    if (bullseye) state.bullseyes++;
    const bonus = Math.min((state.combo - 1) * RANGE.streakStep, RANGE.maxStreakBonus);
    const points = RANGE.points + bonus + (bullseye ? RANGE.bullseyeBonus : 0);
    state.score += points;
    if (state.hits >= stage().quota) state.phase = 'victory';
    return { type: bullseye ? 'bullseye' : 'hit', points, combo: state.combo, target: hit.target };
  }

  setup('title');
  return { state, select, start, restart, next, pause, resume, extendTime, update, fire, title: () => setup('title') };
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, verify) => {
    try { results[name] = { pass: Boolean(verify(createGame())), detail }; }
    catch (error) { results[name] = { pass: false, detail: String(error) }; }
  };
  const center = game => ({ target: game.state.targets[0], distance: 0 });
  check('stageSelection', 'All ten stages are selectable with escalating quotas.', game =>
    STAGES.length === 10 && STAGES.every((stage, level) =>
      game.select(level) && game.state.targets.length === stage.lanes.length &&
      (level === 0 || stage.quota >= STAGES[level - 1].quota)));
  check('simulationTick', 'Only active simulation steps advance the tick and move targets.', game => {
    game.update(.1);
    if (game.state.tick !== 0) return false;
    game.start();
    const before = game.state.targets[0].x;
    game.update(.1);
    return game.state.tick === 1 && game.state.targets[0].x !== before;
  });
  check('precisionAndStreak', 'Bullseyes and consecutive hits earn points, and a miss clears the streak.', game => {
    game.start();
    const first = game.fire(center(game));
    game.update(.7);
    const second = game.fire(center(game));
    game.update(.7);
    game.fire(null);
    return first.type === 'bullseye' && first.points > RANGE.points && second.points > first.points &&
      game.state.combo === 0 && game.state.bestCombo === 2 && game.state.shots === 3;
  });
  check('cooldownAndRespawn', 'A fired target disappears before returning and shots obey the cooldown.', game => {
    game.start();
    const hit = center(game);
    game.fire(hit);
    const cooldown = game.fire(hit) === null;
    game.update(.25);
    const unavailable = hit.target.respawn > 0 && game.fire(hit).type === 'miss';
    game.update(.5);
    return cooldown && unavailable && hit.target.respawn === 0 && game.fire(hit).type === 'bullseye';
  });
  check('pauseResume', 'Pausing freezes time and shots until the range resumes.', game => {
    game.start();
    game.update(.1);
    game.pause();
    const before = game.state.remaining;
    game.update(1);
    return game.state.remaining === before && game.state.tick === 1 &&
      game.fire(center(game)) === null && game.resume() && game.state.phase === 'playing';
  });
  check('stageClear', 'Clearing the quota unlocks next-stage play with fresh score.', game => {
    game.start();
    for (let i = 0; i < STAGES[0].quota; i++) {
      game.fire(center(game));
      game.update(.7);
    }
    return game.state.phase === 'victory' && game.next() && game.state.level === 1 &&
      game.state.score === 0 && game.state.phase === 'playing';
  });
  check('timeoutAndRestart', 'Time expiry ends the round and restart restores the clock.', game => {
    game.start();
    game.update(STAGES[0].seconds);
    return game.state.phase === 'gameover' && game.restart() &&
      game.state.phase === 'playing' && game.state.remaining === STAGES[0].seconds;
  });
  return results;
}
