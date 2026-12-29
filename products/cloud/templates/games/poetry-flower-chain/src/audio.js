// The pentatonic plucks use rapidly fading upper partials and a soft finger strike.
const SCALE = [261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25];

export class SilkAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    try {
      if (!this.context) {
        const Audio = window.AudioContext ?? window.webkitAudioContext;
        if (!Audio) return;
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = .48;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Keep the game playable when browser audio is unavailable.
    }
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.output) this.output.gain.value = this.muted ? 0 : .48;
  }

  pluck(hz, at, strength, tail) {
    for (const [ratio, level, decay] of [[1, .24, 1], [2.006, .085, .55], [3.01, .037, .24]]) {
      const voice = this.context.createOscillator();
      const volume = this.context.createGain();
      voice.type = 'sine';
      voice.frequency.setValueAtTime(hz * ratio * 1.009, at);
      voice.frequency.exponentialRampToValueAtTime(hz * ratio, at + .045);
      volume.gain.setValueAtTime(.0001, at);
      volume.gain.exponentialRampToValueAtTime(level * strength, at + .006);
      volume.gain.exponentialRampToValueAtTime(.0001, at + tail * decay);
      voice.connect(volume).connect(this.output);
      voice.start(at);
      voice.stop(at + tail * decay + .02);
    }
  }

  play(kind, combo) {
    if (this.muted || !this.context || this.context.state === 'closed') return;
    const t = this.context.currentTime + .012;
    if (kind === 'open') {
      [0, 2, 4].forEach((note, i) => this.pluck(SCALE[note], t + i * .065, .52, .64));
    } else if (kind === 'correct') {
      this.pluck(SCALE[Math.min(combo - 1, SCALE.length - 1)], t, .8, .55);
    } else if (kind === 'win') {
      [2, 4, 5, 7].forEach((note, i) => this.pluck(SCALE[note], t + i * .085, .76, .82));
    } else if (kind === 'wrong') {
      this.pluck(116.54, t, .65, .21);
      this.pluck(98, t + .05, .47, .25);
    } else if (kind === 'hint') {
      this.pluck(SCALE[7], t, .49, .48);
      this.pluck(SCALE[5], t + .09, .64, .66);
    } else if (kind === 'timeout') {
      this.pluck(SCALE[2], t, .62, .55);
      this.pluck(SCALE[0] / 2, t + .13, .78, .73);
    }
  }
}
