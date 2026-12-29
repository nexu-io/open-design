export class CatAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!this.enabled || !Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.output = this.context.createGain();
      this.output.gain.value = 0.45;
      this.output.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (this.output) this.output.gain.setTargetAtTime(enabled ? 0.45 : 0, this.context.currentTime, 0.025);
    if (enabled) this.unlock();
  }

  note(from, to, offset, duration, volume, wave = 'sine') {
    const time = this.context.currentTime + offset;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + duration * 0.7);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.014);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + duration + 0.01);
  }

  play(event, chain = 1) {
    if (!this.enabled || !this.context || this.context.state !== 'running') return;
    if (event === 'pick') this.note(265, 344, 0, 0.11, 0.14);
    if (event === 'move') {
      this.note(203, 105, 0, 0.13, 0.24, 'triangle');
      this.note(522, 450, 0.018, 0.105, 0.055);
    }
    if (event === 'blocked') this.note(122, 79, 0, 0.09, 0.17, 'triangle');
    if (event === 'undo') this.note(540, 205, 0, 0.2, 0.14);
    if (event === 'exit') {
      const root = 392 * 2 ** (Math.min(chain - 1, 5) / 12);
      this.note(root * 0.73, root, 0, 0.17, 0.22, 'triangle');
      this.note(root * 1.5, root * 1.39, 0.085, 0.29, 0.22);
      this.note(root * 3, root * 2.98, 0.1, 0.21, 0.045);
    }
    if (event === 'win' || event === 'start') {
      const notes = event === 'win' ? [523, 659, 784, 1047] : [392, 494, 587];
      notes.forEach((note, i) => this.note(note, note * 0.997, i * 0.075 + (event === 'win' ? 0.23 : 0), 0.36, 0.19));
    }
  }
}
