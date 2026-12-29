export class Audio {
  constructor() {
    this.context = null;
    this.muted = false;
    this.beat = 0;
    this.nextBeat = 0;
    this.nextShot = this.nextImpact = this.nextSignal = this.nextShield = 0;
  }

  unlock() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context || this.muted) return;
    try {
      if (!this.context) {
        this.context = new Context();
        this.bus = this.context.createGain();
        this.bus.gain.value = .58;
        const compressor = this.context.createDynamicsCompressor();
        this.bus.connect(compressor);
        compressor.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) this.bus.gain.setTargetAtTime(muted ? 0 : .58, this.context.currentTime, .025);
    if (!muted) this.unlock();
  }

  tone(type, start, end, duration, volume, delay = 0) {
    const ctx = this.context;
    const now = ctx.currentTime + delay;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(start, now);
    oscillator.frequency.exponentialRampToValueAtTime(end, now + duration);
    envelope.gain.setValueAtTime(.0001, now);
    envelope.gain.exponentialRampToValueAtTime(volume, now + .008);
    envelope.gain.exponentialRampToValueAtTime(.0001, now + duration);
    oscillator.connect(envelope);
    envelope.connect(this.bus);
    oscillator.start(now);
    oscillator.stop(now + duration + .016);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    switch (event) {
      case 'fire':
      case 'focus':
        if (now < this.nextShot) break;
        this.nextShot = now + .07;
        this.tone('triangle', 710, 217, .13, .078);
        this.tone('sine', 1380, 460, .092, .05, .014);
        if (event === 'focus') this.tone('sine', 1640, 824, .16, .048, .035);
        break;
      case 'lock':
        this.tone('square', 510, 550, .05, .035);
        this.tone('sine', 970, 1080, .11, .08, .05);
        break;
      case 'kill':
        if (now < this.nextImpact) break;
        this.nextImpact = now + .055;
        this.tone('triangle', 160, 39, .24, .13);
        this.tone('sawtooth', 320, 63, .14, .045);
        this.tone('sine', 860, 760, .16, .045, .043);
        break;
      case 'hostile':
        if (now < this.nextSignal) break;
        this.nextSignal = now + .15;
        this.tone('square', 204, 93, .16, .034);
        break;
      case 'shield':
      case 'block':
        if (now < this.nextShield) break;
        this.nextShield = now + .09;
        this.tone('sine', 195, 782, .32, .145);
        this.tone('triangle', 389, 1180, .22, .055, .025);
        break;
      case 'damage':
        this.tone('sawtooth', 151, 46, .31, .15);
        break;
      case 'wave':
      case 'win':
        [261.63, 329.63, 392, 523.25].slice(0, event === 'wave' ? 3 : 4).forEach((note, i) => {
          this.tone('triangle', note, note * 1.004, .36, .095, i * .11);
        });
        break;
      case 'loss':
        this.tone('triangle', 158, 40, .63, .2);
        this.tone('sine', 196, 104, .69, .1, .11);
        break;
    }
  }

  pulse(playing) {
    if (!playing || this.context?.state !== 'running' || this.muted) return;
    const now = this.context.currentTime;
    if (now < this.nextBeat) return;
    const bass = [55, 55, 65.41, 49, 55, 82.41, 65.41, 49][this.beat % 8];
    this.nextBeat = now + .32;
    this.tone('triangle', bass * 1.04, bass, .24, this.beat % 4 === 0 ? .12 : .07);
    if (this.beat % 2 === 1) this.tone('sine', bass * 8, bass * 7.9, .14, .033);
    this.beat += 1;
  }
}
