import { RULES, LEVELS, PLOTS, DEPOSITS } from './config.js';

const distance = (player, x, z) => Math.hypot(player.x - x, player.z - z);

export function createGame(levelIndex = 0, phase = 'title') {
  const level = LEVELS[levelIndex];
  return {
    level, levelIndex, phase, tick: 0, elapsed: 0, remaining: level.time, score: 0,
    player: { x: RULES.spawn[0], z: RULES.spawn[1], heading: Math.PI, moving: false },
    inventory: { amber: 0, frond: 0 }, combo: 0, comboUntil: 0,
    deposits: level.deposits.map(id => {
      const [x, z, kind] = DEPOSITS[id];
      return { id, x, z, kind, stock: 3, cooldown: 0, progress: 0 };
    }),
    plots: level.plots.map((id, order) => ({
      ...PLOTS[id], id, status: 'locked', timer: 0, visitors: 0,
      cost: { amber: level.cost[0] + Math.floor(order / 2), frond: level.cost[1] + Math.floor(order / 2) },
    })),
    events: [],
  };
}

export function nearby(game) {
  const { player } = game;
  const plot = game.plots.find(item => item.status === 'locked' && distance(player, ...item.gate) <= RULES.buildRadius);
  const node = game.deposits.find(item => distance(player, item.x, item.z) <= RULES.harvestRadius);
  return { plot, node };
}

export const canBuild = (game, plot) => game.inventory.amber >= plot.cost.amber && game.inventory.frond >= plot.cost.frond;

function harvest(game, node) {
  node.progress = 0;
  node.stock -= 1;
  if (node.stock === 0) node.cooldown = game.level.recovery;
  game.inventory[node.kind] += 1;
  game.combo = game.elapsed <= game.comboUntil ? game.combo + 1 : 1;
  game.comboUntil = game.elapsed + RULES.comboWindow;
  const points = 10 + Math.min(game.combo - 1, 5) * 3;
  game.score += points;
  game.events.push({ type: node.kind, x: node.x, z: node.z, text: game.combo > 1 ? '+' + points + ' · ' + game.combo + '× chain' : '+' + points });
}

export function interact(game) {
  if (game.phase !== 'playing') return false;
  const { plot } = nearby(game);
  if (!plot || !canBuild(game, plot)) return false;
  game.inventory.amber -= plot.cost.amber;
  game.inventory.frond -= plot.cost.frond;
  plot.status = 'incubating';
  plot.timer = RULES.incubation;
  game.score += 50;
  game.events.push({ type: 'build', x: plot.x, z: plot.z, text: 'Nest built · +50' });
  return true;
}

export function step(game, dt, input = { x: 0, z: 0 }) {
  if (game.phase !== 'playing' || dt <= 0) return;
  game.tick += 1;
  game.elapsed += dt;
  game.remaining = Math.max(0, game.level.time - game.elapsed);
  if (game.elapsed > game.comboUntil) game.combo = 0;

  const { player } = game;
  const magnitude = Math.hypot(input.x, input.z);
  player.moving = magnitude > 0.04;
  if (player.moving) {
    const pace = RULES.speed * dt / Math.max(1, magnitude);
    const x = player.x + input.x * pace;
    const z = player.z + input.z * pace;
    const edge = Math.max(1, Math.hypot(x / RULES.islandX, z / RULES.islandZ));
    player.x = x / edge;
    player.z = z / edge;
    player.heading = Math.atan2(input.x, input.z);
  }

  const { node } = nearby(game);
  for (const deposit of game.deposits) {
    if (!deposit.stock) {
      deposit.cooldown -= dt;
      if (deposit.cooldown <= 0) deposit.stock = 3;
      continue;
    }
    if (deposit !== node) {
      deposit.progress = 0;
      continue;
    }
    deposit.progress += dt;
    if (deposit.progress >= RULES.harvestTime) harvest(game, deposit);
  }

  for (const plot of game.plots) {
    if (plot.status === 'locked') continue;
    plot.timer -= dt;
    if (plot.timer > 0) continue;
    if (plot.status === 'incubating') {
      plot.status = 'open';
      game.score += 150;
      game.events.push({ type: 'hatch', x: plot.x, z: plot.z, text: plot.species + ' hatched! · +150' });
    } else {
      plot.visitors += 1;
      game.score += 25;
      game.events.push({ type: 'visit', x: plot.x, z: plot.z, text: 'Park visit · +25' });
    }
    plot.timer = RULES.visitorInterval;
  }
  interact(game);
  if (game.plots.every(plot => plot.status === 'open')) {
    game.phase = 'victory';
    game.score += Math.ceil(game.remaining) * 2;
  } else if (game.remaining === 0) game.phase = 'gameover';
}

export function publicState(game) {
  const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[game.phase] ?? game.phase;
  return {
    selfId: 'player-1', players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
    phase, result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

export function runSelfTests() {
  const checks = {
    'Ready bridge state': () => publicState(createGame()).phase === 'ready',
    'Movement and shoreline': () => {
      const game = createGame(0, 'playing');
      for (let frame = 0; frame < 60; frame += 1) step(game, .05, { x: 1, z: 0 });
      const { x, z } = game.player;
      return x > 2 && Math.hypot(x / RULES.islandX, z / RULES.islandZ) <= 1.00001;
    },
    'Resource collection and recovery': () => {
      const game = createGame(0, 'playing');
      const node = game.deposits[0];
      Object.assign(game.player, { x: node.x, z: node.z });
      for (let frame = 0; frame < 32; frame += 1) step(game, .05);
      const collected = game.inventory.frond === 3 && game.combo === 3 && node.stock === 0;
      Object.assign(game.player, { x: 0, z: 0 });
      for (let frame = 0; frame < 60; frame += 1) step(game, .05);
      return collected && node.stock === 3;
    },
    'Payment, incubation and win': () => {
      const game = createGame(0, 'playing');
      const plot = game.plots[0];
      Object.assign(game.player, { x: plot.gate[0], z: plot.gate[1] });
      if (interact(game)) return false;
      Object.assign(game.inventory, plot.cost);
      step(game, .05);
      const paid = plot.status === 'incubating' && game.inventory.amber === 0 && game.inventory.frond === 0;
      for (let frame = 0; frame < 70; frame += 1) step(game, .05);
      return paid && publicState(game).result === 'win' && game.score > 200;
    },
    'Pause and timeout': () => {
      const game = createGame(0, 'paused');
      step(game, .05);
      if (game.tick || game.elapsed) return false;
      game.phase = 'playing';
      game.elapsed = game.level.time;
      step(game, .05);
      return game.tick === 1 && publicState(game).result === 'loss';
    },
    'All stage routes': () => LEVELS.length === 10 && LEVELS.every((_, index) => {
      const game = createGame(index);
      return game.plots.every(plot => PLOTS[plot.id] && Math.hypot(plot.gate[0] / RULES.islandX, plot.gate[1] / RULES.islandZ) < 1)
        && ['amber', 'frond'].every(kind => game.deposits.some(node => node.kind === kind));
    }),
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Verified in an isolated simulation.' : 'Simulation assertion failed.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
