import { bootstrapGameSdk } from './sdk.js';
(() => {
  'use strict';

  const { Game, Renderer, BattleAudio, stages, tuning } = Kingdoms;
  const game = new Game();
  const get = id => document.getElementById(id);
  const shell = get('game');
  const canvas = get('field');
  const renderer = new Renderer(canvas);
  const audio = new BattleAudio();
  const select = get('stage-select');
  const skill = document.querySelector('[data-command="skill"]');
  const rally = document.querySelector('[data-command="rally"]');
  const held = new Map();
  const taps = new Map();
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const bindings = {
    ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
    ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
    KeyJ: 'attack', Space: 'attack', KeyK: 'skill', KeyL: 'rally', Escape: 'pause', KeyP: 'pause',
  };
  const direction = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
  const numeric = value => Number.isFinite(value) ? value : 0;
  let lastPhase;
  let lastTime;
  let screenTime = 0;

  function stageLabel(index) {
    return String(index + 1).padStart(2, '0') + ' · ' + stages[index].name;
  }

  for (const [index] of stages.entries()) select.add(new Option(stageLabel(index), index));

  const textNodes = new Map();
  for (const id of ['stage-note', 'chapter', 'battle', 'enemies', 'score', 'legion', 'skill-status', 'rally-status', 'modal-stage', 'modal-title', 'modal-summary', 'modal-primary']) {
    textNodes.set(id, get(id));
  }
  function write(id, value) {
    const node = textNodes.get(id);
    const text = String(value);
    if (node.textContent !== text) node.textContent = text;
  }

  function setStage() {
    select.value = game.level;
    write('stage-note', game.stage.briefing);
  }

  function drain() {
    const events = game.events.splice(0);
    renderer.events(events);
    if (motion.matches) renderer.shake = 0;
    audio.play(events);
  }

  function updateHud() {
    if (game.phase === 'title') return;
    const { hero } = game;
    const hp = Math.round(hero.hp / hero.maxHp * 100);
    const health = get('health');
    if (health.getAttribute('aria-valuenow') !== String(hp)) {
      health.setAttribute('aria-valuenow', hp);
      health.firstElementChild.style.width = hp + '%';
    }
    write('chapter', 'BATTLE ' + String(game.level + 1).padStart(2, '0') + ' / ' + stages.length);
    write('battle', game.stage.name);
    write('enemies', 'Wave ' + (game.wave + 1) + '/' + game.stage.waves.length + ' · ' + game.enemies.filter(enemy => enemy.hp > 0).length + ' remaining');
    write('score', game.score.toLocaleString('en'));
    write('legion', game.allies.filter(ally => ally.hp > 0).length + ' guards' + (game.inspired > 0 ? ' · rallied' : ''));
    write('skill-status', game.sweep > 0 ? Math.ceil(game.sweep) + 's' : 'K');
    write('rally-status', game.rally > 0 ? Math.ceil(game.rally) + 's' : 'L');
    skill.setAttribute('aria-disabled', String(game.sweep > 0));
    rally.setAttribute('aria-disabled', String(game.rally > 0));
  }

  function clearInput() {
    held.clear();
    taps.clear();
    for (const button of document.querySelectorAll('.controls .active')) button.classList.remove('active');
  }

  function updatePhase() {
    if (lastPhase === game.phase) return;
    const previous = lastPhase;
    lastPhase = game.phase;
    shell.dataset.phase = game.phase;
    const title = game.phase === 'title';
    const playing = game.phase === 'playing';
    get('title-screen').hidden = !title;
    get('hud').hidden = title;
    get('controls').hidden = !playing;
    get('tools').hidden = !playing;
    get('modal').hidden = title || playing;
    if (!playing) clearInput();
    if (title) {
      setStage();
      if (previous) get('play').focus();
      return;
    }
    if (playing) {
      if (previous === 'paused' && document.activeElement === document.body) get('pause').focus();
      return;
    }
    const paused = game.phase === 'paused';
    const won = game.phase === 'victory';
    const final = won && game.level === stages.length - 1;
    write('modal-stage', game.stage.region + ' · ' + game.stage.name.toUpperCase());
    write('modal-title', paused ? 'Battle paused' : final ? 'Campaign won' : won ? 'Battle won' : 'Battle lost');
    write('modal-summary', paused ? 'Resume whenever you’re ready.' : game.kills + ' defeated · ' + game.score.toLocaleString('en') + ' points');
    write('modal-primary', paused ? 'Resume' : final ? 'Choose battlefield' : won ? 'Next battle' : 'Try again');
    get('modal-primary').dataset.action = paused ? 'resume' : final ? 'title' : won ? 'next_level' : 'restart';
    get('campaign').hidden = final;
    get('retry').hidden = game.phase === 'gameover';
    get('modal-primary').focus();
  }

  function sendAction(action) {
    const details = action && typeof action === 'object' ? action : {};
    let type = typeof action === 'string' ? action : details.type || details.action;
    if (typeof type !== 'string') return false;
    type = ({ strike: 'attack', sweep: 'skill', charge: 'rally' })[type] || type;
    if (game.phase === 'playing' && (type === 'move' || Object.hasOwn(direction, type))) {
      const vector = direction[type] || [numeric(details.x ?? details.dx), numeric(details.z ?? details.dz ?? details.y ?? details.dy)];
      taps.set('bridge', { x: vector[0], z: vector[1], ttl: 0.15 });
      return true;
    }
    const accepted = game.action(type, Number.isInteger(details.level) ? details.level - 1 : game.level);
    if (!accepted) return false;
    if (type === 'start' || type === 'restart' || type === 'next_level' || type === 'title') {
      clearInput();
      renderer.reset();
      setStage();
    }
    drain();
    updatePhase();
    updateHud();
    return true;
  }

  function getState() {
    const phase = ({ title: 'ready', victory: 'win', gameover: 'loss' })[game.phase] || game.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.hero?.x ?? 0, z: game.hero?.z ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function getStats() {
    return {
      score: game.score, level: game.level + 1, wave: (game.wave ?? -1) + 1,
      tick: game.tick, health: game.hero?.hp ?? 0, kills: game.kills ?? 0,
      guards: game.allies.filter(ally => ally.hp > 0).length, combo: game.combo ?? 0,
    };
  }

  function runSelfTests() {
    // Exercise separate simulations so a live game keeps its state and input.
    const fresh = (level = 0) => {
      const trial = new Game();
      trial.start(level);
      return trial;
    };
    const check = (detail, test) => {
      try { return { pass: Boolean(test()), detail }; }
      catch (error) { return { pass: false, detail: detail + ' — ' + error.message }; }
    };
    return {
      campaign: check('All ten battlefields have valid formations and can start.', () => stages.length === 10 && stages.every((stage, i) => fresh(i).enemies.every(enemy => enemy.hp > 0) && stage.waves.length >= 2)),
      clock: check('Only live simulation steps advance the clock and move the hero.', () => {
        const trial = fresh(), x = trial.hero.x;
        trial.step(1, { x: 1 });
        trial.action('pause');
        trial.step(1, { x: 1 });
        return trial.tick === 1 && trial.hero.x > x && trial.time === tuning.maxDt && trial.action('resume');
      }),
      strikeChain: check('Three strikes chain and award points on a defeat.', () => {
        const trial = fresh();
        const enemy = trial.enemies[0];
        enemy.x = trial.hero.x + 65;
        enemy.z = trial.hero.z;
        enemy.hp = 90;
        for (let i = 0; i < 3; i++) {
          trial.hero.cooldown = 0;
          trial.action('attack');
        }
        return trial.combo === 3 && enemy.hp === 0 && trial.score > 0 && trial.kills === 1;
      }),
      sweep: check('A sweep hits on both sides and enforces a cooldown.', () => {
        const trial = fresh();
        for (const [i, enemy] of trial.enemies.entries()) {
          enemy.x = trial.hero.x + (i % 2 ? -62 : 62);
          enemy.z = trial.hero.z;
        }
        return trial.action('skill') && !trial.action('skill') && trial.enemies.every(enemy => enemy.hp === 0);
      }),
      rally: check('Rally reinforces and heals the guard before its cooldown.', () => {
        const trial = fresh();
        trial.allies[0].hp = 10;
        return trial.action('rally') && trial.allies.length === 5 && trial.allies[0].hp === 30 && !trial.action('rally');
      }),
      outcomes: check('Defeat, victory, carryover score and restart resolve correctly.', () => {
        const trial = fresh();
        trial.hero.hp = 0;
        trial.step(0.02);
        if (trial.phase !== 'gameover' || !trial.action('restart')) return false;
        trial.wave = trial.stage.waves.length - 1;
        trial.enemies.length = 0;
        trial.step(0.02);
        const score = trial.score;
        return trial.phase === 'victory' && trial.action('next_level') && trial.level === 1 && trial.score === score && trial.tick === 0;
      }),
      bridge: check('The bridge exposes a connected player and read-only numeric stats.', () => {
        const state = getState(), before = getStats(), after = getStats();
        return state.selfId === 'player-1' && state.players[state.selfId].connected
          && Object.values(before).every(Number.isFinite) && before.tick === after.tick;
      }),
    };
  }

  window.__omGame = { getState, getStats, sendAction, runSelfTests };

  function hold(source, intent) {
    held.set(source, intent);
    if (intent === 'attack') sendAction('attack');
    else {
      const [x, z] = direction[intent];
      taps.set(source, { x, z, ttl: 0.035 });
    }
  }

  window.addEventListener('keydown', event => {
    const intent = bindings[event.code];
    if (!intent || event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLSelectElement) return;
    if (intent === 'pause' && (game.phase === 'playing' || game.phase === 'paused')) {
      event.preventDefault();
      if (!event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
      return;
    }
    if (game.phase !== 'playing' || (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
    event.preventDefault();
    if (event.repeat) return;
    audio.unlock();
    if (direction[intent] || intent === 'attack') hold(event.code, intent);
    else sendAction(intent);
  });
  window.addEventListener('keyup', event => held.delete(event.code));
  window.addEventListener('blur', clearInput);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.phase === 'playing') sendAction('pause');
  });

  for (const button of document.querySelectorAll('[data-hold]')) {
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0 || game.phase !== 'playing') return;
      event.preventDefault();
      audio.unlock();
      button.setPointerCapture(event.pointerId);
      hold(event.pointerId, button.dataset.hold);
      button.classList.add('active');
    });
    const release = event => {
      held.delete(event.pointerId);
      if (![...held.values()].includes(button.dataset.hold)) button.classList.remove('active');
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, release);
    button.addEventListener('click', event => {
      if (event.detail === 0) {
        audio.unlock();
        sendAction(button.dataset.hold);
      }
    });
  }

  for (const button of [skill, rally]) button.addEventListener('click', () => {
    audio.unlock();
    sendAction(button.dataset.command);
  });
  select.addEventListener('change', () => {
    game.level = Number(select.value);
    setStage();
  });
  get('play').addEventListener('click', () => {
    audio.unlock();
    sendAction('start');
  });
  get('mute').addEventListener('click', event => {
    const muted = audio.toggle();
    event.currentTarget.textContent = muted ? 'Sound off' : 'Sound on';
    event.currentTarget.setAttribute('aria-pressed', String(muted));
  });
  get('pause').addEventListener('click', () => sendAction('pause'));
  get('retry').addEventListener('click', () => sendAction('restart'));
  get('campaign').addEventListener('click', () => sendAction('title'));
  get('modal-primary').addEventListener('click', event => sendAction(event.currentTarget.dataset.action));

  function stepInput(dt) {
    let x = 0, z = 0, attack = false;
    for (const intent of new Set(held.values())) {
      if (intent === 'attack') attack = true;
      else {
        x += direction[intent][0];
        z += direction[intent][1];
      }
    }
    for (const [source, tap] of taps) {
      if (!held.has(source)) {
        x += tap.x;
        z += tap.z;
      }
      tap.ttl -= dt;
      if (tap.ttl <= 0) taps.delete(source);
    }
    return { x, z, attack };
  }

  function frame(timestamp) {
    const dt = lastTime === undefined ? 0 : Math.max(0, Math.min((timestamp - lastTime) / 1000, tuning.maxDt));
    lastTime = timestamp;
    if (!motion.matches && game.phase !== 'paused') screenTime += dt;
    if (game.phase === 'playing') {
      game.step(dt, stepInput(dt));
      drain();
      updatePhase();
      updateHud();
    }
    renderer.render(game, screenTime, game.phase === 'paused' ? 0 : dt);
    requestAnimationFrame(frame);
  }

  updatePhase();
  requestAnimationFrame(frame);
})();
bootstrapGameSdk('stickman-3kingdoms');
