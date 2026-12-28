export class WorkshopAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      try {
        const ctx = new Context();
        this.output = ctx.createGain();
        this.output.gain.value = 0.55;
        this.output.connect(ctx.destination);
        this.grit = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.16), ctx.sampleRate);
        const samples = this.grit.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        this.context = ctx;
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.output) this.output.gain.value = this.enabled ? 0.55 : 0;
    return this.enabled;
  }

  strike(time, pitch, strength, length) {
    const ctx = this.context;
    for (const [ratio, amplitude] of [[1, 0.9], [2.71, 0.23], [4.13, 0.08]]) {
      const partial = ctx.createOscillator();
      const envelope = ctx.createGain();
      partial.frequency.setValueAtTime(pitch * ratio, time);
      partial.frequency.exponentialRampToValueAtTime(pitch * ratio * 0.97, time + length);
      envelope.gain.setValueAtTime(0.0001, time);
      envelope.gain.exponentialRampToValueAtTime(amplitude * strength, time + 0.004);
      envelope.gain.exponentialRampToValueAtTime(0.0001, time + length);
      partial.connect(envelope).connect(this.output);
      partial.start(time);
      partial.stop(time + length);
    }
  }

  scrape(time, pitch, length, strength) {
    const ctx = this.context;
    const noise = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    noise.buffer = this.grit;
    filter.type = 'bandpass';
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(pitch, time);
    filter.frequency.exponentialRampToValueAtTime(pitch * 0.43, time + length);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(strength, time + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + length);
    noise.connect(filter).connect(envelope).connect(this.output);
    noise.start(time);
    noise.stop(time + length);
  }

  play(event) {
    if (!this.enabled || !this.context || this.context.state !== 'running') return;
    const time = this.context.currentTime + 0.004;
    switch (event.type) {
      case 'select':
        this.strike(time, 435, 0.05, 0.07);
        break;
      case 'slide':
        this.scrape(time, event.part % 2 ? 1750 : 2450, 0.115, 0.16);
        this.strike(time + 0.079, event.part % 2 ? 265 : 335, 0.08, 0.09);
        break;
      case 'blocked':
        this.scrape(time, 390, 0.065, 0.13);
        this.strike(time, 118, 0.09, 0.095);
        break;
      case 'fit':
        this.strike(time, 475 + Math.min(event.combo, 6) * 55, 0.15, 0.27);
        this.strike(time + 0.021, 874, 0.06, 0.16);
        break;
      case 'victory':
        [392, 523, 659, 784].forEach((pitch, i) => this.strike(time + 0.11 + i * 0.085, pitch, 0.13, 0.33));
        break;
      case 'gameover':
        this.strike(time, 212, 0.12, 0.3);
        this.strike(time + 0.105, 139, 0.12, 0.31);
        break;
    }
  }
}
