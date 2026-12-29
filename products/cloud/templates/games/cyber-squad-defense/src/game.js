import { arena, modes, robotTypes, stages, tuning } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const finite = (x, z) => Number.isFinite(x) && Number.isFinite(z);

export class Game {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.tick = 0;
    this.start(0, 'standard');
    this.phase = 'title';
  }

  start(stage = this.stage, mode = this.mode, score = 0) {
    this.stage = Number.isInteger(stage) ? clamp(stage, 0, stages.length - 1) : this.stage;
    this.mode = Object.hasOwn(modes, mode) ? mode : this.mode;
    this.phase = 'playing';
    this.player = { ...tuning.startingPosition, aim: -Math.PI / 2 };
    this.destination = { ...tuning.startingPosition };
    this.score = this.stageStartScore = score;
    this.core = tuning.core;
    this.wave = this.formation = this.combo = this.bestCombo = this.kills = this.time = 0;
    this.spawnClock = 0.85;
    this.fireClock = this.shield = this.cooldown = this.focusTime = this.comboTime = 0;
    this.focus = null;
    this.enemies = [];
    this.shots = [];
    this.bolts = [];
    this.emit('wave', { wave: 1 });
    return true;
  }

  getState() {
    const phase = phaseNames[this.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.player.x, z: this.player.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.stage + 1, wave: this.wave + 1,
      tick: this.tick, core: this.core, kills: this.kills, combo: this.combo,
      bestCombo: this.bestCombo, shield: this.shield, cooldown: this.cooldown,
    };
  }

  action(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    if (!action) return false;
    const z = action.z ?? action.y;
    switch (action.type) {
      case 'start': return this.start(action.stage, action.mode);
      case 'restart': return this.start(this.stage, this.mode, this.stageStartScore);
      case 'title': this.phase = 'title'; return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.stage === stages.length - 1) return false;
        return this.start(this.stage + 1, this.mode, this.score);
      case 'move':
        if (this.phase !== 'playing' || !finite(action.x, z)) return false;
        this.move(action.x, z);
        return true;
      case 'attack':
      case 'fire':
      case 'tap':
        if (this.phase !== 'playing') return false;
        return this.mark(action.x, z);
      case 'shield':
        if (this.phase !== 'playing' || this.cooldown > 0) return false;
        this.shield = tuning.shieldDuration;
        this.cooldown = tuning.shieldCooldown;
        this.emit('shield', this.player);
        return true;
      default: return false;
    }
  }

  move(x, z) {
    const { left, right, top, bottom } = arena.movement;
    this.destination = { x: clamp(x, left, right), z: clamp(z, top, bottom) };
  }

  mark(x, z) {
    const hasPoint = finite(x, z);
    const location = hasPoint ? { x, z } : this.player;
    let nearest = hasPoint ? 38 : Infinity;
    let target = null;
    for (const enemy of this.enemies) {
      const gap = distance(enemy, location) - enemy.radius * 0.5;
      if (gap >= nearest) continue;
      target = enemy;
      nearest = gap;
    }
    if (!target) return false;
    this.focus = target;
    this.focusTime = tuning.focusDuration;
    this.emit('lock', target);
    return true;
  }

  spawn(row) {
    const difficulty = modes[this.mode];
    for (const [lane, kind] of Array.from(row).entries()) {
      if (kind === '.') continue;
      const spec = robotTypes[kind];
      const x = 78 + lane * 61;
      const hp = Math.ceil(spec.hp * difficulty.health);
      this.enemies.push({
        ...spec, x, baseX: x, z: arena.entry - spec.radius * 0.7, kind,
        hp, maxHp: hp, age: 0, flash: 0,
        fireClock: (spec.fire ?? 0) + lane * 0.14,
        speed: spec.speed * difficulty.speed * (1 + this.stage * 0.025),
      });
    }
  }

  volley() {
    this.fireClock = tuning.shotInterval;
    const locked = this.focusTime > 0 && this.focus?.hp > 0 ? this.focus : null;
    let closest = Infinity;
    let target = locked;
    if (!locked) {
      for (const enemy of this.enemies) {
        const range = distance(enemy, this.player);
        if (range > tuning.autoRange) continue;
        const priority = range - enemy.z * 0.32;
        if (priority >= closest) continue;
        closest = priority;
        target = enemy;
      }
    }
    if (!target) return;
    this.player.aim = Math.atan2(target.z - this.player.z, target.x - this.player.x);
    this.fireClock *= locked ? 0.78 : 1;
    for (const unit of arena.squad) {
      this.shots.push({
        x: this.player.x + unit.x, z: this.player.z + unit.y, target, color: unit.color,
        power: locked && unit.color === 'teal' ? 2 : 1, angle: this.player.aim,
      });
    }
    this.emit(locked ? 'focus' : 'fire', this.player);
  }

  damage(damage, source) {
    if (this.shield > 0) {
      this.emit('block', source);
      return;
    }
    this.core = Math.max(0, this.core - Math.round(damage * modes[this.mode].damage));
    this.combo = this.comboTime = 0;
    this.emit('damage', source);
    if (this.core === 0) {
      this.phase = 'gameover';
      this.emit('loss');
    }
  }

  advanceRobots(dt) {
    for (const enemy of this.enemies) {
      enemy.age += dt;
      enemy.flash = Math.max(0, enemy.flash - dt);
      enemy.z += enemy.speed * dt;
      enemy.x = clamp(enemy.baseX + Math.sin(enemy.age * (enemy.kind === 's' ? 4.5 : 2)) * enemy.sway, 52, 348);
      if (enemy.z >= arena.breach) {
        enemy.hp = 0;
        this.damage(enemy.damage, enemy);
        if (this.phase === 'gameover') break;
      } else if (enemy.fire && enemy.z > arena.entry && enemy.z < this.player.z - 30 && (enemy.fireClock -= dt) <= 0) {
        const aim = Math.atan2(this.player.z - enemy.z, this.player.x - enemy.x);
        const speed = enemy.kind === 'b' ? 232 : 180;
        const spread = enemy.kind === 'b' ? [-0.26, 0, 0.26] : [0];
        for (const offset of spread) {
          this.bolts.push({ x: enemy.x, z: enemy.z, vx: Math.cos(aim + offset) * speed, vz: Math.sin(aim + offset) * speed });
        }
        enemy.fireClock = enemy.fire;
        this.emit('hostile', enemy);
      }
    }
  }

  advanceShots(dt) {
    this.shots = this.shots.filter(shot => {
      const enemy = shot.target;
      if (enemy.hp <= 0) return false;
      const dx = enemy.x - shot.x;
      const dz = enemy.z - shot.z;
      const step = tuning.shotSpeed * dt;
      shot.angle = Math.atan2(dz, dx);
      if (Math.hypot(dx, dz) > step + enemy.radius * 0.7) {
        shot.x += Math.cos(shot.angle) * step;
        shot.z += Math.sin(shot.angle) * step;
        return true;
      }
      enemy.hp -= shot.power;
      enemy.flash = 0.09;
      if (enemy.hp > 0) {
        this.emit('hit', shot);
        return false;
      }
      this.combo += 1;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      this.comboTime = tuning.comboWindow;
      this.kills += 1;
      const points = Math.round(enemy.score * modes[this.mode].score * (1 + Math.min(this.combo - 1, 8) * 0.15));
      this.score += points;
      this.emit('kill', { ...enemy, points, combo: this.combo });
      return false;
    });

    this.bolts = this.bolts.filter(bolt => {
      bolt.x += bolt.vx * dt;
      bolt.z += bolt.vz * dt;
      if (this.phase === 'playing' && distance(bolt, this.player) < (this.shield > 0 ? 56 : 17)) {
        this.damage(9, bolt);
        return false;
      }
      return bolt.x > 33 && bolt.x < 367 && bolt.z < arena.breach + 14;
    });
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
  }

  advanceWave(dt) {
    const stage = stages[this.stage];
    const wave = stage.waves[this.wave];
    this.spawnClock -= dt;
    if (this.formation < wave.length) {
      if (this.spawnClock <= 0) {
        this.spawn(wave[this.formation++]);
        this.spawnClock = stage.cadence;
      }
      return;
    }
    if (this.enemies.length) return;
    if (this.wave === stage.waves.length - 1) {
      this.score += Math.round(this.core * 5 * modes[this.mode].score);
      this.phase = 'victory';
      this.emit('win');
    } else {
      this.wave += 1;
      this.formation = 0;
      this.spawnClock = tuning.waveBreak;
      this.bolts = [];
      this.emit('wave', { wave: this.wave + 1 });
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick += 1;
    this.time += dt;
    this.shield = Math.max(0, this.shield - dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.focusTime = Math.max(0, this.focusTime - dt);
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    const gap = distance(this.destination, this.player);
    if (gap > 0) {
      const blend = Math.min(1, tuning.moveSpeed * dt / gap);
      this.player.x += (this.destination.x - this.player.x) * blend;
      this.player.z += (this.destination.z - this.player.z) * blend;
    }
    this.fireClock -= dt;
    if (this.fireClock <= 0 && this.enemies.length) this.volley();
    this.advanceRobots(dt);
    if (this.phase !== 'playing') return;
    this.advanceShots(dt);
    if (this.phase === 'playing') this.advanceWave(dt);
  }
}

export function runSelfTests() {
  const check = (test, detail) => ({ pass: Boolean(test), detail });
  const game = new Game();
  const initial = game.getState();
  const idleTick = game.getStats().tick;
  game.step(1 / 60);
  const ready = initial.phase === 'ready' && initial.result === null && initial.players[initial.selfId].connected && game.getStats().tick === idleTick;

  game.action('start');
  game.action({ type: 'move', x: -40, z: 900 });
  for (let i = 0; i < 42; i++) game.step(1 / 60);
  const active = game.getStats();
  game.action('pause');
  game.step(1 / 60);
  const paused = game.getState().phase === 'paused' && game.getStats().tick === active.tick;
  game.action('resume');
  game.step(1 / 60);

  game.spawn('..d..');
  const target = game.enemies[0];
  const locked = game.action({ type: 'tap', x: target.x, z: target.z });
  for (let i = 0; i < 60; i++) game.step(1 / 60);

  const raised = game.action('shield');
  game.damage(20, game.player);
  const protectedCore = game.core === tuning.core && !game.action('shield');

  const finish = new Game();
  finish.action('start');
  finish.wave = stages[0].waves.length - 1;
  finish.formation = stages[0].waves[finish.wave].length;
  finish.step(1 / 60);
  const won = finish.getState().phase === 'win' && finish.getState().result === 'win';
  const advanced = finish.action('next_level') && finish.getStats().level === 2;
  finish.damage(tuning.core, finish.player);
  const lost = finish.getState().phase === 'loss' && finish.getState().result === 'loss';

  return {
    bridge: check(ready, 'First snapshot exposes the connected player and ready phase.'),
    movement: check(game.player.x === arena.movement.left && game.player.z === arena.movement.bottom, 'Movement stays inside the defense zone.'),
    clock: check(active.tick === idleTick + 42 && paused && game.getStats().tick === active.tick + 61, 'Only active simulation steps advance the tick.'),
    focus: check(locked && game.score > 0 && game.kills > 0, 'Target taps coordinate projectiles and award score.'),
    shield: check(raised && protectedCore, 'Shield absorbs damage and cannot be fired during cooldown.'),
    progression: check(won && advanced && lost && finish.action('restart') && finish.getState().result === null, 'Win, next stage, loss and restart reset the mission state.'),
  };
}
