import { bootstrapGameSdk } from './sdk.js';
import { PHYSICS as P, STAGES } from './config.js'
import { Game, clamp, surfaceAt } from './game.js'
import { Renderer } from './renderer.js'
import { MotorAudio } from './audio.js'

const byId = id => document.getElementById(id)
const canvas = byId('track')
const game = new Game()
const shell = document.querySelector('.game-shell')
const renderer = new Renderer(canvas)
const audio = new MotorAudio()
const held = new Set()
const pointers = new Map()
const external = new Map()
const opposing = { drive: 'brake', brake: 'drive', tilt_up: 'tilt_down', tilt_down: 'tilt_up' }
const pedals = [...document.querySelectorAll('[data-pedal]')]
const id = 'player-1'
const pad = value => String(value).padStart(2, '0')
let accumulator = 0
let previousTime
let animatedTime = 0
let renderedPhase
let lastScore = -1
let lastPercent = -1

function getState() {
  const active = game.phase !== 'ready'
  const result = game.phase === 'win' || game.phase === 'loss' ? game.phase : null
  return {
    selfId: id,
    players: { [id]: { connected: true, x: active ? game.car.x : 0, z: active ? game.car.y : 0 } },
    phase: game.phase,
    result,
  }
}

function getStats() {
  return {
    tick: game.tick, score: game.score, level: game.level + 1, time: game.time,
    speed: Math.abs(game.car.vx), progress: game.progress, combo: game.combo,
    pickups: game.collected.size, bestAir: game.bestAir,
  }
}

function clearInput() {
  held.clear()
  pointers.clear()
  external.clear()
}

function resetPresentation() {
  clearInput()
  renderer.reset()
  accumulator = 0
  lastScore = -1
  lastPercent = -1
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action
  const name = request?.type ?? request?.action
  if (name === 'select_stage') return selectStage(Number(request.level) - 1)
  const aliases = {
    right: 'drive', accelerate: 'drive', forward: 'drive', left: 'brake',
    reverse: 'brake', up: 'tilt_up', down: 'tilt_down',
  }
  const control = aliases[name] ?? name
  if (Object.hasOwn(opposing, control)) {
    if (game.phase !== 'playing') return false
    if (request.pressed === false || request.value === 0) external.delete(control)
    else {
      external.delete(opposing[control])
      external.set(control, request.pressed === true ? Infinity : game.tick + 42)
    }
    return true
  }
  if (name === 'release') {
    external.clear()
    return true
  }
  if (!game.action(name)) return false
  if (name === 'restart' || name === 'start' || name === 'next_level') resetPresentation()
  if (name === 'pause') clearInput()
  updateInterface()
  return true
}

function runSelfTests() {
  const results = {}
  const check = (name, detail, verify) => {
    try { results[name] = { pass: Boolean(verify()), detail } }
    catch (error) { results[name] = { pass: false, detail: error.message } }
  }
  check('stageGeometry', 'Ten ordered courses with drivable starts and finishes.', () =>
    STAGES.length === 10 && STAGES.every(stage =>
      surfaceAt(stage, 105) && surfaceAt(stage, stage.finish) &&
      stage.course.every((strip, i) =>
        (!i || strip[0][0] > stage.course[i - 1].at(-1)[0]) &&
        strip.every(([x, y], j) => Number.isFinite(y) && (!j || x > strip[j - 1][0])))))
  check('readyAndDrive', 'Step is inert before start and throttle advances the truck.', () => {
    const sim = new Game()
    sim.step(P.step, { drive: 1 })
    if (sim.tick !== 0 || !sim.action('start')) return false
    for (let i = 0; i < 90; i++) sim.step(P.step, { drive: 1 })
    return sim.tick === 90 && sim.car.x > 140 && sim.car.grounded
  })
  check('pauseAndResume', 'Pausing freezes the simulation and resuming advances it.', () => {
    const sim = new Game()
    sim.action('start')
    sim.action('pause')
    sim.step(P.step, { drive: 1 })
    if (sim.tick !== 0 || !sim.action('resume')) return false
    sim.step(P.step, { drive: 1 })
    return sim.tick === 1
  })
  check('airControl', 'Opposite tilt commands rotate the airborne chassis in opposite directions.', () => {
    const up = new Game()
    const down = new Game()
    for (const [sim, trim] of [[up, -1], [down, 1]]) {
      sim.action('start')
      Object.assign(sim.car, { y: 290, grounded: false })
      for (let i = 0; i < 24; i++) sim.step(P.step, { trim })
    }
    return up.car.angle < -.075 && down.car.angle > .075
  })
  check('pickupAndFinish', 'The first course awards pickups and a finish bonus, then opens the next course.', () => {
    const sim = new Game()
    sim.action('start')
    for (let i = 0; i < 2200 && sim.phase === 'playing'; i++) sim.step(P.step, { drive: 1 })
    return sim.phase === 'win' && sim.score >= 100 && sim.collected.size > 0 &&
      sim.action('next_level') && sim.level === 1 && sim.score === 0
  })
  check('lossAndRetry', 'Falling into a canyon yields loss, and retry restores the starting state.', () => {
    const sim = new Game()
    sim.select(2)
    sim.action('start')
    Object.assign(sim.car, { x: 675, y: 776, grounded: false })
    sim.step(P.step)
    return sim.phase === 'loss' && sim.action('restart') &&
      sim.phase === 'playing' && sim.car.x === 105 && sim.car.grounded && sim.time === 0
  })
  check('bridgeSnapshot', 'Reading state and numeric stats leaves the live simulation untouched.', () => {
    const tick = game.tick
    return getState().players[id].connected && Object.values(getStats()).every(Number.isFinite) &&
      getStats().tick === tick && game.tick === tick
  })
  return results
}

window.__omGame = { getState, getStats, sendAction, runSelfTests }

function selectStage(index) {
  if (!game.select(index)) return false
  resetPresentation()
  updateInterface(true)
  return true
}

function primaryResult() {
  if (game.phase === 'paused') sendAction('resume')
  else if (game.phase === 'win' && game.level < STAGES.length - 1) sendAction('next_level')
  else if (game.phase === 'win') selectStage(game.level)
  else sendAction('restart')
}

function updateInterface(force = false) {
  const phase = game.phase
  if (!force && renderedPhase === phase) return
  renderedPhase = phase
  shell.dataset.phase = phase
  const ready = phase === 'ready'
  const playing = phase === 'playing'
  byId('title-screen').hidden = !ready
  byId('hud').hidden = ready
  byId('guide').hidden = !ready
  byId('pedals').hidden = !playing
  byId('tilt-guide').hidden = !playing
  byId('pause').hidden = !playing
  byId('notice').hidden = ready || playing
  byId('stage-count').textContent = `STAGE ${pad(game.level + 1)} / ${pad(STAGES.length)}`
  byId('stage-name').textContent = game.stage.name
  byId('prev').disabled = game.level === 0
  byId('next').disabled = game.level === STAGES.length - 1
  byId('hud-index').textContent = `STAGE ${pad(game.level + 1)}`
  byId('hud-stage').textContent = game.stage.name
  byId('hint').textContent = game.stage.hint
  if (ready || playing) return
  const content = {
    paused: ['IN THE PITS', 'Paused', 'Tap the pedals or use the arrow keys to drive.', 'Resume'],
    win: ['FINISH LINE', 'Stage cleared', `${game.score.toLocaleString('en-US')} points · ${game.time.toFixed(1)} seconds`, game.level === STAGES.length - 1 ? 'Stage select' : 'Next stage'],
    loss: ['OFF TRACK', 'Wipeout', game.reason, 'Try again'],
  }[phase]
  const fields = ['result-kicker', 'result-title', 'result-detail', 'result-main']
  fields.forEach((field, i) => { byId(field).textContent = content[i] })
  byId('result-retry').hidden = phase === 'loss'
  byId('stages').hidden = phase === 'win' && game.level === STAGES.length - 1
}

function updateHud() {
  const progress = Math.floor(game.progress * 100)
  if (progress !== lastPercent) {
    lastPercent = progress
    byId('progress').style.transform = `scaleX(${progress / 100})`
    byId('percent').textContent = `${progress}%`
  }
  if (game.score !== lastScore) {
    lastScore = game.score
    byId('score').textContent = game.score.toLocaleString('en-US')
  }
}

const controls = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '])
window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  if (event.target.closest?.('button') && (event.key === ' ' || event.key === 'Enter')) return
  const { key } = event
  if (!controls.has(key) && !['Enter', 'Escape', 'r', 'R'].includes(key)) return
  event.preventDefault()
  if (!event.repeat) audio.unlock()
  if (game.phase === 'ready') {
    if (!event.repeat && key === 'ArrowLeft') selectStage(game.level - 1)
    if (!event.repeat && key === 'ArrowRight') selectStage(game.level + 1)
    if (!event.repeat && (key === 'Enter' || key === ' ')) sendAction('start')
    return
  }
  if (!event.repeat && key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause')
    else if (game.phase === 'paused') sendAction('resume')
  }
  if (!event.repeat && (key === 'r' || key === 'R')) sendAction('restart')
  if (!event.repeat && key === 'Enter' && game.phase !== 'playing') primaryResult()
  if (game.phase === 'playing' && controls.has(key)) held.add(key)
})
window.addEventListener('keyup', event => held.delete(event.key))
function pauseOnExit() {
  clearInput()
  if (game.phase === 'playing') sendAction('pause')
}
window.addEventListener('blur', pauseOnExit)
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseOnExit() })

function bindPointer(target, choose) {
  target.addEventListener('pointerdown', event => {
    if (game.phase !== 'playing' || event.button !== 0) return
    event.preventDefault()
    audio.unlock()
    target.setPointerCapture(event.pointerId)
    pointers.set(event.pointerId, { target, action: choose(event), x: event.clientX, y: event.clientY, trim: 0 })
  })
  target.addEventListener('pointermove', event => {
    const pointer = pointers.get(event.pointerId)
    if (!pointer || pointer.target !== canvas) return
    const dx = event.clientX - pointer.x
    const dy = event.clientY - pointer.y
    pointer.trim = Math.abs(dy) > 17 && Math.abs(dy) > Math.abs(dx) ? Math.sign(dy) : 0
    if (Math.abs(dx) > 22 && Math.abs(dx) >= Math.abs(dy)) pointer.action = dx > 0 ? 'drive' : 'brake'
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    target.addEventListener(type, event => pointers.delete(event.pointerId))
  }
}

bindPointer(canvas, event => {
  const bounds = canvas.getBoundingClientRect()
  return event.clientX - bounds.left > bounds.width / 2 ? 'drive' : 'brake'
})
for (const pedal of pedals) {
  bindPointer(pedal, () => pedal.dataset.pedal)
  pedal.addEventListener('click', event => {
    if (event.detail === 0) {
      audio.unlock()
      sendAction(pedal.dataset.pedal)
    }
  })
}

function readInput() {
  for (const [name, until] of external) if (game.tick >= until) external.delete(name)
  let drive = Number(held.has('ArrowRight') || (held.has('ArrowUp') && game.car.grounded) || held.has(' ') || external.has('drive'))
  let brake = Number(held.has('ArrowLeft') || external.has('brake'))
  let trim = Number(held.has('ArrowDown') || external.has('tilt_down')) - Number((held.has('ArrowUp') && !game.car.grounded) || external.has('tilt_up'))
  for (const pointer of pointers.values()) {
    if (pointer.action === 'drive') drive = 1
    if (pointer.action === 'brake') brake = 1
    if (pointer.trim) trim = pointer.trim
  }
  if (held.has('ArrowDown') && game.car.grounded) brake = 1
  return { drive: drive && !brake ? 1 : 0, brake, trim }
}

byId('prev').onclick = () => selectStage(game.level - 1)
byId('next').onclick = () => selectStage(game.level + 1)
byId('play').onclick = () => { audio.unlock(); sendAction('start') }
byId('pause').onclick = () => sendAction('pause')
byId('result-main').onclick = () => { audio.unlock(); primaryResult() }
byId('result-retry').onclick = () => { audio.unlock(); sendAction('restart') }
byId('stages').onclick = () => selectStage(game.level)
byId('mute').onclick = () => {
  audio.unlock()
  audio.mute(!audio.muted)
  byId('mute').setAttribute('aria-pressed', String(audio.muted))
  byId('sound-label').textContent = audio.muted ? 'SOUND OFF' : 'SOUND ON'
}

function frame(now) {
  const dt = previousTime === undefined ? 0 : clamp((now - previousTime) / 1000, 0, .05)
  previousTime = now
  if (game.phase !== 'paused') animatedTime += dt
  if (game.phase === 'playing') {
    accumulator += dt
    while (accumulator >= P.step && game.phase === 'playing') {
      game.step(P.step, readInput())
      accumulator -= P.step
    }
  } else {
    accumulator = 0
  }
  if (game.events.length) {
    for (const event of game.events.splice(0)) {
      renderer.handle(event)
      audio.event(event, game.combo)
    }
  }
  const input = readInput()
  for (const pedal of pedals) {
    const active = String(Boolean(input[pedal.dataset.pedal]))
    if (pedal.dataset.held !== active) pedal.dataset.held = active
  }
  renderer.draw(game, animatedTime, game.phase === 'paused' ? 0 : dt, input)
  audio.update(game, input)
  updateInterface()
  updateHud()
  requestAnimationFrame(frame)
}

updateInterface(true)
requestAnimationFrame(frame)
bootstrapGameSdk('drive-mad');
