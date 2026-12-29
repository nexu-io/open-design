import { GRID, RULES, STAGES, TROOPS, cellCenter } from './config.js';

export function createGame(onEvent = () => {}) {
  const state = {
    phase: 'title', round: 'formation', stage: 0, units: [], tick: 0,
    score: 0, entryScore: 0, merges: 0, defeats: 0, battleTime: 0,
  };

  function load(stage, phase, score = 0) {
    if (!Number.isInteger(stage) || !STAGES[stage]) return false;
    Object.assign(state, {
      phase, stage, round: 'formation', tick: 0, score, entryScore: score,
      merges: 0, defeats: 0, battleTime: 0,
      units: ['enemy', 'ally'].flatMap(side => STAGES[stage][side].map((slot, index) => {
        const row = slot.row + (side === 'ally' ? GRID.divide : 0);
        const hp = TROOPS[slot.kind].hp * RULES.rankPower ** (slot.rank - 1);
        return {
          ...slot, id: side + index, side, row, ...cellCenter(slot.col, row),
          hp, maxHp: hp, cooldown: 0.22 + index * 0.04, hit: 0, strike: 0,
          angle: side === 'ally' ? -Math.PI / 2 : Math.PI / 2,
        };
      })),
    });
    onEvent({ type: 'reset' });
    return true;
  }

  function canMerge(source, target) {
    return Boolean(target && target !== source && target.kind === source.kind && target.rank === source.rank && source.rank < RULES.maxRank);
  }

  function deploy(fromCol, fromRow, toCol, toRow) {
    if (state.phase !== 'playing' || state.round !== 'formation') return false;
    if (![fromCol, fromRow, toCol, toRow].every(Number.isInteger)) return false;
    if (toCol < 0 || toCol >= GRID.cols || toRow < GRID.divide || toRow >= GRID.rows) return false;
    const source = state.units.find(u => u.side === 'ally' && u.col === fromCol && u.row === fromRow);
    if (!source || (fromCol === toCol && fromRow === toRow)) return false;
    const target = state.units.find(u => u.col === toCol && u.row === toRow);
    if (canMerge(source, target)) {
      target.rank++;
      target.maxHp *= RULES.rankPower;
      target.hp = target.maxHp;
      state.units = state.units.filter(u => u !== source);
      state.merges++;
      const points = RULES.mergeScore * (target.rank - 1);
      state.score += points;
      onEvent({ type: 'merge', x: target.x, y: target.y, points, rank: target.rank });
    } else {
      if (target) Object.assign(target, { col: fromCol, row: fromRow, ...cellCenter(fromCol, fromRow) });
      Object.assign(source, { col: toCol, row: toRow, ...cellCenter(toCol, toRow) });
      onEvent({ type: 'move', x: source.x, y: source.y });
    }
    return true;
  }

  function finish(won) {
    state.phase = won ? 'victory' : 'gameover';
    if (won) state.score += RULES.winScore + 100 * state.stage;
    onEvent({ type: won ? 'win' : 'loss' });
  }

  function update(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    state.tick++;
    if (state.round !== 'battle') return;
    state.battleTime += dt;
    for (const unit of state.units) {
      if (unit.hp <= 0) continue;
      unit.cooldown -= dt;
      unit.hit = Math.max(0, unit.hit - dt);
      unit.strike = Math.max(0, unit.strike - dt);
      let target;
      let distance = Infinity;
      for (const peer of state.units) {
        if (peer.side === unit.side || peer.hp <= 0) continue;
        const gap = Math.hypot(peer.x - unit.x, peer.y - unit.y);
        if (gap < distance) {
          target = peer;
          distance = gap;
        }
      }
      if (!target) continue;
      const troop = TROOPS[unit.kind];
      unit.angle = Math.atan2(target.y - unit.y, target.x - unit.x);
      if (distance - troop.range > 0.1) {
        const walk = Math.min(distance - troop.range, troop.speed * dt);
        unit.x += Math.cos(unit.angle) * walk;
        unit.y += Math.sin(unit.angle) * walk;
      } else if (unit.cooldown <= 0) {
        unit.cooldown = troop.interval / (1 + RULES.rankSpeed * (unit.rank - 1));
        unit.strike = 0.22;
        const bonus = troop.counters === target.kind ? RULES.counterBonus : 1;
        const damage = Math.round(troop.attack * RULES.rankPower ** (unit.rank - 1) * bonus);
        target.hp = Math.max(0, target.hp - damage);
        target.hit = 0.18;
        const points = unit.side === 'ally' && !target.hp ? RULES.defeatScore * target.rank : 0;
        if (points) {
          state.defeats++;
          state.score += points;
        }
        onEvent({
          type: 'hit', x: target.x, y: target.y, fromX: unit.x, fromY: unit.y, damage,
          side: unit.side, points, ranged: unit.kind === 'archer', fallen: target.hp === 0,
        });
      }
    }
    separateAllies(dt);
    const allies = living('ally');
    const enemies = living('enemy');
    if (!enemies.length || !allies.length) finish(enemies.length === 0 && allies.length > 0);
    else if (state.battleTime >= RULES.battleLimit) {
      const stamina = side => side.reduce((total, u) => total + u.hp, 0);
      finish(stamina(allies) > stamina(enemies));
    }
  }

  function living(side) {
    return state.units.filter(u => u.side === side && u.hp > 0);
  }

  function separateAllies(dt) {
    for (let i = 0; i < state.units.length; i++) {
      const a = state.units[i];
      if (!a.hp) continue;
      for (let j = i + 1; j < state.units.length; j++) {
        const b = state.units[j];
        if (a.side !== b.side || !b.hp) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const gap = Math.hypot(dx, dy);
        if (gap >= 33) continue;
        const push = Math.min((33 - gap) * 0.5, 54 * dt);
        const x = gap ? dx / gap * push : push;
        const y = gap ? dy / gap * push : 0;
        a.x -= x; a.y -= y;
        b.x += x; b.y += y;
      }
      a.x = Math.max(GRID.x + 13, Math.min(GRID.x + GRID.cols * GRID.cellX - 13, a.x));
      a.y = Math.max(GRID.y + 12, Math.min(GRID.y + GRID.rows * GRID.cellY - 12, a.y));
    }
  }

  function sendAction(action) {
    const command = typeof action === 'string' ? { type: action } : action;
    switch (command?.type) {
      case 'start':
        return state.phase === 'title' && load(command.stage ?? state.stage, 'playing');
      case 'restart':
        return load(state.stage, 'playing', state.entryScore);
      case 'select_stage':
        return state.phase === 'title' && load(command.stage, 'title');
      case 'title':
        return load(state.stage, 'title');
      case 'next_level':
        return state.phase === 'victory' && load(state.stage + 1, 'playing', state.score);
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'deploy':
        return deploy(command.fromCol, command.fromRow, command.toCol, command.toRow);
      case 'battle':
        if (state.phase !== 'playing' || state.round !== 'formation') return false;
        state.round = 'battle';
        onEvent({ type: 'battle' });
        return true;
      default:
        return false;
    }
  }

  const phaseNames = { title: 'ready', victory: 'win', gameover: 'loss' };
  function getState() {
    const lead = living('ally')[0];
    const phase = phaseNames[state.phase] ?? state.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: lead?.x ?? 0, z: lead?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function getStats() {
    return {
      score: state.score, level: state.stage + 1, tick: state.tick, merges: state.merges,
      defeats: state.defeats, allies: living('ally').length, enemies: living('enemy').length,
      battleTime: Math.floor(state.battleTime),
    };
  }

  load(0, 'title');
  return { state, sendAction, update, canMerge, getState, getStats };
}

export function runSelfTests() {
  const game = createGame();
  const { sendAction: act, getStats, getState, update } = game;
  const report = {};
  const check = (name, pass, detail) => { report[name] = { pass: Boolean(pass), detail }; };
  const place = (fromCol, fromRow, toCol, toRow) => act({ type: 'deploy', fromCol, fromRow, toCol, toRow });
  const fight = () => {
    act('battle');
    for (let i = 0; i < Math.ceil(RULES.battleLimit * 60) + 1 && getState().phase === 'playing'; i++) update(1 / 60);
  };

  const ready = getState();
  check('boot', ready.phase === 'ready' && ready.players[ready.selfId].connected && STAGES.length === 10,
    'The title screen exposes a connected player and ten stages.');
  act('start');
  check('deployment', !place(1, 4, 1, 2) && place(1, 4, 0, 4) && place(0, 4, 3, 4),
    'Deployment blocks enemy cells and accepts legal moves.');
  const veteran = game.state.units.find(u => u.side === 'ally' && u.kind === 'guard');
  check('promotion', veteran?.rank === 2 && getStats().score === RULES.mergeScore && getStats().allies === 2,
    'Two matching Guards form one stronger veteran and award points.');
  update(1 / 60);
  act('pause');
  update(1 / 60);
  const frozen = getStats().tick === 1 && getStats().tick === 1;
  act('resume');
  update(1 / 60);
  check('clock', frozen && getStats().tick === 2, 'The live clock stops on pause, and reading stats leaves it unchanged.');
  fight();
  const won = getState().result === 'win';
  check('campaign', won && act('next_level') && getStats().level === 2 && getStats().score > RULES.winScore,
    'The opening battle can be won and advances with its score.');
  act('title');
  act({ type: 'start', stage: STAGES.length - 1 });
  for (const unit of game.state.units) if (unit.side === 'ally') unit.hp = 1;
  fight();
  check('retry', getState().result === 'loss' && act('restart') && getState().phase === 'playing' &&
    getStats().tick === 0 && game.state.units.every(unit => unit.hp === unit.maxHp),
  'A defeat can be retried with the original roster and a fresh clock.');
  return report;
}
