export class HiveAudio {
  constructor() {
    this.last = {};
  }

  unlock() {
    try {
      if (!this.ctx) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        this.ctx = new Audio();
        this.bus = this.ctx.createDynamicsCompressor();
        this.bus.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // Gameplay can continue if audio is unavailable.
    }
  }

  voice(at, length, start, end, level, shape = 'sine', vibrato = 0) {
    const ctx = this.ctx;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(start, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(level, at + .008);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    oscillator.connect(envelope).connect(this.bus);
    if (vibrato) {
      const wingbeat = ctx.createOscillator();
      const depth = ctx.createGain();
      wingbeat.frequency.value = 43;
      depth.gain.value = vibrato;
      wingbeat.connect(depth).connect(oscillator.frequency);
      wingbeat.start(at);
      wingbeat.stop(at + length);
    }
    oscillator.start(at);
    oscillator.stop(at + length + .01);
  }

  play(type) {
    if (this.ctx?.state !== 'running') return;
    const t = this.ctx.currentTime;
    if (t - (this.last[type] ?? -1) < .045) return;
    this.last[type] = t;
    const voice = (...args) => this.voice(...args);
    switch (type) {
      case 'fire':
        voice(t, .075, 640, 175, .048, 'triangle', 34);
        voice(t, .051, 1740, 790, .015, 'sine');
        break;
      case 'hit': voice(t, .065, 240, 110, .042, 'triangle', 29); break;
      case 'defeat':
        voice(t, .14, 179, 61, .105, 'triangle', 54);
        voice(t + .022, .105, 890, 1160, .026);
        break;
      case 'collect':
        voice(t, .12, 1245, 1630, .048);
        voice(t + .017, .105, 1865, 2093, .025);
        break;
      case 'hurt':
        voice(t, .23, 198, 48, .09, 'sawtooth', 38);
        break;
      case 'level':
        [523, 659, 784, 1047].forEach((note, i) => voice(t + i * .069, .24, note, note * 1.008, .063, 'triangle'));
        break;
      case 'wave':
      case 'upgrade':
        [392, 587, 784].forEach((note, i) => voice(t + i * .056, .18, note, note * 1.012, .044, 'triangle', 7));
        break;
      case 'win':
        [523, 659, 784, 1047, 1319].forEach((note, i) => voice(t + i * .085, .43, note, note * 1.006, .072, 'triangle'));
        break;
      case 'loss':
        [262, 208, 131].forEach((note, i) => voice(t + i * .115, .38, note, note * .77, .066, 'triangle', 21));
        break;
    }
  }
}
