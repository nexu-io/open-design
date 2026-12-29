export class Sound {
  constructor() {
    this.context = null;
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    try {
      this.context ??= new Context();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  voice(type, start, duration, from, to, gain) {
    const context = this.context;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration * 0.72);
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.exponentialRampToValueAtTime(gain, start + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(envelope).connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.01);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime + 0.005;
    switch (event.type) {
      case 'shot':
        this.voice('triangle', now, 0.15, 186, 89, 0.095);
        this.voice('sine', now, 0.065, 740, 195, 0.045);
        break;
      case 'hit':
        this.voice('triangle', now, 0.082, 410 + event.speed * 9, 105, 0.055);
        break;
      case 'merge': {
        const pitch = 329.63 * 2 ** (Math.min(event.chain - 1, 6) * 3 / 12);
        this.voice('sine', now, 0.24, pitch, pitch * 1.015, 0.12);
        this.voice('triangle', now + 0.035, 0.21, pitch * 1.5, pitch * 1.5, 0.062);
        this.voice('sine', now + 0.069, 0.26, pitch * 2, pitch * 2, 0.058);
        break;
      }
      case 'win':
        [392, 494, 587, 784].forEach((pitch, i) =>
          this.voice('triangle', now + i * 0.091, 0.36, pitch, pitch, 0.078));
        break;
      case 'loss':
        this.voice('sine', now, 0.33, 242, 118, 0.085);
        this.voice('triangle', now + 0.12, 0.3, 154, 87, 0.038);
        break;
    }
  }
}
