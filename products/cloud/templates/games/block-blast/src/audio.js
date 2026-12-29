export class Sound {
  enabled = true;

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      this.context ??= new Audio();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  tone(type, from, to, length, volume, delay = 0) {
    const context = this.context;
    if (!this.enabled || context?.state !== 'running') return;
    const time = context.currentTime + delay;
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + length);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.001, time + length);
    osc.connect(gain).connect(context.destination);
    osc.start(time);
    osc.stop(time + length + 0.01);
  }

  grab() { this.tone('triangle', 310, 510, 0.055, 0.045); }
  reject() { this.tone('triangle', 154, 86, 0.1, 0.08); }

  place({ piece, lines, combo }) {
    this.tone('sine', 184 + piece.cells.length * 17, 72, 0.09, 0.18);
    this.tone('triangle', 635, 410, 0.045, 0.055, 0.012);
    if (!lines) return;
    this.tone('triangle', 138, 37, 0.26, 0.23, 0.025);
    const root = 330 * 2 ** (Math.min(combo - 1, 6) / 12);
    [0, 7, 12, 16, 19, 24].slice(0, Math.min(6, 2 + lines + combo)).forEach((note, i) => {
      const frequency = root * 2 ** (note / 12);
      this.tone('sine', frequency, frequency * 0.994, 0.31, 0.1, 0.055 + 0.042 * i);
      this.tone('triangle', frequency * 2, frequency * 1.98, 0.15, 0.033, 0.055 + 0.042 * i);
    });
  }
}
