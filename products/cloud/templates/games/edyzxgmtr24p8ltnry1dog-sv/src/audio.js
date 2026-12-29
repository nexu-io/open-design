const ROOTS = [130.81, 146.83, 164.81, 196, 220];
const PARTIALS = [1, 2, 3.01, 4.12];

export class FusionAudio {
  constructor() {
    this.enabled = true;
    this.lastFusion = -Infinity;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || !this.enabled) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = 0.58;
        const compressor = this.context.createDynamicsCompressor();
        this.output.connect(compressor).connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Leave the playfield usable when audio is unavailable.
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.output) this.output.gain.setTargetAtTime(this.enabled ? 0.58 : 0, this.context.currentTime, 0.025);
    return this.enabled;
  }

  chime(frequency, when, duration, strength, slide = 1) {
    PARTIALS.forEach((ratio, i) => {
      const oscillator = this.context.createOscillator();
      const gain = this.context.createGain();
      oscillator.frequency.setValueAtTime(frequency * ratio, when);
      oscillator.frequency.exponentialRampToValueAtTime(frequency * ratio * slide, when + duration * 0.52);
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(strength / (i + 1) ** 1.8, when + 0.018 + i * 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + duration / (1 + i * 0.23));
      oscillator.connect(gain).connect(this.output);
      oscillator.start(when);
      oscillator.stop(when + duration);
    });
  }

  play({ type, tone = 0, combo = 1 }) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const root = ROOTS[tone];
    if (type === 'grab') this.chime(root * 0.5, now, 0.25, 0.04, 1.2);
    if (type === 'fusion' && now - this.lastFusion > 0.05) {
      this.lastFusion = now;
      this.chime(root * (combo > 2 ? 2 : 1), now, 0.68, 0.13, 0.994);
      this.chime(root * 3, now + 0.035, 0.38, 0.035, 0.997);
    }
    if (type === 'victory') {
      [0, 2, 3, 4].forEach((note, i) => this.chime(ROOTS[note] * 2, now + i * 0.09, 0.72, 0.09));
    }
    if (type === 'gameover') this.chime(root, now, 0.72, 0.08, 0.73);
  }
}
