export class PoolAudio {
  constructor() {
    this.muted = false;
    this.lastClack = 0;
    this.lastRail = 0;
  }

  unlock() {
    if (this.muted) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (!this.context) {
      const context = new AudioContext();
      this.context = context;
      this.master = context.createGain();
      this.master.gain.value = 0.63;
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -15;
      this.master.connect(limiter).connect(context.destination);
      this.grain = context.createBuffer(1, Math.ceil(context.sampleRate * 0.16), context.sampleRate);
      const samples = this.grain.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = (Math.random() * 2 - 1) * Math.exp(-i / (samples.length * 0.36));
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.63, this.context.currentTime, 0.016);
    if (!muted) this.unlock();
  }

  partial(at, frequency, end, length, loudness, type = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(loudness, at + 0.002);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(at);
    oscillator.stop(at + length + 0.02);
  }

  noise(at, center, length, loudness) {
    const source = this.context.createBufferSource();
    source.buffer = this.grain;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = center;
    filter.Q.value = 0.85;
    const envelope = this.context.createGain();
    envelope.gain.setValueAtTime(loudness, at);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    source.connect(filter).connect(envelope).connect(this.master);
    source.start(at);
    source.stop(at + length);
  }

  play(event) {
    if (!this.context || this.muted || this.context.state !== 'running') return;
    const at = this.context.currentTime + 0.005;
    const strength = Math.max(0.06, Math.min(1, (event.strength ?? 2) / 7));
    switch (event.type) {
      case 'strike':
        this.noise(at, 2370, 0.06, 0.16 + event.strength * 0.23);
        this.partial(at, 712, 365, 0.061, 0.11, 'triangle');
        this.partial(at, 1760, 1240, 0.036, 0.055);
        break;
      case 'clack':
        if (at - this.lastClack < 0.025) break;
        this.lastClack = at;
        this.partial(at, 1960 + strength * 660, 1680, 0.035, 0.18 * strength, 'triangle');
        this.partial(at, 3180, 2810, 0.018, 0.09 * strength);
        break;
      case 'rail':
        if (at - this.lastRail < 0.036) break;
        this.lastRail = at;
        this.noise(at, 568, 0.071, 0.15 * strength);
        this.partial(at, 167, 94, 0.072, 0.155 * strength);
        break;
      case 'scratch':
      case 'respot':
      case 'pocket':
        this.noise(at, 720, 0.122, 0.19);
        this.partial(at, 288, 92, 0.12, 0.22, 'triangle');
        this.partial(at + 0.07, 150, 56, 0.15, 0.13);
        if (event.type === 'pocket') this.partial(at + 0.14, 660, 657, 0.18, 0.052);
        break;
      case 'victory':
        [392, 494, 587, 784].forEach((note, i) => this.partial(at + i * 0.105, note, note * 0.998, 0.32, 0.069, 'triangle'));
        break;
      case 'gameover':
        [247, 196].forEach((note, i) => this.partial(at + i * 0.14, note, note * 0.97, 0.28, 0.069));
        break;
      case 'select':
        this.partial(at, 575, 415, 0.066, 0.051, 'triangle');
        break;
    }
  }
}
