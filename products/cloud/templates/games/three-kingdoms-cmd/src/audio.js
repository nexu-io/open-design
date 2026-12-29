export class BattleAudio {
  muted = false;

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.bus = this.context.createDynamicsCompressor();
        this.bus.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  note(frequency, length, volume, wave, delay = 0, end = frequency) {
    const ctx = this.context;
    const begin = ctx.currentTime + delay;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, begin);
    oscillator.frequency.exponentialRampToValueAtTime(end, begin + length);
    envelope.gain.setValueAtTime(0.0001, begin);
    envelope.gain.exponentialRampToValueAtTime(volume, begin + 0.007);
    envelope.gain.exponentialRampToValueAtTime(0.0001, begin + length);
    oscillator.connect(envelope).connect(this.bus);
    oscillator.start(begin);
    oscillator.stop(begin + length + 0.01);
  }

  drum(weight, delay = 0) {
    this.note(126 * weight, 0.24, 0.12, 'sine', delay, 51 * weight);
    this.note(266 * weight, 0.095, 0.025, 'triangle', delay, 143 * weight);
  }

  pluck(frequency, delay = 0, level = 0.07) {
    this.note(frequency, 0.36, level, 'triangle', delay);
    this.note(frequency * 2.005, 0.16, level * 0.22, 'sine', delay);
    this.note(frequency * 3.012, 0.08, level * 0.10, 'sine', delay);
  }

  gong(frequency, volume) {
    [1, 1.47, 1.88, 2.63].forEach((ratio, i) => {
      this.note(frequency * ratio, 0.9 - i * 0.14, volume / (i + 1), 'sine', 0, frequency * ratio * 0.97);
    });
  }

  play(cue) {
    if (!this.context || this.context.state !== 'running' || this.muted) return;
    switch (cue) {
      case 'start':
        this.drum(1);
        [196, 293.66, 329.63, 392].forEach((pitch, i) => this.pluck(pitch, i * 0.10));
        break;
      case 'cavalry':
        this.drum(1.25);
        this.drum(1.06, 0.10);
        break;
      case 'archers':
        this.pluck(440);
        this.note(805, 0.15, 0.022, 'triangle', 0, 230);
        break;
      case 'siege':
        this.drum(0.83);
        this.gong(146.83, 0.032);
        break;
      case 'guan':
        this.drum(0.88);
        this.gong(293.66, 0.092);
        this.note(548, 0.28, 0.035, 'triangle', 0, 92);
        break;
      case 'zhao':
        [329.63, 440, 587.33].forEach((pitch, i) => this.pluck(pitch, i * 0.062));
        break;
      case 'gate':
        if (this.context.currentTime - (this.lastGate ?? -1) < 0.14) break;
        this.lastGate = this.context.currentTime;
        this.note(91, 0.16, 0.043, 'triangle', 0, 36);
        break;
      case 'victory':
        this.gong(196, 0.075);
        [293.66, 329.63, 392, 587.33].forEach((pitch, i) => this.pluck(pitch, i * 0.14, 0.085));
        break;
      case 'gameover':
        this.gong(98, 0.078);
        [293.66, 220, 196].forEach((pitch, i) => this.pluck(pitch, i * 0.18));
        break;
      default:
        break;
    }
  }
}
