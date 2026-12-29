import { LEDGE_COLORS, VIEW } from './config.js'
import { beetleX, seedX } from './game.js'

const { width: W, height: H } = VIEW
const sky = new Image()
sky.src = './assets/bg.jpg'

function fill(ctx, color, draw) {
  ctx.fillStyle = color
  ctx.beginPath()
  draw()
  ctx.fill()
}

function oval(ctx, x, y, rx, ry, color, angle = 0) {
  fill(ctx, color, () => ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2))
}

function rounded(ctx, x, y, w, h, r, color) {
  fill(ctx, color, () => ctx.roundRect(x, y, w, h, r))
}

function gradient(ctx, y, bottom, colors) {
  const g = ctx.createLinearGradient(0, y, 0, bottom)
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
  return g
}

function sparkle(ctx, x, y, size, color) {
  fill(ctx, color, () => {
    ctx.moveTo(x, y - size)
    ctx.quadraticCurveTo(x + 1, y - 1, x + size * .7, y)
    ctx.quadraticCurveTo(x + 1, y + 1, x, y + size)
    ctx.quadraticCurveTo(x - 1, y + 1, x - size * .7, y)
    ctx.quadraticCurveTo(x - 1, y - 1, x, y - size)
  })
}

function background(ctx, time) {
  ctx.fillStyle = gradient(ctx, 0, H, ['#6dbadc', '#bde8de', '#b3d383'])
  ctx.fillRect(0, 0, W, H)
  if (sky.complete && sky.naturalWidth) {
    const scale = Math.max(W / sky.naturalWidth, H / sky.naturalHeight)
    const w = sky.naturalWidth * scale, h = sky.naturalHeight * scale
    ctx.drawImage(sky, (W - w) / 2, (H - h) / 2, w, h)
  }
  ctx.fillStyle = gradient(ctx, 0, H, ['#214e6a54', '#defcdb00', '#233e3470'])
  ctx.fillRect(0, 0, W, H)
  for (let i = 0; i < 22; i++) {
    const x = (i * 113.6 + time * (8 + i % 4)) % (W + 28) - 14
    const y = (i * 83.8) % H + Math.sin(time * .85 + i) * 14
    sparkle(ctx, x, y, 2 + i % 4, i % 3 ? '#fff9c98c' : '#fffef0ce')
  }
}

function flower(ctx, x, y, color, size = 1) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size, size)
  rounded(ctx, -1, -8, 2, 9, 1, '#628e48')
  for (let i = 0; i < 5; i++) {
    const angle = i * 1.257
    oval(ctx, Math.cos(angle) * 2.6, -8 + Math.sin(angle) * 2.6, 1.9, 1.9, color)
  }
  oval(ctx, 0, -8, 1.6, 1.6, '#ed9d49')
  ctx.restore()
}

function ledgeArt(ctx, ledge, time) {
  const { x, y, width: w, kind, i = 0 } = ledge
  const [shine, grass, rim, earth, shade] = LEDGE_COLORS[
    kind === 'goal' || kind === 'spring' ? 1 : kind === 'drift' ? 2 : kind === 'beetle' ? 3 : i % 3
  ]
  const left = x - w / 2
  oval(ctx, x, y + 19, w * .43, 9, '#244b4e29')
  fill(ctx, gradient(ctx, y + 4, y + 26, [earth, shade]), () => {
    ctx.moveTo(left + 1, y + 6)
    ctx.lineTo(left + w - 1, y + 6)
    ctx.quadraticCurveTo(left + w - 6, y + 28, x, y + 27)
    ctx.quadraticCurveTo(left + 5, y + 24, left + 1, y + 6)
  })
  for (let j = 0; j < 6; j++) {
    oval(ctx, left + w * (.16 + j * .135), y + 14 + (j * 7 % 6), 2 + j % 2, 1.2, '#ffe5b254', -.38)
  }
  rounded(ctx, left, y, w, 12, 6, rim)
  rounded(ctx, left, y - 3, w, 10, 6, gradient(ctx, y - 3, y + 7, [shine, grass, rim]))
  rounded(ctx, left + 9, y - 2, w * .57, 2, 1, '#ffffedac')
  for (let j = 0; j < 5; j++) {
    const tuftX = left + 10 + j * (w - 20) / 4
    oval(ctx, tuftX, y + 6, 4 + j % 3, 4, grass)
  }
  flower(ctx, left + 13, y, i % 2 ? '#ffddb4' : '#fff5cf', .67)
  flower(ctx, left + w - 12, y, i % 2 ? '#fff6b9' : '#ffc9d3', .54)
  if (kind === 'spring') springArt(ctx, x, y)
  if (kind === 'beetle') beetleArt(ctx, beetleX(ledge, time), y - 6, time)
  if (kind === 'goal') goalArt(ctx, x, y, time)
}

function springArt(ctx, x, y) {
  rounded(ctx, x - 14, y - 4, 28, 6, 3, '#824559')
  ctx.lineWidth = 3
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#ffeab4'
  ctx.beginPath()
  ctx.moveTo(x - 8, y - 4)
  ctx.lineTo(x + 8, y - 7)
  ctx.lineTo(x - 8, y - 11)
  ctx.lineTo(x + 8, y - 15)
  ctx.stroke()
  rounded(ctx, x - 14, y - 18, 28, 6, 3, gradient(ctx, y - 18, y - 12, ['#fff5c9','#ffb964','#ca6a70']))
}

function beetleArt(ctx, x, y, time) {
  oval(ctx, x, y + 4, 13, 3, '#633b5f42')
  oval(ctx, x, y, 12, 7, '#4b344b')
  oval(ctx, x - 1, y - 2, 10, 8, gradient(ctx, y - 10, y + 5, ['#ffc38e','#d65368','#86365f']))
  oval(ctx, x + 9, y - 2, 4, 4, '#5d3956')
  oval(ctx, x + 10, y - 3, 1.3, 1.3, '#fff2c8')
  oval(ctx, x - 5, y - 4, 2.5, 1.8, '#fff0b6a3')
  oval(ctx, x + 1, y, 1.4, 1.4, '#6d3f58')
  oval(ctx, x - 5 + Math.sin(time * 15), y + 4, 2.5, 1.7, '#4b344b')
}

function goalArt(ctx, x, y, time) {
  rounded(ctx, x - 2, y - 69, 4, 69, 2, '#aa673f')
  rounded(ctx, x - 1, y - 66, 1, 64, .5, '#ffe9a2')
  fill(ctx, gradient(ctx, y - 67, y - 35, ['#fff9ae','#ffd673','#ec9252']), () => {
    ctx.moveTo(x + 1, y - 67)
    ctx.quadraticCurveTo(x + 23, y - 73, x + 43 + Math.sin(time * 4) * 3, y - 60)
    ctx.lineTo(x + 31, y - 51)
    ctx.lineTo(x + 43, y - 39)
    ctx.quadraticCurveTo(x + 18, y - 48, x + 1, y - 43)
  })
  sparkle(ctx, x + 19, y - 55, 7, '#fffbe6')
  oval(ctx, x, y - 71, 4, 4, '#fff2a6')
}

function seedArt(ctx, x, y, time) {
  const spin = .56 + .44 * Math.abs(Math.cos(time * 3))
  ctx.save()
  ctx.translate(x, y + Math.sin(time * 4 + x) * 2)
  ctx.scale(spin, 1)
  oval(ctx, 0, 0, 14, 14, '#fff7a84c')
  oval(ctx, 0, 0, 8, 10, '#ae672d', .38)
  oval(ctx, 0, -1, 7, 9, gradient(ctx, -10, 8, ['#fffacb','#ffd358','#e69931']), .38)
  oval(ctx, -2, -4, 1.5, 3, '#fffbe5', .38)
  ctx.restore()
}

function chick(ctx, x, y, facing, squash, t, scale = 1, stun = 0) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(facing * scale * (1 + squash * .16), scale * (1 - squash * .16))
  ctx.rotate(Math.sin(t * 6) * .045)
  oval(ctx, -7, 14, 6, 3, '#c86c32', -.17)
  oval(ctx, 7, 14, 6, 3, '#e58b39', .15)
  fill(ctx, '#ecad3c', () => {
    ctx.moveTo(-13, 4)
    ctx.quadraticCurveTo(-24, -2, -23, -8)
    ctx.quadraticCurveTo(-18, -9, -12, -4)
    ctx.quadraticCurveTo(-24, -17, -17, -16)
    ctx.quadraticCurveTo(-11, -15, -7, -7)
  })
  oval(ctx, -1, 0, 18.5, 15.6, '#ab622c')
  oval(ctx, -1, -1, 18, 15, gradient(ctx, -16, 16, ['#fff6a7','#ffd85d','#ed9b38']))
  oval(ctx, 1, 5, 12, 8, '#ffed9c')
  oval(ctx, 4, -7, 14, 12.7, gradient(ctx, -19, 6, ['#fffbbd','#ffe16b','#ffc34c']))
  oval(ctx, -2, -17, 3, 7, '#ffdf65', -.45)
  oval(ctx, 3, -17, 2.5, 6, '#fff299', .38)
  oval(ctx, -6, 3, 8, 5.2, '#dd9634', -.38)
  oval(ctx, -6, 2, 7.4, 4.7, gradient(ctx, -4, 7, ['#fff2a0','#eeb046']), -.38)
  oval(ctx, 4, -13, 6, 2.4, '#fffedf9c', -.23)
  oval(ctx, 9, -6, 2.9, stun ? 1 : 3.9, '#49333d')
  oval(ctx, 9.8, -7.5, 1.05, 1.1, '#fffce6')
  oval(ctx, 5, -1, 3.8, 1.9, '#f68c72a0', -.15)
  fill(ctx, gradient(ctx, -5, 3, ['#ffe098','#f39a47','#c5663b']), () => {
    ctx.moveTo(14, -4)
    ctx.quadraticCurveTo(23, -4, 22, 0)
    ctx.quadraticCurveTo(18, 3, 14, 1)
  })
  if (stun) sparkle(ctx, -9, -27, 5, '#fff6a2')
  ctx.restore()
}

const titleLedges = [
  { x: 62, y: 342, width: 87, kind: 'drift', i: 2 },
  { x: 319, y: 368, width: 93, kind: 'grass', i: 3 },
  { x: 193, y: 390, width: 174, kind: 'base', i: 0 },
]

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d')
  let time = 0, shake = 0
  const effects = []
  function resize() {
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    const { width, height } = canvas.getBoundingClientRect()
    canvas.width = Math.max(1, Math.round(width * ratio))
    canvas.height = Math.max(1, Math.round(height * ratio))
  }

  function receive(events) {
    for (const e of events) {
      const color = e.type === 'bump' || e.type === 'fall' ? '#ffa3a5' : '#ffefa3'
      const count = { hop: 5, seed: 13, spring: 19, win: 25, bump: 12, fall: 7 }[e.type]
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2
        const speed = 28 + Math.random() * 118
        effects.push({ x: e.x, y: e.y - 5, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 25,
          life: .25 + Math.random() * .45, size: 1 + Math.random() * 4, color })
      }
      if (e.label) effects.push({ x: e.x, y: e.y - 17, vx: 0, vy: -44, life: .9, label: e.label, color })
      shake = Math.max(shake, { spring: 5, bump: 8, fall: 6, win: 4 }[e.type] || 0)
    }
  }

  function render(game, dt) {
    time += dt
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0)
    background(ctx, time)
    ctx.save()
    const title = game.phase === 'title'
    const t = title ? time : game.time
    const camera = title ? 0 : game.camera
    if (shake) ctx.translate(Math.sin(time * 91) * shake, Math.cos(time * 77) * shake * .6)
    ctx.translate(0, camera)
    for (const ledge of title ? titleLedges : game.ledges) {
      if (ledge.y + camera < -45 || ledge.y + camera > H + 35) continue
      ledgeArt(ctx, ledge, t)
      if (ledge.seed) seedArt(ctx, seedX(ledge), ledge.y - 31, t)
    }
    if (title) {
      seedArt(ctx, 105, 287, time)
      seedArt(ctx, 295, 301, time + .4)
      sparkle(ctx, 119, 332, 9, '#fffbe7')
      sparkle(ctx, 264, 318, 12, '#fffbd4')
      sparkle(ctx, 244, 370, 8, '#fffbd4')
      oval(ctx, 193, 385, 40, 6, '#456a4245')
      chick(ctx, 193, 337 + Math.sin(time * 3) * 7, 1, 0, time, 2.55)
    } else if (game.player && game.phase !== 'gameover') {
      const p = game.player
      chick(ctx, p.x, p.y, p.facing, p.squash, t, 1, p.stun)
    }
    const fxDt = game.phase === 'paused' ? 0 : dt
    for (let i = effects.length - 1; i >= 0; i--) {
      const fx = effects[i]
      fx.life -= fxDt
      if (fx.life <= 0) { effects.splice(i, 1); continue }
      fx.x += fx.vx * fxDt
      fx.y += fx.vy * fxDt
      ctx.globalAlpha = Math.min(1, fx.life * 3)
      if (fx.label) {
        ctx.font = '900 17px system-ui'
        ctx.textAlign = 'center'
        ctx.lineWidth = 4
        ctx.strokeStyle = '#59394c'
        ctx.strokeText(fx.label, fx.x, fx.y)
        ctx.fillStyle = fx.color
        ctx.fillText(fx.label, fx.x, fx.y)
      } else {
        fx.vy += 140 * fxDt
        sparkle(ctx, fx.x, fx.y, fx.size, fx.color)
      }
    }
    ctx.restore()
    shake *= Math.exp(-16 * fxDt)
    if (shake < .05) shake = 0
  }

  return { resize, receive, render, reset() { effects.length = 0; shake = 0 } }
}
