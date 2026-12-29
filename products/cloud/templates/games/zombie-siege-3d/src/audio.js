export class OutpostAudio {
  constructor() {
    this.enabled = true;
    this.lastShot = -1;
  }

  unlock() {
    if (!this.enabled) return;
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      this.context = new Audio();
      const { context } = this;
      this.bus = context.createGain();
      this.bus.gain.value = 0.31;
      const limiter = context.createDynamicsCompressor();
      this.bus.connect(limiter).connect(context.destination);
      const length = Math.round(context.sampleRate * 0.42);
      this.noise = context.createBuffer(1, length, context.sampleRate);
      const data = this.noise.getChannelData(0);
      let seed = 621;
      for (let i = 0; i < length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        data[i] = seed / 2147483648 - 1;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.bus) this.bus.gain.setTargetAtTime(this.enabled ? 0.31 : 0, this.context.currentTime, 0.016);
    return this.enabled;
  }

  tone(type, frequency, end, duration, gain, delay = 0) {
    const { context } = this;
    const start = context.currentTime + delay;
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    osc.frequency.exponentialRampToValueAtTime(end, start + duration);
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.exponentialRampToValueAtTime(gain, start + Math.min(0.025, duration / 4));
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);
    osc.connect(envelope).connect(this.bus);
    osc.start(start);
    osc.stop(start + duration + 0.01);
  }

  grit(frequency, duration, gain) {
    const { context } = this;
    const start = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = this.noise;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(100, frequency * 0.28), start + duration);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(gain, start);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);
    source.connect(filter).connect(envelope).connect(this.bus);
    source.start(start);
    source.stop(start + duration);
  }

  event(evt) {
    if (!this.enabled || this.context?.state !== 'running') return;
    switch (evt.type) {
      case 'shot':
        if (this.context.currentTime - this.lastShot < 0.065) break;
        this.lastShot = this.context.currentTime;
        this.grit(evt.source === 'tower' ? 3600 : 1800, 0.075, 0.20);
        this.tone('triangle', evt.source === 'tower' ? 258 : 123, 47, 0.088, 0.13);
        break;
      case 'impact':
        this.grit(470, 0.13, evt.core ? 0.31 : 0.15);
        this.tone('sine', 75, 34, 0.22, evt.core ? 0.30 : 0.12);
        break;
      case 'collect':
        this.tone('triangle', 740, 925, 0.09, 0.10);
        this.tone('sine', 1165, 1380, 0.10, 0.08, 0.04);
        break;
      case 'build':
        this.grit(1350, 0.16, 0.18);
        [196, 294, 392].forEach((note, i) => this.tone('triangle', note, note * 1.03, 0.24, 0.14, i * 0.074));
        break;
      case 'pulse':
        this.grit(2390, 0.32, 0.25);
        this.tone('sawtooth', 360, 42, 0.39, 0.20);
        this.tone('sine', 82, 26, 0.54, 0.40);
        break;
      case 'trap':
        this.tone('square', 175, 76, 0.065, 0.035);
        break;
      case 'wave':
        [164, 164, 222].forEach((note, i) => this.tone('triangle', note, note * 1.5, 0.23, 0.19, i * 0.23));
        break;
      case 'clear':
      case 'win':
        [220, 277, 330, 440].forEach((note, i) => this.tone('triangle', note, note, 0.36, 0.17, i * 0.095));
        break;
      case 'loss':
        this.grit(565, 0.36, 0.22);
        this.tone('sawtooth', 139, 34, 0.62, 0.12);
        break;
    }
  }
}
