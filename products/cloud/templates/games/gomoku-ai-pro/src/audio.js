export class TableAudio {
  enabled = true;
  context = null;

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    this.context ??= new AudioContext();
    if (this.context.state === 'suspended') return this.context.resume().catch(() => {});
  }

  partial(time, frequency, decay, volume, type = 'sine', end = frequency) {
    const ctx = this.context;
    const wave = ctx.createOscillator();
    const envelope = ctx.createGain();
    wave.type = type;
    wave.frequency.setValueAtTime(frequency, time);
    wave.frequency.exponentialRampToValueAtTime(end, time + decay);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.004);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + decay);
    wave.connect(envelope).connect(ctx.destination);
    wave.start(time);
    wave.stop(time + decay + 0.01);
  }

  sound(kind) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    if (kind === 'dark' || kind === 'light') {
      // A short stone click excites two lower board resonances.
      const pitch = kind === 'dark' ? 210 : 278;
      this.partial(t, pitch * 6.7, 0.029, 0.052, 'triangle', pitch * 4);
      this.partial(t, pitch, 0.13, 0.15, 'sine', pitch * 0.72);
      this.partial(t + 0.013, pitch * 2.38, 0.071, 0.045, 'sine', pitch * 1.87);
      return;
    }
    const notes = {
      start: [293.66, 440],
      combo: [440, 587.33, 659.25],
      win: [293.66, 440, 587.33, 739.99],
      loss: [392, 329.63, 293.66],
      draw: [293.66, 392, 293.66],
    }[kind];
    notes?.forEach((note, i) => {
      const at = t + 0.045 + i * 0.115;
      this.partial(at, note, 0.42, 0.085, 'triangle');
      this.partial(at, note * 2.01, 0.17, 0.021);
    });
  }
}
