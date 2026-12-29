const SEMITONES = { D: 2, F: 5, G: 7, A: 9, C: 0 };

function pitch(note, octave) {
  return 440 * 2 ** ((12 * (octave + 1) + SEMITONES[note] - 69) / 12);
}

export class PrismAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      this.ctx = new Audio();
      this.bus = this.ctx.createGain();
      this.bus.gain.value = 0.47;
      this.bus.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.bus) this.bus.gain.setTargetAtTime(muted ? 0 : 0.47, this.ctx.currentTime, 0.014);
  }

  // A short fundamental and a brighter partial mimic struck glass.
  strike(frequency, delay, duration, strength, sweep = 1) {
    const t = this.ctx.currentTime + delay;
    for (const [ratio, gain, type] of [[1, strength, 'triangle'], [2.73, strength * 0.19, 'sine']]) {
      const oscillator = this.ctx.createOscillator();
      const envelope = this.ctx.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency * ratio, t);
      oscillator.frequency.exponentialRampToValueAtTime(frequency * ratio * sweep, t + duration * 0.82);
      envelope.gain.setValueAtTime(0.0001, t);
      envelope.gain.exponentialRampToValueAtTime(gain, t + 0.008);
      envelope.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      oscillator.connect(envelope).connect(this.bus);
      oscillator.start(t);
      oscillator.stop(t + duration + 0.01);
    }
  }

  play(events) {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    for (const event of events) {
      switch (event.type) {
        case 'start':
          this.melody([['D', 4], ['A', 4], ['C', 5], ['F', 5]], 0.055, 0.14);
          break;
        case 'move': this.strike(204, 0, 0.045, 0.028, 0.84); break;
        case 'rotate': this.strike(403, 0, 0.082, 0.058, 1.27); break;
        case 'lock': this.strike(event.hard ? 142 : 110, 0, 0.11, event.hard ? 0.14 : 0.08, 0.38); break;
        case 'clear': {
          const count = event.cleared.length;
          const chord = [['D', 5], ['F', 5], ['A', 5], ['C', 6], ['D', 6]];
          this.melody(chord.slice(0, count + 1), 0.045, 0.2, Math.min(event.combo - 1, 5));
          break;
        }
        case 'victory':
          this.melody([['F', 4], ['A', 4], ['D', 5], ['F', 5]], 0.075, 0.33, 0, 0.32);
          break;
        case 'gameover':
          this.melody([['A', 4], ['F', 4], ['D', 3]], 0.105, 0.31);
          break;
      }
    }
  }

  melody(notes, spacing, duration, transpose = 0, offset = 0) {
    notes.forEach(([note, octave], index) => {
      this.strike(pitch(note, octave) * 2 ** (transpose / 12), offset + index * spacing, duration, 0.105);
    });
  }
}
