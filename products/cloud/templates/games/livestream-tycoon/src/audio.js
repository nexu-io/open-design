export class BroadcastAudio {
  enabled = true;

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.output = this.context.createDynamicsCompressor();
      this.output.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  voice(time, from, to, length, volume, type = 'sine', position = 0) {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    const pan = ctx.createStereoPanner();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + length);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.001, time + length);
    pan.pan.value = position;
    oscillator.connect(gain).connect(pan).connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + length + 0.01);
  }

  play(kind, combo = 0) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (kind === 'stream') {
      const pitch = 250 * 2 ** ([0, 3, 7, 10, 12][Math.floor(Math.max(0, combo - 1) / 5) % 5] / 12);
      this.voice(now, 112, 49, 0.075, 0.085);
      this.voice(now + 0.006, pitch * 1.9, pitch, 0.08, 0.065, 'triangle', combo % 2 ? -0.23 : 0.23);
      if (combo % 5 === 0) this.voice(now + 0.036, pitch * 3, pitch * 1.5, 0.15, 0.042, 'sine', 0.35);
      return;
    }
    const cues = {
      start: [196, 293.66, 440], collect: [523.25, 659.25, 783.99, 1046.5],
      upgrade: [293.66, 440, 587.33], topic: [369.99, 554.37, 739.99, 1108.73],
      victory: [392, 493.88, 587.33, 783.99, 987.77], gameover: [392, 311.13, 196]
    };
    const notes = cues[kind];
    if (!notes) return;
    const spacing = kind === 'collect' ? 0.046 : 0.082;
    notes.forEach((note, index) => {
      const time = now + spacing * index;
      this.voice(time, note, note * 0.99, 0.22, 0.075, 'triangle', (index % 3 - 1) * 0.27);
      this.voice(time + 0.01, note * 2.01, note * 1.98, 0.1, 0.024);
    });
  }
}
