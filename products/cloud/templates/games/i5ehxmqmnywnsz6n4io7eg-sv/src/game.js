import { LEVELS, MATERIALS, WORLD } from './config.js';

const { tile, left, columns } = WORLD;
const limit = (value, min, max) => Math.max(min, Math.min(max, value));

export class Mine {
  constructor() {
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    this.index = index;
    this.level = LEVELS[index];
    this.grid = this.level.rows.map(row => Array.from(row, kind =>
      kind === '.' ? null : { kind, hits: MATERIALS[kind].hits },
    ));
    this.player = { col: 3, x: left + tile * 3.5, y: 0, speed: 0, facing: 1 };
    this.phase = phase;
    this.score = this.gems = this.depth = this.tick = 0;
    this.combo = this.comboTime = this.cooldown = this.swing = 0;
    this.events = [];
    this.target = null;
  }

  get floor() { return this.grid.length * tile; }
  get quotaMet() { return this.gems >= this.level.quota; }

  cell(row, col) {
    return this.grid[row]?.[col] ?? null;
  }

  aim(x, y) {
    const col = limit(Math.floor((x - left) / tile), 0, columns - 1);
    const row = Math.floor(y / tile);
    this.target = { col, row };
  }

  reach(target) {
    if (!target) return null;
    const { player } = this;
    const row = Math.round(player.y / tile);
    const col = limit(target.col, player.col - 1, player.col + 1);
    const canStep = col !== player.col && (target.row < row || this.cell(row - 1, col));
    return { col, row: canStep ? row - 1 : row };
  }

  dig(row, col) {
    const { player } = this;
    if (this.phase !== 'playing' || this.cooldown > 0 || player.speed > 0 ||
        col < 0 || col >= columns || row < -1 || row >= this.grid.length) return false;
    const footRow = Math.round(player.y / tile);
    if (row < footRow - 1 || row > footRow || Math.abs(col - player.col) > 1 ||
        (col === player.col && row < footRow)) return false;
    const block = this.cell(row, col);
    if (row === footRow && col !== player.col && this.cell(row - 1, col)) return false;

    if (col !== player.col) player.facing = Math.sign(col - player.col);
    this.cooldown = WORLD.digInterval;
    this.swing = .2;
    if (!block) {
      if (col !== player.col) player.col = col;
      return true;
    }

    const material = MATERIALS[block.kind];
    block.hits -= 1;
    const broken = block.hits === 0;
    const gem = broken && Boolean(material.gem);
    let points = 0;
    if (broken) {
      this.grid[row][col] = null;
      this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
      this.comboTime = WORLD.comboWindow;
      this.gems += material.gem ?? 0;
      points = material.points + (Math.min(this.combo, 5) - 1) * 5;
      this.score += points;
      player.col = col;
    }
    this.events.push({ type: 'hit', row, col, kind: block.kind, broken, gem, points, combo: this.combo });
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.swing = Math.max(0, this.swing - dt);
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (this.target && this.cooldown === 0) {
      const { row, col } = this.reach(this.target);
      this.dig(row, col);
    }

    const { player } = this;
    player.x += (left + (player.col + .5) * tile - player.x) * Math.min(1, dt * 20);
    const nextRow = Math.ceil(player.y / tile);
    if (player.y !== nextRow * tile || !this.cell(nextRow, player.col)) {
      player.speed = Math.min(WORLD.maxFall, player.speed + WORLD.gravity * dt);
      const nextY = Math.min(this.floor, player.y + player.speed * dt);
      for (let row = nextRow; row * tile <= nextY; row += 1) {
        if (this.cell(row, player.col)) {
          if (player.speed > 290) this.events.push({ type: 'land', x: player.x, y: row * tile });
          player.y = row * tile;
          player.speed = 0;
          break;
        }
      }
      if (player.speed > 0) player.y = nextY;
    }
    this.depth = Math.max(this.depth, Math.floor(player.y * WORLD.metersPerRow / tile));
    if (player.y >= this.floor) {
      this.phase = this.quotaMet ? 'victory' : 'gameover';
      this.target = null;
      if (this.quotaMet) this.score += this.level.quota * 100;
      this.events.push({ type: this.phase });
    }
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  check('levelLayouts', 'Ten valid layouts with enough gems and no enclosed pockets above bedrock.', () =>
    LEVELS.length === 10 && LEVELS.every(level => {
      const { rows, quota } = level;
      if (!rows.every(row => row.length === columns && /^[shgj#.]+$/.test(row))) return false;
      if ((rows.join('').match(/[gj]/g) ?? []).length < quota) return false;
      return rows.slice(0, -1).every((row, index) => {
        for (const pocket of row.matchAll(/[^#]+/g)) {
          const floor = rows[index + 1].slice(pocket.index, pocket.index + pocket[0].length);
          if (/^#+$/.test(floor)) return false;
        }
        return true;
      });
    }));
  check('digAndCollect', 'Breaking a gem opens its cell and adds gems and score.', () => {
    const mine = new Mine();
    mine.load(0);
    return mine.dig(0, 3) && !mine.cell(0, 3) && mine.gems === 1 && mine.score === 90;
  });
  check('hardRock', 'Hard rock needs two spaced strikes and bedrock stays solid.', () => {
    const mine = new Mine();
    mine.load(0);
    mine.grid[0][3] = { kind: 'h', hits: 2 };
    mine.grid[0][4] = { kind: '#', hits: Infinity };
    mine.dig(0, 3);
    const first = mine.cell(0, 3).hits === 1 && !mine.dig(0, 3);
    mine.step(.15);
    mine.dig(0, 4);
    mine.step(.15);
    return first && mine.cell(0, 4).hits === Infinity && mine.dig(0, 3) && !mine.cell(0, 3);
  });
  check('gravityAndDepth', 'The miner falls through an opening, lands on soil, and gains depth.', () => {
    const mine = new Mine();
    mine.load(0);
    mine.dig(0, 3);
    for (let frame = 0; frame < 60; frame += 1) mine.step(1 / 60);
    return mine.player.y === tile && mine.player.speed === 0 && mine.depth === 5;
  });
  check('phaseAndTick', 'Only playing simulation steps advance the tick.', () => {
    const mine = new Mine();
    mine.step(.016);
    if (mine.tick !== 0) return false;
    mine.load(2);
    mine.step(.016);
    mine.phase = 'paused';
    mine.step(.016);
    return mine.tick === 1;
  });
  check('liftOutcomes', 'The bottom grants a victory with enough gems and a loss otherwise.', () =>
    [true, false].every(enough => {
      const mine = new Mine();
      mine.load(0);
      mine.gems = enough ? mine.level.quota : 0;
      mine.player.y = mine.floor - 1;
      mine.player.speed = 200;
      mine.step(.016);
      return mine.phase === (enough ? 'victory' : 'gameover');
    }));
  return checks;
}
