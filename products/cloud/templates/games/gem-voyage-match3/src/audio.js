// A struck-glass voice with detuned mineral overtones and a small synthesized room.
const GLASS_SCALE = [62, 64, 66, 69, 71, 73, 74, 76, 78, 81];

export class VoyageAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || this.muted) return;
    if (!this.context) {
      try {
        this.context = new Audio();
        const context = this.context;
        this.output = context.createGain();
        this.output.gain.value = .48;
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -16;
        this.output.connect(limiter).connect(context.destination);
        const echo = context.createDelay(.3);
        echo.delayTime.value = .105;
        const reflection = context.createGain();
        reflection.gain.value = .17;
        this.output.connect(echo).connect(reflection).connect(limiter);
      } catch {
        this.context = null;
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute(value) {
    this.muted = value;
    if (this.output) this.output.gain.setTargetAtTime(value ? 0 : .48, this.context.currentTime, .015);
  }

  note(midi, at, volume, decay, sweep = 1) {
    const context = this.context;
    const frequency = 440 * 2 ** ((midi - 69) / 12);
    for (const [ratio, weight, tail] of [[1, 1, 1], [2.014, .31, .67], [3.987, .13, .33]]) {
      const osc = context.createOscillator();
      const envelope = context.createGain();
      const length = decay * tail;
      osc.frequency.setValueAtTime(frequency * ratio, at);
      if (sweep !== 1) osc.frequency.exponentialRampToValueAtTime(frequency * ratio * sweep, at + length * .7);
      envelope.gain.setValueAtTime(.0001, at);
      envelope.gain.exponentialRampToValueAtTime(volume * weight, at + .007);
      envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
      osc.connect(envelope).connect(this.output);
      osc.start(at);
      osc.stop(at + length + .012);
      osc.onended = () => { osc.disconnect(); envelope.disconnect(); };
    }
  }

  play(type, data) {
    if (this.muted || !this.context || this.context.state === 'closed') return;
    const at = this.context.currentTime + .009;
    const motif = (notes, interval, volume, decay, start = at) => {
      notes.forEach((note, index) => this.note(note, start + index * interval, volume, decay));
    };
    if (type === 'select') this.note(76, at, .066, .078);
    if (type === 'swap') this.note(69, at, .083, .115, 1.3);
    if (type === 'reject') this.note(53, at, .11, .17, .73);
    if (type === 'start') motif([62, 69, 74, 78, 81], .066, .16, .45);
    if (type === 'shuffle') motif([72, 68, 74, 78], .057, .12, .2);
    if (type === 'victory') motif([62, 69, 74, 78, 81, 86], .091, .19, .67);
    if (type === 'gameover') motif([74, 69, 66, 62], .12, .13, .45);
    if (type !== 'clear') return;
    const root = Math.min(6, data.combo - 1);
    motif(GLASS_SCALE.slice(root, root + 3), .034, .12, .34);
    if (data.broken.length) motif([86, 90], .028, .085, .23, at + .06);
    if (data.beams.length) {
      this.note(43, at, .24, .36, 1.9);
      motif([74, 81, 85, 88, 93], .039, .14, .48, at + .035);
    }
  }
}
