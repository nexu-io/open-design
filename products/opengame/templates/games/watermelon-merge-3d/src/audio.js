export class OrchardAudio {
  muted = false;

  unlock() {
    if (this.muted || !window.AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.master.gain.value = .6;
      this.master.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : .6, this.context.currentTime, .022);
    return this.muted;
  }

  voice(start, end, duration, volume, offset = 0, type = 'sine') {
    const t = this.context.currentTime + offset;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(start, t);
    oscillator.frequency.exponentialRampToValueAtTime(end, t + duration);
    envelope.gain.setValueAtTime(.0001, t);
    envelope.gain.exponentialRampToValueAtTime(volume, t + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, t + duration);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(t);
    oscillator.stop(t + duration + .015);
  }

  play(event) {
    if (!this.context || this.muted || this.context.state !== 'running') return;
    const note = (...args) => this.voice(...args);
    switch (event.type) {
      case 'drop':
        note(260, 92, .15, .13, 0, 'triangle');
        note(570, 330, .095, .042, .018);
        break;
      case 'land':
        if (this.context.currentTime - (this.lastLand ?? -1) < .065) break;
        this.lastLand = this.context.currentTime;
        note(105, 43, .116, .14 * event.strength);
        note(240, 73, .086, .045 * event.strength, 0, 'triangle');
        break;
      case 'merge': {
        const root = 330 * 2 ** ((event.tier + Math.min(event.combo - 1, 4) * 2) / 12);
        note(184, 64, .14, .19, 0, 'triangle');
        [1, 1.25, 1.5, 2].forEach((ratio, i) => note(root * ratio, root * ratio * 1.014, .22, .065, i * .045));
        break;
      }
      case 'victory':
        [392, 494, 587, 784, 988].forEach((hz, i) => {
          note(hz, hz, .49, .073, .27 + i * .075, 'triangle');
          note(hz * 2, hz * 1.98, .22, .029, .28 + i * .075);
        });
        break;
      case 'gameover':
        [328, 262, 196].forEach((hz, i) => note(hz, hz * .93, .27, .067, i * .11, 'triangle'));
        break;
      case 'start':
        note(392, 510, .125, .07);
        note(659, 784, .16, .06, .073);
        break;
    }
  }
}
