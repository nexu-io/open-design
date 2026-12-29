import { FIELD, RULES, STAGES } from './config.js';

const PROFILES = {
  pod: { radius: 13, gravity: 225 },
  rock: { radius: 19, gravity: 0 },
  dart: { radius: 6, gravity: 0 },
};
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const point = ([x, y]) => ({ x, y });

function closest(x, y, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return { x: a.x + dx * t, y: a.y + dy * t };
}

export function createGame() {
  const game = { phase: 'title', level: 0, tick: 0, events: [] };
  const notify = (type, x, y, extra = {}) => game.events.push({ type, x, y, ...extra });

  function load(index, phase = 'playing') {
    if (!Number.isInteger(index) || !STAGES[index]) return false;
    const stage = STAGES[index];
    Object.assign(game, {
      phase, stage, level: index,
      hero: { x: stage.x, y: stage.ground[0][2], vy: 0, walking: false },
      elapsed: 0, accumulator: 0, ink: stage.ink, stroke: [], drawing: false, armed: false,
      hazardIndex: 0, hazards: [], hits: 0, score: 0, combo: 0, lastHit: -Infinity,
      failReason: '', hint: false, events: [],
    });
    return true;
  }

  function strokePoint(x, y) {
    if (game.phase !== 'playing' || game.armed || !game.drawing ||
        !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const next = { x: clamp(x, 5, FIELD.width - 5), y: clamp(y, FIELD.top, FIELD.bottom) };
    const previous = game.stroke.at(-1);
    if (!previous) {
      game.stroke.push(next);
      return true;
    }
    const dx = next.x - previous.x;
    const dy = next.y - previous.y;
    const length = Math.hypot(dx, dy);
    const used = Math.min(length, game.ink);
    if (used < 2 && (used <= 0 || used < game.ink)) return false;
    const segments = Math.ceil(used / 10);
    for (let i = 1; i <= segments; i++) {
      const fraction = used * i / segments / length;
      game.stroke.push({ x: previous.x + dx * fraction, y: previous.y + dy * fraction });
    }
    game.ink -= used;
    return true;
  }

  function begin(x, y) {
    if (game.phase !== 'playing' || game.armed || game.drawing || !Number.isFinite(x) ||
        !Number.isFinite(y) || y < FIELD.top || y > FIELD.bottom) return false;
    game.drawing = true;
    return strokePoint(x, y);
  }

  function cancel() {
    if (!game.drawing) return false;
    game.drawing = false;
    game.stroke = [];
    game.ink = game.stage.ink;
    return true;
  }

  function release() {
    if (game.phase !== 'playing' || !game.drawing) return false;
    if (game.stage.ink - game.ink < RULES.minimumStroke) {
      cancel();
      return false;
    }
    game.drawing = false;
    game.armed = true;
    game.hint = false;
    notify('seal', game.stroke[0].x, game.stroke[0].y);
    return true;
  }

  function finish(phase, reason = '') {
    game.phase = phase;
    game.failReason = reason;
    game.hero.walking = false;
    if (phase === 'victory') game.score += 200 + Math.round(game.ink);
    notify(phase, game.hero.x, game.hero.y - 22);
  }

  function surfacesAt(x) {
    const surfaces = [];
    for (const [left, right, y] of game.stage.ground) {
      if (x >= left && x <= right) surfaces.push(y);
    }
    for (let i = 1; i < game.stroke.length; i++) {
      const a = game.stroke[i - 1];
      const b = game.stroke[i];
      const dx = b.x - a.x;
      if (Math.abs(dx) < .15 || Math.abs(b.y - a.y) > Math.abs(dx) * 1.2) continue;
      const t = (x - a.x) / dx;
      if (t >= 0 && t <= 1) surfaces.push(a.y + (b.y - a.y) * t);
    }
    return surfaces;
  }

  function walk(dt) {
    const { hero, stage } = game;
    const nextX = Math.min(stage.goal, hero.x + RULES.walkSpeed * dt);
    const floor = surfacesAt(nextX);
    const step = floor.filter(y => y >= hero.y - 7 && y <= hero.y + 6).sort((a, b) => a - b)[0];
    const nextY = hero.y + (hero.vy + RULES.gravity * dt) * dt;
    hero.walking = false;
    if (step !== undefined && hero.vy < 85) {
      hero.x = nextX;
      hero.y = step;
      hero.vy = 0;
      hero.walking = true;
    } else if (!floor.some(y => y < hero.y && y > hero.y - 28)) {
      hero.x = nextX;
      const landing = floor.filter(y => y >= hero.y && y <= nextY).sort((a, b) => a - b)[0];
      hero.y = landing ?? nextY;
      hero.vy = landing === undefined ? hero.vy + RULES.gravity * dt : 0;
    }
    if (hero.y > RULES.fallLimit) finish('gameover', 'Mira fell into the ravine. Give her a continuous path.');
    else if (hero.x >= stage.goal && hero.walking) finish('victory');
    else if (game.elapsed >= RULES.bridgeLimit) finish('gameover', 'Mira got stuck. Try a smoother path to the lantern.');
  }

  function deflect(hazard, radius) {
    let hit = null;
    let distance = radius + RULES.inkRadius;
    for (let i = 1; i < game.stroke.length; i++) {
      const foot = closest(hazard.x, hazard.y, game.stroke[i - 1], game.stroke[i]);
      const gap = Math.hypot(hazard.x - foot.x, hazard.y - foot.y);
      if (gap < distance) {
        hit = foot;
        distance = gap;
      }
    }
    if (!hit) return;
    if (hazard.bounces === 0) {
      game.hits++;
      game.combo = game.elapsed - game.lastHit < 1.1 ? game.combo + 1 : 1;
      game.lastHit = game.elapsed;
      const value = 60 + (game.combo - 1) * 25;
      game.score += value;
      notify('block', hit.x, hit.y, { value, combo: game.combo, kind: hazard.kind });
    }
    hazard.bounces++;
    if (hazard.kind === 'dart' || hazard.bounces >= 3) {
      hazard.dead = true;
      return;
    }
    const speed = Math.hypot(hazard.vx, hazard.vy) || 1;
    const nx = distance ? (hazard.x - hit.x) / distance : -hazard.vx / speed;
    const ny = distance ? (hazard.y - hit.y) / distance : -hazard.vy / speed;
    const impact = hazard.vx * nx + hazard.vy * ny;
    hazard.x = hit.x + nx * (radius + RULES.inkRadius + .5);
    hazard.y = hit.y + ny * (radius + RULES.inkRadius + .5);
    if (impact < 0) {
      hazard.vx -= 1.66 * impact * nx;
      hazard.vy -= 1.66 * impact * ny;
    }
  }

  function moveHazards(dt) {
    const { stage, hero } = game;
    while (stage.hazards[game.hazardIndex]?.at <= game.elapsed) {
      game.hazards.push({ ...stage.hazards[game.hazardIndex++], bounces: 0 });
    }
    for (const hazard of game.hazards) {
      const profile = PROFILES[hazard.kind];
      hazard.vy += profile.gravity * dt;
      hazard.x += hazard.vx * dt;
      hazard.y += hazard.vy * dt;
      deflect(hazard, profile.radius);
      if (hazard.dead) continue;
      const body = clamp(hazard.y, hero.y - 32, hero.y - 12);
      if (Math.hypot(hazard.x - hero.x, hazard.y - body) < profile.radius + RULES.heroRadius) {
        const names = { pod: 'a falling seed', rock: 'a boulder', dart: 'a thorn' };
        finish('gameover', `Mira was hit by ${names[hazard.kind]}. Try a different line.`);
        return;
      }
    }
    game.hazards = game.hazards.filter(hazard => !hazard.dead && hazard.y < 560 &&
      hazard.x > -30 && hazard.x < FIELD.width + 30);
  }

  function step(dt) {
    if (!game.armed) return;
    game.elapsed += dt;
    moveHazards(dt);
    if (game.phase !== 'playing') return;
    if (game.stage.mode === 'bridge') walk(dt);
    else if (game.elapsed >= game.stage.duration) finish('victory');
  }

  function update(dt) {
    if (game.phase !== 'playing' || !Number.isFinite(dt)) return;
    game.accumulator += clamp(dt, 0, .05);
    while (game.accumulator >= RULES.step && game.phase === 'playing') {
      game.accumulator -= RULES.step;
      game.tick++;
      step(RULES.step);
    }
  }

  function pause() {
    if (game.phase !== 'playing') return false;
    cancel();
    game.phase = 'paused';
    game.accumulator = 0;
    return true;
  }

  function resume() {
    if (game.phase !== 'paused') return false;
    game.phase = 'playing';
    return true;
  }

  load(0, 'title');
  return { game, load, begin, strokePoint, cancel, release, update, pause, resume };
}

export function runSelfTests() {
  const checks = {};
  const test = (name, run) => {
    try {
      const detail = run();
      checks[name] = { pass: true, detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  const verify = (condition, detail) => { if (!condition) throw new Error(detail); };
  const settle = sim => {
    for (let i = 0; i < 360 && sim.game.phase === 'playing'; i++) sim.update(1 / 60);
  };
  const trace = (sim, path) => {
    const [first, ...rest] = path.map(point);
    sim.begin(first.x, first.y);
    for (const next of rest) sim.strokePoint(next.x, next.y);
    verify(sim.release(), 'The supplied line did not commit.');
  };
  test('Stage catalogue', () => {
    verify(STAGES.length === 10 && STAGES.every(s => s.ink > 0 && s.ground.length), 'Invalid stage data.');
    return 'Ten authored stages with valid terrain and ink budgets.';
  });
  test('Ink budget and cancellation', () => {
    const sim = createGame();
    sim.load(0);
    sim.begin(10, 300);
    sim.strokePoint(350, 300);
    verify(sim.game.ink === 0 && sim.game.stroke.at(-1).x === 225, 'Ink did not clip the line.');
    sim.cancel();
    sim.begin(30, 300);
    verify(!sim.release() && sim.game.ink === STAGES[0].ink, 'A tap spent ink or started a run.');
    return 'Long strokes stop at the ink limit and taps leave ink available.';
  });
  test('Update and pause', () => {
    const sim = createGame();
    sim.update(.05);
    verify(sim.game.tick === 0, 'The title advanced the live clock.');
    sim.load(0);
    sim.update(.05);
    const { tick } = sim.game;
    sim.pause();
    sim.update(.05);
    verify(tick > 0 && sim.game.tick === tick, 'The paused clock moved.');
    sim.resume();
    sim.update(.05);
    verify(sim.game.tick > tick, 'The clock failed to resume.');
    return 'Only playing simulation updates advance the tick counter.';
  });
  test('Shield solutions', () => {
    STAGES.forEach((stage, index) => {
      if (stage.mode !== 'shield') return;
      const sim = createGame();
      sim.load(index);
      trace(sim, stage.hint);
      settle(sim);
      verify(sim.game.phase === 'victory' && sim.game.hits > 0, `${stage.name}: ${sim.game.failReason || sim.game.phase}`);
    });
    return 'Every shield stage has a solution within its ink budget that intercepts a hazard.';
  });
  test('Bridge solutions', () => {
    STAGES.forEach((stage, index) => {
      if (stage.mode !== 'bridge') return;
      const sim = createGame();
      sim.load(index);
      trace(sim, stage.hint);
      settle(sim);
      verify(sim.game.phase === 'victory' && sim.game.hero.x === stage.goal,
        `${stage.name}: ${sim.game.failReason || sim.game.phase} at x=${Math.round(sim.game.hero.x)}, y=${Math.round(sim.game.hero.y)}`);
    });
    return 'Every bridge stage has a path within its ink budget to its lantern.';
  });
  test('Loss and retry', () => {
    const sim = createGame();
    for (const index of [0, 3]) {
      sim.load(index);
      trace(sim, [[24, 275], [50, 275]]);
      settle(sim);
      verify(sim.game.phase === 'gameover', 'An unrelated line prevented a loss.');
    }
    sim.load(3);
    verify(!sim.game.armed && !sim.game.stroke.length && !sim.game.hazards.length &&
      !sim.game.events.length && sim.game.score === 0, 'Retry retained round state.');
    return 'An unprotected heroine can be hit or fall, and retry resets the round.';
  });
  return checks;
}
