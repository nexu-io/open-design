import { bootstrapGameSdk } from './sdk.js';
import { MOTION, STAGES, VIEW } from './config.js'
import { createGame, selfTests, startStage, step } from './game.js'
import { createRenderer } from './renderer.js'
import { makeAudio } from './audio.js'

const game = createGame()
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' }
const selfId = 'player-1'
const byId = id => document.getElementById(id)
const canvas = document.querySelector('canvas')
const renderer = createRenderer(canvas)
const audio = makeAudio()
const stage = byId('stage')
const pointers = new Map()
const keys = new Set()
let bridgeDirection = 0, tapDirection = 0, tapRemaining = 0
let previousFrame, muted = false, overlayAction = 'resume'

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase]
    return {
      selfId,
      players: { [selfId]: { connected: true, x: game.player?.x ?? 0, z: game.player ? VIEW.height - game.player.y : 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    }
  },
  getStats() {
    const { score, level, tick, seeds, combo, peak } = game
    return { score, level, tick, seeds, combo, height: peak }
  },
  sendAction,
  runSelfTests: selfTests,
}

for (const [index, info] of STAGES.entries()) {
  stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${info.name}`, String(index + 1)))
}

function clearInput() {
  keys.clear()
  pointers.clear()
  bridgeDirection = tapDirection = tapRemaining = 0
  updateHints(0)
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action
  switch (type) {
    case 'start':
    case 'restart':
    case 'next_level': {
      const level = type === 'next_level' ? Math.min(game.level + 1, STAGES.length)
        : type === 'restart' ? game.level : action?.level ?? Number(stage.value)
      startStage(game, Number(level))
      stage.value = String(game.level)
      renderer.reset()
      audio.unlock()
      clearInput()
      break
    }
    case 'pause':
      if (game.phase !== 'playing') return false
      game.phase = 'paused'
      clearInput()
      break
    case 'resume':
      if (game.phase !== 'paused') return false
      game.phase = 'playing'
      break
    case 'stage_select': {
      const { level, tick } = game
      Object.assign(game, createGame(), { level, tick })
      renderer.reset()
      clearInput()
      break
    }
    case 'left':
    case 'right':
      if (game.phase !== 'playing') return false
      tap(type === 'left' ? -1 : 1)
      return true
    case 'steer':
      if (game.phase !== 'playing' || !Number.isFinite(action?.direction)) return false
      bridgeDirection = Math.sign(action.direction)
      return true
    case 'release':
      bridgeDirection = tapDirection = tapRemaining = 0
      return true
    default: return false
  }
  updateScreen()
  return true
}

function updateScreen() {
  const { phase, level, score, seeds } = game
  byId('title-screen').hidden = phase !== 'title'
  byId('hud').hidden = phase === 'title'
  byId('pause').disabled = phase !== 'playing'
  const overlay = byId('overlay')
  const showOverlay = phase === 'paused' || phase === 'victory' || phase === 'gameover'
  overlay.hidden = !showOverlay
  byId('course').textContent = `${level} · ${STAGES[level - 1].name}`
  updateMeters()
  if (!showOverlay) return
  byId('status-level').textContent = STAGES[level - 1].name
  const won = phase === 'victory', paused = phase === 'paused', last = level === STAGES.length
  byId('status-heading').textContent = paused ? 'Paused' : won ? (last ? 'Farm champion!' : 'Stage clear!') : 'Lost your footing!'
  byId('summary').textContent = `${score} points · ${seeds} ${seeds === 1 ? 'seed' : 'seeds'}`
  overlayAction = paused ? 'resume' : won && !last ? 'next_level' : 'restart'
  byId('continue').textContent = paused ? 'Resume' : won && !last ? 'Next stage' : won ? 'Play again' : 'Try again'
  byId('continue').focus({ preventScroll: true })
}

function updateMeters() {
  const score = String(game.score), seeds = String(game.seeds)
  if (byId('score').textContent !== score) byId('score').textContent = score
  if (byId('seeds').textContent !== seeds) byId('seeds').textContent = seeds
}

function tap(direction) {
  tapDirection = direction
  tapRemaining = MOTION.tapTime
}

const side = event => event.clientX < canvas.getBoundingClientRect().left + canvas.clientWidth / 2 ? -1 : 1
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0) return
  canvas.setPointerCapture(event.pointerId)
  const direction = side(event)
  pointers.set(event.pointerId, direction)
  tap(direction)
})
canvas.addEventListener('pointermove', event => {
  if (pointers.has(event.pointerId)) pointers.set(event.pointerId, side(event))
})
canvas.addEventListener('pointerup', event => pointers.delete(event.pointerId))
for (const eventName of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, event => pointers.delete(event.pointerId))
}

const directions = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 }
window.addEventListener('keydown', event => {
  const { code } = event
  const direction = directions[code]
  if (direction && game.phase === 'playing') {
    event.preventDefault()
    keys.add(code)
    if (!event.repeat) tap(direction)
  } else if (!event.repeat && (code === 'Escape' || code === 'KeyP')) {
    if (game.phase === 'playing') sendAction('pause')
    else if (game.phase === 'paused') sendAction('resume')
  }
})
window.addEventListener('keyup', event => keys.delete(event.code))
window.addEventListener('blur', clearInput)
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause')
  previousFrame = undefined
})

byId('play').onclick = () => sendAction('start')
byId('pause').onclick = () => sendAction('pause')
byId('continue').onclick = () => sendAction(overlayAction)
byId('stages').onclick = () => {
  sendAction('stage_select')
  stage.focus({ preventScroll: true })
}
const sound = byId('sound')
sound.setAttribute('aria-pressed', 'false')
sound.onclick = () => {
  audio.unlock()
  muted = !muted
  audio.mute(muted)
  sound.setAttribute('aria-pressed', String(muted))
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound')
  sound.title = muted ? 'Unmute sound' : 'Mute sound'
}

function updateHints(direction) {
  byId('left-hint').classList.toggle('held', direction < 0)
  byId('right-hint').classList.toggle('held', direction > 0)
}

function frame(now) {
  const dt = previousFrame === undefined ? 0 : Math.min((now - previousFrame) / 1000, .034)
  previousFrame = now
  if (game.phase === 'playing') {
    let direction = bridgeDirection
    for (const pointer of pointers.values()) direction += pointer
    for (const code of keys) direction += directions[code]
    direction = Math.sign(direction) || (tapRemaining > 0 ? tapDirection : 0)
    tapRemaining = Math.max(0, tapRemaining - dt)
    updateHints(direction)
    step(game, direction, dt)
    updateMeters()
    if (game.phase !== 'playing') {
      clearInput()
      updateScreen()
    }
  }
  if (game.events.length) {
    renderer.receive(game.events)
    for (const event of game.events) audio.play(event.type, game.combo)
    game.events.length = 0
  }
  renderer.render(game, dt)
  requestAnimationFrame(frame)
}

new ResizeObserver(renderer.resize).observe(canvas)
renderer.resize()
updateScreen()
requestAnimationFrame(frame)
bootstrapGameSdk('happy-chick-jump');
