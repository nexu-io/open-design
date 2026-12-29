export class GardenAudio {
  muted = false;
  context = null;

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      try {
        this.context = new Context();
      } catch {
        return;
      }
      this.bus = this.context.createGain();
      this.bus.gain.value = 0.57;
      this.bus.connect(this.context.destination);
      const length = Math.round(this.context.sampleRate * 0.18);
      this.rustle = this.context.createBuffer(1, length, this.context.sampleRate);
      const noise = this.rustle.getChannelData(0);
      for (let i = 0; i < length; i++) noise[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 1.5;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.bus) this.bus.gain.setTargetAtTime(this.muted ? 0 : 0.57, this.context.currentTime, 0.018);
  }

  tone(at, pitch, end, duration, volume, type = 'sine') {
    const ctx = this.context;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(pitch, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    voice.connect(envelope).connect(this.bus);
    voice.start(at);
    voice.stop(at + duration + 0.015);
  }

  swish(at, volume) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = this.rustle;
    filter.type = 'bandpass';
    filter.Q.value = 0.74;
    filter.frequency.setValueAtTime(1900, at);
    filter.frequency.exponentialRampToValueAtTime(450, at + 0.14);
    envelope.gain.value = volume;
    source.connect(filter).connect(envelope).connect(this.bus);
    source.start(at);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const at = this.context.currentTime + 0.009;
    switch (event.type) {
      case 'catch': {
        const pitches = [523, 587, 659, 784, 880, 1047];
        const pitch = pitches[Math.min(event.chain - 1, pitches.length - 1)];
        this.swish(at, 0.14);
        this.tone(at + 0.014, pitch * 0.65, pitch, 0.15, 0.18, 'triangle');
        this.tone(at + 0.06, pitch * 1.51, pitch * 1.45, 0.16, 0.08);
        break;
      }
      case 'miss':
        this.swish(at, 0.068);
        break;
      case 'wasp':
        this.tone(at, 172, 111, 0.25, 0.11, 'sawtooth');
        this.tone(at + 0.045, 147, 82, 0.21, 0.12, 'triangle');
        break;
      case 'gameover':
        [392, 330, 262].forEach((pitch, i) => this.tone(at + i * 0.115, pitch, pitch * 0.94, 0.34, 0.12, 'triangle'));
        break;
      case 'victory':
        [523, 659, 784, 1047].forEach((pitch, i) => this.tone(at + i * 0.083, pitch, pitch * 1.005, 0.44, 0.15, 'triangle'));
        break;
      case 'fever':
        [784, 988, 1175, 1568].forEach((pitch, i) => this.tone(at + i * 0.044, pitch, pitch * 1.05, 0.27, 0.11));
        break;
      case 'wave':
      case 'start':
        this.tone(at, 392, 470, 0.16, 0.12, 'triangle');
        this.tone(at + 0.09, 587, 620, 0.22, 0.11);
        break;
    }
  }
}
