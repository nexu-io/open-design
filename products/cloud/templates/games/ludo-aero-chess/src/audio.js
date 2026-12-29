export class FlightAudio {
  constructor() {
    this.context = null;
    this.muted = false;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || this.muted) return;
    try {
      this.context ??= new Audio();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Silent play remains available if the device cannot open audio.
    }
  }

  tone(at, from, to, duration, volume, shape = 'sine') {
    const ctx = this.context;
    const wave = ctx.createOscillator();
    const envelope = ctx.createGain();
    wave.type = shape;
    wave.frequency.setValueAtTime(from, at);
    wave.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
    wave.connect(envelope).connect(ctx.destination);
    wave.start(at);
    wave.stop(at + duration + 0.012);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (event.type === 'roll') {
      for (let i = 0; i < 5; i++) this.tone(now + i * 0.046 + i * i * 0.004,
        270 + Math.random() * 180, 80 + Math.random() * 80, 0.042, 0.055, 'triangle');
    } else if (event.type === 'hop') {
      this.tone(now, 570, 380, 0.042, 0.028);
    } else if (event.type === 'land') {
      if (event.bumps) {
        this.tone(now, 155, 43, 0.18, 0.11, 'triangle');
        this.tone(now + 0.055, 420, 160, 0.13, 0.045);
      }
      if (event.jump || event.launch) {
        this.tone(now, 160, 510, 0.27, 0.048, 'triangle');
        this.tone(now + 0.04, 290, 960, 0.23, 0.037);
      }
      if (event.arrived) this.chime(now, [523, 659, 784]);
      if (!event.label) this.tone(now, 330, 225, 0.08, 0.035);
    } else {
      this.chime(now + 0.15, event.type === 'win' ? [392, 523, 659, 784, 1047] : [523, 440, 349]);
    }
  }

  chime(now, notes) {
    notes.forEach((note, index) => this.tone(now + index * 0.095, note, note * 0.997, 0.29, 0.045, 'triangle'));
  }
}
