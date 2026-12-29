import { MOTION, STAGES, VIEW } from './config.js'

const floor = VIEW.height - 74
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

export function createGame() {
  return {
    phase: 'title', level: 1, player: null, ledges: [], events: [],
    tick: 0, time: 0, camera: 0, score: 0, seeds: 0, combo: 0, peak: 0,
  }
}

export function startStage(game, level = game.level) {
  const tick = game.tick
  Object.assign(game, createGame())
  game.tick = tick
  game.level = Number.isInteger(level) ? clamp(level, 1, STAGES.length) : 1
  const base = { x: VIEW.width / 2, origin: VIEW.width / 2, y: floor, width: 132, kind: 'base' }
  let y = floor
  game.ledges = [base, ...STAGES[game.level - 1].rows.map(([x, rise, width, kind = 'grass'], i) => {
    y -= rise
    return { x, origin: x, y, width, kind, i: i + 1, seed: kind !== 'goal' }
  })]
  game.player = {
    x: base.x, y: floor - MOTION.radius, vx: 0, vy: -MOTION.bounce,
    facing: 1, squash: 0, stun: 0,
  }
  game.phase = 'playing'
  emit(game, 'hop', base.x, base.y)
}

function emit(game, type, x, y, label) {
  game.events.push({ type, x, y, label })
}

export function beetleX(ledge, time) {
  return ledge.x + Math.sin(time * 3.1 + ledge.i * 1.7) * (ledge.width * .38)
}

export function seedX(ledge) {
  return ledge.x + (ledge.kind === 'beetle' ? (ledge.i % 2 ? -1 : 1) * 22 : 0)
}

export function step(game, input, dt) {
  if (game.phase !== 'playing' || dt <= 0) return
  game.tick++
  const count = Math.ceil(dt / MOTION.maxStep)
  for (let i = 0; i < count && game.phase === 'playing'; i++) advance(game, input, dt / count)
}

function advance(game, input, dt) {
  const p = game.player
  const r = MOTION.radius
  game.time += dt
  p.stun = Math.max(0, p.stun - dt)
  p.squash *= Math.exp(-13 * dt)
  if (!p.stun) p.vx += (input * MOTION.speed - p.vx) * (1 - Math.exp(-MOTION.response * dt))
  if (input) p.facing = Math.sign(input)
  p.x = clamp(p.x + p.vx * dt, r, VIEW.width - r)
  const oldY = p.y
  p.vy += MOTION.gravity * dt
  p.y += p.vy * dt

  for (const ledge of game.ledges) {
    if (ledge.kind === 'drift') ledge.x = ledge.origin + Math.sin(game.time * 1.8 + ledge.i) * 22
    const sx = seedX(ledge)
    if (ledge.seed && Math.hypot(p.x - sx, p.y - (ledge.y - 31)) < 25) {
      ledge.seed = false
      game.seeds++
      game.combo++
      const points = 100 + Math.min(5, game.combo - 1) * 25
      game.score += points
      emit(game, 'seed', sx, ledge.y - 31, game.combo > 1 ? `+${points}  ×${game.combo}` : '+100')
    }
  }

  for (let i = game.ledges.length - 1; i >= 0; i--) {
    const ledge = game.ledges[i]
    if (p.vy < 0 || oldY + r > ledge.y || p.y + r < ledge.y ||
        Math.abs(p.x - ledge.x) > ledge.width / 2 + r * .55) continue
    land(game, ledge)
    break
  }

  game.peak = Math.max(game.peak, Math.floor(floor - r - p.y))
  const target = Math.max(0, MOTION.anchor - (floor - r - game.peak))
  game.camera += Math.max(0, target - game.camera) * (1 - Math.exp(-9 * dt))
  if (p.y + game.camera > VIEW.height + 42) {
    game.phase = 'gameover'
    emit(game, 'fall', p.x, p.y)
  }
}

function land(game, ledge) {
  const p = game.player
  p.y = ledge.y - MOTION.radius
  p.squash = 1
  if (ledge.kind === 'goal') {
    game.phase = 'victory'
    game.score += 500
    emit(game, 'win', p.x, ledge.y, '+500')
    return
  }
  const critterOffset = ledge.kind === 'beetle' ? p.x - beetleX(ledge, game.time) : Infinity
  if (Math.abs(critterOffset) < 23) {
    game.combo = 0
    p.vx = (critterOffset < 0 ? -1 : 1) * 245
    p.vy = -260
    p.stun = .40
    emit(game, 'bump', p.x, ledge.y, 'BONK!')
    return
  }
  const boosted = ledge.kind === 'spring'
  p.vy = -(boosted ? MOTION.boost : MOTION.bounce)
  emit(game, boosted ? 'spring' : 'hop', p.x, ledge.y, boosted ? 'BOOST!' : '')
}

export function selfTests() {
  const tests = {}
  function check(name, detail, fn) {
    try { tests[name] = { pass: Boolean(fn()), detail } }
    catch (error) { tests[name] = { pass: false, detail: `${detail} (${error.message})` } }
  }
  const fresh = () => { const g = createGame(); startStage(g); g.events.length = 0; return g }
  const drop = (g, ledge) => {
    Object.assign(g.player, { x: ledge.x, y: ledge.y - MOTION.radius - .5, vy: 110 })
    step(g, 0, 1 / 120)
  }
  check('stage layouts', 'Ten unique courses with ledges inside the field and rises within jump reach.', () =>
    STAGES.length === 10 && new Set(STAGES.map(s => s.name)).size === 10 && STAGES.every(s =>
      s.rows.at(-1)[3] === 'goal' && s.rows.every(([x, rise, width]) =>
        x - width / 2 - 22 > 0 && x + width / 2 + 22 < VIEW.width &&
        rise < MOTION.bounce ** 2 / (2 * MOTION.gravity))))
  check('steering and pause', 'Steering moves the chick and a paused frame preserves position and tick.', () => {
    const g = fresh()
    step(g, -1, .03)
    const { x } = g.player
    g.phase = 'paused'
    step(g, 1, .03)
    return x < VIEW.width / 2 && g.player.x === x && g.tick === 1
  })
  check('spring bounce', 'A descending landing on a spring gives a stronger upward launch.', () => {
    const g = fresh()
    drop(g, g.ledges.find(l => l.kind === 'spring'))
    return g.player.vy === -MOTION.boost && g.events.some(e => e.type === 'spring')
  })
  check('seed scoring', 'A seed scores once, even when the chick stays within collection range.', () => {
    const g = fresh(), ledge = g.ledges[1]
    Object.assign(g.player, { x: ledge.x, y: ledge.y - 31, vy: 0 })
    step(g, 0, .02)
    step(g, 0, .02)
    return g.score === 100 && g.seeds === 1 && !ledge.seed
  })
  check('critter collision', 'Touching a beetle on landing knocks the chick sideways and clears the combo.', () => {
    const g = fresh()
    startStage(g, 3)
    const l = g.ledges.find(ledge => ledge.kind === 'beetle')
    g.time = -l.i * 1.7 / 3.1
    g.combo = 3
    drop(g, l)
    return g.player.stun > 0 && g.combo === 0 && g.events.some(e => e.type === 'bump')
  })
  check('finish and fall', 'Goal landings win, falling off screen loses, and neither advances tick afterward.', () => {
    const win = fresh(), loss = fresh()
    drop(win, win.ledges.at(-1))
    loss.player.y = VIEW.height + 60
    step(loss, 0, .01)
    const tick = win.tick
    step(win, 1, .03)
    return win.phase === 'victory' && win.score === 500 && loss.phase === 'gameover' && win.tick === tick
  })
  return tests
}
