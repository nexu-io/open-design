import { REALMS, RELICS, RULES, STAGES } from './config.js';

export class Game {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.selected = 0;
    this.tick = 0;
    this.reset('title');
  }

  reset(phase, carry = false) {
    const stage = STAGES[this.selected];
    this.rank = carry ? Math.max(this.rank, stage.rank) : stage.rank;
    this.forge = carry ? Math.max(this.forge, stage.forge) : stage.forge;
    this.qi = carry ? this.qi + RULES.baseQi : RULES.baseQi + this.selected * 3;
    this.score = carry ? this.score : 0;
    this.phase = phase;
    this.fighting = false;
    this.combo = 0;
    this.comboTime = 0;
    this.turn = 0;
    this.health = this.maxHealth;
    this.enemyHealth = stage.hp;
    this.playerX = 0;
    this.playerZ = 0;
    this.strike = 0;
    this.counter = 0;
  }

  get stage() { return STAGES[this.selected]; }
  get maxHealth() { return 100 + this.rank * 24 + this.forge * 7; }
  get forgeCost() { return 26 + this.forge * 15; }
  get realmCost() { return 38 + this.rank * 19; }
  get canForge() { return this.forge < RELICS.length - 1 && this.qi >= this.forgeCost; }
  get canBreakthrough() { return this.rank < REALMS.length - 1 && this.qi >= this.realmCost; }

  select(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || !STAGES[index]) return false;
    this.selected = index;
    this.reset('title');
    return true;
  }

  action(type) {
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset('playing');
        this.emit('start');
        return true;
      case 'restart':
        this.reset('playing');
        this.emit('start');
        return true;
      case 'title':
        this.reset('title');
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.selected === STAGES.length - 1) return false;
        this.selected += 1;
        this.reset('playing', true);
        this.emit('start');
        return true;
      default:
        return this.phase === 'playing' && this.play(type);
    }
  }

  play(type) {
    switch (type) {
      case 'meditate': {
        this.combo = Math.min(RULES.maxCombo, this.comboTime > 0 ? this.combo + 1 : 1);
        this.comboTime = RULES.comboWindow;
        const gain = RULES.baseTap + this.rank * 2 + this.combo - 1;
        this.qi += gain;
        this.emit('meditate', gain, this.combo);
        return true;
      }
      case 'forge':
      case 'equip':
        if (!this.canForge) return false;
        this.qi -= this.forgeCost;
        this.forge += 1;
        this.health += 7;
        this.emit('forge');
        return true;
      case 'breakthrough':
        if (!this.canBreakthrough) return false;
        this.qi -= this.realmCost;
        this.rank += 1;
        this.health = this.maxHealth;
        this.emit('breakthrough');
        return true;
      case 'battle':
        if (this.fighting) return false;
        this.fighting = true;
        this.strike = 0.24;
        this.counter = 0.62;
        this.emit('battle');
        return true;
      default:
        return false;
    }
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0 || !Number.isFinite(dt)) return;
    this.tick += 1;
    this.qi += dt * (RULES.idleQi + this.rank);
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    this.playerX *= Math.exp(-11 * dt);
    this.playerZ *= Math.exp(-12 * dt);
    if (!this.fighting) return;

    // Resolve strikes in timestamp order, including when both timers expire in one frame.
    this.strike -= dt;
    this.counter -= dt;
    while (this.fighting && Math.min(this.strike, this.counter) <= 0) {
      if (this.strike <= this.counter) {
        this.strike += RULES.strikeInterval;
        this.attack();
      } else {
        this.counter += RULES.enemyInterval * this.stage.pace;
        this.enemyAttack();
      }
    }
  }

  attack() {
    this.turn += 1;
    this.playerX = 27;
    const critical = this.turn % 4 === 0;
    const damage = Math.round((16 + this.rank * 9 + this.forge * 7) * (critical ? 1.75 : 1));
    this.enemyHealth = Math.max(0, this.enemyHealth - damage);
    this.emit('hit', damage, critical);
    if (this.enemyHealth > 0) return;
    this.qi += this.stage.reward;
    const points = (this.selected + 1) * 100 + Math.ceil(this.health);
    this.score += points;
    this.finish('victory', points);
  }

  enemyAttack() {
    this.playerZ = -10;
    const damage = Math.max(6, this.stage.power - this.forge * 3);
    this.health = Math.max(0, this.health - damage);
    this.emit('hurt', damage);
    if (!this.health) this.finish('gameover');
  }

  finish(phase, points) {
    this.phase = phase;
    this.fighting = false;
    this.emit(phase, points);
  }

  getState() {
    const phases = { title: 'ready', victory: 'win', gameover: 'loss' };
    const phase = phases[this.phase] ?? this.phase;
    const result = phase === 'win' || phase === 'loss' ? phase : null;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.playerX, z: this.playerZ } },
      phase,
      result,
    };
  }

  getStats() {
    return {
      tick: this.tick, score: this.score, level: this.selected + 1,
      qi: Math.floor(this.qi), health: this.health, enemyHealth: this.enemyHealth,
      realm: this.rank + 1, gear: this.forge + 1, combo: this.combo,
    };
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test(new Game())), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  check('bridge_state', 'Title maps to ready and the player is connected.', (game) => {
    const state = game.getState();
    return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected;
  });
  check('live_tick', 'Only playing updates advance the tick. Reads and pause leave it fixed.', (game) => {
    game.update(0.03);
    game.action('start');
    game.update(0.03);
    const initial = game.getStats().tick;
    game.getStats();
    game.action('pause');
    game.update(0.03);
    if (initial !== 1 || game.getStats().tick !== initial) return false;
    game.action('resume');
    game.update(0.03);
    return game.getStats().tick === 2;
  });
  check('cultivation', 'Idle Qi accrues and a tap streak increases the gain.', (game) => {
    game.action('start');
    const qi = game.qi;
    game.update(0.05);
    if (game.qi <= qi) return false;
    game.action('meditate');
    game.action('meditate');
    return game.combo === 2 && game.qi > qi + 2 * RULES.baseTap;
  });
  check('equipment_and_realm', 'Upgrades spend Qi, equip gear and restore vitality on breakthrough.', (game) => {
    game.action('start');
    if (game.action('forge') || game.action('breakthrough')) return false;
    game.qi = 100;
    const cost = game.forgeCost + game.realmCost;
    return game.action('equip') && game.action('breakthrough') && game.qi === 100 - cost
      && game.forge === 1 && game.rank === 1 && game.health === game.maxHealth;
  });
  check('combat_and_progression', 'An auto-battle win awards Qi and carries upgrades to the next trial.', (game) => {
    game.action('start');
    game.qi = 60;
    game.action('forge');
    game.action('battle');
    for (let frame = 0; frame < 360 && game.fighting; frame += 1) game.update(0.03);
    const score = game.score;
    const won = game.getState().result === 'win' && score > 0;
    return won && game.action('next_level') && game.selected === 1 && game.forge === 1 && game.score === score;
  });
  check('defeat_and_retry', 'Defeat maps to loss and retry restores the selected trial.', (game) => {
    game.select(9);
    game.action('start');
    game.action('battle');
    for (let frame = 0; frame < 900 && game.fighting; frame += 1) game.update(0.03);
    return game.getState().result === 'loss' && game.action('restart')
      && game.getState().phase === 'playing' && game.selected === 9 && game.health === game.maxHealth;
  });
  return checks;
}
