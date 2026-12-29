import { RULES, STAGES } from './config.js';

export class Game {
  constructor(onEvent = () => {}) {
    this.onEvent = onEvent;
    this.phase = 'title';
    this.level = 0;
    this.score = 0;
    this.tick = 0;
    this.coins = 0;
    this.gear = 0;
    this.prepare();
  }

  get stage() { return STAGES[this.level]; }
  get maxHp() { return 100 + this.level * 5 + this.gear * 9; }
  get windup() { return this.intent === 'heavy' ? this.stage.tell + .15 : this.stage.tell; }
  get x() { return 126 + 68 * Math.sin(Math.PI * this.lunge / .30); }
  get rivalX() { return 324 - 68 * Math.sin(Math.PI * this.rivalLunge / .30); }
  get cue() {
    if (this.clock > this.windup) return this.combo > 1 ? 'On a roll!' : 'Find your opening';
    if (this.intent === 'fake') return this.clock > .29 ? 'Feint… wait!' : 'Guard now!';
    return this.intent === 'heavy' ? 'Heavy hit incoming!' : 'Guard now!';
  }

  prepare() {
    this.round = 'camp';
    this.drills = 0;
    this.hp = this.maxHp;
    this.rivalHp = this.stage.hp;
    this.energy = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.bestCombo = 0;
    this.attackTime = 0;
    this.guardTime = 0;
    this.guardReset = 0;
    this.rivalIndex = 0;
    this.intent = this.stage.pattern[0];
    this.clock = this.stage.interval;
    this.lunge = 0;
    this.rivalLunge = 0;
    this.playerFlash = 0;
    this.rivalFlash = 0;
  }

  emit(type, extra = {}) {
    this.onEvent({ type, ...extra });
  }

  begin(level) {
    this.level = Number.isFinite(level) ? Math.max(0, Math.min(STAGES.length - 1, Math.trunc(level))) : 0;
    this.score = 0;
    this.tick = 0;
    this.coins = RULES.startingCoins + Math.floor(this.level / 3);
    this.gear = Math.floor(this.level / 3);
    this.checkpoint = { coins: this.coins, gear: this.gear, score: this.score };
    this.prepare();
    this.phase = 'playing';
    this.emit('start');
  }

  action(type, level = this.level) {
    if (type === 'start') { this.begin(level); return true; }
    if (type === 'title') { this.phase = 'title'; this.prepare(); return true; }
    if (type === 'restart' && this.checkpoint) {
      Object.assign(this, this.checkpoint);
      this.prepare();
      this.phase = 'playing';
      this.emit('start');
      return true;
    }
    if (type === 'pause' && this.phase === 'playing') { this.phase = 'paused'; return true; }
    if (type === 'resume' && this.phase === 'paused') { this.phase = 'playing'; return true; }
    if (type === 'next_level' && this.phase === 'victory' && this.level < STAGES.length - 1) {
      this.level += 1;
      this.checkpoint = { coins: this.coins, gear: this.gear, score: this.score };
      this.prepare();
      this.phase = 'playing';
      this.emit('start');
      return true;
    }
    if (this.phase !== 'playing') return false;
    if (this.round === 'camp') return this.campAction(type);
    if (type === 'guard' && this.guardReset === 0) {
      this.guardTime = RULES.guardWindow;
      this.guardReset = RULES.guardCooldown;
      this.emit('guard');
      return true;
    }
    if (this.attackTime > 0 || this.guardTime > 0) return false;
    if (type === 'attack') return this.hit(false);
    if (type === 'special' && this.energy >= RULES.burstCost) return this.hit(true);
    return false;
  }

  campAction(type) {
    if (type === 'train' && this.drills < RULES.drills) {
      this.drills += 1;
      this.charge(12);
      this.emit('train');
      return true;
    }
    if (type === 'upgrade' && this.gear < RULES.gearCap && this.coins >= RULES.gearCost) {
      this.coins -= RULES.gearCost;
      this.gear += 1;
      this.hp = this.maxHp;
      this.emit('gear');
      return true;
    }
    if (type === 'fight') { this.round = 'fight'; this.emit('bell'); return true; }
    return false;
  }

  charge(amount) { this.energy = Math.max(0, Math.min(100, this.energy + amount)); }

  hit(burst) {
    this.attackTime = burst ? RULES.burstCooldown : RULES.attackCooldown;
    this.lunge = .30;
    this.rivalFlash = .22;
    this.charge(burst ? -RULES.burstCost : 9);
    this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = 1.35;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const power = 9 + this.level + this.gear * 2 + this.drills;
    const peck = power + Math.min(this.combo - 1, 4);
    const braced = !burst && this.intent === 'heavy' && this.clock <= this.windup;
    const damage = burst ? Math.round(power * 2.5) : braced ? Math.ceil(peck * .45) : peck;
    this.rivalHp = Math.max(0, this.rivalHp - damage);
    this.score += damage * 7 + this.combo * 5;
    this.clock = burst ? Math.max(this.clock, this.windup + .34) : this.clock;
    this.emit(burst ? 'burst' : 'hit', { damage, combo: this.combo });
    if (!this.rivalHp) {
      this.phase = 'victory';
      this.score += 500 + this.level * 100 + this.hp * 2;
      this.coins += 2 + (this.bestCombo >= 5 ? 1 : 0);
      this.emit('win');
    }
    return true;
  }

  rivalHit() {
    this.rivalLunge = .30;
    const blocked = this.guardTime > 0;
    if (blocked) {
      this.score += 85;
      this.charge(23);
      this.emit('block');
    } else {
      const damage = this.stage.power + (this.intent === 'heavy' ? 7 : 0);
      this.hp = Math.max(0, this.hp - damage);
      this.combo = 0;
      this.comboTime = 0;
      this.charge(12);
      this.playerFlash = .25;
      this.emit('hurt', { damage });
      if (!this.hp) { this.phase = 'gameover'; this.emit('loss'); }
    }
    this.rivalIndex += 1;
    this.intent = this.stage.pattern[this.rivalIndex % this.stage.pattern.length];
    this.clock = this.stage.interval + (blocked ? .24 : 0);
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    if (this.round !== 'fight') return;
    this.attackTime = Math.max(0, this.attackTime - dt);
    this.guardTime = Math.max(0, this.guardTime - dt);
    this.guardReset = Math.max(0, this.guardReset - dt);
    this.comboTime = Math.max(0, this.comboTime - dt);
    this.lunge = Math.max(0, this.lunge - dt);
    this.rivalLunge = Math.max(0, this.rivalLunge - dt);
    this.playerFlash = Math.max(0, this.playerFlash - dt);
    this.rivalFlash = Math.max(0, this.rivalFlash - dt);
    this.clock -= dt;
    if (this.clock <= 0) this.rivalHit();
  }

  state() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    const inArena = phase !== 'ready';
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: inArena ? this.x : 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, health: this.hp,
      rivalHealth: this.rivalHp, energy: this.energy, coins: this.coins, gear: this.gear,
      combo: this.combo, training: this.drills,
    };
  }
}

export function runSelfTests() {
  function check(detail, test) {
    try { return { pass: test(new Game()) === true, detail }; }
    catch (error) { return { pass: false, detail: detail + ' — ' + error.message }; }
  }

  return {
    readyState: check('Ready exposes a connected local player and a null result', game => {
      const state = game.state();
      return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected;
    }),
    tickAndPause: check('Only active simulation advances tick', game => {
      game.action('start');
      game.step(.02);
      game.stats();
      game.action('pause');
      game.step(.02);
      if (game.stats().tick !== 1 || game.state().phase !== 'paused') return false;
      game.action('resume');
      game.step(.02);
      return game.stats().tick === 2;
    }),
    campEconomy: check('Drills are capped and gear spends coins while raising max health', game => {
      game.action('start');
      const health = game.hp;
      for (let i = 0; i < RULES.drills + 1; i++) game.action('train');
      return game.drills === RULES.drills && game.action('upgrade') &&
        !game.action('upgrade') && game.coins === 0 && game.hp > health;
    }),
    timing: check('Guard blocks a timed strike and builds charge', game => {
      game.action('start');
      game.action('fight');
      game.clock = .03;
      const health = game.hp;
      game.action('guard');
      game.step(.04);
      return game.hp === health && game.energy === 23 && game.score === 85;
    }),
    burst: check('Burst requires charge, spends it, and damages the rival', game => {
      game.action('start');
      game.action('fight');
      if (game.action('special')) return false;
      game.charge(RULES.burstCost);
      return game.action('special') && game.energy === 0 && game.rivalHp < game.stage.hp;
    }),
    progression: check('Wins award points and unlock the next round with gear retained', game => {
      game.action('start');
      game.action('upgrade');
      game.action('fight');
      game.rivalHp = 1;
      game.action('attack');
      return game.state().result === 'win' && game.action('next_level') &&
        game.level === 1 && game.round === 'camp' && game.gear === 1 && game.score > 0;
    }),
    retry: check('A loss can be retried from the round checkpoint', game => {
      game.action('start', 9);
      game.action('upgrade');
      game.action('fight');
      game.hp = 1;
      game.clock = .02;
      game.step(.03);
      return game.state().result === 'loss' && game.action('restart') &&
        game.level === 9 && game.round === 'camp' && game.hp === game.maxHp && game.gear === 3;
    }),
  };
}
