const PENTATONIC = [0, 2, 4, 7, 9];

export class GardenAudio {
  context = null;
  muted = false;

  unlock() {
    if (this.muted || !globalThis.AudioContext) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  mallet(hertz, when, length, volume, kind = 'sine') {
    const { context } = this;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = kind;
    oscillator.frequency.setValueAtTime(hertz, when);
    envelope.gain.setValueAtTime(0.0001, when);
    envelope.gain.exponentialRampToValueAtTime(volume, when + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, when + length);
    oscillator.connect(envelope).connect(context.destination);
    oscillator.start(when);
    oscillator.stop(when + length);
  }

  play(type, combo = 1) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (type === 'drop' || type === 'blocked') {
      const pitch = type === 'drop' ? 146.8 : 94;
      this.mallet(pitch, now, 0.11, 0.095, 'triangle');
      this.mallet(pitch * 2.7, now, 0.045, 0.025);
    } else if (type === 'merge') {
      const step = Math.min(combo - 1, 9);
      const pitch = 392 * 2 ** ((PENTATONIC[step % 5] + 12 * Math.floor(step / 5)) / 12);
      this.mallet(pitch, now, 0.26, 0.105, 'triangle');
      this.mallet(pitch * 2.01, now + 0.026, 0.17, 0.047);
      this.mallet(pitch * 3.97, now + 0.033, 0.095, 0.018);
    } else if (type === 'win' || type === 'start') {
      const notes = type === 'win' ? [392, 493.9, 587.3, 784] : [293.7, 392];
      notes.forEach((pitch, index) => this.mallet(pitch, now + index * 0.11, 0.38, 0.077, 'triangle'));
    } else if (type === 'loss') {
      this.mallet(293.7, now, 0.27, 0.07, 'triangle');
      this.mallet(220, now + 0.12, 0.36, 0.063);
    }
  }
}
