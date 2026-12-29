export class TowerAudio {
  constructor() {
    this.enabled = true;
    this.last = {};
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || !this.enabled) return;
    if (!this.context) {
      this.context = new Audio();
      this.output = this.context.createGain();
      this.output.gain.value = .32;
      this.output.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (!this.enabled && this.output) this.output.gain.value = 0;
    if (this.enabled) {
      this.unlock();
      if (this.output) this.output.gain.value = .32;
    }
    return this.enabled;
  }

  voice(shape, start, end, length, volume, delay = 0) {
    const ctx = this.context, at = ctx.currentTime + delay;
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(start, at);
    osc.frequency.exponentialRampToValueAtTime(end, at + length);
    gain.gain.setValueAtTime(.001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .012);
    gain.gain.exponentialRampToValueAtTime(.001, at + length);
    osc.connect(gain).connect(this.output);
    osc.start(at);
    osc.stop(at + length + .012);
  }

  play(kind, element) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime, channel = element ?? kind;
    if (now - (this.last[channel] ?? -1) < .075) return;
    this.last[channel] = now;
    const note = (...args) => this.voice(...args);
    if (kind === 'shot' && element === 'laser') {
      note('triangle', 920, 198, .11, .16);
      note('sine', 1300, 560, .08, .08);
    } else if (kind === 'shot' && element === 'frost') {
      note('sine', 1530, 1050, .16, .10);
      note('triangle', 2180, 1920, .12, .035, .037);
    } else if (kind === 'shot' && element === 'cannon') {
      note('triangle', 148, 43, .25, .31);
      note('sawtooth', 88, 40, .09, .095);
    } else if (kind === 'merge' || kind === 'win') {
      (kind === 'merge' ? [440, 554, 659, 880] : [392, 494, 587, 784, 988])
        .forEach((hz, i) => note('triangle', hz, hz * .998, .25, .18, i * .066));
    } else if (kind === 'leak' || kind === 'loss') {
      note('triangle', 245, 92, .38, .23);
      note('sine', 152, 61, .45, .18, .08);
    } else if (kind === 'wave') {
      note('triangle', 174, 196, .28, .17);
      note('triangle', 261, 279, .25, .15, .14);
    } else if (kind === 'summon' || kind === 'start') {
      note('sine', 410, 590, .15, .24);
      note('triangle', 660, 740, .13, .12, .07);
    }
  }
}
