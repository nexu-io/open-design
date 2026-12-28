const PITCHES = [392, 440, 494, 523, 587, 659, 698, 784];

export class CubeAudio {
  enabled = true;

  unlock() {
    if (!this.enabled) return;
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      this.context = new Context();
      this.output = this.context.createGain();
      this.output.gain.value = 0.5;
      this.output.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (this.output) this.output.gain.setTargetAtTime(enabled ? 0.5 : 0, this.context.currentTime, 0.012);
  }

  voice(at, frequency, end, volume, duration, type = 'sine') {
    const oscillator = this.context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + duration * 0.55);
    const envelope = this.context.createGain();
    envelope.gain.value = 0.0001;
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.01);
  }

  pick(kind) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const at = this.context.currentTime;
    const pitch = PITCHES[kind];
    this.voice(at, pitch * 0.55, pitch * 0.45, 0.22, 0.1, 'triangle');
    this.voice(at, pitch * 2.71, pitch * 2.61, 0.09, 0.075);
    this.voice(at + 0.035, pitch * 1.52, pitch * 1.52, 0.075, 0.12);
  }

  chord(event, combo = 1) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const root = event === 'loss' ? 330 : event === 'win' ? 523 : 392 * 2 ** ((combo - 1) / 12);
    const notes = event === 'loss' ? [1, 0.84, 0.66] : event === 'win' ? [1, 1.25, 1.5, 2, 2.5] : [1, 1.26, 1.5];
    notes.forEach((ratio, index) => {
      const at = now + index * (event === 'match' ? 0.047 : 0.105);
      const pitch = root * ratio;
      this.voice(at, pitch, pitch * 0.998, 0.16, 0.29, 'triangle');
      this.voice(at, pitch * 2.76, pitch * 2.74, 0.065, 0.18);
    });
  }
}
