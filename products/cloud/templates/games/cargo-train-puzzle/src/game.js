import { LEVELS, RULES } from './config.js';

export function pointOn(edge, t) {
  const u = 1 - t;
  const blend = t * t * (3 - 2 * t);
  const x = edge.from.x + edge.dx * blend;
  const y = u ** 3 * edge.from.y + 3 * u * u * t * edge.c1
    + 3 * u * t * t * edge.c2 + t ** 3 * edge.to.y;
  const vx = 6 * u * t * edge.dx;
  const vy = 3 * (u * u * (edge.c1 - edge.from.y) + 2 * u * t * (edge.c2 - edge.c1)
    + t * t * (edge.to.y - edge.c2));
  return { x, y, angle: Math.atan2(vy, vx) };
}

export function positionOn(edge, distance) {
  const { marks, length } = edge;
  const clamped = Math.min(length, Math.max(0, distance));
  let lo = 0;
  let hi = marks.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (marks[mid] <= clamped) lo = mid;
    else hi = mid;
  }
  return pointOn(edge, (lo + (clamped - marks[lo]) / (marks[hi] - marks[lo])) / (marks.length - 1));
}

function makeEdge(from, to, id, exit) {
  const handle = (to.y - from.y) * 0.53;
  const edge = { from, to, id, exit, dx: to.x - from.x, c1: from.y + handle, c2: to.y - handle };
  const marks = [0];
  let previous = from;
  for (let i = 1; i <= 32; i++) {
    const point = pointOn(edge, i / 32);
    marks.push(marks[i - 1] + Math.hypot(point.x - previous.x, point.y - previous.y));
    previous = point;
  }
  return { ...edge, marks, length: marks.at(-1) };
}

function buildBoard(level) {
  const nodes = Object.fromEntries(Object.entries(level.nodes).map(([id, node]) => [id, { ...node, id }]));
  const edges = Object.values(nodes).flatMap((node) => {
    node.exits = node.to.map((id, exit) => makeEdge(node, nodes[id], node.id, exit));
    return node.exits;
  });
  const switches = Object.values(nodes).filter(({ exits }) => exits.length > 1);
  return { nodes, edges, switches };
}

const boards = LEVELS.map(buildBoard);

export function createGame(selected = 0) {
  const game = { phase: 'ready', tick: 0, events: [], trains: [] };

  function reset(index, phase = 'ready') {
    game.index = index;
    game.level = LEVELS[index];
    game.board = boards[index];
    game.phase = phase;
    game.result = null;
    game.score = 0;
    game.delivered = 0;
    game.departed = 0;
    game.elapsed = 0;
    game.reason = '';
    game.trains.length = 0;
    game.events.length = 0;
    game.switches = Object.fromEntries(game.board.switches.map(({ id }) => [id, 0]));
  }

  function end(result, reason, point) {
    game.phase = result;
    game.result = result;
    game.reason = reason;
    if (result === 'loss') game.events.push({ type: 'loss', point });
  }

  function advance(dt) {
    if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(dt, RULES.maxStep);
    game.tick++;
    game.elapsed += step;
    if (game.departed < game.level.manifest.length
      && game.elapsed >= RULES.dispatchDelay + game.departed * game.level.interval) {
      const color = game.level.manifest[game.departed++];
      const edge = game.board.nodes.depot.exits[0];
      game.trains.push({ color, edge, distance: 0, history: [], point: positionOn(edge, 0) });
      game.events.push({ type: 'depart', color, point: edge.from });
    }

    for (const train of game.trains) {
      train.distance += game.level.speed * step;
      while (train.distance >= train.edge.length) {
        const node = train.edge.to;
        if (node.color) {
          train.point = positionOn(train.edge, train.edge.length);
          if (node.color !== train.color) {
            end('loss', 'Wrong platform', node);
            return;
          }
          train.arrived = true;
          const points = RULES.arrivalPoints + game.delivered * RULES.comboPoints;
          game.score += points;
          game.delivered++;
          game.events.push({ type: 'arrival', color: train.color, points, combo: game.delivered, point: node });
          break;
        }
        train.distance -= train.edge.length;
        train.history.push(train.edge);
        train.edge = node.exits[game.switches[node.id] ?? 0];
      }
      if (!train.arrived) train.point = positionOn(train.edge, train.distance);
    }

    game.trains = game.trains.filter((train) => !train.arrived);
    for (let i = 0; i < game.trains.length; i++) {
      const a = game.trains[i].point;
      for (let j = i + 1; j < game.trains.length; j++) {
        const b = game.trains[j].point;
        if (Math.hypot(a.x - b.x, a.y - b.y) < RULES.collisionDistance) {
          end('loss', 'Trains collided', a);
          return;
        }
      }
    }
    if (game.delivered === game.level.manifest.length) end('win', '', null);
  }

  function toggle(id) {
    const node = game.board.nodes[id];
    if (game.phase !== 'playing' || !node?.exits || node.exits.length < 2) return false;
    game.switches[id] = (game.switches[id] + 1) % node.exits.length;
    game.events.push({ type: 'switch', point: node });
    return true;
  }

  function action(input) {
    const type = typeof input === 'string' ? input : input?.type;
    switch (type) {
      case 'select_level':
        if (game.phase !== 'ready' || !Number.isInteger(input.level) || !LEVELS[input.level - 1]) return false;
        reset(input.level - 1);
        return true;
      case 'start':
        if (game.phase !== 'ready') return false;
        reset(game.index, 'playing');
        return true;
      case 'restart':
        reset(game.index, 'playing');
        return true;
      case 'pause':
        if (game.phase !== 'playing') return false;
        game.phase = 'paused';
        return true;
      case 'resume':
        if (game.phase !== 'paused') return false;
        game.phase = 'playing';
        return true;
      case 'next_level':
        if (game.phase !== 'win' || game.index === LEVELS.length - 1) return false;
        reset(game.index + 1, 'playing');
        return true;
      case 'menu':
        reset(game.index);
        return true;
      case 'switch':
        return toggle(input.id);
      case 'tap': {
        if (!Number.isFinite(input.x) || !Number.isFinite(input.y)) return false;
        let nearest;
        let radius = RULES.switchRadius;
        for (const node of game.board.switches) {
          const distance = Math.hypot(node.x - input.x, node.y - input.y);
          if (distance < radius) {
            radius = distance;
            nearest = node.id;
          }
        }
        return nearest ? toggle(nearest) : false;
      }
      default:
        return false;
    }
  }

  function getState() {
    const point = game.trains.find((train) => !train.arrived)?.point;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: point?.x ?? 0, z: point?.y ?? 0 } },
      phase: game.phase,
      result: game.result,
    };
  }

  function getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick,
      delivered: game.delivered, total: game.level.manifest.length, active: game.trains.length,
    };
  }

  reset(selected);
  return Object.assign(game, { advance, action, getState, getStats });
}

function reaches(node, color) {
  return node.color === color || node.exits.some((edge) => reaches(edge.to, color));
}

// Used for the animated title preview and to verify that each manifest can be routed.
export function routePreview(game) {
  const approaching = new Set();
  for (const train of game.trains) {
    const { to: node, length } = train.edge;
    if (node.exits.length < 2 || length - train.distance > game.level.speed * 0.26 || approaching.has(node.id)) continue;
    approaching.add(node.id);
    const exit = node.exits.findIndex((edge) => reaches(edge.to, train.color));
    if (exit >= 0 && game.switches[node.id] !== exit) game.action({ type: 'switch', id: node.id });
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, run) {
    try {
      checks[name] = { pass: Boolean(run()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  check('ready contract', 'A fresh session exposes a connected player and zeroed stats.', () => {
    const game = createGame();
    const state = game.getState();
    const player = state.players[state.selfId];
    return state.selfId === 'player-1' && player.connected && player.x === 0 && player.z === 0
      && state.phase === 'ready' && state.result === null && game.getStats().tick === 0;
  });
  check('simulation clock', 'Reads, pause, and elapsed wall time do not advance the tick.', () => {
    const game = createGame();
    game.advance(1 / 60);
    if (game.tick !== 0 || !game.action('start')) return false;
    game.advance(1 / 60);
    game.action('pause');
    game.advance(1 / 60);
    if (game.getStats().tick !== 1 || game.getStats().tick !== 1) return false;
    game.action('resume');
    game.advance(1 / 60);
    return game.tick === 2;
  });
  check('switch and live coordinates', 'A precise tap changes the route and the dispatched engine reports its location.', () => {
    const game = createGame();
    game.action('start');
    const { id, x, y } = game.board.switches[0];
    if (game.action({ type: 'tap', x: -400, y: -400 }) || !game.action({ type: 'tap', x, y })) return false;
    for (let i = 0; i < 45; i++) game.advance(1 / 60);
    return game.switches[id] === 1 && game.getState().players['player-1'].z > y;
  });
  check('wrong platform and restart', 'An incorrect route loses, and restart clears the result and switch settings.', () => {
    const game = createGame();
    game.action('start');
    for (let i = 0; i < 480 && game.phase === 'playing'; i++) game.advance(1 / 60);
    if (game.result !== 'loss' || game.reason !== 'Wrong platform') return false;
    game.action('restart');
    return game.phase === 'playing' && game.result === null && game.score === 0 && game.delivered === 0;
  });
  check('collision', 'Two engines occupying the same track contact cause a loss.', () => {
    const game = createGame();
    game.action('start');
    for (let i = 0; i < 40; i++) game.advance(1 / 60);
    game.trains.push({ ...game.trains[0] });
    game.advance(1 / 60);
    return game.result === 'loss' && game.reason === 'Trains collided';
  });
  check('all stage manifests', 'Ten manifests can be delivered, award streak points, and support stage progression.', () => {
    const game = createGame();
    game.action('start');
    for (let level = 0; level < LEVELS.length; level++) {
      if (game.index !== level) return false;
      for (let frame = 0; frame < 3600 && game.phase === 'playing'; frame++) {
        routePreview(game);
        game.advance(1 / 60);
      }
      const count = game.level.manifest.length;
      if (game.getState().result !== 'win' || game.delivered !== count
        || game.score !== count * RULES.arrivalPoints + count * (count - 1) * RULES.comboPoints / 2) {
        throw new Error(`Stage ${level + 1}: ${game.reason || game.phase}`);
      }
      if (game.action('next_level') !== (level < LEVELS.length - 1)) return false;
    }
    return true;
  });
  return checks;
}
