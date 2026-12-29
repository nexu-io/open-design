export class ChessAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    try {
      if (!this.context) {
        this.context = new Context();
        this.bus = this.context.createGain();
        this.bus.gain.value = .58;
        this.bus.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.bus) this.bus.gain.value = this.enabled ? .58 : 0;
  }

  tone(frequency, end, when, length, volume, shape = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(frequency, when);
    oscillator.frequency.exponentialRampToValueAtTime(end, when + length);
    envelope.gain.setValueAtTime(.0001, when);
    envelope.gain.exponentialRampToValueAtTime(volume, when + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, when + length);
    oscillator.connect(envelope);
    envelope.connect(this.bus);
    oscillator.start(when);
    oscillator.stop(when + length + .01);
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const time = this.context.currentTime;
    if (event.type === 'select') this.tone(880, 630, time, .055, .035);
    if (event.type === 'move') {
      const weight = { p: 260, n: 223, b: 209, r: 181, q: 152, k: 134 }[event.move.piece.toLowerCase()];
      this.tone(weight, weight * .43, time, .13, .18, 'triangle');
      this.tone(weight * 3.7, weight * 2.1, time + .012, .069, .065);
      if (event.move.captured) {
        this.tone(140, 66, time + .022, .19, .17, 'triangle');
        this.tone(1510, 720, time + .035, .11, .044);
      }
      if (event.check && !event.mate) {
        this.tone(587, 585, time + .067, .25, .10);
        this.tone(831, 829, time + .132, .27, .065);
      }
    }
    const chord = {
      win: [392, 494, 587, 784], loss: [370, 311, 196], draw: [349, 440, 349], start: [330, 440, 554]
    }[event.type];
    chord?.forEach((frequency, index) => {
      this.tone(frequency, frequency * .997, time + index * .093, .44, .085, 'triangle');
      this.tone(frequency * 2.01, frequency * 2, time + index * .093, .28, .024);
    });
  }
}
