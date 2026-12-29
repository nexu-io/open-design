const NOTES = [293.66, 329.63, 369.99, 440, 493.88, 587.33, 659.25];

export class MarbleAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      try { this.context = new Audio(); }
      catch { return; }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  ring(frequency, at, length, volume, partial = 1.61) {
    for (const [ratio, weight, decay] of [[1, 1, 1], [partial, .37, .57], [2.73, .16, .3]]) {
      const oscillator = this.context.createOscillator();
      const envelope = this.context.createGain();
      oscillator.frequency.setValueAtTime(frequency * ratio, at);
      envelope.gain.setValueAtTime(.0001, at);
      envelope.gain.exponentialRampToValueAtTime(volume * weight, at + .004);
      envelope.gain.exponentialRampToValueAtTime(.0001, at + length * decay);
      oscillator.connect(envelope).connect(this.context.destination);
      oscillator.start(at);
      oscillator.stop(at + length * decay + .01);
    }
  }

  play(event, delay = 0) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const at = this.context.currentTime + .01 + delay;
    const pitch = NOTES[(event.color ?? 1) - 1];
    switch (event.type) {
      case 'select':
        this.ring(pitch, at, .13, .045);
        break;
      case 'move':
        this.ring(pitch * .75, at, .1, .025, 2.14);
        this.ring(pitch, at + event.duration * .8, .16, .05);
        break;
      case 'blocked':
        this.ring(115, at, .09, .045, 2.22);
        this.ring(92, at + .05, .11, .035);
        break;
      case 'spawn':
        event.cells.forEach(({ color }, i) => this.ring(NOTES[color - 1] * .5, at + i * .045, .13, .03));
        break;
      case 'clear':
        [1, 1.25, 1.5, 2].forEach((ratio, i) =>
          this.ring(NOTES[event.cells[0].color - 1] * ratio, at + i * .043, .31, .067));
        break;
      case 'victory':
        [293.66, 369.99, 440, 587.33].forEach((note, i) => this.ring(note, at + .18 + i * .095, .43, .055));
        break;
      case 'gameover':
        [293.66, 220, 146.83].forEach((note, i) => this.ring(note, at + .13 + i * .13, .34, .043));
        break;
    }
  }
}
