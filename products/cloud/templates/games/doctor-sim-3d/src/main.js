import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, SETTINGS, SPOTS, TOOLS } from './config.js';
import { ClinicGame, runSelfTests } from './game.js';
import { createClinicAudio } from './audio.js';
import { createClinicRenderer } from './renderer.js';

export function mount(THREE) {
  const game = new ClinicGame();
  const audio = createClinicAudio();
  let view;
  let updateInterface = () => {};
  let selected = null;

  function sendAction(action) {
    const type = typeof action === 'string' ? action : action?.type;
    if (type === 'select_tool') {
      if (game.phase !== 'playing' || game.treatment || game.settle || !Object.hasOwn(TOOLS, action.tool)) return false;
      selected = action.tool;
      updateInterface();
      return true;
    }

    const accepted = game.sendAction(action);
    updateInterface(accepted ? type : undefined);
    return accepted;
  }

  window.__omGame = {
    getState: () => game.getState(),
    getStats: () => game.getStats(),
    sendAction,
    runSelfTests,
  };

  const byId = (id) => document.getElementById(id);
  const clinic = byId('clinic');
  const canvas = byId('scene');
  const stage = byId('stage');
  const mode = byId('mode');
  const title = byId('title-screen');
  const shift = byId('shift-screen');
  const modal = byId('modal');
  const modalMain = byId('modal-main');
  const modalHeading = byId('modal-heading');
  const target = byId('target');
  const progress = byId('progress').firstElementChild;
  const effects = byId('effects');
  const feedback = byId('feedback');
  const clock = byId('clock');
  const description = byId('instruction');
  const stepLabel = byId('step-label');
  const steps = byId('steps');
  const chances = byId('chances');
  const score = byId('score');
  const toolButtons = {};
  const icons = {};
  let paintSignature = '';
  let lastPhase = 'title';
  let drag = null;
  let notice = '';
  let noticeTime = 0;
  let targetPosition = null;
  let modalAction = '';
  let lastTimestamp = null;

  LEVELS.forEach(({ patient }, index) => {
    const option = new Option(`${String(index + 1).padStart(2, '0')} · ${patient}`, String(index + 1));
    stage.add(option);
  });

  for (const [id, tool] of Object.entries(TOOLS)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tool';
    button.setAttribute('aria-label', tool.name);
    button.setAttribute('aria-pressed', 'false');
    const icon = document.createElement('canvas');
    icon.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = tool.label;
    button.append(icon, label);
    byId('tools').append(button);
    toolButtons[id] = button;
    icons[id] = icon;

    button.addEventListener('pointerdown', (event) => beginDrag(event, id, button));
    button.addEventListener('pointermove', moveDrag);
    button.addEventListener('pointerup', endDrag);
    button.addEventListener('pointercancel', cancelPointer);
    button.addEventListener('lostpointercapture', cancelPointer);
    button.addEventListener('click', (event) => {
      if (event.detail === 0) {
        audio.unlock();
        sendAction({ type: 'select_tool', tool: id });
      }
    });
  }

  try {
    view = createClinicRenderer(THREE, canvas);
    view.resize();
    view.renderToolIcons(icons);
  } catch (error) {
    byId('load-error').hidden = false;
    byId('play').disabled = true;
    console.error('The clinic could not open.', error);
  }

  function setPreview() {
    game.preview(Number(stage.value) - 1, mode.value);
    view?.clearEffects();
  }
  stage.addEventListener('change', setPreview);
  mode.addEventListener('change', setPreview);

  byId('play').addEventListener('click', () => {
    audio.unlock();
    sendAction({ type: 'start', level: Number(stage.value), mode: mode.value });
  });
  byId('pause').addEventListener('click', () => sendAction('pause'));
  byId('retry').addEventListener('click', () => sendAction('restart'));
  byId('menu').addEventListener('click', () => sendAction('title'));
  modalMain.addEventListener('click', () => sendAction(modalAction));

  target.addEventListener('click', () => {
    if (selected) applyTool(selected);
    else showNotice('Choose an instrument from the tray.', .95);
  });
  clinic.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (game.phase === 'playing') sendAction('pause');
      else if (game.phase === 'paused') sendAction('resume');
    }
  });

  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function canTreat() {
    return game.phase === 'playing' && !!game.step && !game.treatment && !game.settle;
  }

  function beginDrag(event, tool, button) {
    if (event.button !== 0 || drag || !canTreat()) return;
    audio.unlock();
    event.preventDefault();
    button.focus({ preventScroll: true });
    button.setPointerCapture(event.pointerId);
    selected = tool;
    drag = { ...point(event), tool, pointer: event.pointerId, moved: false };
    drag.originX = drag.x;
    drag.originY = drag.y;
    paint();
  }

  function moveDrag(event) {
    if (drag?.pointer !== event.pointerId) return;
    Object.assign(drag, point(event));
    if (Math.hypot(drag.x - drag.originX, drag.y - drag.originY) >= 6) drag.moved = true;
  }

  function nearTarget(position) {
    return !!targetPosition && Math.hypot(position.x - targetPosition.x, position.y - targetPosition.y) <= SETTINGS.hitRadius;
  }

  function endDrag(event) {
    if (drag?.pointer !== event.pointerId) return;
    const { tool, moved } = drag;
    drag = null;
    if (nearTarget(point(event))) applyTool(tool);
    else if (moved) showNotice('Drop on the highlighted circle.', .9);
    else showNotice('Tap the circle or drag your instrument.', .95);
  }

  function cancelPointer(event) {
    if (drag?.pointer !== event.pointerId) return;
    drag = null;
    selected = null;
  }

  function applyTool(tool) {
    if (!canTreat()) return;
    audio.unlock();
    selected = null;
    sendAction({ type: 'treat', tool });
  }

  function showNotice(message, seconds, error = false) {
    notice = message;
    noticeTime = seconds;
    feedback.classList.toggle('error', error);
    paint();
  }

  function placeTarget() {
    if (!canTreat() || !view) {
      target.hidden = true;
      targetPosition = null;
      return;
    }
    targetPosition = view.project(game.step.spot);
    target.style.left = `${targetPosition.x}px`;
    target.style.top = `${targetPosition.y}px`;
    target.classList.toggle('is-near', !!drag && nearTarget(drag));
    target.hidden = false;
  }

  function showPopup(event) {
    if (!view) return;
    const position = view.project(event.spot);
    const popup = document.createElement('div');
    popup.className = 'popup';
    popup.style.left = `${position.x}px`;
    popup.style.top = `${position.y - 15}px`;
    popup.textContent = `+${event.points}${event.combo > 1 ? ` · ${event.combo}× combo` : ''}`;
    popup.addEventListener('animationend', () => popup.remove(), { once: true });
    effects.append(popup);
  }

  function handleEvents() {
    for (const event of game.drainEvents()) {
      view?.effect(event);
      if (event.type === 'apply') {
        audio.play(event.tool);
        showNotice('Treatment in progress…', TOOLS[event.tool].duration);
      }
      if (event.type === 'miss') {
        audio.play('miss');
        showNotice('Try the instrument named above.', 1.25, true);
      }
      if (event.type === 'complete') {
        audio.play('complete');
        showNotice(event.combo > 1 ? `${event.combo} treatments in a row!` : 'Nicely done!', .85);
        showPopup(event);
      }
      if (event.type === 'victory') audio.play('victory');
      if (event.type === 'gameover' && game.timeLeft === 0) audio.play('miss');
    }
  }

  function paintModal() {
    const won = game.phase === 'victory';
    const paused = game.phase === 'paused';
    const hasNext = game.level < LEVELS.length - 1;
    const lossReason = game.timeLeft === 0 ? 'The shift clock ran out.' : 'You used all three chances.';
    byId('modal-kicker').textContent = paused ? 'Treatment room' : won ? 'Case complete' : 'Case incomplete';
    modalHeading.textContent = paused ? 'On a break' : won ? `${game.patient.patient} feels better!` : 'Try this case again';
    byId('modal-detail').textContent = paused ? 'Resume when you’re ready.' : won ? `${game.score.toLocaleString()} points · Best combo ${game.bestCombo}×` : lossReason;
    byId('result-mark').dataset.result = paused ? 'paused' : won ? 'win' : 'loss';
    modalAction = paused ? 'resume' : won && hasNext ? 'next_level' : won ? 'title' : 'restart';
    modalMain.textContent = paused ? 'Resume' : won && hasNext ? 'Next patient' : won ? 'Patient list' : 'Try again';
    byId('retry').hidden = !paused && !won;
    byId('menu').hidden = won && !hasNext;
  }

  function paint() {
    const { phase, level, stepIndex, treatment } = game;
    const inCase = phase === 'playing' || phase === 'paused';
    const step = game.step;
    const seconds = Math.ceil(game.timeLeft);
    const signature = [phase, level, stepIndex, game.misses, game.score, seconds, selected, notice, !!treatment, !!game.settle].join('|');
    if (signature !== paintSignature) {
      paintSignature = signature;
      clinic.dataset.phase = phase;
      title.hidden = phase !== 'title';
      shift.hidden = !inCase;
      shift.inert = phase === 'paused';
      modal.hidden = inCase ? phase !== 'paused' : phase === 'title';
      if (inCase) {
        score.textContent = game.score.toLocaleString();
        byId('case-number').textContent = `Patient ${String(level + 1).padStart(2, '0')} / ${LEVELS.length}`;
        byId('patient').textContent = game.patient.patient;
        byId('diagnosis').textContent = 'Case notes';
        byId('condition').textContent = game.patient.condition;
        clock.hidden = game.mode !== 'timed';
        clock.classList.toggle('urgent', seconds <= 8);
        clock.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
        chances.replaceChildren(...Array.from({ length: SETTINGS.chances }, (_, i) => {
          const dot = document.createElement('span');
          if (i < SETTINGS.chances - game.misses) dot.className = 'full';
          return dot;
        }));
        chances.setAttribute('aria-label', `${SETTINGS.chances - game.misses} chances remaining`);
        stepLabel.textContent = step ? `Treatment ${stepIndex + 1} of ${game.patient.steps.length}` : 'Treatment complete';
        description.textContent = step ? `${TOOLS[step.tool].verb} · ${SPOTS[step.spot].name}` : 'Ready to discharge';
        steps.replaceChildren(...game.patient.steps.map((_, i) => {
          const dot = document.createElement('span');
          dot.className = i < stepIndex ? 'done' : i === stepIndex ? 'current' : '';
          return dot;
        }));
        for (const [id, button] of Object.entries(toolButtons)) {
          button.setAttribute('aria-pressed', String((treatment?.tool ?? selected) === id));
          button.setAttribute('aria-disabled', String(!canTreat()));
        }
        target.setAttribute('aria-label', step ? `Treat ${SPOTS[step.spot].name}` : 'Treatment complete');
        feedback.textContent = notice || (stepIndex === 0 && level === 0 ? 'Drag a tool to the circle.' : '');
      }
      if (!modal.hidden) paintModal();
      if (phase !== lastPhase) {
        if (!modal.hidden) modalHeading.focus({ preventScroll: true });
        if (phase === 'title') byId('play').focus({ preventScroll: true });
        if (phase === 'playing' && lastPhase === 'paused') byId('pause').focus({ preventScroll: true });
      }
      lastPhase = phase;
    }
    progress.style.transform = `scaleX(${treatment ? treatment.elapsed / treatment.duration : game.settle ? 1 : 0})`;
    placeTarget();
  }

  updateInterface = (type) => {
    if (type === 'start' || type === 'restart' || type === 'next_level' || type === 'title') {
      notice = '';
      noticeTime = 0;
      drag = null;
      selected = null;
      stage.value = String(game.level + 1);
      mode.value = game.mode;
      effects.replaceChildren();
      feedback.classList.remove('error');
      view?.clearEffects();
      if (type !== 'title') audio.play('start');
      if (type === 'restart' || type === 'next_level') toolButtons[game.step.tool].focus({ preventScroll: true });
    }
    if (type === 'pause') drag = null;
    handleEvents();
    paint();
  };

  if (view) new ResizeObserver(() => view.resize()).observe(canvas);
  document.addEventListener('visibilitychange', () => { lastTimestamp = null; });

  function frame(timestamp) {
    const dt = lastTimestamp === null ? 0 : Math.min((timestamp - lastTimestamp) / 1000, SETTINGS.maxDelta);
    lastTimestamp = timestamp;
    game.update(dt);
    handleEvents();
    if (noticeTime > 0 && game.phase === 'playing') {
      noticeTime -= dt;
      if (noticeTime <= 0) {
        notice = '';
        feedback.classList.remove('error');
      }
    }
    view?.render(game, drag?.moved ? drag : null, dt);
    paint();
    requestAnimationFrame(frame);
  }

  view?.render(game, null, 0);
  paint();
  requestAnimationFrame(frame);
}
bootstrapGameSdk('doctor-sim-3d');
