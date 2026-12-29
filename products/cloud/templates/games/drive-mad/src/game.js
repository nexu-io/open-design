import { PHYSICS as P, STAGES } from './config.js'

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
export const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle))

export function surfaceAt(stage, x) {
  for (const strip of stage.course) {
    if (x < strip[0][0] || x > strip.at(-1)[0]) continue
    for (let i = 1; i < strip.length; i++) {
      const [x1, y1] = strip[i]
      if (x > x1) continue
      const [x0, y0] = strip[i - 1]
      const slope = (y1 - y0) / (x1 - x0)
      return { y: y0 + (x - x0) * slope, slope }
    }
  }
  return null
}

export function gateHeight(stage, x) {
  const surface = surfaceAt(stage, x)
  if (surface) return surface.y - 40
  const lip = stage.course.findLast(strip => strip.at(-1)[0] < x)
  return (lip?.at(-1)[1] ?? 420) - 24
}

function supportAt(stage, x) {
  const left = surfaceAt(stage, x - P.axle)
  const right = surfaceAt(stage, x + P.axle)
  if (left && right) {
    const angle = Math.atan2(right.y - left.y, 2 * P.axle)
    return { y: (left.y + right.y) / 2 - P.rideHeight, slope: Math.tan(angle) }
  }
  const edge = left || right
  if (!edge) return null
  const offset = left ? P.axle : -P.axle
  return { y: edge.y + offset * edge.slope - P.rideHeight, slope: edge.slope }
}

export class Game {
  constructor() {
    this.level = 0
    this.phase = 'ready'
    this.tick = 0
    this.resetRun()
  }

  get stage() { return STAGES[this.level] }

  resetRun() {
    const x = 105
    this.car = { x, y: supportAt(this.stage, x).y, vx: 0, vy: 0, angle: 0, spin: 0, wheel: 0, grounded: true }
    this.time = 0
    this.score = 0
    this.combo = 0
    this.airtime = 0
    this.bestAir = 0
    this.progress = 0
    this.collected = new Set()
    this.events = []
    this.reason = ''
  }

  select(index) {
    if (!Number.isInteger(index) || index < 0 || index >= STAGES.length) return false
    this.level = index
    this.resetRun()
    this.phase = 'ready'
    return true
  }

  action(type) {
    switch (type) {
      case 'start':
        if (this.phase !== 'ready') return false
        this.phase = 'playing'
        return true
      case 'restart':
        this.resetRun()
        this.phase = 'playing'
        return true
      case 'pause':
        if (this.phase !== 'playing') return false
        this.phase = 'paused'
        return true
      case 'resume':
        if (this.phase !== 'paused') return false
        this.phase = 'playing'
        return true
      case 'next_level':
        if (this.phase !== 'win' || this.level === STAGES.length - 1) return false
        this.select(this.level + 1)
        this.phase = 'playing'
        return true
      default:
        return false
    }
  }

  emit(type, data = {}) {
    this.events.push({ type, x: this.car.x, y: this.car.y, ...data })
  }

  fail(reason) {
    this.reason = reason
    this.phase = 'loss'
    this.emit('crash')
  }

  step(dt, { drive = 0, brake = 0, trim = 0 } = {}) {
    if (this.phase !== 'playing' || dt <= 0) return
    const c = this.car
    this.tick++
    this.time += dt
    const previous = supportAt(this.stage, c.x)
    const slope = previous?.slope ?? 0
    if (c.grounded) {
      const motor = drive * P.drive - brake * (c.vx > 8 ? P.brake : P.drive * 0.62)
      c.vx += (motor + slope * 290 - c.vx * (drive || brake ? 0.34 : 1.25)) * dt
      c.vx = clamp(c.vx, -P.reverseSpeed, P.maxSpeed)
      if (!drive && !brake && Math.abs(c.vx) < 3 && Math.abs(slope) < 0.03) c.vx = 0
      c.vy = c.vx * slope
    } else {
      this.airtime += dt
      c.vy += P.gravity * dt
      const input = trim || drive * 0.28 - brake * 0.76
      c.spin += (input * P.airTorque - c.spin * 2.6 - c.angle * 1.45) * dt
      c.angle = wrapAngle(c.angle + c.spin * dt)
    }

    const predictedY = c.y + c.vy * dt
    c.x = Math.max(45, c.x + c.vx * dt)
    if (c.x === 45 && c.vx < 0) c.vx = 0
    c.wheel += c.vx * dt / 17
    const ground = supportAt(this.stage, c.x)
    if (c.grounded) {
      if (!ground || ground.y > predictedY + 0.24 || (slope < -0.12 && ground.slope - slope > 0.11 && c.vx > 185)) {
        c.grounded = false
        c.y = predictedY
        this.airtime = 0
        c.spin *= 0.5
        if (c.vx > 130) this.emit('launch')
      } else {
        const target = Math.atan(ground.slope)
        c.spin = wrapAngle(target - c.angle) * 11
        c.angle = wrapAngle(c.angle + c.spin * dt)
        c.y = ground.y
      }
    } else if (ground && predictedY >= ground.y && c.vy >= c.vx * ground.slope - 36) {
      const impact = c.vy - c.vx * ground.slope
      const tilt = Math.abs(wrapAngle(c.angle - Math.atan(ground.slope)))
      c.y = ground.y
      if (tilt > 1.23 || (impact > 300 && tilt > this.stage.landingTolerance)) {
        this.fail('The truck landed at a bad angle.')
        return
      }
      c.grounded = true
      c.vy = 0
      c.vx *= impact > 245 ? 0.84 : 0.98
      this.bestAir = Math.max(this.bestAir, this.airtime)
      if (this.airtime > 0.34) {
        if (tilt < 0.49) {
          const points = Math.round(this.airtime * 100)
          this.score += points
          this.emit('landing', { power: impact, label: `CLEAN LANDING +${points}` })
        } else {
          this.combo = 0
          this.emit('landing', { power: impact })
        }
      }
    } else {
      c.y = predictedY
    }

    if (c.y > 775) {
      this.fail('The truck missed the landing.')
      return
    }

    this.progress = Math.max(this.progress, clamp((c.x - 105) / (this.stage.finish - 105), 0, 1))
    for (const [index, x] of this.stage.gates.entries()) {
      if (this.collected.has(index) || Math.abs(c.x - x) > 31) continue
      if (Math.abs(c.y - gateHeight(this.stage, x)) > 46) continue
      this.collected.add(index)
      this.combo++
      const points = 100 + 25 * (this.combo - 1)
      this.score += points
      this.emit('gate', { label: this.combo > 1 ? `+${points}  ×${this.combo}` : `+${points}` })
    }
    if (c.x >= this.stage.finish && c.grounded) {
      const bonus = Math.max(100, 1000 - Math.floor(this.time * 35))
      this.score += bonus
      this.phase = 'win'
      this.emit('finish', { label: `FINISH +${bonus}` })
    }
  }
}
