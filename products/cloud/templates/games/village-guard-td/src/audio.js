const cues = {
  build: { wood: [0, .075, .135], bells: [[392, .08], [523, .16]] },
  rally: { horn: [[293, 0], [392, .15], [440, .30]] },
  wave: { horn: [[196, 0], [165, .25]], wood: [0, .27] },
  clear: { bells: [[392, 0], [494, .09], [587, .18]] },
  win: { horn: [[262, 0], [330, .18], [392, .37]], bells: [[523, .42], [659, .54], [784, .68]] },
  loss: { horn: [[196, 0], [147, .26], [110, .55]], wood: [0] },
};

export class VillageAudio {
  constructor() {
    this.enabled = false;
    this.lastCue = new Map();
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) {
      const Engine = window.AudioContext ?? window.webkitAudioContext;
      if (!Engine) {
        this.enabled = false;
        return false;
      }
      this.context ??= new Engine();
      this.context.resume().catch(() => {});
      this.play('clear');
    } else {
      this.context?.suspend().catch(() => {});
    }
    return this.enabled;
  }

  voice(type, pitch, at, duration, volume, end = pitch) {
    const { context } = this;
    const voice = context.createOscillator(), gain = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(pitch, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + duration);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + Math.min(.033, duration * .22));
    gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
    voice.connect(gain);
    gain.connect(context.destination);
    voice.onended = () => { voice.disconnect(); gain.disconnect(); };
    voice.start(at);
    voice.stop(at + duration);
  }

  play(type) {
    if (!this.enabled || !this.context) return;
    const at = this.context.currentTime + .01;
    if (at - (this.lastCue.get(type) ?? -1) < .078) return;
    this.lastCue.set(type, at);
    const cue = cues[type];
    if (cue) {
      for (const delay of cue.wood ?? []) this.voice('triangle', 160, at + delay, .105, .105, 52);
      for (const [note, delay] of cue.horn ?? []) {
        this.voice('triangle', note, at + delay, .36, .064, note * .98);
        this.voice('sine', note * 2, at + delay, .31, .028, note * 1.98);
      }
      for (const [note, delay] of cue.bells ?? []) {
        this.voice('sine', note, at + delay, .35, .068);
        this.voice('sine', note * 2.76, at + delay, .16, .022);
      }
    } else if (type === 'stone' || type === 'breach') {
      this.voice('triangle', 130, at, .2, .087, 36);
      this.voice('triangle', 386, at, .05, .023, 104);
    } else if (type === 'hit') {
      this.voice('triangle', 333, at, .08, .035, 95);
    } else if (type === 'kill') {
      this.voice('sine', 655, at, .15, .038, 928);
    }
  }
}
