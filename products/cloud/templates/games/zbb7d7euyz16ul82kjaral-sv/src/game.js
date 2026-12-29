import { FIELD, PALETTES, STAGES } from './config.js';

export class StackingGame {
  stageIndex = 0;
  phase = 'title';
  tick = 0;
  constructor() { this.resetRun(); }

  get stage() { return STAGES[this.stageIndex]; }
  get count() { return Math.max(0, this.blocks.length - 1); }
  get top() { return this.blocks.at(-1); }

  hue(index) {
    const colors = PALETTES[this.stage.palette];
    return colors[index % colors.length];
  }

  select(index) {
    if (Number.isInteger(index) && index >= 0 && index < STAGES.length && this.phase === 'title') {
      this.stageIndex = index;
    }
  }

  resetRun() {
    this.elapsed = 0;
    this.score = 0;
    this.combo = 0;
    this.perfects = 0;
    this.streak = 0;
    this.settle = 0;
    this.blocks = [];
    this.moving = null;
  }

  start() {
    this.resetRun();
    this.blocks.push({ x: -this.stage.width / 2, width: this.stage.width, hue: this.hue(0) });
    this.phase = 'playing';
    this.spawn();
  }

  spawn() {
    const direction = this.count % 2 === 0 ? 1 : -1;
    this.moving = {
      x: -direction * FIELD.rail - this.top.width / 2,
      width: this.top.width,
      hue: this.hue(this.blocks.length),
      direction,
      age: 0,
    };
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    this.elapsed += dt;
    if (!this.moving) {
      this.settle -= dt;
      if (this.settle <= 0) this.spawn();
      return;
    }

    const piece = this.moving;
    const limit = FIELD.rail;
    piece.age += dt;
    const modulation = 1 + (this.stage.pulse ?? 0) * Math.sin(piece.age * 7 + this.count);
    const speed = (this.stage.speed + this.stage.ramp * this.count) * modulation;
    let center = piece.x + piece.width / 2 + piece.direction * speed * dt;
    if (center > limit || center < -limit) {
      const edge = Math.sign(center) * limit;
      center = 2 * edge - center;
      piece.direction *= -1;
    }
    piece.x = center - piece.width / 2;
  }

  drop() {
    if (this.phase !== 'playing' || !this.moving) return null;

    const piece = this.moving;
    const top = this.top;
    const row = this.blocks.length;
    const left = Math.max(piece.x, top.x);
    const right = Math.min(piece.x + piece.width, top.x + top.width);
    this.moving = null;

    if (right <= left) {
      this.phase = 'gameover';
      this.combo = 0;
      return { kind: 'miss', row, piece };
    }

    const tolerance = Math.min(this.stage.perfect, top.width * .24);
    const perfect = Math.abs(piece.x - top.x) <= tolerance;
    const block = perfect
      ? { x: top.x, width: top.width, hue: piece.hue }
      : { x: left, width: right - left, hue: piece.hue };
    const scrap = perfect ? null : piece.x < top.x
      ? { x: piece.x, width: left - piece.x, hue: piece.hue }
      : { x: right, width: piece.x + piece.width - right, hue: piece.hue };
    this.blocks.push(block);
    this.combo = perfect ? this.combo + 1 : 0;
    this.streak = Math.max(this.streak, this.combo);
    if (perfect) this.perfects += 1;
    const points = 100 + (perfect ? 50 * this.combo : 0);
    this.score += points;
    this.settle = FIELD.settle;
    if (this.count === this.stage.layers) this.phase = 'victory';
    return { kind: perfect ? 'perfect' : 'trim', row, piece, block, scrap, points, combo: this.combo };
  }

  action(name) {
    switch (name) {
      case 'start':
        if (this.phase === 'title') this.start();
        break;
      case 'restart':
        this.start();
        break;
      case 'pause':
        if (this.phase === 'playing') this.phase = 'paused';
        break;
      case 'resume':
        if (this.phase === 'paused') this.phase = 'playing';
        break;
      case 'next_level':
        if (this.phase === 'victory' && this.stageIndex < STAGES.length - 1) {
          this.stageIndex += 1;
          this.start();
        }
        break;
      case 'title':
        this.resetRun();
        this.phase = 'title';
        break;
      case 'tap':
        if (this.phase === 'title') {
          this.start();
          break;
        }
        return this.drop();
      case 'drop':
      case 'primary':
        return this.drop();
    }
    return null;
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try {
      return { pass: Boolean(test(new StackingGame())), detail };
    } catch (error) {
      return { pass: false, detail: error.message };
    }
  };
  const advance = (game) => {
    for (let frame = 0; frame < 6; frame += 1) game.update(.03);
  };
  const align = (game) => {
    game.moving.x = game.top.x;
    return game.drop();
  };

  return {
    stageSelection: check('Stage targets increase and the finale can be selected.', (game) => {
      game.select(STAGES.length - 1);
      game.start();
      return STAGES.length >= 8 && STAGES.length <= 12 && game.stage === STAGES.at(-1)
        && STAGES.every((stage, i) => !i || stage.layers > STAGES[i - 1].layers);
    }),
    liveClock: check('Only active updates advance the clock and moving block.', (game) => {
      game.update(.03);
      if (game.tick !== 0) return false;
      game.action('tap');
      const start = game.moving.x;
      game.update(.03);
      game.action('pause');
      game.update(.03);
      if (game.tick !== 1 || game.moving.x <= start) return false;
      game.action('resume');
      game.update(.03);
      return game.tick === 2;
    }),
    rebound: check('The moving block reflects at the rail without jumping.', (game) => {
      game.start();
      game.moving.x = FIELD.rail - game.moving.width / 2 - 1;
      game.update(.03);
      return game.moving.direction === -1 && game.moving.x + game.moving.width / 2 < FIELD.rail;
    }),
    trim: check('A late drop keeps only the overlap and releases the overhang.', (game) => {
      game.start();
      const original = game.top.width;
      game.moving.x = game.top.x - 32;
      const result = game.drop();
      return result.kind === 'trim' && result.scrap.width === 32
        && game.top.width === original - 32 && game.score === 100;
    }),
    combo: check('Consecutive perfect drops preserve width and earn escalating bonuses.', (game) => {
      game.start();
      game.moving.x = game.top.x + 2;
      const first = game.drop();
      advance(game);
      const second = align(game);
      return first.kind === 'perfect' && second.combo === 2 && game.perfects === 2
        && game.score === 350 && game.top.width === game.stage.width;
    }),
    missAndRetry: check('Zero overlap ends the run, and retry resets the run statistics.', (game) => {
      game.start();
      align(game);
      advance(game);
      game.moving.x = game.top.x + game.top.width;
      if (game.drop().kind !== 'miss' || game.phase !== 'gameover') return false;
      game.action('restart');
      return game.phase === 'playing' && game.score === 0 && game.count === 0 && game.moving !== null;
    }),
    victory: check('Completing the target wins the stage and allows the next stage.', (game) => {
      game.start();
      for (let layer = 0; layer < game.stage.layers; layer += 1) {
        align(game);
        advance(game);
      }
      if (game.phase !== 'victory' || game.count !== game.stage.layers) return false;
      game.action('next_level');
      return game.phase === 'playing' && game.stageIndex === 1 && game.count === 0;
    }),
  };
}
