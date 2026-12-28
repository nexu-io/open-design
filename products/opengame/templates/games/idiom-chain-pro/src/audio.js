// A plucked qin-like string with a short wooden bridge resonance.
export class InkAudio {
  enabled = true;
  context = null;

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      this.context ??= new Audio();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch { /* Play remains available on devices without audio output. */ }
  }

  pluck(pitch, offset, level) {
    const audio = this.context;
    const start = audio.currentTime + offset;
    const base = 220 * 2 ** (pitch / 12);
    const partials = [[1, .78, .58], [2, .25, .30], [3.01, .12, .19], [4.74, .045, .09]];
    for (const [harmonic, gain, length] of partials) {
      const string = audio.createOscillator();
      const envelope = audio.createGain();
      string.frequency.setValueAtTime(base * harmonic * 1.015, start);
      string.frequency.exponentialRampToValueAtTime(base * harmonic, start + .065);
      envelope.gain.setValueAtTime(.0001, start);
      envelope.gain.exponentialRampToValueAtTime(level * gain, start + .009);
      envelope.gain.exponentialRampToValueAtTime(.0001, start + length);
      string.connect(envelope).connect(audio.destination);
      string.start(start);
      string.stop(start + length + .02);
    }
  }

  play(kind, combo = 1, completed = false) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const scale = [0, 3, 5, 7, 10, 12, 15];
    const note = scale[(combo - 1) % scale.length];
    if (kind === 'ink') {
      this.pluck(note, 0, .065);
      if (completed) this.pluck(note + 12, .08, .032);
    } else if (kind === 'miss') {
      this.pluck(-19, 0, .058);
      this.pluck(-21, .048, .034);
    } else {
      const phrase = kind === 'win' ? [0, 5, 7, 12, 15] : kind === 'loss' ? [5, 3, -2] : [0, 7, 12];
      phrase.forEach((pitch, index) => this.pluck(pitch, index * .09, .047));
    }
  }
}
