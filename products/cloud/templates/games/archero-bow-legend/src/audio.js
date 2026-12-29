const PHRASES = {
  room: [261.63, 392, 523.25],
  clear: [392, 493.88, 587.33, 783.99],
  victory: [392, 523.25, 659.25, 783.99, 1046.5],
  defeat: [293.66, 233.08, 146.83],
};

export class TempleAudio {
  constructor() {
    this.context = null;
    this.muted = false;
    this.last = {};
  }

  unlock() {
    if (this.muted) return;
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        this.context = new Audio();
      } catch {
        return;
      }
      const context = this.context;
      this.output = context.createGain();
      this.output.gain.value = 0.44;
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -19;
      limiter.ratio.value = 5;
      this.output.connect(limiter).connect(context.destination);
      // One shaped noise source supplies string scrape, bow swish and stone grit.
      this.grain = context.createBuffer(1, Math.round(context.sampleRate * 0.24), context.sampleRate);
      const data = this.grain.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (this.context) this.output.gain.setTargetAtTime(this.muted ? 0 : 0.44, this.context.currentTime, 0.015);
    if (!this.muted) this.unlock();
    return this.muted;
  }

  tone(at, duration, from, to, volume, wave = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + Math.min(0.014, duration * 0.18));
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.015);
  }

  scrape(at, duration, frequency, volume) {
    const grain = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    grain.buffer = this.grain;
    filter.type = 'bandpass';
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.39, at + duration);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    grain.connect(filter).connect(envelope).connect(this.output);
    grain.start(at, 0, duration);
  }

  bell(at, hz, level, duration) {
    this.tone(at, duration, hz, hz * 0.997, level);
    this.tone(at, duration * 0.58, hz * 2.74, hz * 2.68, level * 0.32);
    this.tone(at, duration * 0.36, hz * 4.03, hz * 4, level * 0.13);
  }

  play(type, event = {}) {
    if (this.muted || !this.context || this.context.state === 'closed') return;
    const now = this.context.currentTime + 0.008;
    const minimumGap = { hit: 0.05, wall: 0.11, shoot: 0.095, volley: 0.1 }[type] ?? 0;
    if (now - (this.last[type] ?? -1) < minimumGap) return;
    this.last[type] = now;
    if (PHRASES[type]) {
      PHRASES[type].forEach((hz, index) => this.bell(now + index * 0.095, hz, 0.12, 0.52));
      return;
    }
    switch (type) {
      case 'shoot':
        this.tone(now, 0.12, 294, 153, 0.16, 'triangle');
        this.tone(now + 0.005, 0.045, 645, 420, 0.055);
        this.scrape(now + 0.024, 0.12, 2650, 0.27);
        if (event.blaze) this.scrape(now + 0.045, 0.15, 1040, 0.15);
        break;
      case 'hit':
        this.scrape(now, 0.085, 1250, 0.31);
        this.tone(now, 0.092, 180, 80, 0.105, 'triangle');
        if (event.crit) this.bell(now, 988, 0.1, 0.24);
        break;
      case 'wall':
        this.scrape(now, 0.055, 1720, 0.13);
        break;
      case 'warn':
        if (event.foe === 'boss' || event.foe === 'knight') this.tone(now, 0.18, 73, 117, 0.095, 'triangle');
        break;
      case 'volley':
        this.tone(now, 0.19, event.foe === 'boss' ? 158 : 340, 82, 0.115);
        this.scrape(now, 0.14, 700, 0.14);
        break;
      case 'charge':
      case 'hurt':
        this.scrape(now, 0.22, 860, 0.38);
        this.tone(now, 0.25, 112, 52, 0.26, 'triangle');
        break;
      case 'ricochet':
      case 'skill':
        this.bell(now, type === 'skill' ? 659 : 783, 0.12, 0.3);
        break;
      case 'kill':
        this.bell(now, event.foe === 'boss' ? 196 : 523.25, 0.13, 0.37);
        break;
    }
  }
}
