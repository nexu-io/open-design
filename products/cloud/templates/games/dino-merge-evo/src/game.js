import { BOARD, DINOS, MODES, RULES, STAGES, cellPosition } from './config.js';

const cellCount = BOARD.columns * BOARD.rows;
const validCell = (index) => Number.isInteger(index) && index >= 0 && index < cellCount;
const phaseMap = { title: 'ready', paused: 'paused', victory: 'win', gameover: 'loss' };

export class Game {
  constructor() {
    this.events = [];
    this.tick = 0;
    this.select(0, 'expedition');
  }

  select(level, mode) {
    if (!Number.isInteger(level) || !STAGES[level] || !Object.hasOwn(MODES, mode)) return false;
    this.level = level;
    this.mode = mode;
    this.openTitle();
    return true;
  }

  openTitle() {
    this.resetFormation();
    this.scene = 'title';
  }

  resetFormation() {
    this.elapsed = this.combo = this.comboTime = this.merges = this.score = 0;
    this.selected = -1;
    this.events.length = 0;
    this.allies = this.makeFormation('ally', STAGES[this.level].allies);
    this.foes = this.makeFormation('foe', STAGES[this.level].foes);
  }

  makeFormation(side, formation) {
    return Array.from({ length: cellCount }, (_, index) =>
      formation[index] ? this.makeUnit(formation[index], side, index) : null);
  }

  makeUnit(tier, side, index) {
    const stats = DINOS[tier - 1];
    const mode = MODES[this.mode];
    const hp = Math.round(stats.hp * (side === 'foe' ? mode.enemyHealth : 1));
    return {
      id: side + '-' + index, tier, side, hp, maxHp: hp,
      damage: stats.damage * (side === 'foe' ? mode.enemyDamage : 1),
      ...cellPosition(index, side), angle: side === 'ally' ? Math.PI : 0,
      cooldown: (index % BOARD.columns) * 0.06, strike: 0, hurt: 0,
    };
  }

  start() {
    this.resetFormation();
    this.scene = 'planning';
    this.events.push({ type: 'start' });
    return true;
  }

  move(from, to) {
    if (this.scene !== 'planning' || !validCell(from) || !validCell(to) || from === to) return false;
    const unit = this.allies[from];
    const target = this.allies[to];
    if (!unit) return false;
    if (!target) {
      this.allies[from] = null;
      this.allies[to] = unit;
      Object.assign(unit, cellPosition(to, 'ally'));
      this.events.push({ type: 'move', unit });
    } else if (target.tier === unit.tier && target.tier < DINOS.length) {
      this.allies[from] = null;
      this.allies[to] = this.makeUnit(target.tier + 1, 'ally', to);
      // Keep surviving unit identities unique even after relocating earlier units.
      this.allies[to].id = target.id;
      this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
      this.comboTime = RULES.comboSeconds;
      this.merges++;
      const points = RULES.mergePoints * target.tier * this.combo;
      this.score += points;
      this.events.push({ type: 'merge', unit: this.allies[to], points, combo: this.combo });
    } else {
      this.events.push({ type: 'reject', unit: target });
      return false;
    }
    this.selected = -1;
    return true;
  }

  pick(index) {
    if (this.scene !== 'planning' || !validCell(index)) return false;
    if (this.selected === index) {
      this.selected = -1;
      return true;
    }
    if (this.selected !== -1 && this.move(this.selected, index)) return true;
    if (!this.allies[index]) return false;
    this.selected = index;
    return true;
  }

  fight() {
    if (this.scene !== 'planning') return false;
    this.scene = 'battle';
    this.selected = -1;
    this.events.push({ type: 'fight' });
    return true;
  }

  sendAction(action) {
    const payload = typeof action === 'string' ? { type: action } : action;
    switch (payload?.type) {
      case 'start': return this.scene === 'title' && this.start();
      case 'restart': return this.start();
      case 'title': this.openTitle(); return true;
      case 'select_stage': return this.scene === 'title' && this.select(payload.level - 1, payload.mode ?? this.mode);
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.previousScene = this.scene;
        this.scene = 'paused';
        return true;
      case 'resume':
        if (this.scene !== 'paused') return false;
        this.scene = this.previousScene;
        return true;
      case 'next_level':
        if (this.scene !== 'victory' || this.level + 1 >= STAGES.length) return false;
        this.level++;
        return this.start();
      case 'move':
      case 'merge': return this.move(payload.from, payload.to);
      case 'select': return this.pick(payload.index);
      case 'fight': return this.fight();
      default: return false;
    }
  }

  get phase() { return phaseMap[this.scene] ?? 'playing'; }

  getState() {
    const lead = this.allies.find(unit => unit?.hp > 0);
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: lead?.x ?? 0, z: lead?.z ?? 0 } },
      phase: this.phase,
      result: this.scene === 'victory' ? 'win' : this.scene === 'gameover' ? 'loss' : null,
    };
  }

  getStats() {
    return {
      tick: this.tick, score: this.score, level: this.level + 1, merges: this.merges,
      combo: this.comboTime > 0 ? this.combo : 0, elapsed: this.elapsed,
      allies: this.allies.filter(unit => unit?.hp > 0).length,
      enemies: this.foes.filter(unit => unit?.hp > 0).length,
    };
  }

  drainEvents() { return this.events.splice(0); }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (this.scene !== 'battle') return;
    this.elapsed += dt;
    const allies = this.allies.filter(unit => unit?.hp > 0);
    const foes = this.foes.filter(unit => unit?.hp > 0);
    const attacks = [];
    for (const unit of [...allies, ...foes]) {
      const opponents = unit.side === 'ally' ? foes : allies;
      let target;
      let distance = Infinity;
      for (const opponent of opponents) {
        const candidate = Math.hypot(opponent.x - unit.x, opponent.z - unit.z);
        if (candidate >= distance) continue;
        target = opponent;
        distance = candidate;
      }
      if (!target) continue;
      const stats = DINOS[unit.tier - 1];
      unit.angle = Math.atan2(target.x - unit.x, target.z - unit.z);
      unit.cooldown -= dt;
      unit.strike = Math.max(0, unit.strike - dt * 3.5);
      unit.hurt = Math.max(0, unit.hurt - dt * 4.5);
      if (distance > stats.reach) {
        const step = Math.min(stats.speed * dt, distance - stats.reach);
        unit.x += Math.sin(unit.angle) * step;
        unit.z += Math.cos(unit.angle) * step;
      } else if (unit.cooldown <= 0) {
        unit.cooldown = stats.rate;
        unit.strike = 1;
        attacks.push({ unit, target });
      }
    }
    // Resolve queued blows together so the side that moves first has no attack-order advantage.
    for (const { unit, target } of attacks) {
      if (target.hp <= 0) continue;
      target.hp = Math.max(0, target.hp - unit.damage);
      target.hurt = 1;
      this.events.push({ type: 'hit', unit, target, damage: Math.round(unit.damage) });
      if (!target.hp) {
        this.events.push({ type: 'fall', unit: target });
        if (unit.side === 'ally') this.score += 60 * target.tier;
      }
    }
    this.separate(allies);
    this.separate(foes);
    const allyAlive = allies.some(unit => unit.hp > 0);
    const foeAlive = foes.some(unit => unit.hp > 0);
    if (allyAlive && foeAlive && this.elapsed < RULES.battleSeconds) return;
    this.scene = allyAlive && !foeAlive ? 'victory' : 'gameover';
    if (this.scene === 'victory') this.score += RULES.victoryPoints + this.level * 100;
    this.events.push({ type: this.scene });
  }

  separate(units) {
    const limitX = BOARD.columns * BOARD.spacing / 2 - 0.18;
    const limitZ = BOARD.gap + (BOARD.rows - 1) * BOARD.spacing + 0.36;
    for (let index = 0; index < units.length; index++) {
      const unit = units[index];
      if (!unit.hp) continue;
      for (const other of units.slice(index + 1)) {
        if (!other.hp) continue;
        const dx = other.x - unit.x;
        const dz = other.z - unit.z;
        const distance = Math.hypot(dx, dz);
        if (distance >= 0.55) continue;
        const separation = (0.55 - distance) * 0.24;
        const x = distance ? dx / distance * separation : separation;
        const z = distance ? dz / distance * separation : 0;
        unit.x -= x;
        unit.z -= z;
        other.x += x;
        other.z += z;
      }
    }
    for (const unit of units) {
      unit.x = Math.max(-limitX, Math.min(limitX, unit.x));
      unit.z = Math.max(-limitZ, Math.min(limitZ, unit.z));
    }
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, condition, detail) => { checks[name] = { pass: Boolean(condition), detail }; };
  const game = new Game();
  const readyTick = game.getStats().tick;
  game.step(1 / 60);
  check('ready', game.getState().phase === 'ready' && game.tick === readyTick, 'The title is ready and simulation ticks are stopped.');
  game.sendAction('start');
  game.step(1 / 60);
  check('live_tick', game.tick === readyTick + 1 && game.getStats().tick === game.getStats().tick, 'Only live simulation steps advance the tick.');
  const moved = game.move(0, 8) && !game.allies[0] && game.allies[8]?.tier === 1;
  check('formation', moved && !game.move(8, 99), 'Empty cells accept relocation and out-of-bounds cells are rejected.');
  const merged = game.move(1, 8) && game.allies[8].tier === 2 && game.score === RULES.mergePoints;
  check('evolution', merged && !game.move(8, 2), 'Equal tiers evolve and unlike tiers cannot merge.');
  game.sendAction('pause');
  const pauseTick = game.tick;
  game.step(1 / 60);
  check('pause_resume', game.tick === pauseTick && game.getState().phase === 'paused' && game.sendAction('resume'), 'Pause freezes simulation and resume restores formation.');
  game.start();
  for (const [from, to] of [[0,1], [2,3], [5,6], [1,3]]) game.move(from, to);
  game.fight();
  for (let frame = 0; frame < 1900 && game.scene === 'battle'; frame++) game.step(1 / 60);
  check('battle_and_progression', game.getState().result === 'win' && game.sendAction('next_level') && game.getStats().level === 2, 'An evolved opening squad wins and advances to the next formation.');
  game.start();
  game.allies.fill(null);
  game.fight();
  game.step(1 / 60);
  check('defeat_and_retry', game.getState().result === 'loss' && game.sendAction('restart') && game.getState().result === null && game.merges === 0, 'Defeat reports correctly and retry restores a clean formation.');
  return checks;
}
