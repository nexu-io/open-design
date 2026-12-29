// Short FM cabinet tones with a sliding drop impact and harmonized row-clear phrases.
const midi = note => 440 * 2 ** ((note - 69) / 12);

export class CabinetAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.ctx) {
      try {
        this.ctx = new Audio();
      } catch {
        return;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.48;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  mute(value) {
    this.muted = value;
    if (this.ctx) this.master.gain.setTargetAtTime(value ? 0 : 0.48, this.ctx.currentTime, 0.015);
  }

  voice(note, at, length, volume, slide = note, color = 0.3) {
    const ctx = this.ctx;
    const carrier = ctx.createOscillator();
    const modulator = ctx.createOscillator();
    const index = ctx.createGain();
    const envelope = ctx.createGain();
    carrier.frequency.setValueAtTime(midi(note), at);
    carrier.frequency.exponentialRampToValueAtTime(midi(slide), at + length);
    modulator.frequency.setValueAtTime(midi(note) * 2, at);
    modulator.frequency.exponentialRampToValueAtTime(midi(slide) * 2, at + length);
    index.gain.setValueAtTime(midi(note) * color, at);
    index.gain.exponentialRampToValueAtTime(1, at + length);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    modulator.connect(index).connect(carrier.frequency);
    carrier.connect(envelope).connect(this.master);
    for (const oscillator of [carrier, modulator]) {
      oscillator.start(at);
      oscillator.stop(at + length + 0.01);
    }
  }

  phrase(notes, at, spacing, length, volume) {
    notes.forEach((note, i) => this.voice(note, at + i * spacing, length, volume));
  }

  play(event) {
    if (this.muted || !this.ctx || this.ctx.state === 'closed') return;
    const at = this.ctx.currentTime;
    if (event.type === 'shift') this.voice(76, at, 0.035, 0.042, 69, 0.65);
    if (event.type === 'rotate') this.voice(69, at, 0.082, 0.095, 83, 0.8);
    if (event.type === 'lock') this.voice(52, at, 0.075, 0.11, 37, 0.7);
    if (event.type === 'drop') this.voice(63, at, 0.13, 0.21, 32, 2.1);
    if (event.type === 'start') this.phrase([57, 64, 69, 71], at, 0.066, 0.18, 0.15);
    if (event.type === 'gameover') this.phrase([62, 58, 53, 43], at, 0.10, 0.28, 0.16);
    if (event.type === 'victory') this.phrase([69, 76, 81, 85], at + 0.38, 0.076, 0.29, 0.13);
    if (event.type === 'clear') {
      const lift = Math.min(event.combo - 1, 4) * 2;
      const notes = event.count >= 4 ? [55, 62, 67, 71, 74, 79] : [62, 69, 74].slice(0, event.count + 1);
      this.phrase(notes.map(note => note + lift), at, 0.058, 0.19, 0.16);
      if (event.count >= 4) this.voice(43, at, 0.34, 0.22, 39, 1.1);
    }
  }
}
