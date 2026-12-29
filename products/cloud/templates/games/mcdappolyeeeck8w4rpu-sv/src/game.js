import { CAMERA, LEVELS, PLAY } from './config.js';

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const koiPaths = [
  [-1.15, 3.95, .45, .49, .27, .49],
  [1.59, 2.85, .7, .46, .30, .52],
  [.53, 4.65, -.65, .73, .24, .54],
  [-2.05, 2.55, -.65, .49, .37, .45],
  [2.1, 4.04, -1.1, .55, .30, .53],
  [-.7, 4.85, -1.7, .65, .19, .49],
  [1.1, 1.45, 1.55, .78, .23, .47],
  [-1.32, 1.5, 1.38, .63, .31, .46],
];
const crtPositions = [[-.72, .45, .36], [1.46, .42, -.49]];
const makeActor = (kind, index, path) => ({
  id: kind + index, kind, index, path, x: path[0], y: path[1], z: path[2],
  dx: 0, dy: 0, dz: 0, heading: 0, flash: 0, nextTouch: 0,
});

export function createGame(initialLevel = 0) {
  let state;
  const events = [];

  function reset(level, phase = 'title') {
    const safeLevel = clamp(Number.isInteger(level) ? level : 0, 0, LEVELS.length - 1);
    const room = LEVELS[safeLevel];
    state = {
      phase, level: safeLevel, time: 0, playingTime: 0, tick: 0, score: 0,
      combo: 0, bestCombo: 0, interactions: 0, lastTouch: -Infinity, held: null,
      camera: { yaw: CAMERA.yaw, pitch: CAMERA.pitch, zoom: CAMERA.zoom },
      actors: [...room.koi.map((_, index) => makeActor('koi', index, koiPaths[index])),
        ...crtPositions.map((path, index) => makeActor('crt', index, path))],
    };
    events.length = 0;
    updateActors(0);
  }

  function updateActors(dt) {
    const speed = LEVELS[state.level].speed;
    for (const actor of state.actors) {
      const [x, y, z, range = .05, lift = .035, depth = .035] = actor.path;
      const angle = state.time * speed * (actor.kind === 'koi' ? 1 : .34) + actor.index * 1.57;
      if (state.held !== actor.id) {
        const glide = 1 - Math.exp(-dt * 2.3);
        actor.x += (x + actor.dx + Math.sin(angle) * range - actor.x) * glide;
        actor.y += (y + actor.dy + Math.sin(angle * 1.28) * lift - actor.y) * glide;
        actor.z += (z + actor.dz + Math.cos(angle) * depth - actor.z) * glide;
      }
      if (actor.kind === 'koi') {
        const facing = actor.index % 3 === 0 ? 0 : actor.index % 3 === 1 ? Math.PI : -.44;
        actor.heading = facing + Math.sin(angle * .85) * .31;
      }
      actor.flash = Math.max(0, actor.flash - dt * 1.8);
    }
  }

  function step(seconds) {
    if (state.phase === 'paused' || !Number.isFinite(seconds) || seconds <= 0) return;
    const dt = Math.min(seconds, .05);
    state.time += dt;
    if (state.phase === 'playing') {
      state.tick++;
      state.playingTime += dt;
      if (state.playingTime - state.lastTouch > PLAY.comboWindow) state.combo = 0;
    }
    updateActors(dt);
  }

  function release() {
    const actor = state.actors.find(item => item.id === state.held);
    if (actor) {
      actor.dx = clamp(actor.x - actor.path[0], -PLAY.maxDrag, PLAY.maxDrag);
      actor.dy = actor.kind === 'crt' ? 0 : clamp(actor.y - actor.path[1], -2, 1.15);
      actor.dz = clamp(actor.z - actor.path[2], -PLAY.maxDrag, PLAY.maxDrag);
    }
    state.held = null;
  }

  function activate(actor) {
    if (!actor || state.playingTime < actor.nextTouch) return false;
    actor.nextTouch = state.playingTime + PLAY.interactionDelay;
    state.combo = state.playingTime - state.lastTouch > PLAY.comboWindow ? 1 : Math.min(PLAY.maxCombo, state.combo + 1);
    state.lastTouch = state.playingTime;
    state.bestCombo = Math.max(state.combo, state.bestCombo);
    state.interactions++;
    const points = (actor.kind === 'koi' ? PLAY.koiPoints : PLAY.crtPoints) * state.combo;
    state.score += points;
    actor.flash = 1;
    events.push({ kind: actor.kind, index: actor.index, x: actor.x, y: actor.y + .24, z: actor.z, points, combo: state.combo });
    return true;
  }

  function action(input) {
    const { type, level, id, x, y, z, dx, dy, amount } = typeof input === 'string' ? { type: input } : (input ?? {});
    switch (type) {
      case 'title': reset(level ?? state.level); return true;
      case 'start': reset(level ?? state.level, 'playing'); return true;
      case 'restart': reset(state.level, 'playing'); return true;
      case 'pause':
        if (state.phase !== 'playing') return false;
        release();
        state.phase = 'paused';
        return true;
      case 'resume':
        if (state.phase !== 'paused') return false;
        state.phase = 'playing';
        return true;
      case 'next_level': reset((state.level + 1) % LEVELS.length, 'playing'); return true;
    }
    if (state.phase !== 'playing') return false;
    const actor = id == null ? state.actors[0] : state.actors.find(item => item.id === id);
    switch (type) {
      case 'tap': return activate(actor);
      case 'grab':
        if (!actor || state.held !== null) return false;
        state.held = actor.id;
        activate(actor);
        return true;
      case 'drag': {
        if (!actor || state.held !== actor.id || ![x, y, z].every(Number.isFinite)) return false;
        actor.x = clamp(x, -3.15, 3.15);
        actor.y = actor.kind === 'crt' ? actor.path[1] : clamp(y, .55, 5.7);
        actor.z = clamp(z, -2.6, 2.8);
        return true;
      }
      case 'release': release(); return true;
      case 'orbit':
      case 'swipe':
        if (![dx, dy].every(Number.isFinite)) return false;
        state.camera.yaw = clamp(state.camera.yaw + dx, -CAMERA.yawLimit, CAMERA.yawLimit);
        state.camera.pitch = clamp(state.camera.pitch + dy, CAMERA.minPitch, CAMERA.maxPitch);
        return true;
      case 'zoom':
        if (!Number.isFinite(amount) || amount <= 0) return false;
        state.camera.zoom = clamp(state.camera.zoom * amount, CAMERA.minZoom, CAMERA.maxZoom);
        return true;
      default: return false;
    }
  }

  function stats() {
    return { score: state.score, level: state.level + 1, tick: state.tick, combo: state.combo,
      bestCombo: state.bestCombo, interactions: state.interactions, elapsed: state.playingTime };
  }

  reset(initialLevel);
  return { get state() { return state; }, step, action, stats, takeEvents: () => events.splice(0) };
}

export function runSelfTests() {
  const test = createGame();
  const report = {};
  function check(name, pass, detail) {
    report[name] = { pass: Boolean(pass), detail };
  }

  test.step(.02);
  check('title_idle', test.state.phase === 'title' && test.stats().tick === 0 && test.state.time > 0, 'Title animation does not count as play.');
  test.action('start');
  test.step(.02);
  const tick = test.stats().tick;
  check('live_tick', tick === 1 && test.stats().tick === tick, 'Only the simulation advances the tick.');
  test.action('tap');
  test.action({ type: 'tap', id: 'crt0' });
  check('interaction_combo', test.stats().score === PLAY.koiPoints + PLAY.crtPoints * 2 && test.takeEvents().length === 2, 'Koi and CRT activations build one combo.');
  test.action({ type: 'grab', id: 'koi1' });
  test.action({ type: 'drag', id: 'koi1', x: 99, y: 3, z: 0 });
  const actor = test.state.actors[1];
  test.action('release');
  check('drag_bounds', actor.x === 3.15 && test.state.held === null, 'Dragging clamps positions and releases the selected actor.');
  test.action('pause');
  test.step(.05);
  check('pause_resume', test.stats().tick === tick && test.action('resume') && test.state.phase === 'playing', 'Pause freezes play and resume restores it.');
  test.action({ type: 'start', level: LEVELS.length - 1 });
  test.action('next_level');
  check('room_wrap', test.stats().level === 1 && test.state.actors.length === LEVELS[0].koi.length + 2, 'Next room loops from the final room to the first.');
  test.action('tap');
  test.action('restart');
  check('restart_clean', test.stats().score === 0 && test.stats().tick === 0 && test.takeEvents().length === 0, 'Restart clears points, clock and effects. Tests use a separate simulation.');
  return report;
}
