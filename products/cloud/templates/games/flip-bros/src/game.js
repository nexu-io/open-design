import { LEVELS, TRACK } from './config.js';

export function laneY(pilot, formation) {
  return TRACK.centers[pilot] + (pilot === 0 ? -1 : 1) * TRACK.offset * formation;
}

export class Game {
  constructor() {
    this.tick = 0;
    this.load(0, 'title');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.phase = phase;
    this.distance = 0;
    this.score = 0;
    this.shields = TRACK.shields;
    this.combo = 0;
    this.bestCombo = 0;
    this.rings = 0;
    this.gatesCleared = 0;
    this.formation = 1;
    this.target = 1;
    this.events = [];
    this.course = LEVELS[level];
    this.gates = [...this.course.route].flatMap((symbol, index) => symbol === '.' ? [] : [{
      x: TRACK.firstGate + index * this.course.spacing,
      safe: symbol === 'O' ? 1 : -1,
      ring: 'pending',
      status: 'pending'
    }]);
    this.finish = TRACK.firstGate + (this.course.route.length - 1) * this.course.spacing + TRACK.finishLead;
  }

  action(type, level = this.level) {
    switch (type) {
      case 'select_stage':
      case 'start':
        if (this.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level]) return false;
        this.load(level, type === 'start' ? 'playing' : 'title');
        return true;
      case 'restart':
        this.load(this.level);
        return true;
      case 'title':
        this.load(this.level, 'title');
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
        if (this.phase !== 'victory' || this.level + 1 >= LEVELS.length) return false;
        this.load(this.level + 1);
        return true;
      case 'flip':
        if (this.phase !== 'playing') return false;
        this.target *= -1;
        this.events.push({ type: 'flip' });
        return true;
      default:
        return false;
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick++;
    const previous = this.distance + TRACK.playerX;
    const advance = Math.min(dt * this.course.speed, this.finish - previous);
    const next = previous + advance;
    const start = this.formation;
    const direction = Math.sign(this.target - start);
    const formationAt = (seconds) => start + direction *
      Math.min(Math.abs(this.target - start), seconds * 2 / TRACK.flipSeconds);

    this.distance += advance;
    this.formation = formationAt(advance / this.course.speed);
    for (const gate of this.gates) {
      const ringX = gate.x - TRACK.pickupLead;
      if (previous < ringX && ringX <= next) {
        const collected = formationAt((ringX - previous) / this.course.speed) * gate.safe > 0.63;
        gate.ring = collected ? 'collected' : 'missed';
        if (collected) {
          this.rings++;
          this.score += 50;
          this.events.push({ type: 'ring', points: 50, safe: gate.safe });
        }
      }
      if (previous < gate.x && gate.x <= next) {
        this.crossGate(gate, formationAt((gate.x - previous) / this.course.speed));
        if (this.phase === 'gameover') {
          this.distance = gate.x - TRACK.playerX;
          this.formation = formationAt((gate.x - previous) / this.course.speed);
          return;
        }
      }
    }
    if (next >= this.finish) {
      this.phase = 'victory';
      this.events.push({ type: 'win' });
    }
  }

  crossGate(gate, formation) {
    if (formation * gate.safe > 0.45) {
      gate.status = 'clear';
      this.gatesCleared++;
      this.bestCombo = Math.max(this.bestCombo, ++this.combo);
      const points = 100 + Math.min(this.combo - 1, 9) * 25;
      this.score += points;
      this.events.push({ type: 'clear', points, combo: this.combo, safe: gate.safe });
      return;
    }
    gate.status = 'hit';
    this.combo = 0;
    this.shields--;
    this.events.push({ type: 'hit', safe: gate.safe });
    if (this.shields === 0) {
      this.phase = 'gameover';
      this.events.push({ type: 'loss' });
    }
  }
}

export function runSelfTests() {
  const game = new Game();
  const checks = {};
  const check = (name, detail, pass) => { checks[name] = { pass: Boolean(pass), detail }; };
  const flyTo = (position) => {
    while (game.phase === 'playing' && game.distance + TRACK.playerX < position) game.step(1 / 120);
  };

  game.step(0.02);
  check('ready', 'The title keeps the simulation idle.', game.phase === 'title' && game.tick === 0);
  game.action('start');
  game.action('flip');
  game.step(TRACK.flipSeconds / 2);
  check('flip', 'Both pilots cross their own center together.', game.target === -1 &&
    Math.abs(game.formation) < 0.001 && laneY(0, game.target) > laneY(0, 1) && laneY(1, game.target) < laneY(1, 1));
  game.action('pause');
  const savedDistance = game.distance;
  const savedTick = game.tick;
  game.step(0.03);
  const froze = game.distance === savedDistance && game.tick === savedTick;
  game.action('resume');
  game.step(0.03);
  check('pause', 'Resume continues the same flight and advances its tick.', froze &&
    game.distance > savedDistance && game.tick === savedTick + 1);

  game.action('restart');
  flyTo(game.gates[1].x + 1);
  check('scoring', 'Two rings and two gates build a combo worth 325 points.', game.rings === 2 &&
    game.combo === 2 && game.score === 325);

  game.action('restart');
  game.action('flip');
  for (const gate of game.gates.slice(0, 3)) {
    if (game.target === gate.safe) game.action('flip');
    flyTo(gate.x + 1);
  }
  const lost = game.phase === 'gameover' && game.shields === 0;
  game.action('restart');
  check('retry', 'Three hits end the flight. Restart restores the starting loadout.', lost &&
    game.phase === 'playing' && game.shields === TRACK.shields && game.score === 0 && game.distance === 0);

  let cleared = 0;
  let advanced = true;
  for (let level = 0; level < LEVELS.length; level++) {
    game.load(level);
    for (const gate of game.gates) {
      if (game.target !== gate.safe) game.action('flip');
      flyTo(gate.x + 1);
    }
    flyTo(game.finish);
    if (game.phase === 'victory' && game.shields === TRACK.shields && game.rings === game.gates.length) cleared++;
    const moved = game.action('next_level');
    advanced &&= level < LEVELS.length - 1 ? moved && game.level === level + 1 : !moved;
  }
  check('campaign', 'Every stage can be cleared with all shields and rings. Next stage stops at the finale.',
    cleared === LEVELS.length && advanced);
  return checks;
}
