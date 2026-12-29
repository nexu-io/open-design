const SCORE = [49, 55, 58, 55, 46.25, 55, 65.4, 58];
const CHIMES = [392, 466.16, 523.25, 587.33, 698.46];

export class CryptAudio {
  constructor() {
    this.context = null;
    this.muted = false;
    this.active = false;
    this.beat = 0;
    this.nextBeat = 0;
    this.throttle = new Map();
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      try {
        const ctx = new Audio();
        this.context = ctx;
        this.master = ctx.createGain();
        this.master.gain.value = 0.62;
        const compressor = ctx.createDynamicsCompressor();
        this.master.connect(compressor).connect(ctx.destination);
        this.rubble = ctx.createBuffer(1, ctx.sampleRate * .32, ctx.sampleRate);
        const samples = this.rubble.getChannelData(0);
        for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : .62, this.context.currentTime, .025);
    return this.muted;
  }

  voice(from, end, length, volume, type = 'sine', delay = 0, attack = .012) {
    const ctx = this.context;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(end, start + length);
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + attack);
    gain.gain.exponentialRampToValueAtTime(.0001, start + length);
    osc.connect(gain).connect(this.master);
    osc.start(start);
    osc.stop(start + length + .015);
  }

  debris(frequency, length, volume, q) {
    const ctx = this.context;
    const time = ctx.currentTime;
    const noise = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    noise.buffer = this.rubble;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = q;
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(.0001, time + length);
    noise.connect(filter).connect(gain).connect(this.master);
    noise.start(time);
    noise.stop(time + length);
  }

  bell(pitch, delay = 0, volume = .095) {
    this.voice(pitch, pitch * .992, .37, volume, 'sine', delay);
    this.voice(pitch * 2.76, pitch * 2.72, .16, volume * .36, 'sine', delay);
  }

  event(type) {
    if (!this.context || this.muted || this.context.state !== 'running') return;
    const now = this.context.currentTime;
    const spacing = { cast: .12, kill: .11, soul: .12 };
    if (spacing[type] && now - (this.throttle.get(type) ?? -1) < spacing[type]) return;
    this.throttle.set(type, now);
    switch (type) {
      case 'cast':
        this.voice(440, 138, .12, .075, 'triangle');
        this.voice(910, 460, .052, .032);
        break;
      case 'kill':
        this.debris(740, .11, .21, .8);
        this.voice(137, 66, .11, .07, 'triangle');
        break;
      case 'soul':
        this.bell(810 + this.beat % 4 * 65, 0, .065);
        break;
      case 'frost':
        this.debris(2600, .29, .19, 1.4);
        this.bell(698, .03, .06);
        break;
      case 'dash':
        this.debris(1050, .17, .2, .6);
        break;
      case 'hurt':
      case 'pulse':
        this.voice(114, 47, .27, .23, 'triangle');
        this.debris(380, .21, .21, .9);
        break;
      case 'guardian':
      case 'warn':
        this.voice(92, 73, .58, .18, 'triangle', 0, .06);
        this.voice(138, 101, .42, .10, 'triangle', .11, .05);
        break;
      case 'level':
      case 'evolve':
      case 'gate':
      case 'win':
        CHIMES.slice(0, type === 'win' ? 5 : 3).forEach((pitch, i) => this.bell(pitch, i * .085));
        break;
      case 'loss':
        [196, 155.56, 98].forEach((pitch, i) => this.bell(pitch, i * .13, .13));
        break;
    }
  }

  step(playing, guardian) {
    if (!this.context || this.muted || this.context.state !== 'running') {
      this.active = false;
      return;
    }
    const now = this.context.currentTime;
    if (!playing || !this.active) this.nextBeat = now;
    this.active = playing;
    if (!playing || now < this.nextBeat) return;
    const pitch = SCORE[this.beat % SCORE.length];
    this.voice(pitch, pitch * .98, .48, guardian ? .13 : .085, 'triangle', 0, .035);
    if (this.beat % 4 === 0) this.debris(180, .19, .11, 1.2);
    if (this.beat % 4 === 2) this.bell(pitch * 6, .045, .034);
    this.beat += 1;
    this.nextBeat = now + (guardian ? .32 : .47);
  }
}
