import { clamp, MODES, STAGES, TRACK } from './config.js';

export class RhythmGame {
  constructor() {
    this.configure(0, 'flow');
    this.phase = 'title';
  }

  configure(level, mode) {
    this.level = level;
    this.mode = mode;
    this.stage = STAGES[level];
    this.rules = MODES[mode];
    this.beatLength = 60 / (this.stage.bpm * this.rules.tempo);
    this.width = this.stage.width * this.rules.width;
    this.tiles = this.stage.lanes.map((lane, index) => ({
      x: lane * TRACK.laneSpacing, z: -index * TRACK.spacing, hit: null,
    }));
    this.x = this.targetX = this.z = 0;
    this.y = TRACK.orbRadius;
    this.elapsed = this.tick = this.beat = this.landed = 0;
    this.score = this.combo = this.bestCombo = this.perfect = this.misses = 0;
    this.lives = this.rules.lives;
    this.subdivision = -1;
    this.events = [];
  }

  start(level = this.level, mode = this.mode) {
    this.configure(level, mode);
    this.phase = 'playing';
  }

  steer(x) {
    this.targetX = clamp(x, -TRACK.steerLimit, TRACK.steerLimit);
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    const end = Math.min(this.elapsed + dt, this.tiles.length * this.beatLength);
    const halfBeat = this.beatLength / 2;
    const subdivision = Math.floor((end + 1e-9) / halfBeat);
    while (this.subdivision < subdivision && this.phase === 'playing') {
      this.subdivision += 1;
      this.advance(Math.min(end, this.subdivision * halfBeat));
      if (this.subdivision % 2) {
        this.events.push({ type: 'offbeat', index: this.beat });
      } else {
        this.beat = this.subdivision / 2;
        if (this.beat) this.land(this.beat - 1);
        if (this.phase === 'playing') this.events.push({ type: 'beat', index: this.beat });
      }
    }
    if (this.phase === 'playing') this.advance(end);
  }

  advance(time) {
    this.x += (this.targetX - this.x) * (1 - Math.exp(-TRACK.steeringResponse * (time - this.elapsed)));
    this.elapsed = time;
    const position = time / this.beatLength;
    const trailPosition = Math.max(0, position - 1);
    const arc = position % 1;
    this.z = -trailPosition * TRACK.spacing;
    this.y = TRACK.orbRadius + 4 * TRACK.bounceHeight * arc * (1 - arc);
  }

  land(index) {
    const tile = this.tiles[index];
    const offset = Math.abs(this.x - tile.x);
    let points = 0;
    if (offset > this.width / 2) {
      tile.hit = 'miss';
      this.combo = 0;
      this.misses += 1;
      this.lives -= 1;
    } else {
      const center = offset <= this.width / 2 * TRACK.centerRatio;
      tile.hit = center ? 'perfect' : 'hit';
      this.landed += 1;
      this.combo += 1;
      this.bestCombo = Math.max(this.combo, this.bestCombo);
      this.perfect += Number(center);
      points = (center ? 150 : 90) + Math.min(10, this.combo - 1) * 15;
      this.score += points;
    }
    this.events.push({ type: 'land', tile, points, combo: this.combo, index });
    if (!this.lives) this.phase = 'gameover';
    else if (index === this.tiles.length - 1) this.phase = 'victory';
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, combo: this.combo,
      bestCombo: this.bestCombo, perfect: this.perfect, misses: this.misses,
      lives: this.lives, landed: this.landed, total: this.tiles.length, beat: this.beat,
    };
  }

  takeEvents() {
    const events = this.events;
    this.events = [];
    return events;
  }
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, predicate) {
    tests[name] = { pass: Boolean(predicate), detail };
  }

  const game = new RhythmGame();
  game.start();
  check('chart integrity', 'Ten stages use complete, bounded four-beat phrases at increasing tempos.',
    STAGES.length === 10 && STAGES.every((stage, i) => stage.lanes.length % 4 === 0 &&
      stage.lanes.every((lane) => Number.isInteger(lane) && Math.abs(lane) <= 2) &&
      (!i || stage.bpm > STAGES[i - 1].bpm)));

  game.step(game.beatLength / 2);
  const halfway = game.y;
  game.step(game.beatLength / 2);
  check('beat landing', 'The orb rises mid-beat and lands on beat one for 150 points.',
    halfway > 1 && game.y === TRACK.orbRadius && game.score === 150 && game.tiles[0].hit === 'perfect');

  game.steer(game.width * 0.4);
  game.step(game.beatLength);
  check('edge landing', 'An off-center landing keeps the streak with a smaller award.',
    game.tiles[1].hit === 'hit' && game.score === 255 && game.combo === 2);

  game.phase = 'paused';
  const before = game.stats().tick;
  game.step(1);
  check('live ticks', 'Paused updates and repeated reads preserve the simulation tick.', game.stats().tick === before);

  game.start(9, 'precision');
  game.steer(99);
  game.step(game.beatLength);
  check('precision miss', 'Steering clamps to the track and a Precision miss ends the run.',
    game.targetX === TRACK.steerLimit && game.phase === 'gameover' && game.combo === 0);

  let clear = true;
  for (const mode of Object.keys(MODES)) {
    for (let level = 0; level < STAGES.length; level += 1) {
      game.start(level, mode);
      for (const tile of game.tiles) {
        game.steer(tile.x);
        for (let frame = 0; frame < 16; frame += 1) game.step(game.beatLength / 16);
      }
      clear &&= game.phase === 'victory' && game.perfect === game.tiles.length;
    }
  }
  check('course completion', 'All stages can be cleared in either mode with a full center streak.', clear);
  return tests;
}
