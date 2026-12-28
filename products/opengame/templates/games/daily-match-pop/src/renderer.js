import { CANDIES, SIZE } from './config.js'

const TAU = Math.PI * 2
const clamp = (value, low, high) => Math.max(low, Math.min(high, value))
const ease = t => 1 - (1 - t) ** 3
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

function gradient(ctx, x, y, x2, y2, stops) {
  const paint = ctx.createLinearGradient(x, y, x2, y2)
  for (const [offset, color] of stops) paint.addColorStop(offset, color)
  return paint
}

function rounded(ctx, x, y, w, h, radius) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, radius)
}

function star(ctx, x, y, radius) {
  ctx.beginPath()
  ctx.moveTo(x, y - radius)
  ctx.quadraticCurveTo(x + radius * 0.17, y - radius * 0.18, x + radius, y)
  ctx.quadraticCurveTo(x + radius * 0.17, y + radius * 0.18, x, y + radius)
  ctx.quadraticCurveTo(x - radius * 0.17, y + radius * 0.18, x - radius, y)
  ctx.quadraticCurveTo(x - radius * 0.17, y - radius * 0.18, x, y - radius)
  ctx.fill()
}

function silhouette(ctx, shape) {
  ctx.beginPath()
  switch (shape) {
    case 'round':
      ctx.ellipse(50, 50, 36, 33, -0.18, 0, TAU)
      break
    case 'square':
      ctx.roundRect(16, 16, 68, 68, 18)
      break
    case 'diamond':
      ctx.moveTo(39, 19)
      ctx.quadraticCurveTo(50, 10, 61, 19)
      ctx.lineTo(80, 38)
      ctx.quadraticCurveTo(91, 50, 80, 62)
      ctx.lineTo(61, 81)
      ctx.quadraticCurveTo(50, 90, 39, 81)
      ctx.lineTo(20, 62)
      ctx.quadraticCurveTo(9, 50, 20, 38)
      ctx.closePath()
      break
    case 'drop':
      ctx.moveTo(39, 18)
      ctx.bezierCurveTo(45, 10, 53, 10, 59, 19)
      ctx.bezierCurveTo(71, 32, 83, 43, 83, 57)
      ctx.bezierCurveTo(83, 75, 68, 86, 50, 86)
      ctx.bezierCurveTo(31, 86, 17, 74, 17, 57)
      ctx.bezierCurveTo(17, 43, 30, 28, 39, 18)
      break
    case 'hex':
      ctx.moveTo(34, 17)
      ctx.lineTo(66, 17)
      ctx.quadraticCurveTo(73, 17, 77, 24)
      ctx.lineTo(88, 44)
      ctx.quadraticCurveTo(92, 50, 88, 57)
      ctx.lineTo(76, 77)
      ctx.quadraticCurveTo(72, 84, 65, 84)
      ctx.lineTo(35, 84)
      ctx.quadraticCurveTo(27, 84, 23, 77)
      ctx.lineTo(12, 57)
      ctx.quadraticCurveTo(8, 50, 12, 43)
      ctx.lineTo(23, 24)
      ctx.quadraticCurveTo(27, 17, 34, 17)
      break
    case 'heart':
      ctx.moveTo(50, 30)
      ctx.bezierCurveTo(36, 3, 10, 18, 13, 41)
      ctx.bezierCurveTo(15, 60, 33, 71, 45, 83)
      ctx.quadraticCurveTo(50, 88, 56, 83)
      ctx.bezierCurveTo(69, 71, 86, 58, 88, 41)
      ctx.bezierCurveTo(90, 16, 64, 7, 50, 30)
      break
  }
  ctx.closePath()
}

function makeCandy(palette, prism = false) {
  const image = document.createElement('canvas')
  image.width = image.height = 200
  const ctx = image.getContext('2d')
  ctx.scale(2, 2)
  const shape = prism ? 'round' : palette.shape
  ctx.shadowColor = '#150521bb'
  ctx.shadowBlur = 11
  ctx.shadowOffsetY = 5
  silhouette(ctx, shape)
  ctx.fillStyle = palette.dark
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.save()
  ctx.clip()
  ctx.fillStyle = prism
    ? gradient(ctx, 24, 16, 78, 80, [[0, '#fff292'], [0.25, '#ff70be'], [0.46, '#ab65ff'], [0.66, '#64e8ff'], [0.83, '#a0ff6c'], [1, '#7d34ad']])
    : gradient(ctx, 32, 18, 60, 86, [[0, palette.light], [0.38, palette.mid], [0.69, palette.mid], [1, palette.dark]])
  ctx.fillRect(4, 4, 92, 92)
  ctx.lineWidth = 4
  ctx.strokeStyle = '#3f124d44'
  ctx.stroke()
  ctx.translate(50, 48)
  ctx.scale(0.83, 0.81)
  ctx.translate(-50, -50)
  silhouette(ctx, shape)
  ctx.fillStyle = gradient(ctx, 25, 16, 65, 74, [[0, '#ffffff88'], [0.35, '#ffffff0b'], [0.72, '#fff4c000'], [1, '#ffffff44']])
  ctx.fill()
  ctx.restore()
  ctx.fillStyle = '#ffffffbd'
  ctx.beginPath()
  ctx.ellipse(35, shape === 'diamond' ? 36 : 32, 10, 3.7, -0.48, 0, TAU)
  ctx.fill()
  ctx.fillStyle = '#ffffff98'
  ctx.beginPath()
  ctx.arc(48, 26, 2.3, 0, TAU)
  ctx.fill()
  if (prism) {
    ctx.fillStyle = '#fff9e9'
    star(ctx, 52, 51, 22)
    star(ctx, 71, 38, 7)
  }
  return image
}

export class Renderer {
  constructor(canvas, shell) {
    this.canvas = canvas
    this.shell = shell
    this.ctx = canvas.getContext('2d')
    this.background = new Image()
    this.background.src = './assets/bg.jpg'
    this.sprites = CANDIES.map(candy => makeCandy(candy))
    this.prism = makeCandy(CANDIES[4], true)
    this.particles = []
    this.labels = []
    this.shake = 0
    this.time = 0
    this.sparks = Array.from({ length: 26 }, (_, i) => ({
      x: ((i * 97 + 31) % 191) / 191,
      y: ((i * 53 + 71) % 181) / 181,
      size: 1 + (i % 4),
      phase: i * 2.39,
    }))
    new ResizeObserver(() => this.resize()).observe(shell)
    this.resize()
  }

  resize() {
    this.width = this.shell.clientWidth
    this.height = this.shell.clientHeight
    this.dpr = Math.min(2, devicePixelRatio || 1)
    this.canvas.width = Math.round(this.width * this.dpr)
    this.canvas.height = Math.round(this.height * this.dpr)
    const edge = Math.min(this.width - 32, this.height * 0.55, 424)
    this.cell = Math.max(1, Math.floor(edge / SIZE))
    this.edge = this.cell * SIZE
    this.x = (this.width - this.edge) / 2
    this.playY = clamp((this.height - this.edge) * 0.6, 112, this.height - this.edge - 64)
    this.titleY = this.height * 0.53
    this.titleScale = Math.min(1, this.height * 0.415 / this.edge)
    this.shell.style.setProperty('--board-top', this.playY + 'px')
    this.shell.style.setProperty('--board-bottom', this.playY + this.edge + 'px')
    this.shell.style.setProperty('--board-width', this.edge + 'px')
    this.shell.style.setProperty('--title-board', this.titleY + 'px')
  }

  position(i, y = this.playY) {
    const col = (i % SIZE + SIZE) % SIZE
    return [this.x + (col + 0.5) * this.cell, y + (Math.floor(i / SIZE) + 0.5) * this.cell]
  }

  hit(x, y) {
    const rect = this.canvas.getBoundingClientRect()
    const col = Math.floor((x - rect.left - this.x) / this.cell)
    const line = Math.floor((y - rect.top - this.playY) / this.cell)
    return col < 0 || col >= SIZE || line < 0 || line >= SIZE ? null : line * SIZE + col
  }

  candy(tile, x, y, size, spin = 0) {
    const ctx = this.ctx
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(spin)
    ctx.drawImage(tile.kind === 'prism' ? this.prism : this.sprites[tile.color], -size / 2, -size / 2, size, size)
    const r = size * 0.23
    ctx.strokeStyle = '#fff9ed'
    ctx.fillStyle = '#fff9ed'
    ctx.lineWidth = Math.max(1.3, size * 0.039)
    ctx.lineCap = 'round'
    if (tile.kind === 'row' || tile.kind === 'column') {
      if (tile.kind === 'column') ctx.rotate(Math.PI / 2)
      for (const d of [-0.33, 0.33]) {
        ctx.beginPath()
        ctx.moveTo(-r, r * d)
        ctx.lineTo(r, r * d)
        ctx.stroke()
      }
    } else if (tile.kind === 'burst') {
      star(ctx, 0, 0, r)
    }
    ctx.restore()
  }

  ambience() {
    const { ctx, width: w, height: h, time } = this
    ctx.fillStyle = gradient(ctx, 0, 0, w * 0.55, h, [[0, '#4a2568'], [0.5, '#28133f'], [1, '#100c22']])
    ctx.fillRect(0, 0, w, h)
    if (this.background.complete && this.background.naturalWidth) {
      const scale = Math.max(w / this.background.naturalWidth, h / this.background.naturalHeight)
      const iw = this.background.naturalWidth * scale
      const ih = this.background.naturalHeight * scale
      ctx.globalAlpha = 0.25
      ctx.drawImage(this.background, (w - iw) / 2, (h - ih) / 2, iw, ih)
      ctx.globalAlpha = 1
    }
    ctx.fillStyle = gradient(ctx, 0, 0, w * 0.2, h, [[0, '#2112354a'], [0.55, '#2b133464'], [1, '#100919ed']])
    ctx.fillRect(0, 0, w, h)
    const aura = ctx.createRadialGradient(w * 0.5, h * 0.27, 5, w * 0.5, h * 0.34, Math.max(w * 0.65, h * 0.43))
    aura.addColorStop(0, '#e757b349')
    aura.addColorStop(0.55, '#8631da1b')
    aura.addColorStop(1, '#230e4300')
    ctx.fillStyle = aura
    ctx.fillRect(0, 0, w, h)
    for (const point of this.sparks) {
      const pulse = Math.sin(time * 1.4 + point.phase) * 0.13
      ctx.fillStyle = `rgba(255, 216, 218, ${0.25 + pulse})`
      star(ctx, point.x * w, point.y * h + pulse * 12, point.size)
    }
  }

  hero() {
    const { ctx, width, height, time } = this
    const x = width / 2
    const y = this.titleY * 0.19
    const size = Math.min(width * 0.235, height * 0.142)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(-0.2)
    for (let i = 0; i < 2; i++) {
      ctx.strokeStyle = i ? '#ffc6eb2c' : '#ffddac61'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.ellipse(0, 4, size * (1.28 + i * 0.18), size * (0.29 + i * 0.12), 0, 0, TAU)
      ctx.stroke()
    }
    ctx.restore()
    this.candy({ color: 1 }, x - size * 0.73, y + 9 + Math.sin(time * 1.5) * 4, size * 0.72, -0.27)
    this.candy({ color: 3 }, x + size * 0.71, y + 10 + Math.sin(time * 1.5 + 2) * 4, size * 0.77, 0.28)
    this.candy({ color: 0 }, x, y + Math.sin(time * 1.8 + 1) * 4, size * 1.07, -0.13)
    ctx.fillStyle = '#ffe8b4'
    star(ctx, x - size * 1.16, y - size * 0.21, size * 0.10)
    star(ctx, x + size * 1.15, y - size * 0.31, size * 0.075)
    star(ctx, x + size * 0.48, y - size * 0.45, size * 0.055)
  }

  board(game, title) {
    const { ctx, cell, edge, x, time } = this
    const y = title ? this.titleY : this.playY
    const anim = title ? null : game.animation
    const t = anim ? clamp(anim.time / anim.duration, 0, 1) : 0
    ctx.save()
    if (title) {
      ctx.translate(this.width * (1 - this.titleScale) / 2, y * (1 - this.titleScale))
      ctx.scale(this.titleScale, this.titleScale)
      ctx.globalAlpha = 0.78
    }
    if (!title && this.shake > 0 && !reduced.matches) {
      ctx.translate(Math.sin(time * 105) * this.shake, Math.cos(time * 93) * this.shake * 0.35)
    }
    ctx.shadowColor = '#11071bd9'
    ctx.shadowBlur = 24
    ctx.shadowOffsetY = 14
    rounded(ctx, x - 8, y - 8, edge + 16, edge + 16, 24)
    ctx.fillStyle = gradient(ctx, x, y, x + edge, y + edge, [[0, '#613d74'], [0.45, '#322043'], [1, '#25152f']])
    ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.lineWidth = 1
    ctx.strokeStyle = '#f9c9ff47'
    ctx.stroke()
    for (let i = 0; i < game.board.length; i++) {
      const [px, py] = this.position(i, y)
      rounded(ctx, px - cell / 2 + 2, py - cell / 2 + 2, cell - 4, cell - 4, cell * 0.24)
      ctx.fillStyle = i % 2 ? '#211329' : '#291a35'
      ctx.fill()
      if (game.frost[i]) {
        ctx.fillStyle = gradient(ctx, px, py - cell / 2, px, py + cell / 2, [[0, '#bbf7ffb0'], [1, '#558de492']])
        ctx.fill()
        ctx.strokeStyle = '#d5feffb3'
        ctx.stroke()
        ctx.fillStyle = '#e2fdff'
        star(ctx, px + cell * 0.32, py - cell * 0.32, cell * 0.10)
      }
      const selected = !title && (game.selection === i || game.hint?.includes(i) || this.cursor === i)
      if (selected) {
        ctx.strokeStyle = game.selection === i || this.cursor === i ? '#fff0ae' : `rgba(255, 237, 177, ${0.51 + Math.sin(time * 7) * 0.29})`
        ctx.lineWidth = 2
        ctx.stroke()
      }
    }
    rounded(ctx, x, y, edge, edge, 15)
    ctx.clip()
    for (let i = 0; i < game.board.length; i++) {
      const tile = game.board[i]
      if (!tile) continue
      let [px, py] = this.position(i, y)
      let scale = 1.07
      let alpha = 1
      if (anim?.from.has(i)) {
        const [ox, oy] = this.position(anim.from.get(i), y)
        const progress = anim.kind === 'fall' ? 1 - (1 - t) ** 2 : ease(t)
        px = ox + (px - ox) * progress
        py = oy + (py - oy) * progress
      }
      if (anim?.kind === 'clear' && game.clear.hits.has(i)) {
        scale *= 1 + Math.sin(t * Math.PI) * 0.32
        alpha = 1 - t * 0.95
      }
      if (anim?.kind === 'shuffle') {
        scale *= 0.55 + ease(t) * 0.45
        alpha = 0.2 + 0.8 * t
      }
      if (title) py += Math.sin(time * 2 + i * 0.66) * 1.9
      ctx.globalAlpha = alpha * (title ? 0.88 : 1)
      this.candy(tile, px, py, cell * scale)
    }
    ctx.restore()
  }

  event(event) {
    if (event.kind === 'reset') {
      this.particles.length = this.labels.length = 0
      this.shake = 0
      return
    }
    if (event.kind === 'shuffle') {
      this.labels.push({ x: this.width / 2, y: this.playY + this.edge / 2, text: 'Fresh mix!', life: 1, ttl: 1 })
      return
    }
    if (event.kind !== 'pop') return
    let x = 0
    let y = 0
    for (const tile of event.popped) {
      const [px, py] = this.position(tile.index)
      x += px
      y += py
      if (this.particles.length > 220) continue
      const color = CANDIES[tile.color].light
      for (let i = 0; i < (reduced.matches ? 3 : 8); i++) {
        const angle = Math.random() * TAU
        const speed = 30 + Math.random() * 145
        const ttl = 0.26 + Math.random() * 0.37
        this.particles.push({ x: px, y: py, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, color, life: ttl, ttl, size: 1.5 + Math.random() * 4 })
      }
    }
    x = clamp(x / event.popped.length, 85, this.width - 85)
    y = y / event.popped.length - 8
    const text = event.combo > 1 ? `${event.combo}× COMBO  +${event.points}` : `+${event.points}`
    this.labels.push({ x, y, text, life: 0.83, ttl: 0.83, combo: event.combo > 1 })
    this.shake = event.special || event.combo > 1 ? Math.min(6, 2 + event.combo) : 0.9
  }

  effects(dt) {
    const ctx = this.ctx
    for (const particle of this.particles) {
      particle.life -= dt
      particle.x += particle.vx * dt
      particle.y += particle.vy * dt
      particle.vy += 168 * dt
      ctx.globalAlpha = Math.max(0, particle.life / particle.ttl)
      ctx.fillStyle = particle.color
      star(ctx, particle.x, particle.y, particle.size)
    }
    this.particles = this.particles.filter(particle => particle.life > 0)
    for (const label of this.labels) {
      label.life -= dt
      const y = label.y - (1 - label.life / label.ttl) * 36
      ctx.globalAlpha = clamp(label.life * 4, 0, 1)
      ctx.font = `900 ${label.combo ? 20 : 17}px system-ui`
      ctx.textAlign = 'center'
      ctx.lineJoin = 'round'
      ctx.strokeStyle = '#421745'
      ctx.lineWidth = 5
      ctx.strokeText(label.text, label.x, y)
      ctx.fillStyle = label.combo ? '#fff093' : '#fff8e9'
      ctx.fillText(label.text, label.x, y)
    }
    this.labels = this.labels.filter(label => label.life > 0)
    ctx.globalAlpha = 1
  }

  draw(game, dt) {
    if (game.phase !== 'paused' && !reduced.matches) this.time += dt
    if (game.phase !== 'paused') this.shake = Math.max(0, this.shake - dt * 19)
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    this.ambience()
    const title = game.phase === 'ready'
    if (title) this.hero()
    this.board(game, title)
    if (!title) this.effects(game.phase === 'paused' ? 0 : dt)
  }
}
