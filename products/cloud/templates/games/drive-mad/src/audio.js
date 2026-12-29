export class MotorAudio {
  muted = false

  unlock() {
    const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext
    if (!Context) return
    if (!this.context) {
      this.context = new Context()
      const ctx = this.context
      this.master = ctx.createGain()
      this.master.gain.value = this.muted ? 0 : .58
      this.master.connect(ctx.destination)

      this.engineLevel = ctx.createGain()
      this.engineLevel.gain.value = 0
      this.engineFilter = ctx.createBiquadFilter()
      this.engineFilter.type = 'lowpass'
      this.engineFilter.frequency.value = 220
      this.engineFilter.Q.value = 1.3
      this.engineFilter.connect(this.engineLevel).connect(this.master)

      this.engine = ctx.createOscillator()
      this.engine.setPeriodicWave(ctx.createPeriodicWave(
        new Float32Array([0, .6, .3, .04, .18, .03, .06]),
        new Float32Array([0, .04, .22, .08, .04, .1, .03]),
      ))
      this.engine.frequency.value = 32
      this.engine.connect(this.engineFilter)
      this.engine.start()

      const buffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * .48), ctx.sampleRate)
      const samples = buffer.getChannelData(0)
      let smooth = 0
      for (let i = 0; i < samples.length; i++) {
        smooth = smooth * .77 + (Math.random() - .5) * .58
        samples[i] = smooth
      }
      this.gravel = buffer
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {})
  }

  mute(value) {
    this.muted = value
    if (this.context) this.master.gain.setTargetAtTime(value ? 0 : .58, this.context.currentTime, .045)
  }

  update(game, { drive = 0 } = {}) {
    if (!this.context || this.context.state !== 'running') return
    const now = this.context.currentTime
    const speed = Math.abs(game.car.vx)
    const running = game.phase === 'playing'
    this.engine.frequency.setTargetAtTime(31 + speed * .115 + drive * 13, now, .075)
    this.engineFilter.frequency.setTargetAtTime(125 + speed * .9 + drive * 135, now, .09)
    this.engineLevel.gain.setTargetAtTime(running ? .073 + drive * .067 + speed * .00006 : 0, now, .075)
  }

  tone(from, end, duration, level, delay = 0, type = 'triangle') {
    const ctx = this.context
    const now = ctx.currentTime + delay
    const oscillator = ctx.createOscillator()
    const envelope = ctx.createGain()
    oscillator.type = type
    oscillator.frequency.setValueAtTime(from, now)
    oscillator.frequency.exponentialRampToValueAtTime(end, now + duration)
    envelope.gain.setValueAtTime(.001, now)
    envelope.gain.exponentialRampToValueAtTime(level, now + .015)
    envelope.gain.exponentialRampToValueAtTime(.001, now + duration)
    oscillator.connect(envelope).connect(this.master)
    oscillator.start(now)
    oscillator.stop(now + duration + .01)
  }

  grit(duration, level, frequency) {
    const ctx = this.context
    const now = ctx.currentTime
    const source = ctx.createBufferSource()
    const filter = ctx.createBiquadFilter()
    const envelope = ctx.createGain()
    source.buffer = this.gravel
    filter.type = 'bandpass'
    filter.frequency.value = frequency
    filter.Q.value = .6
    envelope.gain.setValueAtTime(level, now)
    envelope.gain.exponentialRampToValueAtTime(.001, now + duration)
    source.connect(filter).connect(envelope).connect(this.master)
    source.start(now)
    source.stop(now + duration)
  }

  event({ type, power = 0 }, combo) {
    if (!this.context || this.context.state !== 'running' || this.muted) return
    if (type === 'launch') {
      this.tone(66, 110, .15, .12, 0, 'sawtooth')
    } else if (type === 'gate') {
      const note = 435 * 2 ** (Math.min(combo, 7) / 12)
      this.tone(note, note * 1.01, .15, .17)
      this.tone(note * 1.5, note * 1.515, .24, .14, .045)
    } else if (type === 'landing') {
      this.grit(.2, .46, 310 + power)
      this.tone(79, 39, .18, .22)
    } else if (type === 'crash') {
      this.grit(.44, .85, 780)
      this.tone(129, 26, .32, .29, 0, 'sawtooth')
    } else if (type === 'finish') {
      for (const [i, note] of [196, 293.66, 392, 493.88, 587.33].entries()) {
        this.tone(note, note * .999, .36, .19, i * .105)
      }
    }
  }
}
