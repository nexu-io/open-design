import { LEVELS, POINTS, SIZE, TIMING } from './config.js'

const COUNT = SIZE ** 2
const indices = [...Array(COUNT).keys()]
const column = index => index % SIZE
const row = index => Math.floor(index / SIZE)
const adjacent = (a, b) => Number.isInteger(a) && Number.isInteger(b) &&
  a >= 0 && b >= 0 && a < COUNT && b < COUNT &&
  Math.abs(column(a) - column(b)) + Math.abs(row(a) - row(b)) === 1
const swap = (board, a, b) => { [board[a], board[b]] = [board[b], board[a]] }

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

export function findRuns(board) {
  const runs = []
  for (const step of [1, SIZE]) {
    for (const first of indices) {
      const tile = board[first]
      if (!tile || tile.kind === 'prism') continue
      const offset = step === 1 ? column(first) : row(first)
      if (offset && board[first - step]?.kind !== 'prism' && board[first - step]?.color === tile.color) continue
      const cells = [first]
      for (let n = 1; offset + n < SIZE; n++) {
        const next = board[first + n * step]
        if (next?.color !== tile.color || next.kind === 'prism') break
        cells.push(first + n * step)
      }
      if (cells.length >= 3) runs.push({ cells, step })
    }
  }
  return runs
}

export function findMove(board) {
  for (const a of indices) {
    for (const b of [a + 1, a + SIZE]) {
      if (!adjacent(a, b)) continue
      if (board[a]?.kind === 'prism' || board[b]?.kind === 'prism') return [a, b]
      swap(board, a, b)
      const valid = findRuns(board).some(run => run.cells.includes(a) || run.cells.includes(b))
      swap(board, a, b)
      if (valid) return [a, b]
    }
  }
  return null
}

function openingBoard(level, random, opening = level.opening) {
  while (true) {
    const board = []
    for (const i of indices) {
      const fixed = opening?.[row(i)]?.[column(i)]
      const allowed = [...Array(level.colors).keys()].filter(color =>
        !(column(i) >= 2 && board[i - 1].color === color && board[i - 2].color === color) &&
        !(row(i) >= 2 && board[i - SIZE].color === color && board[i - SIZE * 2].color === color))
      board.push({ color: fixed === undefined ? allowed[Math.floor(random() * allowed.length)] : Number(fixed) })
    }
    if (!findRuns(board).length && findMove(board)) return board
    opening = null
  }
}

function planClear(board, runs, preferred, prismPair) {
  const hits = new Set(runs.flatMap(run => run.cells))
  const creations = new Map()
  const rank = { row: 1, column: 1, burst: 2, prism: 3 }
  const groups = []
  for (const run of runs) {
    const overlapping = groups.filter(group => group.some(member => member.cells.some(cell => run.cells.includes(cell))))
    const merged = [run, ...overlapping.flat()]
    for (const group of overlapping) groups.splice(groups.indexOf(group), 1)
    groups.push(merged)
  }
  for (const group of groups) {
    const cells = [...new Set(group.flatMap(run => run.cells))]
    const longest = Math.max(...group.map(run => run.cells.length))
    const kind = longest >= 5 ? 'prism' : group.length > 1 ? 'burst' :
      longest === 4 ? (group[0].step === 1 ? 'row' : 'column') : null
    if (!kind) continue
    const eligible = cells.filter(cell => !board[cell].kind)
    const intersection = eligible.find(cell => group.filter(run => run.cells.includes(cell)).length > 1)
    const cell = preferred.find(i => eligible.includes(i)) ?? intersection ?? eligible[Math.floor(eligible.length / 2)]
    if (cell !== undefined && (!creations.has(cell) || rank[kind] > rank[creations.get(cell)])) creations.set(cell, kind)
  }

  let prismColor
  if (prismPair) {
    const [a, b] = prismPair
    const both = board[a].kind === 'prism' && board[b].kind === 'prism'
    prismColor = board[a].kind === 'prism' ? board[b].color : board[a].color
    hits.add(a).add(b)
    for (const i of indices) if (both || board[i]?.color === prismColor) hits.add(i)
  }
  // A Set iterator also visits new cells added by chained specials.
  for (const i of hits) {
    if (creations.has(i)) continue
    switch (board[i]?.kind) {
      case 'row':
        for (let x = 0; x < SIZE; x++) hits.add(row(i) * SIZE + x)
        break
      case 'column':
        for (let y = 0; y < SIZE; y++) hits.add(y * SIZE + column(i))
        break
      case 'burst':
        for (const j of indices) {
          if (Math.abs(column(i) - column(j)) <= 1 && Math.abs(row(i) - row(j)) <= 1) hits.add(j)
        }
        break
      case 'prism':
        for (const j of indices) if (board[j]?.color === (prismColor ?? board[i].color)) hits.add(j)
        break
    }
  }
  return { hits, creations }
}

export class Game {
  constructor() {
    this.load(0, 'ready')
  }

  load(index, phase = 'playing') {
    this.index = Math.max(0, Math.min(LEVELS.length - 1, Math.trunc(Number(index)) || 0))
    this.level = LEVELS[this.index]
    this.random = randomFrom(this.level.seed)
    this.board = openingBoard(this.level, this.random)
    this.frost = indices.map(i => this.level.frost?.[row(i)]?.[column(i)] === '#')
    this.frostLeft = this.frost.filter(Boolean).length
    this.collected = Array(this.level.colors).fill(0)
    this.moves = this.level.moves
    this.score = 0
    this.combo = 0
    this.bestCombo = 0
    this.cleared = 0
    this.turn = null
    this.animation = null
    this.selection = null
    this.idle = 0
    this.hint = null
    this.phase = phase
    this.events = [{ kind: 'reset' }]
  }

  goals() {
    const goals = [{ label: 'Score', value: this.score, target: this.level.goals.score }]
    for (const [color, target] of Object.entries(this.level.goals.candy ?? {})) {
      goals.push({ color: Number(color), value: this.collected[color], target })
    }
    if (this.level.frost) {
      const target = this.level.frost.join('').split('#').length - 1
      goals.push({ kind: 'frost', label: 'Frost', value: target - this.frostLeft, target })
    }
    return goals
  }

  get interactive() { return this.phase === 'playing' && !this.animation }

  select(index) {
    if (!this.interactive || !Number.isInteger(index) || !this.board[index]) return false
    this.idle = 0
    this.hint = null
    if (adjacent(this.selection, index)) return this.trySwap(this.selection, index)
    this.selection = this.selection === index ? null : index
    this.events.push({ kind: 'select' })
    return true
  }

  trySwap(a, b) {
    if (!this.interactive || !adjacent(a, b)) return false
    this.selection = null
    this.hint = null
    this.idle = 0
    this.combo = 0
    this.turn = [a, b]
    this.slide(a, b, 'swap')
    return true
  }

  slide(a, b, kind) {
    swap(this.board, a, b)
    this.animate(kind, TIMING.swap, new Map([[a, b], [b, a]]))
    this.events.push({ kind })
  }

  animate(kind, duration, from = new Map()) {
    this.animation = { kind, duration, time: 0, from }
  }

  update(dt) {
    if (this.phase !== 'playing') return
    if (this.animation) {
      const animation = this.animation
      animation.time += dt
      if (animation.time >= animation.duration) {
        this.animation = null
        this.advance(animation.kind)
      }
    } else {
      this.idle += dt
      if (this.idle >= TIMING.hint && !this.hint) this.hint = findMove(this.board)
    }
  }

  advance(kind) {
    if (kind === 'clear') {
      this.drop()
      return
    }
    if (kind === 'fall') {
      const runs = findRuns(this.board)
      if (runs.length && this.combo < 24) this.pop(planClear(this.board, runs, []))
      else this.settle(runs.length > 0)
      return
    }
    if (kind !== 'swap') return
    const [a, b] = this.turn
    const prismPair = this.board[a].kind === 'prism' || this.board[b].kind === 'prism' ? this.turn : null
    const runs = findRuns(this.board)
    if (!runs.length && !prismPair) {
      this.slide(a, b, 'reject')
      return
    }
    this.moves--
    this.pop(planClear(this.board, runs, [b, a], prismPair))
  }

  pop({ hits, creations }) {
    this.combo++
    this.bestCombo = Math.max(this.combo, this.bestCombo)
    const popped = [...hits].map(index => ({ index, ...this.board[index] }))
    const points = hits.size * POINTS * this.combo
    this.score += points
    this.cleared += hits.size
    for (const { index, color, kind } of popped) {
      if (kind !== 'prism') this.collected[color]++
      if (this.frost[index]) {
        this.frost[index] = false
        this.frostLeft--
      }
    }
    this.clear = { hits, creations }
    this.events.push({ kind: 'pop', popped, points, combo: this.combo, special: popped.some(tile => tile.kind) || creations.size > 0 })
    this.animate('clear', TIMING.clear)
  }

  drop() {
    const { hits, creations } = this.clear
    for (const i of hits) this.board[i] = creations.has(i) ? { color: this.board[i].color, kind: creations.get(i) } : null
    this.clear = null
    const from = new Map()
    for (let x = 0; x < SIZE; x++) {
      let write = SIZE - 1
      for (let y = SIZE - 1; y >= 0; y--) {
        const origin = y * SIZE + x
        if (!this.board[origin]) continue
        const target = write-- * SIZE + x
        this.board[target] = this.board[origin]
        if (target !== origin) from.set(target, origin)
      }
      const top = write
      for (; write >= 0; write--) {
        const target = write * SIZE + x
        this.board[target] = { color: Math.floor(this.random() * this.level.colors) }
        from.set(target, (write - top - 1) * SIZE + x)
      }
    }
    this.animate('fall', TIMING.fall, from)
  }

  settle(forceShuffle = false) {
    this.turn = null
    if (this.goals().every(goal => goal.value >= goal.target)) this.phase = 'win'
    else if (this.moves === 0) this.phase = 'loss'
    if (this.phase !== 'playing') {
      this.events.push({ kind: this.phase })
      return
    }
    if (forceShuffle || !findMove(this.board)) {
      this.board = openingBoard(this.level, this.random, null)
      this.animate('shuffle', TIMING.shuffle)
      this.events.push({ kind: 'shuffle' })
    }
  }
}

export function runSelfTests() {
  const checks = {
    'Stable stage openings': () => {
      for (let i = 0; i < LEVELS.length; i++) {
        const game = new Game()
        game.load(i)
        if (findRuns(game.board).length || !findMove(game.board)) throw Error(game.level.name)
      }
      return 'All 10 stages open with a legal move and no pre-cleared matches.'
    },
    'Every legal swap earns progress': () => {
      for (let i = 0; i < LEVELS.length; i++) {
        const game = new Game()
        game.load(i)
        game.trySwap(...findMove(game.board))
        finish(game)
        if (!game.score || game.moves !== game.level.moves - 1 || findRuns(game.board).length) throw Error(game.level.name)
      }
      return 'A legal move costs one turn, scores points and settles on every stage.'
    },
    'Invalid swaps return the tiles': () => {
      const game = new Game()
      game.load(0)
      const before = JSON.stringify(game.board)
      const pair = indices.flatMap(a => [a + 1, a + SIZE].filter(b => adjacent(a, b)).map(b => [a, b]))
        .find(([a, b]) => {
          swap(game.board, a, b)
          const valid = findRuns(game.board).length
          swap(game.board, a, b)
          return !valid
        })
      game.trySwap(...pair)
      finish(game)
      if (JSON.stringify(game.board) !== before || game.moves !== game.level.moves) throw Error('Swap changed the board or spent a move.')
      return 'An unmatched swap animates back for free.'
    },
    'Special candies form and chain': () => {
      const board = Array.from({ length: COUNT }, (_, index) => ({ color: (row(index) + column(index) * 2) % 6 }))
      const line = [15, 16, 17, 18, 19]
      for (const i of line) board[i] = { color: 4 }
      const plan = planClear(board, [{ cells: line, step: 1 }], [17])
      if (plan.creations.get(17) !== 'prism') throw Error('Five in a row did not create a rainbow.')
      board[17] = { color: 4, kind: 'prism' }
      board[3] = { color: 4, kind: 'column' }
      const chain = planClear(board, [], [], [17, 18])
      if (!chain.hits.has(45) || !line.every(i => chain.hits.has(i))) throw Error('Rainbow did not trigger the striped candy.')
      return 'A five-match creates a rainbow that activates matching specials.'
    },
    'Frost and color objectives track clears': () => {
      const game = new Game()
      game.load(5)
      const index = game.frost.indexOf(true)
      const color = game.board[index].color
      const before = game.frostLeft
      game.pop({ hits: new Set([index]), creations: new Map() })
      if (game.collected[color] !== 1 || game.frostLeft !== before - 1 || game.frost[index]) throw Error('Objective counts did not change.')
      return 'A single clear advances collection and removes frost at that cell.'
    },
    'Win, loss and pause respect round state': () => {
      const game = new Game()
      game.load(0)
      game.trySwap(...findMove(game.board))
      game.phase = 'paused'
      game.update(1)
      if (game.animation.time !== 0) throw Error('Paused animation advanced.')
      game.load(0)
      game.moves = 0
      game.settle()
      if (game.phase !== 'loss') throw Error('An unfinished stage did not end.')
      game.load(0)
      game.moves = 0
      game.score = game.level.goals.score
      game.collected[0] = game.level.goals.candy[0]
      game.settle()
      if (game.phase !== 'win') throw Error('A completed final move did not win.')
      return 'Pause freezes simulation and finishing all goals on the last move wins.'
    },
  }

  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try { return [name, { pass: true, detail: check() }] }
    catch (error) { return [name, { pass: false, detail: error.message }] }
  }))
}

function finish(game) {
  for (let steps = 0; steps < 100 && game.animation; steps++) game.update(1)
  if (game.animation) throw Error('Board did not settle.')
}
