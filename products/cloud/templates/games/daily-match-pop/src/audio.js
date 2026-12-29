const chord = [0, 4, 7, 11, 14, 19]
const note = pitch => 440 * 2 ** ((pitch - 69) / 12)

export class CandyAudio {
  constructor(muted = false) {
    this.muted = muted
  }

  unlock() {
    if (this.muted) return
    try {
      if (!this.context) {
        this.context = new AudioContext()
        this.mix = this.context.createGain()
        this.mix.gain.value = 0.38
        const limiter = this.context.createDynamicsCompressor()
        this.mix.connect(limiter).connect(this.context.destination)
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {})
    } catch {
      // The game remains playable on devices without audio output.
    }
  }

  setMuted(muted) {
    this.muted = muted
    if (this.mix) this.mix.gain.setTargetAtTime(muted ? 0 : 0.38, this.context.currentTime, 0.015)
    if (!muted) this.unlock()
  }

  tone(time, pitch, endPitch, duration, volume, type = 'sine') {
    const oscillator = this.context.createOscillator()
    const envelope = this.context.createGain()
    oscillator.type = type
    oscillator.frequency.setValueAtTime(note(pitch), time)
    oscillator.frequency.exponentialRampToValueAtTime(note(endPitch), time + duration)
    envelope.gain.setValueAtTime(0.0001, time)
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.008)
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + duration)
    oscillator.connect(envelope).connect(this.mix)
    oscillator.start(time)
    oscillator.stop(time + duration + 0.01)
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return
    const now = this.context.currentTime
    switch (event.kind) {
      case 'select':
        this.tone(now, 83, 90, 0.065, 0.074)
        break
      case 'swap':
        this.tone(now, 69, 82, 0.10, 0.09, 'triangle')
        break
      case 'reject':
        this.tone(now, 57, 43, 0.15, 0.15, 'triangle')
        break
      case 'pop': {
        const lift = Math.min(14, 2 * (event.combo - 1))
        const notes = event.special ? 6 : Math.min(4, event.popped.length)
        this.tone(now, 54 + lift, 35 + lift, 0.125, 0.21, 'triangle')
        for (let i = 0; i < notes; i++) {
          const pitch = 76 + lift + chord[i]
          this.tone(now + 0.022 + i * 0.035, pitch, pitch - 1, 0.17 + i * 0.013, 0.093)
          this.tone(now + 0.022 + i * 0.035, pitch + 12, pitch + 11, 0.062, 0.037)
        }
        break
      }
      case 'shuffle':
      case 'win':
        chord.forEach((interval, i) => this.tone(now + i * 0.065, 66 + interval, 66 + interval, 0.32, 0.11, 'triangle'))
        break
      case 'loss':
        for (const [i, pitch] of [71, 67, 62].entries()) this.tone(now + i * 0.13, pitch, pitch - 2, 0.27, 0.10, 'triangle')
        break
    }
  }
}
