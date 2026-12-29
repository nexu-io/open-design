import {
  COLS, ROWS, MAX_RANK, COST, PULSE_TIME, GATE, DEFENDERS, ENEMIES, STAGES, MODES,
  cellPoint, laneX,
} from './config.js';

const DRAFT = ['bolt', 'mortar', 'frost', 'bolt', 'mortar', 'frost'];
const makeUnit = (type, rank = 1) => ({ type, rank, cooldown: 0, recoil: 0 });
const validCell = index => Number.isInteger(index) && index >= 0 && index < COLS * ROWS;
const baseBoard = () => {
  const board = Array(COLS * ROWS).fill(null);
  board[0] = makeUnit('bolt');
  board[1] = makeUnit('bolt');
  board[2] = makeUnit('frost');
  board[3] = makeUnit('mortar');
  return board;
};

export class Game {
  constructor() {
    this.level = 0;
    this.mode = 'campaign';
    this.reset('title');
  }

  reset(phase = 'playing') {
    this.phase = phase;
    this.board = baseBoard();
    this.enemies = [];
    this.events = [];
    this.wave = 0;
    this.queue = [];
    this.active = false;
    this.timer = 5;
    this.spawnIn = 0;
    this.score = 0;
    this.kills = 0;
    this.merges = 0;
    this.gold = 48 + this.level * 6;
    this.hp = this.maxHp = MODES[this.mode].integrity;
    this.draft = 0;
    this.pulse = 0;
    this.streak = 0;
    this.comboTime = 0;
    this.tick = 0;
  }

  get stage() { return STAGES[this.level]; }
  get recruitType() { return DRAFT[this.draft % DRAFT.length]; }
  get canRecruit() { return this.gold >= COST && this.board.includes(null); }
  get result() {
    return { victory: 'win', gameover: 'loss' }[this.phase] ?? null;
  }

  emit(kind, data = {}) { this.events.push({ kind, ...data }); }
  drainEvents() { return this.events.splice(0); }

  action(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    switch (action?.type) {
      case 'start':
        if (this.phase === 'title') { this.reset(); return true; }
        return false;
      case 'restart':
        this.reset(); return true;
      case 'title':
        this.reset('title'); return true;
      case 'pause':
        if (this.phase === 'playing') { this.phase = 'paused'; return true; }
        return false;
      case 'resume':
        if (this.phase === 'paused') { this.phase = 'playing'; return true; }
        return false;
      case 'select_stage':
        if (this.phase !== 'title' || !Number.isInteger(action.level) || !STAGES[action.level - 1]) return false;
        this.level = action.level - 1;
        this.reset('title'); return true;
      case 'select_mode':
        if (this.phase !== 'title' || !Object.hasOwn(MODES, action.mode)) return false;
        this.mode = action.mode;
        this.reset('title'); return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level >= STAGES.length - 1) return false;
        this.level++;
        this.reset(); return true;
    }
    if (this.phase !== 'playing') return false;
    switch (action.type) {
      case 'recruit': return this.recruit();
      case 'merge':
      case 'move': return this.place(action.from, action.to, action.type === 'move');
      case 'pulse': return this.firePulse();
      case 'send_wave':
        if (this.active) return false;
        this.beginWave(); return true;
      default: return false;
    }
  }

  recruit() {
    if (!this.canRecruit) return false;
    const index = this.board.indexOf(null);
    const type = this.recruitType;
    this.board[index] = makeUnit(type);
    this.gold -= COST;
    this.draft++;
    this.emit('recruit', { ...cellPoint(index), color: DEFENDERS[type].color });
    return true;
  }

  place(from, to, allowMove) {
    if (!validCell(from) || !validCell(to) || from === to || !this.board[from]) return false;
    const source = this.board[from];
    const target = this.board[to];
    if (!target && allowMove) {
      this.board[to] = source;
      this.board[from] = null;
      return true;
    }
    if (!target || source.type !== target.type || source.rank !== target.rank || target.rank >= MAX_RANK) return false;
    this.board[to] = makeUnit(target.type, target.rank + 1);
    this.board[from] = null;
    this.score += target.rank * 40;
    this.merges++;
    this.emit('merge', { ...cellPoint(to), color: DEFENDERS[target.type].color, rank: target.rank + 1 });
    return true;
  }

  links(index) {
    const unit = this.board[index];
    if (!unit) return [];
    const col = index % COLS;
    const neighbors = [index - COLS, index + COLS];
    if (col > 0) neighbors.push(index - 1);
    if (col < COLS - 1) neighbors.push(index + 1);
    return neighbors.filter(other => {
      const ally = this.board[other];
      return ally && ally.type !== unit.type && Math.max(unit.rank, ally.rank) >= 2;
    });
  }

  beginWave() {
    this.active = true;
    this.spawnIn = 0;
    this.wave++;
    this.queue = this.stage.waves[this.wave - 1].flatMap(([type, count, lanes, gap]) =>
      Array.from({ length: count }, (_, index) => ({ type, lane: Number(lanes[index % lanes.length]), gap })));
    this.emit('wave', { wave: this.wave });
  }

  spawn({ type, lane }) {
    const spec = ENEMIES[type];
    const mode = MODES[this.mode];
    const hp = Math.round(spec.hp * (1 + this.level * .11) * mode.health);
    const enemy = {
      type, lane, x: laneX(lane, 103), y: 103, hp, maxHp: hp,
      speed: spec.speed * mode.speed * (1 + this.level * .016), slow: 0, flash: 0, strike: 0,
    };
    this.enemies.push(enemy);
    if (spec.boss) this.emit('boss', { x: enemy.x, y: 143, type });
    return enemy;
  }

  damage(enemy, amount) {
    if (enemy.hp <= 0) return;
    const spec = ENEMIES[enemy.type];
    enemy.hp -= amount * (1 - (spec.armor || 0));
    enemy.flash = .12;
    if (enemy.hp > 0) return;
    this.kills++;
    this.gold += spec.loot;
    this.streak++;
    this.comboTime = 1.45;
    this.score += spec.loot * 10 + Math.min(10, this.streak - 1) * 8;
    this.emit('kill', { x: enemy.x, y: enemy.y, color: spec.color, gold: spec.loot, combo: this.streak, boss: !!spec.boss });
  }

  firePulse() {
    if (this.pulse > 0 || !this.enemies.some(enemy => enemy.hp > 0)) return false;
    this.pulse = PULSE_TIME;
    this.emit('pulse', { x: 198, y: 364 });
    for (const enemy of this.enemies) this.damage(enemy, 58 + this.level * 8);
    return true;
  }

  fire(unit, index) {
    const spec = DEFENDERS[unit.type];
    const origin = cellPoint(index);
    const linked = this.links(index).length > 0;
    const target = this.enemies.reduce((foremost, enemy) => {
      const inReach = Math.hypot((enemy.x - origin.x) * 1.28, enemy.y - origin.y) <= spec.reach;
      return enemy.hp > 0 && inReach && (!foremost || enemy.y > foremost.y) ? enemy : foremost;
    }, null);
    if (!target) return;
    unit.cooldown = spec.interval / (1 + (unit.rank - 1) * .08 + (linked ? .20 : 0));
    unit.recoil = .18;
    const damage = spec.damage * 2.25 ** (unit.rank - 1);
    if (unit.type === 'frost') target.slow = 1.7 + unit.rank * .25;
    if (unit.type === 'mortar') {
      for (const enemy of this.enemies) {
        if (enemy !== target && Math.hypot(enemy.x - target.x, enemy.y - target.y) < 55) this.damage(enemy, damage * .62);
      }
    }
    this.damage(target, damage);
    this.emit('shot', { type: unit.type, x: origin.x, y: origin.y - 12, tx: target.x, ty: target.y - 7, rank: unit.rank });
  }

  breach(enemy) {
    const spec = ENEMIES[enemy.type];
    this.hp = Math.max(0, this.hp - spec.damage);
    this.emit('breach', { x: enemy.x, y: GATE, boss: !!spec.boss });
    if (spec.boss) enemy.strike = 1.5;
    else enemy.hp = 0;
    if (!this.hp) this.phase = 'gameover';
  }

  update(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick++;
    this.pulse = Math.max(0, this.pulse - dt);
    this.comboTime -= dt;
    if (this.comboTime <= 0) this.streak = 0;
    if (!this.active) {
      this.timer -= dt;
      if (this.timer <= 0) this.beginWave();
    }
    this.spawnIn -= dt;
    while (this.queue.length && this.spawnIn <= 0) {
      const next = this.queue.shift();
      this.spawn(next);
      this.spawnIn += next.gap;
    }
    this.board.forEach((unit, index) => {
      if (!unit) return;
      unit.recoil = Math.max(0, unit.recoil - dt);
      unit.cooldown -= dt;
      if (unit.cooldown <= 0) this.fire(unit, index);
    });
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      enemy.flash -= dt;
      enemy.slow -= dt;
      enemy.y = Math.min(GATE, enemy.y + enemy.speed * (enemy.slow > 0 ? .47 : 1) * dt);
      enemy.x = laneX(enemy.lane, enemy.y);
      enemy.strike -= dt;
      if (enemy.y >= GATE && enemy.strike <= 0) this.breach(enemy);
      if (this.phase === 'gameover') break;
    }
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    if (this.phase === 'playing' && this.active && !this.queue.length && !this.enemies.length) {
      this.active = false;
      this.gold += 22 + this.wave * 6;
      this.score += 200 + this.hp * 10;
      this.timer = 5;
      if (this.wave === this.stage.waves.length) this.phase = 'victory';
      else this.emit('clear', { x: 198, y: 232 });
    }
  }
}

export function runSelfTests() {
  const verify = (detail, check) => {
    try { return { pass: Boolean(check()), detail }; }
    catch (error) { return { pass: false, detail: `${detail}. ${error.message}` }; }
  };
  const fresh = () => { const game = new Game(); game.action('start'); return game; };
  return {
    merge: verify('Matching defenders upgrade and free the source tile', () => {
      const game = fresh();
      return !game.action({ type: 'merge', from: 0, to: 2 }) &&
        game.action({ type: 'merge', from: 0, to: 1 }) && !game.board[0] && game.board[1].rank === 2;
    }),
    forge: verify('Recruitment debits gold and movement keeps the unit intact', () => {
      const game = fresh();
      return game.action('recruit') && game.gold === 48 - COST &&
        game.action({ type: 'move', from: 4, to: 8 }) && game.board[8].type === 'bolt';
    }),
    synergy: verify('Adjacent different classes link after a rank upgrade', () => {
      const game = fresh();
      const unlinked = game.links(1).length === 0;
      game.action({ type: 'merge', from: 0, to: 1 });
      return unlinked && game.links(1).includes(2) && game.links(2).includes(1) && !game.links(1).includes(3);
    }),
    combat: verify('Timed wave, kills, loot and pulse cooldown come from combat', () => {
      const game = fresh();
      for (let i = 0; i < 102; i++) game.update(.05);
      return game.wave === 1 && game.enemies.length > 0 && game.action('pulse') &&
        game.kills > 0 && game.gold > 48 && !game.action('pulse');
    }),
    pause: verify('Paused simulation freezes the clock and denies gameplay actions', () => {
      const game = fresh();
      game.update(.04);
      game.action('pause');
      game.update(.04);
      const frozen = game.tick === 1 && !game.action('recruit');
      game.action('resume');
      game.update(.04);
      return frozen && game.tick === 2;
    }),
    victory: verify('Final-wave victory opens the next stage with a fresh army', () => {
      const game = fresh();
      game.wave = game.stage.waves.length;
      game.active = true;
      game.update(.04);
      return game.result === 'win' && game.action('next_level') && game.level === 1 && game.wave === 0;
    }),
    loss: verify('A siege breach can destroy the fortress and restart restores it', () => {
      const game = fresh();
      const boss = game.spawn({ type: 'ram', lane: 1 });
      boss.y = GATE;
      game.hp = 1;
      game.update(.04);
      return game.result === 'loss' && game.action('restart') && game.hp === game.maxHp && !game.result;
    }),
  };
}
