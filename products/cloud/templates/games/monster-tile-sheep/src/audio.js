// The animals use the notes of a G-major field-call. Boss hits add a woody low drum.
const CALLS = [392, 440, 493.88, 587.33, 659.25, 783.99, 880];

export class BattleAudio {
  constructor() {
    this.enabled = false;
    this.context = null;
  }

  async unlock() {
    if (!this.enabled) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    try {
      if (!this.context) {
        this.context = new Context();
        this.output = this.context.createGain();
        this.output.gain.value = .52;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') await this.context.resume();
      this.output.gain.value = this.enabled ? .52 : 0;
    } catch {
      // Embedded previews can refuse audio until a user gesture.
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.output) this.output.gain.value = this.enabled ? .52 : 0;
    return this.enabled;
  }

  voice(type, from, to, volume, length, offset = 0) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const at = this.context.currentTime + offset;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .008);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(at);
    oscillator.stop(at + length + .015);
  }

  pick(kind, count) {
    const note = CALLS[kind] * (count === 1 ? 1.12 : 1);
    this.voice('triangle', note * 1.08, note, .17, .11);
    this.voice('sine', note * 2.04, note * 1.97, .062, .065, .009);
  }

  blocked() {
    this.voice('triangle', 172, 102, .09, .09);
  }

  charge(kind, combo) {
    const base = CALLS[kind];
    [1, 1.25, 1.5 + (combo - 1) / 12].forEach((part, index) => {
      const note = base * part;
      this.voice('sine', note * .97, note, .15, .22, index * .052);
      this.voice('triangle', note * 2.02, note * 2, .035, .12, index * .052);
    });
  }

  strike(combo) {
    this.voice('sine', 148 + combo * 9, 46, .36, .24);
    this.voice('triangle', 215, 64, .12, .17, .012);
    this.voice('sine', 1020 + 98 * combo, 740, .062, .17, .043);
  }

  outcome(phase) {
    if (phase === 'win') {
      [392, 493.88, 587.33, 783.99].forEach((note, index) => {
        this.voice('triangle', note, note * .996, .14, .42, .11 * index);
      });
    } else {
      [293.66, 246.94, 174.61].forEach((note, index) => {
        this.voice('sine', note * 1.06, note, .15, .28, .14 * index);
      });
    }
  }
}
