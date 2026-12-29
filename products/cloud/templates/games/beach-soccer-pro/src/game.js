import { PITCH, STAGES, clamp, defaultAim, mix } from './config.js';

const move = (from, to, distance) => from + clamp(to - from, -distance, distance);
const settleDelay = .83;

export function trajectory(shot, time) {
  const curve = shot.spin * 120 * time * time;
  return {
    x: shot.x + shot.vx * time + curve,
    depth: shot.depth * (1 - time / shot.duration),
    h: Math.max(PITCH.ball, shot.h + shot.vh * time - PITCH.gravity * time * time / 2),
  };
}

export function prepareShot(ball, aim, volley) {
  const duration = mix(.73, .39, aim.power) - (volley ? .06 : 0);
  const target = aim.x * 226;
  const height = mix(13, 119, aim.lift) + (volley ? 9 : 0);
  return {
    ...ball, duration, spin: aim.spin,
    vx: (target - ball.x) / duration - aim.spin * 42,
    vh: (height - ball.h) / duration + PITCH.gravity * duration / 2,
  };
}

export class Game {
  constructor() {
    this.state = 'title';
    this.selected = 0;
    this.level = 0;
    this.mode = 'cup';
    this.score = 0;
    this.events = [];
    this.time = 0;
    this.resetRound();
  }

  get stage() { return STAGES[this.level]; }
  get goalTarget() { return this.mode === 'quick' ? 2 : this.stage.goals; }
  get shotBudget() { return this.mode === 'quick' ? 5 : this.stage.shots; }

  stats() {
    return {
      score: this.score, level: this.level + 1, goals: this.goals, target: this.goalTarget,
      shots: this.shots, attempts: this.shotBudget, remaining: this.shotBudget - this.shots,
      passes: this.passes, cup: Number(this.mode === 'cup'), volley: Number(this.volley > 0),
    };
  }

  resetRound() {
    this.goals = 0;
    this.shots = 0;
    this.passes = 0;
    this.resetPlay();
  }

  resetPlay() {
    this.phase = 'ready';
    this.elapsed = 0;
    this.side = this.shots % 2 === 0 ? -1 : 1;
    this.ball = { x: this.side * PITCH.playerLane, depth: PITCH.shotDepth, h: PITCH.ball };
    const guards = this.stage.guard;
    this.guard = guards[this.shots % guards.length];
    this.keeper = { x: this.guard, dive: 0, reach: 0 };
    this.defenders = this.stage.backs.map(([x, depth]) => ({ x, depth }));
    this.volley = 0;
    this.passed = false;
    this.aim = defaultAim();
    this.result = null;
    this.replay = null;
  }

  emit(type, detail = {}) { this.events.push({ type, ...detail }); }

  action(action, options = {}) {
    switch (action) {
      case 'title':
        this.state = 'title';
        this.level = this.selected;
        this.events.length = 0;
        this.resetRound();
        return true;
      case 'stage':
        if (this.state !== 'title' || !Number.isInteger(options.level)) return false;
        this.level = this.selected = clamp(options.level - 1, 0, STAGES.length - 1);
        this.resetRound();
        return true;
      case 'mode':
        if (this.state !== 'title' || !['cup', 'quick'].includes(options.mode)) return false;
        this.mode = options.mode;
        return true;
      case 'start':
        this.level = this.selected;
        // Fall through to the same fresh-round initialization as restart.
      case 'restart':
        this.state = 'playing';
        this.score = 0;
        this.events.length = 0;
        this.resetRound();
        this.emit('whistle');
        return true;
      case 'pause':
        if (this.state !== 'playing') return false;
        this.state = 'paused';
        return true;
      case 'resume':
        if (this.state !== 'paused') return false;
        this.state = 'playing';
        return true;
      case 'next_level':
        if (this.state !== 'victory' || this.mode !== 'cup' || this.level >= STAGES.length - 1) return false;
        this.level += 1;
        this.state = 'playing';
        this.resetRound();
        this.emit('whistle');
        return true;
      case 'aim': return this.setAim(options);
      case 'shoot': return this.shoot(options, false);
      case 'volley': return this.shoot(options, true);
      case 'pass': return this.pass();
      default: return false;
    }
  }

  setAim(options) {
    if (this.state !== 'playing' || !['ready', 'pass'].includes(this.phase)) return false;
    const ranges = { x: [-1, 1], lift: [0, 1], power: [0, 1], spin: [-1, 1] };
    for (const [key, [min, max]] of Object.entries(ranges)) {
      if (Number.isFinite(options[key])) this.aim[key] = clamp(options[key], min, max);
    }
    return true;
  }

  pass() {
    if (this.state !== 'playing' || this.phase !== 'ready' || this.passed) return false;
    this.phase = 'pass';
    this.elapsed = 0;
    this.passed = true;
    this.passes += 1;
    this.emit('pass', { ball: { ...this.ball } });
    return true;
  }

  shoot(options, requestVolley) {
    if (this.state !== 'playing' || this.phase !== 'ready') return false;
    if (requestVolley && this.volley <= 0) return false;
    this.setAim(options);
    const volley = this.volley > 0;
    this.shots += 1;
    this.phase = 'shot';
    this.elapsed = 0;
    this.volley = 0;
    this.shot = prepareShot(this.ball, this.aim, volley);
    this.shot.volley = volley;
    this.shot.curved = Math.abs(this.aim.spin) >= .32;
    this.shot.readX = this.ball.x + this.shot.vx * this.shot.duration;
    this.shot.frames = [];
    this.emit('kick', { volley, ball: { ...this.ball } });
    return true;
  }

  update(dt) {
    if (this.state === 'title') {
      this.time += dt;
      this.updatePlayers(dt);
      return;
    }
    if (this.state !== 'playing') return;
    this.time += dt;
    this.elapsed += dt;
    this.volley = Math.max(0, this.volley - dt);
    if (this.phase === 'result') {
      if (this.elapsed >= (this.replay ? PITCH.replayTime : settleDelay)) this.finishPlay();
      return;
    }
    this.updatePlayers(dt);
    if (this.phase === 'pass') this.updatePass();
    if (this.phase === 'shot') this.updateShot();
    if (this.phase === 'ready') {
      this.ball.h = this.volley ? PITCH.ball + 17 * Math.sin(Math.PI * this.volley / PITCH.volleyWindow) : PITCH.ball;
    }
  }

  updatePlayers(dt) {
    const stage = this.stage;
    const keeper = this.keeper;
    let target = clamp(this.guard + this.ball.x * (this.passed ? .61 : .24) +
      Math.sin(this.time * 2.6) * 24, -161, 161);
    let speed = stage.keeper * .42;
    let dive = 0;
    let reach = 0;
    if (this.phase === 'shot') {
      target = keeper.x;
      if (this.elapsed >= stage.delay + Number(this.shot.volley) * .035) {
        const final = trajectory(this.shot, this.shot.duration);
        target = clamp(mix(this.shot.readX, final.x, stage.read), -190, 190);
        speed = stage.keeper;
        dive = clamp((target - keeper.x) / 78, -1, 1);
        reach = clamp((final.h - 43) / 59, 0, 1) * stage.read;
      }
    }
    keeper.x = move(keeper.x, target, speed * dt);
    keeper.dive = move(keeper.dive, dive, 6 * dt);
    keeper.reach = move(keeper.reach, reach, 5 * dt);
    this.defenders.forEach((defender, i) => {
      const [lane, , stride, pace] = stage.backs[i];
      const pressure = clamp(this.ball.x * .19, -28, 28);
      const patrol = lane + Math.sin(this.time * pace + i * 2.3) * stride + pressure;
      defender.x = move(defender.x, patrol, dt * 166);
    });
  }

  updatePass() {
    const t = clamp(this.elapsed / PITCH.passTime, 0, 1);
    this.ball.x = this.side * PITCH.playerLane * (1 - 2 * t);
    this.ball.depth = PITCH.shotDepth - Math.sin(t * Math.PI) * .057;
    this.ball.h = PITCH.ball + Math.sin(t * Math.PI) * 3;
    if (t === 1) {
      this.side *= -1;
      this.phase = 'ready';
      this.elapsed = 0;
      this.volley = PITCH.volleyWindow;
      this.emit('receive');
    }
  }

  updateShot() {
    const shot = this.shot;
    const before = this.ball.depth;
    const time = Math.min(this.elapsed, shot.duration);
    this.ball = trajectory(shot, time);
    shot.frames.push({ time, ball: this.ball, keeper: { ...this.keeper } });
    for (const defender of this.defenders) {
      if (before <= defender.depth || this.ball.depth > defender.depth) continue;
      const at = trajectory(shot, shot.duration * (1 - defender.depth / shot.depth));
      if (Math.abs(at.x - defender.x) < 25 && at.h < 56) {
        this.ball = at;
        this.resolve('blocked');
        return;
      }
    }
    if (time < shot.duration) return;
    const { x, h } = this.ball;
    const edge = Math.abs(x);
    if ((Math.abs(edge - PITCH.goalHalf) <= PITCH.post + PITCH.ball && h < PITCH.bar + PITCH.ball) ||
        (Math.abs(h - PITCH.bar) <= PITCH.post && edge < PITCH.goalHalf)) {
      this.resolve('woodwork');
    } else if (edge >= PITCH.goalHalf || h >= PITCH.bar) {
      this.resolve('wide');
    } else if (Math.abs(x - this.keeper.x - this.keeper.dive * 13) < 31 + Math.abs(this.keeper.dive) * 13 &&
               h < 65 + this.keeper.reach * 53) {
      this.resolve('saved');
    } else {
      this.resolve('goal');
    }
  }

  resolve(type) {
    const { x, h } = this.ball;
    const corner = Math.abs(x) > 151 && h > 76;
    this.result = { type, corner, volley: this.shot.volley, curved: this.shot.curved };
    this.phase = 'result';
    this.elapsed = 0;
    if (type === 'goal') {
      this.goals += 1;
      const points = 100 + (corner ? 50 : 0) + (this.shot.volley ? 75 : 0) + (this.shot.curved ? 25 : 0);
      this.score += points;
      this.result.points = points;
      if (corner || this.shot.volley) this.replay = this.shot.frames;
    }
    this.emit(type, { ...this.result, ball: { ...this.ball } });
  }

  finishPlay() {
    if (this.goals >= this.goalTarget) {
      this.state = 'victory';
      this.emit('clear');
    } else if (this.shots >= this.shotBudget) {
      this.state = 'gameover';
      this.emit('loss');
    } else {
      this.resetPlay();
    }
  }
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, test) {
    try {
      const pass = Boolean(test());
      tests[name] = { pass, detail: pass ? detail : 'Unexpected simulation result' };
    } catch (error) {
      tests[name] = { pass: false, detail: String(error) };
    }
  }
  function started() {
    const game = new Game();
    game.action('start');
    return game;
  }
  function advance(game, frames) {
    for (let frame = 0; frame < frames; frame++) game.update(1 / 120);
  }

  check('eightCupStages', 'Eight distinct fixtures ramp up keeper pressure.', () =>
    STAGES.length === 8 && new Set(STAGES.map(stage => stage.name)).size === 8 &&
    STAGES.every((stage, index) => stage.shots >= stage.goals && (!index || stage.keeper > STAGES[index - 1].keeper)));
  check('pauseResume', 'Pause freezes ball flight and resume continues it.', () => {
    const game = started();
    game.action('shoot');
    game.action('pause');
    advance(game, 24);
    return game.ball.depth === PITCH.shotDepth && game.action('resume') &&
      (advance(game, 24), game.ball.depth < PITCH.shotDepth);
  });
  check('curvePhysics', 'Signed spin bends otherwise identical shots apart.', () => {
    const game = started();
    const left = prepareShot(game.ball, { ...defaultAim(), spin: -1 }, false);
    const right = prepareShot(game.ball, { ...defaultAim(), spin: 1 }, false);
    return trajectory(right, right.duration).x > trajectory(left, left.duration).x + 15;
  });
  check('passAndVolley', 'A completed pass swaps lanes and opens the bicycle volley.', () => {
    const game = started();
    if (game.action('volley') || !game.action('pass') || game.action('pass')) return false;
    advance(game, 48);
    return game.ball.x > 0 && game.action('volley') && game.shot.volley && game.shots === 1;
  });
  check('keeperSave', 'The keeper gets a hand to a grounded center shot.', () => {
    const game = started();
    game.action('shoot', { x: 0, lift: 0 });
    advance(game, 76);
    return game.result?.type === 'saved' && game.goals === 0;
  });
  check('goalAndProgression', 'Top-corner goals trigger replay and advance the Cup.', () => {
    const game = started();
    game.action('shoot', { x: .81, lift: .77 });
    advance(game, 75);
    if (!game.replay || game.goals !== 1) return false;
    advance(game, 155);
    game.action('shoot', { x: -.81, lift: .77 });
    advance(game, 250);
    return game.state === 'victory' && game.action('next_level') && game.level === 1 && game.score === 300;
  });
  check('lossAndRestart', 'Quick Play runs out of shots and restarts cleanly.', () => {
    const game = new Game();
    game.action('mode', { mode: 'quick' });
    game.action('start');
    for (let i = 0; i < game.shotBudget; i++) {
      game.action('shoot', { x: 1, lift: .4 });
      advance(game, 180);
    }
    return game.state === 'gameover' && game.action('restart') && game.state === 'playing' &&
      game.stats().shots === 0 && game.stats().score === 0;
  });
  return tests;
}
