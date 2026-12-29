export class VaultAudio {
  constructor() {
    this.enabled = true;
    this.context = null;
  }

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.bus = this.context.createDynamicsCompressor();
      this.bus.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  bell(at, frequency, duration, volume, type = 'sine', bend = 1) {
    const { context, bus } = this;
    const partial = context.createOscillator();
    const envelope = context.createGain();
    partial.type = type;
    partial.frequency.setValueAtTime(frequency, at);
    partial.frequency.exponentialRampToValueAtTime(frequency * bend, at + duration);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    partial.connect(envelope).connect(bus);
    partial.start(at);
    partial.stop(at + duration + 0.01);
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const t = this.context.currentTime + 0.012;
    const bell = (...args) => this.bell(...args);
    if (event.type === 'swap') {
      bell(t, 240, 0.09, 0.074, 'triangle', 1.4);
    } else if (event.type === 'reject') {
      bell(t, 170, 0.17, 0.086, 'triangle', 0.61);
    } else if (event.type === 'clear') {
      const chord = [392, 493.88, 587.33, 783.99];
      const lift = 2 ** (Math.min(6, event.combo - 1) / 12);
      chord.forEach((note, i) => {
        const at = t + i * 0.036;
        bell(at, note * lift, 0.32, 0.076);
        bell(at, note * lift * 2.76, 0.10, 0.028);
      });
      if (event.strikes.length) bell(t, 106, 0.28, 0.14, 'triangle', 0.56);
      if (event.detonated) {
        bell(t, 63, 0.45, 0.23, 'triangle', 0.55);
        bell(t + 0.055, 173, 0.24, 0.08, 'square', 0.64);
      }
    } else if (event.type === 'victory') {
      [293.66, 369.99, 440, 587.33, 739.99].forEach((note, i) => {
        bell(t + i * 0.115, note, 0.71, 0.11, 'triangle');
        bell(t + i * 0.115, note * 2, 0.38, 0.044);
      });
    } else if (event.type === 'gameover') {
      [261.63, 207.65, 146.83].forEach((note, i) => bell(t + i * 0.14, note, 0.53, 0.094, 'triangle', 0.88));
    }
  }
}
