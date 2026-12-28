export class MarbleAudio {
  enabled = true;
  lastPin = -1;

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.bus = this.context.createGain();
        this.bus.gain.value = 0.24;
        this.bus.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  partial(frequency, duration, gain, offset = 0, type = 'sine', bend = 1) {
    const at = this.context.currentTime + offset;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(frequency * bend, at + duration);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.linearRampToValueAtTime(gain, at + 0.005);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
    oscillator.connect(envelope).connect(this.bus);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.01);
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running' || event.demo) return;
    const notes = [523.25, 587.33, 659.25, 783.99, 880];
    if (event.kind === 'pin') {
      if (this.context.currentTime - this.lastPin < 0.038) return;
      this.lastPin = this.context.currentTime;
      const pitch = notes[event.row % notes.length] * 2;
      this.partial(pitch, 0.065, Math.min(0.14, event.force / 1100), 0, 'sine', 0.985);
      this.partial(pitch * 2.41, 0.031, 0.035);
    }
    if (event.kind === 'drop') {
      this.partial(185, 0.11, 0.22, 0, 'triangle', 0.44);
      this.partial(910, 0.045, 0.07, 0.018);
    }
    if (event.kind === 'land' && event.combo) {
      this.partial(140, 0.13, 0.18, 0, 'triangle', 0.5);
      this.partial(notes[event.index % 5], 0.18, 0.29);
      if (event.edge) this.partial(1567.98, 0.27, 0.19, 0.065);
    }
    if (event.kind === 'buy' || event.kind === 'achievement' || event.kind === 'victory') {
      const melody = event.kind === 'victory' ? [0, 1, 2, 3, 4] : [0, 2, 4];
      melody.forEach((note, index) => {
        this.partial(notes[note] * 2, 0.32, 0.18, index * 0.075);
        this.partial(notes[note] / 2, 0.2, 0.08, index * 0.075, 'triangle');
      });
    }
  }
}
