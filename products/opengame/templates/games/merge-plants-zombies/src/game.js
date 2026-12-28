import { FIELD, RULES, PLANTS, ENEMIES, LEVELS, cellIndex, laneX, rowY } from './config.js';

const makePlant = (type, rank = 1) => ({ type, rank, cooldown: .2, income: 3, recoil: 0 });
export const cellPoint = index => ({ x: laneX(index % FIELD.lanes), y: rowY(Math.floor(index / FIELD.lanes)) });
export const hitCell = (x, y) => {
  const lane = Math.floor((x - FIELD.left) / FIELD.cellWidth);
  const row = Math.floor((y - FIELD.top) / FIELD.cellHeight);
  return lane >= 0 && lane < FIELD.lanes && row >= 0 && row < FIELD.rows ? cellIndex(lane, row) : -1;
};

const schedules = LEVELS.map(level => level.waves.map(wave => wave.split(' ')));

export function createGame(onEvent = () => {}) {
  const state = {};
  const validCell = index => Number.isInteger(index) && index >= 0 && index < state.cells.length;
  function reset(level = state.level ?? 0, phase = 'ready') {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    Object.assign(state, {
      phase, level, wave: 0, cursor: 0, clock: RULES.openingDelay, time: 0, tick: 0,
      score: 0, lives: RULES.lives, sun: RULES.openingSun, income: RULES.sunInterval,
      merges: 0, kills: 0, combo: 0, comboTime: 0, breaches: 0,
      cells: Array(FIELD.lanes * FIELD.rows).fill(null), enemies: [], shots: [],
    });
    state.cells[5] = makePlant('pea');
    state.cells[6] = makePlant('pea');
    state.cells[9] = makePlant('sun');
    state.cells[10] = makePlant('frost');
    if (level >= 4) state.cells[7] = makePlant('pea', 2);
    if (level >= 7) state.cells[4] = makePlant('frost');
    if (phase === 'playing') onEvent('start');
    return true;
  }

  function canMove(from, to) {
    if (!validCell(from) || !validCell(to) || from === to) return false;
    const a = state.cells[from], b = state.cells[to];
    return !!a && (!b || (a.type === b.type && a.rank === b.rank && a.rank < RULES.maxRank));
  }

  function move(from, to) {
    if (state.phase !== 'playing' || !canMove(from, to)) return false;
    const source = state.cells[from], target = state.cells[to];
    state.cells[from] = null;
    state.cells[to] = target ? makePlant(source.type, source.rank + 1) : source;
    if (target) {
      state.merges++;
      state.score += source.rank * 100;
      onEvent('merge', { ...cellPoint(to), type: source.type, rank: source.rank + 1 });
    } else onEvent('plant', { ...cellPoint(to), type: source.type });
    return true;
  }

  function buy(type, index = state.cells.findIndex(plant => !plant)) {
    if (!Object.hasOwn(PLANTS, type) || state.phase !== 'playing' || !validCell(index) || state.cells[index]) return false;
    if (state.sun < PLANTS[type].cost) return false;
    state.sun -= PLANTS[type].cost;
    state.cells[index] = makePlant(type);
    onEvent('plant', { ...cellPoint(index), type });
    return true;
  }

  function firePlants(dt) {
    state.cells.forEach((plant, index) => {
      if (!plant) return;
      const def = PLANTS[plant.type], lane = index % FIELD.lanes;
      const { x, y } = cellPoint(index);
      plant.cooldown -= dt;
      plant.recoil = Math.max(0, plant.recoil - dt * 4);
      if (def.income) {
        plant.income -= dt;
        if (plant.income <= 0) {
          plant.income += 4.8;
          const amount = def.income * plant.rank;
          state.sun += amount;
          onEvent('income', { x, y, amount });
        }
      }
      if (plant.cooldown > 0) return;
      const target = state.enemies.reduce((nearest, enemy) =>
        enemy.lane === lane && enemy.y < y + 12 && (!nearest || enemy.y > nearest.y) ? enemy : nearest, null);
      if (!target) return;
      plant.cooldown = def.interval / (1 + (plant.rank - 1) * .10);
      plant.recoil = 1;
      state.shots.push({ x, y: y - 21, lane, target, direction: target.y >= y - 21 ? 1 : -1,
        type: plant.type, rank: plant.rank, damage: def.damage * RULES.rankPower[plant.rank - 1] });
      onEvent('fire', { type: plant.type });
    });
  }

  function advanceShots(dt) {
    state.shots = state.shots.filter(shot => {
      const enemy = shot.target;
      if (enemy.hp <= 0 || enemy.escaped) return false;
      const delta = enemy.y - 18 - shot.y;
      const step = (shot.type === 'frost' ? 410 : 500) * dt;
      if (Math.abs(delta) > step) {
        shot.direction = Math.sign(delta);
        shot.y += step * shot.direction;
        return true;
      }
      enemy.hp -= shot.damage;
      enemy.flash = .12;
      if (shot.type === 'frost') enemy.chill = 1.45 + .25 * shot.rank;
      const pos = { x: laneX(enemy.lane), y: enemy.y - 18, type: shot.type };
      if (enemy.hp > 0) onEvent('hit', pos);
      else {
        state.combo = state.comboTime > 0 ? state.combo + 1 : 1;
        state.comboTime = 3;
        const points = enemy.def.points + Math.min(8, state.combo - 1) * 15;
        state.kills++;
        state.score += points;
        state.sun += enemy.kind === 'd' ? 24 : 7;
        onEvent('kill', { ...pos, points, combo: state.combo });
      }
      return false;
    });
  }

  function update(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick++;
    state.time += dt;
    state.clock -= dt;
    state.income -= dt;
    state.comboTime -= dt;
    if (state.comboTime <= 0) state.combo = 0;
    if (state.income <= 0) {
      state.sun += RULES.sunIncome;
      state.income += RULES.sunInterval;
    }
    const level = LEVELS[state.level];
    const wave = schedules[state.level][state.wave];
    if (state.cursor < wave.length && state.clock <= 0) {
      if (state.cursor === 0) onEvent('wave', { wave: state.wave + 1 });
      const [kind, lane] = wave[state.cursor++];
      const def = ENEMIES[kind], hp = def.hp * level.pressure ** 1.75;
      const speed = def.speed * (1 + (level.pressure - 1) * .85);
      state.enemies.push({ kind, def, lane: Number(lane) - 1, y: FIELD.entry, speed, hp, maxHp: hp, flash: 0, chill: 0 });
      state.clock += level.spacing;
    }
    firePlants(dt);
    advanceShots(dt);
    state.enemies = state.enemies.filter(enemy => {
      if (enemy.hp <= 0) return false;
      enemy.y += enemy.speed * (enemy.chill > 0 ? PLANTS.frost.slow : 1) * dt;
      enemy.chill -= dt;
      enemy.flash -= dt;
      if (enemy.y < FIELD.gate) return true;
      enemy.escaped = true;
      state.lives = Math.max(0, state.lives - (enemy.kind === 'd' ? 2 : 1));
      state.breaches++;
      onEvent('breach', { x: laneX(enemy.lane), y: FIELD.gate });
      return false;
    });
    if (state.lives <= 0) {
      state.phase = 'loss';
      onEvent('loss');
    } else if (state.cursor === wave.length && state.enemies.length === 0) {
      if (state.wave === level.waves.length - 1) {
        state.score += state.lives * 200;
        state.phase = 'win';
        onEvent('win');
      } else {
        state.wave++;
        state.cursor = 0;
        state.clock = RULES.intermission;
        state.sun += RULES.waveBonus;
        onEvent('clear', { wave: state.wave });
      }
    }
  }

  function action(input) {
    const data = typeof input === 'string' ? { type: input } : input;
    switch (data?.type ?? data?.action) {
      case 'start': return state.phase === 'ready' && reset(data.level ?? state.level, 'playing');
      case 'restart': return reset(state.level, 'playing');
      case 'select_level': return state.phase === 'ready' && reset(data.level);
      case 'next_level': return state.phase === 'win' && reset((state.level + 1) % LEVELS.length, 'playing');
      case 'menu': return reset(state.level);
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'move':
      case 'merge': return move(data.from, data.to);
      case 'buy':
      case 'plant': return buy(data.plant, data.cell);
      default: return false;
    }
  }
  reset();
  return { state, action, update, canMove };
}

export function runSelfTests() {
  const checks = {
    'Start and pause lifecycle': () => {
      const g = createGame();
      return g.state.phase === 'ready' && g.action('start') && g.action('pause') && g.state.phase === 'paused' && g.action('resume');
    },
    'Tick freezes outside play': () => {
      const g = createGame();
      g.update(.02);
      g.action('start');
      g.update(.02);
      g.action('pause');
      g.update(.02);
      return g.state.tick === 1;
    },
    'Merge and invalid targets': () => {
      const g = createGame();
      g.action('start');
      return !g.action({ type: 'move', from: 5, to: 9 }) && g.action({ type: 'merge', from: 5, to: 6 })
        && g.state.cells[5] === null && g.state.cells[6].rank === 2 && g.state.merges === 1;
    },
    'Purchase charges once': () => {
      const g = createGame();
      g.action('start');
      return g.action({ type: 'buy', plant: 'frost', cell: 0 }) && !g.action({ type: 'buy', plant: 'frost', cell: 1 })
        && !g.action({ type: 'buy', plant: 'pea', cell: 0 }) && g.state.sun === RULES.openingSun - PLANTS.frost.cost;
    },
    'Projectiles defeat a wave enemy': () => {
      const g = createGame();
      g.action('start');
      g.action({ type: 'merge', from: 6, to: 5 });
      for (let n = 0; n < 400 && !g.state.kills; n++) g.update(.025);
      return g.state.kills > 0 && g.state.score > 100;
    },
    'Gate damage and clean restart': () => {
      const g = createGame();
      g.action({ type: 'start', level: 9 });
      g.state.cells.fill(null);
      for (let n = 0; n < 7200 && g.state.phase === 'playing'; n++) g.update(.025);
      return g.state.phase === 'loss' && g.state.breaches > 0 && g.action('restart') && g.state.lives === RULES.lives && g.state.tick === 0;
    },
    'Victory advances the stage': () => {
      const g = createGame();
      g.action('start');
      g.action({ type: 'buy', plant: 'pea', cell: 4 });
      g.action({ type: 'buy', plant: 'pea', cell: 7 });
      for (let n = 0; n < 7200 && g.state.phase === 'playing'; n++) g.update(.025);
      return g.state.phase === 'win' && g.action('next_level') && g.state.level === 1 && g.state.phase === 'playing';
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Passed in isolated simulation.' : 'Unexpected simulation state.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
