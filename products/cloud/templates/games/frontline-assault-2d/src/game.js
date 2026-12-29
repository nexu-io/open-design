import { CARDS, FOES, GRID, LEVELS, MODES, PREP_TIME, REGROUP_TIME, laneWidth, laneX, rowY } from './config.js';

const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const COMBO_TIME = 1.8;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const validIndex = (index, size) => Number.isInteger(index) && index >= 0 && index < size;

export class DefenseGame {
  constructor() {
    this.level = 0;
    this.mode = 'standard';
    this.phase = 'title';
    this.reset();
  }

  reset(score = 0, kills = 0, carried = false) {
    this.startScore = score;
    this.startKills = kills;
    this.carried = carried;
    this.score = score;
    this.kills = kills;
    this.tick = 0;
    this.time = 0;
    this.waveIndex = 0;
    this.waveState = 'prep';
    this.remaining = PREP_TIME;
    this.group = 0;
    this.pattern = [];
    this.spawned = 0;
    this.totalFoes = 0;
    this.spawnTimer = 0;
    this.base = MODES[this.mode].base;
    this.supply = LEVELS[this.level].supply;
    this.units = [];
    this.enemies = [];
    this.strikes = [];
    this.events = [];
    this.cooldowns = { grenade: 0, airstrike: 0 };
    this.selected = 'rifle';
    this.combo = 0;
    this.comboTimer = 0;
    this.focus = null;
    this.notice = '';
    this.noticeTimer = 0;
  }

  start(score = 0, kills = 0, carried = this.level === 0) {
    this.reset(score, kills, carried);
    this.phase = 'playing';
    this.emit('start');
    return true;
  }

  selectLevel(index) {
    if (this.phase !== 'title' || !validIndex(index, LEVELS.length)) return false;
    this.level = index;
    this.reset();
    return true;
  }

  selectMode(mode) {
    if (this.phase !== 'title' || !Object.hasOwn(MODES, mode)) return false;
    this.mode = mode;
    this.reset();
    return true;
  }

  selectCard(card) {
    if (this.phase !== 'playing' || !Object.hasOwn(CARDS, card)) return false;
    this.selected = card;
    this.noticeTimer = 0;
    this.emit('select');
    return true;
  }

  cellOccupied(lane, row) {
    return this.units.some(unit => unit.lane === lane && unit.row === row);
  }

  aim(x, y) {
    const lane = Math.floor((x - GRID.x) / laneWidth);
    if (!validIndex(lane, GRID.columns) || !Number.isFinite(y) || y < GRID.entry || y >= GRID.base) return null;
    return { lane, row: Math.floor((y - GRID.y) / GRID.row), y };
  }

  reject(message) {
    this.notice = message;
    this.noticeTimer = 1.65;
    this.emit('deny');
    return false;
  }

  deploy(lane, row, y) {
    if (this.phase !== 'playing' || !validIndex(lane, GRID.columns)) return false;
    const type = this.selected;
    const card = CARDS[type];
    if (!card.cooldown) {
      if (!validIndex(row, GRID.rows)) return this.reject('Choose an open tile near the base');
      if (this.cellOccupied(lane, row)) return this.reject('That tile is occupied');
      if (this.enemies.some(enemy => enemy.lane === lane && Math.abs(enemy.y - rowY(row)) < 27)) {
        return this.reject('Enemies are inside that tile');
      }
    }
    if (this.cooldowns[type] > 0) return this.reject('Support is recharging');
    if (this.supply < card.cost) return this.reject('Need more supply');

    const x = laneX(lane);
    const targetY = card.cooldown
      ? clamp(Number.isFinite(y) ? y : rowY(validIndex(row, GRID.rows) ? row : 1), GRID.entry, GRID.base - 1)
      : rowY(row);
    this.supply -= card.cost;
    this.focus = { x, y: targetY };
    this.noticeTimer = 0;

    if (card.cooldown) {
      this.cooldowns[type] = card.cooldown;
      this.strikes.push({ type, lane, x, y: targetY, delay: type === 'grenade' ? .28 : .55 });
      this.emit(type === 'grenade' ? 'lob' : 'flyover', { x, y: targetY });
    } else {
      this.units.push({ type, lane, row, x, y: targetY, hp: card.hp, cooldown: .17, recoil: 0 });
      this.emit('deploy', { x, y: targetY });
    }
    return true;
  }

  emit(type, data = {}) {
    this.events.push({ type, ...data });
  }

  kickoff() {
    this.waveState = 'attack';
    const formation = LEVELS[this.level].waves[this.waveIndex];
    this.totalFoes = formation.replaceAll('/', '').length / 2;
    this.pattern = formation.split('/');
    this.group = 0;
    this.spawned = 0;
    this.spawnTimer = 0;
    this.emit('wave', { wave: this.wave });
  }

  spawn(code, lane, offset) {
    const data = FOES[code];
    const hp = Math.round(data.hp * MODES[this.mode].armor * (1 + this.level * .04));
    this.enemies.push({ data, lane, x: laneX(lane), y: GRID.entry - offset, hp, maxHp: hp, hit: 0 });
    this.spawned++;
  }

  takeHit(enemy, amount) {
    if (enemy.hp <= 0) return;
    enemy.hp -= amount;
    enemy.hit = .11;
    if (enemy.hp > 0) return;
    this.combo = this.comboTimer > 0 ? this.combo + 1 : 1;
    this.comboTimer = COMBO_TIME;
    const points = enemy.data.score + 35 * Math.min(9, this.combo - 1);
    this.score += points;
    this.kills++;
    this.supply += enemy.data.value;
    this.emit('defeat', { x: enemy.x, y: enemy.y, points, combo: this.combo });
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, .05);
    this.tick++;
    this.time += dt;
    this.supply = Math.min(999, this.supply + dt * MODES[this.mode].supply);
    this.comboTimer -= dt;
    this.noticeTimer -= dt;
    for (const type of Object.keys(this.cooldowns)) this.cooldowns[type] = Math.max(0, this.cooldowns[type] - dt);

    if (this.waveState !== 'attack') {
      this.remaining -= dt;
      if (this.remaining <= 0) this.kickoff();
    }
    if (this.waveState === 'attack' && this.group < this.pattern.length) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        const arrival = this.pattern[this.group++];
        const lanes = [0, 0, 0, 0, 0];
        for (let i = 0; i < arrival.length; i += 2) {
          const lane = Number(arrival[i + 1]) - 1;
          this.spawn(arrival[i], lane, lanes[lane]++ * 30);
        }
        this.spawnTimer += LEVELS[this.level].interval;
      }
    }

    for (const strike of this.strikes) {
      strike.delay -= dt;
      if (strike.delay > 0) continue;
      const card = CARDS[strike.type];
      for (const enemy of this.enemies) {
        const hit = strike.type === 'airstrike'
          ? enemy.lane === strike.lane
          : Math.hypot(enemy.x - strike.x, enemy.y - strike.y) <= card.radius;
        if (hit && enemy.y >= GRID.entry - 22) this.takeHit(enemy, card.damage);
      }
      this.emit(strike.type, strike);
    }
    this.strikes = this.strikes.filter(strike => strike.delay > 0);

    for (const unit of this.units) {
      unit.recoil = Math.max(0, unit.recoil - dt);
      unit.cooldown -= dt;
      if (unit.cooldown > 0) continue;
      const card = CARDS[unit.type];
      let target = null;
      for (const enemy of this.enemies) {
        if (enemy.hp <= 0 || enemy.lane !== unit.lane || enemy.y < GRID.entry - 5) continue;
        if (enemy.y > unit.y + 17 || unit.y - enemy.y > card.range) continue;
        if (!target || enemy.y > target.y) target = enemy;
      }
      if (!target) continue;
      unit.cooldown = card.interval;
      unit.recoil = .12;
      this.takeHit(target, card.damage);
      this.emit('shot', { x: unit.x, y: unit.y - 17, toY: target.y, heavy: unit.type === 'gunner' });
    }

    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      enemy.hit = Math.max(0, enemy.hit - dt);
      const block = this.units.find(unit => unit.hp > 0 && unit.lane === enemy.lane && Math.abs(unit.y - enemy.y - 23) < 4);
      if (block) block.hp -= enemy.data.pressure * dt;
      else enemy.y += enemy.data.speed * MODES[this.mode].speed * dt;
      if (enemy.y < GRID.base) continue;
      enemy.hp = 0;
      this.base = Math.max(0, this.base - enemy.data.impact);
      this.emit('breach', { x: enemy.x, y: GRID.base });
    }
    for (const unit of this.units) {
      if (unit.hp <= 0) this.emit('down', unit);
    }
    this.units = this.units.filter(unit => unit.hp > 0);
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);

    if (this.base <= 0) {
      this.phase = 'gameover';
      this.emit('loss');
    } else if (this.waveState === 'attack' && this.group === this.pattern.length && !this.enemies.length) {
      if (this.waveIndex === 0) {
        this.waveIndex++;
        this.waveState = 'regroup';
        this.remaining = REGROUP_TIME;
        this.supply += 26;
        this.emit('regroup');
      } else {
        this.score += this.base * 100;
        this.phase = 'victory';
        this.emit('win');
      }
    }
  }

  get wave() {
    return this.level * 2 + this.waveIndex + 1;
  }

  getState() {
    const phase = PHASES[this.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.focus?.x ?? 0, z: this.focus?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, wave: this.wave, tick: this.tick, kills: this.kills,
      supply: Math.floor(this.supply), base: this.base, combo: this.comboTimer > 0 ? this.combo : 0,
    };
  }

  sendAction(action) {
    const type = typeof action === 'string' ? action : action?.type ?? action?.action;
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        return this.start();
      case 'restart':
        if (this.phase === 'title') return this.start();
        return this.start(this.startScore, this.startKills, this.carried);
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'menu':
        this.phase = 'title';
        this.reset();
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level >= LEVELS.length - 1) return false;
        this.level++;
        return this.start(this.score, this.kills, this.carried);
      case 'select_level': return this.selectLevel(action.level - 1);
      case 'select_mode': return this.selectMode(action.mode);
      case 'select_card': return this.selectCard(action.card);
      case 'place':
      case 'deploy':
      case 'support': {
        if (action.card && !this.selectCard(action.card)) return false;
        return this.deploy(action.lane, action.row, action.y);
      }
      case 'launch_wave':
        if (this.phase !== 'playing' || this.waveState === 'attack') return false;
        this.remaining = 0;
        return true;
      default: return false;
    }
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      const pass = Boolean(test(new DefenseGame()));
      results[name] = { pass, detail: pass ? detail : 'Assertion failed' };
    } catch (error) {
      results[name] = { pass: false, detail: String(error) };
    }
  }

  check('campaign', 'Ten configured sectors contain twenty valid wave formations.', game => {
    return LEVELS.length === 10 && LEVELS.every(level => level.waves.length === 2
      && level.waves.every(wave => /^(?:[srhc][1-5])+(?:\/(?:[srhc][1-5])+)*$/.test(wave)))
      && game.selectLevel(9) && game.wave === 19;
  });
  check('bridge', 'Ready and playing states use the public player schema.', game => {
    const ready = game.getState();
    game.sendAction('start');
    return ready.phase === 'ready' && ready.result === null && ready.players[ready.selfId].connected
      && game.getState().phase === 'playing';
  });
  check('deployment', 'Valid placement spends supply and an occupied tile cannot charge twice.', game => {
    game.start();
    const start = game.supply;
    return game.deploy(2, 0) && !game.deploy(2, 0) && !game.deploy(4, -1)
      && game.supply === start - CARDS.rifle.cost && game.units.length === 1;
  });
  check('targeting', 'Rifle fire clears a scout in range and awards score.', game => {
    game.start();
    game.deploy(2, 1);
    game.spawn('s', 2, 0);
    for (let i = 0; i < 130; i++) game.update(.02);
    return game.score === FOES.s.score && game.kills === 1 && game.enemies.length === 0;
  });
  check('support', 'Grenades affect nearby lanes and airstrikes hit only the targeted lane.', game => {
    game.start();
    game.spawn('s', 1, 0);
    game.spawn('s', 2, 0);
    game.selectCard('grenade');
    if (!game.deploy(1, null, GRID.entry + 4) || game.deploy(1, null, GRID.entry + 4)) return false;
    for (let i = 0; i < 17; i++) game.update(.02);
    if (game.combo !== 2 || game.enemies.length || game.cooldowns.grenade <= 0) return false;
    game.spawn('s', 1, 0);
    game.spawn('s', 2, -150);
    game.spawn('s', 2, 0);
    game.selectCard('airstrike');
    if (!game.deploy(2, null, GRID.entry + 4)) return false;
    for (let i = 0; i < 30; i++) game.update(.02);
    return game.enemies.length === 1 && game.enemies[0].lane === 1 && game.cooldowns.airstrike > 0;
  });
  check('clock', 'Reads and paused updates leave the clock still. Live updates advance it.', game => {
    game.start();
    game.update(.02);
    const tick = game.getStats().tick;
    game.sendAction('pause');
    game.update(.02);
    if (tick !== 1 || game.getStats().tick !== tick) return false;
    game.sendAction('resume');
    game.update(.02);
    return game.getStats().tick === tick + 1;
  });
  check('outcomes', 'A breach can cause a loss and a clear unlocks the next sector action.', game => {
    game.start();
    game.base = 1;
    game.spawn('s', 0, GRID.entry - GRID.base);
    game.update(.02);
    if (game.getState().result !== 'loss') return false;
    game.sendAction('restart');
    game.waveIndex = 1;
    game.kickoff();
    game.group = game.pattern.length;
    game.update(.02);
    return game.getState().result === 'win' && game.sendAction('next_level') && game.getStats().level === 2;
  });
  return results;
}
