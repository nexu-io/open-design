const PENTATONIC = [0, 2, 4, 7, 9, 12, 14, 16, 19];
const pitch = degree => 261.63 * 2 ** (PENTATONIC[degree] / 12);

export class PalaceAudio {
  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.bus = this.context.createGain();
        this.bus.gain.value = 0.32;
        this.bus.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Audio can be restricted by an embedded host.
    }
  }

  // Damped inharmonic strings with a low resonating wooden body.
  pluck(time, frequency, volume, resonance = 1) {
    const voice = [
      [1, 1, .41], [2.006, .27, .28], [3.02, .13, .15],
      [4.17, .065, .09], [.5, .12, .2],
    ];
    for (const [ratio, strength, decay] of voice) {
      this.partial(time, frequency * ratio, volume * strength, decay * resonance, .004, 1.004);
    }
  }

  partial(time, frequency, volume, duration, attack, bend = 1) {
    const osc = this.context.createOscillator();
    const envelope = this.context.createGain();
    osc.frequency.setValueAtTime(frequency * bend, time);
    osc.frequency.exponentialRampToValueAtTime(frequency, time + duration * .65);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + attack);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    osc.connect(envelope).connect(this.bus);
    osc.start(time);
    osc.stop(time + duration + .01);
    osc.onended = () => { osc.disconnect(); envelope.disconnect(); };
  }

  play(type, rank = 0, combo = 1) {
    if (this.context?.state !== 'running') return;
    const now = this.context.currentTime + .008;
    if (type === 'summon') {
      this.pluck(now, pitch(rank), .25, .68);
      this.pluck(now + .073, pitch(rank + 2), .12, .85);
    } else if (type === 'merge') {
      const root = Math.min(5, rank + (combo > 2 ? 1 : 0));
      [root, root + 1, root + 3].forEach((degree, i) => this.pluck(now + i * .062, pitch(degree), .19 - i * .035));
      if (rank >= 4) this.partial(now + .145, pitch(7) * 2.76, .033, .74, .012);
    } else if (type === 'win' || type === 'start' || type === 'costume') {
      const degrees = type === 'win' ? [0, 2, 3, 5, 8] : [0, 3, 5];
      degrees.forEach((degree, i) => this.pluck(now + i * .103, pitch(degree), .19, 1.3));
      if (type === 'win') this.partial(now + .42, pitch(5) * 1.51, .075, 1, .017);
    } else if (type === 'reject' || type === 'loss') {
      this.partial(now, 196, .15, .20, .005, 1.24);
      this.partial(now + .07, type === 'loss' ? 110 : 147, .15, .33, .009, 1.1);
    } else if (type === 'move') {
      this.partial(now, 352, .08, .08, .004, 1.1);
    }
  }
}
