const PENTATONIC = [523.25, 587.33, 659.25, 783.99, 880];

export class MahjongAudio {
  muted = false;

  unlock() {
    if (this.muted) return;
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      this.context ??= new Context();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The game remains playable on devices without an available audio output.
    }
  }

  tone(at, frequency, duration, volume, type = 'sine', end = frequency) {
    const ctx = this.context;
    const wave = ctx.createOscillator();
    const envelope = ctx.createGain();
    wave.type = type;
    wave.frequency.setValueAtTime(frequency, at);
    wave.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.006);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
    wave.connect(envelope).connect(ctx.destination);
    wave.start(at);
    wave.stop(at + duration + 0.01);
  }

  knock(at, firm = true) {
    this.tone(at, firm ? 480 : 280, 0.046, 0.065, 'triangle', 116);
    this.tone(at + 0.004, firm ? 1750 : 820, 0.028, 0.032, 'sine', 320);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    switch (event.type) {
      case 'select':
      case 'undo':
        this.knock(now);
        break;
      case 'blocked':
      case 'mismatch':
        this.knock(now, false);
        break;
      case 'match': {
        this.knock(now);
        this.knock(now + 0.022);
        const note = PENTATONIC[(event.combo - 1) % PENTATONIC.length];
        this.tone(now + 0.045, note, 0.31, 0.075);
        this.tone(now + 0.075, note * 2, 0.20, 0.026);
        break;
      }
      case 'hint':
        this.tone(now, 880, 0.22, 0.05);
        this.tone(now + 0.08, 1046.5, 0.28, 0.04);
        break;
      case 'shuffle':
      case 'deal':
        for (let i = 0; i < 4; i++) this.knock(now + i * 0.035, i % 2 === 0);
        break;
      case 'win':
        [523.25, 659.25, 783.99, 1046.5].forEach((note, i) => this.tone(now + 0.11 + i * 0.085, note, 0.53, 0.055));
        break;
    }
  }
}
