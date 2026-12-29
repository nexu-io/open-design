import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, HEROES, RULES, STAGES, TOWERS } from './config.js';
import { DefenseGame, STAGE_MAPS, atDistance, towerStats } from './game.js';
import { Battlefield, drawAbilityIcon, drawCrest, drawTower } from './renderer.js';
import { KeepAudio } from './audio.js';

const game = new DefenseGame();
const byId = id => document.getElementById(id);
const ui = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), node => [node.id, node]));
const surface = ui.battlefield;
const battlefield = new Battlefield(surface);
const STORAGE_SLOT = 'defense-battle-td:v2';
const progress = loadProgress();
const audio = new KeepAudio(progress.muted);
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const stageNumber = index => String(index + 1).padStart(2, '0');

let noticeUntil = 0;
let lastHud = '';
let renderedPhase;
let renderedSelection = null;
let modalAction = 'resume';

function loadProgress() {
  try {
    const data = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return { best: data?.best ?? {}, muted: data?.muted === true };
  } catch {
    return { best: {}, muted: false };
  }
}

function saveProgress() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress)); } catch { /* Storage is optional in embedded previews. */ }
}

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return { score: game.score, level: game.stageIndex + 1, wave: game.wave, gold: game.gold,
      lives: game.lives, kills: game.kills, towers: game.plots.filter(plot => plot.tower).length,
      tick: game.tick, elapsed: game.elapsed };
  },
  sendAction,
  runSelfTests,
};

function populateStages() {
  ui['stage-select'].replaceChildren(...STAGES.map((stage, index) => {
    const complete = progress.best[index] ? ' • Cleared' : '';
    return new Option(`${stageNumber(index)} · ${stage.name}${complete}`, index);
  }));
}

const heroCards = Object.fromEntries(Object.entries(HEROES).map(([kind, spec]) => [
  kind, makeCard(ui['hero-controls'], kind, spec, { type: 'cast', kind }),
]));
const towerCards = Object.fromEntries(Object.entries(TOWERS).map(([kind, spec]) => [
  kind, makeCard(ui['build-controls'], kind, spec, { type: 'build', kind }),
]));
const upgradeCard = makeCard(ui['upgrade-controls'], 'bolt', TOWERS.bolt, { type: 'upgrade' });

function makeCard(container, kind, spec, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'action-card' + (action.type === 'cast' ? '' : ' purchase');
  button.title = spec.role;
  const icon = document.createElement('canvas');
  icon.width = icon.height = 76;
  icon.setAttribute('aria-hidden', 'true');
  const labels = document.createElement('span');
  const name = document.createElement('strong');
  const detail = document.createElement('small');
  name.textContent = spec.name;
  labels.append(name, detail);
  button.append(icon, labels);
  button.addEventListener('click', () => sendAction(action));
  container.append(button);
  updateIcon(icon, kind, action.type === 'cast');
  return { button, name, detail, icon };
}

function updateIcon(canvas, kind, hero, rank = 1) {
  const ctx = canvas.getContext('2d');
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.clearRect(0, 0, 38, 38);
  if (hero) drawAbilityIcon(ctx, kind, 19, 19);
  else drawTower(ctx, 19, 33, { kind, rank, angle: -0.65 }, 0.69);
}

function buildPlotTargets() {
  ui['plot-targets'].replaceChildren(...game.plots.map(({ x, y }, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'plot-target';
    button.style.left = `${x / FIELD.width * 100}%`;
    button.style.top = `${y / FIELD.height * 100}%`;
    button.addEventListener('click', () => sendAction({ type: 'select_plot', plot: index }));
    return button;
  }));
}

function enterStage(index, phase) {
  game.reset(index, phase);
  battlefield.reset();
  ui.notice.hidden = true;
  renderedSelection = null;
  if (phase === 'playing') buildPlotTargets();
  lastHud = '';
  refresh();
  if (phase === 'playing') ui['plot-targets'].firstElementChild?.focus({ preventScroll: true });
}

function sendAction(action) {
  const details = typeof action === 'string' ? { type: action } : action;
  if (!details || typeof details !== 'object') return false;
  const { type, kind } = details;
  const plot = details.plot ?? game.selected;
  const index = details.level === undefined ? game.stageIndex : Number(details.level) - 1;
  if (navigator.userActivation?.isActive) audio.unlock();

  switch (type) {
    case 'start':
      if (game.phase !== 'title' || !STAGES[index]) return false;
      enterStage(index, 'playing');
      return true;
    case 'restart':
      enterStage(game.stageIndex, 'playing');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'victory' || !STAGES[game.stageIndex + 1]) return false;
      enterStage(game.stageIndex + 1, 'playing');
      return true;
    case 'select_level':
      if (game.phase !== 'title' || !STAGES[index]) return false;
      enterStage(index, 'title');
      return true;
    case 'title':
      populateStages();
      enterStage(game.stageIndex, 'title');
      ui.play.focus({ preventScroll: true });
      return true;
    case 'select_plot':
      if (!game.select(plot)) return false;
      break;
    case 'close_plot':
      if (game.phase !== 'playing' || game.selected === null) return false;
      game.selected = null;
      break;
    case 'build':
      if (!game.build(plot, kind)) return false;
      break;
    case 'upgrade':
      if (!game.upgrade(plot)) return false;
      break;
    case 'launch_wave':
      if (!game.launchWave()) return false;
      break;
    case 'cast':
      if (!game.cast(kind)) return false;
      break;
    default:
      return false;
  }
  refresh();
  if (type === 'resume') ui.pause.focus({ preventScroll: true });
  if ((type === 'build' || type === 'upgrade' || type === 'close_plot') && Number.isInteger(plot)) {
    ui['plot-targets'].children[plot]?.focus({ preventScroll: true });
  }
  return true;
}

function refresh() {
  const { phase, stage, stageIndex, wave, waveActive, gold, lives, selected } = game;
  const waits = Object.values(game.cooldowns).map(Math.ceil);
  const key = JSON.stringify([phase, stageIndex, wave, waveActive, gold, lives, selected, game.enemies.length > 0, ...waits]);
  if (key === lastHud) return;
  lastHud = key;
  const title = phase === 'title';
  const playing = phase === 'playing';
  ui['title-screen'].hidden = !title;
  ui.combat.hidden = title;
  ui.combat.inert = !playing;
  ui.modal.hidden = title || playing;

  if (title) {
    ui['stage-select'].value = stageIndex;
    ui['stage-number'].textContent = `STAGE ${stageNumber(stageIndex)} / ${STAGES.length}${progress.best[stageIndex] ? ' · CLEARED' : ''}`;
    ui['stage-name'].textContent = stage.name;
  } else {
    ui['mission-number'].textContent = `STAGE ${stageNumber(stageIndex)}`;
    ui['mission-name'].textContent = stage.name;
    ui.lives.textContent = lives;
    ui.gold.textContent = gold;
    ui['wave-label'].textContent = waveActive ? `Wave ${wave} / ${stage.waves.length}` : wave ? `Wave ${wave} / ${stage.waves.length} cleared` : `${stage.waves.length} waves to defend`;
    if (ui['wave-pips'].childElementCount !== stage.waves.length) {
      ui['wave-pips'].replaceChildren(...stage.waves.map(() => document.createElement('span')));
    }
    Array.from(ui['wave-pips'].children, (pip, number) => {
      pip.className = number < wave ? (waveActive && number === wave - 1 ? 'current' : 'done') : '';
    });
    ui.launch.disabled = waveActive || !playing;
    ui.launch.textContent = waveActive ? (stage.waves[wave - 1].includes('b') ? 'Siege incoming' : 'Under attack') : `Start wave ${Math.min(wave + 1, stage.waves.length)}`;
    updateDock();
  }

  if (renderedPhase !== phase && !title && !playing) {
    updateModal();
    ui['modal-primary'].focus({ preventScroll: true });
  }
  renderedPhase = phase;
}

function updateDock() {
  const index = game.selected;
  const tower = game.plots[index]?.tower;
  const hasPlot = index !== null;
  const { waveActive, wave, gold, enemies } = game;
  ui['hero-controls'].hidden = hasPlot;
  ui['build-controls'].hidden = !hasPlot || !!tower;
  ui['upgrade-controls'].hidden = !tower;
  ui['close-build'].hidden = !hasPlot;

  for (const [kind, { button, detail }] of Object.entries(heroCards)) {
    const seconds = Math.ceil(game.cooldowns[kind]);
    button.disabled = seconds > 0 || !enemies.length;
    detail.textContent = seconds > 0 ? `Ready in ${seconds}s` : HEROES[kind].role;
  }

  if (!hasPlot) {
    ui['dock-title'].textContent = 'Hero powers';
    ui['dock-detail'].textContent = waveActive ? 'Tap a tower to upgrade' : wave ? 'Reinforce before the next wave' : 'Tap a + plot to build';
  } else if (tower) {
    const cost = RULES.upgradeCosts[tower.rank];
    const stats = towerStats(tower.kind, tower.rank);
    ui['dock-title'].textContent = `${stats.name} tower`;
    ui['dock-detail'].textContent = `Rank ${tower.rank} of ${RULES.maxRank}`;
    upgradeCard.button.disabled = !cost || gold < cost;
    upgradeCard.name.textContent = cost ? `Upgrade to rank ${tower.rank + 1}` : 'Fully upgraded';
    upgradeCard.detail.textContent = cost ? `${cost} gold · More damage and range` : stats.role;
    upgradeCard.button.title = stats.role;
    if (renderedSelection !== index) updateIcon(upgradeCard.icon, tower.kind, false, Math.min(tower.rank + 1, RULES.maxRank));
  } else {
    ui['dock-title'].textContent = 'Build a tower';
    ui['dock-detail'].textContent = 'Choose a defense';
    for (const [kind, { button, detail }] of Object.entries(towerCards)) {
      const { cost } = TOWERS[kind];
      button.disabled = gold < cost;
      detail.textContent = `${cost} gold`;
    }
  }
  renderedSelection = index;
  for (const [plotIndex, button] of Array.from(ui['plot-targets'].children).entries()) {
    const placed = game.plots[plotIndex]?.tower;
    button.setAttribute('aria-label', placed
      ? `${TOWERS[placed.kind].name} tower, rank ${placed.rank}, plot ${plotIndex + 1}`
      : `Build on plot ${plotIndex + 1}`);
    button.setAttribute('aria-pressed', String(index === plotIndex));
  }
}

function updateModal() {
  const { phase, stage, stageIndex, score, lives, kills } = game;
  let primaryLabel;
  ui['modal-restart'].hidden = phase === 'gameover';
  ui['back-title'].hidden = phase === 'victory' && stageIndex === STAGES.length - 1;
  if (phase === 'paused') {
    ui['modal-label'].textContent = stage.name;
    ui['modal-title'].textContent = 'Paused';
    ui['modal-detail'].textContent = 'Your defenses are holding position.';
    primaryLabel = 'Resume';
    modalAction = 'resume';
  } else if (phase === 'victory') {
    const finalStage = stageIndex === STAGES.length - 1;
    ui['modal-label'].textContent = finalStage ? 'FINAL STAGE CLEARED' : 'STAGE CLEARED';
    ui['modal-title'].textContent = 'Keep secured';
    ui['modal-detail'].textContent = `${score.toLocaleString()} score · ${lives} keep health · ${kills} raiders defeated`;
    primaryLabel = finalStage ? 'Stage select' : 'Next stage';
    modalAction = finalStage ? 'title' : 'next_level';
  } else {
    ui['modal-label'].textContent = stage.name;
    ui['modal-title'].textContent = 'Keep breached';
    ui['modal-detail'].textContent = `${score.toLocaleString()} score · ${kills} raiders defeated`;
    primaryLabel = 'Try again';
    modalAction = 'restart';
  }
  ui['modal-primary'].textContent = primaryLabel;
  ui.sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
}

function report(message, clock) {
  ui.notice.textContent = message;
  ui.notice.hidden = false;
  noticeUntil = clock + 2650;
}

function handleEvents(clock) {
  if (!game.events.length) return;
  const events = game.events.splice(0);
  battlefield.react(events, game.enemies);
  audio.react(events);
  for (const event of events) {
    if (event.type === 'clear') report(`Wave cleared  ·  +${event.bonus} gold`, clock);
    if (event.type === 'wave' && event.boss) report('Siege boss approaching', clock);
    if (event.type === 'win') {
      progress.best[game.stageIndex] = Math.max(game.score, progress.best[game.stageIndex] ?? 0);
      saveProgress();
    }
  }
}

function resize() {
  const { width, height } = surface.getBoundingClientRect();
  const scale = Math.min(2.5, window.devicePixelRatio || 1);
  surface.width = Math.max(1, Math.round(width * scale));
  surface.height = Math.max(1, Math.round(height * scale));
}

function bind(id, type) {
  byId(id).addEventListener('click', () => sendAction(type));
}

bind('play', 'start');
bind('launch', 'launch_wave');
bind('pause', 'pause');
bind('close-build', 'close_plot');
bind('modal-restart', 'restart');
bind('back-title', 'title');
ui['modal-primary'].addEventListener('click', () => sendAction(modalAction));
ui.sound.addEventListener('click', () => {
  progress.muted = !audio.muted;
  audio.setMuted(progress.muted);
  saveProgress();
  updateModal();
});
ui['stage-select'].addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui['stage-select'].value) + 1 }));
for (const [id, offset] of [['previous-stage', -1], ['following-stage', 1]]) {
  ui[id].addEventListener('click', () => sendAction({ type: 'select_level', level: (game.stageIndex + offset + STAGES.length) % STAGES.length + 1 }));
}
surface.addEventListener('click', () => sendAction('close_plot'));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.repeat) {
    if (game.phase === 'playing') sendAction(game.selected === null ? 'pause' : 'close_plot');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key !== 'Tab' || ui.modal.hidden) return;
  const controls = Array.from(ui.modal.querySelectorAll('button:not([hidden])'));
  if (event.shiftKey && document.activeElement === controls[0]) {
    controls.at(-1).focus();
    event.preventDefault();
  } else if (!event.shiftKey && document.activeElement === controls.at(-1)) {
    controls[0].focus();
    event.preventDefault();
  }
});

function runSelfTests() {
  const checks = {};
  function check(name, perform) {
    try {
      const [pass, detail] = perform(new DefenseGame());
      checks[name] = { pass: Boolean(pass), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: String(error) };
    }
  }
  check('stage_routes', () => {
    const valid = STAGES.length === 10 && STAGE_MAPS.every(({ route, plots }, index) =>
      route.length > 400 && atDistance(route, route.length).y > 500 && plots.length >= 8
      && STAGES[index].waves.at(-1).includes('b'));
    return [valid, 'Ten maps have build plots, a keep entrance and a final siege boss.'];
  });
  check('construction', test => {
    test.reset(0);
    const built = test.build(0, 'bolt');
    const paid = test.gold === STAGES[0].gold - TOWERS.bolt.cost;
    const rejected = !test.build(0, 'frost');
    const upgraded = test.upgrade(0);
    return [built && paid && rejected && upgraded && test.plots[0].tower.rank === 2
      && test.gold === STAGES[0].gold - TOWERS.bolt.cost - RULES.upgradeCosts[1],
    'Construction and upgrades charge the correct amount and reject occupied plots.'];
  });
  check('simulation_tick', test => {
    test.update(0.05);
    const titleTick = test.tick;
    test.reset(0);
    test.update(0.05);
    test.phase = 'paused';
    test.update(0.05);
    return [titleTick === 0 && test.tick === 1, 'Simulation ticks advance only during play.'];
  });
  check('wave_and_combat', test => {
    test.reset(0);
    [3, 7, 8].forEach(index => test.build(index, 'bolt'));
    const started = test.launchWave();
    const rejected = !test.launchWave();
    for (let i = 0; i < 1800 && test.waveActive; i++) test.update(0.05);
    return [started && rejected && !test.waveActive && test.kills === 6 && test.lives === RULES.lives,
      `Opening raid cleared with ${test.kills} takedowns and ${test.lives} keep health.`];
  });
  check('hero_cooldowns', test => {
    test.reset(0);
    const rejected = !test.cast('flare');
    test.launchWave();
    test.update(0.25);
    const frozen = test.cast('freeze') && test.enemies[0].frozen === HEROES.freeze.freeze;
    const fired = test.cast('flare');
    return [rejected && frozen && fired && !test.cast('freeze') && test.cooldowns.flare > 0 && test.kills === 1,
      'Powers require targets, freeze or damage raiders and start their own cooldowns.'];
  });
  check('terminal_results', test => {
    test.reset(0);
    test.wave = test.stage.waves.length;
    test.waveActive = true;
    test.spawnIndex = test.stage.waves.at(-1).length;
    test.update(0.05);
    const won = test.phase === 'victory';
    test.reset(0);
    test.launchWave();
    test.update(0.25);
    test.lives = 1;
    test.enemies[0].progress = test.route.length - 0.01;
    test.update(0.05);
    return [won && test.phase === 'gameover' && test.lives === 0, 'The final clear wins, and a breached keep ends the run.'];
  });
  return checks;
}

populateStages();
drawCrest(ui.crest.getContext('2d'));
resize();
new ResizeObserver(resize).observe(surface);
refresh();

let lastFrame = 0;
function frame(clock) {
  const dt = lastFrame ? Math.min(RULES.maxDt, Math.max(0, (clock - lastFrame) / 1000)) : 0;
  lastFrame = clock;
  game.update(dt);
  handleEvents(clock);
  audio.update(game.phase, game.waveActive);
  if (clock >= noticeUntil && !ui.notice.hidden) ui.notice.hidden = true;
  refresh();
  battlefield.paint(game.phase === 'paused' ? 0 : dt, game);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('defense-battle-td');
