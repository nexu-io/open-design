import { FIELD, FOES, SKILLS, STAGES, WEAPONS } from './config.js'

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

export class SurvivorGame {
  constructor() {
    this.stageIndex = 0
    this.mode = 'campaign'
    this.reset('title')
  }

  get stage() { return STAGES[this.stageIndex] }
  get waveLimit() { return this.stage.waves }
  get weapon() { return WEAPONS[Math.min(this.player.rank - 1, WEAPONS.length - 1)] }
  get bossWave() { return this.mode === 'endless' ? this.wave % 3 === 0 : this.wave === this.waveLimit }

  reset(phase) {
    const { damage, hp, shotDelay, width, playerY } = FIELD
    const lateStage = Math.max(0, this.stageIndex - 4)
    Object.assign(this, {
      phase, pauseFor: null, tick: 0, time: 0, distance: 0, score: 0,
      kills: 0, combo: 0, comboTime: 0, wave: 1,
      sent: 0, spawnIn: .65, intermission: 1.25, fireIn: .08,
      skillAt: FIELD.skillEvery, offers: [], enemies: [], shots: [],
      events: [], sequence: 0,
      player: { x: width / 2, y: playerY, target: width / 2, hp, maxHp: hp,
        damage: damage + lateStage * 2, delay: shotDelay - lateStage * .012,
        barrels: 1, pierce: 0, rank: 1, cores: 0,
        hit: 0, recoil: 0 }
    })
  }

  emit(type, data = {}) { this.events.push({ type, ...data }) }

  select(index) {
    if (this.phase !== 'title' || !Number.isInteger(index)) return false
    this.stageIndex = clamp(index, 0, STAGES.length - 1)
    return true
  }

  start() {
    this.reset('playing')
    this.emit('wave', { wave: this.wave })
    return true
  }

  move(x) {
    if (this.phase !== 'playing' || !Number.isFinite(x)) return false
    this.player.target = clamp(x, FIELD.minX, FIELD.maxX)
    return true
  }

  merge() {
    const p = this.player
    if (this.phase !== 'playing' || p.cores < FIELD.mergeSize) return false
    p.cores -= FIELD.mergeSize
    p.rank++
    p.damage += 5 + p.rank
    p.delay *= .94
    if (p.rank % 2 === 0) p.barrels = Math.min(FIELD.maxBarrels, p.barrels + 1)
    p.hp = Math.min(p.maxHp, p.hp + FIELD.mergeHealth)
    this.emit('merge', { x: p.x, y: p.y, text: this.weapon })
    return true
  }

  offerSkill() {
    const index = ((this.skillAt / FIELD.skillEvery - 1) * 2 + this.stageIndex) % SKILLS.length
    const rotation = [...SKILLS.slice(index), ...SKILLS.slice(0, index)]
    this.offers = rotation.filter(skill => skill.id !== 'split' || this.player.barrels < FIELD.maxBarrels).slice(0, 3)
    this.skillAt += FIELD.skillEvery
    this.phase = 'paused'
    this.pauseFor = 'skill'
    this.emit('skill')
  }

  choose(id) {
    if (this.phase !== 'paused' || this.pauseFor !== 'skill') return false
    const skill = this.offers.find(offer => offer.id === id)
    if (!skill) return false
    skill.apply(this.player)
    this.offers = []
    this.pauseFor = null
    this.phase = 'playing'
    this.emit('merge', { x: this.player.x, y: this.player.y, text: skill.name })
    return true
  }

  action(value) {
    const { type, x, id, index, mode } = typeof value === 'string' ? { type: value } : (value || {})
    switch (type) {
      case 'start': return this.phase === 'title' && this.start()
      case 'restart': return this.start()
      case 'stage': return this.select(index)
      case 'mode':
        if (this.phase !== 'title' || !['campaign', 'endless'].includes(mode)) return false
        this.mode = mode
        return true
      case 'menu': this.reset('title'); return true
      case 'move': return this.move(x)
      case 'merge': return this.merge()
      case 'choose_skill': return this.choose(id)
      case 'pause':
        if (this.phase !== 'playing') return false
        this.phase = 'paused'
        this.pauseFor = 'manual'
        return true
      case 'resume':
        if (this.phase !== 'paused' || this.pauseFor !== 'manual') return false
        this.pauseFor = null
        this.phase = 'playing'
        return true
      case 'next_level':
        if (this.phase !== 'victory' || this.stageIndex >= STAGES.length - 1) return false
        this.stageIndex++
        return this.start()
      default: return false
    }
  }

  waveSize() {
    return this.stage.size + (this.bossWave ? 1 : 0) +
      (this.mode === 'endless' ? Math.min(14, this.wave - 1) : 0)
  }

  spawn() {
    const stage = this.stage
    const isCore = this.bossWave && this.sent === this.waveSize() - 1
    const kind = isCore ? 'core' : stage.squad[(this.sent + this.wave - 1) % stage.squad.length]
    const spec = FOES[kind]
    const lane = stage.lanes[(this.sent + (this.wave - 1) * 2) % stage.lanes.length]
    const x = isCore ? FIELD.width / 2 : 81 + lane * 114
    const force = stage.force * (1 + (this.wave - 1) * .07)
    const hp = Math.ceil(spec.hp * force)
    this.enemies.push({ ...spec, id: ++this.sequence, kind, x, anchor: x, y: 114,
      hp, maxHp: hp, hit: 0, age: 0, attackIn: 1.65, aim: 0 })
    this.sent++
    if (isCore) this.emit('core')
  }

  fire() {
    const p = this.player
    const count = p.barrels
    for (let i = 0; i < count; i++) {
      const spread = i - (count - 1) / 2
      this.shots.push({
        x: p.x + 9 + spread * 11, y: p.y - 20, vx: spread * 48,
        life: .9, damage: p.damage, pierce: p.pierce, hits: new Set(), hostile: false
      })
    }
    p.recoil = .095
    this.emit('fire', { x: p.x + 9, y: p.y - 23, rank: p.rank })
  }

  destroy(enemy) {
    this.kills++
    this.combo++
    this.comboTime = FIELD.comboWindow
    const points = enemy.score * (1 + Math.min(4, Math.floor((this.combo - 1) / 3)))
    this.score += points
    const drop = this.kills % 2 === 0 || enemy.kind === 'core'
    if (drop) this.player.cores++
    this.emit('destroy', { x: enemy.x, y: enemy.y, points, combo: this.combo, drop, kind: enemy.kind })
  }

  damagePlayer(amount) {
    const p = this.player
    if (p.hit > 0) return
    p.hp = Math.max(0, p.hp - amount)
    p.hit = .66
    this.combo = 0
    this.emit('hurt', { x: p.x, y: p.y, amount })
    if (!p.hp) {
      this.phase = 'gameover'
      this.emit('loss')
    }
  }

  updateEnemies(dt) {
    const p = this.player
    for (const enemy of this.enemies) {
      enemy.age += dt
      enemy.hit = Math.max(0, enemy.hit - dt)
      if (enemy.kind === 'core') {
        enemy.y = Math.min(339, enemy.y + enemy.speed * dt)
        enemy.x = enemy.anchor + Math.sin(enemy.age * 1.32) * 85
        enemy.attackIn -= dt
        if (enemy.attackIn > 0 && enemy.attackIn <= .48 && !enemy.aim) enemy.aim = p.x
        if (enemy.attackIn <= 0) {
          const vx = ((enemy.aim || p.x) - enemy.x) / Math.max(.4, (p.y - enemy.y) / 315)
          this.shots.push({ x: enemy.x, y: enemy.y + 19, vx, life: 2, hostile: true })
          enemy.attackIn = 1.6
          enemy.aim = 0
          this.emit('hazard')
        }
      } else {
        enemy.y += enemy.speed * dt * (1 + this.stageIndex * .027)
        if (enemy.kind === 'skater') enemy.x = enemy.anchor + Math.sin(enemy.age * 4.1) * 29
        if (Math.abs(enemy.y - p.y) < enemy.radius + 13 && Math.abs(enemy.x - p.x) < enemy.radius + 15) {
          enemy.hp = 0
          this.damagePlayer(enemy.damage)
        }
      }
    }
  }

  updateShots(dt) {
    const p = this.player
    for (const shot of this.shots) {
      shot.life -= dt
      shot.x += shot.vx * dt
      const oldY = shot.y
      shot.y += (shot.hostile ? 315 : -FIELD.shotSpeed) * dt
      if (shot.hostile) {
        if (Math.abs(shot.y - p.y) < 21 && Math.abs(shot.x - p.x) < 20) {
          this.damagePlayer(22)
          shot.life = 0
        }
        continue
      }
      // Test the traveled segment so fast shots do not skip small enemies.
      for (let i = this.enemies.length - 1; i >= 0 && shot.life > 0; i--) {
        const e = this.enemies[i]
        if (e.hp <= 0 || shot.hits.has(e.id) || Math.abs(e.x - shot.x) > e.radius + 4 ||
          e.y < shot.y - e.radius || e.y > oldY + e.radius) continue
        e.hp -= shot.damage
        e.hit = .095
        this.emit('spark', { x: shot.x, y: e.y + e.radius * .45 })
        if (e.hp <= 0) this.destroy(e)
        shot.hits.add(e.id)
        if (shot.pierce-- <= 0) shot.life = 0
      }
    }
    this.shots = this.shots.filter(shot => shot.life > 0 && shot.y > 73 && shot.y < FIELD.height)
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return
    this.tick++
    this.time += dt
    this.distance += dt * 184
    const p = this.player
    p.x += clamp(p.target - p.x, -FIELD.speed * dt, FIELD.speed * dt)
    p.hit = Math.max(0, p.hit - dt)
    p.recoil = Math.max(0, p.recoil - dt)
    this.comboTime = Math.max(0, this.comboTime - dt)
    if (!this.comboTime) this.combo = 0

    this.intermission -= dt
    if (this.intermission <= 0) {
      this.spawnIn -= dt
      if (this.spawnIn <= 0 && this.sent < this.waveSize()) {
        this.spawn()
        this.spawnIn = Math.max(.26, this.stage.pace - (this.wave - 1) * .025)
      }
    }
    this.fireIn -= dt
    if (this.fireIn <= 0) {
      this.fire()
      this.fireIn = Math.max(.085, p.delay)
    }
    this.updateEnemies(dt)
    this.updateShots(dt)
    this.enemies = this.enemies.filter(e => e.hp > 0 && e.y < FIELD.height + e.radius)
    if (this.phase !== 'playing') return

    const cleared = this.sent >= this.waveSize() && this.enemies.length === 0
    if (cleared && this.mode === 'campaign' && this.wave === this.waveLimit) {
      this.score += Math.round(p.hp) * 12
      this.phase = 'victory'
      this.emit('win')
      return
    }
    if (cleared) {
      this.wave++
      this.sent = 0
      this.spawnIn = .28
      this.intermission = 1.8
      p.hp = Math.min(p.maxHp, p.hp + 12)
      this.emit('wave', { wave: this.wave })
    }
    if (this.kills >= this.skillAt) this.offerSkill()
  }

  state() {
    const phases = { title: 'ready', victory: 'win', gameover: 'loss' }
    const phase = phases[this.phase] ?? this.phase
    return {
      selfId: 'player-1', players: { 'player-1': { connected: true,
        x: this.player.x, z: this.player.y } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null
    }
  }

  stats() {
    return { score: this.score, level: this.stageIndex + 1, tick: this.tick, wave: this.wave,
      kills: this.kills, combo: this.combo, hp: this.player.hp, maxHp: this.player.maxHp,
      gear: this.player.cores, weapon: this.player.rank, seconds: this.time }
  }
}
