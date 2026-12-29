export class PrismAudio {
  constructor() {
    this.enabled = false;
    this.context = null;
    this.lastNote = -Infinity;
    this.index = 0;
  }

  async toggle() {
    if (this.enabled) {
      this.output.gain.setTargetAtTime(0, this.context.currentTime, 0.025);
      this.enabled = false;
      return false;
    }
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return false;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = 0;
        this.output.connect(this.context.destination);
      }
      await this.context.resume();
      this.enabled = this.context.state === 'running';
      if (this.enabled) this.output.gain.setTargetAtTime(0.3, this.context.currentTime, 0.035);
    } catch {
      this.enabled = false;
    }
    return this.enabled;
  }

  tone(frequency, time, duration, volume, bend) {
    const { context } = this;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + 0.055);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    gain.connect(this.output);

    // Unevenly tuned partials mimic light passing through a struck glass prism.
    [1, 2.018, 3.91].forEach((ratio, index) => {
      const oscillator = context.createOscillator();
      const weight = context.createGain();
      weight.gain.value = [1, 0.22, 0.055][index];
      oscillator.frequency.setValueAtTime(frequency * ratio, time);
      oscillator.frequency.exponentialRampToValueAtTime(frequency * ratio * bend, time + duration * 0.74);
      oscillator.connect(weight).connect(gain);
      oscillator.start(time);
      oscillator.stop(time + duration + 0.025);
      oscillator.onended = () => {
        oscillator.disconnect();
        weight.disconnect();
        if (index === 2) gain.disconnect();
      };
    });
  }

  draw(level, height, release = false) {
    if (!this.enabled || this.context.state !== 'running') return;
    const now = this.context.currentTime;
    if (!release && now - this.lastNote < 0.085) return;
    if (release && now - this.lastNote < 0.035) return;
    this.lastNote = now;
    const notes = level.notes;
    const degree = Math.max(0, Math.min(4, Math.floor((1 - height) * 5)));
    const pitch = 220 * 2 ** ((notes[degree] + (this.index++ % 4 === 0 ? 12 : 0)) / 12);
    this.tone(pitch, now, release ? 0.58 : 0.24, release ? 0.28 : 0.16, release ? 0.985 : 1.015);
    if (release) this.tone(pitch * 1.5, now + 0.07, 0.66, 0.14, 0.98);
  }
}
