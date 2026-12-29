import { LEVELS, TRACK } from './config.js';

const TYPES = { d: 'dress', D: 'dress', a: 'accessory', A: 'accessory', '*': 'crystal', m: 'mud' };
export const clamp = (number, min, max) => Math.max(min, Math.min(max, number));

export class RunwayGame {
  constructor(level = 0) {
    this.prepare(level);
  }

  prepare(index = this.index) {
    this.index = clamp(Number.isInteger(index) ? index : 0, 0, LEVELS.length - 1);
    this.level = LEVELS[this.index];
    this.phase = 'title';
    this.result = null;
    this.player = { x: 0, z: 0, lane: 0, outfit: null, accessories: 0 };
    this.items = this.level.rows.flatMap((row, rowIndex) => [...row].flatMap((symbol, column) =>
      TYPES[symbol] ? [{
        type: TYPES[symbol], color: symbol === symbol.toUpperCase() ? this.level.alternate : this.level.theme,
        x: (column - 1) * TRACK.laneWidth, z: TRACK.firstRow + rowIndex * TRACK.rowGap, passed: false,
      }] : []));
    this.finish = TRACK.firstRow + this.level.rows.length * TRACK.rowGap + 3;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.stains = 0;
    this.collected = 0;
    this.tick = 0;
    this.slow = 0;
    this.pose = 0;
    this.events = [];
  }

  start(index = this.index) {
    this.prepare(index);
    this.phase = 'playing';
  }

  steer(direction) {
    if (this.phase === 'playing' && this.pose === 0) {
      this.player.lane = clamp(this.player.lane + direction, -1, 1);
    }
  }

  collect(item) {
    const player = this.player;
    if (item.type === 'mud') {
      this.stains++;
      this.combo = 0;
      this.slow = 0.9;
      this.score = Math.max(0, this.score - 45);
      this.events.push({ item, points: -45, text: 'Mud splash!' });
      if (this.stains >= TRACK.maxStains) this.end('loss');
      return;
    }

    this.collected++;
    let points = 32;
    let text = 'Crystal';
    if (item.type === 'dress') {
      const themed = item.color === this.level.theme;
      player.outfit = item.color;
      player.accessories = 0;
      points = themed ? 115 : 55;
      text = themed ? 'On theme!' : 'New look';
      this.combo = themed ? this.combo + 1 : 0;
    }
    if (item.type === 'accessory') {
      const match = player.outfit === item.color;
      points = match ? 85 : 30;
      text = match ? 'Perfect match!' : 'Accessory';
      if (match) {
        player.accessories++;
        this.combo++;
      } else {
        this.combo = 0;
      }
    }
    points += Math.min(this.combo, 6) * 5;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.score += points;
    this.events.push({ item, points, text, combo: this.combo });
  }

  end(result) {
    this.result = result;
    this.phase = result === 'win' ? 'victory' : 'gameover';
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    if (this.pose > 0) {
      this.pose += dt;
      if (this.pose >= TRACK.poseTime) this.end(this.score >= this.level.goal ? 'win' : 'loss');
      return;
    }

    const player = this.player;
    const targetX = player.lane * TRACK.laneWidth;
    player.x += clamp(targetX - player.x, -TRACK.steerSpeed * dt, TRACK.steerSpeed * dt);
    const previous = player.z;
    this.slow = Math.max(0, this.slow - dt);
    player.z = Math.min(this.finish, previous + this.level.speed * (this.slow > 0 ? 0.56 : 1) * dt);
    for (const item of this.items) {
      if (item.passed || item.z > player.z) continue;
      item.passed = true;
      if (item.z >= previous && Math.abs(item.x - player.x) < TRACK.hitRadius) this.collect(item);
      if (this.phase !== 'playing') return;
    }
    if (player.z === this.finish) {
      this.pose = dt;
      this.events.push({ text: 'Strike a pose!' });
    }
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    const game = new RunwayGame();
    try {
      checks[name] = { pass: Boolean(test(game)), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  check('Ready and pause freeze time', 'Only a running simulation advances the tick.', game => {
    game.step(0.03);
    if (game.tick !== 0) return false;
    game.start();
    game.step(0.03);
    game.phase = 'paused';
    game.step(0.03);
    return game.tick === 1;
  });
  check('Steering stays on the runway', 'Repeated left moves stop at the outer lane.', game => {
    game.start();
    for (let n = 0; n < 30; n++) {
      game.steer(-1);
      game.step(1 / 60);
    }
    return game.player.lane === -1 && game.player.x === -TRACK.laneWidth;
  });
  check('Matching accessories build a streak', 'Themed clothes and matching accessories score more.', game => {
    game.start();
    game.collect({ type: 'dress', color: game.level.theme });
    game.collect({ type: 'accessory', color: game.level.theme });
    return game.combo === 2 && game.score === 215 && game.player.accessories === 1;
  });
  check('Mud can end a run', 'Three mud hits give a loss and clear the streak.', game => {
    game.start();
    for (let n = 0; n < TRACK.maxStains; n++) game.collect({ type: 'mud' });
    return game.result === 'loss' && game.combo === 0 && game.score === 0;
  });
  check('All shows can be won', 'A clean themed route reaches every target through live collision and finale logic.', game =>
    LEVELS.every((level, index) => {
      game.start(index);
      for (const [rowIndex, row] of level.rows.entries()) {
        if (!/^[dDaA*m.]{3}$/.test(row)) return false;
        const column = [...'da*DA.'].map(symbol => row.indexOf(symbol)).find(found => found >= 0);
        if (column === undefined) return false;
        game.steer(column - 1 - game.player.lane);
        const rowZ = TRACK.firstRow + rowIndex * TRACK.rowGap;
        while (game.player.z < rowZ && game.phase === 'playing') game.step(1 / 60);
      }
      while (game.phase === 'playing') game.step(1 / 60);
      return game.result === 'win';
    }));
  check('Finale and restart', 'An under-target finale loses and a new run clears progress.', game => {
    game.start();
    game.player.z = game.finish - 0.02;
    game.step(0.03);
    for (let n = 0; n < 150; n++) game.step(1 / 60);
    if (game.result !== 'loss' || game.stains) return false;
    game.start(1);
    return game.tick === 0 && game.phase === 'playing' && game.result === null && game.index === 1;
  });
  return checks;
}
