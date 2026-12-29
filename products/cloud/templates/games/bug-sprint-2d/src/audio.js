export class GardenAudio {
  constructor() {
    this.muted = false;
    this.nextChirp = 0;
  }

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    try {
      if (!this.context) {
        const ctx = this.context = new Context();
        this.bus = ctx.createGain();
        this.bus.gain.value = 0.36;
        const compressor = ctx.createDynamicsCompressor();
        this.bus.connect(compressor).connect(ctx.destination);
        this.rustle = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.32), ctx.sampleRate);
        const samples = this.rustle.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  setMuted(value) {
    this.muted = value;
    if (!value) this.unlock();
    if (this.context) this.bus.gain.setTargetAtTime(value ? 0 : 0.36, this.context.currentTime, 0.025);
  }

  tone(start, end, length, volume, delay = 0, type = 'sine') {
    const ctx = this.context;
    const time = ctx.currentTime + delay;
    const osc = ctx.createOscillator(), env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(start, time);
    osc.frequency.exponentialRampToValueAtTime(end, time + length);
    env.gain.setValueAtTime(0.0001, time);
    env.gain.exponentialRampToValueAtTime(volume, time + Math.min(0.016, length / 3));
    env.gain.exponentialRampToValueAtTime(0.0001, time + length);
    osc.connect(env).connect(this.bus);
    osc.start(time);
    osc.stop(time + length);
  }

  flutter(start, end, length, volume) {
    const ctx = this.context, time = ctx.currentTime;
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), env = ctx.createGain();
    source.buffer = this.rustle;
    filter.type = 'bandpass';
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(start, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + length);
    env.gain.setValueAtTime(0.0001, time);
    env.gain.exponentialRampToValueAtTime(volume, time + 0.014);
    env.gain.exponentialRampToValueAtTime(0.0001, time + length);
    source.connect(filter).connect(env).connect(this.bus);
    source.start(time);
    source.stop(time + length);
  }

  play(kind, combo = 1) {
    if (this.muted || this.context?.state !== 'running') return;
    switch (kind) {
      case 'start':
        [392, 523, 659].forEach((n, i) => this.tone(n, n * 1.02, 0.19, 0.13, i * 0.08, 'triangle'));
        break;
      case 'jump':
        this.tone(255, 590, 0.16, 0.2, 0, 'triangle');
        this.flutter(980, 2130, 0.1, 0.16);
        break;
      case 'air':
        this.tone(820, 1340, 0.105, 0.11);
        this.tone(1100, 870, 0.13, 0.075, 0.055);
        break;
      case 'dash':
        this.flutter(500, 3200, 0.3, 0.52);
        this.tone(145, 69, 0.23, 0.22, 0, 'triangle');
        break;
      case 'spring':
        this.tone(162, 740, 0.26, 0.26, 0, 'triangle');
        this.tone(350, 184, 0.15, 0.12, 0.08);
        break;
      case 'land':
        this.flutter(520, 240, 0.085, 0.14);
        break;
      case 'dew': {
        const n = [660, 784, 880, 988, 1175][Math.max(0, Math.min(4, combo - 1))];
        this.tone(n, n * 0.99, 0.15, 0.14);
        this.tone(n * 1.5, n * 1.49, 0.11, 0.055, 0.035);
        break;
      }
      case 'hit':
        this.flutter(900, 235, 0.21, 0.34);
        this.tone(240, 101, 0.26, 0.19, 0, 'triangle');
        break;
      case 'smash':
        this.flutter(420, 1900, 0.17, 0.33);
        this.tone(160, 440, 0.18, 0.19, 0, 'triangle');
        break;
      case 'win':
        [523, 659, 784, 1047, 1319].forEach((n, i) => this.tone(n, n * 0.998, 0.34, 0.15, i * 0.095, 'triangle'));
        break;
      case 'loss':
        [392, 293, 196].forEach((n, i) => this.tone(n, n * 0.92, 0.38, 0.14, i * 0.09, 'triangle'));
        break;
    }
  }

  ambience() {
    const time = this.context?.currentTime;
    if (this.muted || this.context?.state !== 'running' || time < this.nextChirp) return;
    this.nextChirp = time + 3.7 + Math.random() * 2.3;
    this.tone(1830, 2590, 0.1, 0.028);
    this.tone(2460, 2010, 0.16, 0.022, 0.14);
  }
}
