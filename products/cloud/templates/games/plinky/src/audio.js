// Short, inharmonic pairs approximate a marble striking a metal peg.
const SCALE = [0, 2, 4, 7, 9];

export class MarbleAudio {
  constructor(enabled = true) {
    this.enabled = enabled;
    this.lastPeg = -1;
  }

  unlock() {
    if (!this.enabled) return;
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Context) return;
    try {
      if (!this.context) {
        this.context = new Context();
        this.output = this.context.createDynamicsCompressor();
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      return;
    }
  }

  partial(time, frequency, tail, volume, type = 'sine', end = frequency) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + tail);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.006);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + tail);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + tail + 0.01);
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    switch (event.type) {
      case 'drop':
        this.partial(now, 540, 0.09, 0.075, 'triangle', 192);
        break;
      case 'peg': {
        if (now - this.lastPeg < 0.044) return;
        this.lastPeg = now;
        const pitch = 555 * 2 ** ((SCALE[event.row % SCALE.length] + (event.x / 720 - 0.5) * 3) / 12);
        const strength = Math.min(0.095, event.power / 3500);
        this.partial(now, pitch, 0.11, strength);
        this.partial(now, pitch * 2.72, 0.045, strength * 0.36);
        break;
      }
      case 'land': {
        const pitch = 330 * 2 ** (SCALE[event.slot % SCALE.length] / 12);
        this.partial(now, 122, 0.16, 0.09, 'triangle', 66);
        this.partial(now + 0.027, pitch, 0.29, 0.095, 'triangle');
        this.partial(now + 0.051, pitch * 1.5, 0.27, 0.05);
        if (event.combo || event.jackpot) this.partial(now + 0.105, pitch * 2, 0.38, 0.07);
        break;
      }
      case 'buy':
      case 'victory': {
        const notes = event.type === 'buy' ? [1, 1.5, 2] : [1, 1.25, 1.5, 2, 2.5];
        notes.forEach((ratio, i) => this.partial(now + i * 0.074, 392 * ratio, 0.34, 0.082, 'triangle'));
        break;
      }
      case 'timeout':
        this.partial(now, 224, 0.42, 0.1, 'triangle', 95);
        break;
    }
  }
}
