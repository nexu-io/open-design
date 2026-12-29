const scale = [392, 493.88, 587.33, 659.25, 783.99, 987.77, 1174.66, 1318.51];

export class PinballAudio {
  constructor(muted = false) {
    this.muted = muted;
    this.lastRail = -1;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.bus = this.context.createGain();
        this.bus.gain.value = .48;
        this.bus.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The cabinet remains playable when audio output is unavailable.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.bus) this.bus.gain.setTargetAtTime(muted ? 0 : .48, this.context.currentTime, .018);
    if (!muted) this.unlock();
  }

  voice(type, start, end, duration, volume, delay = 0) {
    const context = this.context;
    const time = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(start, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    oscillator.connect(gain);
    gain.connect(this.bus);
    oscillator.start(time);
    oscillator.stop(time + duration + .014);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    switch (event.type) {
      case 'launch':
        this.voice('triangle', 121, 531, .16, .23);
        this.voice('sine', 66, 54, .13, .25);
        break;
      case 'rail':
        if (this.context.currentTime - this.lastRail < .064) break;
        this.lastRail = this.context.currentTime;
        this.voice('triangle', 473, 158, .065, .07);
        break;
      case 'target': {
        const pitch = scale[Math.min(event.combo - 1, scale.length - 1)];
        this.voice('triangle', pitch * 1.045, pitch, .23, .24);
        this.voice('sine', pitch * 2.72, pitch * 2.58, .086, .11);
        if (event.cleared) this.voice('sine', pitch * 1.5, pitch * 1.5, .2, .11, .041);
        break;
      }
      case 'ring':
        [659.25, 987.77, 1318.51, 1975.53].forEach((pitch, index) =>
          this.voice('sine', pitch, pitch * 1.009, .26, .16, index * .054));
        break;
      case 'drain':
        this.voice('sine', 235, 71, .23, .17);
        break;
      case 'victory':
        [392, 493.88, 587.33, 783.99, 987.77].forEach((pitch, index) =>
          this.voice('triangle', pitch, pitch, .36, .14, index * .088));
        break;
      case 'gameover':
        [329.63, 261.63, 196].forEach((pitch, index) =>
          this.voice('triangle', pitch, pitch * .97, .35, .13, index * .15));
        break;
      default:
        break;
    }
  }
}
