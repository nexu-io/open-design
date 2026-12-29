import { FIELD } from './config.js';

// A warm pulse under the arena, glass harmonics on capture, and detuned danger tones.
export class CircuitAudio {
  constructor() {
    this.beat = 0;
    this.nextBeat = 0;
  }

  wake() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.bus = this.ctx.createGain();
        this.bus.gain.value = .33;
        this.bus.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  tone(type, from, to, start, duration, volume, pan = 0) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const when = ctx.currentTime + start;
    osc.type = type;
    osc.frequency.setValueAtTime(from, when);
    osc.frequency.exponentialRampToValueAtTime(to, when + duration);
    gain.gain.setValueAtTime(.001, when);
    gain.gain.exponentialRampToValueAtTime(volume, when + Math.min(.028, duration / 3));
    gain.gain.exponentialRampToValueAtTime(.001, when + duration);
    osc.connect(gain);
    const stereo = ctx.createStereoPanner?.();
    if (stereo) {
      stereo.pan.value = pan;
      gain.connect(stereo).connect(this.bus);
    } else gain.connect(this.bus);
    osc.start(when);
    osc.stop(when + duration + .012);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      stereo?.disconnect();
    };
  }

  event(type, data) {
    if (type === 'start') {
      this.beat = this.nextBeat = 0;
      this.tone('triangle', 196, 392, 0, .24, .17);
      this.tone('sine', 294, 588, .075, .28, .11);
    } else if (type === 'capture') {
      const root = 392 * 2 ** ((data.combo - 1) / 6);
      const pan = (data.x / FIELD.width - .5) * .85;
      this.tone('triangle', root, root, 0, .20, .19, pan);
      this.tone('sine', root * 1.5, root * 1.5, .048, .26, .16, pan);
      this.tone('sine', root * 3.01, root * 2.98, .052, .23, .05, pan);
    } else if (type === 'hit' || type === 'loss') {
      const hit = type === 'hit';
      this.tone('sawtooth', hit ? 132 : 100, 39, 0, hit ? .22 : .55, .1);
      this.tone('sine', hit ? 93 : 71, 32, .015, .38, .31);
    } else if (type === 'wave' || type === 'volley') {
      const wave = type === 'wave';
      this.tone('triangle', wave ? 104 : 145, wave ? 156 : 62, 0, wave ? .35 : .095, wave ? .20 : .11);
    } else if (type === 'win') {
      [261.63, 329.63, 392, 523.25].forEach((hz, i) => this.tone('triangle', hz, hz, i * .091, .48, .14));
    }
  }

  update(elapsed, wave) {
    if (elapsed < this.nextBeat) return;
    this.nextBeat = elapsed + (.62 - wave * .09);
    const bass = [55, 55, 65.4, 49][this.beat++ % 4];
    this.tone('sine', bass * 1.84, bass, 0, .23, .21);
    if (this.beat % 2 === 0) this.tone('triangle', bass * 4, bass * 2.96, .15, .11, .032);
  }
}
