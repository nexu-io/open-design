import { bootstrapGameSdk } from './sdk.js';
import { COURSES, FEVER_CHAIN, FEVER_LENGTH, HABITATS, MODES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { GardenAudio } from './audio.js';
import { createGarden } from './renderer.js';

export function init(THREE) {
  const get = id => document.getElementById(id);
  const game = new Game();
  const audio = new GardenAudio();
  const root = get('game');
  const canvas = get('world');
  const title = get('title-view');
  const hud = get('hud');
  const overlay = get('overlay');
  const primary = get('result-primary');
  const callout = get('callout');
  const course = get('course');
  const stage = get('stage');
  const mode = get('mode');
  const numbers = new Intl.NumberFormat('en-US');
  const format = value => numbers.format(value);
  let view;
  let renderError = false;
  let last = 0;
  let calloutLeft = 0;
  let overlayKey;
  let pointOfTap;

  
let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
    getState: () => __omStateObj(game.state),
    getStats: () => ({ ...(({ ...game.getStats(), muted: Number(audio.muted) })), tick: ++__omTick }),
    sendAction,
    runSelfTests,
  };

  function set(id, value) {
    const element = get(id);
    const text = String(value);
    if (element.textContent !== text) element.textContent = text;
  }

  function addOption(select, value, label) {
    select.add(new Option(label, value));
  }

  function stageOptions(preferred) {
    const selectedCourse = COURSES[Number(course.value)];
    stage.replaceChildren();
    for (let i = selectedCourse.first; i <= selectedCourse.last; i++) addOption(stage, i, 'Stage ' + (i + 1));
    stage.value = preferred >= selectedCourse.first && preferred <= selectedCourse.last ? preferred : selectedCourse.first;
  }

  for (const [i, entry] of COURSES.entries()) addOption(course, i, entry.name);
  for (const [i, entry] of MODES.entries()) addOption(mode, i, entry.name);
  stageOptions(game.selected);

  function choose() {
    if (game.select(Number(course.value), Number(stage.value), Number(mode.value))) {
      view?.reset();
      view?.draw(game, 0);
      update();
    }
  }

  course.addEventListener('change', () => {
    stageOptions(game.selected);
    choose();
  });
  stage.addEventListener('change', choose);
  mode.addEventListener('change', choose);

  function announce(message, duration = 1.65) {
    callout.textContent = message;
    calloutLeft = duration;
  }

  function playEvents() {
    for (const event of game.drainEvents()) {
      audio.play(event);
      if (event.bug || (event.type === 'miss' && pointOfTap)) view?.burst(event, pointOfTap);
      if (event.type === 'fever') announce('FEVER! DOUBLE POINTS');
      if (event.type === 'wave') {
        announce(game.fever > 0 ? 'WAVE ' + (game.wave + 1) + ' · FEVER!' : 'WAVE ' + (game.wave + 1));
      }
      if (event.type === 'wasp') announce('WASP! −3 SECONDS');
    }
    pointOfTap = undefined;
  }

  function sendAction(command, input, y) {
    const data = command && typeof command === 'object' ? command : {};
    const type = data.type ?? data.action ?? command;
    if (type === 'reload') {
      location.reload();
      return true;
    }
    if (type === 'mute') {
      audio.toggle();
      const button = get('mute');
      button.setAttribute('aria-pressed', String(audio.muted));
      button.setAttribute('aria-label', audio.muted ? 'Unmute' : 'Mute');
      button.title = audio.muted ? 'Unmute' : 'Mute';
      get('sound-on').toggleAttribute('hidden', audio.muted);
      get('sound-off').toggleAttribute('hidden', !audio.muted);
      return true;
    }
    if (renderError) return false;
    if (navigator.userActivation?.hasBeenActive) audio.unlock();

    if (['tap', 'catch', 'primary', 'pick'].includes(type)) {
      if (game.state !== 'playing') return false;
      const x = data.clientX ?? data.x ?? (y === undefined ? undefined : input);
      const clientY = data.clientY ?? data.y ?? y;
      let id = data.id ?? data.bugId ?? (y === undefined ? input : undefined);
      if (Number.isFinite(x) && Number.isFinite(clientY)) {
        const hit = view?.pick(x, clientY);
        pointOfTap = hit?.screenPoint;
        id = hit?.id;
      }
      const hit = game.action('catch', id);
      playEvents();
      update();
      return hit;
    }

    const prior = game.state;
    if (!game.action(type, data.level ?? input)) return false;
    if (['start', 'restart', 'next_level', 'title'].includes(type)) {
      view?.reset();
      view?.draw(game, 0);
      if (game.state === 'playing') {
        audio.play({ type: 'start' });
        announce('WAVE 1');
      } else {
        announce('', 0);
      }
    }
    update();
    if (game.state === 'title') title.querySelector('.primary').focus({ preventScroll: true });
    if (prior === 'paused' && game.state === 'playing') get('pause').focus({ preventScroll: true });
    return true;
  }

  function showOverlay() {
    const state = game.state;
    const key = renderError ? 'error' : state;
    const showing = renderError || ['paused', 'victory', 'gameover'].includes(state);
    overlay.hidden = !showing;
    root.querySelector('.topbar').inert = showing;
    title.inert = showing;
    if (!showing || overlayKey === key) {
      overlayKey = showing ? key : undefined;
      return;
    }

    overlayKey = key;
    const finished = state === 'victory' && game.lastStage;
    const sceneName = 'Stage ' + (game.level + 1) + ' · ' + game.stage.name;
    let kicker = sceneName;
    let headline;
    let detail;
    let button;
    let action;
    if (renderError) {
      kicker = 'Bug Catcher 3D';
      headline = 'The garden couldn’t load';
      detail = 'Reload to restore the 3D playfield.';
      button = 'RELOAD';
      action = 'reload';
    } else if (state === 'paused') {
      headline = 'Taking a breather?';
      detail = 'Your bugs will be right here.';
      button = 'RESUME';
      action = 'resume';
    } else if (state === 'gameover') {
      headline = 'Time’s up!';
      detail = 'Clear both waves and reach the score target before the clock runs out.';
      button = 'TRY AGAIN';
      action = 'restart';
    } else {
      headline = finished ? 'Course complete!' : 'Stage clear!';
      detail = finished ? 'You caught your way through ' + COURSES[game.course].name + '.' : 'Up next · ' + STAGES[game.level + 1].name;
      button = finished ? 'BACK TO TITLE' : 'NEXT STAGE';
      action = finished ? 'title' : 'next_level';
    }

    set('result-kicker', kicker);
    set('result-title', headline);
    set('result-detail', detail);
    set('result-score', format(finished ? game.runScore + game.score : game.score));
    set('result-chain', '×' + game.bestChain);
    get('result-stats').hidden = renderError || state === 'paused';
    get('restart').hidden = state !== 'paused';
    overlay.querySelector('.result-actions').hidden = renderError || finished;
    primary.textContent = button;
    primary.dataset.action = action;
    primary.focus({ preventScroll: true });
  }

  function update() {
    const stats = game.getStats();
    root.dataset.state = game.state;
    root.dataset.fever = String(game.fever > 0);
    title.hidden = game.state !== 'title';
    hud.hidden = game.state === 'title' || renderError;
    get('pause').hidden = game.state !== 'playing' || renderError;
    if (game.state === 'title') set('habitat', HABITATS[game.stage.habitat].name);
    else {
      set('stage-name', game.stage.name);
      set('wave', 'WAVE ' + stats.wave + '/' + stats.waves);
      set('score', format(stats.score));
      set('goal', '/' + format(stats.target));
      set('caught', stats.caught);
      set('quota', '/' + stats.targetCatches);
      set('time', stats.time);
      set('chain', '×' + stats.combo);
      set('fever-label', game.fever ? 'FEVER · DOUBLE POINTS' : 'COMBO FEVER');
      set('field-hint', game.fever ? 'Keep catching while the fever lasts!' : 'Five quick catches ignite double points.');
      get('clock').dataset.low = String(stats.time <= 8);
      const scoreProgress = Math.min(stats.score / stats.target, 1);
      const feverProgress = game.fever ? game.fever / FEVER_LENGTH : (game.chain % FEVER_CHAIN) / FEVER_CHAIN;
      get('score-meter').style.transform = 'scaleX(' + scoreProgress + ')';
      get('fever-meter').style.transform = 'scaleX(' + feverProgress + ')';
      get('fever-track').setAttribute('aria-valuenow', String(Math.round(100 * feverProgress)));
    }
    showOverlay();
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (button) sendAction(button.dataset.action);
  });
  canvas.addEventListener('pointerdown', event => {
    if (event.isPrimary && event.button === 0 && game.state === 'playing') {
      event.preventDefault();
      sendAction('tap', event.clientX, event.clientY);
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && ['playing', 'paused'].includes(game.state)) {
      sendAction(game.state === 'paused' ? 'resume' : 'pause');
    }
    if (event.key === 'Tab' && !overlay.hidden) {
      const buttons = Array.from(overlay.querySelectorAll('button')).filter(button => button.getClientRects().length);
      if (event.shiftKey && document.activeElement === buttons[0]) {
        event.preventDefault();
        buttons.at(-1).focus();
      } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
        event.preventDefault();
        buttons[0].focus();
      }
    }
  });
  document.addEventListener('visibilitychange', () => {
    last = 0;
    if (document.hidden && game.state === 'playing') sendAction('pause');
  });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    game.action('pause');
    renderError = true;
    update();
  });

  function frame(timestamp) {
    if (renderError) return;
    const dt = last ? Math.min(0.05, (timestamp - last) / 1000) : 0;
    last = timestamp;
    game.tick(dt);
    playEvents();
    if (calloutLeft > 0 && game.state !== 'paused') {
      calloutLeft -= dt;
      if (calloutLeft <= 0) callout.textContent = '';
    }
    view.draw(game, dt);
    update();
    requestAnimationFrame(frame);
  }

  try {
    view = createGarden(THREE, canvas, get('popups'));
    view.draw(game, 0);
    requestAnimationFrame(frame);
  } catch {
    renderError = true;
  }
  update();
}
bootstrapGameSdk('bug-catcher-3d');
