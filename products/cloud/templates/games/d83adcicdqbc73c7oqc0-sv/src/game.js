import { LEVELS, RULES, pickupHeight, pulseState, shape } from './config.js';

const STORAGE_SLOT = 'cube-rhythm-dash.progress.v2';
const HALF = RULES.playerSize / 2;

function readProgress(storage) {
  try {
    const entry = JSON.parse(storage?.getItem(STORAGE_SLOT));
    const unlocked = Number.isInteger(entry?.unlocked) ? entry.unlocked : 0;
    const bests = LEVELS.map((_, i) => Math.max(0, Math.floor(Number(entry?.bests?.[i]) || 0)));
    return { unlocked: Math.max(0, Math.min(LEVELS.length - 1, unlocked)), bests };
  } catch {
    return { unlocked: 0, bests: LEVELS.map(() => 0) };
  }
}

export function createGame(storage) {
  const progress = readProgress(storage);
  const game = {
    phase: 'title', index: 0, level: LEVELS[0], custom: false, run: null, tick: 0,
    progress, events: [],
  };

  function emit(type, extra = {}) {
    game.events.push({ type, x: game.run.x, y: game.run.y, ...extra });
  }

  function select(index) {
    if (!Number.isInteger(index) || index < 0 || index > progress.unlocked) return false;
    game.index = index;
    game.level = LEVELS[index];
    game.custom = false;
    return true;
  }

  function start(level) {
    if (level) {
      game.level = level;
      game.custom = true;
    }
    game.run = {
      x: 0, y: 0, vy: 0, angle: 0, grounded: true, triangle: false, airJump: false,
      support: 0, coyote: RULES.coyote, buffer: 0, shield: false, invulnerable: 0,
      items: new Set(), gems: 0, combo: 0, score: 0, beat: 0,
      elapsed: 0, first: 0, reason: '',
    };
    game.events.length = 0;
    game.phase = 'playing';
    emit('start');
    return true;
  }

  function finish() {
    const run = game.run;
    run.score += 500;
    if (run.gems === game.level.gems && run.gems) run.score += 300;
    if (!game.custom) {
      const next = Math.min(LEVELS.length - 1, game.index + 1);
      progress.unlocked = Math.max(progress.unlocked, next);
      progress.bests[game.index] = Math.max(run.score, progress.bests[game.index]);
      try { storage?.setItem(STORAGE_SLOT, JSON.stringify(progress)); } catch { /* Storage may be blocked. */ }
    }
    game.phase = 'victory';
    emit('finish');
  }

  function lose(reason) {
    game.run.reason = reason;
    game.phase = 'gameover';
    emit('crash');
  }

  function hit(object) {
    const run = game.run;
    if (run.invulnerable > 0) return;
    if (run.shield) {
      run.shield = false;
      run.invulnerable = 0.55;
      run.combo = 0;
      emit('shieldHit', { x: object.x });
      return;
    }
    lose({ b: 'Ran into a block', h: 'Ran into a block', l: 'Caught by a pulse gate', x: 'Caught by the boss pulse' }[object.kind] || 'Hit a spike');
  }

  function launch(power, type) {
    const run = game.run;
    run.vy = power;
    run.grounded = false;
    run.coyote = 0;
    run.buffer = 0;
    emit(type);
  }

  function jump(nearby) {
    const run = game.run;
    if (run.buffer <= 0) return;
    const orb = nearby.find((object) => object.kind === 'o' && !run.items.has(object) &&
      Math.hypot(run.x - object.x, run.y + HALF - pickupHeight.o) < 49);
    if (orb && !run.grounded) {
      run.items.add(orb);
      launch(RULES.orbJump, 'orb');
    } else if (run.grounded || run.coyote > 0) {
      launch(run.triangle ? RULES.triangleJump : RULES.cubeJump, 'jump');
    } else if (run.triangle && run.airJump) {
      run.airJump = false;
      launch(RULES.airJump, 'air');
    }
  }

  function collect(nearby, previousX) {
    const run = game.run;
    for (const object of nearby) {
      if (run.items.has(object)) continue;
      const dx = Math.abs(run.x - object.x);
      if (object.kind === 't' && previousX < object.x && run.x >= object.x) {
        run.items.add(object);
        run.triangle = !run.triangle;
        run.airJump = run.triangle;
        emit('form');
      } else if (object.kind === 'j' && dx < shape('j').width / 2 && run.grounded && run.support === 0) {
        run.items.add(object);
        launch(RULES.padJump, 'pad');
      } else if (object.kind === 'q' && dx < 19 && Math.abs(run.y + HALF - pickupHeight.q) < 24) {
        run.items.add(object);
        run.shield = true;
        emit('shield');
      } else if (object.kind === 'g' && dx < 24 && Math.abs(run.y + HALF - pickupHeight.g) < 27) {
        run.items.add(object);
        run.gems++;
        run.combo++;
        const points = 100 + 25 * Math.min(4, run.combo - 1);
        run.score += points;
        emit('gem', { x: object.x, y: pickupHeight.g, points, combo: run.combo });
      }
    }
  }

  function step(dt) {
    if (game.phase !== 'playing' || !(dt > 0)) return;
    game.tick++;
    const { run, level } = game;
    const previousX = run.x;
    const previousY = run.y;
    run.elapsed += dt;
    run.x += level.speed * dt;
    run.invulnerable = Math.max(0, run.invulnerable - dt);
    const beat = Math.floor((run.x + 0.0001) / level.spacing);
    if (beat > run.beat) {
      run.beat = beat;
      run.score += 10;
      emit('beat', { beat });
    }

    while (level.objects[run.first]?.x < run.x - 105) run.first++;
    const nearby = [];
    for (let i = run.first; i < level.objects.length && level.objects[i].x < run.x + 110; i++) {
      nearby.push(level.objects[i]);
    }
    jump(nearby);
    run.buffer = Math.max(0, run.buffer - dt);
    run.coyote = Math.max(0, run.coyote - dt);
    run.vy -= RULES.gravity * dt;
    run.y += run.vy * dt;
    const inPit = nearby.some((object) => object.kind === 'p' &&
      Math.abs(run.x - object.x) < shape('p').width / 2 - 5);
    let support = inPit ? -Infinity : 0;

    for (const object of nearby) {
      if (object.kind !== 'b' && object.kind !== 'h') continue;
      const { width, height } = shape(object.kind);
      if (Math.abs(run.x - object.x) >= width / 2 + HALF - 5) continue;
      if (previousY >= height - 0.01) support = Math.max(support, height);
      else if (run.y < height - 4 && run.y > -RULES.playerSize) hit(object);
      if (game.phase !== 'playing') return;
    }

    if (run.vy <= 0 && run.y <= support && previousY >= support - 0.01) {
      const wasGrounded = run.grounded;
      run.y = support;
      run.vy = 0;
      run.support = support;
      run.grounded = true;
      run.airJump = run.triangle;
      run.coyote = RULES.coyote;
      run.angle = Math.round(run.angle / (Math.PI / 2)) * (Math.PI / 2);
      if (!wasGrounded) emit('land');
    } else {
      run.grounded = false;
      run.angle += dt * (run.triangle ? 4.8 : 6.4);
    }

    collect(nearby, previousX);
    for (const object of nearby) {
      if (!['s', 'd', 'l', 'x'].includes(object.kind)) continue;
      const { width, height } = shape(object.kind);
      const dx = Math.abs(run.x - object.x);
      if (dx >= width / 2 + 7 || run.y < -RULES.playerSize) continue;
      if ((object.kind === 'l' || object.kind === 'x') && pulseState(object, run.x, level.spacing) !== 'active') continue;
      const edge = Math.max(0, dx - 8);
      const hazardHeight = object.kind === 's' ? height * (1 - edge / (width / 2)) : height;
      if (run.y + 4 < hazardHeight) hit(object);
      if (game.phase !== 'playing') return;
    }

    if (run.y < -118) lose('Fell into a gap');
    else if (run.x >= level.finish) finish();
  }

  function action(type) {
    switch (type) {
      case 'start': return game.phase === 'title' && start();
      case 'restart': return start();
      case 'pause':
        if (game.phase !== 'playing') return false;
        game.phase = 'paused';
        return true;
      case 'resume':
        if (game.phase !== 'paused') return false;
        game.phase = 'playing';
        return true;
      case 'next_level':
        return game.phase === 'victory' && !game.custom && select(game.index + 1) && start();
      case 'jump':
      case 'tap':
        if (game.phase !== 'playing') return false;
        game.run.buffer = RULES.buffer;
        return true;
      default: return false;
    }
  }

  function title() {
    select(game.index);
    game.phase = 'title';
    game.run = null;
    game.events.length = 0;
  }

  function getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[game.phase] || game.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.run?.x ?? 0, z: game.run?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function getStats() {
    const run = game.run;
    return {
      tick: game.tick, score: run?.score ?? 0, level: game.custom ? 0 : game.index + 1,
      gemCount: run?.gems ?? 0, combo: run?.combo ?? 0,
      progress: Math.min(100, Math.floor(100 * (run?.x ?? 0) / game.level.finish)),
      elapsed: run?.elapsed ?? 0,
    };
  }

  return Object.assign(game, { select, start, step, action, title, getState, getStats });
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try { results[name] = { pass: Boolean(test()), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  }

  check('bridge_state', 'Ready state exposes a connected player at the origin.', () => {
    const state = createGame().getState();
    return state.phase === 'ready' && state.result === null && state.players[state.selfId].x === 0 && state.players[state.selfId].connected;
  });
  check('live_clock', 'Only playing simulation advances the clock. Polling and pause leave it still.', () => {
    const game = createGame();
    game.action('start');
    game.step(RULES.fixedStep);
    const tick = game.getStats().tick;
    game.action('pause');
    game.step(RULES.fixedStep);
    return tick === 1 && game.getStats().tick === tick && game.getState().phase === 'paused' && game.action('resume');
  });
  check('jump_and_land', 'Jump rises, then settles on the floor.', () => {
    const game = createGame();
    game.action('start');
    game.action('jump');
    game.step(RULES.fixedStep);
    const rose = game.run.y > 0;
    for (let i = 0; i < 90; i++) game.step(RULES.fixedStep);
    return rose && game.run.grounded && game.run.y === 0;
  });
  check('crash_and_retry', 'A spike ends the run and retry starts at the origin.', () => {
    const game = createGame();
    game.action('start');
    for (let i = 0; i < 450 && game.phase === 'playing'; i++) game.step(RULES.fixedStep);
    return game.getState().result === 'loss' && game.action('restart') && game.run.x === 0;
  });
  check('form_and_shield', 'Form gate changes mobility and a shield absorbs one hit.', () => {
    const game = createGame();
    game.start({ ...LEVELS[0], objects: [{ kind: 't', x: 2 }, { kind: 'q', x: 50 }, { kind: 's', x: 100 }] });
    for (let i = 0; i < 75; i++) game.step(RULES.fixedStep);
    return game.run.triangle && game.run.airJump && !game.run.shield && game.phase === 'playing';
  });
  check('campaign_progress', 'Finishing unlocks the next stage and saves its best score.', () => {
    let saved;
    const game = createGame({ getItem: () => saved, setItem: (_, value) => { saved = value; } });
    game.action('start');
    game.run.x = game.level.finish - 1;
    game.step(RULES.fixedStep);
    return game.getState().result === 'win' && createGame({ getItem: () => saved }).progress.bests[0] > 0 &&
      game.action('next_level') && game.index === 1 && game.phase === 'playing';
  });
  check('stage_editor', 'Practice runs finish without writing campaign progress.', () => {
    const game = createGame({ setItem: () => { throw new Error('Unexpected write'); } });
    game.start({ ...LEVELS[0], finish: 1, objects: [] });
    game.step(RULES.fixedStep);
    return game.getState().phase === 'win' && game.progress.unlocked === 0 && game.progress.bests[0] === 0 &&
      game.getStats().level === 0 && !game.action('next_level');
  });
  return results;
}
