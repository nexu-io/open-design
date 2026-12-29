export class MarketAudio {
  constructor() {
    this.context = null;
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      this.context = new Context();
      this.bus = this.context.createGain();
      this.bus.gain.value = 0.37;
      this.bus.connect(this.context.destination);
      this.friction = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * 0.12), this.context.sampleRate);
      const samples = this.friction.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute() {
    this.muted = !this.muted;
    if (this.bus) this.bus.gain.setTargetAtTime(this.muted ? 0 : 0.37, this.context.currentTime, 0.02);
    return this.muted;
  }

  tone(at, from, to, length, shape, volume) {
    const source = this.context.createOscillator();
    const envelope = this.context.createGain();
    source.type = shape;
    source.frequency.setValueAtTime(from, at);
    source.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.006);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + length);
    source.connect(envelope).connect(this.bus);
    source.start(at);
    source.stop(at + length + 0.012);
  }

  paper(at, pitch, length, volume) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    source.buffer = this.friction;
    filter.type = 'bandpass';
    filter.frequency.value = pitch;
    filter.Q.value = 0.82;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + length);
    source.connect(filter).connect(envelope).connect(this.bus);
    source.start(at);
    source.stop(at + length);
  }

  play(type, combo = 1) {
    if (!this.context || this.context.state !== 'running' || this.muted) return;
    const t = this.context.currentTime + 0.008;
    switch (type) {
      case 'stock':
        this.tone(t, 135, 57, 0.105, 'triangle', 0.26);
        this.paper(t, 780, 0.1, 0.21);
        this.paper(t + 0.047, 1550, 0.082, 0.12);
        break;
      case 'sale': {
        const pitch = 1320 + Math.min(combo, 8) * 39;
        this.tone(t, pitch, pitch * 0.992, 0.083, 'sine', 0.29);
        this.tone(t + 0.095, pitch * 1.33, pitch * 1.32, 0.066, 'triangle', 0.16);
        this.paper(t + 0.155, 2150, 0.086, 0.12);
        break;
      }
      case 'collect':
        this.paper(t, 480, 0.1, 0.25);
        this.tone(t, 105, 51, 0.12, 'triangle', 0.25);
        [1760, 2349, 2637, 2093].forEach((pitch, i) => this.tone(t + 0.043 + i * 0.039, pitch, pitch * 0.994, 0.13, 'sine', 0.17));
        break;
      case 'open':
      case 'hire':
        [523, 659, 784].forEach((pitch, i) => this.tone(t + i * 0.061, pitch, pitch * 0.999, 0.23, 'triangle', 0.17));
        break;
      case 'win':
        [523, 659, 784, 1047, 1319].forEach((pitch, i) => this.tone(t + i * 0.076, pitch, pitch * 0.999, 0.32, 'triangle', 0.18));
        break;
      case 'loss':
        [440, 392, 294].forEach((pitch, i) => this.tone(t + i * 0.12, pitch, pitch * 0.999, 0.24, 'sine', 0.18));
        break;
      case 'short':
        this.tone(t, 190, 145, 0.12, 'triangle', 0.17);
        break;
      default: break;
    }
  }
}
