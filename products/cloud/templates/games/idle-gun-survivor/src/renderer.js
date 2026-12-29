import { FIELD } from './config.js'

const { width: W, height: H } = FIELD
const TAU = Math.PI * 2
const polygon = (c, points, fill, stroke) => {
  c.beginPath()
  c.moveTo(...points[0])
  for (const point of points.slice(1)) c.lineTo(...point)
  c.closePath()
  c.fillStyle = fill
  c.fill()
  if (stroke) { c.strokeStyle = stroke; c.stroke() }
}
const ellipse = (c, x, y, rx, ry, fill) => {
  c.beginPath()
  c.ellipse(x, y, rx, ry, 0, 0, TAU)
  c.fillStyle = fill
  c.fill()
}
const round = (c, x, y, w, h, radius, color) => {
  c.beginPath()
  c.roundRect(x, y, w, h, radius)
  c.fillStyle = color
  c.fill()
}
const linear = (c, x0, y0, x1, y1, stops) => {
  const fill = c.createLinearGradient(x0, y0, x1, y1)
  for (const [offset, color] of stops) fill.addColorStop(offset, color)
  return fill
}
const aura = (c, x, y, radius, color, outer = '#0000') => {
  const fill = c.createRadialGradient(x, y, 0, x, y, radius)
  fill.addColorStop(0, color)
  fill.addColorStop(1, outer)
  c.fillStyle = fill
  c.fillRect(x - radius, y - radius, radius * 2, radius * 2)
}

export class ArenaRenderer {
  constructor(canvas) {
    this.canvas = canvas
    this.c = canvas.getContext('2d')
    this.scene = document.createElement('canvas')
    this.scene.width = W
    this.scene.height = H
    this.back = new Image()
    this.back.src = './assets/bg.jpg'
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.resize()
    this.clear()
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect()
    const ratio = Math.min(devicePixelRatio || 1, 2)
    this.canvas.width = Math.max(1, Math.round(width * ratio))
    this.canvas.height = Math.max(1, Math.round(height * ratio))
  }

  clear() {
    this.particles = []
    this.labels = []
    this.rings = []
    this.shake = 0
    this.flash = 0
    this.banner = null
  }

  burst(x, y, color, count, energy) {
    for (let i = 0; i < (this.reduced ? Math.ceil(count / 3) : count) && this.particles.length < 300; i++) {
      const direction = Math.random() * TAU
      const speed = Math.random() * energy + 12
      const max = .22 + Math.random() * .4
      this.particles.push({ x, y, color, vx: Math.cos(direction) * speed, vy: Math.sin(direction) * speed,
        life: max, max, size: 1 + Math.random() * 2.8 })
    }
  }

  event(event, palette) {
    const { type, x, y } = event
    if (type === 'fire') this.burst(x, y, palette.glow, 4, 66)
    if (type === 'spark') this.burst(x, y, '#ffead5', 5, 85)
    if (type === 'destroy') {
      const boss = event.kind === 'core'
      this.burst(x, y, palette.threat, boss ? 48 : 19, boss ? 245 : 148)
      this.rings.push({ x, y, age: 0, color: palette.threat, radius: boss ? 92 : 42 })
      this.labels.push({ x, y: y - 16, text: '+' + event.points, color: '#fff0dd', life: .82 })
      if (event.combo > 1) this.labels.push({ x, y: y + 4, text: event.combo + ' CHAIN', color: palette.glow, life: .72, small: true })
      if (event.drop) this.labels.push({ x, y: y + 22, text: '+1 CORE', color: '#81f9de', life: 1.02, small: true })
      this.shake = Math.max(this.shake, boss ? 10 : 2.7)
    }
    if (type === 'hurt' || type === 'merge') {
      const hit = type === 'hurt'
      const color = hit ? '#ff826f' : '#78f9d7'
      this.burst(x, y, color, 27, 164)
      this.rings.push({ x, y, age: 0, color, radius: 72 })
      this.labels.push({ x, y: y - 23, text: hit ? '−' + event.amount : event.text.toUpperCase(), color, life: 1.15 })
      this.shake = hit ? 8 : 4
      this.flash = hit ? 1 : 0
    }
    if (type === 'wave') this.banner = { title: 'WAVE ' + String(event.wave).padStart(2, '0'), age: 0 }
    if (type === 'core') this.banner = { title: 'SIEGE CORE INBOUND', age: 0, danger: true }
  }

  backdrop({ palette, region }, title) {
    const ready = this.back.complete && this.back.naturalWidth > 0
    if (this.scenePalette === palette && this.sceneRegion === region && this.sceneTitle === title && this.sceneReady === ready) return
    this.scenePalette = palette
    this.sceneRegion = region
    this.sceneTitle = title
    this.sceneReady = ready
    const c = this.scene.getContext('2d')
    c.fillStyle = linear(c, 0, 0, 0, H, [[0, '#0c1522'], [.45, palette.sky], [1, '#0b1019']])
    c.fillRect(0, 0, W, H)
    if (ready) {
      const iw = this.back.naturalWidth, ih = this.back.naturalHeight
      const scale = Math.max(W / iw, H / ih)
      c.drawImage(this.back, (W - iw * scale) / 2, 0, iw * scale, ih * scale)
    }
    c.fillStyle = linear(c, 0, 0, 0, H, [[0, '#09111ee8'], [.3, '#0b15238c'], [.53, palette.sky + '22'], [.78, '#101824ec'], [1, '#080d17']])
    c.fillRect(0, 0, W, H)
    aura(c, 207, 363, 220, palette.glow + '3b')
    c.fillStyle = linear(c, 0, 0, W, 0, [[0, '#070e18ad'], [.25, '#0000'], [.76, '#0000'], [1, '#070e18ad']])
    c.fillRect(0, 0, W, H)
    this.landmarks(c, palette, region, title ? 355 : 295)
  }

  landmarks(c, palette, region, y) {
    const horizon = linear(c, 0, y - 106, 0, y + 62, [[0, palette.sky + 'b8'], [1, '#0a142377']])
    const edge = palette.glow + '36'
    if (region === 'Polar Grid' || region === 'The Badlands') {
      const ice = region === 'Polar Grid'
      for (const [x, w, h] of [[-22, 119, 58], [58, 79, 37], [272, 102, 68], [338, 71, 99]]) {
        const crest = x + w * (ice ? .63 : .42)
        polygon(c, [[x, y + 43], [crest - 13, y - h * .46], [crest, y - h],
          [crest + (ice ? 6 : 22), y - h + 5], [x + w, y + 32]], horizon, edge)
        polygon(c, [[crest, y - h], [crest - 6, y - h * .25], [x + w * .34, y + 18],
          [crest + 13, y - h * .34]], palette.glow + '1c')
      }
      return
    }
    for (const [x, w, h] of [[19, 10, 54], [42, 21, 80], [73, 12, 38], [314, 15, 46], [341, 21, 91], [374, 13, 56]]) {
      const top = y - h
      if (region === 'Flood District') {
        polygon(c, [[x, y + 39], [x + 3, top], [x + w, top], [x + w, top + 3], [x + 6, top + 3], [x + 4, y + 39]], horizon, edge)
        c.fillStyle = edge
        c.fillRect(x - 9, y + 48, w + 23, 1)
        c.fillRect(x + 3, y + 55, w + 7, 1)
      } else {
        polygon(c, [[x, y + 43], [x, top + 8], [x + w / 2, top], [x + w, top + 5], [x + w, y + 43]], horizon, edge)
        const city = region === 'Lower City'
        if (city) aura(c, x + w / 2, top + 14, 20, palette.glow + '45')
        c.fillStyle = city ? palette.glow + '92' : edge
        c.fillRect(x + 3, top + 13, city ? w - 6 : 1, city ? 3 : 18)
      }
    }
  }

  runway(c, palette, distance, title) {
    const horizon = title ? 354 : 294
    const top = title ? 30 : 192
    const floor = linear(c, 0, horizon, 0, H, [[0, palette.road + '30'], [.27, palette.road + 'e8'], [1, '#101a28']])
    polygon(c, [[195 - top / 2, horizon], [195 + top / 2, horizon], [W + 58, H], [-58, H]], floor)
    const rim = linear(c, 0, horizon, 0, H, [[0, palette.glow + '68'], [.65, palette.glow + '8a'], [1, palette.glow + '29']])
    for (const side of [-1, 1]) {
      polygon(c, [[195 + side * top / 2, horizon], [195 + side * (top / 2 + 5), horizon],
        [195 + side * 269, H], [195 + side * 244, H]], '#0b1622c9')
      polygon(c, [[195 + side * (top / 2 + 2), horizon], [195 + side * (top / 2 + 3), horizon],
        [195 + side * 259, H], [195 + side * 256, H]], rim)
    }

    for (let i = 0; i < 17; i++) {
      const a = ((i * 41 + distance * .75) % 697) / 697
      const depth = a ** 2
      const half = top / 2 + (245 - top / 2) * depth
      const y = horizon + (H - horizon) * depth
      c.fillStyle = 'rgba(194,225,250,' + (.035 + depth * .085) + ')'
      c.fillRect(195 - half, y, half * 2, 1 + depth)
      for (const side of [-1, 1]) {
        const x = 195 + side * half
        round(c, x - 3 - depth * 5, y - 2, 6 + depth * 10, 2 + depth * 3, 1, palette.glow)
        if (i % 3 === 0 && depth > .16 && depth < .9) aura(c, x, y, 8 + depth * 13, palette.glow + '62')
        c.fillStyle = '#dbedff30'
        c.fillRect(195 + side * half * .36, y, 1 + depth * 2, 2 + depth * 13)
      }
    }
  }

  runner(c, x, y, time, palette, scale, recoil, moving, rank = 1, hit = 0) {
    const stride = Math.sin(time * 17) * (moving ? 9 : 4)
    c.save()
    c.translate(x, y)
    c.scale(scale, scale)
    ellipse(c, 0, 19, 31, 10, '#080d19ad')
    aura(c, 0, 16, 43, palette.glow + '30')
    ellipse(c, 0, 18, 24, 6, palette.glow + '26')
    c.strokeStyle = palette.glow + 'c8'
    c.lineWidth = 1.25
    c.beginPath()
    c.ellipse(0, 19, 25, 7, 0, .1, 2.72)
    c.stroke()
    const suit = linear(c, -18, -20, 17, 16, [[0, '#d2dce6'], [.26, '#70869d'], [.54, '#344b63'], [1, '#101b2c']])
    for (const side of [-1, 1]) {
      const heel = 22 + side * stride
      polygon(c, [[side * 3, 4], [side * 10, 2], [side * 13, heel - 2], [side * 6, heel + 2]], suit, '#0d1927')
      round(c, side * 9 - 4, heel - 4, 9, 9, 2, '#101b29')
      c.fillStyle = '#8e9caf'
      c.fillRect(side * 9 - 3, heel - 3, 5, 2)
    }
    polygon(c, [[-15, -11], [-10, -17], [10, -17], [16, -11], [11, 6], [5, 12], [-7, 10], [-12, 5]], suit, '#a4b6c680')
    round(c, -9, -9, 18, 16, 3, '#29384b')
    polygon(c, [[-8, -7], [8, -7], [6, 2], [0, 5], [-6, 2]], '#192432', '#8499ad69')
    round(c, -4, -5, 8, 2, 1, palette.glow)
    ellipse(c, 0, -17, 10, 10, suit)
    c.strokeStyle = '#d6e5f2b0'
    c.beginPath()
    c.arc(0, -17, 9, 3.34, 5.9)
    c.stroke()
    round(c, -8, -19, 16, 4, 2, '#142035')
    round(c, -6, -19, 12, 2, 1, palette.glow)
    round(c, -19, -10, 8, 13, 3, suit)
    round(c, 11, -11, 8, 15, 3, suit)
    const barrel = -30 - Math.min(9, rank * 2) + recoil * 41
    round(c, 7, barrel, 9, 29, 2, '#182330')
    round(c, 9, barrel + 2, 3, 20, 1, '#b2c6d7')
    round(c, 13, barrel + 2, 2, 17, 1, palette.glow)
    if (rank > 1) round(c, -15, barrel + 4, 5, 22, 1, '#a1c4d4')
    if (recoil > .04) {
      aura(c, 12, barrel - 4, 23, '#ffbb60c9')
      polygon(c, [[12, barrel - 21], [15, barrel - 4], [23, barrel - 2], [14, barrel + 1],
        [12, barrel + 8], [10, barrel + 1], [4, barrel - 3], [10, barrel - 5]], '#fff2ba')
    }
    if (hit > .1 && Math.floor(hit * 17) % 2 === 0) aura(c, 0, -2, 29, '#ff6040b0')
    c.restore()
  }

  drone(c, e, palette, time, scale = 1) {
    const core = e.kind === 'core'
    const armor = e.kind === 'armor'
    const radius = e.radius
    const bob = Math.sin(time * 6 + e.x * .04) * 2.7
    c.save()
    c.translate(e.x, e.y + bob)
    c.scale(scale, scale)
    ellipse(c, 0, radius * .72, radius * 1.2, 6, '#070e17b8')
    aura(c, 0, 1, radius * 1.7, palette.threat + '54')
    const shell = linear(c, -radius, -radius, radius * .5, radius, [
      [0, '#c4d2df'], [.31, '#6a7d92'], [.53, '#323d50'], [1, '#111c29']
    ])
    for (const side of [-1, 1]) {
      polygon(c, [[side * radius * .5, -radius * .4], [side * radius * 1.23, -radius * .56],
        [side * radius * 1.25, radius * .17], [side * radius * .67, radius * .5]], shell, '#101927')
      ellipse(c, side * radius, radius * .09, radius * .15, radius * .17, palette.threat)
      if (e.kind === 'skater') ellipse(c, side * radius * 1.16, radius * .53, 2, 5, '#e8acfd')
    }
    polygon(c, [[-radius * .48, -radius * .74], [radius * .48, -radius * .74], [radius * .78, -radius * .27],
      [radius * .68, radius * .37], [radius * .34, radius * .66], [-radius * .34, radius * .66],
      [-radius * .68, radius * .37], [-radius * .78, -radius * .27]],
    e.hit ? '#ffc8b1' : shell, armor ? '#dce5efaa' : '#8fa2b780')
    round(c, -radius * .47, -radius * .19, radius * .94, radius * .39, 3, '#121b2c')
    round(c, -radius * .35, -radius * .09, radius * .70, radius * .18, 2, palette.threat)
    if (core) {
      aura(c, 0, 0, 28, palette.threat + 'aa')
      ellipse(c, 0, 0, 7, 7, '#fff5e8')
      round(c, -radius, -radius - 11, radius * 2, 4, 2, '#121b2c')
      round(c, -radius, -radius - 11, radius * 2 * Math.max(0, e.hp / e.maxHp), 4, 2, palette.threat)
    } else if (e.hp < e.maxHp) {
      round(c, -radius * .65, -radius - 3, radius * 1.3, 3, 1, '#121b2c')
      round(c, -radius * .65, -radius - 3, radius * 1.3 * e.hp / e.maxHp, 3, 1, palette.threat)
    }
    c.restore()
  }

  titleScene(c, time, palette) {
    const t = this.reduced ? 0 : time
    const art = [['scout', 104, 409, 13, .88], ['armor', 274, 431, 21, 1.06], ['skater', 319, 379, 16, .74]]
    c.fillStyle = '#efbc7928'
    for (let i = 0; i < 34; i++) {
      const x = (i * 67.3 + t * (10 + i % 8)) % W
      const y = 326 + (i * 97.7 - t * 15 % 240 + 240) % 240
      c.fillRect(x, y, i % 5 ? 1 : 2, i % 3 ? 2 : 4)
    }
    for (const [kind, x, y, radius, scale] of art) this.drone(c, { kind, x, y, radius }, palette, t, scale)
    const x = 185 + Math.sin(t * 1.05) * 38
    this.runner(c, x, 499, t, palette, 1.57, t % .62 < .11 ? .085 : 0, true, 2)
    for (let i = 0; i < 3; i++) {
      const y = 459 - ((t * 370 + i * 55) % 112)
      round(c, x + 17 + i * 3, y, 2, 12, 1, palette.glow + 'a8')
    }
  }

  effects(c, dt) {
    this.shake = Math.max(0, this.shake - 38 * dt)
    this.flash = Math.max(0, this.flash - 3 * dt)
    for (const p of this.particles) {
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.life -= dt
      c.globalAlpha = Math.max(0, p.life / p.max)
      c.fillStyle = p.color
      c.fillRect(p.x, p.y, p.size, p.size * 1.4)
    }
    for (const ring of this.rings) {
      ring.age += dt
      c.globalAlpha = Math.max(0, 1 - ring.age * 2.8)
      c.strokeStyle = ring.color
      c.lineWidth = 2
      c.beginPath()
      c.ellipse(ring.x, ring.y, 1 + ring.age * ring.radius * 2.7, 1 + ring.age * ring.radius * 1.4, 0, 0, TAU)
      c.stroke()
    }
    c.textAlign = 'center'
    for (const label of this.labels) {
      label.life -= dt
      label.y -= dt * 35
      c.globalAlpha = Math.min(1, Math.max(0, label.life * 3))
      c.font = '800 ' + (label.small ? 9 : 14) + 'px system-ui'
      c.lineWidth = 3
      c.strokeStyle = '#0b111b'
      c.fillStyle = label.color
      c.strokeText(label.text, label.x, label.y)
      c.fillText(label.text, label.x, label.y)
    }
    c.globalAlpha = 1
    this.particles = this.particles.filter(p => p.life > 0)
    this.rings = this.rings.filter(ring => ring.age < .36)
    this.labels = this.labels.filter(label => label.life > 0)
  }

  draw(game, clock, dt) {
    const c = this.c
    const title = game.phase === 'title'
    const palette = game.stage.palette
    this.backdrop(game.stage, title)
    c.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0)
    c.drawImage(this.scene, 0, 0)
    c.save()
    if (this.shake > 0 && !this.reduced) c.translate(Math.sin(clock * 108) * this.shake, Math.cos(clock * 87) * this.shake * .5)
    this.runway(c, palette, title ? (this.reduced ? 0 : clock * 120) : game.distance, title)
    if (title) {
      this.titleScene(c, clock, palette)
    } else {
      for (const enemy of game.enemies) {
        if (enemy.aim) {
          c.strokeStyle = palette.threat + 'af'
          c.setLineDash([5, 6])
          c.beginPath()
          c.moveTo(enemy.x, enemy.y)
          c.lineTo(enemy.aim, FIELD.playerY)
          c.stroke()
          c.setLineDash([])
        }
        this.drone(c, enemy, palette, game.time)
      }
      for (const shot of game.shots) {
        const color = shot.hostile ? palette.threat : palette.glow
        if (shot.hostile) {
          aura(c, shot.x, shot.y, 18, color + 'c2')
          ellipse(c, shot.x, shot.y, 5, 6, '#fff2e2')
        } else {
          round(c, shot.x - 3, shot.y, 6, 22, 2, color + '5c')
          round(c, shot.x - 1, shot.y, 2, 14, 1, '#fff2ce')
        }
      }
      const p = game.player
      this.runner(c, p.x, p.y, game.time, palette, 1, p.recoil, true, p.rank, p.hit)
      this.effects(c, dt)
      if (this.banner && game.phase === 'playing') {
        this.banner.age += dt
        const fade = Math.min(1, (1.6 - this.banner.age) * 2.6)
        if (fade <= 0) this.banner = null
        else {
          c.globalAlpha = fade
          c.fillStyle = linear(c, 45, 0, 345, 0, [[0, '#0d152400'], [.45, '#101928ee'], [.55, '#101928ee'], [1, '#0d152400']])
          c.fillRect(45, 261, 300, 44)
          c.textAlign = 'center'
          c.font = '850 17px system-ui'
          c.fillStyle = this.banner.danger ? palette.threat : palette.glow
          c.fillText(this.banner.title, 195, 289)
          c.globalAlpha = 1
        }
      }
    }
    c.restore()
    if (this.flash > 0 && !this.reduced) {
      c.strokeStyle = 'rgba(255,93,67,' + this.flash * .5 + ')'
      c.lineWidth = 8
      c.strokeRect(0, 0, W, H)
    }
  }
}
