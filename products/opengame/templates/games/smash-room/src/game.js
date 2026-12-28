import { LEVELS, PROPS, RULES, TOOLS, layoutFor } from './config.js';

export function createGame() {
  const game = {
    phase: 'title', level: 0, mode: 'arcade', tool: 0, targets: [], selected: 0,
    score: 0, combo: 0, broken: 0, hits: 0, tick: 0, time: 0, cooldown: 0, streak: 0,
  };
  const events = [];

  function load(level, mode, phase) {
    game.level = level;
    game.mode = mode;
    game.phase = phase;
    game.targets = layoutFor(level);
    game.time = LEVELS[level].seconds;
    game.selected = 0;
    game.score = game.combo = game.broken = game.hits = game.tick = game.cooldown = game.streak = 0;
    events.length = 0;
    events.push({ type: 'load' });
  }

  function move(direction) {
    const current = game.targets[game.selected];
    const horizontal = direction === 'left' || direction === 'right';
    const sign = direction === 'left' || direction === 'down' ? -1 : 1;
    const distance = (target) => horizontal
      ? (target.x - current.x) * sign
      : (target.row - current.row) * sign;
    const candidates = game.targets.filter(target => target.hp && distance(target) > 0
      && (!horizontal || target.row === current.row));
    candidates.sort((a, b) => distance(a) - distance(b) || Math.abs(a.x - current.x) - Math.abs(b.x - current.x));
    if (!candidates.length) return false;
    game.selected = candidates[0].id;
    return true;
  }

  function strike(id) {
    const target = game.targets[id];
    if (!target?.hp || game.cooldown > 0) return false;
    const tool = TOOLS[game.tool];
    game.selected = id;
    game.cooldown = tool.cooldown;
    game.hits++;
    const near = game.tool === 1
      ? game.targets.filter(other => other.hp && other.row === target.row && Math.abs(other.x - target.x) < 1.9)
      : [target];
    for (const prop of near) {
      const spec = PROPS[prop.kind];
      const damage = tool.damage + (game.tool === 2 && spec.sound === 'glass' ? 2 : 0);
      prop.hp = Math.max(0, prop.hp - damage);
      let points = 0;
      if (!prop.hp) {
        game.broken++;
        game.combo = Math.min(game.combo + 1, RULES.maxCombo);
        game.streak = RULES.comboTime;
        points = Math.round(spec.points * (1 + (game.combo - 1) * 0.25));
        game.score += points;
      }
      events.push({ type: 'impact', prop, points, combo: game.combo, tool: game.tool, primary: prop === target });
    }
    const remaining = game.targets.filter(prop => prop.hp);
    if (!remaining.length) {
      if (game.mode === 'arcade') game.score += Math.ceil(game.time) * 15;
      game.phase = 'victory';
      events.push({ type: 'victory' });
    } else if (!target.hp) {
      const closest = remaining.reduce((a, b) =>
        Math.hypot(a.x - target.x, a.z - target.z) <= Math.hypot(b.x - target.x, b.z - target.z) ? a : b);
      game.selected = closest.id;
    }
    return true;
  }

  function action(input) {
    const { type, id, level, mode, direction, tool } = typeof input === 'string' ? { type: input } : input ?? {};
    switch (type) {
      case 'start':
      case 'restart':
      case 'title':
        load(Number.isInteger(level) && LEVELS[level] ? level : game.level,
          mode === 'zen' || mode === 'arcade' ? mode : game.mode, type === 'title' ? 'title' : 'playing');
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
        if (game.phase !== 'victory' || game.level === LEVELS.length - 1) return false;
        load(game.level + 1, game.mode, 'playing');
        return true;
      case 'tool':
        if (game.phase !== 'playing' || !Number.isInteger(tool) || !TOOLS[tool]) return false;
        game.tool = tool;
        return true;
      case 'move':
        return game.phase === 'playing' && ['left', 'right', 'up', 'down'].includes(direction) && move(direction);
      case 'smash':
        return game.phase === 'playing' && strike(id ?? game.selected);
      default:
        return false;
    }
  }

  function update(dt) {
    if (game.phase !== 'playing' || dt <= 0) return;
    game.tick++;
    game.cooldown = Math.max(0, game.cooldown - dt);
    game.streak = Math.max(0, game.streak - dt);
    if (!game.streak) game.combo = 0;
    if (game.mode !== 'arcade') return;
    game.time = Math.max(0, game.time - dt);
    if (!game.time) {
      game.phase = 'gameover';
      events.push({ type: 'gameover' });
    }
  }

  load(0, 'arcade', 'title');
  return { game, action, update, drain: () => events.splice(0) };
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const { game, action, update } = createGame();
  const ready = check(game.phase === 'title' && game.tick === 0, 'Fresh sessions start in the room menu.');
  action('start');
  update(0.1);
  action('pause');
  update(1);
  const pause = check(game.phase === 'paused' && game.tick === 1 && game.time > 27.8, 'Paused simulation freezes time and tick.');
  action('resume');
  action({ type: 'move', direction: 'right' });
  const selected = game.selected;
  action('smash');
  const smash = check(selected === 1 && game.targets[1].hp === 0 && game.score > 0 && game.combo === 1, 'Arrow selection and smashing update room and score.');
  const rejected = !action('smash');
  update(0.5);
  const nextHit = action('smash');
  const cadence = check(rejected && nextHit, 'Tool recovery gates repeat swings.');
  while (game.phase === 'playing') {
    update(0.5);
    action('smash');
  }
  const won = game.phase === 'victory' && game.broken === game.targets.length;
  const progress = check(won && action('next_level') && game.level === 1 && game.tick === 0, 'Room clear opens the next stage with a fresh clock.');
  update(100);
  const timeout = check(game.phase === 'gameover', 'Arcade timeout ends the round.');
  action({ type: 'restart', mode: 'zen' });
  update(100);
  action({ type: 'tool', tool: 1 });
  action('smash');
  const zen = check(game.phase === 'playing' && game.broken === 1 && game.targets[0].hp === 1 && game.time === LEVELS[1].seconds, 'Zen has no deadline and the bat can hit adjacent props.');
  return { ready, pause, smash, cadence, progress, timeout, zen };
}
