import { CENTER_RADIUS, FIELD, LEVELS, RULES } from './config.js';

const clamp = (value, max) => Math.max(0, Math.min(max, value));

export function positionAt(spec, time) {
  const angle = time * spec.speed + spec.phase;
  const offset = Math.sin(angle) * spec.travel;
  let x = spec.x;
  let y = spec.y;
  if (spec.path === 'lift') y += offset;
  else x += offset;
  if (spec.path === 'swing') y -= Math.sin(angle) * offset / 2.4;
  if (spec.path === 'orbit') y += Math.cos(angle) * spec.travel * .37;
  return { x, y };
}

export class RangeGame {
  phase = 'title';
  tick = 0;
  level = 0;

  constructor() {
    this.resetRound();
  }

  get stage() { return LEVELS[this.level]; }

  resetRound() {
    this.score = this.shots = this.hits = this.perfect = this.streak = this.bestStreak = 0;
    this.time = this.cooldown = 0;
    this.ammo = this.stage.ammo;
    this.x = FIELD.width / 2;
    this.y = FIELD.height / 2;
    this.targets = this.stage.targets.map((spec) => ({ ...spec, ...positionAt(spec, 0), spec, readyAt: 0 }));
  }

  select(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.resetRound();
    return true;
  }

  act(type) {
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        break;
      case 'restart':
        break;
      case 'next_level':
        if (this.phase !== 'victory' || !LEVELS[this.level + 1]) return false;
        this.level++;
        break;
      case 'title':
        this.phase = 'title';
        this.resetRound();
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      default:
        return false;
    }
    this.resetRound();
    this.phase = 'playing';
    return true;
  }

  aim(x, y) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.x = clamp(x, FIELD.width);
    this.y = clamp(y, FIELD.height);
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.time += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    for (const target of this.targets) Object.assign(target, positionAt(target.spec, this.time));
  }

  fire(x = this.x, y = this.y) {
    if (this.phase !== 'playing' || this.cooldown > 0 || !this.aim(x, y)) return false;
    this.ammo--;
    this.shots++;
    this.cooldown = RULES.cooldown;
    let ring = 0;

    // Check frontmost plates first to match the painter order.
    for (let index = this.targets.length - 1; index >= 0; index--) {
      const target = this.targets[index];
      if (target.readyAt > this.time) continue;
      const distance = Math.hypot(this.x - target.x, this.y - target.y) / target.radius;
      if (distance > 1) continue;
      ring = distance <= CENTER_RADIUS ? 10 : distance <= .4 ? 8 : distance <= .6 ? 6 : distance <= .8 ? 4 : 2;
      target.readyAt = this.time + RULES.resetTarget;
      this.hits++;
      break;
    }

    this.streak = ring === 10 ? this.streak + 1 : 0;
    if (ring === 10) this.perfect++;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    const points = ring + Math.max(0, Math.min(this.streak - 1, RULES.comboCap)) * RULES.comboBonus;
    this.score += points;
    if (this.score >= this.stage.goal) this.phase = 'victory';
    else if (this.ammo === 0) this.phase = 'gameover';
    return { x: this.x, y: this.y, ring, points, streak: this.streak };
  }
}

export function runSelfTests() {
  const ready = (level = 0) => {
    const game = new RangeGame();
    game.select(level);
    game.act('start');
    return game;
  };
  const shoot = (game) => game.fire(game.targets[0].x, game.targets[0].y);
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: `${detail} ${error.message}` }; }
  };

  return {
    stageMotion: check('Ten selectable stages with moving targets and finite coordinates.', () => {
      const game = ready(3);
      const { x, y } = game.targets[0];
      game.step(.3);
      return LEVELS.length === 10 && game.targets[0].x !== x && game.targets[0].y !== y;
    }),
    centerStreak: check('Consecutive centers earn a bonus and a shot cannot be repeated immediately.', () => {
      const game = ready();
      if (shoot(game).ring !== 10 || shoot(game) !== false) return false;
      game.step(RULES.resetTarget);
      return shoot(game).points === 12 && game.streak === 2 && game.score === 22;
    }),
    outerRing: check('An outer hit consumes a shot and breaks the center streak.', () => {
      const game = ready();
      shoot(game);
      game.step(RULES.resetTarget);
      const target = game.targets[0];
      return game.fire(target.x + target.radius * .7, target.y).ring === 4
        && game.streak === 0 && game.ammo === game.stage.ammo - 2;
    }),
    outOfAmmo: check('Misses deplete ammo and the final miss ends the round.', () => {
      const game = ready();
      for (let shot = 0; shot < game.stage.ammo; shot++) {
        game.fire(0, 0);
        game.step(RULES.cooldown);
      }
      return game.phase === 'gameover' && game.ammo === 0 && game.score === 0 && !game.fire();
    }),
    pauseAndRestart: check('Pause freezes aim and simulation; restart resets round stats.', () => {
      const game = ready(1);
      game.step(.1);
      shoot(game);
      game.act('pause');
      game.step(.1);
      return game.tick === 1 && game.time === .1 && !game.fire() && !game.aim(0, 0)
        && game.act('resume') && game.act('restart') && game.score === 0 && game.tick === 1;
    }),
    stageProgression: check('Every stage can be cleared with its allotted shots and advances in order.', () => {
      const game = ready();
      for (let index = 0; index < LEVELS.length; index++) {
        if (game.level !== index || game.act('next_level')) return false;
        const ammo = game.ammo;
        for (let shot = 0; shot < ammo && game.phase === 'playing'; shot++) {
          shoot(game);
          game.step(RULES.resetTarget);
        }
        if (game.phase !== 'victory' || game.act('next_level') !== (index < LEVELS.length - 1)) return false;
      }
      return true;
    }),
  };
}
