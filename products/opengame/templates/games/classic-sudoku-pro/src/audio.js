const PITCH = [261.63, 293.66, 329.63, 349.23, 392, 440, 493.88, 523.25, 587.33];

export class SudokuAudio {
  enabled = true;
  context = null;

  unlock() {
    if (!this.enabled) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!this.context) {
        this.context = new Audio();
        this.bus = this.context.createGain();
        this.bus.gain.value = 0.28;
        this.bus.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.bus) this.bus.gain.value = this.enabled ? 0.28 : 0;
    return this.enabled;
  }

  // Inharmonic partials imitate a small wooden board struck with a soft mallet.
  mallet(pitch, delay = 0, volume = 0.28, tail = 0.23, bend = 1) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const ctx = this.context;
    const start = ctx.currentTime + delay;
    const partials = [[1, 1, 1], [2.74, 0.23, 0.48], [5.41, 0.075, 0.18]];
    for (const [ratio, amplitude, decay] of partials) {
      const voice = ctx.createOscillator();
      const envelope = ctx.createGain();
      const stop = start + 0.01 + tail * decay;
      voice.frequency.setValueAtTime(pitch * ratio, start);
      voice.frequency.exponentialRampToValueAtTime(pitch * ratio * bend, start + 0.012);
      envelope.gain.setValueAtTime(0.0001, start);
      envelope.gain.exponentialRampToValueAtTime(volume * amplitude, start + 0.004);
      envelope.gain.exponentialRampToValueAtTime(0.0001, stop);
      voice.connect(envelope).connect(this.bus);
      voice.start(start);
      voice.stop(stop + 0.01);
    }
  }

  play(event) {
    const pitch = PITCH[event.digit - 1] || PITCH[0];
    switch (event.type) {
      case 'select': this.mallet(415 + event.index % 9 * 11, 0, 0.08, 0.05); break;
      case 'note': this.mallet(pitch * 2, 0, 0.11, 0.085); break;
      case 'correct':
        this.mallet(pitch, 0, 0.24);
        if (event.combo > 1) this.mallet(pitch * 1.5, 0.05, 0.11, 0.26);
        break;
      case 'hint':
        this.mallet(pitch * 1.5, 0, 0.13);
        this.mallet(pitch * 2, 0.08, 0.13);
        break;
      case 'error':
        this.mallet(161, 0, 0.23, 0.15, 0.84);
        this.mallet(121, 0.06, 0.16, 0.15, 0.86);
        break;
      case 'victory':
        [0, 2, 4, 6, 8, 7].forEach((note, index) => this.mallet(PITCH[note], index * 0.092, 0.19, 0.42));
        break;
      case 'erase':
      case 'undo': this.mallet(252, 0, 0.10, 0.07, 0.92); break;
      case 'start':
        this.mallet(329.63, 0.015, 0.16);
        this.mallet(493.88, 0.09, 0.15, 0.35);
        break;
    }
  }
}
