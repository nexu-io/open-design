import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const ui = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), element => [element.id, element]));
const canvas = ui.ring;
const renderer = createRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = createAudio();
const game = createGame(event => {
  renderer.onEvent(event);
  audio.play(event);
});
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const moves = { punch_left: 'left', punch_right: 'right', ko_combo: 'ko' };
let shownPhase = '';
let shownCue = '';
let primaryAction = '';
let muted = false;

function act(action, level) {
  if (!game.action(action, level)) return false;
  sync();
  return true;
}

window.__omGame = {
  getState() {
    const s = game.state;
    const phase = phases[s.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: s.x, z: s.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    const s = game.state;
    return {
      score: s.score, level: s.level + 1, tick: s.tick, health: s.hp,
      rivalHealth: s.rivalHp, charge: s.charge, hits: s.landed,
      dodges: s.dodges, combo: s.streak, bestCombo: s.best, elapsed: s.elapsed
    };
  },
  sendAction(action) {
    const type = typeof action === 'string' ? action : action?.type ?? action?.action;
    if (typeof type !== 'string') return false;
    const move = Object.hasOwn(moves, type) ? moves[type] : type;
    return act(move, action?.level ?? (move === 'start' ? Number(ui.stage.value) : undefined));
  },
  runSelfTests
};

for (const [index, stage] of STAGES.entries()) {
  const option = new Option(String(index + 1).padStart(2, '0') + ' · ' + stage.name, index);
  ui.stage.add(option);
}

function write(element, value) {
  if (element.textContent !== String(value)) element.textContent = value;
}

function fill(element, value, max) {
  const ratio = String(value / max);
  if (element.style.getPropertyValue('--fill') !== ratio) element.style.setProperty('--fill', ratio);
}

function sync() {
  const s = game.state;
  const stage = STAGES[s.level];
  const title = s.phase === 'title';
  const playing = s.phase === 'playing';
  if (shownPhase !== s.phase) {
    shownPhase = s.phase;
    ui.title.hidden = !title;
    ui.hud.hidden = title;
    ui.controls.hidden = !playing;
    ui.pause.hidden = !playing;
    ui.overlay.hidden = title || playing;
    ui.sound.inert = !title && !playing;
    if (title) {
      ui.stage.value = s.level;
      ui.play.focus({ preventScroll: true });
    } else if (playing) {
      ui.arena.focus({ preventScroll: true });
    } else {
      const paused = s.phase === 'paused';
      const won = s.phase === 'victory';
      const champion = won && s.level === STAGES.length - 1;
      primaryAction = paused ? 'resume' : won && !champion ? 'next_level' : 'restart';
      write(ui['result-round'], stage.name);
      write(ui['result-title'], paused ? 'In your corner' : champion ? 'League champion' : won ? 'Knockout!' : 'Down for the count');
      write(ui['result-detail'], paused ? 'Arrow keys or A / D to move · Space for KO' :
        s.score.toLocaleString('en-US') + ' points · ' + s.best + ' best streak');
      write(ui['result-primary'], paused ? 'Resume' : won && !champion ? 'Next stage' : 'Rematch');
      ui['result-primary'].focus({ preventScroll: true });
    }
  }
  if (title) return;

  write(ui.round, 'STAGE ' + (s.level + 1) + ' / ' + STAGES.length);
  write(ui.score, 'SCORE  ' + s.score.toLocaleString('en-US'));
  write(ui['rival-name'], stage.rival);
  write(ui['hero-number'], s.hp);
  write(ui['rival-number'], s.rivalHp);
  fill(ui['hero-track'], s.hp, RULES.health);
  fill(ui['rival-track'], s.rivalHp, stage.hp);
  fill(ui['charge-track'], s.charge, RULES.chargeMax);
  const ready = s.charge === RULES.chargeMax;
  write(ui['charge-number'], ready ? 'READY · TAP KO' : s.charge + '%');
  ui.ko.disabled = !ready;
  const windup = s.beat === 'windup';
  const safeSide = s.side < 0 ? 'RIGHT' : 'LEFT';
  const beat = s.comboTime ? 'combo' : s.beat;
  const cue = {
    windup: 'WEAVE ' + safeSide + ' ON THE FLASH',
    counter: 'OPENING · COUNTER NOW',
    neutral: 'JAB · ALTERNATE SIDES',
    combo: 'KO COMBO'
  }[beat];
  if (shownCue !== cue) {
    shownCue = cue;
    ui.cue.dataset.beat = beat;
    write(ui['cue-text'], cue);
  }
  if (windup) fill(ui.cue, Math.max(0, s.beatTime), stage.windup);
  const flash = windup && s.beatTime <= RULES.dodgeWindow;
  ui.left.classList.toggle('safe', flash && safeSide === 'LEFT');
  ui.right.classList.toggle('safe', flash && safeSide === 'RIGHT');
  ui.cue.classList.toggle('safe', flash);
}

function play(action, level) {
  audio.unlock();
  act(action, level);
}

ui.stage.addEventListener('change', () => game.action('select', Number(ui.stage.value)));
ui.play.addEventListener('click', () => play('start', Number(ui.stage.value)));
for (const action of ['left', 'right', 'ko', 'pause']) {
  ui[action].addEventListener('click', () => play(action));
}
ui.sound.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) audio.unlock();
  ui.sound.classList.toggle('muted', muted);
  ui.sound.title = muted ? 'Unmute sound' : 'Mute sound';
  ui.sound.setAttribute('aria-label', ui.sound.title);
});
ui['result-primary'].addEventListener('click', () => play(primaryAction));
ui['result-menu'].addEventListener('click', () => act('title'));

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || game.state.phase !== 'playing') return;
  const rect = canvas.getBoundingClientRect();
  play(event.clientX - rect.left < rect.width / 2 ? 'left' : 'right');
});

const bindings = { arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right', ' ': 'ko' };
const fallbackKeys = { ArrowLeft: 'arrowleft', KeyA: 'a', ArrowRight: 'arrowright', KeyD: 'd', Space: ' ', Escape: 'escape', Tab: 'tab' };
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
  const key = typeof event.key === 'string' && event.key && event.key !== 'Unidentified'
    ? event.key.toLowerCase()
    : fallbackKeys[event.code];
  if (key === 'tab' && !ui.overlay.hidden) {
    const first = ui['result-primary'];
    const last = ui['result-menu'];
    if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
    return;
  }
  if (key === 'escape' && ['playing', 'paused'].includes(game.state.phase)) {
    event.preventDefault();
    if (!event.repeat) act(game.state.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.state.phase !== 'playing' || (key === ' ' && event.target instanceof HTMLButtonElement)) return;
  const action = bindings[key];
  if (typeof action === 'string') {
    event.preventDefault();
    if (!event.repeat) play(action);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) act('pause');
});

function resize() {
  const rect = canvas.getBoundingClientRect();
  const density = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(rect.width * density));
  canvas.height = Math.max(1, Math.round(rect.height * density));
}
new ResizeObserver(resize).observe(canvas);
resize();
sync();

let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min((now - previous) / 1000, RULES.maxFrame));
  previous = now;
  game.update(dt);
  sync();
  renderer.draw(game.state, game.state.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('bear-boxing-champ');
