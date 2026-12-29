'use strict';

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

class FeastGame {
  constructor(onEvent = () => {}) {
    this.emit = onEvent;
    this.begin('title');
  }

  get stage() { return Festival.levels[this.level]; }
  get reach() { return Festival.baseReach + this.tray * 10 + (this.rush > 0 ? Festival.rushReach : 0); }

  begin(phase, level = this.level ?? 0) {
    this.level = level;
    this.phase = phase;
    this.x = this.target = phase === 'title' ? 0 : Festival.width / 2;
    this.score = this.coins = this.combo = this.best = this.served = this.tray = 0;
    this.charge = this.rush = this.tick = this.elapsed = 0;
    this.patience = this.stage.patience;
    this.time = this.stage.time;
    this.untilDrop = .32;
    this.cursor = 0;
    this.pattern = this.stage.drops.split(' ');
    this.drops = [];
    this.emit('phase', { phase });
  }

  aim(x) {
    if (this.phase !== 'playing' || !Number.isFinite(x)) return false;
    this.target = clamp(x, 30, Festival.width - 30);
    return true;
  }

  upgrade() {
    if (this.phase !== 'playing' || this.tray >= Festival.maxTray || this.coins < Festival.trayCosts[this.tray]) return false;
    this.coins -= Festival.trayCosts[this.tray];
    this.tray++;
    this.emit('upgrade', { x: this.x, y: Festival.counter, label: this.tray === 1 ? 'WIDER TRAY' : 'SIGNATURE RECIPES' });
    return true;
  }

  serve() {
    if (this.phase !== 'playing' || this.rush > 0 || this.charge < Festival.rushGoal) return false;
    this.charge = 0;
    this.rush = Festival.rushSeconds;
    this.emit('rush', { x: this.x, y: Festival.counter, label: 'FEAST RUSH!' });
    return true;
  }

  setPhase(phase) {
    this.phase = phase;
    this.emit('phase', { phase });
  }

  step(dt, direction = 0) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    this.time = Math.max(0, this.time - dt);
    this.rush = Math.max(0, this.rush - dt);
    if (direction) this.aim(this.x + direction * Festival.pace * dt);
    this.x += clamp(this.target - this.x, -Festival.pace * dt, Festival.pace * dt);

    this.untilDrop -= dt;
    if (this.untilDrop <= 0) {
      const [kind, lane] = this.pattern[this.cursor % this.pattern.length];
      const speed = this.stage.speed + (kind === 'G' ? -8 : 0);
      this.drops.push({ kind, x: Festival.lanes[Number(lane)], y: Festival.spawnY, speed, age: 0 });
      this.cursor++;
      this.untilDrop += this.stage.interval;
    }

    const enRoute = [];
    for (const dish of this.drops) {
      dish.y += dish.speed * dt;
      dish.age += dt;
      if (dish.y < Festival.counter) enRoute.push(dish);
      else this.land(dish);
      if (this.patience <= 0 || this.score >= this.stage.goal) break;
    }
    this.drops = enRoute;
    if (this.score >= this.stage.goal) this.setPhase('victory');
    else if (this.patience <= 0 || this.time <= 0) this.setPhase('gameover');
  }

  land(dish) {
    const { kind, x } = dish;
    const burnt = kind === 'X';
    // The rush attracts dishes while burnt food still checks the tray's physical width.
    const inReach = Math.abs(this.x - x) <= (burnt ? Festival.baseReach + this.tray * 10 : this.reach);
    if (burnt && !inReach) return;
    if (burnt || !inReach) {
      this.combo = 0;
      this.patience = Math.max(0, this.patience - (burnt ? 2 : 1));
      this.emit('miss', { x, y: Festival.counter, label: burnt ? 'BURNT! −2' : 'MISSED −1' });
      return;
    }

    this.combo++;
    this.best = Math.max(this.best, this.combo);
    this.served++;
    this.coins += kind === 'G' ? 3 : 1;
    this.charge = Math.min(Festival.rushGoal, this.charge + 1);
    const bonus = Math.min(15, (this.combo - 1) * 2);
    const points = (Festival.foods[kind].points + bonus + (this.tray === 2 ? 4 : 0)) * (this.rush > 0 ? 2 : 1);
    this.score += points;
    const label = this.combo > 1 ? `+${points}  ·  ${this.combo} STREAK` : `+${points}  ${Festival.foods[kind].name.toUpperCase()}`;
    this.emit('catch', { x, y: Festival.counter, color: Festival.foods[kind].color, combo: this.combo, label });
  }
}

function feastSelfTests() {
  const results = {};
  const check = (name, detail, rule) => {
    try { results[name] = { pass: Boolean(rule()), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  };
  const make = () => {
    const test = new FeastGame();
    test.begin('playing');
    return test;
  };
  const land = (test, kind, x = 200) => {
    test.drops.push({ kind, x, y: Festival.counter - 1, speed: 200, age: 1 });
    test.step(.016);
  };
  check('scoring', 'Two consecutive catches earn base points and a streak bonus.', () => {
    const test = make();
    land(test, 'D');
    land(test, 'B');
    return test.score === 24 && test.combo === 2 && test.served === 2;
  });
  check('hazards', 'Avoided burnt food is harmless. Misses and burns cost patience.', () => {
    const test = make();
    land(test, 'X', 49);
    land(test, 'D', 49);
    land(test, 'X');
    return test.patience === test.stage.patience - 3 && test.score === 0;
  });
  check('upgrades', 'Golden buns fund a tray upgrade and widen its physical reach.', () => {
    const test = make();
    land(test, 'G');
    land(test, 'D');
    return test.upgrade() && test.coins === 0 && test.reach === Festival.baseReach + 10 && !test.upgrade();
  });
  check('rush', 'Five catches activate the rush, extending reach and doubling points.', () => {
    const test = make();
    test.begin('playing', Festival.levels.length - 1);
    for (let index = 0; index < Festival.rushGoal; index++) land(test, 'D');
    const score = test.score;
    if (!test.serve() || test.serve()) return false;
    land(test, 'D', 264);
    return test.score - score === 40;
  });
  check('victory', 'Reaching the service goal ends the shift and the next stage resets it.', () => {
    const test = make();
    test.score = test.stage.goal - 1;
    land(test, 'D');
    if (test.phase !== 'victory') return false;
    test.begin('playing', test.level + 1);
    return test.level === 1 && test.score === 0 && test.pattern[0] === 'B1';
  });
  check('loss', 'An expired clock or empty patience ends service.', () => {
    const expired = make();
    expired.time = .001;
    expired.step(.016);
    const exhausted = make();
    exhausted.patience = 1;
    land(exhausted, 'D', 49);
    return expired.phase === 'gameover' && exhausted.phase === 'gameover';
  });
  check('pause', 'A paused shift never advances the clock or the simulation tick.', () => {
    const test = make();
    test.step(.016);
    const time = test.time;
    test.setPhase('paused');
    test.step(.016);
    return test.tick === 1 && test.time === time;
  });
  return results;
}
