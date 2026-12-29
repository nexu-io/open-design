import { FIELD, ITEMS, LEVELS } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function makeShot(from, target, power, wind, item = null) {
  const distance = Math.hypot(target.x - from.x, target.z - from.z);
  return {
    x: from.x, z: from.z, dx: (target.x - from.x) / distance,
    dz: (target.z - from.z) / distance, speed: 101 + 236 * power,
    lift: 237 + 125 * power, wind: item === 'sock' ? 0 : wind,
    owner: from.side, item, t: 0,
  };
}

export function shotPoint(shot, t) {
  const distance = shot.speed * t + 0.5 * shot.wind * t * t;
  return {
    x: shot.x + shot.dx * distance,
    z: shot.z + shot.dz * distance,
    h: FIELD.launchHeight + shot.lift * t - 0.5 * FIELD.gravity * t * t,
  };
}

function groundTime(shot) {
  return (shot.lift + Math.sqrt(shot.lift ** 2 + 2 * FIELD.gravity * FIELD.launchHeight)) / FIELD.gravity;
}

export function impactBetween(shot, from, to, fenceHeight) {
  const landing = groundTime(shot);
  const end = Math.min(to, landing);
  const a = shotPoint(shot, from);
  const b = shotPoint(shot, end);
  if ((a.z - FIELD.fenceZ) * (b.z - FIELD.fenceZ) <= 0 && a.z !== b.z) {
    const crossing = (FIELD.fenceZ - a.z) / (b.z - a.z);
    const point = shotPoint(shot, from + crossing * (end - from));
    if (point.h <= fenceHeight) return { ...point, z: FIELD.fenceZ, fence: true };
  }
  if (to >= landing) return { ...b, h: 0, fence: false };
  return null;
}

export class SiegeGame {
  constructor(random = Math.random) {
    this.random = random;
    this.events = [];
    this.setup(0);
    this.phase = 'title';
  }

  setup(index) {
    this.index = index;
    this.stage = LEVELS[index];
    const [x, z] = this.stage.dog;
    this.cat = { x: FIELD.catX, z: FIELD.catZ, hp: FIELD.catHealth, max: FIELD.catHealth, side: 'cat' };
    this.dog = { x, z, hp: this.stage.health, max: this.stage.health, side: 'dog' };
    this.phase = 'playing';
    this.turn = 'aim';
    this.round = 0;
    this.score = 0;
    this.combo = 0;
    this.tick = 0;
    this.wind = this.stage.winds[0];
    this.power = FIELD.powerFloor;
    this.shot = null;
    this.delay = 0;
    this.armed = null;
    this.charges = Object.fromEntries(Object.entries(ITEMS).map(([id, item]) => [id, item.count]));
    this.events.length = 0;
  }

  select(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level - 1]) return false;
    this.setup(level - 1);
    this.phase = 'title';
    return true;
  }

  start() {
    if (this.phase !== 'title') return false;
    this.setup(this.index);
    return true;
  }

  restart() {
    this.setup(this.index);
    return true;
  }

  next() {
    if (this.phase !== 'victory' || !LEVELS[this.index + 1]) return false;
    this.setup(this.index + 1);
    return true;
  }

  title() {
    this.setup(this.index);
    this.phase = 'title';
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.cancel();
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  charge() {
    if (this.phase !== 'playing' || this.turn !== 'aim') return false;
    this.power = FIELD.powerFloor;
    this.turn = 'charge';
    return true;
  }

  cancel() {
    if (this.turn !== 'charge') return false;
    this.turn = 'aim';
    this.power = FIELD.powerFloor;
    return true;
  }

  release() {
    if (this.phase !== 'playing' || this.turn !== 'charge') return false;
    if (this.armed) this.charges[this.armed]--;
    this.launch(this.cat, this.dog, this.power, this.wind, this.armed);
    this.armed = null;
    return true;
  }

  useItem(id) {
    if (this.phase !== 'playing' || this.turn !== 'aim' || !Object.hasOwn(ITEMS, id) || !this.charges[id]) return false;
    if (id === 'milk') {
      const heal = Math.min(26, this.cat.max - this.cat.hp);
      if (!heal) return false;
      this.cat.hp += heal;
      this.charges[id]--;
      this.events.push({ type: 'heal', ...this.cat, text: '+' + heal });
    } else {
      this.armed = this.armed === id ? null : id;
      this.events.push({ type: 'item', ...this.cat });
    }
    return true;
  }

  launch(from, to, power, wind, item) {
    this.shot = makeShot(from, to, power, wind, item);
    this.turn = 'flight';
    this.events.push({ type: 'throw', ...from, item });
  }

  counter() {
    const distance = Math.hypot(this.cat.x - this.dog.x, this.cat.z - this.dog.z);
    let best = FIELD.powerFloor;
    let error = Infinity;
    for (let p = FIELD.powerFloor; p <= 1; p += 0.012) {
      const shot = makeShot(this.dog, this.cat, p, -this.wind);
      const end = shotPoint(shot, groundTime(shot));
      const difference = Math.abs(Math.hypot(end.x - this.dog.x, end.z - this.dog.z) - distance);
      if (difference < error) {
        best = p;
        error = difference;
      }
    }
    const power = clamp(best + (this.random() * 2 - 1) * this.stage.spread, FIELD.powerFloor, 1);
    this.launch(this.dog, this.cat, power, -this.wind);
  }

  resolve(impact) {
    const playerShot = this.shot.owner === 'cat';
    const target = playerShot ? this.dog : this.cat;
    const distance = Math.hypot(impact.x - target.x, impact.z - target.z);
    const hit = !impact.fence && distance <= (playerShot ? 61 : 46);
    const direct = hit && distance <= 24;
    let points = 0;
    let label = impact.fence ? 'FENCE!' : 'MISS';
    if (hit) {
      const damage = playerShot
        ? (direct ? 40 : 24) + (this.shot.item === 'tin' ? 22 : 0)
        : Math.round(this.stage.damage * (direct ? 1 : 0.6));
      target.hp = Math.max(0, target.hp - damage);
      label = direct ? 'DIRECT −' + damage : '−' + damage;
      if (playerShot) {
        this.combo++;
        points = damage * (9 + this.combo);
        this.score += points;
        if (this.combo >= 2) label += '  ×' + this.combo;
      }
    } else if (playerShot) {
      this.combo = 0;
      if (!impact.fence) label = (impact.z - target.z) * this.shot.dz > 0 ? 'TOO FAR' : 'TOO SHORT';
    }
    this.events.push({ type: 'impact', ...impact, hit, direct, points, text: label, target: hit ? target.side : null });
    this.shot = null;
    if (!target.hp) {
      this.phase = playerShot ? 'victory' : 'gameover';
      if (playerShot) this.score += this.cat.hp * 10;
      this.events.push({ type: playerShot ? 'win' : 'loss' });
      return;
    }
    this.turn = playerShot ? 'counter' : 'recover';
    this.delay = playerShot ? 1.14 : 0.8;
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick++;
    if (this.turn === 'charge') {
      this.power = clamp(this.power + dt * (1 - FIELD.powerFloor) / FIELD.chargeTime, FIELD.powerFloor, 1);
    } else if (this.shot) {
      const end = this.shot.t + dt;
      const impact = impactBetween(this.shot, this.shot.t, end, this.stage.fence);
      if (impact) this.resolve(impact);
      else this.shot.t = end;
    } else if (this.delay > 0) {
      this.delay -= dt;
      if (this.delay <= 0) {
        if (this.turn === 'counter') this.counter();
        else {
          this.turn = 'aim';
          this.power = FIELD.powerFloor;
          this.round++;
          this.wind = this.stage.winds[this.round % this.stage.winds.length];
        }
      }
    }
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test(new SiegeGame(() => 0.5))), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  check('stageSelection', 'Stage selection, start and restart load the selected matchup.', game => {
    game.select(10);
    game.start();
    game.cat.hp = 13;
    return game.restart() && game.index === 9 && game.cat.hp === 100 && !game.select(1);
  });
  check('chargeAndPause', 'Charge advances on simulation steps and pause cancels it and freezes the tick.', game => {
    game.start();
    game.charge();
    game.step(0.5);
    const charged = game.power > FIELD.powerFloor;
    game.pause();
    const tick = game.tick;
    game.step(0.5);
    return charged && game.tick === tick && game.resume() && game.turn === 'aim';
  });
  check('fenceAndWind', 'Low throws strike the fence and headwind shortens the range.', game => {
    const calm = makeShot(game.cat, game.dog, 0.4, 0);
    const wind = makeShot(game.cat, game.dog, 0.4, -40);
    return impactBetween(calm, 0.98, 1.07, 100)?.fence && shotPoint(wind, 0.8).z > shotPoint(calm, 0.8).z;
  });
  check('counterAndRecovery', 'The dog takes a turn, then control and a fresh wind reading return.', game => {
    game.start();
    game.charge();
    game.release();
    for (let i = 0; i < 300 && game.turn !== 'aim'; i++) game.step(1 / 60);
    return game.round === 1 && game.wind === 12 && game.cat.hp < 100;
  });
  check('supplies', 'A Wind Sock is spent on release and Milk heals once.', game => {
    game.start();
    game.wind = 20;
    game.useItem('sock');
    game.charge();
    game.release();
    const calm = game.shot.wind === 0 && game.charges.sock === 1;
    game.turn = 'aim';
    game.cat.hp = 55;
    return calm && game.useItem('milk') && game.cat.hp === 81 && !game.useItem('milk');
  });
  check('directHitAndWin', 'A boosted direct hit scores, wins the duel and unlocks the next stage action.', game => {
    game.start();
    game.dog.hp = 60;
    game.useItem('tin');
    game.charge();
    game.power = 0.67;
    game.release();
    for (let i = 0; i < 100 && game.phase === 'playing'; i++) game.step(1 / 60);
    return game.phase === 'victory' && game.score > 0 && game.next() && game.index === 1;
  });
  check('lossAndReset', 'A fatal counter ends the duel and a restart clears the result.', game => {
    game.start();
    game.cat.hp = 1;
    game.counter();
    for (let i = 0; i < 100 && game.phase === 'playing'; i++) game.step(1 / 60);
    return game.phase === 'gameover' && !game.next() && game.restart() && game.phase === 'playing';
  });
  return results;
}
