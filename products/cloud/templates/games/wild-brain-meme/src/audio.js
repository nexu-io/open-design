export class PuzzleAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = .32;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    this.unlock();
    if (this.output) this.output.gain.value = this.enabled ? .32 : 0;
    return this.enabled;
  }

  pluck(at, frequency, duration, wave = 'sine', bend = 1, volume = .23) {
    const c = this.context;
    const osc = c.createOscillator();
    const env = c.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(frequency, at);
    osc.frequency.exponentialRampToValueAtTime(frequency * bend, at + duration * .76);
    env.gain.setValueAtTime(.001, at);
    env.gain.exponentialRampToValueAtTime(volume, at + .014);
    env.gain.exponentialRampToValueAtTime(.001, at + duration);
    osc.connect(env);
    env.connect(this.output);
    osc.start(at);
    osc.stop(at + duration + .02);
  }

  play(type, combo = 1) {
    if (!this.enabled || !this.context || this.context.state === 'closed') return;
    const t = this.context.currentTime + .012;
    switch (type) {
      case 'start':
        this.pluck(t, 294, .19, 'triangle', 1.34);
        this.pluck(t + .11, 440, .22, 'triangle', 1.12);
        break;
      case 'hint':
        this.pluck(t, 587, .19, 'sine', 1.04);
        this.pluck(t + .08, 880, .21, 'sine', .97, .14);
        break;
      case 'miss':
        this.pluck(t, 220, .22, 'triangle', .48);
        this.pluck(t + .05, 110, .20, 'sawtooth', .69, .055);
        break;
      case 'match': {
        const pitch = 392 * 2 ** ((combo - 1) / 6);
        this.pluck(t, pitch, .18, 'triangle', 1.26);
        this.pluck(t + .075, pitch * 1.5, .22, 'sine', 1.05);
        break;
      }
      case 'win':
        this.pluck(t, 164, .23, 'triangle', 2.1);
        [392, 523.25, 659.25, 783.99].forEach((pitch, i) => {
          this.pluck(t + .08 + i * .075, pitch, .33, i % 2 ? 'sine' : 'triangle', .99, .18);
        });
        this.pluck(t + .31, 261.63, .32, 'triangle', .994, .16);
        break;
    }
  }
}
