import { BUFFS, FIELD, LEVELS, PHASES, SHIP, STRAINS } from './config.js';

const { width, height, breach, margin } = FIELD;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const deck = ['rapid', 'shield', 'repair'];
const hullState = () => ({
  x: width / 2, y: SHIP.startY, hull: SHIP.hull, invincible: 0, rapid: 0, shield: 0
});

export class Game {
  constructor() {
    this.mode = 'title';
    this.tick = 0;
    this.entry = 0;
    this.level = 0;
    this.score = 0;
    this.kills = 0;
    this.cannon = 1;
    this.side = 0;
    this.prepareWave();
  }

  prepareWave() {
    this.player = hullState();
    this.target = { x: this.player.x, y: this.player.y };
    this.foes = [];
    this.shots = [];
    this.drops = [];
    this.events = [];
    this.waveTime = 0;
    this.row = 0;
    this.foeSequence = 0;
    this.shotClock = .1;
    this.sideClock = .45;
    this.combo = 0;
    this.comboClock = 0;
    this.upgrade = 'cannon';
  }

  start(index = this.entry) {
    if (!Number.isInteger(index) || index < 0 || index >= LEVELS.length) return false;
    this.mode = 'playing';
    this.level = this.entry = index;
    this.score = this.kills = this.tick = 0;
    this.cannon = 1 + Math.ceil(index / 2);
    this.side = Math.floor(index / 2);
    this.prepareWave();
    this.emit('deploy');
    return true;
  }

  advance() {
    if (this.mode !== 'refit' || this.level + 1 >= LEVELS.length) return false;
    this[this.upgrade]++;
    const remainingHull = this.player.hull;
    this.level++;
    this.prepareWave();
    this.player.hull = Math.min(SHIP.hull, remainingHull + 1);
    this.mode = 'playing';
    this.emit('deploy');
    return true;
  }

  emit(kind, properties) {
    this.events.push({ kind, ...properties });
  }

  aim(x, y) {
    if (this.mode !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.target.x = clamp(x, margin, width - margin);
    this.target.y = clamp(y, SHIP.minY, SHIP.maxY);
    return true;
  }

  action(input) {
    const { type, level, x, z, y, weapon } = typeof input === 'string' ? { type: input } : (input ?? {});
    switch (type) {
      case 'start': return this.mode === 'title' && this.start(level === undefined ? this.entry : level - 1);
      case 'restart': return this.start(this.entry);
      case 'pause':
        if (this.mode !== 'playing') return false;
        this.mode = 'paused';
        return true;
      case 'resume':
        if (this.mode !== 'paused') return false;
        this.mode = 'playing';
        return true;
      case 'next_level': return this.advance();
      case 'move':
      case 'steer': return this.aim(x, z ?? y ?? this.target.y);
      case 'upgrade':
        if (this.mode !== 'refit' || (weapon !== 'side' && weapon !== 'cannon')) return false;
        this.upgrade = weapon;
        return true;
      case 'title':
        this.mode = 'title';
        this.prepareWave();
        return true;
      default: return false;
    }
  }

  spawn(type, x, y, drift = 0) {
    const strain = STRAINS[type];
    const index = this.foeSequence++;
    const hp = strain.hp + Math.floor(this.level / 4) * (type === 'core' ? 7 : Number(type !== 'fragment'));
    this.foes.push({ ...strain, type, x, origin: x, y, hp, maxHp: hp, age: 0, flash: 0, drift,
      phase: index * 2.39996, spin: index % 2 ? -.55 : .55 });
  }

  fire(dt) {
    const { x, y, rapid } = this.player;
    this.shotClock -= dt;
    this.sideClock -= dt;
    if (this.shotClock <= 0) {
      this.shotClock += Math.max(.12, .24 - .018 * (this.cannon - 1)) * (rapid > 0 ? .63 : 1);
      for (const hand of [-1, 1]) {
        this.shots.push({ x: x + hand * 9, y: y - 15, vx: hand * (this.cannon > 3 ? 13 : 5),
          vy: -SHIP.shotSpeed, damage: this.cannon >= 3 ? 2 : 1 });
      }
      this.emit('fire', { x, y });
    }
    if (this.side && this.sideClock <= 0) {
      this.sideClock += Math.max(.3, .82 - .09 * this.side);
      for (const hand of [-1, 1]) {
        this.shots.push({ x: x + hand * 15, y: y - 3, vx: hand * 120, vy: -320,
          seeker: true, damage: 1 + Math.floor(this.side / 2) });
      }
      this.emit('seeker', { x, y });
    }
  }

  pop(foe) {
    this.kills++;
    this.combo = this.comboClock > 0 ? this.combo + 1 : 1;
    this.comboClock = 2.2;
    const points = foe.score * Math.min(4, 1 + Math.floor((this.combo - 1) / 3));
    this.score += points;
    this.emit('pop', { x: foe.x, y: foe.y, color: foe.colors[1], size: foe.radius, points, combo: this.combo });
    if (foe.splits) {
      const child = foe.type === 'core' ? 'split' : 'fragment';
      for (const direction of [-1, 1]) {
        this.spawn(child, foe.x + direction * 11, foe.y + 5, direction * 43);
      }
    }
    if (this.kills % 5 === 2 || foe.type === 'core') {
      const type = deck[(Math.floor(this.kills / 5) + this.level) % deck.length];
      this.drops.push({ type, x: foe.x, y: foe.y, age: 0 });
    }
  }

  hitHull(x, y) {
    const ship = this.player;
    if (ship.invincible > 0) return;
    ship.invincible = 1.15;
    this.comboClock = 0;
    if (ship.shield > 0) {
      ship.shield = 0;
      this.emit('absorb', { x, y });
      return;
    }
    ship.hull--;
    this.emit('damage', { x, y });
    if (ship.hull === 0) {
      this.mode = 'gameover';
      this.emit('loss');
    }
  }

  updateFoes(dt) {
    for (const foe of this.foes) {
      foe.age += dt;
      foe.flash = Math.max(0, foe.flash - dt);
      foe.y += foe.speed * (1 + this.level * .025) * dt;
      foe.origin += foe.drift * dt;
      foe.drift *= Math.exp(-2 * dt);
      foe.x = clamp(foe.origin + Math.sin(foe.age * 2 + foe.phase) * foe.sway, foe.radius + 2, width - foe.radius - 2);
    }

    for (const shot of this.shots) {
      if (shot.seeker) {
        let nearest = null;
        let best = Infinity;
        for (const foe of this.foes) {
          if (foe.hp <= 0 || foe.y > shot.y + 7) continue;
          const merit = Math.abs(foe.x - shot.x) + .32 * Math.abs(foe.y - shot.y);
          if (merit < best) { nearest = foe; best = merit; }
        }
        if (nearest) shot.vx += (clamp((nearest.x - shot.x) * 8, -210, 210) - shot.vx) * Math.min(1, dt * 8);
      }
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      const target = this.foes.find(foe => foe.hp > 0 && distance(foe, shot) < foe.radius + 3);
      if (target) {
        shot.spent = true;
        target.hp -= shot.damage;
        target.flash = .09;
        this.emit('hit', { x: shot.x, y: shot.y, color: target.colors[0] });
      }
    }
    this.shots = this.shots.filter(shot => !shot.spent && shot.y > -25 && shot.x > -25 && shot.x < width + 25);

    // New fragments join the next update, so one shot cannot destroy a whole split.
    const fallen = this.foes.filter(foe => foe.hp <= 0);
    this.foes = this.foes.filter(foe => foe.hp > 0);
    for (const foe of fallen) this.pop(foe);
    this.foes = this.foes.filter(foe => {
      const collision = distance(foe, this.player) < foe.radius * .75 + SHIP.radius;
      const escaped = foe.y - foe.radius * .4 > breach;
      if (collision || escaped) {
        this.hitHull(foe.x, collision ? foe.y : breach);
        return false;
      }
      return true;
    });
  }

  updateDrops(dt) {
    const ship = this.player;
    this.drops = this.drops.filter(drop => {
      drop.age += dt;
      drop.y += 125 * dt;
      if (distance(drop, ship) < 60) {
        drop.x += (ship.x - drop.x) * Math.min(1, dt * 7);
        drop.y += (ship.y - drop.y) * Math.min(1, dt * 7);
      }
      if (distance(drop, ship) < 23) {
        const buff = BUFFS[drop.type];
        if (drop.type === 'repair') ship.hull = Math.min(SHIP.hull, ship.hull + 1);
        else ship[drop.type] = buff.duration;
        this.emit('collect', { x: ship.x, y: ship.y, color: buff.color, label: buff.label });
        return false;
      }
      return drop.y < height + 15;
    });
  }

  step(dt) {
    if (this.mode !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.waveTime += dt;
    const ship = this.player;
    const ratio = Math.min(1, SHIP.speed * dt / (distance(ship, this.target) || 1));
    ship.x += (this.target.x - ship.x) * ratio;
    ship.y += (this.target.y - ship.y) * ratio;
    for (const timer of ['invincible', 'rapid', 'shield']) ship[timer] = Math.max(0, ship[timer] - dt);
    this.comboClock = Math.max(0, this.comboClock - dt);
    const { interval, formations } = LEVELS[this.level];
    if (this.row < formations.length && this.waveTime >= .62 + this.row * interval) {
      for (const cell of formations[this.row++]) this.spawn(cell.type, cell.x, -STRAINS[cell.type].radius);
    }

    this.fire(dt);
    this.updateFoes(dt);
    if (this.mode !== 'playing') return;
    this.updateDrops(dt);
    if (this.row === formations.length && !this.foes.length && !this.drops.length) {
      this.mode = this.level === LEVELS.length - 1 ? 'victory' : 'refit';
      this.emit(this.mode === 'victory' ? 'win' : 'clear');
    }
  }

  snapshot() {
    const phase = PHASES[this.mode];
    const { x, y } = this.player;
    return {
      selfId: 'player-1', players: { 'player-1': { connected: true, x, z: y } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null
    };
  }

  stats() {
    return { tick: this.tick, score: this.score, level: this.level + 1, hull: this.player.hull,
      kills: this.kills, combo: this.comboClock > 0 ? this.combo : 0, cannon: this.cannon, side: this.side,
      rows: this.row, totalRows: LEVELS[this.level].formations.length };
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test(new Game())), detail }; }
    catch (error) { return { pass: false, detail: String(error) }; }
  };
  return {
    lifecycle: check('Ready, playing and paused map to the bridge phases', game =>
      game.snapshot().phase === 'ready' && game.action('start') && game.snapshot().phase === 'playing' &&
      game.action('pause') && game.snapshot().phase === 'paused' && game.action('resume')),
    clock: check('Only a live simulation step advances the tick', game => {
      game.start();
      game.step(1 / 60);
      game.action('pause');
      game.step(1 / 60);
      return game.stats().tick === 1 && game.stats().tick === 1;
    }),
    steering: check('Steering clamps to the flight zone and auto-fire launches twin shots', game => {
      game.start();
      game.action({ type: 'steer', x: width + 200, z: -200 });
      for (let frame = 0; frame < 20; frame++) game.step(1 / 60);
      return game.target.x === width - margin && game.target.y === SHIP.minY &&
        game.player.x > width / 2 && game.shots.length === 2;
    }),
    split: check('A destroyed splitter scores and spawns two fragments', game => {
      game.start();
      game.spawn('split', 180, 150);
      game.foes[0].hp = 1;
      game.shots.push({ x: 180, y: 150, vx: 0, vy: -1, damage: 1 });
      game.step(1 / 60);
      return game.score === STRAINS.split.score && game.foes.length === 2 &&
        game.foes.every(foe => foe.type === 'fragment');
    }),
    pickup: check('Collecting a shield absorbs one hull hit', game => {
      game.start();
      game.drops.push({ type: 'shield', x: game.player.x, y: game.player.y, age: 0 });
      game.step(1 / 60);
      game.hitHull(game.player.x, game.player.y);
      return !game.drops.length && game.player.shield === 0 && game.player.hull === SHIP.hull;
    }),
    refit: check('Wave clear pauses, and the chosen weapon carries into the next wave', game => {
      game.start();
      game.row = LEVELS[0].formations.length;
      game.step(1 / 60);
      return game.snapshot().phase === 'paused' && game.action({ type: 'upgrade', weapon: 'side' }) &&
        game.action('next_level') && game.stats().side === 1 && game.stats().level === 2;
    }),
    outcomes: check('Final clear yields a win, hull depletion yields a loss, and restart resets the run', game => {
      game.start(LEVELS.length - 1);
      game.row = LEVELS[game.level].formations.length;
      game.step(1 / 60);
      if (game.snapshot().result !== 'win') return false;
      game.action('restart');
      game.player.hull = 1;
      game.hitHull(180, 500);
      return game.snapshot().result === 'loss' && game.action('restart') && game.stats().tick === 0 &&
        game.snapshot().result === null && game.player.hull === SHIP.hull;
    })
  };
}
