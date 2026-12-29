const DEGREE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 24];

export class CandyAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      if (!this.context) {
        this.context = new Context();
        this.bus = this.context.createGain();
        this.bus.gain.value = .56;
        this.bus.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Browsers may disable audio without affecting play.
    }
  }

  mute(muted) {
    this.muted = muted;
    if (!muted) this.unlock();
    if (this.bus) this.bus.gain.setTargetAtTime(muted ? 0 : .56, this.context.currentTime, .018);
  }

  voice(at, frequency, level, length, type = 'sine', endFrequency = frequency) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(endFrequency, at + length);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(level, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    oscillator.connect(envelope);
    envelope.connect(this.bus);
    oscillator.start(at);
    oscillator.stop(at + length + .015);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
  }

  play(cue, value = 1, combo = 1) {
    if (this.muted || !this.bus || this.context.state !== 'running') return;
    const at = this.context.currentTime + .012;
    if (cue === 'merge') {
      const pitch = 293.66 * 2 ** (DEGREE[value - 1] / 12);
      this.voice(at, 157, .22, .125, 'sine', 58);
      this.voice(at + .025, pitch, .21, .29, 'triangle');
      this.voice(at + .04, pitch * 2.01, .059, .18);
      this.voice(at + .095, pitch * (combo >= 3 ? 2 : 1.5), .085, .27);
    } else if (cue === 'miss') {
      this.voice(at, 185, .11, .10, 'sine', 119);
    } else {
      const notes = cue === 'win' ? [0, 4, 7, 12] : cue === 'loss' ? [7, 4, 0] : [0, 7];
      notes.forEach((note, index) => {
        const onset = at + index * .075;
        const pitch = 392 * 2 ** (note / 12);
        this.voice(onset, pitch, .13, .30, 'triangle');
        this.voice(onset + .010, pitch * 2.006, .027, .23);
      });
    }
  }
}
