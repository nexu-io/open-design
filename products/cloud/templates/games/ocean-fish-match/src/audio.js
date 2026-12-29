// The reef uses rounded, pitched bubbles and a glassy arpeggio for cascades.
export class ReefAudio {
  constructor() {
    this.enabled = true;
    this.context = null;
  }

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext;
    if (!Audio) return;
    try {
      if (!this.context) this.context = new Audio();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  tone(frequency, end, length, volume, delay = 0, type = 'sine') {
    const context = this.context;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    const time = context.currentTime + delay;
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + length);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .014);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    oscillator.connect(envelope).connect(context.destination);
    oscillator.start(time);
    oscillator.stop(time + length + .02);
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running') return;
    switch (event.type) {
      case 'pick': this.tone(450, 680, .075, .027); break;
      case 'swap': this.tone(290, 490, .11, .036); break;
      case 'reject': this.tone(195, 92, .17, .043, 0, 'triangle'); break;
      case 'shuffle': this.tone(142, 510, .25, .041); break;
      case 'clear': {
        const root = [392, 440, 523, 587, 659][Math.min(event.combo - 1, 4)];
        [1, 1.25, 1.5, 2].slice(0, event.combo > 1 ? 4 : 3).forEach((ratio, index) => {
          this.tone(root * ratio, root * ratio * 1.09, .18, .039, index * .044);
        });
        if (event.pieces.some(piece => piece.pearl)) this.tone(1180, 1320, .27, .025, .09, 'triangle');
        if (event.pulse || event.blasts.length) {
          this.tone(94, 48, .29, .10);
          this.tone(360, 120, .23, .029, .025, 'triangle');
        }
        break;
      }
      case 'start':
      case 'win':
      case 'loss': {
        const notes = event.type === 'loss' ? [440, 349, 262] : event.type === 'start' ? [392, 523, 659] : [523, 659, 784, 1047];
        notes.forEach((note, index) => {
          this.tone(note, note * .993, .39, .041, index * .086, 'triangle');
          this.tone(note * 2, note * 2.015, .15, .013, index * .086);
        });
        break;
      }
    }
  }
}
