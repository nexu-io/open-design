import { LEVELS, RULES, deckX, hammerPose } from './config.js';

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const steerLimit = RULES.width * .5 + 1.15;

export class TreasureGame {
  constructor() {
    this.tick = 0;
    this.select(0);
  }

  load(index, phase) {
    this.index = index;
    this.level = LEVELS[index];
    this.phase = phase;
    this.player = { x: 0, z: 0, y: 0, vy: 0, lean: 0, grounded: true, support: this.level.decks[0] };
    this.targetX = 0;
    this.checkpoint = this.level.decks[0];
    this.events = [];
    this.collected = new Set();
    this.score = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.lives = RULES.lives;
    this.time = 0;
    this.grace = RULES.coyoteTime;
    this.buffer = 0;
    this.shield = 0;
  }

  select(index) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.load(index, 'title');
    return true;
  }

  action(name, action = {}) {
    if (name === 'select_stage') return this.phase === 'title' && this.select(Number(action.level) - 1);
    if (name === 'menu') return this.select(this.index);
    if (name === 'start' && this.phase === 'title' || name === 'restart') {
      this.load(this.index, 'playing');
      this.emit('start');
      return true;
    }
    if (name === 'next_level' && this.phase === 'victory' && this.index < LEVELS.length - 1) {
      this.load(this.index + 1, 'playing');
      this.emit('start');
      return true;
    }
    if (name === 'pause' && this.phase === 'playing') {
      this.phase = 'paused';
      return true;
    }
    if (name === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
      return true;
    }
    if (this.phase !== 'playing') return false;
    if (name === 'jump') {
      this.buffer = RULES.jumpBuffer;
      return true;
    }
    if (name === 'left' || name === 'right') {
      this.targetX = clamp(this.targetX + (name === 'left' ? -1 : 1) * 2, -steerLimit, steerLimit);
      return true;
    }
    if (name === 'steer' && Number.isFinite(action.x)) {
      this.targetX = clamp(action.x, -steerLimit, steerLimit);
      return true;
    }
    return false;
  }

  state() {
    const { x, z } = this.player;
    const phase = phaseMap[this.phase];
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x, z } }, phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  }

  stats() {
    return {
      score: this.score, level: this.index + 1, tick: this.tick, lives: this.lives, coins: this.collected.size,
      combo: this.combo, elapsed: this.time, distance: this.player.z, progress: clamp(this.player.z / this.level.finish, 0, 1),
    };
  }

  groundAt(x, z, time) {
    return this.level.decks.find(deck => z >= deck.start && z <= deck.end && Math.abs(x - deckX(deck, time)) < deck.width * .5 + .11);
  }

  emit(type, text = '') {
    const { x, y, z } = this.player;
    this.events.push({ type, text, x, y, z });
  }

  hurt(type) {
    this.lives -= 1;
    this.combo = 0;
    this.comboTime = 0;
    this.emit(type, type === 'fall' ? 'MISSTEP' : 'OUCH!');
    if (this.lives === 0) {
      this.phase = 'gameover';
      return;
    }
    this.shield = 1.35;
    if (type === 'fall') {
      const deck = this.checkpoint;
      const x = deckX(deck, this.time);
      Object.assign(this.player, { x, y: 0, z: Math.max(0, deck.start + 1.15), vy: 0, lean: 0, grounded: true, support: deck });
      this.targetX = x;
      this.grace = RULES.coyoteTime;
      this.buffer = 0;
      this.emit('respawn');
    }
  }

  step(dt, steering = 0) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick += 1;
    const p = this.player;
    const before = this.time;
    this.time += dt;
    this.shield = Math.max(0, this.shield - dt);
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;

    if (p.grounded && p.support.sway) {
      const drift = deckX(p.support, this.time) - deckX(p.support, before);
      p.x += drift;
      this.targetX += drift;
    }
    if (p.y > -1.5) {
      this.targetX = clamp(this.targetX + steering * dt * 8.25, -steerLimit, steerLimit);
      const stride = clamp(this.targetX - p.x, -RULES.steerSpeed * dt, RULES.steerSpeed * dt);
      p.x += stride;
      p.lean += (stride / dt / RULES.steerSpeed - p.lean) * Math.min(1, dt * 12);
    }
    p.z = Math.min(this.level.finish, p.z + dt * this.level.speed);
    if (p.grounded) this.grace = RULES.coyoteTime;
    if (this.buffer > 0 && this.grace > 0) {
      p.vy = RULES.jumpSpeed;
      p.grounded = false;
      this.grace = 0;
      this.buffer = 0;
      this.emit('jump');
    }
    this.buffer = Math.max(0, this.buffer - dt);
    this.grace = Math.max(0, this.grace - dt);

    const deck = this.groundAt(p.x, p.z, this.time);
    if (!p.grounded || !deck) {
      const oldY = p.y;
      p.grounded = false;
      p.vy -= RULES.gravity * dt;
      p.y += p.vy * dt;
      if (deck && p.vy <= 0 && oldY >= -.16 && p.y <= 0) {
        p.y = 0;
        p.vy = 0;
        p.grounded = true;
        this.emit('land');
      }
    }
    if (p.grounded) {
      p.support = deck;
      if (deck.length >= 11) this.checkpoint = deck;
    }
    if (p.y < -5.1) {
      this.hurt('fall');
      return;
    }

    if (!this.shield && p.y > -.56) {
      const contact = this.level.hammers.some(hammer => {
        if (Math.abs(hammer.z - p.z) >= .7) return false;
        const hit = hammerPose(hammer, this.time);
        return Math.abs(hit.x - p.x) < .99 && Math.abs(hit.y - p.y - .74) < .84;
      });
      if (contact) this.hurt('hit');
    }
    if (this.phase !== 'playing') return;

    this.level.coins.forEach(({ deck: base, z, shift }, id) => {
      if (this.collected.has(id) || Math.abs(z - p.z) > .72 || p.y < -.5 || p.y > 1.6) return;
      if (Math.abs(deckX(base, this.time) + shift - p.x) > .75) return;
      this.collected.add(id);
      this.combo = Math.min(this.combo + 1, 99);
      this.comboTime = RULES.comboWindow;
      const gain = RULES.coinValue * Math.min(5, this.combo);
      this.score += gain;
      this.emit('coin', this.combo > 1 ? `+${gain}  ·  ×${this.combo}` : `+${gain}`);
    });
    if (p.z >= this.level.finish - .8 && Math.abs(p.x) <= 1.7 && p.y >= -.2) {
      this.score += RULES.chestValue;
      this.phase = 'victory';
      this.emit('chest', `+${RULES.chestValue}`);
    }
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try { checks[name] = { pass: Boolean(test()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }
  const step = (game, frames) => {
    for (let i = 0; i < frames; i += 1) game.step(1 / 60);
  };
  check('bridgeState', 'The title reports a connected player and starts on command.', () => {
    const game = new TreasureGame();
    return game.state().phase === 'ready' && game.state().players['player-1'].connected && game.action('start') && game.state().phase === 'playing';
  });
  check('liveTick', 'Reads and pauses leave the simulation tick and distance unchanged.', () => {
    const game = new TreasureGame();
    game.action('start');
    step(game, 3);
    const stats = game.stats();
    game.action('pause');
    step(game, 4);
    const frozen = game.stats();
    return stats.tick === 3 && stats.tick === frozen.tick && stats.distance === frozen.distance && game.action('resume');
  });
  check('steerAndJump', 'Steering moves the runner and a jump clears the first gap.', () => {
    const game = new TreasureGame();
    game.action('start');
    game.action('left');
    step(game, 14);
    if (game.player.x > -1) return false;
    game.action('steer', { x: 0 });
    const first = game.level.decks[0];
    game.player.z = first.end - 1.2;
    game.action('jump');
    step(game, 45);
    return game.player.z > first.end + first.gap && game.player.y > -.18 && game.lives === RULES.lives;
  });
  check('timedObstacles', 'Moving decks shift and hammer contact costs a life once.', () => {
    const game = new TreasureGame();
    game.action('start');
    const deck = game.level.decks.find(deck => deck.sway);
    const hammer = game.level.hammers[0];
    const hit = hammerPose(hammer, 0);
    game.player.x = game.targetX = hit.x;
    game.player.z = hammer.z - game.level.speed / 60;
    step(game, 2);
    return game.lives === RULES.lives - 1 && Math.abs(deckX(deck, 0) - deckX(deck, 1)) > .1;
  });
  check('goldCombo', 'Adjacent coins award an increasing combo with no repeat collection.', () => {
    const game = new TreasureGame();
    game.action('start');
    for (const coin of game.level.coins.slice(0, 2)) {
      game.player.z = coin.z;
      game.player.x = game.targetX = coin.shift;
      step(game, 1);
    }
    return game.collected.size === 2 && game.score === 300 && game.combo === 2;
  });
  check('respawnAndLoss', 'Falls consume lives, respawn, and end a run at zero.', () => {
    const game = new TreasureGame();
    game.action('start');
    for (let i = 0; i < RULES.lives; i += 1) {
      Object.assign(game.player, { y: -6, grounded: false });
      step(game, 1);
      if (game.lives && game.player.y !== 0) return false;
    }
    return game.state().result === 'loss' && game.action('restart') && game.lives === RULES.lives;
  });
  check('chestAndAdvance', 'The finish chest awards points and opens the next stage.', () => {
    const game = new TreasureGame();
    game.action('start');
    game.player.z = game.level.finish - .25;
    step(game, 1);
    return game.state().result === 'win' && game.score >= RULES.chestValue && game.action('next_level') && game.stats().level === 2;
  });
  return checks;
}
