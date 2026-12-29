const phrases = {
  start: [[392, 540, .13], [523, 704, .21, .09]],
  shot: [[770, 390, .055, 0, 'triangle', .028]],
  kill: [[310, 105, .09, 0, 'triangle', .045]],
  bossDown: [[165, 49, .36, 0, 'sawtooth', .055]],
  gem: [[1120, 1570, .085, 0, 'sine', .047]],
  hurt: [[188, 63, .17, 0, 'sawtooth', .077]],
  dash: [[280, 925, .14, 0, 'triangle', .065]],
  pulse: [[131, 68, .31, 0, 'sine', .13], [530, 245, .17, 0, 'triangle', .041]],
  level: [[523, 615, .11], [659, 785, .11, .08], [784, 1046, .22, .16]],
  pick: [[420, 730, .11]],
  evolve: [[392, 523, .16], [659, 880, .19, .1], [988, 1396, .31, .2]],
  boss: [[99, 65, .32, 0, 'sawtooth', .08], [156, 95, .31, .16, 'triangle', .09]],
  win: [[392, 460, .17], [523, 617, .17, .1], [659, 792, .19, .22], [790, 1050, .38, .34]],
  loss: [[349, 304, .17], [261, 220, .19, .13], [196, 118, .38, .26]],
};

export class CatAudio {
  constructor(muted) {
    this.muted = muted;
    this.last = new Map();
  }

  unlock() {
    if (this.muted) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        const master = this.context.createGain();
        this.formant = this.context.createBiquadFilter();
        this.formant.type = 'bandpass';
        this.formant.frequency.value = 1280;
        this.formant.Q.value = .85;
        this.master = master;
        master.gain.value = .38;
        this.formant.connect(master);
        master.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Audio is optional on browsers without Web Audio.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (!muted) this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : .38, this.context.currentTime, .015);
  }

  play(type) {
    if (this.muted || this.context?.state !== 'running' || !phrases[type]) return;
    const now = this.context.currentTime;
    if (now - (this.last.get(type) ?? -1) < (type === 'kill' ? .066 : .04)) return;
    this.last.set(type, now);
    for (const [from, to, duration, delay = 0, wave = 'triangle', gain = .085] of phrases[type]) {
      const t = now + delay;
      const voice = this.context.createOscillator();
      const envelope = this.context.createGain();
      voice.type = wave;
      voice.frequency.setValueAtTime(from, t);
      voice.frequency.exponentialRampToValueAtTime(to, t + duration * .71);
      voice.frequency.exponentialRampToValueAtTime(to * .83, t + duration);
      envelope.gain.setValueAtTime(.0001, t);
      envelope.gain.exponentialRampToValueAtTime(gain, t + Math.min(.014, duration * .3));
      envelope.gain.exponentialRampToValueAtTime(.0001, t + duration);
      voice.connect(envelope);
      envelope.connect(this.master);
      if (wave === 'triangle') envelope.connect(this.formant);
      voice.start(t);
      voice.stop(t + duration);
    }
  }
}
