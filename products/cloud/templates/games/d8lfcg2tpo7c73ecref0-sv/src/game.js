import { FIELD, LEVELS, SPIRITS } from './config.js';

const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const scopeRadius = view => Math.min(view.width * 0.405, view.height * 0.32);

export function createGame(emit = () => {}) {
  const state = {
    phase: 'title', index: 0, tick: 0, x: FIELD.center.x, y: FIELD.center.y,
    scoped: false, zoom: 1, view: { width: FIELD.viewWidth, height: 820 },
    time: 0, age: 0, cooldown: 0, combo: 0, lastHit: -Infinity, score: 0,
    shots: 0, hits: 0, spirits: [],
  };
  const level = () => LEVELS[state.index];

  function confine() {
    const halfWidth = state.view.width / (2 * state.zoom);
    const halfHeight = Math.min(FIELD.height / 2, state.view.height / (2 * state.zoom));
    state.x = clamp(state.x, halfWidth, FIELD.width - halfWidth);
    state.y = clamp(state.y, halfHeight, FIELD.height - halfHeight);
  }

  function positionSpirits() {
    for (const spirit of state.spirits) {
      const time = state.age * level().pace;
      spirit.px = spirit.x + Math.sin(time * 1.6 + spirit.offset) * spirit.travel;
      spirit.py = spirit.y + Math.sin(time * 2 + spirit.offset) * (spirit.lift + 3);
      spirit.visibility = spirit.kind === 'shade'
        ? clamp(0.55 + 0.56 * Math.sin(time * 1.9 + spirit.offset), 0.16, 1)
        : 1;
    }
  }

  function start(index) {
    state.index = index;
    Object.assign(state, {
      phase: 'playing', x: FIELD.center.x, y: FIELD.center.y, scoped: false, zoom: 1,
      time: level().seconds, age: 0, cooldown: 0, combo: 0, lastHit: -Infinity, score: 0,
      shots: 0, hits: 0, spirits: level().spirits.map(spirit => ({ ...spirit, found: false })),
    });
    confine();
    positionSpirits();
    emit('start', { index });
    return true;
  }

  function finish(phase) {
    state.phase = phase;
    emit(phase, { score: state.score });
  }

  function update(dt) {
    if (state.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, FIELD.maxFrame);
    state.tick += 1;
    state.age += dt;
    state.time = Math.max(0, state.time - dt);
    state.cooldown = Math.max(0, state.cooldown - dt);
    state.zoom += ((state.scoped ? FIELD.zoom : 1) - state.zoom) * (1 - Math.exp(-dt * FIELD.zoomEase));
    if (state.age - state.lastHit > 4) state.combo = 0;
    confine();
    positionSpirits();
    if (!state.time) finish('gameover');
  }

  function pulse(x = state.view.width / 2, y = state.view.height / 2) {
    const dx = x - state.view.width / 2;
    const dy = y - state.view.height / 2;
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || state.cooldown > 0.0001 ||
        x < 0 || x > state.view.width || y < 0 || y > state.view.height ||
        (state.scoped && Math.hypot(dx, dy) > scopeRadius(state.view))) return false;
    const point = { x: state.x + dx / state.zoom, y: state.y + dy / state.zoom };
    let target;
    let nearest = Infinity;
    for (const spirit of state.spirits) {
      if (spirit.found || spirit.visibility < 0.52) continue;
      const distance = Math.hypot(point.x - spirit.px, point.y - spirit.py);
      if (distance <= SPIRITS[spirit.kind].radius && distance < nearest) {
        target = spirit;
        nearest = distance;
      }
    }
    state.shots += 1;
    state.cooldown = FIELD.pulseCooldown;
    if (!target || (target.kind === 'ward' && (!state.scoped || state.zoom < 1.6))) {
      state.combo = 0;
      state.lastHit = -Infinity;
      emit(target ? 'blocked' : 'miss', point);
      return true;
    }

    target.found = true;
    state.hits += 1;
    state.combo += 1;
    state.lastHit = state.age;
    const points = SPIRITS[target.kind].points + (state.combo - 1) * 40;
    state.score += points;
    emit('hit', { x: target.px, y: target.py, kind: target.kind, points, combo: state.combo });
    if (state.hits === state.spirits.length) finish('victory');
    return true;
  }

  function sendAction(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    if (!action) return false;
    const { type } = action;
    if (type === 'stage_select' || type === 'start') {
      const index = action.levelIndex ?? (action.level === undefined ? state.index : action.level - 1);
      if (!Number.isInteger(index) || index < 0 || index >= LEVELS.length) return false;
      if (type === 'start') return start(index);
      if (state.phase !== 'title') return false;
      state.index = index;
      return true;
    }
    if (type === 'restart') return start(state.index);
    if (type === 'next_level' && state.phase === 'victory' && state.index + 1 < LEVELS.length) {
      return start(state.index + 1);
    }
    if (type === 'title') {
      state.phase = 'title';
      return true;
    }
    if (type === 'resume' && state.phase === 'paused') {
      state.phase = 'playing';
      return true;
    }
    if (state.phase !== 'playing') return false;
    switch (type) {
      case 'pause':
        state.phase = 'paused';
        return true;
      case 'scope':
      case 'zoom':
        state.scoped = typeof action.enabled === 'boolean' ? action.enabled : !state.scoped;
        emit('scope', { enabled: state.scoped });
        return true;
      case 'pan':
        if (!Number.isFinite(action.dx) || !Number.isFinite(action.dy ?? 0)) return false;
        state.x += action.dx / state.zoom;
        state.y += (action.dy ?? 0) / state.zoom;
        confine();
        return true;
      case 'shoot':
      case 'fire':
      case 'tap':
        return pulse(action.x, action.y);
      default:
        return false;
    }
  }

  return {
    state, update, sendAction,
    resize(width, height) {
      state.view = { width, height };
      confine();
    },
    getState() {
      const phase = phases[state.phase];
      return {
        selfId: 'player-1',
        players: { 'player-1': { connected: true, x: state.x, z: state.y } },
        phase,
        result: phase === 'win' || phase === 'loss' ? phase : null,
      };
    },
    getStats() {
      return {
        score: state.score, level: state.index + 1, tick: state.tick, time: state.time,
        shots: state.shots, hits: state.hits, combo: state.combo,
        remaining: state.spirits.length - state.hits, zoom: state.zoom,
      };
    },
  };
}

export function runSelfTests() {
  const game = createGame();
  const { state, getState, getStats, sendAction, update } = game;
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  function tag(target) {
    return sendAction({
      type: 'tap',
      x: (target.px - state.x) * state.zoom + state.view.width / 2,
      y: (target.py - state.y) * state.zoom + state.view.height / 2,
    });
  }
  function advance(frames) {
    for (let frame = 0; frame < frames; frame++) update(0.05);
  }

  check('readyBridge', 'Initial player identity and ready phase match the bridge contract.', () => {
    const ready = getState();
    return ready.phase === 'ready' && ready.result === null && ready.selfId === 'player-1' &&
      ready.players['player-1'].connected && getStats().tick === 0;
  });
  check('simulationClock', 'Reads, pause, and resume respect the live simulation clock.', () => {
    sendAction('start');
    update(0.05);
    const playing = getStats();
    sendAction('pause');
    update(0.05);
    const frozen = getStats();
    return playing.tick === 1 && getState().phase === 'paused' && playing.tick === frozen.tick &&
      playing.time === frozen.time && sendAction('resume') && getState().phase === 'playing';
  });
  check('tagCombo', 'Accurate tags consume cooldown and award a combo bonus.', () => {
    sendAction('restart');
    const first = tag(state.spirits[0]);
    const repeat = tag(state.spirits[1]);
    advance(5);
    return first && !repeat && tag(state.spirits[1]) && state.hits === 2 && state.score === 240;
  });
  check('scanAndAdvance', 'Panning reveals the final spirit and clearing it unlocks the next stage.', () => {
    advance(5);
    sendAction({ type: 'pan', dx: 300 });
    const moved = getState().players['player-1'].x > FIELD.center.x;
    return moved && tag(state.spirits[2]) && getState().result === 'win' &&
      sendAction('next_level') && getStats().level === 2 && getState().phase === 'playing';
  });
  check('wardScope', 'An unscoped pulse cannot clear a ward. A settled scope can.', () => {
    sendAction({ type: 'start', level: 6 });
    const ward = state.spirits[3];
    const blocked = tag(ward) && !ward.found;
    advance(5);
    sendAction({ type: 'pan', dx: 125, dy: -45 });
    sendAction('scope');
    advance(8);
    return blocked && tag(ward) && ward.found && getStats().zoom > 1.9;
  });
  check('timeoutRestart', 'Timeout ends the round, and restart clears scores without resetting tick.', () => {
    advance(900);
    const tick = state.tick;
    return getState().result === 'loss' && !sendAction('fire') && sendAction('restart') &&
      state.time === LEVELS[state.index].seconds && state.score === 0 && state.tick === tick;
  });

  return results;
}
