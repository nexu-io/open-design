import { COLORS as C, VIEW } from './config.js'
import { gateHeight, surfaceAt } from './game.js'

const { width: W, height: H } = VIEW
const TAU = Math.PI * 2
const GOLD = '#ffce78'
const fract = value => value - Math.floor(value)
const grain = seed => fract(Math.sin(seed * 45.17) * 43758.5453)

function polygon(ctx, points, fill, stroke, width = 1) {
  ctx.beginPath()
  ctx.moveTo(...points[0])
  for (const point of points.slice(1)) ctx.lineTo(...point)
  ctx.closePath()
  if (fill) { ctx.fillStyle = fill; ctx.fill() }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke() }
}

function line(ctx, points, color, width = 1) {
  ctx.beginPath()
  ctx.moveTo(...points[0])
  for (const point of points.slice(1)) ctx.lineTo(...point)
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}

function ellipse(ctx, x, y, rx, ry, color) {
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU)
  ctx.fillStyle = color
  ctx.fill()
}

function gradient(ctx, x, y, x2, y2, stops) {
  const fill = ctx.createLinearGradient(x, y, x2, y2)
  for (const [at, color] of stops) fill.addColorStop(at, color)
  return fill
}

function wheel(ctx, x, angle) {
  ctx.save()
  ctx.translate(x, 10)
  ctx.rotate(angle)
  ellipse(ctx, 0, 0, 17.2, 17.2, '#100f19')
  const rubber = gradient(ctx, -12, -13, 8, 16, [[0, '#55556a'], [.45, '#2e3144'], [1, '#141322']])
  ellipse(ctx, 0, 0, 15.4, 15.4, rubber)
  for (let i = 0; i < 12; i++) {
    ctx.rotate(TAU / 12)
    line(ctx, [[-2.5,-14.3],[2.5,-15.1]], '#777281', 1.3)
  }
  ellipse(ctx, 0, 0, 11.2, 11.2, '#181c2b')
  ellipse(ctx, 0, 0, 8.9, 8.9, '#9b7270')
  ellipse(ctx, 0, 0, 7.2, 7.2, '#484052')
  for (let i = 0; i < 5; i++) {
    ctx.rotate(TAU / 5)
    line(ctx, [[0,-2],[0,-6.2]], '#f0a47a', 1.4)
  }
  ellipse(ctx, 0, 0, 2.6, 2.6, '#ffe2a7')
  ctx.restore()
}

function truck(ctx, car, time, preview) {
  ctx.save()
  ctx.translate(car.x, car.y)
  ctx.rotate(car.angle)
  const bob = preview ? Math.sin(time * 5) * .58 : 0
  line(ctx, [[-29,8],[31,8]], '#353047', 7)
  line(ctx, [[-31,5],[-19,-9],[18,-9],[29,6]], '#938279', 3)
  wheel(ctx, -25, car.wheel)
  wheel(ctx, 25, car.wheel)
  ctx.translate(0, bob)
  const shell = [[-47,0],[-47,-13],[-42,-20],[-15,-20],[-7,-38],[16,-40],[25,-35],[35,-21],[44,-19],[49,-12],[50,1],[44,7],[41,7],[36,-2],[29,-6],[20,-6],[14,-1],[10,8],[-9,8],[-13,-1],[-20,-7],[-29,-7],[-36,-1],[-40,7],[-46,5]]
  const paint = gradient(ctx, 0, -40, 0, 10, [[0,C.paintLight],[.38,C.paint],[.68,'#f47c3c'],[1,C.paintDark]])
  polygon(ctx, shell, paint, '#502838', 1.4)
  polygon(ctx, [[-13,-20],[-5,-35],[16,-37],[23,-32],[30,-21]], C.glass, '#6e3c42', 1.4)
  polygon(ctx, [[0,-33],[14,-34],[18,-31],[9,-22],[-7,-22]], '#597c91')
  polygon(ctx, [[17,-34],[22,-31],[28,-22],[17,-22]], '#8cafac')
  line(ctx, [[10,-36],[10,-21],[8,5]], '#70404b', 1.3)
  line(ctx, [[-44,-15],[-18,-15],[-12,-17]], '#fff2a3', 1.6)
  line(ctx, [[-7,-38],[16,-40],[24,-36]], '#fff5cf', 1.6)
  line(ctx, [[11,-17],[37,-17],[46,-14]], '#ffdf89', 1.4)
  polygon(ctx, [[-40,-11],[-19,-11],[-6,3],[-12,3],[-25,-7],[-40,-7]], '#c6523e')
  polygon(ctx, [[-44,-13],[-40,-13],[-37,-9],[-45,-9]], '#ff6571')
  polygon(ctx, [[42,-15],[48,-12],[48,-8],[43,-9]], '#fffbd0')
  line(ctx, [[42,3],[51,3]], '#b7a6a0', 3)
  line(ctx, [[-50,1],[-42,1]], '#b7a6a0', 3)
  line(ctx, [[13,-12],[19,-12]], '#642f3a', 1.5)
  ctx.fillStyle = '#4d293b'
  ctx.font = 'italic 900 8px system-ui'
  ctx.fillText('07', -9, -5)
  ctx.restore()
}

function mountains(ctx, offset, baseline, height, pitch, color, seed) {
  const start = Math.floor(offset / pitch) - 1
  const points = [[-pitch, H]]
  for (let i = start; i < start + W / pitch + 4; i++) {
    const x = i * pitch - offset
    const ridge = baseline - grain(i + seed) * height
    points.push([x, ridge + height * .14], [x + pitch * .28, ridge], [x + pitch * .64, ridge + height * .3])
  }
  points.push([W + pitch * 2, H])
  polygon(ctx, points, color)
}

function roadside(ctx, x, y, side, kind) {
  if (kind === 0) {
    line(ctx, [[x,y],[x,y-28]], '#624957', 3)
    polygon(ctx, [[x-12,y-41],[x+13,y-41],[x+16,y-26],[x-13,y-26]], '#342337', GOLD, 1)
    for (const mark of [-6, 2]) {
      line(ctx, [[x+mark,y-38],[x+mark+4,y-34],[x+mark,y-30]], GOLD, 1.5)
    }
    return
  }
  const turn = side * (8 + kind)
  line(ctx, [[x,y+2],[x+1,y-21],[x+3,y-36]], '#674051', 5)
  line(ctx, [[x+1,y-13],[x+turn,y-18],[x+turn,y-27]], '#674051', 4)
  line(ctx, [[x+4,y-35],[x+2,y-23]], '#b07568', 1.25)
}

function track(ctx, stage, start, end) {
  const rock = gradient(ctx, 0, 375, 0, 680, [[0,C.rockLight],[.48,C.rockDark],[1,'#231b31']])
  const road = gradient(ctx, 0, 340, 0, 540, [[0,'#454660'],[1,C.road]])
  for (const strip of stage.course) {
    const first = strip[0]
    const last = strip.at(-1)
    if (first[0] > end || last[0] < start) continue
    const edge = strip.map(([x,y]) => [x, y + 13])
    const lower = [[last[0] - 12, last[1] + 75], [last[0] - 7, 840], [first[0] + 12, 840], [first[0] + 7, first[1] + 72]]
    ctx.save()
    polygon(ctx, [...edge, ...lower], rock)
    ctx.clip()
    for (let i = Math.floor(Math.max(start, first[0]) / 36); i * 36 < Math.min(end, last[0]); i++) {
      const x = i * 36
      const y = surfaceAt(stage, x)?.y ?? first[1]
      const depth = 55 + 138 * grain(i)
      const lean = 11 + grain(i + 11) * 21
      const width = 13 + grain(i - 7) * 15
      polygon(ctx, [[x,y+15],[x+width,y+23],[x+width-lean,y+depth],[x-lean,y+depth*.72]], i % 2 ? '#d08a6724' : '#1f172a42')
      const strata = y + 36 + grain(i + 1) * 38
      line(ctx, [[x-16,strata+3],[x+10,strata],[x+27,strata+5]], '#e1a17c32', 1.7)
      line(ctx, [[x+2,strata+24],[x+18,strata+21]], '#24182b50', 1.5)
    }
    ctx.restore()
    polygon(ctx, [...strip, ...edge.reverse()], road)
    line(ctx, strip, '#fbc180', 2.8)
    line(ctx, strip.map(([x,y]) => [x,y+12]), C.rockEdge, 2)
    const visibleStart = Math.max(start, first[0])
    for (let x = Math.ceil(visibleStart / 23) * 23; x < Math.min(end, last[0] - 10); x += 23) {
      const p0 = surfaceAt(stage, x)
      const p1 = surfaceAt(stage, x + 9)
      if (p0 && p1) line(ctx, [[x,p0.y+6],[x+9,p1.y+6]], '#ffd18e9c', 1.4)
    }
    if (last[0] < stage.finish && last[0] > start && last[0] < end) {
      roadside(ctx, last[0] - 13, last[1] + 5, 1, 0)
    }
    for (let x = Math.ceil(visibleStart / 128) * 128; x < Math.min(end, last[0] - 50); x += 128) {
      if (x > stage.finish - 130 || x === 128) continue
      const ground = surfaceAt(stage, x)
      if (ground) roadside(ctx, x, ground.y - 2, Math.sin(x) > 0 ? 1 : -1, 1 + Math.floor(grain(x) * 3))
    }
  }
}

function finishGate(ctx, stage) {
  const x = stage.finish
  const y = surfaceAt(stage, x).y
  ctx.save()
  ctx.translate(x, y)
  for (const side of [-1, 1]) {
    const post = 29 * side
    line(ctx, [[post,0],[post,-88]], '#261c32', 7)
    line(ctx, [[post-2,0],[post-2,-88]], '#ffbd73', 2)
  }
  ctx.fillStyle = '#332437'
  ctx.fillRect(-35, -97, 70, 24)
  for (let i = 0; i < 14; i++) {
    ctx.fillStyle = i % 2 ? '#ffcf86' : '#74546b'
    ctx.fillRect(-35 + i * 5, -97, 5, 4)
    ctx.fillRect(-35 + i * 5, -77, 5, 4)
  }
  ctx.textAlign = 'center'
  ctx.font = '900 11px system-ui'
  ctx.fillStyle = '#fff4d7'
  ctx.fillText('FINISH', 0, -81)
  for (let i = -2; i < 2; i++) {
    ctx.fillStyle = i % 2 ? '#523747' : '#fff2b1'
    ctx.fillRect(i * 5, -2, 5, 3)
  }
  ctx.restore()
}

function pickup(ctx, x, y, time) {
  ctx.save()
  ctx.translate(x, y + Math.sin(time * 4 + x) * 3)
  const half = 5 + Math.abs(Math.cos(time * 3 + x)) * 5
  ctx.shadowBlur = 14
  ctx.shadowColor = GOLD
  polygon(ctx, [[0,-12],[half,0],[0,12],[-half,0]], '#ffb74e', '#ffe5a1', 1.4)
  ctx.shadowBlur = 0
  polygon(ctx, [[0,-9],[half-2,0],[0,2],[-half+2,0]], '#fff2b8')
  ctx.restore()
}

const SHOWCASE = {
  course: [[[-500,490],[450,490],[630,462],[790,436],[955,459],[1100,520],[1600,520]]],
  finish: 1420,
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.image = new Image()
    this.image.src = './assets/bg.jpg'
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.reset()
  }

  reset() {
    this.camera = -120
    this.cameraY = 122
    this.particles = []
    this.labels = []
    this.shake = 0
    this.dust = 0
  }

  burst(x, y, count, color, speed, square = false) {
    if (this.reducedMotion) count = Math.ceil(count / 3)
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x, y, vx: (Math.random() - .5) * speed, vy: -Math.random() * speed * .72,
        life: .28 + Math.random() * .65, size: 1.5 + Math.random() * 3.5, color, square,
      })
    }
    if (this.particles.length > 220) this.particles.splice(0, this.particles.length - 220)
  }

  handle(event) {
    const { type, x, y, label } = event
    if (type === 'gate') this.burst(x, y - 14, 18, GOLD, 170, true)
    if (type === 'landing') {
      this.burst(x, y + 23, 14, '#efa67b', 130)
      this.shake = Math.max(this.shake, Math.min(5, event.power / 55))
    }
    if (type === 'crash') {
      this.burst(x, y, 42, '#ff9a61', 340, true)
      this.shake = 13
    }
    if (type === 'finish') {
      this.burst(x, y - 45, 45, GOLD, 280, true)
      this.burst(x, y - 60, 30, C.mint, 280, true)
    }
    if (label) this.labels.push({ x, y: y - 38, life: 1.18, label, mint: type === 'landing' })
  }

  resize() {
    const pixelRatio = Math.min(devicePixelRatio || 1, 2)
    const width = Math.max(1, Math.round(this.canvas.clientWidth * pixelRatio))
    const height = Math.max(1, Math.round(this.canvas.clientHeight * pixelRatio))
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
  }

  sky(time, camera, title) {
    const ctx = this.ctx
    if (this.image.naturalWidth) {
      const zoom = Math.max(W / this.image.naturalWidth, H / this.image.naturalHeight)
      const w = this.image.naturalWidth * zoom
      const h = this.image.naturalHeight * zoom
      ctx.drawImage(this.image, (W - w) / 2, (H - h) / 2, w, h)
    } else {
      ctx.fillStyle = gradient(ctx, 0, 0, 0, H, [[0,'#1d2754'],[.45,'#694f86'],[.78,'#ec8260'],[1,'#ffbd72']])
      ctx.fillRect(0, 0, W, H)
      ellipse(ctx, 640, 620, 128, 128, '#ffc066')
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, H, [[0,'#10173191'],[.53,'#40214d0d'],[1,'#22142f35']])
    ctx.fillRect(0, 0, W, H)
    mountains(ctx, camera * .08, 565, 92, 110, '#7e5078', 7)
    mountains(ctx, camera * .16 + 75, 618, 108, 122, '#654368', 23)
    mountains(ctx, camera * .29 - 35, 667, 87, 87, '#43304f', 13)
    for (let i = 0; i < (this.reducedMotion ? 10 : 27); i++) {
      const x = ((grain(i + 400) * W + W + (time * (9 + i % 5) - camera * .11) % W) % W)
      const y = 190 + grain(i + 210) * 470 + Math.sin(time + i) * 5
      const radius = .7 + grain(i + 300) * 2
      ctx.globalAlpha = .18 + grain(i + 36) * .42
      ellipse(ctx, x, y, radius, radius, '#ffe3ac')
    }
    ctx.globalAlpha = 1
    if (!title) return
    for (let i = 0; i < 4; i++) {
      const x = 740 + i * 120 + (this.reducedMotion ? 0 : Math.sin(time * .55 + i) * 14)
      const y = 204 + grain(i + 816) * 99
      line(ctx, [[x-6,y+1],[x-1,y-2],[x+3,y+1],[x+8,y-2]], '#402747a0', 1.7)
    }
  }

  draw(game, time, dt, input) {
    const ctx = this.ctx
    this.resize()
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0)
    const title = game.phase === 'ready'
    const course = title ? SHOWCASE : game.stage
    const drift = this.reducedMotion ? 0 : Math.sin(time * 1.25) * 9
    const x = 653 + drift
    const car = title
      ? { x, y: surfaceAt(course, x).y - 26, angle: -.16, wheel: drift / 17 }
      : game.car
    const zoom = title ? 2.65 : 1.32
    const cameraTarget = car.x - 226 - Math.max(0, car.vx || 0) * .28
    if (!title) {
      this.camera += (cameraTarget - this.camera) * (1 - Math.exp(-dt * 4))
      const ground = surfaceAt(course, car.x)
      const focusY = Math.min(510, ground ? ground.y - 26 : car.y + 30)
      const targetY = focusY - 425 / zoom
      this.cameraY += (targetY - this.cameraY) * (1 - Math.exp(-dt * 4.5))
    }
    const camera = title ? car.x - 886 / zoom : this.camera
    const cameraY = title ? car.y - 425 / zoom : this.cameraY
    this.sky(time, camera, title)
    const shake = this.reducedMotion ? 0 : this.shake
    this.shake = Math.max(0, this.shake - dt * 34)
    ctx.save()
    ctx.translate(Math.sin(time * 118) * shake, Math.cos(time * 140) * shake * .62)
    ctx.scale(zoom, zoom)
    ctx.translate(-camera, -cameraY)
    track(ctx, course, camera - 25, camera + W / zoom + 25)
    if (course.finish > camera && course.finish < camera + W / zoom + 60) finishGate(ctx, course)
    if (title) {
      pickup(ctx, 775, 390, time)
      pickup(ctx, 840, 411, time + .4)
    } else {
      for (const [i, gx] of course.gates.entries()) {
        if (!game.collected.has(i) && gx > camera - 20 && gx < camera + W / zoom + 20) {
          pickup(ctx, gx, gateHeight(course, gx), time)
        }
      }
    }
    const ground = surfaceAt(course, car.x)
    if (ground) {
      const opacity = Math.max(.03, .34 - (ground.y - 26 - car.y) / 320)
      ellipse(ctx, car.x + 7, ground.y + 5, 44, 6, `rgba(15,12,26,${opacity})`)
    }
    this.dust -= dt
    if (this.dust <= 0 && (title || (game.phase === 'playing' && car.grounded && Math.abs(car.vx) > 85))) {
      this.burst(car.x - 34, car.y + 22, title ? 2 : 3, '#e0a17d', title ? 36 : 72)
      this.dust = title ? .24 : .056
    }
    this.effects(ctx, game.phase === 'paused' ? 0 : dt)
    truck(ctx, car, time, title && !this.reducedMotion)
    if (!title && input.drive && car.grounded && game.phase === 'playing') {
      ellipse(ctx, car.x - 49, car.y + 1, 3.5, 1.9, '#ffba6aad')
    }
    ctx.restore()
  }

  effects(ctx, dt) {
    for (const p of this.particles) {
      p.life -= dt
      p.vy += dt * 145
      p.x += p.vx * dt
      p.y += p.vy * dt
      ctx.globalAlpha = Math.max(0, p.life)
      if (p.square) {
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.life * 7)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size)
        ctx.restore()
      } else {
        ellipse(ctx, p.x, p.y, p.size, p.size * .65, p.color)
      }
    }
    this.particles = this.particles.filter(p => p.life > 0)
    ctx.textAlign = 'center'
    ctx.font = '900 13px system-ui'
    for (const label of this.labels) {
      label.life -= dt
      label.y -= dt * 30
      ctx.globalAlpha = Math.max(0, Math.min(1, label.life * 2.5))
      ctx.lineWidth = 3.5
      ctx.strokeStyle = '#332239'
      ctx.strokeText(label.label, label.x, label.y)
      ctx.fillStyle = label.mint ? C.mint : GOLD
      ctx.fillText(label.label, label.x, label.y)
    }
    ctx.globalAlpha = 1
    this.labels = this.labels.filter(label => label.life > 0)
  }
}
