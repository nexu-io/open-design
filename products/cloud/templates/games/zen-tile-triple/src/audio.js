export class GardenAudio {
  constructor(muted = false) {
    this.muted = muted;
    this.context = null;
    this.resuming = null;
  }

  unlock() {
    if (this.muted) return;
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return;
    this.context ??= new Audio();
    if (this.context.state === 'suspended' && !this.resuming) {
      this.resuming = this.context.resume().catch(() => {}).finally(() => {
        this.resuming = null;
      });
    }
  }

  strike(hz, offset, duration, volume, material) {
    const ctx = this.context;
    const start = ctx.currentTime + offset;
    const partials = material === 'wood' ? [[1, 1], [2.61, .25]] : [[1, 1], [2.02, .28], [3.94, .12]];
    partials.forEach(([ratio, weight], index) => {
      const oscillator = ctx.createOscillator();
      const envelope = ctx.createGain();
      const decay = duration / (1 + index * .7);
      oscillator.frequency.value = hz * ratio;
      if (material === 'wood') oscillator.frequency.exponentialRampToValueAtTime(hz * ratio * .76, start + decay);
      envelope.gain.setValueAtTime(.0001, start);
      envelope.gain.exponentialRampToValueAtTime(volume * weight, start + .008);
      envelope.gain.exponentialRampToValueAtTime(.0001, start + decay);
      oscillator.connect(envelope).connect(ctx.destination);
      oscillator.start(start);
      oscillator.stop(start + decay + .015);
    });
  }

  play(cue, kind = 0, combo = 1) {
    if (this.muted) return;
    if (this.resuming) {
      this.resuming.then(() => this.play(cue, kind, combo));
      return;
    }
    if (this.context?.state !== 'running') return;
    const pentatonic = [261.63, 293.66, 329.63, 392, 440];
    const root = pentatonic[kind % pentatonic.length];
    switch (cue) {
      case 'pick':
        this.strike(root, 0, .11, .10, 'wood');
        this.strike(root * 1.5, .085, .075, .044, 'wood');
        break;
      case 'blocked':
        this.strike(118, 0, .085, .074, 'wood');
        break;
      case 'match':
        [1, 1.5, 2].forEach((ratio, i) => this.strike(root * ratio * (combo >= 4 ? 2 : 1), .12 + i * .06, .43, .072, 'ceramic'));
        break;
      case 'start':
        [1, 1.25, 1.5].forEach((ratio, i) => this.strike(261.63 * ratio, i * .085, .42, .052, 'ceramic'));
        break;
      case 'win':
        [1, 1.25, 1.5, 2, 2.5].forEach((ratio, i) => this.strike(261.63 * ratio, .32 + i * .09, .62, .06, 'ceramic'));
        break;
      case 'loss':
        [1.5, 1.25, 1].forEach((ratio, i) => this.strike(174.61 * ratio, .12 + i * .13, .34, .07, 'wood'));
        break;
    }
  }
}
