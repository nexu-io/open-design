export class ArsenalAudio {
  constructor() {
    this.enabled = true
    this.ctx = null
    this.nextFire = 0
  }

  unlock() {
    if (!this.enabled) return
    const Audio = window.AudioContext || window.webkitAudioContext
    if (!Audio) return
    if (!this.ctx) {
      try { this.ctx = new Audio() } catch { return }
      const c = this.ctx
      this.out = c.createGain()
      this.out.gain.value = .33
      const limiter = c.createDynamicsCompressor()
      this.out.connect(limiter).connect(c.destination)
      this.noise = c.createBuffer(1, Math.ceil(c.sampleRate * .21), c.sampleRate)
      const samples = this.noise.getChannelData(0)
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {})
  }

  toggle() {
    this.enabled = !this.enabled
    if (this.enabled) this.unlock()
    if (this.ctx) this.out.gain.setTargetAtTime(this.enabled ? .33 : 0, this.ctx.currentTime, .015)
  }

  tone(time, shape, from, to, length, volume) {
    const c = this.ctx
    const osc = c.createOscillator()
    const gain = c.createGain()
    osc.type = shape
    osc.frequency.setValueAtTime(from, time)
    osc.frequency.exponentialRampToValueAtTime(to, time + length)
    gain.gain.setValueAtTime(.0001, time)
    gain.gain.exponentialRampToValueAtTime(volume, time + .008)
    gain.gain.exponentialRampToValueAtTime(.0001, time + length)
    osc.connect(gain).connect(this.out)
    osc.start(time)
    osc.stop(time + length + .008)
  }

  grit(time, from, to, length, volume) {
    const c = this.ctx
    const source = c.createBufferSource()
    const filter = c.createBiquadFilter()
    const gain = c.createGain()
    source.buffer = this.noise
    filter.type = 'bandpass'
    filter.Q.value = .7
    filter.frequency.setValueAtTime(from, time)
    filter.frequency.exponentialRampToValueAtTime(to, time + length)
    gain.gain.setValueAtTime(volume, time)
    gain.gain.exponentialRampToValueAtTime(.0001, time + length)
    source.connect(filter).connect(gain).connect(this.out)
    source.start(time)
    source.stop(time + length)
  }

  play(event) {
    if (!this.enabled || this.ctx?.state !== 'running') return
    const t = this.ctx.currentTime
    switch (event.type) {
      case 'fire':
        if (t < this.nextFire) break
        this.nextFire = t + .075
        this.tone(t, 'triangle', 560 + event.rank * 24, 105, .095, .19)
        this.grit(t, 2540, 630, .071, .16)
        break
      case 'destroy':
        this.grit(t, 1400, 220, .135, .2)
        this.tone(t, 'sine', 115, 37, .16, .24)
        if (event.drop) this.tone(t + .05, 'triangle', 785, 1176, .11, .10)
        break
      case 'hurt':
        this.grit(t, 360, 130, .18, .34)
        this.tone(t, 'sawtooth', 152, 46, .23, .16)
        break
      case 'hazard':
      case 'core':
        this.tone(t, 'triangle', 100, 192, .28, .23)
        this.tone(t + .21, 'triangle', 174, 119, .26, .14)
        break
      case 'merge':
      case 'skill':
      case 'win':
        [330, 440, 554, 880].forEach((hz, i) => this.tone(t + i * .064, 'triangle', hz, hz * .995, .24, .14))
        break
      case 'wave':
        this.tone(t, 'sine', 220, 294, .12, .14)
        this.tone(t + .09, 'triangle', 392, 392, .22, .13)
        break
      case 'loss':
        [196, 147, 93].forEach((hz, i) => this.tone(t + i * .11, 'triangle', hz, hz * .62, .29, .19))
        break
    }
  }
}
