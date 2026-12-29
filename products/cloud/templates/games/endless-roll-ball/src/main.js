import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { RollGame, clamp } from './game.js';
import { Renderer } from './renderer.js';
import { RollAudio } from './audio.js';

const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const STORAGE_SLOT = 'endless-roll-ball.v2';
const game = new RollGame();

function getState(sim = game) {
  const phase = PHASES[sim.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: sim.x, z: sim.z } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats(sim = game) {
  return {
    score: sim.score, level: sim.index + 1, tick: sim.tick, combo: sim.combo,
    bestCombo: sim.bestCombo, perfects: sim.perfects, distance: sim.z,
  };
}

function dispatch(sim, action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
      if (sim.phase !== 'title') return false;
      sim.reset(sim.index, 'playing');
      return true;
    case 'restart':
      sim.reset(sim.index, 'playing');
      return true;
    case 'pause':
      if (sim.phase !== 'playing') return false;
      sim.phase = 'paused';
      return true;
    case 'resume':
      if (sim.phase !== 'paused') return false;
      sim.phase = 'playing';
      return true;
    case 'next_level':
      if (sim.phase !== 'victory' || sim.index === LEVELS.length - 1) return false;
      sim.reset(sim.index + 1, 'playing');
      return true;
    case 'select_level':
      if (sim.phase !== 'title' || !Number.isInteger(action.level) || action.level < 1 || action.level > LEVELS.length) return false;
      sim.reset(action.level - 1, 'title');
      return true;
    case 'menu':
      sim.reset(sim.index, 'title');
      return true;
    case 'tap':
    case 'turn':
    case 'jump':
      return sim.action(type);
    default:
      return false;
  }
}

function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }

  check('bridge_state', 'Maps every phase and reports numeric stats without changing the tick.', () => {
    const sim = new RollGame();
    const ready = getState(sim);
    sim.update(1 / 60);
    return ready.selfId === 'player-1' && ready.players[ready.selfId].connected
      && ready.players[ready.selfId].x === 0 && ready.players[ready.selfId].z === 0
      && Object.entries(PHASES).every(([state, phase]) => {
        sim.phase = state;
        const observed = getState(sim);
        return observed.phase === phase && observed.result === (phase === 'win' || phase === 'loss' ? phase : null);
      }) && Object.values(getStats(sim)).every(Number.isFinite) && getStats(sim).tick === 0;
  });
  check('pause_and_restart', 'Pause freezes the simulation, resume advances it, and restart resets the run.', () => {
    const sim = new RollGame();
    dispatch(sim, 'start');
    sim.update(1 / 60);
    const before = sim.z;
    dispatch(sim, 'pause');
    sim.update(1 / 60);
    const paused = sim.z === before && sim.tick === 1;
    dispatch(sim, 'resume');
    sim.update(1 / 60);
    const resumed = sim.z > before && sim.tick === 2;
    return paused && resumed && dispatch(sim, 'restart') && sim.score === 0 && sim.z === 0;
  });
  check('banked_turn', 'A timed turn changes lanes and scores a perfect bonus.', () => {
    const sim = new RollGame();
    dispatch(sim, 'start');
    sim.z = sim.nextFeature.z - 1;
    if (!dispatch(sim, 'turn')) return false;
    for (let i = 0; i < 44; i++) sim.update(1 / 60);
    return sim.x === RULES.laneSpacing && sim.combo === 1 && sim.perfects === 1;
  });
  check('jump_arc', 'A jump stays above the track over the gap and lands past it.', () => {
    const sim = new RollGame();
    dispatch(sim, { type: 'select_level', level: 2 });
    dispatch(sim, 'start');
    const gap = sim.nextFeature;
    sim.z = gap.z - 1;
    if (!dispatch(sim, 'jump')) return false;
    let airborne = false;
    for (let i = 0; i < 45; i++) {
      sim.update(1 / 60);
      if (sim.z > gap.z && sim.z < gap.end) {
        if (sim.height <= 0) return false;
        airborne = true;
      }
    }
    return airborne && sim.height === 0 && sim.combo === 1;
  });
  check('missed_gate', 'Early taps and incorrect actions are rejected, and missed gates cause a loss.', () => {
    const sim = new RollGame();
    dispatch(sim, 'start');
    if (dispatch(sim, 'tap')) return false;
    sim.z = sim.nextFeature.z - 1;
    if (dispatch(sim, 'jump')) return false;
    while (sim.phase === 'playing') sim.update(1 / 60);
    return getState(sim).result === 'loss' && sim.reason === 'Missed the turn';
  });
  check('all_stages', 'All ten courses can be cleared at the maximum frame step.', () => {
    return LEVELS.every((level, index) => {
      const sim = new RollGame();
      sim.reset(index, 'playing');
      for (let frame = 0; frame < 1200 && sim.phase === 'playing'; frame++) {
        if (sim.nextFeature && sim.nextFeature.z - sim.z <= sim.tapRange * .38) dispatch(sim, 'tap');
        sim.update(RULES.maxDelta);
      }
      return getState(sim).result === 'win' && sim.combo === level.features.length
        && (index === LEVELS.length - 1 ? !dispatch(sim, 'next_level') : dispatch(sim, 'next_level') && sim.index === index + 1);
    });
  });
  return results;
}

window.__omGame = { getState: () => getState(), getStats: () => getStats(), sendAction, runSelfTests };

const ids = ['track', 'title', 'hud', 'score', 'hud-stage', 'combo', 'progress', 'stage', 'best', 'play', 'sound', 'pause',
  'cue', 'cue-text', 'timing-fill', 'overlay', 'result-title', 'result-stage', 'result-detail', 'continue', 'back'];
const ui = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));
const renderer = new Renderer(ui.track);
const audio = new RollAudio();
const pad = (number, places = 2) => String(number).padStart(places, '0');
let profile = { best: {}, muted: false };
try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (saved?.best && typeof saved.best === 'object') profile = { best: saved.best, muted: saved.muted === true };
} catch {
  // Storage can be blocked in embedded previews.
}
audio.setMuted(profile.muted);

LEVELS.forEach((level, i) => {
  ui.stage.add(new Option(`${pad(i + 1)}  ${level.name}`, String(i + 1)));
});

let overlayDelay = 0;
let lastPhase = '';
function saveProfile() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(profile));
  } catch {
    // Scores stay available for the session if storage is unavailable.
  }
}

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function sendAction(action) {
  if (!dispatch(game, action)) return false;
  const type = typeof action === 'string' ? action : action.type;
  if (['start', 'restart', 'next_level', 'select_level', 'menu'].includes(type)) {
    renderer.reset();
    overlayDelay = 0;
  }
  if (game.phase === 'playing') {
    audio.unlock();
    if (['start', 'restart', 'next_level'].includes(type)) audio.play({ type: 'start' });
  }
  audio.roll(game);
  syncUi();
  return true;
}

function syncUi() {
  const { phase, index, level } = game;
  const title = phase === 'title';
  const ended = phase === 'victory' || phase === 'gameover';
  ui.title.hidden = !title;
  ui.hud.hidden = title;
  ui.pause.hidden = phase !== 'playing';
  ui.overlay.hidden = !(phase === 'paused' || (ended && overlayDelay <= 0));
  setText(ui.sound, audio.muted ? 'SOUND OFF' : 'SOUND ON');
  ui.sound.setAttribute('aria-pressed', String(!audio.muted));
  setText(ui.score, pad(game.score, 5));
  setText(ui['hud-stage'], pad(index + 1));
  setText(ui.combo, `×${game.combo}`);
  ui.progress.value = game.z / level.finish;

  if (title) {
    ui.stage.value = String(index + 1);
    setText(ui.best, `BEST ${pad(profile.best[index] || 0, 5)}`);
  }

  const feature = game.nextFeature;
  const distance = feature ? feature.z - game.z : Infinity;
  const visible = phase === 'playing' && distance <= game.tapRange + RULES.anticipation;
  ui.cue.hidden = !visible;
  if (visible) {
    const open = distance <= game.tapRange;
    ui.cue.dataset.tone = game.armed ? 'hit' : open ? 'open' : 'wait';
    const instruction = feature.kind === 'jump' ? 'JUMP' : feature.to < feature.from ? 'BANK LEFT' : 'BANK RIGHT';
    setText(ui['cue-text'], game.armed ? `${instruction} READY` : open ? `TAP TO ${instruction}` : `${instruction} AHEAD`);
    ui['timing-fill'].style.transform = `scaleX(${clamp(1 - distance / (game.tapRange + RULES.anticipation), 0, 1)})`;
  }

  const shown = ui.overlay.hidden ? '' : phase;
  if (shown && shown !== lastPhase) {
    const paused = phase === 'paused';
    const won = phase === 'victory';
    const final = index === LEVELS.length - 1;
    setText(ui['result-stage'], `STAGE ${pad(index + 1)}  /  ${level.name.toUpperCase()}`);
    setText(ui['result-title'], paused ? 'Paused' : won ? (final ? 'Circuit complete' : 'Stage clear') : 'Off the track');
    setText(ui['result-detail'], paused ? 'Pick up where you left off.'
      : won ? `${game.score.toLocaleString()} pts · ${game.perfects} perfect gates` : `${game.reason} · ${game.score.toLocaleString()} pts`);
    setText(ui.continue, paused ? 'RESUME' : won && !final ? 'NEXT STAGE' : 'REPLAY');
    ui.continue.focus({ preventScroll: true });
  }
  lastPhase = shown;
}

ui.play.addEventListener('click', () => sendAction('start'));
ui.stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui.stage.value) }));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.back.addEventListener('click', () => {
  sendAction('menu');
  ui.stage.focus();
});
ui.continue.addEventListener('click', () => {
  const action = game.phase === 'paused' ? 'resume'
    : game.phase === 'victory' && game.index < LEVELS.length - 1 ? 'next_level' : 'restart';
  sendAction(action);
});
ui.sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  if (!audio.muted) audio.unlock();
  profile.muted = audio.muted;
  saveProfile();
  syncUi();
});
ui.track.addEventListener('pointerdown', event => {
  if (event.isPrimary && event.button === 0) sendAction('tap');
});
window.addEventListener('keydown', event => {
  if (event.repeat) return;
  if (event.code === 'Escape' && (game.phase === 'paused' || game.phase === 'playing')) {
    event.preventDefault();
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    if (game.phase === 'playing') ui.continue.blur();
  } else if (game.phase === 'playing' && ['Space', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.code)) {
    if (event.code === 'Space' && event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    sendAction('tap');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
new ResizeObserver(() => renderer.resize()).observe(ui.track);

let previous = performance.now();
function frame(now) {
  const dt = clamp((now - previous) / 1000, 0, RULES.maxDelta);
  previous = now;
  overlayDelay -= dt;
  game.update(dt);
  for (const event of game.events.splice(0)) {
    renderer.event(event, game.level.palette);
    audio.play(event);
    if (event.type === 'finish' || event.type === 'fall') {
      overlayDelay = event.type === 'finish' ? .66 : .48;
      if (game.score > (profile.best[game.index] || 0)) {
        profile.best[game.index] = game.score;
        saveProfile();
      }
    }
  }
  audio.roll(game);
  renderer.draw(game, dt, now / 1000);
  syncUi();
  requestAnimationFrame(frame);
}
syncUi();
renderer.draw(game, 0, previous / 1000);
requestAnimationFrame(frame);
bootstrapGameSdk('endless-roll-ball');
