// A toy detective kit: paper taps, rubber-stamp finds, slide-whistle misses.
export class Foley {
  constructor() {
    this.enabled = true;
    this.context = null;
    this.lastMiss = -Infinity;
  }

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.bus = this.context.createGain();
      this.bus.gain.value = .52;
      const limiter = this.context.createDynamicsCompressor();
      limiter.threshold.value = -12;
      limiter.ratio.value = 9;
      this.bus.connect(limiter).connect(this.context.destination);
    }
    this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.context) this.bus.gain.setTargetAtTime(this.enabled ? .52 : 0, this.context.currentTime, .012);
    return this.enabled;
  }

  voice(when, from, to, length, amp, shape = 'triangle') {
    const osc = this.context.createOscillator();
    const env = this.context.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(from, when);
    osc.frequency.exponentialRampToValueAtTime(to, when + length);
    env.gain.setValueAtTime(.0001, when);
    env.gain.exponentialRampToValueAtTime(amp, when + .009);
    env.gain.exponentialRampToValueAtTime(.0001, when + length);
    osc.connect(env).connect(this.bus);
    osc.start(when);
    osc.stop(when + length + .01);
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    switch (event.kind) {
      case 'start':
        this.voice(t, 410, 204, .09, .14);
        this.voice(t + .055, 475, 660, .17, .15);
        break;
      case 'hit': {
        const pitch = 525 + Math.min(event.combo, 5) * 48;
        this.voice(t, 205, 95, .074, .16);
        this.voice(t + .012, pitch * .85, pitch * 1.06, .14, .18);
        this.voice(t + .075, pitch * 1.48, pitch * 1.41, .15, .11, 'sine');
        break;
      }
      case 'miss':
        if (t - this.lastMiss < .12) break;
        this.lastMiss = t;
        this.voice(t, 380, 137, .18, .15, 'sine');
        this.voice(t + .052, 220, 105, .105, .055);
        break;
      case 'hint':
        this.voice(t, 830, 1035, .19, .13, 'sine');
        this.voice(t + .065, 1240, 1175, .2, .075, 'sine');
        break;
      case 'warning':
        this.voice(t, event.band <= 2 ? 770 : 600, 470, .07, .1);
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((pitch, i) => this.voice(t + .14 + i * .075, pitch, pitch * 1.018, .21, .115));
        break;
      case 'loss':
        [440, 330, 196].forEach((pitch, i) => this.voice(t + i * .1, pitch, pitch * .83, .17, .095));
        break;
    }
  }
}
