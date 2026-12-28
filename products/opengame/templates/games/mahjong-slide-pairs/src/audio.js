// Porcelain knocks use short, inharmonic resonances. Matches answer with a plucked pentatonic motif.
export class MahjongAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  strike(at, tone, length, volume, type = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(tone, at);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .004);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    oscillator.connect(envelope).connect(this.context.destination);
    oscillator.start(at);
    oscillator.stop(at + length + .01);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  play(cue, combo = 1) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const at = this.context.currentTime;
    if (cue === 'slide' || cue === 'blocked') {
      const pitch = cue === 'slide' ? 590 : 345;
      [[1, .09, .10], [2.76, .045, .038], [4.19, .029, .021]].forEach(([partial, length, volume]) => {
        this.strike(at, pitch * partial, length, volume);
      });
      return;
    }
    const notes = {
      pair: [0, 7, 12],
      win: [0, 2, 7, 9, 12, 16],
      loss: [7, 4, 0],
      start: [0, 7],
    }[cue];
    if (!notes) return;
    const base = 392 * 2 ** (Math.min(combo - 1, 4) * 2 / 12);
    notes.forEach((note, index) => {
      const time = at + index * (cue === 'win' ? .09 : .058);
      const pitch = base * 2 ** (note / 12);
      this.strike(time, pitch, .24, .083, 'triangle');
      this.strike(time, pitch * 3.01, .085, .031);
    });
  }
}
