export class RescueAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio || this.muted) return;
    if (!this.context) {
      const ctx = this.context = new Audio();
      this.output = ctx.createGain();
      this.output.gain.value = 0.32;
      const limiter = ctx.createDynamicsCompressor();
      this.output.connect(limiter).connect(ctx.destination);
      this.grit = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.38), ctx.sampleRate);
      const data = this.grit.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  tone(start, duration, pitch, end, shape, level) {
    const osc = this.context.createOscillator();
    const gain = this.context.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(pitch, start);
    osc.frequency.exponentialRampToValueAtTime(end, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(level, start + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain).connect(this.output);
    osc.start(start);
    osc.stop(start + duration);
  }

  texture(start, duration, pitch, end, level) {
    const sound = this.context.createBufferSource();
    sound.buffer = this.grit;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(pitch, start);
    filter.frequency.exponentialRampToValueAtTime(end, start + duration);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(level, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    sound.connect(filter).connect(gain).connect(this.output);
    sound.start(start);
    sound.stop(start + duration);
  }

  play({ type, kind, combo = 1 }) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime + 0.008;
    switch (type) {
      case 'pull':
        this.texture(t, 0.10, 3300, 850, 0.35);
        this.tone(t, 0.11, 1040, 720, 'triangle', 0.16);
        this.tone(t + 0.035, 0.12, 392, 333, 'sine', 0.24);
        break;
      case 'steam':
      case 'water':
        this.texture(t, type === 'steam' ? 0.35 : 0.18, 3800, 980, 0.34);
        for (let i = 0; i < 4; i++) this.tone(t + i * 0.047, 0.085, 510 - i * 64, 850 - i * 93, 'sine', 0.12);
        break;
      case 'stone':
      case 'stack':
      case 'break':
        this.tone(t, 0.12, 259, 75, 'triangle', type === 'break' ? 0.34 : 0.19);
        if (type === 'break') this.texture(t, 0.21, 1950, 430, 0.48);
        break;
      case 'ember':
      case 'fail':
        this.texture(t, 0.28, 860, 350, 0.32);
        this.tone(t, 0.30, 230, 72, 'triangle', 0.24);
        if (type === 'fail') this.tone(t + 0.14, 0.28, 170, 90, 'sine', 0.29);
        break;
      case 'rescue': {
        const chirp = kind === 'kitten' ? 635 : kind === 'bunny' ? 740 : 470;
        this.tone(t, 0.10, chirp, chirp * 1.25, 'sine', 0.22);
        const root = 392 * 2 ** ((combo - 1) / 12);
        [1, 1.25, 1.5, 2].forEach((ratio, i) => {
          this.tone(t + 0.08 + i * 0.065, 0.26, root * ratio, root * ratio * 0.99, 'triangle', 0.19);
        });
        break;
      }
    }
  }
}
