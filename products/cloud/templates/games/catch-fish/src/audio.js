const NOTES = [392, 440, 523.25, 587.33, 659.25, 783.99, 880, 1046.5];

export class ReefAudio {
  muted = false;

  unlock() {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.output = this.context.createGain();
      this.output.gain.value = this.muted ? 0 : .46;
      this.output.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (this.context) this.output.gain.setTargetAtTime(this.muted ? 0 : .46, this.context.currentTime, .025);
    return this.muted;
  }

  voice(frequency, end, length, delay, volume, shape = 'sine') {
    const context = this.context;
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(end, start + length * .8);
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + length);
    oscillator.connect(envelope);
    envelope.connect(this.output);
    oscillator.start(start);
    oscillator.stop(start + length + .01);
  }

  play(cue, amount = 0) {
    if (!this.context || this.context.state !== 'running' || this.muted) return;
    switch (cue) {
      case 'collect': {
        const pitch = 480 + amount * 31;
        this.voice(pitch, pitch * .53, .105, 0, .38);
        this.voice(pitch * 1.8, pitch * 1.22, .073, .015, .11, 'triangle');
        break;
      }
      case 'match':
      case 'victory': {
        const winning = cue === 'victory';
        const chord = winning ? [0, 2, 4, 5, 7] : [0, 2, 4];
        chord.forEach((index, note) => {
          const pitch = NOTES[Math.min(7, index + (winning ? 0 : Math.max(0, amount - 2)))];
          this.voice(pitch, pitch * .985, .46, note * .078, .26, 'triangle');
          this.voice(pitch * 2.01, pitch * 1.96, .21, note * .078, .065);
        });
        break;
      }
      case 'gameover':
        this.voice(196, 88, .55, 0, .38, 'triangle');
        this.voice(147, 65, .51, .14, .21);
        break;
      case 'start':
        this.voice(300, 654, .17, 0, .22);
        this.voice(490, 850, .24, .086, .20);
        break;
      case 'warning':
        this.voice(265, 187, .16, 0, .19, 'triangle');
        break;
    }
  }
}
