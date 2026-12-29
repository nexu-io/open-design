export class GardenAudio {
  constructor() {
    this.context = null;
    this.muted = false;
    this.lastHit = 0;
  }

  unlock() {
    if (this.muted) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.bus = this.context.createGain();
        this.bus.gain.value = .28;
        this.bus.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  toggle() {
    this.muted = !this.muted;
    this.unlock();
    if (this.context) this.bus.gain.setTargetAtTime(this.muted ? 0 : .28, this.context.currentTime, .025);
    return this.muted;
  }

  tone(type, hz, end, time, length, strength) {
    const ctx = this.context;
    const voice = ctx.createOscillator(), envelope = ctx.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(hz, time);
    voice.frequency.exponentialRampToValueAtTime(end, time + length);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(strength, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    voice.connect(envelope);
    envelope.connect(this.bus);
    voice.start(time);
    voice.stop(time + length + .01);
  }

  pluck(hz, time, strength = .12) {
    this.tone('triangle', hz, hz * .996, time, .48, strength);
    this.tone('sine', hz * 2.01, hz * 2, time, .19, strength * .40);
    this.tone('sine', hz * 3.03, hz * 3, time, .13, strength * .19);
  }

  drum(time, hz = 123, strength = .38) {
    this.tone('sine', hz, 48, time, .27, strength);
    this.tone('triangle', hz * 2.4, 71, time, .09, strength * .28);
  }

  play(kind, event = {}) {
    if (!this.context || this.muted || this.context.state !== 'running') return;
    const now = this.context.currentTime;
    if (kind === 'select') this.pluck(440, now, .09);
    if (kind === 'begin' || kind === 'victory') {
      const notes = kind === 'begin' ? [220, 329.63, 392, 440] : [329.63, 392, 440, 587.33, 659.25];
      notes.forEach((note, index) => this.pluck(note, now + index * .096, .2));
      this.drum(now, 132, .36);
      this.drum(now + .29, 104, .25);
    }
    if (kind === 'strike' && now - this.lastHit > .09) {
      this.lastHit = now;
      if (event.ranged) this.tone('triangle', 650, 165, now, .095, .085);
      else this.drum(now, 148, .085);
    }
    if (kind === 'charge') {
      this.drum(now, 97, .27);
      this.tone('triangle', 117, 176, now + .06, .74, .11);
    }
    if (kind === 'enemyUltimate' || kind === 'gameover') {
      this.drum(now, 136, .38);
      this.tone('triangle', 196, 78, now + .02, .46, .14);
    }
    if (kind === 'interrupt') this.pluck(587.33, now, .2);
    if (kind === 'ultimate') {
      const roots = { liu: 440, guan: 293.66, zhang: 196, zhao: 392, huang: 329.63 };
      const root = roots[event.unit.id] * (event.combo > 1 ? 1.125 : 1);
      this.drum(now, 150, .36);
      [1, 1.5, 2, 2.25].forEach((ratio, index) => this.pluck(root * ratio, now + index * .061, .17));
    }
  }
}
