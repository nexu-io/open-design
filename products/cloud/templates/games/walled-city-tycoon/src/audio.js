// Bamboo taps and plucked strings use short, inharmonic partials.
export class CourtyardAudio {
  muted = false;

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      this.context ??= new Audio();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  pluck(freq, at, length, volume, material = 'string') {
    const ctx = this.context;
    const ratios = material === 'wood' ? [1, 2.76, 4.11] : [1, 2.01, 3.98];
    ratios.forEach((ratio, index) => {
      const oscillator = ctx.createOscillator();
      const envelope = ctx.createGain();
      oscillator.frequency.setValueAtTime(freq * ratio, at);
      oscillator.frequency.exponentialRampToValueAtTime(freq * ratio * .985, at + length);
      envelope.gain.setValueAtTime(.0001, at);
      envelope.gain.exponentialRampToValueAtTime(volume / (1 + 2 * index), at + .009);
      envelope.gain.exponentialRampToValueAtTime(.0001, at + length / (1 + index * .36));
      oscillator.connect(envelope).connect(ctx.destination);
      oscillator.start(at);
      oscillator.stop(at + length);
    });
  }

  cue(kind, combo = 1) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime + .012;
    const motifs = {
      start: [196, 293.66, 392], collect: [392, 587.33, 659.25, 783.99].slice(0, Math.max(1, combo)),
      upgrade: [293.66, 392, 493.88], hire: [329.63, 293.66, 440],
      expand: [146.83, 196, 293.66, 392], win: [293.66, 392, 493.88, 587.33, 783.99],
      loss: [392, 293.66, 196],
    };
    const notes = motifs[kind] ?? [];
    if (notes.length) this.pluck(kind === 'expand' ? 153 : 610, now, .11, .044, 'wood');
    notes.forEach((note, index) => this.pluck(note, now + index * (kind === 'collect' ? .045 : .092), .32, .035));
  }
}
