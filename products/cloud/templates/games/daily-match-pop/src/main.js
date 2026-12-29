import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { CANDIES, LEVELS, SIZE } from './config.js'
import { Game, runSelfTests } from './game.js'
import { Renderer } from './renderer.js'
import { CandyAudio } from './audio.js'

const byId = id => document.getElementById(id)
const canvas = byId('stage')
const shell = byId('game')
const stageSelect = byId('stage-select')
const titleScreen = byId('title-screen')
const playScreen = byId('play-screen')
const dialog = byId('dialog')
const dialogAction = byId('dialog-action')
const objectives = byId('objectives')
const score = byId('score')
const bestScore = byId('best')
const moves = byId('moves')
const sound = byId('sound')
const STORAGE_SLOT = 'daily-match-pop.progress.v2'

function loadProgress() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) || '{}')
    return { best: Number.isFinite(saved?.best) ? Math.max(0, saved.best) : 0, muted: saved?.muted === true }
  } catch {
    return { best: 0, muted: false }
  }
}

const progress = loadProgress()
function saveProgress() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress)) }
  catch { /* Private browsing may restrict storage. */ }
}

const game = new Game()
const renderer = new Renderer(canvas, shell)
const audio = new CandyAudio(progress.muted)
const candyIcons = renderer.sprites.map(sprite => sprite.toDataURL())
let tick = 0
let hudSnapshot = ''
let gesture = null
let cursor = 0
let previous = null

LEVELS.forEach(({ name }, index) => stageSelect.add(new Option(`${String(index + 1).padStart(2, '0')} · ${name}`, index)))

function format(value) { return value.toLocaleString('en-US') }

function updateGoals() {
  const nodes = game.goals().map(goal => {
    const goalNode = document.createElement('span')
    goalNode.className = 'goal'
    const label = goal.color === undefined ? goal.label : CANDIES[goal.color].name
    goalNode.setAttribute('aria-label', `${label}, ${goal.value} of ${goal.target}`)
    goalNode.dataset.done = String(goal.value >= goal.target)
    if (goal.color !== undefined) {
      const image = new Image()
      image.src = candyIcons[goal.color]
      image.alt = label
      goalNode.append(image)
    } else {
      const tag = document.createElement('span')
      tag.className = goal.kind === 'frost' ? 'frost-icon' : 'goal-label'
      tag.textContent = goal.kind === 'frost' ? '' : 'Goal'
      tag.title = label
      goalNode.append(tag)
    }
    goalNode.append(goal.label === 'Score' ? format(goal.target) :
      `${Math.min(goal.value, goal.target)}/${goal.target}`)
    return goalNode
  })
  objectives.replaceChildren(...nodes)
}

function sync() {
  for (const event of game.events.splice(0)) {
    renderer.event(event)
    audio.play(event)
  }
  if (game.score > progress.best) {
    progress.best = game.score
    saveProgress()
  }
  const snapshot = [game.phase, game.index, game.score, game.moves, progress.best, progress.muted].join(',')
  if (snapshot === hudSnapshot) return
  hudSnapshot = snapshot
  const ready = game.phase === 'ready'
  const modal = !ready && game.phase !== 'playing'
  const wasModal = !dialog.hidden
  titleScreen.hidden = ready === false
  playScreen.hidden = ready
  playScreen.inert = modal
  canvas.tabIndex = game.phase === 'playing' ? 0 : -1
  dialog.hidden = !modal
  stageSelect.value = game.index
  byId('stage-number').textContent = `STAGE ${String(game.index + 1).padStart(2, '0')} / ${LEVELS.length}`
  byId('stage-name').textContent = game.level.name
  score.textContent = format(game.score)
  bestScore.textContent = format(progress.best)
  moves.textContent = game.moves
  moves.parentElement.dataset.low = String(game.moves <= 5)
  sound.textContent = progress.muted ? 'Sound off' : 'Sound on'
  sound.setAttribute('aria-pressed', String(!progress.muted))
  updateGoals()
  if (modal) {
    const last = game.index === LEVELS.length - 1
    const copy = {
      paused: [game.level.name, 'Paused', 'Your board is right where you left it.', 'Resume', 'resume'],
      win: [game.level.name, last ? 'Rainbow finale!' : 'Stage cleared!', `${format(game.score)} points · ${game.moves} moves left`, last ? 'See stages' : 'Next stage', last ? 'title' : 'next_level'],
      loss: [game.level.name, 'Out of moves', `${format(game.score)} points · Give this stage another go.`, 'Try again', 'restart'],
    }[game.phase]
    byId('dialog-kicker').textContent = copy[0]
    byId('dialog-title').textContent = copy[1]
    byId('dialog-message').textContent = copy[2]
    dialogAction.textContent = copy[3]
    dialogAction.dataset.action = copy[4]
    byId('restart').hidden = game.phase === 'loss'
    byId('stages').hidden = game.phase === 'win' && last
    if (!wasModal) dialogAction.focus()
  } else if (wasModal) {
    byId(ready ? 'play' : 'pause').focus({ preventScroll: true })
  }
}

function cellIndex(cell) {
  if (Number.isInteger(cell)) return cell
  const row = cell?.row
  const col = cell?.col
  return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < SIZE && col >= 0 && col < SIZE
    ? row * SIZE + col : null
}

function load(index, phase) {
  gesture = null
  renderer.cursor = null
  cursor = 0
  game.load(index, phase)
}

function sendAction(action, payload = {}) {
  const data = typeof action === 'string' ? payload : action
  const type = typeof action === 'string' ? action : (action?.type ?? action?.action)
  const requested = data?.level
  const index = Number.isInteger(requested) ? requested - 1 : game.index
  switch (type) {
    case 'start':
    case 'restart':
      load(index, 'playing')
      audio.unlock()
      break
    case 'select_stage':
      if (game.phase !== 'ready' || !Number.isInteger(requested) || requested < 1 || requested > LEVELS.length) return false
      load(index, 'ready')
      break
    case 'title':
      load(game.index, 'ready')
      break
    case 'pause':
      if (game.phase !== 'playing') return false
      game.phase = 'paused'
      gesture = null
      break
    case 'resume':
      if (game.phase !== 'paused') return false
      game.phase = 'playing'
      audio.unlock()
      break
    case 'next_level':
      if (game.phase !== 'win' || game.index >= LEVELS.length - 1) return false
      load(game.index + 1, 'playing')
      audio.unlock()
      break
    case 'swap':
      if (!game.trySwap(cellIndex(data?.from), cellIndex(data?.to))) return false
      break
    case 'select':
      if (!game.select(cellIndex(data?.cell ?? data?.index))) return false
      break
    case 'mute':
      progress.muted = !progress.muted
      audio.setMuted(progress.muted)
      saveProgress()
      break
    default:
      return false
  }
  sync()
  return true
}

// Host level numbers are one-based. Candy cells are zero-based indices or { row, col }.
window.__omGame = {
  getState() {
    const phase = game.phase
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    }
  },
  getStats() {
    return {
      score: game.score, best: progress.best, level: game.index + 1, stageCount: LEVELS.length,
      tick, moves: game.moves, movesLeft: game.moves, combo: game.combo, bestCombo: game.bestCombo,
      cleared: game.cleared, frostLeft: game.frostLeft, target: game.level.goals.score, muted: Number(progress.muted),
    }
  },
  sendAction,
  runSelfTests,
}

byId('play').addEventListener('click', () => {
  sendAction('start')
  canvas.focus({ preventScroll: true })
})
byId('pause').addEventListener('click', () => sendAction('pause'))
sound.addEventListener('click', () => sendAction('mute'))
byId('restart').addEventListener('click', () => sendAction('restart'))
byId('stages').addEventListener('click', () => sendAction('title'))
dialogAction.addEventListener('click', () => sendAction(dialogAction.dataset.action))
stageSelect.addEventListener('change', () => sendAction('select_stage', { level: Number(stageSelect.value) + 1 }))

canvas.addEventListener('pointerdown', event => {
  if (!game.interactive || gesture || event.button !== 0) return
  const cell = renderer.hit(event.clientX, event.clientY)
  if (cell === null) return
  audio.unlock()
  cursor = cell
  renderer.cursor = null
  gesture = { id: event.pointerId, cell, x: event.clientX, y: event.clientY, swiped: false }
  canvas.setPointerCapture(event.pointerId)
  event.preventDefault()
})

function swipe(event) {
  if (!gesture || gesture.id !== event.pointerId || gesture.swiped) return
  const dx = event.clientX - gesture.x
  const dy = event.clientY - gesture.y
  if (Math.max(Math.abs(dx), Math.abs(dy)) < renderer.cell * 0.29) return
  gesture.swiped = true
  const from = gesture.cell
  const row = Math.floor(from / SIZE) + (Math.abs(dy) > Math.abs(dx) ? Math.sign(dy) : 0)
  const col = from % SIZE + (Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : 0)
  sendAction('swap', { from, to: { row, col } })
}

canvas.addEventListener('pointermove', swipe)
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return
  swipe(event)
  if (!gesture.swiped) sendAction('select', { cell: gesture.cell })
  gesture = null
})
for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => { if (gesture?.id === event.pointerId) gesture = null })
}

canvas.addEventListener('blur', () => { renderer.cursor = null })
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return
  const arrows = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }
  if (arrows[event.key]) {
    event.preventDefault()
    const [dy, dx] = arrows[event.key]
    const next = cellIndex({ row: Math.floor(cursor / SIZE) + dy, col: cursor % SIZE + dx })
    if (next !== null) cursor = next
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    audio.unlock()
    sendAction('select', { cell: cursor })
  } else return
  renderer.cursor = cursor
})

shell.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause')
    else if (game.phase === 'paused') sendAction('resume')
  }
  if (dialog.hidden || event.key !== 'Tab') return
  const buttons = [...dialog.querySelectorAll('button:not([hidden])')]
  const first = buttons[0]
  const last = buttons.at(-1)
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
})

document.addEventListener('visibilitychange', () => {
  previous = null
  if (document.hidden && game.phase === 'playing') sendAction('pause')
})

sync()
renderer.draw(game, 0)
function frame(now) {
  const dt = previous === null ? 0 : Math.max(0, Math.min((now - previous) / 1000, 0.045))
  previous = now
  if (game.phase === 'playing') {
    tick++
    game.update(dt)
    sync()
  }
  renderer.draw(game, dt)
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
bootstrapGameSdk('daily-match-pop');
