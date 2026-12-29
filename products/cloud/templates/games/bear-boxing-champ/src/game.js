import { RULES as R, STAGES } from './config.js';

const live = 'playing';
const clamp = (n, max) => Math.min(max, Math.max(0, n));

export function createGame(emit = () => {}) {
  let state;
  const stage = () => STAGES[state.level];
  const event = (type, data = {}) => emit({ type, ...data });

  function reset(level = 0, phase = 'title', score = 0) {
    state = {
      level, phase, score, tick: 0, elapsed: 0, hp: R.health, rivalHp: STAGES[level].hp,
      charge: 0, streak: 0, best: 0, landed: 0, dodges: 0, attack: 0,
      beat: 'neutral', beatTime: R.opening, side: 0, x: 0, z: 0,
      move: '', moveTime: 0, cooldown: 0, lastSide: 0, lastJab: -Infinity,
      recoil: 0, comboTime: 0, comboHits: 0
    };
  }

  function finish(phase) {
    state.phase = phase;
    event(phase);
  }

  function hit(damage, type, side) {
    const remaining = state.rivalHp - damage;
    state.rivalHp = type === 'combo' ? Math.max(1, remaining) : clamp(remaining, stage().hp);
    state.recoil = 0.25;
    state.landed++;
    state.streak++;
    state.best = Math.max(state.best, state.streak);
    const points = damage * 10 + Math.min(state.streak - 1, 9) * 15;
    state.score += points;
    event(type, { side, points, streak: state.streak });
    if (state.rivalHp === 0) finish('victory');
  }

  function press(side) {
    if (state.comboTime > 0) return false;
    if (state.beat === 'windup') {
      state.move = 'weave';
      state.moveTime = R.dodgeWindow;
      state.x = side;
      state.z = -0.3;
      return true;
    }
    if (state.cooldown > 0) return false;
    const counter = state.beat === 'counter';
    const chained = side !== state.lastSide && state.elapsed - state.lastJab < R.jabWindow;
    state.lastSide = side;
    state.lastJab = state.elapsed;
    state.move = 'jab';
    state.moveTime = R.jabDelay;
    state.cooldown = R.jabDelay;
    state.x = side * 0.36;
    state.z = 0.35;
    state.charge = clamp(state.charge + (counter ? R.counterCharge : R.jabCharge), R.chargeMax);
    hit((counter ? R.counterDamage : R.jabDamage) + (chained ? 2 : 0), counter ? 'counter' : 'jab', side);
    return true;
  }

  function update(dt) {
    if (state.phase !== live || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, R.maxFrame);
    state.tick++;
    state.elapsed += dt;
    state.moveTime = Math.max(0, state.moveTime - dt);
    state.cooldown = Math.max(0, state.cooldown - dt);
    state.recoil = Math.max(0, state.recoil - dt);
    if (!state.moveTime) {
      const returnStep = Math.max(0, 1 - 10 * dt);
      state.x *= returnStep;
      state.z *= returnStep;
    }
    if (state.comboTime > 0) {
      state.comboTime = Math.max(0, state.comboTime - dt);
      if (state.comboHits < 3 && R.comboLength - state.comboTime >= R.comboBeat * (state.comboHits + 1)) {
        state.comboHits++;
        hit(R.comboDamage / 3, state.comboHits === 3 ? 'uppercut' : 'combo', state.comboHits === 2 ? -1 : 1);
      }
      return;
    }
    state.beatTime -= dt;
    if (state.beatTime > 0) return;
    if (state.beat !== 'windup') {
      state.beat = 'windup';
      state.side = stage().pattern[state.attack % stage().pattern.length];
      state.beatTime = stage().windup;
      event('tell', { side: state.side });
      return;
    }
    state.attack++;
    if (state.move === 'weave' && state.moveTime > 0 && Math.sign(state.x) === -state.side) {
      state.dodges++;
      state.score += 100;
      state.charge = clamp(state.charge + R.dodgeCharge, R.chargeMax);
      state.beat = 'counter';
      state.beatTime = stage().rest;
      event('dodge', { side: -state.side });
    } else {
      state.hp = clamp(state.hp - stage().damage, R.health);
      state.streak = 0;
      state.lastJab = -Infinity;
      state.beat = 'neutral';
      state.beatTime = stage().rest;
      event('hurt', { side: state.side });
      if (!state.hp) finish('gameover');
    }
  }

  function action(type, level) {
    if (type === 'start' || type === 'restart' || (type === 'next_level' && state.phase === 'victory')) {
      if (type === 'next_level' && state.level === STAGES.length - 1) return false;
      const next = type === 'next_level';
      const selected = Number.isInteger(level) ? clamp(level, STAGES.length - 1) : state.level;
      reset(next ? state.level + 1 : type === 'restart' ? state.level : selected, live, next ? state.score : 0);
      event('bell');
      return true;
    }
    if (type === 'select' && state.phase === 'title' && Number.isInteger(level)) {
      reset(clamp(level, STAGES.length - 1));
      return true;
    }
    if (type === 'title') {
      reset(state.level);
      event('title');
      return true;
    }
    if (type === 'pause' && state.phase === live) {
      state.phase = 'paused';
      return true;
    }
    if (type === 'resume' && state.phase === 'paused') {
      state.phase = live;
      return true;
    }
    if (state.phase !== live) return false;
    if (type === 'left' || type === 'right') return press(type === 'left' ? -1 : 1);
    if (type === 'ko' && state.charge === R.chargeMax && !state.comboTime) {
      state.charge = 0;
      state.comboTime = R.comboLength;
      state.comboHits = 0;
      state.moveTime = 0;
      state.beat = 'counter';
      state.beatTime = stage().rest;
      event('charge');
      return true;
    }
    return false;
  }

  reset();
  return { action, update, get state() { return state; } };
}

export function runSelfTests() {
  const check = (fn, detail) => {
    try { return { pass: Boolean(fn()), detail }; }
    catch (error) { return { pass: false, detail: error.message }; }
  };
  const start = () => {
    const game = createGame();
    game.action('start');
    return game;
  };
  function advance(game, seconds) {
    for (let t = 0; t < seconds; t += 0.01) game.update(0.01);
  }
  function lateWindup(game) {
    while (game.state.beat !== 'windup') game.update(0.01);
    while (game.state.beatTime > 0.16) game.update(0.01);
  }
  return {
    'Start and pause lifecycle': check(() => {
      const game = start();
      game.update(0.02);
      game.action('pause');
      game.update(0.02);
      if (game.state.tick !== 1 || game.state.phase !== 'paused') return false;
      game.action('resume');
      game.update(0.02);
      return game.state.phase === live && game.state.tick === 2;
    }, 'Only playing updates advance the simulation tick.'),
    'Alternating jabs': check(() => {
      const game = start();
      game.action('left');
      if (game.action('right')) return false;
      advance(game, 0.3);
      game.action('right');
      return game.state.rivalHp === STAGES[0].hp - R.jabDamage * 2 - 2 && game.state.streak === 2;
    }, 'Jabs respect cooldown and alternating sides award chain damage.'),
    'Weave and counter': check(() => {
      const game = start();
      lateWindup(game);
      game.action('right');
      advance(game, 0.18);
      game.action('left');
      return game.state.hp === R.health && game.state.dodges === 1 && game.state.rivalHp === STAGES[0].hp - R.counterDamage;
    }, 'A late weave to the safe side grants a counter window.'),
    'Wrong side takes damage': check(() => {
      const game = start();
      lateWindup(game);
      game.action('left');
      advance(game, 0.18);
      return game.state.hp === R.health - STAGES[0].damage && game.state.dodges === 0;
    }, 'Weaving into the swing fails to protect the player.'),
    'Charged KO combo': check(() => {
      const game = start();
      if (game.action('ko')) return false;
      game.state.charge = R.chargeMax;
      game.action('ko');
      advance(game, 0.7);
      return game.state.charge === 0 && game.state.landed === 3 && game.state.rivalHp === STAGES[0].hp - R.comboDamage;
    }, 'A full meter buys a three-hit combo and is spent once.'),
    'Win and stage progression': check(() => {
      const game = start();
      game.state.rivalHp = 1;
      game.action('left');
      const score = game.state.score;
      return game.state.phase === 'victory' && game.action('next_level') && game.state.level === 1 &&
        game.state.score === score && game.state.hp === R.health;
    }, 'A win advances the ladder and carries the score.'),
    'Loss and clean rematch': check(() => {
      const game = start();
      game.state.hp = 1;
      lateWindup(game);
      advance(game, 0.18);
      return game.state.phase === 'gameover' && game.action('restart') && game.state.phase === live &&
        game.state.tick === 0 && game.state.hp === R.health && game.state.score === 0;
    }, 'A rematch restores health and clears round stats.')
  };
}
