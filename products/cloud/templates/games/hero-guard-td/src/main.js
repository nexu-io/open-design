import { bootstrapGameSdk } from './sdk.js';
import { FIELD, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

export function init(THREE) {
  const game = new Game();
  const audio = createAudio();
  const get = id => document.getElementById(id);
  const canvas = get('battlefield');
  const title = get('title-screen');
  const hud = get('hud');
  const dialog = get('dialog');
  const stageSelect = get('stage-select');
  const cards = get('cards');
  const proceed = get('continue');
  const retry = get('retry');
  const leave = get('leave');
  const pause = get('pause');
  const sound = get('sound');
  const build = get('build');
  const pulse = get('pulse');
  const pressed = new Set();
  const phases = { title: 'ready', playing: 'playing', draft: 'paused', paused: 'paused', victory: 'win', gameover: 'loss' };
  const changeText = (node, value) => {
    const string = String(value);
    if (node.textContent !== string) node.textContent = string;
  };
  const label = (id, text) => changeText(get(id), text);
  const number = value => value.toLocaleString('en-US');
  const prefersQuiet = matchMedia('(prefers-reduced-motion: reduce)');
  let renderer, activePointer = null, fps = 0, lastTime = 0;
  let lastPhase, lastStage, previousWave, changedAt, alreadyMoved = false, muted = false;

  function sendAction(action) {
    const before = game.phase;
    const accepted = game.action(action);
    if (accepted && before !== game.phase) {
      pressed.clear();
      activePointer = null;
    }
    return accepted;
  }

  // Install the bridge before loading textures or creating the WebGL context.
  window.__omGame = {
    getState() {
      return {
        selfId: 'player-1',
        players: { 'player-1': { connected: true, x: game.hero.x, z: game.hero.z } },
        phase: phases[game.phase],
        result: game.result
      };
    },
    getStats() {
      return {
        score: game.score, level: game.stage + 1, wave: game.wave + 1, tick: game.tick,
        gateHealth: game.hp, supply: game.gold, charge: Math.floor(game.energy),
        kills: game.kills, combo: game.comboTime > 0 ? game.combo : 0, bestCombo: game.bestCombo,
        entities: 1 + game.enemies.length + game.towers.length + game.bolts.length,
        fps: Math.round(fps), drawCalls: 0, triangles: 0, ...renderer?.stats()
      };
    },
    sendAction,
    runSelfTests
  };

  try {
    renderer = createRenderer(THREE, canvas, get('captions'));
  } catch (error) {
    console.error('Could not initialize the 3D battlefield.', error);
    get('play').disabled = true;
    label('stage-hint', 'WebGL is unavailable. Refresh with graphics acceleration enabled.');
    return;
  }
  new ResizeObserver(renderer.resize).observe(canvas);
  for (let i = 0; i < STAGES.length; i++) {
    stageSelect.add(new Option((i + 1) + ' · ' + STAGES[i].name, i));
  }

  function selectStage(index) {
    sendAction({ type: 'title', stage: Math.max(0, Math.min(STAGES.length - 1, index)) });
  }

  function onButton(id, callback) {
    get(id).addEventListener('click', () => {
      audio.unlock();
      callback();
    });
  }
  onButton('play', () => sendAction('start'));
  onButton('pause', () => sendAction('pause'));
  onButton('build', () => sendAction('build'));
  onButton('pulse', () => sendAction('pulse'));
  onButton('previous', () => selectStage(game.stage - 1));
  onButton('next', () => selectStage(game.stage + 1));
  onButton('continue', () => sendAction(proceed.dataset.action));
  onButton('retry', () => sendAction('restart'));
  onButton('leave', () => sendAction('title'));
  onButton('sound', () => {
    muted = !muted;
    audio.setMuted(muted);
    sound.setAttribute('aria-pressed', muted);
    sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  });
  stageSelect.addEventListener('change', () => selectStage(Number(stageSelect.value)));

  function makeIcon(name) {
    const icon = document.createElement('i');
    icon.className = 'icon ' + name;
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }

  function showDialog() {
    const phase = game.phase;
    const draft = phase === 'draft';
    const paused = phase === 'paused';
    const won = phase === 'victory';
    const result = won || phase === 'gameover';
    dialog.hidden = !(draft || paused || result);
    if (dialog.hidden) return;
    label('dialog-kicker', draft ? 'WAVE ' + (game.wave + 1) + ' CLEARED' : STAGES[game.stage].name.toUpperCase());
    label('dialog-title', draft ? 'Choose a blessing' : paused ? 'Siege paused' : won ? 'The gate stands' : 'The gate has fallen');
    label('dialog-copy', draft ? 'Keep one card for the rest of this siege.'
      : paused ? 'Resume when you’re ready.' : won ? 'The guard held through every wave.' : 'The raiders broke through your defenses.');
    cards.replaceChildren();
    if (draft) {
      for (const card of game.draft) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'card ' + card.color;
        const symbol = document.createElement('span');
        symbol.className = 'card-symbol';
        symbol.append(makeIcon(card.icon));
        const words = document.createElement('span');
        const name = document.createElement('strong');
        const description = document.createElement('small');
        name.textContent = card.name;
        description.textContent = card.desc;
        words.append(name, description);
        button.append(symbol, words, makeIcon('arrow'));
        button.addEventListener('click', () => {
          audio.unlock();
          sendAction({ type: 'upgrade', id: card.id });
        });
        cards.append(button);
      }
    }
    const summary = get('summary');
    summary.hidden = !result;
    summary.replaceChildren();
    if (result) {
      for (const [name, value] of [['SCORE', game.score], ['DEFEATED', game.kills], ['BEST COMBO', game.bestCombo]]) {
        const tile = document.createElement('div');
        const stat = document.createElement('b');
        const caption = document.createElement('small');
        stat.textContent = number(value);
        caption.textContent = name;
        tile.append(stat, caption);
        summary.append(tile);
      }
    }
    const finalStage = game.stage === STAGES.length - 1;
    proceed.hidden = draft;
    proceed.dataset.action = paused ? 'resume' : won ? (finalStage ? 'title' : 'next_level') : 'restart';
    changeText(proceed, paused ? 'Resume' : won ? (finalStage ? 'Stage select' : 'Next stage') : 'Retry stage');
    retry.hidden = !(paused || won);
    leave.hidden = draft || (won && finalStage);
  }

  function refresh() {
    const phase = game.phase;
    const onTitle = phase === 'title';
    const stage = STAGES[game.stage];
    if (lastPhase !== phase || lastStage !== game.stage) {
      title.hidden = !onTitle;
      hud.hidden = onTitle;
      pause.hidden = phase !== 'playing';
      pause.disabled = phase !== 'playing';
      if (onTitle) {
        label('stage-count', String(game.stage + 1).padStart(2, '0') + ' / ' + STAGES.length);
        label('stage-name', stage.name);
        label('stage-region', stage.region);
        label('stage-hint', stage.hint);
        stageSelect.value = game.stage;
        get('previous').disabled = game.stage === 0;
        get('next').disabled = game.stage === STAGES.length - 1;
      }
      showDialog();
      lastPhase = phase;
      lastStage = game.stage;
    }
    if (onTitle) return;
    const playing = phase === 'playing';
    const wave = game.wave + 1;
    label('battle-stage', stage.name);
    label('wave', 'Wave ' + wave + ' / ' + stage.waves.length);
    label('score', number(game.score));
    label('health', game.hp + ' / ' + game.maxHp);
    const gate = get('gate-meter');
    gate.style.transform = 'scaleX(' + game.hp / game.maxHp + ')';
    gate.parentElement.classList.toggle('danger', game.hp < game.maxHp * .35);
    if (previousWave !== wave || game.time < changedAt) {
      previousWave = wave;
      changedAt = game.time;
    }
    label('battle-note', playing && game.time - changedAt < 1.55 ? 'Wave ' + wave + ' incoming'
      : playing && game.comboTime > 0 && game.combo > 2 ? 'Combo ×' + game.combo : '');
    build.disabled = !playing || game.gold < FIELD.buildCost || game.towers.length >= 2;
    pulse.disabled = !playing || game.energy < FIELD.pulseCost || !game.enemies.length;
    pulse.style.setProperty('--charge', Math.min(100, game.energy / FIELD.pulseCost * 100) + '%');
    label('supply', game.towers.length >= 2 ? 'Both sockets built' : game.gold + ' / ' + FIELD.buildCost + ' supply');
    label('charge', pulse.disabled ? Math.floor(game.energy) + ' / ' + FIELD.pulseCost + ' charge' : 'Ready to cast');
    const hint = get('touch-hint');
    hint.hidden = alreadyMoved || game.time > 15;
  }

  function aim(event) {
    const rect = canvas.getBoundingClientRect();
    const target = renderer.worldAt(event.clientX - rect.left, event.clientY - rect.top);
    if (target && sendAction({ type: 'aim', ...target })) alreadyMoved = true;
  }
  canvas.addEventListener('pointerdown', event => {
    if (game.phase !== 'playing' || activePointer !== null || event.button !== 0) return;
    audio.unlock();
    activePointer = event.pointerId;
    canvas.setPointerCapture(activePointer);
    aim(event);
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId === activePointer) aim(event);
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, event => {
      if (event.pointerId === activePointer) activePointer = null;
    });
  }

  const steering = ['ArrowLeft', 'ArrowRight', 'a', 'd'];
  window.addEventListener('keydown', event => {
    if (event.target instanceof HTMLSelectElement || event.ctrlKey || event.altKey || event.metaKey) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (steering.includes(key) && game.phase === 'playing') {
      event.preventDefault();
      audio.unlock();
      pressed.add(key);
      return;
    }
    if (event.repeat) return;
    if (key === 'Escape') sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    if (key === 'q' || (key === ' ' && event.target === document.body)) {
      event.preventDefault();
      audio.unlock();
      sendAction('pulse');
    }
    if (key === 'e') {
      audio.unlock();
      sendAction('build');
    }
    if (game.phase === 'draft' && ['1', '2', '3'].includes(key)) {
      audio.unlock();
      sendAction({ type: 'upgrade', index: Number(key) - 1 });
    }
  });
  window.addEventListener('keyup', ({ key }) => {
    pressed.delete(key.length === 1 ? key.toLowerCase() : key);
    if (game.phase === 'playing' && steering.includes(key) && !pressed.size) sendAction({ type: 'move', x: game.hero.x });
  });
  window.addEventListener('blur', () => pressed.clear());
  document.addEventListener('visibilitychange', () => {
    lastTime = 0;
    if (document.hidden) sendAction('pause');
  });

  function frame(now) {
    requestAnimationFrame(frame);
    const elapsed = lastTime ? (now - lastTime) / 1000 : 0;
    lastTime = now;
    if (document.hidden) return;
    const dt = Math.min(elapsed, .05);
    if (elapsed > 0) fps = fps ? fps * .92 + .08 / elapsed : 1 / elapsed;
    const right = Number(pressed.has('d') || pressed.has('ArrowRight'));
    const left = Number(pressed.has('a') || pressed.has('ArrowLeft'));
    if (right !== left && game.phase === 'playing') {
      sendAction({ type: 'move', x: game.hero.x + (right - left) * 2 });
      alreadyMoved = true;
    }
    if (game.phase === 'playing') game.step(dt);
    for (const event of game.events) audio.play(event.type);
    audio.music(game.phase === 'playing' || game.phase === 'title', game.wave > 0);
    refresh();
    renderer.render(game, dt, prefersQuiet.matches);
  }

  refresh();
  requestAnimationFrame(frame);
  if (location.hash === '#start') sendAction('start');
}
bootstrapGameSdk('hero-guard-td');
