import { FLOORS, GRID, DIRECTIONS, LOCKS, LOOT, ENEMIES, COLORS,
  COMBO_SECONDS, checkpoint, enemyAt } from './config.js';

export function duelCost(player, tile, stage) {
  const enemy = enemyAt(tile, stage);
  const hit = player.attack - enemy.guard;
  return hit <= 0 ? Infinity :
    (Math.ceil(enemy.hp / hit) - 1) * Math.max(0, enemy.attack - player.guard);
}

export class Tower {
  constructor() {
    this.stage = 0;
    this.load(0, checkpoint(0), 0);
    this.phase = 'title';
  }

  load(stage, kit, score) {
    this.stage = stage;
    this.floor = FLOORS[stage];
    this.board = this.floor.rows.map(row => [...row]);
    const z = this.board.findIndex(row => row.includes('@'));
    const x = this.board[z].indexOf('@');
    this.board[z][x] = '.';
    this.player = { x, z, facing: 'up', ...kit };
    this.keys = { g: 0, b: 0, r: 0 };
    this.entry = { kit, score };
    this.score = score;
    this.moves = this.defeated = this.tick = this.combo = this.bestCombo = 0;
    this.comboTime = this.elapsed = 0;
    this.events = [];
    this.note = 'Find the stairs. Check each duel before you step.';
    this.phase = 'playing';
    return true;
  }

  start(stage = this.stage) {
    return Number.isInteger(stage) && Object.hasOwn(FLOORS, stage) &&
      this.load(stage, checkpoint(stage), 0);
  }

  select(stage) {
    if (!this.start(stage)) return false;
    this.phase = 'title';
    return true;
  }

  restart() {
    return this.load(this.stage, this.entry.kit, this.entry.score);
  }

  next() {
    if (this.phase !== 'victory' || this.stage + 1 >= FLOORS.length) return false;
    const stage = this.stage + 1;
    const kit = checkpoint(stage);
    for (const stat of Object.keys(kit)) kit[stat] = Math.max(kit[stat], this.player[stat]);
    return this.load(stage, kit, this.score);
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
  }

  event(type, x, z, color, text = '') {
    this.events.push({ type, x, z, color, text });
  }

  reward(points) {
    this.combo++;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    this.comboTime = COMBO_SECONDS;
    const earned = Math.floor(points * (5 + Math.min(this.combo - 1, 4)) / 5);
    this.score += earned;
    return this.combo > 1 ? `+${earned}  CHAIN ×${this.combo}` : `+${earned}`;
  }

  tileAt(x, z) {
    return this.board[z]?.[x] ?? '#';
  }

  hint() {
    const p = this.player;
    const [dx, dz] = DIRECTIONS[p.facing];
    const tile = this.tileAt(p.x + dx, p.z + dz);
    if (ENEMIES[tile]) {
      const cost = duelCost(p, tile, this.stage);
      const name = ENEMIES[tile].name;
      if (!Number.isFinite(cost)) return `${name} · Upgrade your blade`;
      if (cost >= p.hp) return `${name} · Fatal duel (−${cost} HP)`;
      return `${name} · ${cost ? `−${cost} HP` : 'No damage'}`;
    }
    if (LOCKS[tile.toLowerCase()] && tile === tile.toUpperCase()) {
      const color = LOCKS[tile.toLowerCase()].name;
      return this.keys[tile.toLowerCase()] ? `${color} gate · Key ready` : `${color} gate · Key needed`;
    }
    return this.note;
  }

  move(direction) {
    if (this.phase !== 'playing' || !Object.hasOwn(DIRECTIONS, direction)) return false;
    const [dx, dz] = DIRECTIONS[direction];
    const p = this.player;
    p.facing = direction;
    const x = p.x + dx;
    const z = p.z + dz;
    const tile = this.tileAt(x, z);
    if (tile === '#') return false;

    const lock = tile.toLowerCase();
    if (LOCKS[lock] && tile !== lock) {
      if (!this.keys[lock]) {
        this.event('blocked', x, z, LOCKS[lock].color, 'LOCKED');
        return false;
      }
      this.keys[lock]--;
      this.event('unlock', x, z, LOCKS[lock].color, this.reward(30));
      this.note = `${LOCKS[lock].name} gate opened`;
    } else if (LOCKS[tile]) {
      this.keys[tile]++;
      this.event('key', x, z, LOCKS[tile].color, this.reward(25));
      this.note = `${LOCKS[tile].name} key collected`;
    } else if (ENEMIES[tile]) {
      const cost = duelCost(p, tile, this.stage);
      if (!Number.isFinite(cost)) {
        this.event('blocked', x, z, COLORS.ruby, 'BLADE TOO WEAK');
        return false;
      }
      p.hp = Math.max(0, p.hp - cost);
      this.note = `${ENEMIES[tile].name} defeated · ${cost ? `−${cost} HP` : 'No damage'}`;
      if (!p.hp) {
        this.phase = 'gameover';
        this.event('loss', x, z, COLORS.ruby, `−${cost} HP`);
        return false;
      }
      this.defeated++;
      this.event('duel', x, z, ENEMIES[tile].color, this.reward(ENEMIES[tile].points));
    } else if (LOOT[tile]) {
      const loot = LOOT[tile];
      if (loot.stat) p[loot.stat] += loot.amount;
      this.event(tile === '+' ? 'heal' : 'loot', x, z, loot.color, this.reward(loot.points));
      this.note = loot.stat ? `${loot.name} · +${loot.amount} ${loot.stat === 'hp' ? 'HP' : loot.stat.toUpperCase()}` : 'Crown cache recovered';
    } else if (tile === '^') {
      this.phase = 'victory';
      this.score += 200;
      this.event('win', x, z, this.floor.tint, '+200  FLOOR CLEAR');
    } else {
      this.note = 'Find the stairs. Check each duel before you step.';
      this.event('step', x, z, this.floor.tint);
    }

    this.moves++;
    p.x = x;
    p.z = z;
    this.board[z][x] = '.';
    return true;
  }
}

export function runSelfTests() {
  const trial = new Tower();
  const tests = {};
  const check = (name, detail, assertion) => {
    try { tests[name] = { pass: Boolean(assertion()), detail }; }
    catch (error) { tests[name] = { pass: false, detail: `${detail} (${error.message})` }; }
  };
  check('mapCatalog', 'Ten original maps have one spawn, one exit and sealed edges.', () =>
    FLOORS.length === 10 && FLOORS.every(({ rows }) =>
      rows.length === GRID && rows.every((row, z) => row.length === GRID &&
        row[0] === '#' && row.at(-1) === '#' && /^[#.@^gbrGBR+/\]$mek]+$/.test(row) &&
        (z > 0 && z < GRID - 1 || row === '#'.repeat(GRID))) &&
      rows.join('').split('@').length === 2 && rows.join('').split('^').length === 2));
  check('frameClock', 'Only a playing simulation frame ticks.', () => {
    trial.update(.02);
    if (trial.tick !== 0) return false;
    trial.start();
    trial.update(.02);
    trial.phase = 'paused';
    trial.update(.02);
    return trial.tick === 1 && trial.elapsed === .02;
  });
  check('doorsAndKeys', 'The matching key opens a gate exactly once.', () => {
    trial.start();
    trial.move('up');
    trial.move('right');
    if (trial.move('up') || trial.player.z !== 6) return false;
    trial.move('left'); trial.move('left'); trial.move('left');
    if (trial.keys.g !== 1) return false;
    trial.move('right'); trial.move('right'); trial.move('right');
    return trial.move('up') && trial.keys.g === 0 && trial.tileAt(4, 5) === '.';
  });
  check('equipmentAndHealing', 'Blade, shield and potion improve the matching stats.', () => {
    trial.start();
    const p = trial.player;
    trial.board[7].splice(4, 3, '/', ']', '+');
    return trial.move('right') && trial.move('right') && trial.move('right') &&
      p.attack === 15 && p.guard === 6 && p.hp === 65 && trial.bestCombo === 3;
  });
  check('duelForecast', 'Player-first damage matches the duel and scoring occurs once.', () => {
    trial.start();
    trial.board[7][4] = 'm';
    const cost = duelCost(trial.player, 'm', 0);
    if (!trial.move('right') || trial.player.hp !== 39 - cost || trial.defeated !== 1) return false;
    trial.move('left'); trial.move('right');
    return trial.score === 50 && trial.defeated === 1;
  });
  check('retryAfterLoss', 'Fatal duels end the floor and retry restores the entry kit.', () => {
    trial.start();
    trial.player.hp = 1;
    trial.board[7][4] = 'k';
    return !trial.move('right') && trial.phase === 'gameover' && trial.restart() &&
      trial.player.hp === 39 && trial.moves === 0 && trial.phase === 'playing';
  });
  check('ascending', 'The stairs clear a floor and preserve upgrades and score on ascent.', () => {
    trial.start();
    trial.player.attack = 20;
    trial.board[7][4] = '^';
    return trial.move('right') && trial.phase === 'victory' && trial.next() &&
      trial.stage === 1 && trial.player.attack === 20 && trial.score === 200;
  });
  return tests;
}
