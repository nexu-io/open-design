// Short, inharmonic brass transients and a filtered strand rasp share one mix bus.
export class KnotAudio {
  constructor() {
    this.enabled = true;
    this.context = null;
  }

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.bus = this.context.createGain();
      this.bus.gain.value = 0.45;
      this.bus.connect(this.context.destination);
      this.fiber = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * 0.16), this.context.sampleRate);
      const samples = this.fiber.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.bus) this.bus.gain.setTargetAtTime(this.enabled ? 0.45 : 0, this.context.currentTime, 0.015);
    this.unlock();
    return this.enabled;
  }

  chime(pitch, at, volume = 0.14, decay = 0.24) {
    const ctx = this.context;
    for (const [i, ratio] of [1, 2.41, 4.08].entries()) {
      const wave = ctx.createOscillator();
      const envelope = ctx.createGain();
      wave.frequency.value = pitch * ratio;
      envelope.gain.setValueAtTime(0.0001, at);
      envelope.gain.exponentialRampToValueAtTime(volume / (i + 1) ** 2, at + 0.004);
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + decay / (1 + i * 0.46));
      wave.connect(envelope).connect(this.bus);
      wave.start(at);
      wave.stop(at + decay);
    }
  }

  rasp(at, high, low) {
    const ctx = this.context;
    const noise = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    noise.buffer = this.fiber;
    filter.type = 'bandpass';
    filter.Q.value = 1.25;
    filter.frequency.setValueAtTime(high, at);
    filter.frequency.exponentialRampToValueAtTime(low, at + 0.1);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(0.12, at + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + 0.15);
    noise.connect(filter).connect(envelope).connect(this.bus);
    noise.start(at);
  }

  play(kind, combo = 1) {
    if (!this.enabled || !this.context || this.context.state !== 'running') return;
    const now = this.context.currentTime;
    if (kind === 'grab') {
      this.rasp(now, 900, 2400);
      this.chime(394, now, 0.07, 0.1);
    } else if (kind === 'miss') {
      this.rasp(now, 1350, 440);
      this.chime(155, now, 0.10, 0.14);
    } else if (kind === 'place') {
      this.chime(305, now, 0.21, 0.14);
      this.chime(520, now + 0.025, 0.06, 0.07);
    } else if (kind === 'clear') {
      const base = 440 * 2 ** (Math.min(combo - 1, 5) / 12);
      this.chime(base, now);
      this.chime(base * 1.5, now + 0.07);
    } else if (kind === 'win') {
      [392, 523.25, 659.25, 783.99, 1046.5].forEach((pitch, i) =>
        this.chime(pitch, now + i * 0.077, 0.13, 0.49));
    } else if (kind === 'loss') {
      [360, 270, 180].forEach((pitch, i) => this.chime(pitch, now + i * 0.09, 0.13, 0.27));
      this.rasp(now + 0.11, 1600, 350);
    } else if (kind === 'start') {
      this.chime(330, now, 0.11, 0.16);
      this.chime(495, now + 0.075, 0.12, 0.23);
    }
  }
}
