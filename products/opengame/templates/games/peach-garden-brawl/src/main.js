import { bootstrapGameSdk } from './sdk.js';
import { ALLIES, FIELD, RULES, STAGES, allySlots } from './config.js';
import { Game, PHASES, runSelfTests } from './game.js';
import { Renderer, paintPortrait } from './renderer.js';
import { GardenAudio } from './audio.js';

const game = new Game();
const audio = new GardenAudio();
const el = id => document.getElementById(id);

function getState() {
  const phase = PHASES[game.phase];
  const leader = game.allies.find(unit => unit.id === 'liu' && unit.hp > 0) || game.allies.find(unit => unit.hp > 0);
  const live = game.phase !== 'title' && leader;
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: live ? leader.x : 0, z: live ? leader.y : 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score, level: game.level + 1, tick: game.tick, elapsed: game.elapsed,
    combo: game.comboTime > 0 ? game.combo : 0, bestCombo: game.bestCombo, ultimates: game.ultimates,
    defeated: game.defeated, allies: game.allies.filter(unit => unit.hp > 0).length,
    enemies: game.enemies.filter(unit => unit.hp > 0).length,
  };
}

window.__omGame = Object.freeze({ getState, getStats, sendAction, runSelfTests });

const root = el('game');
const renderer = new Renderer(el('field'));
const roster = el('roster');
const selector = el('stage');
const rosterButtons = new Map();
const slots = [];
let lastPhase = '';
let lastRoster = '';
let lastDialogFocus = null;
let hudAt = 0;

for (const [index, stage] of STAGES.entries()) {
  selector.add(new Option(String(index + 1).padStart(2, '0') + ' · ' + stage.title, index));
}
for (const [index, point] of allySlots.entries()) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'slot';
  button.dataset.action = 'place';
  button.dataset.slot = index;
  button.style.left = 100 * point.x / FIELD.width + '%';
  button.style.top = 100 * (point.y + 9) / FIELD.height + '%';
  const plus = document.createElement('b');
  plus.textContent = '+';
  plus.setAttribute('aria-hidden', 'true');
  const name = document.createElement('span');
  button.append(plus, name);
  el('slots').append(button);
  slots.push({ button, plus, name });
}

function buildRoster(formation) {
  const ids = formation ? Object.keys(ALLIES) : game.allies.map(unit => unit.id);
  const signature = (formation ? 'formation:' : 'battle:') + ids.join(',');
  if (signature === lastRoster) return;
  lastRoster = signature;
  roster.replaceChildren();
  rosterButtons.clear();
  roster.dataset.battle = String(!formation);
  roster.style.setProperty('--heroes', ids.length);
  for (const id of ids) {
    const hero = ALLIES[id];
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hero';
    button.dataset.action = formation ? 'select_hero' : 'ultimate';
    button.dataset.hero = id;
    button.title = hero.skill + ' · ' + hero.hint;
    const portrait = document.createElement('canvas');
    portrait.width = 108;
    portrait.height = 83;
    portrait.setAttribute('aria-hidden', 'true');
    paintPortrait(portrait, id);
    const name = document.createElement('strong');
    name.textContent = hero.name;
    const status = document.createElement('small');
    const rage = document.createElement('span');
    const fill = document.createElement('i');
    rage.className = 'rage';
    rage.setAttribute('aria-hidden', 'true');
    rage.append(fill);
    button.append(portrait, name, status);
    if (!formation) button.append(rage);
    roster.append(button);
    rosterButtons.set(id, { button, status, fill });
  }
}

function updateCommand(formation) {
  buildRoster(formation);
  for (const [id, { button, status, fill }] of rosterButtons) {
    const hero = ALLIES[id];
    if (formation) {
      button.setAttribute('aria-pressed', String(game.selected === id));
      button.setAttribute('aria-label', hero.name + ', ' + hero.role + ', ' + hero.skill);
      status.textContent = hero.role;
    } else {
      const unit = game.allies.find(ally => ally.id === id);
      const ready = unit.hp > 0 && unit.rage >= RULES.maxRage && unit.stun <= 0;
      button.disabled = unit.hp <= 0;
      button.dataset.ready = String(ready);
      button.dataset.fallen = String(unit.hp <= 0);
      const label = unit.hp <= 0 ? 'Fallen' : ready ? 'Cast ultimate' : Math.floor(unit.rage) + '% rage';
      status.textContent = label;
      button.setAttribute('aria-label', hero.name + ', ' + hero.skill + ', ' + label);
      fill.style.transform = 'scaleX(' + unit.rage / RULES.maxRage + ')';
    }
  }
  el('command-tag').textContent = formation ? 'FORMATION' : 'TACTICAL COMMAND';
  el('command-title').textContent = formation ? 'Assemble your squad' : 'Hero ultimates';
  const ready = game.allies.filter(unit => unit.hp > 0 && unit.rage >= RULES.maxRage && unit.stun <= 0).length;
  el('command-count').textContent = formation ? game.formation.filter(Boolean).length + ' / ' + RULES.squadSize : ready + ' READY';
  el('deploy').hidden = !formation;
  el('deploy').disabled = !game.formation.some(Boolean);
  if (!formation) {
    el('instruction').textContent = game.ultimates ? 'Chain a different hero’s ultimate before the combo timer runs out.' : game.stage.note;
    return;
  }
  const selected = ALLIES[game.selected];
  el('instruction').textContent = selected.name + ' · ' + selected.hint;
  slots.forEach(({ button, plus, name }, index) => {
    const id = game.formation[index];
    button.dataset.filled = String(Boolean(id));
    button.dataset.selected = String(id === game.selected);
    button.setAttribute('aria-label', (index < 3 ? 'Front' : 'Back') + ' slot ' + (index % 3 + 1) + ', ' + (id ? ALLIES[id].name : 'empty'));
    plus.hidden = Boolean(id);
    name.textContent = id ? ALLIES[id].name : '';
  });
}

function updateBattleHud() {
  el('clock').textContent = Math.ceil(RULES.roundTime - game.elapsed) + 's';
  el('score').textContent = game.score.toLocaleString('en-US');
  const callout = el('battle-callout');
  callout.hidden = game.phase !== 'playing' || (!game.caster && game.comboTime <= 0);
  if (callout.hidden) return;
  const threat = Boolean(game.caster);
  callout.dataset.kind = threat ? 'threat' : 'combo';
  el('callout-text').textContent = threat ? game.caster.data.name + ' is charging' : 'Oath combo ×' + game.combo;
  el('callout-meter').style.transform = 'scaleX(' + (threat ? game.castTime / 1.65 : game.comboTime / RULES.comboWindow) + ')';
}

function updateModal() {
  const paused = game.phase === 'paused', won = game.phase === 'victory';
  const open = paused || won || game.phase === 'gameover';
  el('modal-layer').hidden = !open;
  el('command').inert = open;
  root.querySelector('.topbar').inert = open;
  if (!open) return;
  const final = game.level === STAGES.length - 1;
  el('modal-seal').textContent = paused ? '休' : won ? '勝' : '敗';
  el('modal-kicker').textContent = game.stage.title.toUpperCase();
  el('modal-title').textContent = paused ? 'Battle paused' : won ? (final ? 'The garden stands' : 'Victory') : 'Squad defeated';
  el('modal-detail').textContent = paused ? 'Your battle will resume where you left off.' :
    'Score ' + game.score.toLocaleString('en-US') + '  ·  Best combo ×' + game.bestCombo;
  const primary = el('modal-primary');
  primary.dataset.action = paused ? 'resume' : won && !final ? 'next_level' : 'restart';
  primary.textContent = paused ? 'Resume battle' : won && !final ? 'Next stage' : 'Replay stage';
  el('modal-retry').hidden = paused;
}

function sync() {
  const { phase, stage } = game;
  const title = phase === 'title', formation = phase === 'formation';
  root.dataset.phase = phase;
  el('title').hidden = !title;
  el('battle-top').hidden = title;
  el('formation').hidden = !formation;
  el('command').hidden = title;
  el('battle-metrics').hidden = title || formation;
  el('back').hidden = !formation;
  el('pause').hidden = phase !== 'playing';
  selector.value = game.level;
  el('title-rank').textContent = stage.rank;
  el('chapter').textContent = 'STAGE ' + String(game.level + 1).padStart(2, '0') + ' / ' + STAGES.length;
  el('stage-name').textContent = stage.title;
  el('rival').textContent = stage.rival;
  if (!title) updateCommand(formation);
  updateBattleHud();
  if (phase !== lastPhase) {
    const wasOpen = ['paused', 'victory', 'gameover'].includes(lastPhase);
    const open = ['paused', 'victory', 'gameover'].includes(phase);
    if (open && !wasOpen) lastDialogFocus = document.activeElement;
    updateModal();
    if (open) el('modal-primary').focus({ preventScroll: true });
    else if (wasOpen && phase === 'playing' && lastDialogFocus === el('pause')) el('pause').focus({ preventScroll: true });
    lastPhase = phase;
  }
}

function flushEvents() {
  for (const event of game.drainEvents()) {
    renderer.event(event);
    audio.play(event.kind, event);
  }
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action) return false;
  let accepted;
  switch (action.type) {
    case 'start':
      if (game.phase === 'playing' || game.phase === 'paused') return false;
      accepted = game.start();
      break;
    case 'restart': accepted = game.start(); break;
    case 'setup':
    case 'retry_setup': accepted = game.setup(); break;
    case 'next_level': accepted = game.next(); break;
    case 'select_stage': accepted = game.selectStage(action.level - 1); break;
    case 'select_hero': accepted = game.selectHero(action.hero ?? action.id); break;
    case 'place':
      accepted = game.place(action.slot, Object.hasOwn(action, 'hero') ? action.hero : action.id);
      if (!accepted && game.phase === 'formation') el('instruction').textContent = 'Choose an occupied slot to replace a hero.';
      break;
    case 'ultimate': accepted = game.ultimate(action.hero ?? action.id ?? game.allies[action.slot]?.id); break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      accepted = true;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      accepted = true;
      break;
    case 'title':
      game.phase = 'title';
      game.resetBattle();
      accepted = true;
      break;
    case 'sound': {
      const muted = audio.toggle();
      el('sound').setAttribute('aria-pressed', String(muted));
      el('sound').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
      return true;
    }
    default: return false;
  }
  if (!accepted) return false;
  if (['start', 'restart', 'setup', 'retry_setup', 'next_level', 'title'].includes(action.type)) renderer.clear();
  if (['setup', 'select_hero', 'place', 'select_stage'].includes(action.type)) audio.play('select');
  flushEvents();
  sync();
  return true;
}

root.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const { action, hero, slot } = button.dataset;
  if (action !== 'sound') audio.unlock();
  const accepted = sendAction({ type: action, ...(hero ? { hero } : {}), slot: Number(slot) });
  if (!accepted) return;
  if (['setup', 'retry_setup', 'next_level'].includes(action)) roster.querySelector('button[aria-pressed="true"]')?.focus({ preventScroll: true });
  if (action === 'title') root.querySelector('.play').focus({ preventScroll: true });
});

selector.addEventListener('change', () => {
  audio.unlock();
  sendAction({ type: 'select_stage', level: Number(selector.value) + 1 });
});

document.addEventListener('keydown', event => {
  if (event.key === 'Tab' && !el('modal-layer').hidden) {
    const choices = [...el('modal-layer').querySelectorAll('button:not([hidden])')];
    if (event.shiftKey && document.activeElement === choices[0]) {
      event.preventDefault();
      choices.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === choices.at(-1)) {
      event.preventDefault();
      choices[0].focus();
    }
  }
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    else if (game.phase === 'formation') sendAction('title');
  }
  if (game.phase === 'playing' && /^[123]$/.test(event.key) && !event.repeat) {
    audio.unlock();
    sendAction({ type: 'ultimate', slot: Number(event.key) - 1 });
  }
});

new ResizeObserver(() => renderer.resize()).observe(root);
sync();
renderer.render(game, 0);
let previous = 0;
function frame(now) {
  const dt = previous ? Math.min(RULES.maxStep, Math.max(0, (now - previous) / 1000)) : 0;
  previous = now;
  if (game.phase === 'playing') game.update(dt);
  flushEvents();
  if (game.phase !== lastPhase || (game.phase === 'playing' && now >= hudAt)) {
    sync();
    hudAt = now + 83;
  }
  renderer.render(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('peach-garden-brawl');
