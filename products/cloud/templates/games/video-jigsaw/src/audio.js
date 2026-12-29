export class PuzzleAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock(cue) {
    const AudioContext = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioContext || this.muted) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === 'suspended') {
        this.context.resume().then(() => { if (cue) this.cue(cue); }).catch(() => {});
      } else if (cue) this.cue(cue);
    } catch {
      this.context = null;
    }
  }

  cue(type, combo = 1) {
    const ctx = this.context;
    if (!ctx || ctx.state !== 'running' || this.muted) return;
    const t = ctx.currentTime;
    const root = 327 * 2 ** (Math.min(combo - 1, 6) / 12);
    if (type === 'match') {
      this.tone(root * 1.9, root * 1.5, t, .12, .16);
      this.tone(root * 3.04, root * 3, t + .045, .38, .065);
    } else if (type === 'miss') {
      this.tone(164, 79, t, .17, .13, 'triangle');
    } else if (type === 'win') {
      [262, 392, 494, 587].forEach((note, i) => {
        this.tone(note, note, t + .09 * i, .63, .1);
        this.tone(note * 2.01, note * 2, t + .11 * i, .43, .04);
      });
    } else if (type === 'loss') {
      this.tone(226, 142, t, .26, .1);
      this.tone(142, 103, t + .16, .42, .09);
    } else {
      this.tone(480, 610, t, .19, .07);
      this.tone(780, 784, t + .07, .26, .045);
    }
  }

  tone(from, to, at, duration, volume, shape = 'sine') {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .017);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    oscillator.connect(envelope).connect(ctx.destination);
    oscillator.start(at);
    oscillator.stop(at + duration + .01);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
  }
}
