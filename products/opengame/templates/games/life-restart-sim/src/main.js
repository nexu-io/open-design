import { bootstrapGameSdk } from './sdk.js';
import { ART, ATTRIBUTES, RULES, STAGES, TALENTS } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const screen = document.querySelector('#screen');
const canvas = document.querySelector('#world');
const pauseControl = document.querySelector('#pause');
const announcement = document.querySelector('#announcement');
const footerName = document.querySelector('.footer-name');
const audio = createAudio();

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction: act,
  runSelfTests,
};

const renderer = createRenderer(canvas, window.matchMedia('(prefers-reduced-motion: reduce)'));
const heading = (label, title, subtitle) => `
  <header class="panel-head">
    <p class="eyebrow">${label}</p>
    <h2 tabindex="-1">${title}</h2>
    ${subtitle ? `<p class="subtle">${subtitle}</p>` : ''}
  </header>`;
const button = (label, action, kind = 'primary', disabled = false) =>
  `<button type="button" class="${kind}" data-action="${action}" ${disabled ? 'disabled' : ''}>${label}</button>`;
const arrow = '<span class="arrow" aria-hidden="true">→</span>';
const stageNumber = index => String(index + 1).padStart(2, '0');
const glyph = stat => `<span class="glyph" data-icon="${stat.icon}" aria-hidden="true"></span>`;

function title(state, stage) {
  return `
    <header class="title-copy">
      <h1>Life Restart<br><span>Sim</span></h1>
      <p class="title-intro">Draw strange talents and see how far one life can go.</p>
    </header>
    <div class="hero-space" data-art aria-hidden="true"></div>
    <div class="title-controls">
      <div class="stage-picker">
        <label for="scenario">Choose a scenario</label>
        <select id="scenario">
          ${STAGES.map((item, index) => `<option value="${index}" ${state.level === index ? 'selected' : ''}>${item.name}</option>`).join('')}
        </select>
        <span class="stage-count" id="stage-count">${stageNumber(state.level)} / ${STAGES.length}</span>
        <p class="stage-goal" id="stage-goal">${stage.goal}</p>
      </div>
      ${button(`Play ${arrow}`, 'start')}
    </div>`;
}

function talents(state) {
  const drawn = state.offers.length > 0;
  return `
    ${heading('Setup · Talents', 'Draw your talents', drawn
      ? `Choose ${RULES.picks} to keep. ${state.chosen.length} of ${RULES.picks} selected.`
      : 'Your draw reveals three talents. Keep two for this life.')}
    ${drawn ? `<div class="list">${state.offers.map(index => {
      const [name, description, attribute, bonus] = TALENTS[index];
      const stat = ATTRIBUTES[attribute];
      const picked = state.chosen.includes(index);
      return `<button type="button" class="talent" data-action="choose_talent" data-index="${index}"
        aria-pressed="${picked}" style="--stat:${stat.color}">
        ${glyph(stat)}<strong>${name}</strong><span class="bonus">+${bonus} ${stat.short}</span><small>${description}</small>
      </button>`;
    }).join('')}</div><div class="life-art" data-art aria-hidden="true"></div>` : '<div class="draw-space" data-art aria-hidden="true"></div>'}
    <div class="actions">
      ${drawn
        ? button(`Keep talents ${arrow}`, 'lock_talents', 'primary', state.chosen.length !== RULES.picks) +
          button(`Redraw · ${state.rerolls} left`, 'draw', 'secondary', !state.rerolls)
        : button(`Draw talents ${arrow}`, 'draw')}
    </div>`;
}

function attributes(state, stage) {
  const bonuses = ATTRIBUTES.map((_, attribute) => state.chosen.reduce((sum, index) => (
    sum + (TALENTS[index][2] === attribute ? TALENTS[index][3] : 0)
  ), 0));
  return `
    ${heading('Setup · Attributes', 'Build your character', `Aim for ${stage.gate} ${ATTRIBUTES[stage.focus].name} by the turning point. Talents and events can raise it.`)}
    <div class="points"><span>Points remaining</span><strong>${state.points} / ${RULES.points}</strong></div>
    <div class="list">${ATTRIBUTES.map((stat, index) => {
      const value = state.allocation[index];
      return `<div class="attribute" style="--stat:${stat.color}">
        ${glyph(stat)}
        <span class="attribute-name">${stat.name}${bonuses[index] ? `<small>+${bonuses[index]} from talent</small>` : ''}</span>
        <button type="button" class="secondary adjust" data-action="allocate" data-index="${index}" data-amount="-1" aria-label="Decrease ${stat.name}" ${value ? '' : 'disabled'}>−</button>
        <span class="stat-value" aria-label="${stat.name} assigned">${value}</span>
        <button type="button" class="secondary adjust" data-action="allocate" data-index="${index}" data-amount="1" aria-label="Increase ${stat.name}" ${state.points && value < RULES.statCap ? '' : 'disabled'}>+</button>
      </div>`;
    }).join('')}</div>
    <div class="life-art build-art" data-art aria-hidden="true"></div>
    <div class="actions">
      ${button(`Begin life ${arrow}`, 'begin_life', 'primary', Boolean(state.points))}
      ${button('Auto-assign remaining points', 'auto_allocate', 'secondary', !state.points)}
    </div>`;
}

function eventCard(event) {
  const detail = event.growth !== undefined ? ` · +1 ${ATTRIBUTES[event.growth].name}` : '';
  const turningPoint = event.special ? ` · ${event.good ? 'Breakthrough' : 'Setback'}` : '';
  return `<article class="event">
    <p class="eyebrow">${event.special ? 'Turning point' : `Age ${event.age}`}</p>
    <h3>${event.title}</h3>
    <p class="subtle">${event.story}</p>
    <p class="changes">+${event.points} legacy${detail}${turningPoint}</p>
  </article>`;
}

function life(state, stage) {
  const [latest, ...earlier] = state.history;
  return `
    <div class="meta">
      <div><p class="eyebrow">${stage.name}</p><h2 tabindex="-1">Age ${state.age}</h2></div>
      <p class="score"><strong>${state.score} / ${stage.target}</strong>Legacy goal</p>
      <progress value="${state.year}" max="${stage.years}" aria-label="Years played"></progress>
    </div>
    <div class="stat-strip">${ATTRIBUTES.map((stat, index) => `<div class="stat-chip" style="--stat:${stat.color}" aria-label="${stat.name} ${state.stats[index]}">${stat.short} <strong>${state.stats[index]}</strong></div>`).join('')}</div>
    <div class="life-art" data-art aria-hidden="true"></div>
    ${latest ? eventCard(latest) : `<article class="event"><p class="eyebrow">A new timeline</p><h3>${stage.name}</h3><p class="subtle">${stage.goal}</p></article>`}
    ${earlier.length ? `<details class="journal"><summary>Earlier years · ${earlier.length}</summary>
      <ol>${earlier.map(event => `<li><strong>Age ${event.age} · ${event.title}.</strong> ${event.story}</li>`).join('')}</ol>
    </details>` : ''}
    <div class="actions">${button(`Advance to age ${state.age + 1} ${arrow}`, 'advance')}</div>`;
}

function ending(state, stage) {
  const won = state.phase === 'victory';
  return `
    ${heading(won ? 'Scenario complete' : 'Timeline closed', won ? stage.badge : 'A life worth restarting', won ? stage.win : stage.loss)}
    <div class="life-art" data-art aria-hidden="true"></div>
    <p class="outcome">${state.score} / ${stage.target} legacy</p>
    <p class="subtle">Age ${state.age} · ${state.year} years lived</p>
    <div class="final-event">${eventCard(state.history[0])}</div>
    <div class="actions">
      ${won && state.level + 1 < STAGES.length ? button(`Next scenario ${arrow}`, 'next_level') : ''}
      ${button('Restart life', 'restart', won && state.level + 1 < STAGES.length ? 'secondary' : 'primary')}
      ${button('Choose a scenario', 'title', 'secondary')}
    </div>`;
}

function layout() {
  renderer.setAnchor(screen.querySelector('[data-art]'));
}

function renderScreen(focus = false) {
  const state = game.state;
  const stage = STAGES[state.level];
  const active = screen.contains(document.activeElement) ? document.activeElement : null;
  const { action, index, amount } = active?.dataset ?? {};
  const journalOpen = Boolean(screen.querySelector('.journal[open]'));
  screen.className = 'screen';
  let html;
  if (state.phase === 'title') {
    screen.classList.add('title');
    html = title(state, stage);
  } else {
    screen.classList.add('play');
    if (state.phase === 'paused') {
      screen.classList.add('pause-menu');
      html = `${heading(stage.name, 'Life on hold', 'Your timeline will be here when you return.')}
        <div class="actions">${button(`Resume ${arrow}`, 'resume')}${button('Choose a scenario', 'title', 'secondary')}</div>`;
    } else if (state.phase !== 'playing') {
      screen.classList.add('end');
      html = ending(state, stage);
    } else {
      html = { talents, attributes, life }[state.step](state, stage);
    }
  }
  screen.innerHTML = html;
  const journal = screen.querySelector('.journal');
  if (journal && journalOpen) journal.open = true;
  pauseControl.hidden = state.phase !== 'playing';
  footerName.hidden = !pauseControl.hidden;
  if (focus) {
    const equivalent = [...screen.querySelectorAll('button:not(:disabled)')].find(control =>
      control.dataset.action === action && control.dataset.index === index && control.dataset.amount === amount);
    const destination = equivalent ?? screen.querySelector('.primary:not(:disabled), h2');
    destination?.focus({ preventScroll: true });
  }
  layout();
}

function act(action, fromUser = false) {
  const type = typeof action === 'string' ? action : action?.type;
  if (!game.dispatch(action)) return false;
  const state = game.state;
  if (type === 'select_level') {
    document.querySelector('#scenario').value = state.level;
    document.querySelector('#stage-count').textContent = `${stageNumber(state.level)} / ${STAGES.length}`;
    document.querySelector('#stage-goal').textContent = STAGES[state.level].goal;
    layout();
    return true;
  }
  if (['start', 'restart', 'next_level', 'title', 'pause'].includes(type)) renderer.clearEffects();
  renderScreen(fromUser);
  if (type !== 'advance') announcement.textContent = '';
  if (type === 'advance') {
    const event = state.history[0];
    announcement.textContent = state.phase === 'playing'
      ? `Age ${event.age}. ${event.title}. ${event.story} Plus ${event.points} legacy.`
      : `${state.score} of ${STAGES[state.level].target} legacy. ${state.phase === 'victory' ? 'Scenario complete.' : 'Target missed.'}`;
    const label = state.phase === 'victory' ? 'SCENARIO COMPLETE' : `+${event.points} LEGACY${state.combo >= 3 ? ` · ×${state.combo} STREAK` : ''}`;
    const color = state.phase === 'victory' ? ART.gold : event.good ? ART.frost : ART.rose;
    renderer.burst(label, color, state.phase === 'victory' ? 2.4 : event.special ? 1.65 : .8);
    audio.play({ victory: 'win', gameover: 'loss' }[state.phase] ?? (event.special ? 'milestone' : 'advance'), state.year, state.combo);
  } else if (type === 'draw') {
    const card = screen.querySelector('.talent').getBoundingClientRect();
    const bounds = canvas.getBoundingClientRect();
    renderer.burst('', ART.iris, 1.7, { x: card.left - bounds.left + card.width / 2, y: card.top - bounds.top + card.height / 2 });
    audio.play('draw');
  } else {
    audio.play({ choose_talent: 'choose', auto_allocate: 'allocate', lock_talents: 'choose', begin_life: 'begin',
      restart: 'start', next_level: 'start' }[type] ?? type);
  }
  return true;
}

document.querySelector('.game').addEventListener('click', event => {
  const control = event.target.closest('button[data-action]');
  if (!control || control.disabled) return;
  const { action, index, amount } = control.dataset;
  if (action === 'sound') {
    const enabled = audio.toggle();
    control.setAttribute('aria-pressed', String(enabled));
    document.querySelector('#sound-label').textContent = enabled ? 'Sound on' : 'Sound off';
    if (enabled) audio.play('choose');
    return;
  }
  audio.unlock();
  act({ type: action, index: Number(index), amount: Number(amount) }, true);
});

screen.addEventListener('change', event => {
  if (event.target.id === 'scenario') act({ type: 'select_level', index: Number(event.target.value) });
});
screen.addEventListener('toggle', layout, true);
screen.addEventListener('scroll', layout, { passive: true });
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.repeat || event.target.matches('select, input, textarea')) return;
  if (event.code === 'Escape') {
    const phase = game.state.phase;
    if (phase === 'playing' || phase === 'paused') {
      event.preventDefault();
      act(phase === 'playing' ? 'pause' : 'resume', true);
    }
  }
  if (event.code === 'Space' && event.target === document.body && game.state.step === 'life') {
    event.preventDefault();
    audio.unlock();
    act('advance', true);
  }
});

new ResizeObserver(() => { renderer.resize(); layout(); }).observe(canvas);
renderer.resize();
renderScreen();
let lastTime;
function frame(now) {
  const dt = lastTime === undefined ? 0 : Math.max(0, Math.min(RULES.maxDelta, (now - lastTime) / 1000));
  lastTime = now;
  game.update(dt);
  renderer.render(dt, game.state);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('life-restart-sim');
