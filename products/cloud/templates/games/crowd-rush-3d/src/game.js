import { clamp, LEVELS, RULES, sweepX } from './config.js';

export class Game {
  constructor() {
    this.reset(0, 'ready');
  }

  reset(level = this.level, phase = 'playing') {
    this.level = level;
    this.stage = LEVELS[level];
    this.phase = phase;
    this.player = { x: 0, z: 0 };
    this.target = 0;
    this.tick = this.time = this.score = this.combo = this.bestCombo = this.cursor = 0;
    this.squad = this.stage.start;
    this.peak = this.squad;
    this.armor = this.stage.armor;
    this.battle = null;
    this.events = [];
  }

  steer(axis) {
    this.target = clamp(axis, -1, 1) * RULES.steerLimit;
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.time += dt;

    if (this.battle) {
      this.battle.timer -= dt;
      if (this.battle.timer <= 0) this.resolveBattle();
      return;
    }

    const { player, stage } = this;
    const movement = RULES.steerSpeed * dt;
    player.x += clamp((this.target - player.x) * dt * 13, -movement, movement);
    player.z = Math.min(stage.finish, player.z + stage.speed * dt);
    const event = stage.route[this.cursor];
    if (event && player.z >= event.at) {
      this.cursor++;
      this.cross(event);
    }
    if (player.z >= stage.finish && this.phase === 'playing') {
      this.battle = { kind: 'siege', timer: RULES.siegeBeat, x: 0, at: stage.finish };
      this.emit('siege', 'FORTRESS ASSAULT', 0, stage.finish + 3);
    }
  }

  cross(event) {
    const { x } = this.player;
    const { at } = event;
    if (event.kind === 'gate') {
      const multiplier = x < 0 ? event.left : event.right;
      const before = this.squad;
      this.squad = Math.min(RULES.maxSquad, before * multiplier);
      this.peak = Math.max(this.peak, this.squad);
      this.combo++;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      const added = this.squad - before;
      this.score += multiplier * RULES.gateScore + added * 4 + this.combo * 10;
      const chain = this.combo > 1 ? ' · CHAIN ' + this.combo : '';
      this.emit('gate', (added ? '+' + added : 'FULL SQUAD') + chain, x, at);
      return;
    }

    if (event.kind === 'rival') {
      const flank = Math.abs(x - event.x) > 3.6;
      const strength = Math.ceil(event.strength * (flank ? 0.64 : 1));
      this.battle = { kind: 'rival', timer: RULES.clashTime, strength, x: event.x, at };
      this.emit('clash', flank ? 'FLANK ATTACK' : 'CLASH', x, at);
      return;
    }

    const center = event.kind === 'sweep' ? sweepX(event, this.time) : event.x;
    const width = event.kind === 'sweep' ? 3.3 : event.width;
    const formation = Math.min(1.6, 0.38 + Math.sqrt(this.squad) * 0.092);
    const hit = width / 2 + formation - Math.abs(x - center);
    if (hit > 0) {
      this.combo = 0;
      const loss = Math.min(this.squad, Math.max(2, Math.ceil(this.squad * Math.min(0.44, 0.12 + hit * 0.085))));
      this.squad -= loss;
      this.emit('hit', '−' + loss, x, at);
      if (!this.squad) this.finish(false);
    } else {
      this.score += 45;
      this.emit('dodge', 'CLEAN DODGE', x, at);
    }
  }

  resolveBattle() {
    const battle = this.battle;
    if (battle.kind === 'rival') {
      this.battle = null;
      const loss = Math.min(this.squad, battle.strength);
      this.squad -= loss;
      this.emit('hit', '−' + loss, this.player.x, battle.at);
      if (this.squad === 0) this.finish(false);
      else this.score += battle.strength * 12;
      return;
    }

    const hit = Math.min(this.armor, this.squad, Math.ceil(this.stage.armor / 3));
    this.armor -= hit;
    this.squad -= hit;
    this.emit('breach', '−' + hit + ' ARMOR', 0, battle.at + 4);
    if (!this.armor) this.finish(true);
    else if (!this.squad) this.finish(false);
    else battle.timer += RULES.siegeBeat;
  }

  finish(won) {
    this.phase = won ? 'win' : 'loss';
    this.battle = null;
    if (won) this.score += 600 + this.squad * 16;
    this.emit(this.phase, '', won ? 0 : this.player.x, this.player.z + (won ? 4 : 0));
  }

  emit(kind, label, x, at) {
    this.events.push({ kind, label, x, at });
  }

  drain() {
    return this.events.splice(0);
  }
}

export function runSelfTests() {
  const test = new Game();
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  test.step(0.02);
  const idle = test.tick === 0;
  test.reset();
  test.steer(-1);
  test.step(0.05);
  test.phase = 'paused';
  const distance = test.player.z;
  test.step(0.05);
  const timing = idle && test.tick === 1 && distance > 0 && test.player.z === distance && test.player.x < 0;

  test.reset();
  test.player.x = 3.5;
  test.cross(test.stage.route[0]);
  const multiplied = test.stage.start * 3;
  const growth = test.squad === multiplied && test.score > 0 && test.combo === 1;

  const trap = test.stage.route[1];
  test.cross(trap);
  const damaged = test.squad < multiplied && test.combo === 0;
  const survivors = test.squad;
  test.player.x = -3.5;
  test.cross(trap);
  const dodge = damaged && test.squad === survivors && test.drain().some(event => event.kind === 'dodge');

  test.reset();
  test.squad = 24;
  test.cross(test.stage.route[2]);
  test.step(RULES.clashTime + 0.01);
  const combat = test.squad === 12 && test.battle === null;
  test.cross(test.stage.route[2]);
  test.step(RULES.clashTime + 0.01);
  const defeat = test.phase === 'loss' && test.squad === 0;

  test.reset();
  test.cursor = test.stage.route.length;
  test.squad = 50;
  test.player.z = test.stage.finish;
  test.step(0.01);
  for (let hit = 0; hit < 3; hit++) test.step(RULES.siegeBeat + 0.01);

  return {
    authoredStages: check(LEVELS.length === 10 && LEVELS.every(level => level.route.length >= 6
      && level.route.every((event, index) => event.at > (level.route[index - 1]?.at ?? 0) && event.at < level.finish)),
    'Ten authored routes with ordered encounters before the fortress'),
    liveTiming: check(timing, 'Steering and ticks advance only during play'),
    multiplier: check(growth, 'Right-hand ×3 gate triples the squad and awards points'),
    traps: check(dodge, 'Spike hits cost units and reset chains. A wide pass earns a dodge.'),
    clashes: check(combat && defeat, 'Rivals take a fixed toll and can wipe out a squad'),
    fortress: check(test.phase === 'win' && test.armor === 0 && test.squad === 18 && test.score > 600,
      'Three siege strikes clear a fortress and award a survival bonus'),
  };
}
