import { LEVELS, MODES, RULES, VIEW } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const coin = (x, rise, relic = false) => ({ x, y: VIEW.ground - rise, relic, taken: false });

export function buildCourse(level) {
  const gaps = [];
  const hazards = [];
  const coins = [];
  let x = 170;

  for (const [lead, type, width = 0] of level.beats) {
    x += lead;
    if (type === 'gap') {
      gaps.push({ x, width });
      for (let i = 0; i < 5; i++) {
        coins.push(coin(x + width * i / 4, 68 + Math.sin(i * Math.PI / 4) * 47));
      }
      x += width;
    } else if (type === 'rock') {
      hazards.push({ type, x, width: 58 });
      coins.push(coin(x - 48, 70), coin(x, 104), coin(x + 48, 78));
      x += 34;
    } else if (type === 'vine') {
      hazards.push({ type, x, width: width || 92 });
      for (let i = 0; i < 3; i++) coins.push(coin(x + 16 + i * 27, 16));
      x += width || 92;
    } else if (type === 'relic') {
      coins.push(coin(x - 46, 70), coin(x, 138, true), coin(x + 46, 70));
      x += 55;
    } else {
      for (let i = 0; i < 5; i++) coins.push(coin(x + i * 37, 29));
      x += 148;
    }
  }

  return { gaps, hazards, coins, finish: x + 300 };
}

export function createGame(levelIndex = 0, mode = 'trail', phase = 'title') {
  const level = LEVELS[levelIndex];
  return {
    phase, levelIndex, level, mode, ...buildCourse(level),
    x: 0, y: VIEW.ground, vy: 0, grounded: true, jumps: 0, grace: RULES.coyote,
    queuedJump: 0, lastJump: -1, slide: 0, invulnerable: 0, hearts: MODES[mode].hearts,
    time: 0, tick: 0, score: 0, collected: 0, relics: 0, combo: 0,
    bestCombo: 0, comboLeft: 0, meters: 0, events: [],
  };
}

export function boulderX(hazard, time) {
  return hazard.x + Math.sin(time * 3.6 + hazard.x / 177) * 24;
}

export function bodyHeight(game) {
  return game.slide > 0 ? RULES.slideHeight : RULES.standHeight;
}

export function action(game, type) {
  if (game.phase !== 'playing') return false;
  if (type === 'jump') {
    game.queuedJump = RULES.jumpBuffer + (game.jumps === 1 ? RULES.doubleDelay : 0);
  } else if (type === 'slide') {
    if (game.grounded) {
      if (game.slide > 0) return false;
      game.slide = RULES.slide;
      emit(game, 'slide');
    } else if (game.vy < 670) {
      game.vy = 670;
      game.slide = RULES.slide;
      emit(game, 'slide');
    } else {
      return false;
    }
  } else {
    return false;
  }
  return true;
}

function emit(game, type, x = game.x, y = game.y, extra = {}) {
  game.events.push({ type, x, y, ...extra });
}

function loseHeart(game) {
  game.hearts -= 1;
  game.slide = 0;
  game.combo = 0;
  game.comboLeft = 0;
  game.invulnerable = RULES.invulnerability;
  emit(game, 'hit');
  if (game.hearts <= 0) {
    game.phase = 'gameover';
    emit(game, 'loss');
  }
}

function checkHazards(game) {
  if (game.invulnerable > 0) return;
  const top = game.y - bodyHeight(game);
  for (const hazard of game.hazards) {
    if (hazard.type === 'rock') {
      const cx = boulderX(hazard, game.time);
      const cy = VIEW.ground - 28;
      const dx = cx - clamp(cx, game.x - RULES.halfWidth, game.x + RULES.halfWidth);
      const dy = cy - clamp(cy, top, game.y - 3);
      if (dx * dx + dy * dy >= 26 ** 2) continue;
    } else {
      const overlaps = game.x + RULES.halfWidth > hazard.x + 5 &&
        game.x - RULES.halfWidth < hazard.x + hazard.width - 5;
      if (!overlaps || top >= VIEW.ground - 33 || game.y <= VIEW.ground - 118) continue;
    }
    loseHeart(game);
    return;
  }
}

function collect(game) {
  for (const item of game.coins) {
    if (item.taken || Math.abs(game.x - item.x) > (item.relic ? 25 : 22)) continue;
    const top = game.y - bodyHeight(game);
    if (item.y < top - 14 || item.y > game.y + 10) continue;
    item.taken = true;
    game.collected++;
    game.combo++;
    game.comboLeft = RULES.comboTime;
    game.bestCombo = Math.max(game.bestCombo, game.combo);
    const points = (item.relic ? 400 : 60) * Math.min(5, 1 + Math.floor((game.combo - 1) / 4));
    game.relics += Number(item.relic);
    game.score += points;
    emit(game, item.relic ? 'relic' : 'coin', item.x, item.y, { points, combo: game.combo });
  }
}

export function advance(game, dt) {
  if (game.phase !== 'playing' || dt <= 0) return;
  game.tick++;
  game.time += dt;
  game.invulnerable = Math.max(0, game.invulnerable - dt);
  game.slide = Math.max(0, game.slide - dt);
  game.comboLeft = Math.max(0, game.comboLeft - dt);
  if (game.comboLeft === 0) game.combo = 0;

  const first = game.grounded || game.grace > 0;
  const canDouble = game.jumps < 2 && game.time - game.lastJump >= RULES.doubleDelay;
  if (game.queuedJump > 0 && (first || canDouble)) {
    game.jumps = first ? 1 : 2;
    game.lastJump = game.time;
    game.vy = -(first ? RULES.jump : RULES.doubleJump);
    game.slide = 0;
    game.grounded = false;
    game.grace = 0;
    game.queuedJump = 0;
    emit(game, first ? 'jump' : 'double');
  }
  game.queuedJump = Math.max(0, game.queuedJump - dt);
  game.x += game.level.speed * dt;
  game.meters = Math.max(game.meters, Math.floor(game.x / 12));
  const pit = game.gaps.find(({ x, width }) => game.x > x + 3 && game.x < x + width - 3);
  if (!pit && game.vy >= 0 && game.y >= VIEW.ground && game.y < VIEW.ground + 12) {
    if (!game.grounded) emit(game, 'land');
    game.y = VIEW.ground;
    game.vy = 0;
    game.grounded = true;
    game.jumps = 0;
    game.grace = RULES.coyote;
  } else {
    if (game.grounded) {
      game.grounded = false;
      game.jumps = 1;
    }
    game.grace = Math.max(0, game.grace - dt);
    game.vy += RULES.gravity * dt;
    game.y += game.vy * dt;
  }

  if (game.y > VIEW.height + 45) {
    const missed = game.gaps.findLast(({ x }) => x < game.x);
    loseHeart(game);
    if (game.phase === 'gameover') return;
    if (missed) game.x = Math.max(game.x, missed.x + missed.width + 14);
    Object.assign(game, { y: VIEW.ground, vy: 0, grounded: true, jumps: 0, grace: RULES.coyote });
  }
  checkHazards(game);
  if (game.phase !== 'playing') return;
  collect(game);
  if (game.x >= game.finish) {
    game.x = game.finish;
    game.score += 500 + game.hearts * 250;
    game.phase = 'victory';
    emit(game, 'win');
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, verify) {
    try {
      checks[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  const start = (mode = 'trail') => createGame(0, mode, 'playing');
  const step = (game, count = 1) => {
    for (let i = 0; i < count; i++) advance(game, RULES.step);
  };

  check('authoredCourses', 'Ten distinct courses with a widening gap range and one relic per course.', () => {
    const courses = LEVELS.map(buildCourse);
    const span = course => Math.max(...course.gaps.map(gap => gap.width));
    return courses.length === 10 && new Set(courses.map(course => course.finish)).size === 10 &&
      courses.every(course => course.coins.filter(item => item.relic).length === 1) &&
      span(courses.at(-1)) > span(courses[0]);
  });
  check('doubleJump', 'The first and second jumps lift the runner. A third jump stays buffered.', () => {
    const game = start();
    action(game, 'jump');
    step(game, 24);
    const first = game.jumps === 1 && game.y < VIEW.ground - 30;
    action(game, 'jump');
    step(game);
    const second = game.jumps === 2 && game.vy < -550;
    action(game, 'jump');
    step(game);
    return first && second && game.queuedJump > 0 && game.jumps === 2;
  });
  check('slideClearance', 'A ground slide fits beneath a vine that hits a standing runner.', () => {
    const standing = start();
    const sliding = start();
    const vine = standing.hazards.find(hazard => hazard.type === 'vine');
    standing.x = sliding.x = vine.x - 12;
    action(sliding, 'slide');
    step(standing, 30);
    step(sliding, 30);
    return standing.hearts === 2 && sliding.hearts === 3;
  });
  check('pickupScoring', 'Picking up a coin once updates both score and combo.', () => {
    const game = start();
    game.x = game.coins[0].x - 6;
    step(game, 2);
    return game.coins[0].taken && game.score === 60 && game.collected === 1 && game.combo === 1;
  });
  check('pitRecovery', 'A fall uses a heart in Trail Run and ends a One Heart run.', () => {
    const trail = start();
    const flawless = start('flawless');
    trail.x = flawless.x = trail.gaps[0].x + 6;
    step(trail, 80);
    step(flawless, 80);
    return trail.hearts === 2 && trail.grounded && flawless.phase === 'gameover';
  });
  check('fixedTick', 'Only steps during play advance the simulation clock.', () => {
    const game = start();
    step(game, 5);
    game.phase = 'paused';
    step(game, 5);
    return game.tick === 5;
  });
  check('finishGate', 'Crossing the finish awards the stage bonus and stops simulation.', () => {
    const game = start();
    game.x = game.finish - 1;
    step(game, 4);
    return game.phase === 'victory' && game.score === 1250 && game.tick === 1;
  });
  return checks;
}
