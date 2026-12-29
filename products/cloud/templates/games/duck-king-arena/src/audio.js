export class PondAudio {
  unlock() {
    const AudioContext = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioContext) return;
    this.context ??= new AudioContext();
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  tone(at, duration, from, to, shape, volume) {
    const ctx = this.context;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    voice.connect(envelope).connect(ctx.destination);
    voice.start(at);
    voice.stop(at + duration + .01);
  }

  play(type) {
    if (this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    const tone = (offset, ...args) => this.tone(t + offset, ...args);
    switch (type) {
      case 'hit':
        tone(0, .095, 430, 155, 'sawtooth', .075);
        tone(.033, .08, 270, 95, 'triangle', .12);
        break;
      case 'hurt':
        tone(0, .17, 170, 51, 'triangle', .22);
        tone(.035, .11, 310, 116, 'sawtooth', .043);
        break;
      case 'burst':
        tone(0, .27, 145, 690, 'sawtooth', .063);
        tone(.09, .32, 840, 78, 'triangle', .20);
        tone(.15, .27, 560, 210, 'square', .034);
        break;
      case 'guard': tone(0, .09, 302, 220, 'sine', .06); break;
      case 'block':
        tone(0, .22, 931, 685, 'triangle', .16);
        tone(.035, .17, 1435, 1120, 'sine', .085);
        break;
      case 'train':
        tone(0, .09, 520, 340, 'triangle', .10);
        tone(.07, .11, 620, 440, 'sawtooth', .045);
        break;
      case 'start':
      case 'gear':
        [330, 495, 660].forEach((note, i) => tone(i * .055, .16, note, note * .98, 'triangle', .085));
        break;
      case 'bell':
        [560, 845, 1210].forEach((note, i) => tone(i * .026, .33, note, note * .97, 'sine', .075));
        break;
      case 'win':
        [392, 494, 587, 784, 988].forEach((note, i) => tone(i * .085, .29, note, note * .99, 'triangle', .13));
        break;
      case 'loss':
        [330, 247, 165].forEach((note, i) => tone(i * .13, .26, note, note * .82, 'triangle', .10));
        break;
    }
  }
}
