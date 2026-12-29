// Soft paw taps, a struck toy glockenspiel, and a descending rubbery bell.
export class ToyAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    this.context ??= new Audio();
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  note(hz, end, t, length, type, gain) {
    const ctx = this.context;
    const osc = ctx.createOscillator();
    const envelope = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(hz, t);
    osc.frequency.exponentialRampToValueAtTime(end, t + length);
    envelope.gain.setValueAtTime(.001, t);
    envelope.gain.exponentialRampToValueAtTime(gain, t + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, t + length);
    osc.connect(envelope).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + length + .015);
  }

  play(kind, value = 0) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime + .012;
    const chime = (notes, spacing, voice = 'sine') => notes.forEach((hz, index) => {
      const time = now + index * spacing;
      this.note(hz, hz * .995, time, .23, voice, .072);
      this.note(hz * 2.76, hz * 2.70, time, .085, 'sine', .025);
    });
    if (kind === 'pick') {
      const pitch = 330 + (value % 7) * 31;
      this.note(pitch * 1.42, pitch * .79, now, .10, 'sine', .14);
      this.note(pitch * .62, pitch * .31, now, .093, 'triangle', .085);
    }
    if (kind === 'match') {
      const root = 523.25 * 2 ** (Math.min(4, value - 1) / 12);
      chime([root, root * 1.25, root * 1.5], .055);
    }
    if (kind === 'undo') this.note(740, 334, now, .19, 'sine', .11);
    if (kind === 'shuffle') {
      for (let i = 0; i < 5; i++) this.note(570 - i * 49, 210 + i * 32, now + i * .036, .09, 'triangle', .046);
    }
    if (kind === 'magnet') this.note(230, 865, now, .24, 'sine', .084);
    if (kind === 'start') chime([392, 587.33], .07);
    if (kind === 'victory') chime([523.25, 659.25, 783.99, 1046.5], .11, 'triangle');
    if (kind === 'gameover') chime([392, 329.63, 261.63], .11);
  }
}
