import { bootstrapGameSdk } from './sdk.js';
import { FIELD, STAGES } from './config.js'
import { SurvivorGame } from './game.js'
import { ArenaRenderer } from './renderer.js'
import { ArsenalAudio } from './audio.js'

const el = id => document.getElementById(id)
const canvas = el('field')
const arena = el('arena')
const game = new SurvivorGame()
const audio = new ArsenalAudio()
const renderer = new ArenaRenderer(canvas)
const titleScreen = el('title-screen')
const hud = el('hud')
const overlay = el('overlay')
const stageSelect = el('stage')
const merge = el('merge')
const buttonContinue = el('continue')
const statFormat = new Intl.NumberFormat('en-US')
const text = (id, value) => {
  const node = el(id)
  if (node.textContent !== value) node.textContent = value
}

for (const [index, stage] of STAGES.entries()) {
  const label = String(index + 1).padStart(2, '0') + ' / ' + stage.name
  stageSelect.add(new Option(label, index))
}

let lastView = ''
let nextAction = 'resume'
let interacted = false
let waveDots = []
let pointer = null
let previous = null
let clock = 0
let previousKeyboardMove = false
const pressed = new Set()

function handleAction(action) {
  const type = typeof action === 'string' ? action : action?.type
  if (!game.action(action)) return false
  if (type === 'pause') {
    if (previousKeyboardMove) game.player.target = game.player.x
    pressed.clear()
    pointer = null
  }
  if (['start', 'restart', 'next_level', 'menu'].includes(type)) {
    renderer.clear()
    interacted = false
    pointer = null
    pressed.clear()
  }
  if (type === 'move') interacted = true
  if (type !== 'move') syncUI()
  return true
}

function selfTests() {
  const checks = [
    ['phase mapping', g => {
      const ready = g.state()
      return ready.phase === 'ready' && ready.selfId === 'player-1' &&
        ready.players['player-1'].connected === true && ready.result === null
    }],
    ['live tick and pause', g => {
      g.action('start'); g.update(1 / 60)
      const before = g.stats().tick
      g.stats()
      g.action('pause'); g.update(1 / 60)
      const paused = g.state().phase === 'paused' && g.stats().tick === before
      g.action('resume'); g.update(1 / 60)
      return before === 1 && paused && g.stats().tick === 2
    }],
    ['steering bounds', g => {
      g.action('start')
      const invalid = !g.action({ type: 'move', x: NaN })
      g.action({ type: 'move', x: FIELD.width * 3 })
      for (let i = 0; i < 30; i++) g.update(1 / 60)
      return invalid && g.state().players['player-1'].x === FIELD.maxX
    }],
    ['projectiles, score and cores', g => {
      g.start()
      g.spawn()
      const first = g.enemies[0]
      first.x = g.player.x + 9; first.y = g.player.y - 46; first.hp = 1
      g.fire(); g.update(1 / 30)
      g.shots = []
      g.spawn()
      const second = g.enemies[0]
      second.x = g.player.x + 9; second.y = g.player.y - 46; second.hp = 1
      g.fire(); g.update(1 / 30)
      return g.stats().score > 0 && g.kills === 2 && g.combo === 2 && g.player.cores === 1
    }],
    ['gear fusion', g => {
      g.start()
      const gated = !g.action('merge')
      g.player.cores = FIELD.mergeSize
      return gated && g.action('merge') && g.player.rank === 2 && g.player.cores === 0 && g.player.damage > FIELD.damage
    }],
    ['skill choice', g => {
      g.start(); g.kills = FIELD.skillEvery; g.update(1 / 60)
      const gated = g.state().phase === 'paused' && g.offers.length === 3 && !g.action('resume')
      return gated && g.action({ type: 'choose_skill', id: 'caliber' }) &&
        g.state().phase === 'playing' && g.player.damage === FIELD.damage + 6
    }],
    ['campaign and endless outcomes', g => {
      g.start(); g.wave = g.waveLimit; g.sent = g.waveSize(); g.enemies = []
      g.update(1 / 60)
      const win = g.state().result === 'win' && g.action('next_level') && g.stats().level === 2
      g.damagePlayer(g.player.hp)
      const loss = g.state().result === 'loss'
      g.action('menu'); g.action({ type: 'mode', mode: 'endless' }); g.start()
      g.wave = g.waveLimit; g.sent = g.waveSize(); g.enemies = []; g.update(1 / 60)
      return win && loss && g.state().phase === 'playing' && g.wave > g.waveLimit
    }]
  ]
  return Object.fromEntries(checks.map(([name, test]) => {
    try {
      const pass = Boolean(test(new SurvivorGame()))
      return [name, { pass, detail: pass ? 'Passed in an isolated simulation.' : 'Unexpected simulation state.' }]
    } catch (error) {
      return [name, { pass: false, detail: String(error.message || error) }]
    }
  }))
}

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction: handleAction,
  runSelfTests: selfTests
}

function syncSound() {
  for (const id of ['sound', 'overlay-sound']) {
    el(id).setAttribute('aria-pressed', String(audio.enabled))
    text(id, audio.enabled ? 'Sound on' : 'Sound off')
  }
}

function buildSkill(skill) {
  const button = document.createElement('button')
  const glyph = document.createElement('i')
  const copy = document.createElement('span')
  const name = document.createElement('strong')
  const detail = document.createElement('small')
  const arrow = document.createElement('b')
  button.className = 'skill'
  button.type = 'button'
  button.style.setProperty('--skill', skill.color)
  glyph.textContent = skill.glyph
  glyph.setAttribute('aria-hidden', 'true')
  name.textContent = skill.name
  detail.textContent = skill.description
  arrow.textContent = '›'
  arrow.setAttribute('aria-hidden', 'true')
  copy.append(name, detail)
  button.append(glyph, copy, arrow)
  button.addEventListener('click', () => handleAction({ type: 'choose_skill', id: skill.id }))
  return button
}

function syncUI() {
  const { phase, pauseFor } = game
  const isTitle = phase === 'title'
  const dialog = phase !== 'playing' && !isTitle
  const view = phase + '/' + pauseFor
  const retainedFocus = !overlay.hidden && overlay.contains(document.activeElement)
  titleScreen.hidden = !isTitle
  hud.hidden = isTitle
  hud.inert = dialog
  overlay.hidden = !dialog
  arena.style.setProperty('--accent', game.stage.palette.glow)

  if (isTitle) {
    stageSelect.value = String(game.stageIndex)
    for (const mode of ['campaign', 'endless']) el(mode).setAttribute('aria-pressed', String(game.mode === mode))
  }

  if (view !== lastView) {
    lastView = view
    if (dialog) {
      const skill = pauseFor === 'skill'
      const victory = phase === 'victory'
      const manual = pauseFor === 'manual'
      const hasNext = victory && game.stageIndex < STAGES.length - 1
      text('overlay-kicker', skill ? 'FIELD UPGRADE' : manual ? game.stage.name.toUpperCase() : victory ? 'MISSION COMPLETE' : 'SIGNAL LOST')
      text('overlay-title', skill ? 'Choose a skill' : manual ? 'Paused' : victory ? 'Stage cleared' : 'Run over')
      text('overlay-detail', skill ? 'Choose one upgrade for this run.' : manual ? 'Resume when you’re ready.' :
        statFormat.format(game.score) + ' score · ' + game.kills + ' takedowns · Wave ' + game.wave)
      el('choices').replaceChildren(...(skill ? game.offers.map(buildSkill) : []))
      buttonContinue.hidden = skill
      nextAction = manual ? 'resume' : hasNext ? 'next_level' : 'restart'
      buttonContinue.textContent = manual ? 'RESUME' : hasNext ? 'NEXT STAGE' : 'PLAY AGAIN'
      el('overlay-title').focus({ preventScroll: true })
    } else if (retainedFocus) {
      el(isTitle ? 'play' : 'pause').focus({ preventScroll: true })
    }
  }

  if (!isTitle) {
    const count = game.mode === 'campaign' ? game.waveLimit : 0
    const label = String(game.wave).padStart(2, '0') + (count ? ' / ' + String(count).padStart(2, '0') : '  ·  ENDLESS')
    text('wave-label', 'WAVE ' + label)
    text('score', String(game.score).padStart(5, '0'))
    if (waveDots.length !== count) {
      waveDots = Array.from({ length: count }, () => document.createElement('i'))
      el('wave-track').replaceChildren(...waveDots)
    }
    waveDots.forEach((dot, i) => dot.classList.toggle('active', i < game.wave))
    const p = game.player
    el('health').style.transform = 'scaleX(' + (p.hp / p.maxHp) + ')'
    el('health-meter').setAttribute('aria-valuemax', p.maxHp)
    el('health-meter').setAttribute('aria-valuenow', p.hp)
    text('health-text', String(p.hp))
    text('rank', 'WEAPON LVL ' + p.rank)
    text('weapon', game.weapon)
    text('gear', p.cores + ' / ' + FIELD.mergeSize + ' CORES')
    merge.disabled = phase !== 'playing' || p.cores < FIELD.mergeSize
    el('steer').hidden = interacted || game.time > 7 || dialog
  }
}

function steer(event) {
  const rect = canvas.getBoundingClientRect()
  handleAction({ type: 'move', x: (event.clientX - rect.left) * FIELD.width / rect.width })
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return
  pointer = event.pointerId
  canvas.setPointerCapture(pointer)
  steer(event)
})
canvas.addEventListener('pointermove', event => { if (event.pointerId === pointer) steer(event) })
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => { if (event.pointerId === pointer) pointer = null })
}

const bindings = {
  play: 'start', pause: 'pause', merge: 'merge', menu: 'menu'
}
for (const [id, action] of Object.entries(bindings)) el(id).addEventListener('click', () => {
  audio.unlock()
  handleAction(action)
})
buttonContinue.addEventListener('click', () => { audio.unlock(); handleAction(nextAction) })
for (const mode of ['campaign', 'endless']) el(mode).addEventListener('click', () => handleAction({ type: 'mode', mode }))
stageSelect.addEventListener('change', () => handleAction({ type: 'stage', index: Number(stageSelect.value) }))
for (const id of ['sound', 'overlay-sound']) el(id).addEventListener('click', () => { audio.toggle(); syncSound() })

const leftward = ['ArrowLeft', 'KeyA']
const rightward = ['ArrowRight', 'KeyD']
const steeringCodes = new Set([...leftward, ...rightward])
window.addEventListener('keydown', event => {
  const code = event.code
  if (game.phase === 'playing' && steeringCodes.has(code)) {
    pressed.add(code)
    event.preventDefault()
  }
  if (event.repeat) return
  if (code === 'Escape') handleAction(game.phase === 'playing' ? 'pause' : 'resume')
  if (code === 'KeyM' && game.phase === 'playing') handleAction('merge')
  if (code === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')]
    const from = buttons.indexOf(document.activeElement)
    if (from === -1 || (event.shiftKey ? from === 0 : from === buttons.length - 1)) {
      event.preventDefault()
      buttons[event.shiftKey ? buttons.length - 1 : 0].focus()
    }
  }
})
window.addEventListener('keyup', event => pressed.delete(event.code))
window.addEventListener('blur', () => { pressed.clear(); pointer = null })
document.addEventListener('visibilitychange', () => {
  previous = null
  if (document.hidden) handleAction('pause')
})
new ResizeObserver(() => renderer.resize()).observe(arena)

function frame(now) {
  const dt = previous === null ? 0 : Math.min(.033, Math.max(0, (now - previous) / 1000))
  previous = now
  clock += dt
  const wasPlaying = game.phase === 'playing'
  if (wasPlaying) {
    const dx = Number(rightward.some(code => pressed.has(code))) - Number(leftward.some(code => pressed.has(code)))
    if (dx) handleAction({ type: 'move', x: game.player.x + dx * FIELD.width })
    else if (previousKeyboardMove) game.move(game.player.x)
    previousKeyboardMove = dx !== 0
    game.update(dt)
  } else {
    previousKeyboardMove = false
  }
  for (const event of game.events.splice(0)) {
    renderer.event(event, game.stage.palette)
    audio.play(event)
  }
  renderer.draw(game, clock, game.phase === 'paused' ? 0 : dt)
  if (wasPlaying) syncUI()
  requestAnimationFrame(frame)
}
syncSound()
syncUI()
renderer.draw(game, 0, 0)
requestAnimationFrame(frame)
bootstrapGameSdk('idle-gun-survivor');
