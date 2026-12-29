export class SnackAudio {
  constructor() {
    this.enabled = true;
  }

  async unlock() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!this.enabled || !Context) return;
    if (!this.context) {
      this.context = new Context();
      this.bus = this.context.createGain();
      this.bus.gain.value = 0.39;
      this.bus.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') await this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.bus) this.bus.gain.value = this.enabled ? 0.39 : 0;
    return this.enabled;
  }

  tone(type, from, to, at, duration, volume) {
    const osc = this.context.createOscillator();
    const amp = this.context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + duration);
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.exponentialRampToValueAtTime(volume, at + 0.008);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(amp).connect(this.bus);
    osc.start(at);
    osc.stop(at + duration + 0.01);
  }

  play(cue, combo = 0) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const at = this.context.currentTime;
    if (cue === 'mouse' || cue === 'crown' || cue === 'decoy') {
      this.tone('sine', 173, 48, at, 0.105, 0.48);
    }
    switch (cue) {
      case 'mouse': {
        const pitch = 320 * Math.pow(1.08, Math.min(combo, 8));
        this.tone('triangle', pitch * 1.22, pitch, at + 0.019, 0.13, 0.25);
        this.tone('sine', pitch * 2, pitch * 1.74, at + 0.041, 0.10, 0.14);
        break;
      }
      case 'decoy':
        this.tone('sawtooth', 185, 77, at + 0.012, 0.16, 0.13);
        this.tone('triangle', 107, 64, at + 0.074, 0.17, 0.25);
        break;
      case 'tick':
        this.tone('triangle', 770, 480, at, 0.085, 0.16);
        break;
      case 'start':
      case 'crown':
      case 'win':
      case 'loss': {
        const notes = {
          start: [392, 523, 659],
          crown: [659, 831, 988, 1319],
          win: [523, 659, 784, 1047, 1319],
          loss: [440, 349, 262],
        };
        notes[cue].forEach((pitch, i) => {
          this.tone('triangle', pitch, pitch * 0.994, at + i * 0.07, 0.22, 0.18);
          this.tone('sine', pitch * 2.01, pitch * 2, at + i * 0.07, 0.12, 0.06);
        });
        break;
      }
    }
  }
}
