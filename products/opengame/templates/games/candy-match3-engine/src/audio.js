export class CandyAudio {
  enabled = true;

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.output = this.context.createGain();
      this.output.gain.value = .26;
      this.output.connect(this.context.destination);
    }
    this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.output) this.output.gain.value = this.enabled ? .26 : 0;
    if (this.enabled) this.unlock();
    return this.enabled;
  }

  voice(pitch, sweep, duration, volume, delay = 0, type = 'sine') {
    const time = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(pitch, time);
    oscillator.frequency.exponentialRampToValueAtTime(sweep, time + duration);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, time + duration);
    oscillator.connect(envelope);
    envelope.connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + duration + .01);
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running') return;
    if (event.type === 'swap') {
      this.voice(380, 560, .105, .22, 0, 'triangle');
    } else if (event.type === 'reject') {
      this.voice(240, 99, .16, .23, 0, 'triangle');
    } else if (event.type === 'match') {
      const pitch = 392 * 2 ** (Math.min(event.combo - 1, 5) / 12);
      for (const [i, ratio] of [1, 1.25, 1.5, ...(event.created ? [2] : [])].entries()) {
        this.voice(pitch * ratio, pitch * ratio * .994, .23, .27, i * .043, 'triangle');
        this.voice(pitch * ratio * 2.01, pitch * ratio * 1.99, .105, .11, i * .043);
      }
      if (event.glaze) this.voice(1700, 990, .085, .1);
    } else if (event.type === 'stripe' || event.type === 'shuffle') {
      this.voice(1300, 290, .24, .13, 0, 'triangle');
      this.voice(430, 980, .2, .1, .03);
    } else if (event.type === 'start' || event.type === 'victory' || event.type === 'gameover') {
      const notes = event.type === 'victory' ? [523, 659, 784, 1047] : event.type === 'gameover' ? [440, 349, 262] : [392, 587, 784];
      notes.forEach((note, i) => this.voice(note, note * .994, .3, .23, i * .08, 'triangle'));
    }
  }
}
