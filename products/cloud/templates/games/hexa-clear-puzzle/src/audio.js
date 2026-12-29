export class CrystalAudio {
  muted = false;

  unlock() {
    if (this.muted) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The game still works when audio is unavailable.
    }
  }

  strike(note, when, duration, strength, glass = 2.76) {
    const ctx = this.context;
    const frequency = 440 * 2 ** ((note - 69) / 12);
    for (const [ratio, volume, decay] of [[1, 1, 1], [glass, .28, .43], [4.13, .11, .24]]) {
      const oscillator = ctx.createOscillator();
      const envelope = ctx.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency * ratio;
      envelope.gain.setValueAtTime(.0001, when);
      envelope.gain.exponentialRampToValueAtTime(strength * volume, when + .005);
      envelope.gain.exponentialRampToValueAtTime(.0001, when + duration * decay);
      oscillator.connect(envelope).connect(ctx.destination);
      oscillator.start(when);
      oscillator.stop(when + duration * decay + .012);
    }
  }

  play(event, move) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    if (event === 'place') {
      const note = 55 + (move.q - move.r + 20) % 7;
      this.strike(note, t, .12, .11, 2.14);
      this.strike(note + 12, t + .021, .08, .033);
    } else if (event === 'clear') {
      const root = 65 + Math.min(5, move.combo - 1) * 2;
      [0, 4, 7, 12, 16, 19].slice(0, 3 + move.lines.length).forEach((offset, i) =>
        this.strike(root + offset, t + .037 * i, .48, .085));
      this.strike(root - 17, t, .25, .10, 2);
    } else if (event === 'win') {
      [60, 67, 72, 76, 79, 84].forEach((note, i) => this.strike(note, t + i * .058, .65, .09));
    } else if (event === 'loss') {
      [63, 58, 51].forEach((note, i) => this.strike(note, t + i * .087, .3, .06));
    } else {
      this.strike(67, t, .19, .055);
      this.strike(74, t + .048, .23, .046);
    }
  }
}
