import { FIELD, LANES, RULES, STAGES } from './config.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const playerId = 'player-1';

function hitAt(state, x, y) {
  if (state.cover.some(box => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height)) return null;
  const ordered = state.figures.filter(figure => figure.fall < 0).sort((a, b) => b.y - a.y || b.index - a.index);
  for (const figure of ordered) {
    const dx = (x - figure.x) / figure.lane.scale;
    const dy = (y - figure.y) / figure.lane.scale;
    if (Math.hypot(dx, dy + 50) <= 10) return { figure, head: true };
    if (Math.abs(dx) <= 11 && dy >= -39 && dy <= -11) return { figure, head: false };
  }
  return null;
}

export function createGame() {
  const state = {
    phase: 'title', level: 0, tick: 0, score: 0,
    seconds: 0, ammo: 0, remaining: 0, total: 0, combo: 0, precision: 0, shots: 0,
    clock: 0, ambience: 0, cooldown: 0, aim: { x: 480, y: 265 },
    figures: [], cover: [], reason: '', events: [],
  };

  function load(level) {
    const stage = STAGES[level];
    Object.assign(state, {
      level, seconds: stage.seconds, ammo: stage.ammo, total: 0, remaining: 0,
      clock: 0, cooldown: 0, aim: { x: 480, y: 265 }, reason: '', events: [],
      figures: stage.figures.map((figure, index) => {
        const lane = LANES[figure.lane];
        return {
          ...figure, index, lane, x: lane.from + (lane.to - lane.from) * figure.start,
          y: lane.y, direction: Math.sign(figure.speed) || 1, walk: index * 1.7, fall: -1,
        };
      }),
      cover: (stage.cover ?? []).map(([laneId, position, width, height]) => {
        const lane = LANES[laneId];
        return { x: lane.from + (lane.to - lane.from) * position - width / 2, y: lane.y - height, width, height };
      }),
    });
    state.total = state.figures.filter(figure => figure.marked).length;
    state.remaining = state.total;
  }

  function fresh(phase, level) {
    Object.assign(state, { phase, tick: 0, score: 0, combo: 0, precision: 0, shots: 0 });
    load(level);
  }

  function aim(x, y) {
    if (state.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    state.aim.x = clamp(x, 0, FIELD.width);
    state.aim.y = clamp(y, 0, FIELD.height);
    return true;
  }

  function finish(phase, reason) {
    state.phase = phase;
    state.reason = reason;
    if (phase !== 'gameover') {
      state.score += state.ammo * RULES.ammoBonus + Math.ceil(state.seconds) * RULES.secondBonus;
    }
  }

  function fire() {
    if (state.phase !== 'playing' || state.cooldown > 0 || state.ammo <= 0) return false;
    const { x, y } = state.aim;
    const hit = hitAt(state, x, y);
    const event = { x, y, type: 'miss', label: 'MISSED' };
    state.ammo -= 1;
    state.shots += 1;
    state.cooldown = RULES.cooldown;

    if (hit?.figure.marked) {
      hit.figure.fall = 0;
      state.remaining -= 1;
      state.combo = hit.head ? state.combo + 1 : 0;
      state.precision += Number(hit.head);
      const points = hit.head ? RULES.headScore + (state.combo - 1) * RULES.comboBonus : RULES.bodyScore;
      state.score += points;
      event.type = hit.head ? 'precision' : 'hit';
      event.label = hit.head && state.combo > 1 ? `×${state.combo} PRECISION  +${points}` : `+${points}`;
      if (!state.remaining) finish(state.level === STAGES.length - 1 ? 'victory' : 'cleared', 'All marks cleared.');
    } else {
      state.combo = 0;
      if (hit) {
        event.type = 'civilian';
        event.label = 'CIVILIAN HIT';
        finish('gameover', 'A blue-ring civilian was hit.');
      }
    }

    if (!state.ammo && state.remaining && state.phase === 'playing') finish('gameover', 'No rounds left.');
    state.events.push(event);
    return true;
  }

  function update(dt) {
    state.ambience += dt;
    if (state.phase === 'playing') {
      state.tick += 1;
      state.clock += dt;
      state.seconds = Math.max(0, state.seconds - dt);
      state.cooldown = Math.max(0, state.cooldown - dt);
      if (!state.seconds) finish('gameover', 'The mission window closed.');
    }
    for (const figure of state.figures) {
      if (figure.fall >= 0 && state.phase !== 'paused') figure.fall += dt;
      if (figure.fall >= 0 || !['playing', 'title'].includes(state.phase) || !figure.speed) continue;
      const clock = state.phase === 'title' ? state.ambience : state.clock;
      const burst = figure.pattern !== 'burst' || (clock + figure.index * .53) % 2.3 < 1.65;
      if (!burst) continue;
      figure.walk += dt * Math.abs(figure.speed) * .1;
      figure.x += figure.direction * Math.abs(figure.speed) * dt;
      const { from, to } = figure.lane;
      if (figure.x < from || figure.x > to) {
        figure.x = clamp(figure.x, from, to);
        figure.direction *= -1;
      }
    }
  }

  function action(input) {
    const { type, x, y, level } = typeof input === 'string' ? { type: input } : input ?? {};
    switch (type) {
      case 'start':
      case 'restart':
        fresh('playing', Number.isInteger(level) ? clamp(level - 1, 0, STAGES.length - 1) : state.level);
        return true;
      case 'select':
        if (state.phase !== 'title' || !Number.isInteger(level) || level < 1 || level > STAGES.length) return false;
        load(level - 1);
        return true;
      case 'menu': fresh('title', state.level); return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level':
        if (state.phase !== 'cleared') return false;
        state.phase = 'playing';
        load(state.level + 1);
        return true;
      case 'aim': return aim(x, y);
      case 'fire':
        if (x !== undefined || y !== undefined) {
          if (!aim(x, y)) return false;
        }
        return fire();
      default: return false;
    }
  }

  function getState() {
    const phases = { title: 'ready', cleared: 'paused', victory: 'win', gameover: 'loss' };
    const phase = phases[state.phase] ?? state.phase;
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: state.aim.x, z: state.aim.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function getStats() {
    const { score, level, tick, seconds, ammo, remaining, combo, precision, shots } = state;
    return { score, level: level + 1, tick, seconds: Math.ceil(seconds), ammo, remaining, combo, precision, shots };
  }

  fresh('title', 0);
  return { state, update, action, getState, getStats };
}

export function runSelfTests() {
  const report = {};
  function check(name, detail, test) {
    try {
      report[name] = { pass: Boolean(test(createGame())), detail };
    } catch (error) {
      report[name] = { pass: false, detail: error.message };
    }
  }
  check('readyBridge', 'Title exposes the ready phase and a connected player.', game => {
    const { selfId, players, phase, result } = game.getState();
    return phase === 'ready' && result === null && selfId === 'player-1' && players[selfId].connected;
  });
  check('liveTick', 'Only playing updates advance tick; pause freezes the timer.', game => {
    game.update(.02);
    game.action('start');
    game.update(.02);
    game.action('pause');
    const before = game.getStats();
    game.update(.02);
    const after = game.getStats();
    game.action('resume');
    game.update(.02);
    return before.tick === 1 && after.tick === 1 && before.seconds === after.seconds && game.getStats().tick === 2;
  });
  check('precisionAndAdvance', 'A headshot awards precision and allows the next mission.', game => {
    game.action('start');
    const mark = game.state.figures[0];
    game.action({ type: 'fire', x: mark.x, y: mark.y - 50 * mark.lane.scale });
    const cleared = game.getState().phase === 'paused' && game.getStats().precision === 1;
    return cleared && game.action('next_level') && game.getStats().level === 2 && game.getStats().score >= RULES.headScore;
  });
  check('coverCollision', 'Rooftop structures stop a shot before it reaches a figure.', game => {
    game.action({ type: 'start', level: 5 });
    const mark = game.state.figures[1];
    const box = game.state.cover[0];
    mark.x = box.x + box.width / 2;
    game.action({ type: 'fire', x: mark.x, y: mark.y - 50 * mark.lane.scale });
    return game.state.remaining === 3 && game.state.events[0].type === 'miss';
  });
  check('civilianPenalty', 'Hitting a blue-ring civilian immediately fails the mission.', game => {
    game.action('start');
    const decoy = game.state.figures[1];
    game.action({ type: 'fire', x: decoy.x, y: decoy.y - 50 * decoy.lane.scale });
    return game.getState().result === 'loss' && game.state.events[0].type === 'civilian';
  });
  check('roundsAndRestart', 'The shot cooldown holds and restart restores the selected stage’s rounds.', game => {
    game.action({ type: 'start', level: 3 });
    game.action({ type: 'fire', x: 0, y: 0 });
    if (game.action('fire')) return false;
    for (let round = 1; round < STAGES[2].ammo; round += 1) {
      game.update(RULES.cooldown);
      game.action('fire');
    }
    const lost = game.getState().result === 'loss';
    game.action('restart');
    return lost && game.getState().phase === 'playing' && game.getStats().ammo === STAGES[2].ammo;
  });
  check('campaignVictory', 'All ten missions can be cleared at live speed and the final stage publishes a win.', game => {
    game.action('start');
    for (let level = 0; level < STAGES.length; level += 1) {
      while (game.state.phase === 'playing') {
        const { state } = game;
        if (state.cooldown === 0) {
          for (const mark of state.figures) {
            if (!mark.marked || mark.fall >= 0) continue;
            const x = mark.x;
            const y = mark.y - 50 * mark.lane.scale;
            if (hitAt(state, x, y)?.figure !== mark) continue;
            game.action({ type: 'fire', x, y });
            break;
          }
        }
        game.update(1 / 60);
      }
      if (level < STAGES.length - 1 && !game.action('next_level')) return false;
    }
    return game.getState().result === 'win' && game.getStats().remaining === 0;
  });
  return report;
}
