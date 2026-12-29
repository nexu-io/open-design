// A plucked pentatonic score with bronze seals, breathy cloud hits, and a low temple gong.
const tones = [261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25];

export class Audio {
  constructor() {
    this.context = null;
    this.output = null;
    this.muted = false;
    this.lastWall = -1;
  }

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      try {
        this.context = new Context();
        this.output = this.context.createGain();
        this.output.gain.value = .45;
        this.output.connect(this.context.destination);
      } catch {
        this.context = null;
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : .45, this.context.currentTime, .025);
    if (!muted) this.unlock();
  }

  partial(hz, time, duration, volume, wave = 'sine', endHz = hz) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(hz, time);
    oscillator.frequency.exponentialRampToValueAtTime(endHz, time + duration);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + duration + .015);
  }

  pluck(hz, time, volume = .16) {
    this.partial(hz, time, .34, volume, 'triangle', hz * .993);
    this.partial(hz * 2.02, time, .18, volume * .38);
    this.partial(hz * 3.98, time, .075, volume * .16);
  }

  gong(hz, time, volume) {
    this.partial(hz, time, .75, volume, 'sine', hz * .9);
    this.partial(hz * 2.74, time, .5, volume * .43);
    this.partial(hz * 4.09, time, .23, volume * .19);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const time = this.context.currentTime + .003;
    switch (event.type) {
      case 'start':
        this.pluck(tones[0], time, .12);
        this.pluck(tones[3], time + .075, .1);
        break;
      case 'launch': this.partial(230, time, .22, .12, 'sine', 820); break;
      case 'paddle': {
        const pitch = 190 + Math.abs(event.offset) * 210;
        this.partial(pitch, time, .14, .17, 'triangle', pitch * 1.65);
        this.partial(pitch * 2.7, time, .12, .037);
        break;
      }
      case 'wall':
        if (time - this.lastWall > .065) {
          this.partial(730, time, .075, .048, 'sine', 540);
          this.lastWall = time;
        }
        break;
      case 'chip': this.gong(266, time, .105); break;
      case 'break': this.pluck(tones[Math.min(event.combo - 1, tones.length - 1)], time); break;
      case 'power': [2, 4, 6, 7].forEach((note, index) => this.pluck(tones[note], time + .062 * index, .105)); break;
      case 'ward': this.gong(330, time, .12); break;
      case 'miss': this.partial(210, time, .34, .155, 'triangle', 58); break;
      case 'victory':
        this.gong(130.81, time, .14);
        [0, 2, 3, 5, 7].forEach((note, index) => this.pluck(tones[note], time + index * .11, .13));
        break;
      case 'gameover': this.gong(97.99, time + .11, .145); break;
    }
  }
}
