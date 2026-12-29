import { CROPS, ENTRY, LEVELS, REGISTER, ROWS, RULES, STOCK_LIMIT } from './config.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const lane = 1.15;
const queuePoint = index => ({ x: -0.02, z: 2.66 - index * 0.85 });

export function createGame() {
  let state;
  let tick = 0;
  let move = { x: 0, z: 0 };
  let target = null;
  const events = [];

  function load(index, phase = 'ready') {
    const level = Number.isInteger(index) ? clamp(index, 0, LEVELS.length - 1) : 0;
    const recipe = LEVELS[level];
    state = {
      level, recipe, phase, remaining: recipe.time, elapsed: 0, score: 0, sales: 0,
      coins: 0, combo: 0, lastSale: -Infinity, nextArrival: 0.25, nextCustomer: 0,
      player: { ...RULES.spawn, angle: 0.25, moving: false, bag: null, carry: 0 },
      aisles: recipe.aisles.map(([crop, cost], index) => ({ crop, cost, open: !cost, index, stock: 0 })),
      shoppers: [], work: 0,
    };
    move = { x: 0, z: 0 };
    target = null;
    events.length = 0;
  }

  function emit(type, at, extra = {}) {
    events.push({ type, x: at.x, z: at.z, ...extra });
  }

  function spawn() {
    const id = state.nextCustomer++;
    const preferred = state.recipe.orders[id % state.recipe.orders.length];
    const aisle = state.aisles[preferred]?.open ? preferred : 0;
    const shelf = ROWS[aisle].shelf;
    state.shoppers.push({
      id, aisle, ...ENTRY, angle: -Math.PI / 2, moving: false, task: 'shop',
      path: [{ x: lane, z: 4.1 }, { x: lane, z: shelf.z + 0.58 }, { x: 2.72, z: shelf.z + 0.58 }],
    });
  }

  function walk(person, to, speed, dt) {
    const dx = to.x - person.x;
    const dz = to.z - person.z;
    const length = Math.hypot(dx, dz);
    person.moving = length > 0.025;
    if (person.moving) person.angle = Math.atan2(dx, dz);
    const fraction = length ? Math.min(1, speed * dt / length) : 1;
    person.x += dx * fraction;
    person.z += dz * fraction;
    return fraction === 1;
  }

  const queue = () => state.shoppers.filter(shopper => shopper.task === 'queue').sort((a, b) => a.ticket - b.ticket);

  function updateShoppers(dt) {
    const line = queue();
    for (const shopper of state.shoppers) {
      shopper.moving = false;
      if (shopper.path.length) {
        if (walk(shopper, shopper.path[0], 3.45, dt)) shopper.path.shift();
        continue;
      }
      if (shopper.task === 'exit') {
        shopper.task = 'gone';
      } else if (shopper.task === 'queue') {
        if (walk(shopper, queuePoint(line.indexOf(shopper)), 3.45, dt)) shopper.angle = 0;
      } else {
        shopper.angle = 1.45;
        const aisle = state.aisles[shopper.aisle];
        if (aisle.stock && line.length < RULES.maxQueue) {
          aisle.stock--;
          shopper.task = 'queue';
          shopper.ticket = state.elapsed + line.length * 0.00001;
          shopper.path = [{ x: lane, z: shopper.z }];
          line.push(shopper);
        }
      }
    }
    state.shoppers = state.shoppers.filter(shopper => shopper.task !== 'gone');
  }

  function interact(kind) {
    if (state.phase !== 'playing' || state.work > 0) return false;
    const player = state.player;
    const service = REGISTER.service;
    if ((!kind || kind === 'checkout' || kind === 'collect') && distance(player, service) <= RULES.reach) {
      const first = queue()[0];
      if (!first || first.path.length || distance(first, queuePoint(0)) > 0.16) return false;
      state.combo = state.elapsed - state.lastSale <= RULES.comboWindow ? state.combo + 1 : 1;
      state.lastSale = state.elapsed;
      const earned = CROPS[state.aisles[first.aisle].crop].price + Math.min(4, state.combo - 1);
      state.sales++;
      state.coins += earned;
      state.score += earned;
      first.task = 'exit';
      first.path = [{ x: -1.6, z: 3.1 }, { x: -1.6, z: 5.28 }, ENTRY];
      state.work = RULES.checkoutInterval;
      emit('sale', service, { earned, combo: state.combo });
      for (const aisle of state.aisles) {
        if (!aisle.open && state.coins >= aisle.cost) {
          aisle.open = true;
          emit('unlock', ROWS[aisle.index].stock, { crop: aisle.crop });
        }
      }
      if (state.sales >= state.recipe.sales) {
        state.phase = 'win';
        emit('win', service);
      }
      return true;
    }

    for (const aisle of state.aisles) {
      if (!aisle.open) continue;
      const row = ROWS[aisle.index];
      if ((!kind || kind === 'harvest') && distance(player, row.harvest) <= RULES.reach
          && player.carry < RULES.carry && (!player.carry || player.bag === aisle.crop)) {
        player.bag = aisle.crop;
        player.carry++;
        state.work = RULES.workInterval;
        emit('harvest', row.harvest, { crop: aisle.crop });
        return true;
      }
      if ((!kind || kind === 'restock') && distance(player, row.stock) <= RULES.reach
          && player.bag === aisle.crop && player.carry && aisle.stock < STOCK_LIMIT) {
        player.carry--;
        if (!player.carry) player.bag = null;
        aisle.stock++;
        state.work = RULES.workInterval;
        emit('restock', row.stock, { crop: aisle.crop });
        return true;
      }
    }
    return false;
  }

  function update(dt) {
    if (state.phase !== 'playing' || !(dt > 0) || !Number.isFinite(dt)) return;
    tick++;
    state.elapsed += dt;
    state.remaining = Math.max(0, state.remaining - dt);
    state.work = Math.max(0, state.work - dt);
    const p = state.player;
    if (target && distance(p, target) < 0.07) target = null;
    const dx = target ? target.x - p.x : move.x;
    const dz = target ? target.z - p.z : move.z;
    const length = Math.hypot(dx, dz);
    if (length > 0.015) {
      const pace = target ? Math.min(length, RULES.speed * dt) : RULES.speed * dt * Math.min(1, length);
      p.angle = Math.atan2(dx, dz);
      const x = clamp(p.x + dx / length * pace, -RULES.bounds.x, RULES.bounds.x);
      const z = clamp(p.z + dz / length * pace, -RULES.bounds.z, RULES.bounds.z);
      const fixtures = [...state.aisles.flatMap(aisle => [ROWS[aisle.index].shelf, ROWS[aisle.index].grove]), REGISTER.fixture];
      const clear = (px, pz) => fixtures.every(f => Math.abs(px - f.x) > 0.84 || Math.abs(pz - f.z) > 0.72);
      p.moving = (x !== p.x && clear(x, p.z)) || (z !== p.z && clear(p.x, z));
      if (clear(x, p.z)) p.x = x;
      if (clear(p.x, z)) p.z = z;
    } else p.moving = false;

    const active = state.shoppers.filter(shopper => shopper.task !== 'exit').length;
    if (state.elapsed >= state.nextArrival && active < 5) {
      spawn();
      state.nextArrival = state.elapsed + state.recipe.interval;
    }
    updateShoppers(dt);
    interact();
    if (!state.remaining && state.phase === 'playing') {
      state.phase = 'loss';
      emit('loss', p);
    }
  }

  function action(input) {
    const command = typeof input === 'string' ? { type: input } : input;
    switch (command?.type ?? command?.action) {
      case 'start': load(command.level == null ? state.level : Number(command.level) - 1, 'playing'); return true;
      case 'restart': load(state.level, 'playing'); return true;
      case 'next_level':
        if (state.level + 1 >= LEVELS.length) return false;
        load(state.level + 1, 'playing'); return true;
      case 'select_level':
        if (state.phase !== 'ready') return false;
        load(Number(command.level) - 1); return true;
      case 'title': load(state.level); return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused'; move = { x: 0, z: 0 }; target = null; state.player.moving = false; return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing'; return true;
      case 'move': {
        if (state.phase !== 'playing') return false;
        const x = Number(command.x ?? command.dx ?? 0);
        const z = Number(command.z ?? command.dz ?? command.y ?? 0);
        if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
        target = null;
        move = { x: clamp(x, -1, 1), z: clamp(z, -1, 1) }; return true;
      }
      case 'move_to': {
        if (state.phase !== 'playing' || !Number.isFinite(command.x) || !Number.isFinite(command.z)) return false;
        move = { x: 0, z: 0 };
        target = { x: clamp(command.x, -RULES.bounds.x, RULES.bounds.x), z: clamp(command.z, -RULES.bounds.z, RULES.bounds.z) };
        return true;
      }
      case 'interact': return interact();
      case 'harvest': case 'restock': case 'checkout': case 'collect': return interact(command.type ?? command.action);
      default: return false;
    }
  }

  function guidance() {
    const p = state.player;
    const shelf = p.carry && state.aisles.find(aisle => aisle.crop === p.bag);
    if (shelf && shelf.stock < STOCK_LIMIT) return { ...ROWS[shelf.index].stock, text: `Stock ${CROPS[shelf.crop].name.toLowerCase()}`, type: 'stock' };
    if (state.shoppers.some(shopper => shopper.task === 'queue')) return { ...REGISTER.service, text: 'Ring up shoppers', type: 'checkout' };
    const aisle = state.aisles.find(row => row.open && row.stock === 0 && state.shoppers.some(s => s.task === 'shop' && s.aisle === row.index))
      ?? state.aisles.find(row => row.open && row.stock < STOCK_LIMIT);
    if (aisle && !p.carry) return { ...ROWS[aisle.index].harvest, text: `Harvest ${CROPS[aisle.crop].name.toLowerCase()}`, type: 'harvest' };
    return { ...REGISTER.service, text: 'Shoppers are on their way', type: 'checkout' };
  }

  load(0);
  return {
    get state() { return state; }, action, update, guidance,
    drain: () => events.splice(0),
    getState: () => ({ selfId: 'player-1', players: { 'player-1': { connected: true, x: state.player.x, z: state.player.z } }, phase: state.phase, result: ['win', 'loss'].includes(state.phase) ? state.phase : null }),
    getStats: () => ({ tick, score: state.score, coins: state.coins, level: state.level + 1, sales: state.sales, goal: state.recipe.sales, time: state.remaining, carry: state.player.carry, combo: state.combo, aisles: state.aisles.filter(aisle => aisle.open).length }),
  };
}

export function runSelfTests() {
  const game = createGame();
  const results = {};
  function check(name, pass, detail) { results[name] = { pass: Boolean(pass), detail }; }
  function advance(seconds) {
    for (let frame = 0; frame < Math.ceil(seconds * 60); frame++) game.update(1 / 60);
  }
  function visit(point, seconds) { game.action({ type: 'move_to', ...point }); advance(seconds); }

  check('bridge shape', game.getState().players['player-1'].connected && game.getState().phase === 'ready', 'An isolated game starts ready with a connected manager.');
  game.action('start');
  visit(ROWS[0].harvest, 2.5);
  check('movement and harvesting', game.state.player.carry === RULES.carry && distance(game.state.player, ROWS[0].harvest) < 0.1, 'The joystick destination changes position and fills the basket to capacity.');
  visit(ROWS[0].stock, 2.5);
  check('restock and purchase', game.state.player.carry === 0 && game.state.shoppers.some(s => s.task === 'queue'), 'Stock transfers from the basket and creates a checkout queue.');
  visit(REGISTER.service, 12);
  check('checkout and victory', game.getState().result === 'win' && game.getStats().sales === 4 && game.getStats().score > 20, 'Four sales close the stage and a quick checkout streak earns bonus coins.');
  game.action('next_level');
  visit(ROWS[0].harvest, 2.5);
  visit(ROWS[0].stock, 2.5);
  visit(REGISTER.service, 8);
  check('aisle unlock', game.getStats().level === 2 && game.state.aisles[1].open, 'Stage advance resets the store, then earned coins open the berry aisle.');
  game.action('pause');
  const before = game.getStats().tick;
  advance(1);
  const held = game.getStats().tick === before && game.getState().phase === 'paused';
  game.action('resume');
  advance(0.1);
  check('live tick and pause', held && game.getStats().tick > before, 'Only an active simulation advances the tick.');
  game.action('restart');
  advance(LEVELS[1].time + 1);
  check('restart and closing time', game.getState().result === 'loss' && game.getStats().score === 0, 'Restart clears earnings and missing the goal before closing produces a loss.');
  return results;
}
