import { COLORS, RULES, STAGES, sweeperX } from './config.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const runnerColors = Object.keys(COLORS).slice(0, 3);

function buildTrack(stage) {
  const objects = [];
  let color = stage.color;
  const add = (kind, x, z, tint) => objects.push({ kind, x, z, color: tint, done: false });
  stage.rows.forEach((row, index) => {
    const z = 11 + index * stage.spacing;
    if (runnerColors.includes(row)) {
      color = row;
      add('gate', 0, z, color);
      return;
    }
    const wrong = runnerColors[(runnerColors.indexOf(color) + 1 + index % 2) % 3];
    [...row].forEach((symbol, lane) => {
      const x = (lane - 1) * RULES.lane;
      if (symbol === '+' || symbol === 'x') {
        for (let member = 0; member < 3; member++) {
          add('runner', x + (member % 2 ? 0.19 : -0.19), z + member * 1.36, symbol === '+' ? color : wrong);
        }
      }
      if (symbol === '#') add('wall', x, z, 'rose');
      if (symbol === '!') add('hazard', x, z, 'gold');
      if (symbol === '*') add('prism', x, z, color);
    });
  });
  return objects.sort((a, b) => a.z - b.z);
}

export class Game {
  constructor() {
    this.level = 0;
    this.tick = 0;
    this.reset('ready');
  }

  reset(phase) {
    this.stage = STAGES[this.level];
    this.phase = phase;
    this.section = 'run';
    this.player = { x: 0, z: 0, target: 0, color: this.stage.color, mass: RULES.startMass };
    this.track = buildTrack(this.stage);
    this.finish = 16 + this.stage.rows.length * this.stage.spacing;
    this.time = 0;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.collected = 0;
    this.walls = 0;
    this.bossHealth = this.stage.armor;
    this.guard = 100;
    this.strikes = 0;
    this.lastHit = -Infinity;
    this.nextCounter = Infinity;
    this.bossStart = 0;
    this.events = [];
  }

  select(index) {
    if (!Number.isInteger(index) || !STAGES[index] || !['ready', 'win', 'loss'].includes(this.phase)) return false;
    this.level = index;
    this.reset('ready');
    return true;
  }

  action(type, value) {
    switch (type) {
      case 'start':
        if (this.phase !== 'ready') return false;
        this.reset('playing');
        this.emit('start');
        return true;
      case 'restart':
        this.reset('playing');
        this.emit('start');
        return true;
      case 'menu':
        this.reset('ready');
        return true;
      case 'select_level':
        return this.select(value);
      case 'next_level':
        if (this.phase !== 'win' || this.level === STAGES.length - 1) return false;
        this.level++;
        this.reset('playing');
        this.emit('start');
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'steer':
        if (this.phase !== 'playing' || this.section !== 'run' || !Number.isFinite(value)) return false;
        this.player.target = clamp(value, -1, 1) * RULES.steerRange;
        return true;
      case 'left':
      case 'right':
        return this.action('steer', this.player.target / RULES.steerRange + (type === 'left' ? -0.7 : 0.7));
      case 'tap':
      case 'attack':
        return this.attack();
      default:
        return false;
    }
  }

  emit(type, details = {}) {
    this.events.push({ type, x: this.player.x, z: this.player.z, color: this.player.color, ...details });
  }

  attack() {
    if (this.phase !== 'playing' || this.section !== 'boss' || this.time - this.lastHit < RULES.hitInterval) return false;
    this.lastHit = this.time;
    this.strikes++;
    const damage = Math.round(3 + this.player.mass * 0.38 + (this.strikes % 5 === 0 ? 4 : 0));
    this.bossHealth = Math.max(0, this.bossHealth - damage);
    this.score += damage * 4;
    this.emit('punch', { text: this.strikes % 5 === 0 ? 'POWER HIT!' : '−' + damage, critical: this.strikes % 5 === 0 });
    if (this.bossHealth === 0) {
      this.score += 500 + Math.round(this.guard * 2);
      this.finishRun('win');
    }
    return true;
  }

  finishRun(result) {
    this.phase = result;
    this.emit(result);
  }

  collide(item) {
    const player = this.player;
    if (item.kind === 'gate') {
      player.color = item.color;
      this.emit('gate', { text: COLORS[item.color].name.toUpperCase() + ' SHIFT' });
    } else if (item.kind === 'runner' && item.color === player.color) {
      player.mass = Math.min(RULES.maxMass, player.mass + 1.18);
      this.combo++;
      this.collected++;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      const points = 25 + Math.min(50, (this.combo - 1) * 5);
      this.score += points;
      this.emit('collect', { text: this.combo % 3 === 0 ? this.combo + '× CHAIN' : '+' + points });
    } else if (item.kind === 'prism') {
      player.mass = Math.min(RULES.maxMass, player.mass + 2);
      this.score += 100;
      this.emit('prism', { text: '+100' });
    } else if (item.kind === 'wall' && player.mass >= RULES.wallMass) {
      player.mass -= 1.6;
      this.score += 150;
      this.walls++;
      this.emit('smash', { x: item.x, z: item.z, text: 'SMASH +150' });
    } else {
      const damage = item.kind === 'wall' ? 3.8 : item.kind === 'hazard' ? 3.2 : 1.4;
      player.mass = Math.max(0, player.mass - damage);
      this.combo = 0;
      this.emit('hurt', { text: item.kind === 'wall' ? 'NEED MORE MASS' : '− MASS' });
      if (player.mass === 0) this.finishRun('loss');
    }
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.time += dt;
    const player = this.player;
    player.x += clamp(player.target - player.x, -dt * RULES.steerSpeed, dt * RULES.steerSpeed);

    if (this.section === 'boss') {
      if (this.time >= this.nextCounter) {
        this.nextCounter += 0.95;
        this.guard = Math.max(0, this.guard - Math.max(8, 20 - player.mass * 0.36));
        this.emit('hurt', { text: 'COUNTER!' });
        if (this.guard === 0) this.finishRun('loss');
      }
      return;
    }

    const previousZ = player.z;
    player.z = Math.min(this.finish, player.z + this.stage.speed * dt);
    for (const item of this.track) {
      if (item.z > player.z) break;
      if (item.done || item.z < previousZ) continue;
      item.done = true;
      const x = item.kind === 'hazard' ? sweeperX(item, this.time) : item.x;
      const radius = item.kind === 'wall' ? 1.15 : 0.79 + Math.min(0.23, player.mass * 0.007);
      if (item.kind === 'gate' || Math.abs(x - player.x) <= radius) this.collide(item);
      if (this.phase !== 'playing') return;
    }
    if (player.z === this.finish) {
      this.section = 'boss';
      this.bossStart = this.time;
      player.target = 0;
      this.nextCounter = this.time + 1.65;
      this.emit('duel');
    }
  }
}

export function runSelfTests() {
  const trial = (work) => {
    try {
      const detail = work(new Game());
      return { pass: Boolean(detail), detail: detail || 'Expected outcome did not occur' };
    } catch (error) {
      return { pass: false, detail: error.message };
    }
  };
  return {
    lifecycle: trial((game) => {
      game.action('start');
      game.update(0.025);
      game.action('pause');
      game.update(0.025);
      const frozen = game.tick === 1;
      game.action('resume');
      game.update(0.025);
      return frozen && game.tick === 2 && 'Pause freezes the simulation, and resume advances it';
    }),
    matchingCrowds: trial((game) => {
      game.action('start');
      for (let i = 0; i < 65; i++) game.update(0.025);
      return game.player.mass > RULES.startMass && game.collected === 3 && game.combo === 3 && 'Three matching runners grant mass and a chain';
    }),
    hazards: trial((game) => {
      game.action('start');
      game.action('steer', -0.71);
      for (let i = 0; i < 65; i++) game.update(0.025);
      return game.player.mass < RULES.startMass && game.player.x < -2 && game.collected === 0 && 'Steering into a rival crowd costs mass';
    }),
    gatesAndWalls: trial((game) => {
      game.player.mass = 15;
      game.collide({ kind: 'gate', color: 'rose' });
      game.collide({ kind: 'wall', x: 0, z: 0 });
      return game.player.color === 'rose' && game.walls === 1 && game.score === 150 && 'Gates recolor the runner and strong runners smash bricks';
    }),
    knockout: trial((game) => {
      game.action('start');
      game.player.mass = 22;
      game.player.z = game.finish - 0.1;
      game.update(0.025);
      for (let i = 0; i < 50 && game.phase === 'playing'; i++) {
        game.action('tap');
        game.update(0.12);
      }
      return game.phase === 'win' && game.bossHealth === 0 && game.action('next_level') && game.level === 1 && 'Finish-line taps knock out the boss and unlock the next run';
    }),
    defeatAndRetry: trial((game) => {
      game.action('start');
      game.player.z = game.finish - 0.1;
      game.update(0.025);
      for (let i = 0; i < 340 && game.phase === 'playing'; i++) game.update(0.025);
      const lost = game.phase === 'loss';
      game.action('restart');
      return lost && game.phase === 'playing' && game.player.z === 0 && game.guard === 100 && 'Unanswered counters cause defeat and retry resets the run';
    }),
  };
}
