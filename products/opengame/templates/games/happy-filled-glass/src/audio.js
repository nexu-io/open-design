export class Audio {
  constructor(enabled) {
    this.enabled = enabled;
    this.lastCatch = -Infinity;
  }

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    if (!this.context) {
      const ctx = this.context = new AudioContext();
      this.output = ctx.createGain();
      this.output.gain.value = 0.4;
      this.output.connect(ctx.destination);
      this.noise = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 1; i < samples.length; i++) {
        samples[i] = samples[i - 1] * 0.48 + Math.random() - 0.5;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    if (this.context) this.output.gain.setTargetAtTime(enabled ? 0.4 : 0, this.context.currentTime, 0.025);
  }

  drop(pitch, delay = 0, volume = 0.2, length = 0.16) {
    const ctx = this.context;
    const t = ctx.currentTime + delay;
    const carrier = ctx.createOscillator();
    const modulator = ctx.createOscillator();
    const bend = ctx.createGain();
    const amp = ctx.createGain();
    carrier.frequency.setValueAtTime(pitch * 0.64, t);
    carrier.frequency.exponentialRampToValueAtTime(pitch, t + 0.045);
    modulator.frequency.value = pitch * 1.37;
    bend.gain.setValueAtTime(pitch * 0.61, t);
    bend.gain.exponentialRampToValueAtTime(3, t + length);
    modulator.connect(bend).connect(carrier.frequency);
    amp.gain.setValueAtTime(0.001, t);
    amp.gain.exponentialRampToValueAtTime(volume, t + 0.013);
    amp.gain.exponentialRampToValueAtTime(0.001, t + length);
    carrier.connect(amp).connect(this.output);
    modulator.start(t);
    carrier.start(t);
    modulator.stop(t + length);
    carrier.stop(t + length);
  }

  wash(length, pitch, volume) {
    const ctx = this.context;
    const t = ctx.currentTime;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const amp = ctx.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.Q.value = 0.83;
    filter.frequency.setValueAtTime(pitch, t);
    filter.frequency.exponentialRampToValueAtTime(pitch * 0.49, t + length);
    amp.gain.setValueAtTime(0.001, t);
    amp.gain.exponentialRampToValueAtTime(volume, t + 0.025);
    amp.gain.exponentialRampToValueAtTime(0.001, t + length);
    source.connect(filter).connect(amp).connect(this.output);
    source.start(t);
    source.stop(t + length);
  }

  react(events) {
    if (!this.enabled || this.context?.state !== 'running') return;
    for (const event of events) {
      switch (event.type) {
        case 'ink':
          this.wash(0.09, 1450, 0.12);
          break;
        case 'pour':
          this.wash(0.38, 1950, 0.29);
          this.drop(220, 0.02, 0.14);
          break;
        case 'catch':
          if (this.context.currentTime - this.lastCatch > 0.085) {
            const scale = [349, 392, 440, 523, 587, 698];
            this.drop(scale[Math.floor(event.combo / 3) % scale.length], 0, 0.16);
            this.lastCatch = this.context.currentTime;
          }
          break;
        case 'win':
          [523, 659, 784, 1047].forEach((note, i) => this.drop(note, i * 0.075, 0.24, 0.28));
          this.wash(0.34, 3000, 0.13);
          break;
        case 'loss':
          this.drop(232, 0, 0.18, 0.25);
          this.drop(165, 0.14, 0.14, 0.25);
          break;
      }
    }
  }
}
