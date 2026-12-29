import { LEVELS, REWARD, SEATS, TIMING, passengers } from './config.js';

export class HarborGame {
  constructor(level = 0) {
    this.reset(level);
  }

  reset(level = this.level) {
    this.level = Math.max(0, Math.min(LEVELS.length - 1, Math.trunc(Number(level) || 0)));
    this.stage = LEVELS[this.level];
    this.queue = passengers(this.stage);
    this.lanes = this.stage.lanes.map((lane, column) => [...lane].map((color, row) => ({
      id: column * 10 + row, color, column, row, count: 0, slot: -1, status: 'yard', time: 0,
    })));
    this.boats = this.lanes.flat();
    this.berths = Array(this.stage.berths).fill(null);
    this.phase = 'title';
    this.tick = 0;
    this.score = 0;
    this.moves = 0;
    this.boarded = 0;
    this.sailed = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.boardDelay = 0;
    this.events = [];
  }

  start(level = this.level) {
    this.reset(level);
    this.phase = 'playing';
  }

  front(column) {
    return this.lanes[column]?.find(boat => boat.status === 'yard');
  }

  launch(id) {
    if (this.phase !== 'playing') return false;
    const boat = this.boats.find(candidate => candidate.id === id && candidate.status === 'yard');
    if (!boat) return false;
    const slot = this.berths.indexOf(null);
    if (boat !== this.front(boat.column) || slot < 0) {
      this.events.push({ type: 'reject', boat, reason: slot < 0 ? 'All berths are in use' : 'A boat is blocking this lane' });
      return false;
    }
    if (boat.color !== this.queue[0]) this.streak = 0;
    Object.assign(boat, { slot, status: 'incoming', time: 0, order: this.moves });
    this.berths[slot] = boat;
    this.moves++;
    this.events.push({ type: 'launch', boat });
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    for (const boat of this.berths) {
      if (!boat || (boat.status !== 'incoming' && boat.status !== 'sailing')) continue;
      boat.time += dt;
      if (boat.status === 'incoming' && boat.time >= TIMING.dock) {
        boat.status = 'docked';
        this.events.push({ type: 'dock', boat });
      } else if (boat.status === 'sailing' && boat.time >= TIMING.sail) {
        boat.status = 'gone';
        this.berths[boat.slot] = null;
        this.sailed++;
      }
    }
    const matching = this.berths
      .filter(boat => boat && boat.status === 'docked' && boat.color === this.queue[0])
      .sort((left, right) => right.count - left.count || left.order - right.order)[0];
    this.boardDelay = Math.max(0, this.boardDelay - dt);
    if (matching && !this.boardDelay) {
      this.queue.shift();
      matching.count++;
      this.boarded++;
      this.score += REWARD.passenger;
      this.boardDelay = TIMING.board;
      this.events.push({ type: 'board', boat: matching, seat: matching.count - 1 });
      if (matching.count === SEATS) {
        matching.status = 'sailing';
        matching.time = 0;
        this.streak++;
        this.bestStreak = Math.max(this.bestStreak, this.streak);
        const points = REWARD.boat + this.streak * REWARD.chain;
        this.score += points;
        this.events.push({ type: 'sail', boat: matching, points, combo: this.streak });
      }
    }

    if (this.sailed === this.boats.length) this.finish('victory');
    else if (this.queue.length && this.berths.every(boat => boat?.status === 'docked') && !matching) this.finish('gameover');
  }

  finish(phase) {
    this.phase = phase;
    this.events.push({ type: phase });
  }

  drainEvents() {
    return this.events.splice(0);
  }
}

function solve(game, seen = new Set()) {
  if (game.phase === 'victory') return [];
  if (game.phase === 'gameover') return null;
  const state = JSON.stringify([
    game.queue.length,
    game.lanes.map((_, lane) => game.front(lane)?.id),
    game.berths.map(boat => boat && [boat.id, boat.count]),
  ]);
  if (seen.has(state)) return null;
  seen.add(state);
  for (let lane = 0; lane < game.lanes.length; lane++) {
    const id = game.front(lane)?.id;
    if (id === undefined) continue;
    const next = Object.assign(Object.create(HarborGame.prototype), structuredClone(game));
    if (!next.launch(id)) continue;
    for (let i = 0; i < 220; i++) next.step(1 / 60);
    next.drainEvents();
    const path = solve(next, seen);
    if (path) return [id, ...path];
  }
  return null;
}

export function selfTests() {
  const game = new HarborGame();
  const results = {};
  const test = (name, detail, run) => {
    try {
      results[name] = { pass: Boolean(run()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  };
  const advance = (target = game) => {
    for (let i = 0; i < 220; i++) target.step(1 / 60);
  };

  test('Passenger manifests', 'Each boat has exactly two matching passengers in the authored queue.', () =>
    LEVELS.every((level, index) => {
      const stage = new HarborGame(index);
      return stage.boats.length * SEATS === stage.queue.length && stage.boats.every(({ color }) =>
        stage.boats.filter(boat => boat.color === color).length * SEATS === stage.queue.filter(pal => pal === color).length);
    }));
  test('Blocked lane', 'The lead boat must move before the boat behind it.', () => {
    game.start();
    return !game.launch(1) && game.moves === 0 && game.launch(0) && game.front(0).id === 1;
  });
  test('Passenger boarding', 'Only the queue head boards, and both seats fill before sailing.', () => {
    advance();
    return game.boarded === SEATS && game.sailed === 1 && game.score > 0 && game.queue[0] === 'M';
  });
  test('Saturated pier', 'Two wrong boats fill the pier and end stage one.', () => {
    game.start();
    game.launch(10);
    game.launch(20);
    advance();
    return game.phase === 'gameover' && game.boarded === 0;
  });
  test('Pause freezes clock', 'The simulation advances its tick only while playing.', () => {
    game.start();
    game.step(1 / 60);
    game.phase = 'paused';
    advance();
    return game.tick === 1 && !game.launch(0);
  });
  test('Campaign solutions', 'Every stage can be cleared using one boat dispatch at a time.', () =>
    LEVELS.every((_, index) => {
      game.start(index);
      return solve(game)?.length === game.boats.length;
    }));
  return results;
}
