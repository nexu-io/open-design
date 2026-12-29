'use strict';

import { bootstrapGameSdk, sdkStorage } from './sdk.js';
(() => {
  const get = id => document.getElementById(id);
  const canvas = get('field');
  const hud = get('hud');
  const controls = get('controls');
  const title = get('title');
  const chapterName = get('chapter');
  const chapterCount = get('chapter-count');
  const level = get('level');
  const score = get('score');
  const best = get('best');
  const health = get('health');
  const healthFill = get('health-fill');
  const callout = get('callout');
  const panel = get('panel');
  const panelLabel = get('panel-label');
  const panelTitle = get('panel-title');
  const panelCopy = get('panel-copy');
  const primary = get('primary');
  const state = SwordGame.create();

  const STORAGE_SLOT = 'open-game.sword-action.best.v2';
  let record = 0;
  let savedRecord = 0;
  let chapter = 0;
  let lastPhase = 'title';
  let pointer = null;
  let priorTime = null;
  let idle = 0;
  const held = new Map();

  try {
    const stored = Number(sdkStorage.getItem(STORAGE_SLOT));
    if (Number.isFinite(stored)) record = Math.max(0, Math.trunc(stored));
  } catch {}
  savedRecord = record;

  const renderer = SwordRenderer.create(canvas);
  const audio = SwordAudio.create();
  const panels = {
    paused: ['ARA', 'Duraklatıldı', 'Kılıcın hazır olduğunda devam et.', 'DEVAM ET', 'resume'],
    clear: ['GEÇİT AÇILDI', 'Bölüm tamam!', 'Bir sonraki dövüşte canın yenilenir.', 'SONRAKİ BÖLÜM', 'next_level'],
    victory: ['ZAFER', 'Son kale düştü!', '', 'YENİDEN OYNA', 'restart'],
    gameover: ['DÜELLO SONA ERDİ', 'Kılıcın düştü', '', 'TEKRAR DENE', 'restart'],
  };

  function showChapter() {
    chapterName.textContent = SWORD.chapters[chapter].name;
    const first = chapter * 3 + 1;
    chapterCount.textContent = 'BÖLGE ' + (chapter + 1) + ' / ' + SWORD.chapters.length + ' · ' + first + '–' + (first + 2);
  }

  function setText(node, value) {
    const text = String(value);
    if (node.textContent !== text) node.textContent = text;
  }

  function refresh() {
    const phase = state.phase;
    record = Math.max(record, state.score);
    if (phase !== 'playing' && record > savedRecord) {
      try { sdkStorage.setItem(STORAGE_SLOT, String(record)); } catch {}
      savedRecord = record;
    }
    hud.hidden = phase === 'title';
    title.hidden = phase !== 'title';
    controls.hidden = phase !== 'playing';
    panel.hidden = !panels[phase];

    if (!hud.hidden) {
      setText(level, state.level + '/' + SWORD.levels.length);
      setText(score, state.score);
      setText(best, record);
      const hp = state.player.hp;
      healthFill.style.width = hp / SWORD.player.health * 100 + '%';
      health.setAttribute('aria-valuenow', hp);
    }

    callout.hidden = phase !== 'playing' || state.notice <= 0;
    if (!callout.hidden) {
      const name = SWORD.chapters[SWORD.levels[state.level - 1].chapter].name;
      setText(callout, (state.level % 5 === 0 ? 'Muhafız savaşı · ' : '') + name);
    }

    if (!panel.hidden) {
      const [label, heading, copy, button] = panels[phase];
      setText(panelLabel, label);
      setText(panelTitle, heading);
      setText(panelCopy, copy || ('Puan ' + state.score + ' · Rekor ' + record));
      setText(primary, button);
    }
    if (lastPhase !== phase) {
      if (phase !== 'playing') {
        held.clear();
        pointer = null;
        state.travel = 0;
      }
      if (!panel.hidden) primary.focus({ preventScroll: true });
      lastPhase = phase;
    }
  }

  function dispatch(command, value) {
    const type = typeof command === 'string' ? command : command?.type ?? command?.action;
    const direction = typeof command === 'object' && command ? command.direction ?? command.value : value;
    const action = { attack: 'slash', tap: 'slash', swipe: 'dash', play: 'start' }[type] ?? type;
    const accepted = SwordGame.action(state, action, action === 'start' ? chapter : direction);
    if (accepted) refresh();
    return accepted;
  }

  window.__omGame = {
    getState: () => SwordGame.publicState(state),
    getStats: () => ({
      score: state.score, bestScore: record, level: state.level, maxLevel: SWORD.levels.length,
      health: state.player?.hp ?? SWORD.player.health, combo: state.combo,
      enemies: state.enemies.filter(enemy => enemy.hp > 0).length,
      tick: state.tick,
    }),
    sendAction: dispatch,
    runSelfTests: SwordGame.selfTests,
  };

  function choose(delta) {
    const count = SWORD.chapters.length;
    chapter = (chapter + delta + count) % count;
    showChapter();
  }
  function use(id, fn) {
    get(id).addEventListener('click', () => { audio.unlock(); fn(); });
  }
  use('previous', () => choose(-1));
  use('next', () => choose(1));
  use('play', () => dispatch('start'));
  use('pause', () => dispatch('pause'));
  use('primary', () => dispatch(panels[state.phase]?.[4]));
  use('home', () => dispatch('home'));

  for (const [id, direction] of [['left', -1], ['right', 1]]) {
    const button = get(id);
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      audio.unlock();
      button.setPointerCapture(event.pointerId);
      held.set(event.pointerId, direction);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, event => held.delete(event.pointerId));
    }
  }
  use('jump', () => dispatch('jump'));
  use('slash', () => dispatch('slash'));

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    audio.unlock();
    if (state.phase === 'title') {
      dispatch('start');
      return;
    }
    if (state.phase !== 'playing') return;
    canvas.setPointerCapture(event.pointerId);
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, consumed: false };
  });

  function gesture(event, released) {
    if (!pointer || event.pointerId !== pointer.id || pointer.consumed) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    const threshold = Math.max(13, canvas.clientWidth * .051);
    if (Math.max(Math.abs(dx), Math.abs(dy)) >= threshold) {
      pointer.consumed = true;
      if (Math.abs(dx) >= Math.abs(dy)) dispatch('dash', Math.sign(dx));
      else if (dy < 0) dispatch('jump');
      else dispatch('slash');
    } else if (released) {
      const bounds = canvas.getBoundingClientRect();
      const x = (event.clientX - bounds.left) * SWORD.arena.width / bounds.width;
      if (Math.abs(x - state.player.x) > 12) state.player.face = Math.sign(x - state.player.x);
      dispatch('slash');
    }
  }

  canvas.addEventListener('pointermove', event => gesture(event, false));
  canvas.addEventListener('pointerup', event => {
    gesture(event, true);
    if (pointer?.id === event.pointerId) pointer = null;
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, event => { if (pointer?.id === event.pointerId) pointer = null; });
  }

  const directions = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 };
  const keys = { ArrowUp: 'jump', KeyW: 'jump', Space: 'slash', KeyX: 'slash', ShiftLeft: 'dash', ShiftRight: 'dash' };

  window.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.code === 'Escape' && ['paused', 'playing'].includes(state.phase)) {
      if (!event.repeat) dispatch(state.phase === 'paused' ? 'resume' : 'pause');
    } else if (state.phase === 'playing' && (directions[event.code] || keys[event.code])) {
      if (event.code === 'Space' && event.target instanceof HTMLButtonElement) return;
      event.preventDefault();
      audio.unlock();
      if (event.repeat) return;
      if (directions[event.code]) held.set(event.code, directions[event.code]);
      else dispatch(keys[event.code]);
    }
  });
  window.addEventListener('keyup', event => held.delete(event.code));

  function interrupt() {
    held.clear();
    pointer = null;
    if (state.phase === 'playing') dispatch('pause');
  }
  window.addEventListener('blur', interrupt);
  document.addEventListener('visibilitychange', () => { if (document.hidden) interrupt(); });
  window.addEventListener('pagehide', () => {
    try { sdkStorage.setItem(STORAGE_SLOT, String(record)); } catch {}
  });

  function frame(timestamp) {
    const dt = Math.max(0, Math.min(1 / 30, priorTime === null ? 0 : (timestamp - priorTime) / 1000));
    priorTime = timestamp;
    idle += dt;
    const move = held.size ? Array.from(held.values()).at(-1) : state.travel;
    SwordGame.step(state, dt, { move });
    for (const event of state.events) {
      renderer.feed(event);
      audio.play(event.kind);
    }
    state.events.length = 0;
    refresh();
    renderer.render(state, idle, dt, chapter);
    requestAnimationFrame(frame);
  }

  showChapter();
  health.setAttribute('aria-valuemax', SWORD.player.health);
  refresh();
  requestAnimationFrame(frame);
})();
bootstrapGameSdk('d8i0gq4ce6kc739mbsv0-sv');
