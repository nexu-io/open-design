// Wooden tile taps and plucked pantry tunes, synthesized on demand.
export class PantryAudio {
  constructor(enabled) {
    this.enabled = enabled;
  }

  unlock() {
    if (!this.enabled) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.output = this.context.createGain();
        this.output.gain.value = 0.32;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    if (this.output) this.output.gain.setTargetAtTime(this.enabled ? 0.32 : 0, this.context.currentTime, 0.015);
  }

  pluck(note, start, length, volume, shape = 'sine') {
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = shape;
    oscillator.frequency.value = 440 * 2 ** ((note - 69) / 12);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.001, start + length);
    oscillator.connect(gain).connect(this.output);
    oscillator.start(start);
    oscillator.stop(start + length + 0.02);
  }

  play(event, data = {}) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const root = [60, 64, 67, 62, 69, 65, 72][data.id ?? 0];
    if (event === 'step') {
      if (now - (this.lastTap ?? -1) < 0.036) return;
      this.lastTap = now;
      const note = root + [0, 3, 5, 7, 10][(data.length - 1) % 5] + 12;
      this.pluck(note, now, 0.105, 0.15, 'triangle');
      this.pluck(note + 19, now, 0.035, 0.065);
    } else if (event === 'link') {
      [0, 7, 12].forEach((offset, i) => this.pluck(root + offset, now + i * 0.064, 0.31, 0.22, 'triangle'));
    } else if (event === 'win') {
      [60, 64, 67, 72, 76, 79].forEach((note, i) => this.pluck(note, now + 0.23 + i * 0.087, 0.52, 0.21));
      this.pluck(48, now + 0.23, 0.79, 0.18, 'triangle');
    } else if (event === 'undo' || event === 'bump') {
      this.pluck(event === 'undo' ? 57 : 45, now, 0.09, 0.11, 'triangle');
    }
  }
}
